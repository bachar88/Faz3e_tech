import time
from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from starlette.testclient import TestClient, WebSocketTestSession

from app.dev.privacy_audit import Secret, find_leaks
from app.main import create_app
from app.realtime.hub import Audience, Hub
from app.routers.ws import Connection, may_watch, set_watch
from tests.conftest import (
    ADMIN_ORIGIN,
    TUNIS_CENTRE,
    Events,
    FakeGeocoder,
    FakePusher,
    FakeTurnstile,
    make_client,
    make_settings,
    request_body,
    sign_in,
)

R = uuid4()
A, B = uuid4(), uuid4()
GRAND_TUNIS = (9.9, 36.6, 10.45, 37.0)


def connection(
    user: UUID | None = None, *, admin: bool = False, bbox: Any = None, watching: UUID | None = None
) -> Connection:
    return Connection(user_id=user, admin=admin, bbox=bbox, watching=watching)


def test_map_events_reach_whoever_views_the_public_point() -> None:
    near = Audience(point=TUNIS_CENTRE)
    far = Audience(point=(10.76, 34.74))
    assert connection(bbox=GRAND_TUNIS).wants(near), "anonymous viewers too"
    assert not connection(bbox=GRAND_TUNIS).wants(far)
    assert not connection(A).wants(near), "no view sent yet"


def test_personal_and_admin_events_reach_only_their_people() -> None:
    mine = Audience(users=frozenset({A}))
    assert connection(A).wants(mine)
    assert not connection(B, bbox=GRAND_TUNIS).wants(mine)
    assert not connection(bbox=GRAND_TUNIS).wants(mine)
    staff = Audience(admins=True)
    assert connection(B, admin=True).wants(staff)
    assert not connection(A).wants(staff)


def test_request_events_reach_only_the_connections_watching() -> None:
    private = Audience(watching=R, users=frozenset({A}))
    assert connection(A, watching=R).wants(private)
    assert not connection(A).wants(private), "not watching: no request.updated"
    assert not connection(A, watching=uuid4()).wants(private)
    assert not connection(B, admin=True, watching=R).wants(private), "someone else's view"
    public = Audience(watching=R, except_users=frozenset({A}))
    assert connection(B, admin=True, watching=R).wants(public)
    assert not connection(A, watching=R).wants(public), "A gets the private copy instead"
    assert not connection(B, admin=True, bbox=GRAND_TUNIS).wants(public)


def test_one_watch_per_connection_counted_by_the_hub() -> None:
    hub = Hub()
    first, second = connection(A), connection(B, admin=True)
    set_watch(hub, first, R)
    set_watch(hub, second, R)
    assert hub.watchers(R) == 2
    other = uuid4()
    set_watch(hub, first, other)
    assert (hub.watchers(R), hub.watchers(other)) == (1, 1), "a new watch replaces the last"
    set_watch(hub, second, None)
    set_watch(hub, first, None)
    assert not hub.watched(R)
    assert not hub.watched(other)


async def post(client: AsyncClient, **overrides: object) -> str:
    response = await client.post("/requests", json=request_body(**overrides))
    assert response.status_code == 201, response.text
    request_id: str = response.json()["id"]
    return request_id


async def person(app: FastAPI, nickname: str, *, admin: bool = False) -> tuple[AsyncClient, UUID]:
    client = make_client(app)
    me = await sign_in(client, nickname, admin=admin)
    return client, UUID(me["id"])


async def test_who_may_watch_a_request(app: FastAPI, db: AsyncEngine) -> None:
    author, author_id = await person(app, "WatchAuthor")
    helper, helper_id = await person(app, "WatchHelper")
    _, stranger_id = await person(app, "WatchStranger")
    _, admin_id = await person(app, "WatchAdmin", admin=True)
    request_id = UUID(await post(author))
    sessions = app.state.sessionmaker

    async def may(user: UUID | None, admin: bool = False, request: UUID = request_id) -> bool:
        return await may_watch(sessions, connection(user, admin=admin), request)

    assert await may(author_id)
    assert await may(admin_id, admin=True)
    assert not await may(stranger_id)
    assert not await may(None), "anonymous"
    assert not await may(helper_id), "not before accepting"
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200
    assert await may(helper_id)
    assert (await helper.post(f"/requests/{request_id}/withdraw")).status_code == 204
    assert not await may(helper_id), "not after withdrawing"
    assert not await may(admin_id, admin=True, request=uuid4()), "no such request"


async def test_watchers_get_request_updates_each_with_their_own_view(
    app: FastAPI, events: Events
) -> None:
    author, author_id = await person(app, "ViewAuthor")
    helper, helper_id = await person(app, "ViewHelper")
    request_id = await post(author)
    assert (await author.post(f"/requests/{request_id}/renew")).status_code == 200
    assert events.of("request.updated") == [], "nobody watches yet: nothing is read or sent"

    app.state.hub.watch_started(UUID(request_id))
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200
    updates = [(e, raw, a) for e, raw, a in events.sent if e["type"] == "request.updated"]
    assert {a.watching for _, _, a in updates} == {UUID(request_id)}
    views = {next(iter(a.users), None): (e["request"], raw, a) for e, raw, a in updates}
    assert set(views) == {author_id, helper_id, None}

    for user, role in ((author_id, "author"), (helper_id, "helper")):
        view = views[user][0]
        assert view["my_role"] == role
        assert (view["exact"]["lon"], view["exact"]["lat"]) == TUNIS_CENTRE
        assert view["status"] == "accepted"
        assert [h["nickname"] for h in view["helpers"]] == ["ViewHelper"]
    public, raw, audience = views[None]
    assert audience.except_users == {author_id, helper_id}
    assert {"exact", "navigation", "helpers", "my_role"}.isdisjoint(public)
    assert find_leaks(raw, [Secret("the exact point", point=TUNIS_CENTRE)], "public view") == []

    assert (await author.post(f"/requests/{request_id}/confirm")).status_code == 200
    statuses = [e["request"]["status"] for e in events.of("request.updated")]
    assert statuses[-3:] == ["confirmed"] * 3
    app.state.hub.watch_ended(UUID(request_id))


async def test_expiry_and_area_labels_reach_watchers(
    app: FastAPI, db: AsyncEngine, events: Events
) -> None:
    author, _ = await person(app, "LateAuthor")
    request_id = await post(author)
    await app.state.labeler.idle()
    app.state.hub.watch_started(UUID(request_id))

    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE requests SET area_label = NULL WHERE id = :id"), {"id": request_id}
        )
    await app.state.labeler.label(UUID(request_id))
    [labeled, *_] = events.of("request.updated")
    assert labeled["request"]["area_label"] == "El Menzah, Ariana"

    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE requests SET expires_at = now() - interval '1 minute' WHERE id = :id"),
            {"id": request_id},
        )
    await app.state.matching.run_once()
    assert events.of("request.updated")[-1]["request"]["status"] == "expired"
    app.state.hub.watch_ended(UUID(request_id))


async def test_posted_meeting_note_is_available_only_in_participant_chat(app: FastAPI) -> None:
    author, _ = await person(app, "MeetingAuthor")
    helper, _ = await person(app, "MeetingHelper")
    note = "Meet at the blue gate."
    posted = await author.post("/requests", json=request_body(meeting_note=note))
    assert posted.status_code == 201
    url = f"/requests/{posted.json()['id']}"
    assert note not in (await helper.get(url)).text
    assert (await helper.get(f"{url}/messages")).status_code == 403
    assert (await helper.post(f"{url}/accept")).status_code == 200
    [message] = (await helper.get(f"{url}/messages")).json()
    assert message["body"] == f"بلاصة التلاقي: {note}"
    assert not message["mine"]
    assert (await author.post(f"{url}/confirm")).status_code == 200
    inbox = (await helper.get("/me/alerts?include_history=true")).json()
    assert inbox["active"] == []
    [closed] = inbox["history"]
    assert closed["id"] == posted.json()["id"]
    assert "exact" not in closed
    assert note not in str(closed)


async def test_the_author_and_helpers_chat(app: FastAPI, events: Events) -> None:
    author, author_id = await person(app, "ChatAuthor")
    helper, helper_id = await person(app, "ChatHelper")
    stranger, _ = await person(app, "ChatStranger")
    _, _ = await person(app, "ChatAdmin", admin=True)
    request_id = await post(author)
    chat = f"/requests/{request_id}/messages"

    first = await author.post(chat, json={"body": "The car is grey, by the bakery."})
    assert first.status_code == 201
    assert first.json()["mine"] is True
    assert first.json()["sender"] == "ChatAuthor"
    assert (await helper.get(chat)).status_code == 403, "not before accepting"
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200

    sent = await helper.post(chat, json={"body": "  On my way, 10 minutes.  "})
    assert sent.status_code == 201
    assert sent.json()["body"] == "On my way, 10 minutes.", "trimmed"
    history = (await helper.get(chat)).json()
    assert [(m["sender"], m["mine"]) for m in history] == [
        ("ChatAuthor", False),
        ("ChatHelper", True),
    ]
    newer = (await author.get(chat, params={"after": first.json()["id"]})).json()
    assert [m["body"] for m in newer] == ["On my way, 10 minutes."]

    live = [(e, a) for e, _, a in events.sent if e["type"] == "message.created"]
    copies = {next(iter(a.users)): e["message"]["mine"] for e, a in live[-2:]}
    assert copies == {author_id: False, helper_id: True}
    assert all(len(a.users) == 1 and not a.admins and not a.public for _, a in live)

    for response in (await stranger.get(chat), await stranger.post(chat, json={"body": "Hi"})):
        assert response.status_code == 403
    assert (await make_client(app).get(chat)).status_code == 401
    assert (await author.get(f"/requests/{uuid4()}/messages")).status_code == 404
    for body in ("   ", "x" * 1001):
        assert (await author.post(chat, json={"body": body})).status_code == 422

    assert (await author.post(f"/requests/{request_id}/confirm")).status_code == 200
    closed = await author.post(chat, json={"body": "Thank you!"})
    assert closed.status_code == 409
    assert closed.json()["error"]["code"] == "not_allowed"
    assert len((await author.get(chat)).json()) == 2, "still readable"


async def test_a_helper_who_withdraws_leaves_the_chat(app: FastAPI) -> None:
    author, _ = await person(app, "LeftAuthor")
    helper, _ = await person(app, "LeftHelper")
    request_id = await post(author)
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200
    assert (await helper.get(f"/requests/{request_id}/messages")).status_code == 200
    assert (await helper.post(f"/requests/{request_id}/withdraw")).status_code == 204
    assert (await helper.get(f"/requests/{request_id}/messages")).status_code == 403


async def test_messages_are_limited_to_30_a_minute(app: FastAPI) -> None:
    author, _ = await person(app, "ChattyAuthor")
    request_id = await post(author)
    chat = f"/requests/{request_id}/messages"
    for index in range(30):
        assert (await author.post(chat, json={"body": f"Update {index}"})).status_code == 201
    limited = await author.post(chat, json={"body": "One more"})
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"


WRITE = {"X-Faz3a": "1"}
ORIGIN = {"origin": ADMIN_ORIGIN}


def _until(
    ws: WebSocketTestSession, done: Callable[[dict[str, Any]], bool]
) -> list[dict[str, Any]]:
    seen: list[dict[str, Any]] = []
    while not seen or not done(seen[-1]):
        seen.append(ws.receive_json())
    return seen


def _wait_for(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + 5
    while not condition():
        assert time.monotonic() < deadline, "timed out"
        time.sleep(0.01)


def test_watching_over_a_real_socket() -> None:
    run = uuid4().hex[:6]
    with TestClient(create_app(make_settings())) as http:
        state = http.app.state  # type: ignore[attr-defined]
        state.turnstile = FakeTurnstile()
        state.labeler.geocoder = FakeGeocoder()
        state.dispatcher.pusher = FakePusher()

        def login(nickname: str) -> None:
            http.cookies.clear()
            response = http.post("/dev/login-as", json={"nickname": nickname}, headers=WRITE)
            assert response.status_code == 200

        login(f"SockAuthor{run}")
        request_id = http.post("/requests", json=request_body(), headers=WRITE).json()["id"]
        view = {"type": "view", "bbox": list(GRAND_TUNIS)}
        watch = {"type": "watch", "request_id": request_id}
        with http.websocket_connect("/ws", headers=ORIGIN) as author_ws:
            login(f"SockStranger{run}")
            with http.websocket_connect("/ws", headers=ORIGIN) as stranger_ws:
                stranger_ws.send_json(view)
                stranger_ws.send_json(watch)
                author_ws.send_json(view)
                author_ws.send_json(watch)
                _wait_for(lambda: state.hub.watched(UUID(request_id)))
                time.sleep(0.2)
                assert state.hub.watchers(UUID(request_id)) == 1, "the stranger's was refused"

                login(f"SockHelper{run}")
                assert http.post(f"/requests/{request_id}/accept", headers=WRITE).status_code == 200
                body = {"body": "On my way."}
                sent = http.post(f"/requests/{request_id}/messages", json=body, headers=WRITE)
                assert sent.status_code == 201
                login(f"SockLast{run}")
                last = http.post("/requests", json=request_body(title="Last"), headers=WRITE)
                last_id = last.json()["id"]

                def is_last(event: dict[str, Any]) -> bool:
                    return event["type"] == "pin.created" and event["pin"]["id"] == last_id

                to_author = _until(author_ws, is_last)
                to_stranger = _until(stranger_ws, is_last)

    by_type = {event["type"]: event for event in to_author}
    assert {"pin.updated", "request.updated", "notice", "message.created"} <= set(by_type)
    private = by_type["request.updated"]["request"]
    assert private["my_role"] == "author"
    assert private["status"] == "accepted"
    assert "exact" in private
    assert by_type["message.created"]["message"]["mine"] is False
    assert [event["type"] for event in to_stranger] == ["pin.updated", "pin.created"]
