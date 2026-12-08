import re
from typing import Any

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.dev.privacy_audit import Secret, find_leaks
from app.observability.metrics import Rate, Registry, quantile
from app.observability.timing import DbTime, server_timing
from app.realtime.hub import Audience
from app.routers.ws import Connection, set_metrics
from tests.conftest import (
    ADMIN_ORIGIN,
    TUNIS_CENTRE,
    Events,
    FakePusher,
    make_client,
    request_body,
    sign_in,
)
from tests.test_matching import add_helper, post

TIMING = re.compile(r'^app;dur=(\d+\.\d), db;dur=(\d+\.\d);desc="(\d+) quer(?:y|ies)"$')


def timing(response: Any) -> tuple[float, float, int]:
    found = TIMING.match(response.headers["server-timing"])
    assert found, response.headers["server-timing"]
    return float(found[1]), float(found[2]), int(found[3])


async def test_every_response_carries_server_timing(client: AsyncClient) -> None:
    app_ms, db_ms, queries = timing(await client.get("/healthz"))
    assert (db_ms, queries) == (0.0, 0)
    assert app_ms >= 0

    app_ms, db_ms, queries = timing(await client.get("/readyz"))
    assert queries == 1, "the database ping"
    assert 0 < db_ms <= app_ms

    missing = await client.get("/requests/00000000-0000-0000-0000-000000000000")
    assert missing.status_code == 404
    assert timing(missing)[2] >= 1, "error answers are timed too"


async def test_server_timing_counts_every_statement_of_a_request(member: AsyncClient) -> None:
    posted = await member.post("/requests", json=request_body())
    _, db_ms, queries = timing(posted)
    assert queries >= 5, "author lock, insert, events, the author's view"
    assert db_ms > 0


async def test_timing_allow_origin_goes_to_allowed_origins_only(client: AsyncClient) -> None:
    allowed = await client.get("/healthz", headers={"Origin": ADMIN_ORIGIN})
    assert allowed.headers["timing-allow-origin"] == ADMIN_ORIGIN
    assert "Server-Timing" in allowed.headers["access-control-expose-headers"]
    foreign = await client.get("/healthz", headers={"Origin": "https://evil.example"})
    assert "timing-allow-origin" not in foreign.headers


def test_the_header_reads_queries_in_the_singular_too() -> None:
    assert server_timing(1.25, DbTime(0.5, 1)) == 'app;dur=1.2, db;dur=0.5;desc="1 query"'


def test_quantiles_and_rates() -> None:
    assert quantile([], 0.5) is None
    values = [float(v) for v in range(1, 101)]
    assert (quantile(values, 0.5), quantile(values, 0.95), quantile(values, 0.99)) == (
        50.0,
        95.0,
        99.0,
    )
    rate = Rate()
    for second in range(100, 120):
        rate.hit(second + 0.5, 3)
    assert rate.per_second(120.2) == 3.0, "the last 10 whole seconds"
    assert rate.per_second(200.0) == 0.0


def test_routes_are_keyed_by_template_and_only_5xx_are_errors() -> None:
    now = [1000.0]
    registry = Registry(clock=lambda: now[0])
    for ms, status in ((10.0, 200), (20.0, 404), (30.0, 500)):
        registry.observe("GET /requests/{request_id}", ms, status)
    stats = registry.routes["GET /requests/{request_id}"]
    assert (stats.count, stats.errors) == (3, 1)
    now[0] = 1012.0
    series = stats.series(now[0])
    assert len(series) == 60, "5 minutes in 5 s steps"
    assert [(p.count, p.p50, p.p95) for p in series if p.count] == [(3, 20.0, 30.0)]


async def test_the_registry_records_route_templates(app: FastAPI, client: AsyncClient) -> None:
    for _ in range(3):
        await client.get("/requests/00000000-0000-0000-0000-000000000000")
    await client.get("/no-such-page")
    routes = app.state.metrics.routes
    assert routes["GET /requests/{request_id}"].count == 3
    assert not any("00000000" in route for route in routes), "never a raw path"
    assert not any("no-such-page" in route for route in routes)


async def test_metrics_are_for_admins_only(app: FastAPI, member: AsyncClient) -> None:
    stranger = make_client(app)
    await sign_in(stranger, "NotAdmin")
    for path in ("/admin/metrics", "/admin/metrics/histograms", "/admin/db/top-queries"):
        assert (await stranger.get(path)).status_code == 403
    assert (await make_client(app).get("/admin/metrics")).status_code == 401


async def test_the_life_of_a_request_is_measured(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "RealPhone", 400)
    await add_helper(db, "SimHelper", 600, simulated=True)
    request_id = await post(member, urgency=3)
    for _ in range(2):
        await member.get("/pins", params={"bbox": "10.0,36.7,10.3,36.9"})
    await app.state.matching.run_once()

    pushed: FakePusher = app.state.dispatcher.pusher
    [(_, message)] = pushed.sent
    worker = make_client(app)
    ack = {"ack": message.payload["ack"]}
    assert (
        await worker.post(f"/alerts/{message.payload['alert_id']}/delivered", json=ack)
    ).is_success
    [simulated] = list(app.state.sim_sink.recent)
    sim_ack = {"ack": simulated.payload["ack"]}
    assert (await worker.post(f"/alerts/{simulated.alert_id}/delivered", json=sim_ack)).is_success

    phone = make_client(app)
    await sign_in(phone, "RealPhone")
    assert (await phone.post(f"/requests/{request_id}/accept")).status_code == 200

    snapshot = (await member.get("/admin/metrics")).json()
    routes = {route["route"]: route for route in snapshot["routes"]}
    assert routes["GET /pins"]["count"] == 2
    assert routes["GET /pins"]["p95_ms"] > 0
    assert routes["POST /requests"]["count"] == 1
    assert routes["POST /requests/{request_id}/accept"]["count"] == 1
    assert snapshot["post_to_first_alert_ms"]["count"] == 1
    assert 0 < snapshot["post_to_first_alert_ms"]["p50"] < 5000
    assert snapshot["alert_to_delivered_ms"]["count"] == 1, "the real phone only, never the sim"
    assert snapshot["alert_to_accepted_s"]["count"] == 1
    assert snapshot["matching_query_ms"]["count"] == 1
    assert snapshot["wave_duration_ms"]["count"] == 1
    assert snapshot["pins_live"] == 1
    assert snapshot["db_pool_size"] == 20
    assert snapshot["uptime_s"] >= 0

    histograms = {h["measure"]: h for h in (await member.get("/admin/metrics/histograms")).json()}
    assert set(histograms) == {
        "post_to_first_alert_ms",
        "alert_to_delivered_ms",
        "alert_to_accepted_s",
    }
    first = histograms["post_to_first_alert_ms"]
    assert sum(b["count"] for b in first["bins"]) == first["count"] == 1
    assert first["bins"][0]["lo"] == 0
    assert first["bins"][-1]["hi"] is None

    latency = (await member.get("/admin/metrics/latency", params={"route": "GET /pins"})).json()
    assert latency["step_s"] == 5
    assert len(latency["points"]) == 60
    assert sum(point["count"] for point in latency["points"]) == 2
    unknown = await member.get("/admin/metrics/latency", params={"route": "GET /nothing"})
    assert all(point["count"] == 0 for point in unknown.json()["points"])


async def test_the_inspector_reads_every_step_without_coordinates(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    await add_helper(db, "NearOne", 300, skills=("mechanic",))
    await add_helper(db, "NearTwo", 900, simulated=True)
    exact = (TUNIS_CENTRE[0] + 0.001234, TUNIS_CENTRE[1] + 0.000987)
    request_id = await post(member, urgency=2, lon=exact[0], lat=exact[1])
    await app.state.labeler.idle()
    await app.state.matching.run_once()
    near = make_client(app)
    await sign_in(near, "NearOne")
    assert (await near.post(f"/requests/{request_id}/accept")).status_code == 200

    listed = (await member.get("/admin/requests", params={"limit": 5})).json()
    assert [row["id"] for row in listed] == [request_id]
    assert (listed[0]["wave"], listed[0]["alerted"]) == (1, 2)
    assert listed[0]["post_to_first_alert_ms"] > 0

    response = await member.get(f"/admin/requests/{request_id}/timeline")
    assert response.status_code == 200
    found = response.json()
    kinds = [event["kind"] for event in found["events"]]
    assert kinds[:2] == ["posted", "pinned"]
    assert {"area_labeled", "wave_matched", "alerts_sent", "accepted"} <= set(kinds)
    since = [event["ms_since_posted"] for event in found["events"]]
    assert since == sorted(since)
    assert since[0] >= 0

    [wave] = found["waves"]
    assert (wave["wave"], wave["radius_m"], wave["chosen"], wave["accepted"]) == (1, 2000, 2, 1)
    assert wave["candidates"] == 2
    assert wave["query_ms"] >= 0
    alerts = {alert["helper"]["nickname"]: alert for alert in found["alerts"]}
    assert set(alerts) == {"NearOne", "NearTwo"}
    assert alerts["NearOne"]["response"] == "accepted"
    assert alerts["NearTwo"]["is_simulated"] is True
    assert set(alerts["NearOne"]["score_parts"]) == {"proximity", "skill", "trust", "response"}
    for alert in found["alerts"]:
        assert alert["distance_km"] * 10 == int(alert["distance_km"] * 10), "0.1 km steps"
    assert not find_leaks(response.text, [Secret("the exact point", point=exact)], "timeline")
    assert '"user_id"' not in response.text
    assert '"helper_id"' not in response.text

    missing = await member.get("/admin/requests/00000000-0000-0000-0000-000000000000/timeline")
    assert missing.status_code == 404


async def test_top_queries_come_from_pg_stat_statements(member: AsyncClient) -> None:
    await member.get("/pins", params={"bbox": "10.0,36.7,10.3,36.9"})
    response = await member.get("/admin/db/top-queries")
    assert response.status_code == 200
    rows = response.json()
    assert 1 <= len(rows) <= 10
    totals = [row["total_ms"] for row in rows]
    assert totals == sorted(totals, reverse=True)
    assert all(row["calls"] >= 1 for row in rows)
    assert not any("pg_stat_statements" in row["query"] for row in rows)


async def test_metrics_tick_reaches_admins_who_turned_it_on(app: FastAPI, events: Events) -> None:
    hub = app.state.hub
    admin = Connection(user_id=None, admin=True)
    other = Connection(user_id=None, admin=False)
    set_metrics(hub, other, True)
    assert not hub.metrics_wanted(), "only admins may turn metrics on"
    set_metrics(hub, admin, True)
    assert hub.metrics_wanted()
    await app.state.ticker.tick()
    [(event, _, audience)] = [sent for sent in events.sent if sent[0]["type"] == "metrics.tick"]
    assert admin.wants(audience)
    assert not other.wants(audience)
    assert not Connection(user_id=None, admin=True, bbox=(7, 30, 12, 38)).wants(audience)
    assert event["metrics"]["ws_connections"] == 0
    set_metrics(hub, admin, False)
    assert not hub.metrics_wanted()
    assert not Connection(user_id=None, admin=False).wants(Audience(metrics=True))
