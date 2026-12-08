from itertools import product
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain import lifecycle
from app.errors import ApiError
from app.queries import ACCEPT, INSERT_ASSIGNMENT
from tests.conftest import Events, make_client, request_body, sign_in

SPEC_TABLE = {
    ("open", "accepted"),
    ("open", "cancelled"),
    ("open", "expired"),
    ("accepted", "open"),
    ("accepted", "confirmed"),
    ("accepted", "cancelled"),
    ("accepted", "expired"),
}


@pytest.mark.parametrize(("current", "target"), list(product(lifecycle.STATUSES, repeat=2)))
def test_the_transition_table_is_section_6_2(current: Any, target: Any) -> None:
    assert lifecycle.allowed(current, target) == ((current, target) in SPEC_TABLE)
    if (current, target) not in SPEC_TABLE:
        with pytest.raises(ApiError) as refused:
            lifecycle.require(current, target)
        assert (refused.value.status_code, refused.value.code) == (409, "not_allowed")


async def _post(client: AsyncClient, **overrides: object) -> dict[str, Any]:
    response = await client.post("/requests", json=request_body(**overrides))
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


async def _set(engine: AsyncEngine, request_id: str, sql: str) -> None:
    async with engine.begin() as conn:
        await conn.execute(text(f"UPDATE requests SET {sql} WHERE id = :id"), {"id": request_id})  # noqa: S608


async def _status(engine: AsyncEngine, request_id: str) -> tuple[str, bool]:
    async with engine.connect() as conn:
        row = (
            await conn.execute(
                text("SELECT status, closed_at IS NOT NULL FROM requests WHERE id = :id"),
                {"id": request_id},
            )
        ).one()
    return row[0], row[1]


async def _accept(engine: AsyncEngine, request_id: str) -> None:
    async with engine.begin() as conn:
        helper: UUID = await conn.scalar(
            text(
                "INSERT INTO users (nickname) "
                "VALUES ('Taker' || floor(random() * 1e6)) RETURNING id"
            )
        )
        assert (await conn.execute(ACCEPT, {"id": request_id, "helper_id": helper})).scalar() == (
            "accepted"
        )
        await conn.execute(INSERT_ASSIGNMENT, {"request_id": request_id, "helper_id": helper})


async def _events(engine: AsyncEngine, request_id: str) -> list[tuple[str, dict[str, Any]]]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT kind, data FROM request_events WHERE request_id = :id ORDER BY id"),
            {"id": request_id},
        )
        return [(row.kind, row.data) for row in rows]


async def test_the_author_cancels_an_open_request(
    member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request = await _post(member)
    assert (await member.post(f"/requests/{request['id']}/cancel")).status_code == 204
    assert await _status(db, request["id"]) == ("cancelled", True)
    assert ("cancelled", {"from": "open"}) in await _events(db, request["id"])
    assert events.of("pin.removed") == [{"type": "pin.removed", "id": request["id"]}]
    again = await member.post(f"/requests/{request['id']}/cancel")
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "not_allowed"


async def test_the_author_cancels_an_accepted_request(member: AsyncClient, db: AsyncEngine) -> None:
    request = await _post(member)
    await _accept(db, request["id"])
    assert (await member.post(f"/requests/{request['id']}/cancel")).status_code == 204
    assert await _status(db, request["id"]) == ("cancelled", True)


async def test_accept_withdraw_and_confirm_move_through_the_table(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request = await _post(member)
    helper = make_client(app)
    await sign_in(helper, "Neighbour")
    url = f"/requests/{request['id']}"

    assert (await helper.post(f"{url}/accept")).status_code == 200
    assert await _status(db, request["id"]) == ("accepted", False)
    assert (await helper.post(f"{url}/withdraw")).status_code == 204
    assert await _status(db, request["id"]) == ("open", False)
    early = await member.post(f"{url}/confirm")
    assert (early.status_code, early.json()["error"]["code"]) == (409, "not_allowed")
    assert (await helper.post(f"{url}/accept")).status_code == 200
    assert (await member.post(f"{url}/confirm")).status_code == 200
    assert await _status(db, request["id"]) == ("confirmed", True)


@pytest.mark.parametrize("terminal", ["confirmed", "cancelled", "expired"])
async def test_terminal_requests_never_change(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, terminal: str
) -> None:
    request = await _post(member)
    await _set(db, request["id"], f"status = '{terminal}', closed_at = now()")
    for action in ("cancel", "renew", "confirm"):
        response = await member.post(f"/requests/{request['id']}/{action}")
        assert response.status_code == 409, action
        assert response.json()["error"]["code"] == "not_allowed"
    helper = make_client(app)
    await sign_in(helper, "LateHelper")
    for action in ("accept", "withdraw"):
        response = await helper.post(f"/requests/{request['id']}/{action}")
        assert response.status_code == 409, action
        assert response.json()["error"]["code"] == "not_allowed"


async def test_only_open_requests_renew(member: AsyncClient, db: AsyncEngine) -> None:
    request = await _post(member)
    await _accept(db, request["id"])
    response = await member.post(f"/requests/{request['id']}/renew")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "not_allowed"


async def test_only_the_author_changes_a_request(app: FastAPI, member: AsyncClient) -> None:
    request = await _post(member)
    stranger = make_client(app)
    await sign_in(stranger, "NotTheAuthor")
    for action in ("cancel", "renew"):
        response = await stranger.post(f"/requests/{request['id']}/{action}")
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "forbidden"
    missing = await member.post("/requests/00000000-0000-0000-0000-000000000000/cancel")
    assert missing.status_code == 404


async def test_an_open_request_expires_at_its_ttl(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    due = await _post(member)
    fresh = await _post(member, need="breakdown", title="Batterie à plat")
    await _set(db, due["id"], "expires_at = now() - interval '1 second'")

    result = await app.state.matching.run_once()

    assert [expired.id for expired in result.expired] == [UUID(due["id"])]
    assert await _status(db, due["id"]) == ("expired", True)
    assert await _status(db, fresh["id"]) == ("open", False)
    assert ("expired", {"from": "open"}) in await _events(db, due["id"])
    assert {"type": "pin.removed", "id": due["id"]} in events.of("pin.removed")
    pins = (await member.get("/pins", params={"bbox": "9.9,36.6,10.45,37.0"})).json()
    assert [feature["id"] for feature in pins["features"]] == [fresh["id"]]


async def test_an_accepted_request_expires_24_hours_after_acceptance(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    stale = await _post(member)
    recent = await _post(member, need="breakdown", title="Batterie à plat")
    for request in (stale, recent):
        await _accept(db, request["id"])
    await _set(db, stale["id"], "accepted_at = now() - interval '24 hours 1 second'")
    await _set(db, recent["id"], "accepted_at = now() - interval '23 hours', expires_at = now()")

    await app.state.matching.run_once()

    assert await _status(db, stale["id"]) == ("expired", True)
    assert await _status(db, recent["id"]) == ("accepted", False)
    assert ("expired", {"from": "accepted"}) in await _events(db, stale["id"])


async def test_renewal_extends_the_ttl_three_times(
    member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request = await _post(member)
    await _set(db, request["id"], "expires_at = now() + interval '5 minutes'")
    for count in (1, 2, 3):
        renewed = await member.post(f"/requests/{request['id']}/renew")
        assert renewed.status_code == 200
        async with db.connect() as conn:
            left = await conn.scalar(
                text("SELECT extract(epoch FROM expires_at - now()) FROM requests WHERE id = :id"),
                {"id": request["id"]},
            )
        assert 2 * 3600 - 5 < left <= 2 * 3600, "now + TTL (flat tire: 2 h)"
        assert renewed.json()["expires_at"] > request["expires_at"]
        assert ("renewed", count) in [
            (kind, data.get("renewals")) for kind, data in await _events(db, request["id"])
        ]
    fourth = await member.post(f"/requests/{request['id']}/renew")
    assert fourth.status_code == 409
    assert fourth.json()["error"]["code"] == "renew_limit"
    assert len(events.of("pin.updated")) >= 3
