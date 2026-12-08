import asyncio
import json
import math
from datetime import timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.dev.privacy_audit import Secret, find_leaks
from app.domain import matching
from app.push.ack import ack_token
from app.queries import ACCEPT, INSERT_ASSIGNMENT
from app.realtime.hub import Audience
from app.routers.ws import Connection
from tests.conftest import TUNIS_CENTRE, Events, FakePusher, make_client, request_body, sign_in

METRES_PER_DEGREE = 111_320


def offset(east_m: float, north_m: float = 0.0) -> tuple[float, float]:
    lon, lat = TUNIS_CENTRE
    return (
        lon + east_m / (METRES_PER_DEGREE * math.cos(math.radians(lat))),
        lat + north_m / METRES_PER_DEGREE,
    )


async def add_helper(
    engine: AsyncEngine,
    nickname: str,
    east_m: float,
    north_m: float = 0.0,
    *,
    skills: tuple[str, ...] = (),
    trust: int = 1,
    radius_m: int = 20000,
    kind: str = "last_seen",
    simulated: bool = False,
    subscribed: bool = True,
    available: bool = True,
) -> UUID:
    lon, lat = offset(east_m, north_m)
    async with engine.begin() as conn:
        user_id: UUID = await conn.scalar(
            text("""
            INSERT INTO users (nickname, trust_level, is_simulated)
            VALUES (:nick, :trust, :simulated) RETURNING id
            """),
            {"nick": nickname, "trust": trust, "simulated": simulated},
        )
        await conn.execute(
            text("""
            INSERT INTO helper_settings (user_id, available, skills)
            VALUES (:id, :available, CAST(:skills AS text[]))
            """),
            {"id": user_id, "available": available, "skills": list(skills)},
        )
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, geog, radius_m, expires_at)
            VALUES (:id, CAST(:kind AS text),
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :radius,
                    CASE WHEN CAST(:kind AS text) = 'zone' THEN NULL
                         ELSE now() + interval '2 hours' END)
            """),
            {"id": user_id, "kind": kind, "lon": lon, "lat": lat, "radius": radius_m},
        )
        if subscribed:
            await subscribe(conn, user_id, nickname)
    return user_id


async def subscribe(conn: Any, user_id: UUID, name: str) -> None:
    await conn.execute(
        text("""
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
        VALUES (:id, 'https://push.example/' || :name, 'p256dh-key', 'auth-secret')
        """),
        {"id": user_id, "name": name},
    )


async def bare_request(engine: AsyncEngine, author: UUID, status: str = "open") -> UUID:
    async with engine.begin() as conn:
        request_id: UUID = await conn.scalar(
            text("""
            INSERT INTO requests (author_id, category, need, urgency, title, exact_geog,
                                  public_geog, public_radius_m, status, expires_at)
            VALUES (:author, 'essentials', 'water', 1, 'Water',
                    ST_SetSRID(ST_MakePoint(10.3, 36.9), 4326)::geography,
                    ST_SetSRID(ST_MakePoint(10.3, 36.9), 4326)::geography, 300, :status,
                    now() + interval '1 hour')
            RETURNING id
            """),
            {"author": author, "status": status},
        )
    return request_id


async def post(client: AsyncClient, **overrides: object) -> str:
    response = await client.post("/requests", json=request_body(**overrides))
    assert response.status_code == 201, response.text
    request_id: str = response.json()["id"]
    return request_id


async def alerted(engine: AsyncEngine, request_id: str) -> list[dict[str, Any]]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("""
            SELECT u.nickname, a.id, a.wave, a.score, a.score_parts, a.push_status, a.distance_m
            FROM alerts a JOIN users u ON u.id = a.helper_id
            WHERE a.request_id = :id ORDER BY a.wave, a.score DESC
            """),
            {"id": request_id},
        )
        return [dict(row._mapping) for row in rows]


def names(rows: list[dict[str, Any]], wave: int | None = None) -> list[str]:
    return [row["nickname"] for row in rows if wave is None or row["wave"] == wave]


async def force_due(engine: AsyncEngine, request_id: str) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE requests SET next_wave_at = now() WHERE id = :id"), {"id": request_id}
        )


async def request_state(engine: AsyncEngine, request_id: str) -> dict[str, Any]:
    async with engine.connect() as conn:
        row = (
            await conn.execute(
                text("""
                SELECT status, wave, extract(epoch FROM next_wave_at - now()) AS due_in_s
                FROM requests WHERE id = :id
                """),
                {"id": request_id},
            )
        ).one()
    return dict(row._mapping)


async def events_of(engine: AsyncEngine, request_id: str, kind: str) -> list[dict[str, Any]]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT data FROM request_events WHERE request_id = :id AND kind = :kind"),
            {"id": request_id, "kind": kind},
        )
        return [row.data for row in rows]


def pusher(app: FastAPI) -> FakePusher:
    fake: FakePusher = app.state.dispatcher.pusher
    return fake


async def test_the_first_wave_alerts_the_top_k_by_score(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "HelperA", 200, skills=("mechanic",))
    await add_helper(db, "HelperB", 0, 300)
    await add_helper(db, "HelperC", -1500, skills=("mechanic",))
    await add_helper(db, "HelperD", 0, -800, skills=("has_car",))
    await add_helper(db, "HelperE", 1900, trust=5, skills=("has_car",))
    await add_helper(db, "HelperF", -1000)
    await add_helper(db, "HelperG", 0, 1800)
    await add_helper(db, "HelperH", 2500, skills=("mechanic",))
    request_id = await post(member)

    result = await app.state.matching.run_once()

    rows = await alerted(db, request_id)
    assert names(rows) == ["HelperA", "HelperD", "HelperB", "HelperC", "HelperE"]
    assert rows[0]["score_parts"] == pytest.approx(
        {"proximity": 0.9, "skill": 1.0, "trust": 0.2, "response": 0.5}, abs=0.01
    )
    assert [row["push_status"] for row in rows] == ["sent"] * 5
    assert result.waves[0].candidates == 7
    assert await events_of(db, request_id, "wave_matched") == [
        {
            "wave": 1,
            "radius_m": 2000,
            "candidates": 7,
            "chosen": 5,
            "query_ms": pytest.approx(5, abs=200),
        }
    ]
    [sent] = await events_of(db, request_id, "alerts_sent")
    assert (sent["wave"], sent["alerted"], sent["sent"]) == (1, 5, 5)
    async with db.connect() as conn:
        received = await conn.scalar(
            text("SELECT alerts_received FROM users WHERE nickname = 'HelperA'")
        )
    assert received == 1
    state = await request_state(db, request_id)
    assert (state["status"], state["wave"]) == ("open", 1)
    assert 295 < state["due_in_s"] <= 300, "the next wave is due 5 minutes later"


async def test_who_is_never_alerted(app: FastAPI, member: AsyncClient, db: AsyncEngine) -> None:
    me = (await member.get("/me")).json()
    author = UUID(me["id"])
    await member.put("/me/helper", json={"available": True})
    await member.put("/me/position", json={"lon": TUNIS_CENTRE[0], "lat": TUNIS_CENTRE[1]})
    async with db.begin() as conn:
        await subscribe(conn, author, "author")

    await add_helper(db, "Control", 1000)
    await add_helper(db, "Unavailable", 900, available=False)
    await add_helper(db, "NoDevice", 800, subscribed=False)
    banned = await add_helper(db, "Banned", 700)
    narrow = await add_helper(db, "NarrowZone", 1000, kind="zone", radius_m=500)
    busy = await add_helper(db, "Busy", 600)
    tired = await add_helper(db, "Tired", 500)
    rested = await add_helper(db, "Rested", 1100)
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE users SET banned_at = now() WHERE id = :id"), {"id": banned}
        )
    async with db.begin() as conn:
        neighbour: UUID = await conn.scalar(
            text("INSERT INTO users (nickname) VALUES ('Neighbour') RETURNING id")
        )
    elsewhere = await bare_request(db, neighbour)
    async with db.begin() as conn:
        assert (await conn.execute(ACCEPT, {"id": elsewhere, "helper_id": busy})).scalar()
        await conn.execute(INSERT_ASSIGNMENT, {"request_id": elsewhere, "helper_id": busy})
    for helper, age in ((tired, timedelta(minutes=10)), (rested, timedelta(hours=2))):
        for _ in range(3):
            other = await bare_request(db, neighbour)
            async with db.begin() as conn:
                await conn.execute(
                    text("""
                    INSERT INTO alerts (request_id, helper_id, wave, distance_m, score,
                                        score_parts, sent_at)
                    VALUES (:r, :h, 1, 100, 0.5, '{}', now() - CAST(:age AS interval))
                    """),
                    {"r": other, "h": helper, "age": age},
                )
    request_id = await post(member, urgency=3)

    await app.state.matching.run_once()

    assert sorted(names(await alerted(db, request_id))) == ["Control", "Rested"]
    assert narrow


async def test_blood_alerts_only_blood_donors(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "NotADonor", 300, skills=("health_worker", "has_car"))
    await add_helper(db, "Donor", 1500, skills=("blood_donor",))
    request_id = await post(member, category="medical", need="blood", title="Sang O-", urgency=3)

    await app.state.matching.run_once()

    assert names(await alerted(db, request_id)) == ["Donor"]


async def test_waves_widen_then_stop_after_three(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    for name, east_m in (("Wave1", 1000), ("Wave2", 3000), ("Wave3", 7000), ("Never", 9000)):
        await add_helper(db, name, east_m)
    me = (await member.get("/me")).json()
    async with db.begin() as conn:
        await subscribe(conn, UUID(me["id"]), "author")
    request_id = await post(member, urgency=1, category="essentials", need="food", title="Food")

    for wave in (1, 2, 3):
        result = await app.state.matching.run_once()
        assert [w.wave for w in result.waves] == [wave]
        assert names(await alerted(db, request_id), wave) == [f"Wave{wave}"]
        assert 595 < (await request_state(db, request_id))["due_in_s"] <= 600
        await force_due(db, request_id)

    radii = [e["radius_m"] for e in events.of("wave.sent")]
    assert radii == [1500, 4000, 8000]

    result = await app.state.matching.run_once()
    assert result.waves == []
    assert result.no_helper_yet == [UUID(request_id)]
    assert "Never" not in names(await alerted(db, request_id))
    state = await request_state(db, request_id)
    assert (state["status"], state["wave"], state["due_in_s"]) == ("open", 3, None)
    [notice] = events.of("notice")
    assert notice["kind"] == "no_helper_yet"
    assert notice["message"].startswith("No helper has accepted yet. Your pin stays visible until")
    [push] = pusher(app).payloads("no_helper_yet")
    assert push["text"] == notice["message"]
    assert (await app.state.matching.run_once()).no_helper_yet == []


async def test_medical_notices_carry_the_emergency_numbers(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request_id = await post(member, category="medical", need="medicine", title="Insuline")
    for _ in range(4):
        await app.state.matching.run_once()
        await force_due(db, request_id)
    [notice] = events.of("notice")
    assert "SAMU 190" in notice["message"]
    assert "Protection civile 198" in notice["message"]


async def test_accepting_stops_the_waves_and_withdrawing_reopens(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    first = await add_helper(db, "First", 500)
    await add_helper(db, "Second", 3000)
    request_id = await post(member)
    await app.state.matching.run_once()
    assert names(await alerted(db, request_id)) == ["First"]

    async with db.begin() as conn:
        assert (await conn.execute(ACCEPT, {"id": request_id, "helper_id": first})).scalar() == (
            "accepted"
        )
        await conn.execute(INSERT_ASSIGNMENT, {"request_id": request_id, "helper_id": first})
    assert (await request_state(db, request_id))["due_in_s"] is None
    await force_due(db, request_id)
    assert (await app.state.matching.run_once()).waves == []

    async with db.begin() as conn:
        await conn.execute(
            text("""
            UPDATE requests SET status = 'open', accepted_count = accepted_count - 1,
                   accepted_at = NULL, wave = LEAST(wave, 2), next_wave_at = now()
            WHERE id = :id
            """),
            {"id": request_id},
        )
        await conn.execute(
            text("UPDATE assignments SET withdrawn_at = now() WHERE request_id = :id"),
            {"id": request_id},
        )
    await app.state.matching.run_once()
    assert names(await alerted(db, request_id), 2) == ["Second"]


def test_official_requests_alert_three_helpers_per_free_place() -> None:
    assert matching.wave_size(3, official=False, capacity=10, accepted=0) == 8
    assert matching.wave_size(2, official=True, capacity=10, accepted=2) == 24
    assert matching.wave_size(2, official=True, capacity=2, accepted=1) == 5


async def test_the_push_carries_no_exact_location_and_acks_come_back(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "Phone", 1000)
    request_id = await post(member, urgency=3)
    await app.state.matching.run_once()

    [(subscription, message)] = pusher(app).sent
    payload = message.payload
    alert_id = payload["alert_id"]
    assert subscription.endpoint == "https://push.example/Phone"
    assert set(payload) == {
        "type",
        "alert_id",
        "request_id",
        "category",
        "need",
        "urgency",
        "title",
        "area_label",
        "distance_km",
        "ack",
    }
    assert (message.ttl_s, message.urgency) == (120, "high")
    assert message.topic == request_id.replace("-", "")
    assert len(message.topic) == 32
    assert payload["distance_km"] * 2 == int(payload["distance_km"] * 2), "0.5 km steps"
    assert not find_leaks(json.dumps(payload), [Secret("exact", point=TUNIS_CENTRE)], "push")
    assert payload["ack"] == ack_token("test-session-secret-0123456789abcdef", alert_id)

    worker = make_client(app)
    ack = {"ack": payload["ack"]}
    assert (await worker.post(f"/alerts/{alert_id}/delivered", json=ack)).status_code == 204
    assert (await worker.post(f"/alerts/{alert_id}/delivered", json=ack)).status_code == 204
    [delivered] = await events_of(db, request_id, "alert_delivered")
    assert delivered["alert_id"] == alert_id
    assert delivered["ms"] >= 0
    assert (await worker.post(f"/alerts/{alert_id}/opened", json=ack)).status_code == 204
    assert len(await events_of(db, request_id, "alert_opened")) == 1

    forged = await worker.post(f"/alerts/{alert_id}/opened", json={"ack": "A" * 22})
    assert (forged.status_code, forged.json()["error"]["code"]) == (403, "forbidden")
    missing_id = alert_id + 1000
    missing = await worker.post(
        f"/alerts/{missing_id}/delivered",
        json={"ack": ack_token("test-session-secret-0123456789abcdef", missing_id)},
    )
    assert missing.status_code == 404
    no_header = make_client(app, csrf=False)
    assert (await no_header.post(f"/alerts/{alert_id}/opened", json=ack)).status_code == 403


async def test_gone_devices_are_forgotten_and_failures_kept(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "GonePhone", 500)
    await add_helper(db, "FlakyPhone", 700)
    pusher(app).answers = {
        "https://push.example/GonePhone": "gone",
        "https://push.example/FlakyPhone": "failed",
    }
    request_id = await post(member)
    await app.state.matching.run_once()

    statuses = {row["nickname"]: row["push_status"] for row in await alerted(db, request_id)}
    assert statuses == {"GonePhone": "gone", "FlakyPhone": "failed"}
    async with db.connect() as conn:
        left = (await conn.scalars(text("SELECT endpoint FROM push_subscriptions"))).all()
    assert left == ["https://push.example/FlakyPhone"]


async def test_simulated_helpers_go_to_the_sink_and_only_they_are_drawn(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    await add_helper(db, "SimHelper", 400, 300, simulated=True, subscribed=False)
    real = await add_helper(db, "RealHelper", -600)
    request_id = await post(member, urgency=3)
    await app.state.matching.run_once()

    statuses = {row["nickname"]: row["push_status"] for row in await alerted(db, request_id)}
    assert statuses == {"SimHelper": "simulated", "RealHelper": "sent"}
    [sunk] = app.state.sim_sink.recent
    assert str(sunk.request_id) == request_id
    assert [p["type"] for p in pusher(app).payloads()] == ["alert"], "only the real one pushed"

    [wave] = events.of("wave.sent")
    sim_lon, sim_lat = offset(400, 300)
    assert wave["sim_helpers"] == [
        {"lon": pytest.approx(sim_lon, abs=1e-9), "lat": pytest.approx(sim_lat, abs=1e-9)}
    ]
    assert (wave["center"]["lon"], wave["center"]["lat"]) != TUNIS_CENTRE, "the public point"
    created = [(e, a) for e, _, a in events.sent if e["type"] == "alert.created"]
    assert [audience.users for _, audience in created] == [frozenset({real})]
    assert created[0][0]["alert"]["distance_km"] in (0.0, 0.5, 1.0)


async def test_a_new_request_is_claimed_while_its_events_are_being_written(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "QuickHelper", 300)
    request_id = await post(member, urgency=3)
    async with db.connect() as conn:
        await conn.execute(
            text("INSERT INTO request_events (request_id, kind) VALUES (:id, 'pinned')"),
            {"id": request_id},
        )
        result = await app.state.matching.run_once()
        await conn.rollback()
    assert [str(wave.request_id) for wave in result.waves] == [request_id]


class HeldPusher(FakePusher):
    def __init__(self) -> None:
        super().__init__()
        self.release = asyncio.Event()

    async def send(self, subscription: Any, message: Any) -> Any:
        await self.release.wait()
        return await super().send(subscription, message)


async def test_open_apps_hear_of_an_alert_before_the_push_service_answers(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    await add_helper(db, "SlowPhone", 300)
    held = HeldPusher()
    app.state.dispatcher.pusher = held
    await post(member, urgency=3)
    run = asyncio.create_task(app.state.matching.run_once())
    for _ in range(300):
        if events.of("alert.created"):
            break
        await asyncio.sleep(0.01)

    assert len(events.of("alert.created")) == 1, "sent as soon as the wave commits"
    assert held.sent == []
    assert not run.done()
    assert events.of("wave.sent") == [], "wave.sent waits for the pushes (6.4 step 4)"
    held.release.set()
    await run
    assert len(held.sent) == 1
    assert len(events.of("wave.sent")) == 1


async def test_helper_settings_and_zones(member: AsyncClient, db: AsyncEngine) -> None:
    me = (
        await member.put(
            "/me/helper",
            json={"available": True, "skills": ["mechanic", "has_car"], "default_radius_m": 8000},
        )
    ).json()
    assert me["helper"] | {"zones": []} == {
        "available": True,
        "skills": ["has_car", "mechanic"],
        "default_radius_m": 8000,
        "zones": [],
    }
    me = (await member.put("/me/helper", json={"available": False})).json()
    assert (me["helper"]["available"], me["helper"]["default_radius_m"]) == (False, 8000)

    zones = [
        {"label": "Home", "lon": 10.18, "lat": 36.81, "radius_m": 3000},
        {"label": "Work", "lon": 10.25, "lat": 36.85, "radius_m": 1500},
    ]
    me = (await member.put("/me/zones", json={"zones": zones})).json()
    assert me["helper"]["zones"] == zones
    me = (await member.put("/me/zones", json={"zones": zones[:1]})).json()
    assert me["helper"]["zones"] == zones[:1]
    too_many = await member.put("/me/zones", json={"zones": [*zones, zones[0]]})
    assert too_many.status_code == 422
    abroad = await member.put(
        "/me/zones", json={"zones": [{"label": "Rome", "lon": 12.5, "lat": 41.9, "radius_m": 900}]}
    )
    assert abroad.status_code == 422
    narrow = await member.put(
        "/me/zones", json={"zones": [{"label": "X", "lon": 10.2, "lat": 36.8, "radius_m": 100}]}
    )
    assert narrow.status_code == 422


async def test_positions_skip_small_recent_moves(member: AsyncClient, db: AsyncEngine) -> None:
    async def seen() -> tuple[float, float]:
        async with db.connect() as conn:
            row = (
                await conn.execute(
                    text(
                        "SELECT ST_X(geog::geometry), ST_Y(geog::geometry) FROM helper_points "
                        "WHERE kind = 'last_seen'"
                    )
                )
            ).one()
        return row[0], row[1]

    start = offset(0)
    assert (
        await member.put("/me/position", json={"lon": start[0], "lat": start[1]})
    ).status_code == 204
    near = offset(100)
    await member.put("/me/position", json={"lon": near[0], "lat": near[1]})
    assert await seen() == pytest.approx(start), "100 m within 2 minutes: ignored"
    far = offset(500)
    await member.put("/me/position", json={"lon": far[0], "lat": far[1]})
    assert await seen() == pytest.approx(far)
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE helper_points SET expires_at = expires_at - interval '3 minutes'")
        )
    await member.put("/me/position", json={"lon": near[0], "lat": near[1]})
    assert await seen() == pytest.approx(near)


async def test_push_devices(app: FastAPI, member: AsyncClient, db: AsyncEngine) -> None:
    device = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
        "keys": {"p256dh": "BPk", "auth": "xyz"},
    }
    assert (await member.post("/me/push", json=device)).status_code == 204
    assert (await member.post("/me/push", json=device)).status_code == 204
    assert (await member.get("/me")).json()["push_devices"] == 1
    other = make_client(app)
    await sign_in(other, "NightOwl")
    await other.post("/me/push", json=device)
    assert (await member.get("/me")).json()["push_devices"] == 0
    assert (await other.get("/me")).json()["push_devices"] == 1
    gone = await other.request("DELETE", "/me/push", json={"endpoint": device["endpoint"]})
    assert gone.status_code == 204
    assert (await other.get("/me")).json()["push_devices"] == 0
    insecure = await member.post("/me/push", json=device | {"endpoint": "http://x.example/1"})
    assert insecure.status_code == 422


async def test_the_inbox_and_not_now(app: FastAPI, member: AsyncClient, db: AsyncEngine) -> None:
    helper = make_client(app)
    me = await sign_in(helper, "InboxHeron")
    await helper.put("/me/helper", json={"available": True})
    spot = offset(1200)
    await helper.put("/me/position", json={"lon": spot[0], "lat": spot[1]})
    async with db.begin() as conn:
        await subscribe(conn, UUID(me["id"]), "inbox")
    request_id = await post(member, description="Près de la station.")
    await app.state.matching.run_once()

    inbox = (await helper.get("/me/alerts")).json()
    assert inbox["active"] == []
    [alert] = inbox["alerts"]
    assert alert["request"]["id"] == request_id
    assert alert["distance_km"] in (1.0, 1.5)
    assert alert["request"]["distance_km"] == alert["distance_km"]
    assert "exact" not in alert["request"]

    assert (await helper.post(f"/requests/{request_id}/decline")).status_code == 204
    assert (await helper.post(f"/requests/{request_id}/decline")).status_code == 204
    assert (await helper.get("/me/alerts")).json()["alerts"] == []
    assert len(await events_of(db, request_id, "declined")) == 1
    stranger = make_client(app)
    await sign_in(stranger, "NeverAlerted")
    refused = await stranger.post(f"/requests/{request_id}/decline")
    assert (refused.status_code, refused.json()["error"]["code"]) == (403, "forbidden")


def test_a_connection_gets_map_events_in_view_and_its_own() -> None:
    me = UUID(int=1)
    connection = Connection(user_id=me, admin=False, bbox=(10.0, 36.7, 10.3, 36.9))
    assert connection.wants(Audience(point=(10.18, 36.8)))
    assert not connection.wants(Audience(point=(10.5, 36.8)))
    assert connection.wants(Audience(users=frozenset({me})))
    assert not connection.wants(Audience(users=frozenset({UUID(int=2)})))
    assert not connection.wants(Audience(admins=True))
    anonymous = Connection(user_id=None, admin=False)
    assert not anonymous.wants(Audience(point=(10.18, 36.8))), "no view yet"
