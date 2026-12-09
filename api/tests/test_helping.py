import asyncio
from typing import Any
from uuid import UUID

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.push.sender import topic_for
from app.store import requests as requests_store
from tests.conftest import TUNIS_CENTRE, Events, FakePusher, make_client, request_body, sign_in


async def post(client: AsyncClient, **overrides: object) -> str:
    response = await client.post("/requests", json=request_body(**overrides))
    assert response.status_code == 201, response.text
    request_id: str = response.json()["id"]
    return request_id


async def helpers(app: FastAPI, count: int, prefix: str = "Helper") -> list[AsyncClient]:
    clients = []
    for index in range(count):
        client = make_client(app)
        await sign_in(client, f"{prefix}{index:02d}")
        clients.append(client)
    return clients


async def subscribe(client: AsyncClient, nickname: str) -> None:
    response = await client.post(
        "/me/push",
        json={"endpoint": f"https://push.example/{nickname}", "keys": {"p256dh": "k", "auth": "a"}},
    )
    assert response.status_code == 204


async def query(engine: AsyncEngine, sql: str, **params: object) -> list[Any]:
    async with engine.connect() as conn:
        return list((await conn.execute(text(sql), params)).all())


def pusher(app: FastAPI) -> FakePusher:
    fake: FakePusher = app.state.dispatcher.pusher
    return fake


def codes(responses: list[Any]) -> list[tuple[int, str | None]]:
    return sorted(
        (r.status_code, r.json()["error"]["code"] if r.status_code >= 400 else None)
        for r in responses
    )


async def test_twenty_helpers_accept_at_once_and_exactly_one_wins(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request_id = await post(member)
    crowd = await helpers(app, 20)
    responses = await asyncio.gather(*(c.post(f"/requests/{request_id}/accept") for c in crowd))
    assert codes(responses) == [(200, None)] + [(409, "request_taken")] * 19
    [row] = await query(
        db, "SELECT status, accepted_count FROM requests WHERE id = :id", id=request_id
    )
    assert tuple(row) == ("accepted", 1)
    [(active,)] = await query(
        db, "SELECT count(*) FROM assignments WHERE request_id = :id", id=request_id
    )
    assert active == 1


async def test_with_ten_places_ten_of_twenty_win(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request_id = await post(member)
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE requests SET capacity = 10 WHERE id = :id"), {"id": request_id}
        )
    crowd = await helpers(app, 20)
    responses = await asyncio.gather(*(c.post(f"/requests/{request_id}/accept") for c in crowd))
    assert codes(responses) == [(200, None)] * 10 + [(409, "request_taken")] * 10
    [row] = await query(
        db, "SELECT status, accepted_count FROM requests WHERE id = :id", id=request_id
    )
    assert tuple(row) == ("accepted", 10)


async def test_one_helper_accepting_twice_is_refused(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    single = await post(member)
    [helper] = await helpers(app, 1)
    assert (await helper.post(f"/requests/{single}/accept")).status_code == 200
    again = await helper.post(f"/requests/{single}/accept")
    assert codes([again]) == [(409, "already_accepted")]

    roomy = await post(member, need="breakdown", title="Batterie à plat")
    async with db.begin() as conn:
        await conn.execute(text("UPDATE requests SET capacity = 5 WHERE id = :id"), {"id": roomy})
    both = await asyncio.gather(*(helper.post(f"/requests/{roomy}/accept") for _ in range(2)))
    assert codes(list(both)) == [(200, None), (409, "already_accepted")]
    [(count,)] = await query(db, "SELECT accepted_count FROM requests WHERE id = :id", id=roomy)
    assert count == 1


async def test_accepting_sends_the_exact_point_and_tells_everyone(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    await subscribe(member, "BlueFalcon")
    request_id = await post(member, urgency=3)
    taker, other = await helpers(app, 2)
    await subscribe(other, "Helper01")
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO alerts (request_id, helper_id, wave, distance_m, score, score_parts)
            SELECT :id, u.id, 1, 500, 0.5, '{}' FROM users u
            WHERE u.nickname IN ('Helper00', 'Helper01')
            """),
            {"id": request_id},
        )

    response = await taker.post(f"/requests/{request_id}/accept")
    assert response.status_code == 200
    view = response.json()
    assert view["my_role"] == "helper"
    assert (view["exact"]["lon"], view["exact"]["lat"]) == TUNIS_CENTRE
    assert view["navigation"]["waze"] == (
        f"https://waze.com/ul?ll={TUNIS_CENTRE[1]:.6f},{TUNIS_CENTRE[0]:.6f}&navigate=yes"
    )
    assert [h["nickname"] for h in view["helpers"]] == ["Helper00"]
    assert view["status"] == "accepted"

    [alert] = await query(
        db,
        """SELECT a.response, u.alerts_accepted FROM alerts a JOIN users u ON u.id = a.helper_id
           WHERE u.nickname = 'Helper00'""",
    )
    assert tuple(alert) == ("accepted", 1)
    [(data,)] = await query(
        db,
        "SELECT data FROM request_events WHERE request_id = :id AND kind = 'accepted'",
        id=request_id,
    )
    assert data["helper"] == "Helper00"
    assert data["ms_since_alert"] >= 0

    notices = {(e["kind"], a.users) for e, _, a in events.sent if e["type"] == "notice"}
    author_id, other_id = (
        row[0]
        for row in await query(
            db,
            "SELECT id FROM users WHERE nickname IN ('BlueFalcon', 'Helper01') ORDER BY nickname",
        )
    )
    assert ("accepted_by", frozenset({author_id})) in notices
    assert ("taken", frozenset({other_id})) in notices
    pin = events.of("pin.updated")[-1]
    assert pin["pin"]["status"] == "accepted"

    await app.state.notifier.drain()
    sent = {(s.endpoint, m.payload["type"]): m for s, m in pusher(app).sent}
    coming = sent[("https://push.example/BlueFalcon", "accepted_by")]
    assert coming.payload["text"] == "Helper00 is coming to help."
    taken = sent[("https://push.example/Helper01", "taken")]
    assert taken.topic == topic_for(request_id), "replaces an alert not yet delivered"
    assert taken.ttl_s == 120


async def test_who_cannot_accept(app: FastAPI, member: AsyncClient) -> None:
    request_id = await post(member)
    own = await member.post(f"/requests/{request_id}/accept")
    assert codes([own]) == [(403, "cannot_accept_own")]
    [helper] = await helpers(app, 1)
    missing = await helper.post("/requests/00000000-0000-0000-0000-000000000000/accept")
    assert missing.status_code == 404
    assert (await member.post(f"/requests/{request_id}/cancel")).status_code == 204
    closed = await helper.post(f"/requests/{request_id}/accept")
    assert codes([closed]) == [(409, "not_allowed")]


async def test_accepts_are_limited_to_30_an_hour(app: FastAPI, member: AsyncClient) -> None:
    [helper] = await helpers(app, 1)
    missing = "/requests/00000000-0000-0000-0000-000000000000/accept"
    for _ in range(30):
        assert (await helper.post(missing)).status_code == 404
    limited = await helper.post(missing)
    assert codes([limited]) == [(429, "rate_limited")]


async def test_withdrawing_reopens_the_request_for_another_wave(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request_id = await post(member, urgency=3)
    helper, stranger = await helpers(app, 2)
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200
    async with db.begin() as conn:
        await conn.execute(
            text(
                "UPDATE requests SET wave = 3, expires_at = now() - interval '1 minute'"
                " WHERE id = :id"
            ),
            {"id": request_id},
        )

    refused = await stranger.post(f"/requests/{request_id}/withdraw")
    assert codes([refused]) == [(403, "forbidden")]
    assert (await helper.post(f"/requests/{request_id}/withdraw")).status_code == 204

    [row] = await query(
        db,
        """SELECT status, accepted_count, accepted_at, wave, next_wave_at <= now(),
                  expires_at > now() + interval '1 hour'
           FROM requests WHERE id = :id""",
        id=request_id,
    )
    assert tuple(row) == ("open", 0, None, 2, True, True)
    [(withdrawn,)] = await query(
        db, "SELECT withdrawn_at IS NOT NULL FROM assignments WHERE request_id = :id", id=request_id
    )
    assert withdrawn
    [(data,)] = await query(
        db,
        "SELECT data FROM request_events WHERE request_id = :id AND kind = 'withdrawn'",
        id=request_id,
    )
    assert data == {"helper": "Helper00", "reopened": True}
    [notice] = [e for e in events.of("notice") if e["kind"] == "withdrawn"]
    assert notice["message"].startswith("Helper00 can't come after all.")

    result = await app.state.matching.run_once()
    assert [wave.wave for wave in result.waves] == [3], "one more wave"
    again = await helper.post(f"/requests/{request_id}/withdraw")
    assert codes([again]) == [(403, "forbidden")]
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200, "may come back"


async def test_confirming_closes_the_request_and_raises_trust(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request_id = await post(member)
    helper, stranger = await helpers(app, 2)
    await subscribe(helper, "Helper00")
    assert (await helper.post(f"/requests/{request_id}/accept")).status_code == 200

    assert (await stranger.post(f"/requests/{request_id}/confirm")).status_code == 403
    nobody = await member.post(f"/requests/{request_id}/confirm", json={"helpers": ["Helper01"]})
    assert codes([nobody]) == [(422, "validation_error")]
    assert nobody.json()["error"]["message"] == "Helper01 didn't accept this request."
    early = await member.post(
        f"/requests/{request_id}/rating", json={"helper": "Helper00", "stars": 5}
    )
    assert codes([early]) == [(409, "not_allowed")]

    response = await member.post(f"/requests/{request_id}/confirm", json={"helpers": ["helper00"]})
    assert response.status_code == 200
    view = response.json()
    assert view["status"] == "confirmed"
    assert view["helpers"][0]["confirmed_at"] is not None
    assert {"type": "pin.removed", "id": request_id} in events.of("pin.removed")
    [(trust, helps)] = await query(
        db, "SELECT trust_level, confirmed_helps FROM users WHERE nickname = 'Helper00'"
    )
    assert (trust, helps) == (2, 1)
    await app.state.notifier.drain()
    assert [p["text"] for p in pusher(app).payloads("confirmed")] == [
        "Your help was confirmed. Thank you."
    ]

    rating = {"helper": "Helper00", "stars": 5, "comment": "Arrived in 10 minutes"}
    assert (await member.post(f"/requests/{request_id}/rating", json=rating)).status_code == 204
    twice = await member.post(f"/requests/{request_id}/rating", json=rating)
    assert codes([twice]) == [(409, "not_allowed")]
    unknown = await member.post(
        f"/requests/{request_id}/rating", json={"helper": "Helper01", "stars": 4}
    )
    assert codes([unknown]) == [(422, "validation_error")]
    mine = (await member.get("/me/requests")).json()
    [view] = [r for r in mine if r["id"] == request_id]
    assert [(h["nickname"], h["stars"]) for h in view["helpers"]] == [("Helper00", 5)]
    async with app.state.sessionmaker() as session:
        rows = await requests_store.read_requests(session, [UUID(request_id)])
        parts = await requests_store.private_parts(session, list(rows))
    helper_view = parts.view(rows[UUID(request_id)], "helper")
    assert [h.stars for h in helper_view.helpers] == [None], "only the author sees ratings"
    [(stored,)] = await query(db, "SELECT rating FROM users WHERE nickname = 'Helper00'")
    assert abs(stored - (5 * 4.0 + 5) / 6) < 1e-5
    helper_profile = (await helper.get("/me")).json()
    assert helper_profile["rating_count"] == 1
    assert helper_profile["rating"] == round(stored, 2)
    kinds = [
        row[0]
        for row in await query(
            db, "SELECT kind FROM request_events WHERE request_id = :id ORDER BY id", id=request_id
        )
    ]
    assert kinds[-2:] == ["confirmed", "rated"]
