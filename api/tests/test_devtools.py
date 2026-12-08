import asyncio
import json
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.dev import simulator as sim_module
from app.realtime.hub import Audience
from tests.conftest import Events, make_client, request_body, sign_in

EXACT = (10.176543, 36.812345)
ZONE = (10.223456, 36.845678)


async def _real_author(app: FastAPI, db: AsyncEngine) -> AsyncClient:
    author = make_client(app)
    me = await sign_in(author, "RealHeron")
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE users SET email = 'heron@example.tn' WHERE id = :id"), {"id": me["id"]}
        )
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, label, geog, radius_m)
            VALUES (:id, 'zone', 'Home', ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                    2000)
            """),
            {"id": me["id"], "lon": ZONE[0], "lat": ZONE[1]},
        )
    return author


async def _make_simulated(db: AsyncEngine, nickname: str) -> None:
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE users SET is_simulated = true WHERE nickname = :n"), {"n": nickname}
        )


async def test_the_privacy_audit_finds_nothing_in_a_healthy_api(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    author = await _real_author(app, db)
    posted = await author.post("/requests", json=request_body(lon=EXACT[0], lat=EXACT[1]))
    assert posted.status_code == 201
    await app.state.labeler.idle()

    response = await client.post("/dev/privacy-audit")
    assert response.status_code == 200, response.text
    audit = response.json()
    assert audit["leaks"] == []
    assert audit["responses_checked"] >= 60, "every GET route, as three people"
    assert audit["ws_events_checked"] >= 2, "pin.created and the area label's pin.updated"

    async with db.connect() as conn:
        left = await conn.scalar(
            text("""
            SELECT count(*) FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE u.nickname IN ('PrivacyProbe', 'PrivacyProbeAdmin')
            """)
        )
    assert left == 0


async def test_the_privacy_audit_reports_a_leak_in_plain_words(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    author = await _real_author(app, db)
    posted = await author.post("/requests", json=request_body(lon=EXACT[0], lat=EXACT[1]))
    pin = posted.json()
    leaked = json.dumps({"type": "pin.updated", "pin": {**pin, "lon": EXACT[0], "lat": EXACT[1]}})
    app.state.audit_recorder.events.append((leaked, Audience(point=(pin["lon"], pin["lat"]))))

    leaks = (await client.post("/dev/privacy-audit")).json()["leaks"]
    assert {
        "where": "the pin.updated event to anonymous",
        "what": "the exact point of RealHeron's request",
    } in leaks
    assert all("RealHeron" in leak["what"] for leak in leaks)
    assert not any("10.176543" in leak["what"] + leak["where"] for leak in leaks), (
        "names, never values"
    )


async def test_the_exact_point_is_served_for_simulated_requests_only(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    real = await _real_author(app, db)
    real_id = (await real.post("/requests", json=request_body())).json()["id"]
    assert (await client.get(f"/dev/requests/{real_id}/exact")).status_code == 404

    simulated = make_client(app)
    await sign_in(simulated, "SimHeron")
    await _make_simulated(db, "SimHeron")
    posted = await simulated.post("/requests", json=request_body(lon=EXACT[0], lat=EXACT[1]))
    found = (await client.get(f"/dev/requests/{posted.json()['id']}/exact")).json()
    assert (found["exact"]["lon"], found["exact"]["lat"]) == pytest.approx(EXACT)
    assert (found["public"]["lon"], found["public"]["lat"]) == (
        posted.json()["lon"],
        posted.json()["lat"],
    )
    assert found["radius_m"] == 300
    assert 0 < found["offset_m"] <= 180


async def test_the_simulator_needs_a_seeded_city(client: AsyncClient, db: AsyncEngine) -> None:
    response = await client.post("/dev/sim/start", json={})
    assert response.status_code == 409
    assert "Seed" in response.json()["error"]["message"]
    status = (await client.get("/dev/sim/status")).json()
    assert (status["running"], status["settings"]) == (False, None)


async def test_a_simulated_city_posts_answers_confirms_and_rates(
    app: FastAPI,
    client: AsyncClient,
    db: AsyncEngine,
    events: Events,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seeded = await client.post("/dev/seed", json={"helpers": 400, "requests": 0, "replace": True})
    assert seeded.status_code == 200
    monkeypatch.setattr(sim_module, "CONFIRM_AFTER_S", (0.0, 1.0))
    monkeypatch.setattr(sim_module, "CONFIRM_CHECK_S", 0.05)
    settings = {"posts_per_min": 300, "accept_prob": 1.0, "time_scale": 100}
    started = await client.post("/dev/sim/start", json=settings)
    assert started.status_code == 200, started.text
    assert started.json()["running"] is True

    status: dict[str, Any] = {}
    for _ in range(150):
        await app.state.matching.run_once()
        await asyncio.sleep(0.1)
        status = (await client.get("/dev/sim/status")).json()
        if status["counters"]["rated"] >= 1:
            break
    stopped = (await client.post("/dev/sim/stop")).json()
    counters = stopped["counters"]
    assert stopped["running"] is False
    assert counters["posted"] >= 1
    assert counters["alerts"] >= counters["delivered"] >= counters["opened"] >= 1
    assert counters["accepted"] >= 1
    assert counters["confirmed"] >= 1
    assert counters["rated"] >= 1
    assert counters["errors"] == 0, status

    routes = app.state.metrics.routes
    for route in (
        "POST /requests",
        "POST /alerts/{alert_id}/delivered",
        "POST /requests/{request_id}/accept",
        "POST /requests/{request_id}/confirm",
        "POST /requests/{request_id}/rating",
    ):
        assert routes[route].count >= 1, route
    async with db.connect() as conn:
        request_id: UUID = await conn.scalar(
            text("SELECT id FROM requests WHERE status = 'confirmed' LIMIT 1")
        )
        kinds = set(
            (
                await conn.scalars(
                    text("SELECT kind FROM request_events WHERE request_id = :id"),
                    {"id": request_id},
                )
            ).all()
        )
        labels = set((await conn.scalars(text("SELECT DISTINCT area_label FROM requests"))).all())
        sessions = await conn.scalar(
            text("""
            SELECT count(*) FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE u.is_simulated
            """)
        )
    assert {
        "posted",
        "pinned",
        "wave_matched",
        "alerts_sent",
        "alert_delivered",
        "accepted",
    } <= kinds
    assert {"confirmed", "rated"} <= kinds
    assert labels <= {"Grand Tunis", "Sfax", "Sousse", None}, "no Nominatim for made-up spots"
    assert sessions == 0, "stopping forgets the simulated sessions"

    [first, *_] = events.of("sim.accepted")
    assert set(first) == {"type", "request_id", "helper", "center"}
    simulated_ids = {event["request_id"] for event in events.of("sim.accepted")}
    assert simulated_ids, "only simulated helpers accept here"
