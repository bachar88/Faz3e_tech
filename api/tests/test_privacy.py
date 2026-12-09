from datetime import datetime
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.dev.audit import get_route_templates
from app.dev.privacy_audit import Secret, find_leaks
from app.domain.catalog import TUNISIA_BBOX
from app.domain.matching import TUNIS
from app.domain.privacy import MAX_OFFSET_M, PUBLIC_RADIUS_M
from app.routers.ws import Connection
from app.store import requests as store
from tests.conftest import Events, FakeGeocoder, make_client, request_body, sign_in

EXACT = (10.176543, 36.812345)
ZONE = (10.223456, 36.845678)
SEEN = (10.198765, 36.831234)
EMAIL = "author.heron@example.tn"


async def _private_author(app: FastAPI, engine: AsyncEngine) -> tuple[AsyncClient, dict[str, Any]]:
    author = make_client(app)
    me = await sign_in(author, "AuthorHeron")
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET email = :email WHERE id = :id"), {"email": EMAIL, "id": me["id"]}
        )
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, label, geog, radius_m, expires_at) VALUES
              (:id, 'zone', 'Home', ST_SetSRID(ST_MakePoint(:zlon, :zlat), 4326)::geography,
               2000, NULL),
              (:id, 'last_seen', NULL, ST_SetSRID(ST_MakePoint(:slon, :slat), 4326)::geography,
               2000, now() + interval '2 hours')
            """),
            {"id": me["id"], "zlon": ZONE[0], "zlat": ZONE[1], "slon": SEEN[0], "slat": SEEN[1]},
        )
    return author, me


async def test_no_get_route_or_live_event_reveals_private_data(
    app: FastAPI, db: AsyncEngine, events: Events
) -> None:
    from tests.test_offers import body as offer_body

    author, author_me = await _private_author(app, db)
    posted = await author.post(
        "/requests",
        json=request_body(lon=EXACT[0], lat=EXACT[1], description="Near the pharmacy."),
    )
    assert posted.status_code == 201, posted.text
    request_id = posted.json()["id"]
    await app.state.labeler.idle()

    stranger, anonymous, admin = make_client(app), make_client(app), make_client(app)
    stranger_me = await sign_in(stranger, "StrangerOwl")
    admin_me = await sign_in(admin, "AuditNightOwl", admin=True)
    org = await author.post(
        "/orgs",
        json={
            "name": "Heron Relief",
            "kind": "association",
            "city": "Ariana",
            "contact_email": "desk@heron-relief.example.tn",
        },
    )
    assert org.status_code == 201, org.text
    report = {"target_type": "user", "target_id": "AuthorHeron", "reason": "other"}
    assert (await stranger.post("/reports", json=report)).status_code == 204
    app.state.hub.watch_started(UUID(request_id))
    assert (await author.post(f"/requests/{request_id}/renew")).status_code == 200
    message = {"body": "I'm in front of the pharmacy, blue door."}
    assert (await author.post(f"/requests/{request_id}/messages", json=message)).status_code == 201
    offer = await author.post(
        "/offers",
        json={
            **offer_body(),
            "lat": EXACT[1],
            "lon": EXACT[0],
            "meeting": "Private bakery side door",
        },
    )
    assert offer.status_code == 201, offer.text
    recipient = make_client(app)
    await sign_in(recipient, "OfferPrivacyRecipient")
    interest = await recipient.post(f"/offers/{offer.json()['id']}/interest", json={})
    assert interest.status_code == 201, interest.text
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, geog, radius_m, expires_at)
            VALUES (:id, 'last_seen', ST_SetSRID(ST_MakePoint(10.19, 36.83), 4326)::geography,
                    2000, now() + interval '2 hours')
            """),
            {"id": stranger_me["id"]},
        )

    secrets = [
        Secret("the exact point of AuthorHeron's request", point=EXACT),
        Secret("AuthorHeron's email", text=EMAIL),
        Secret("AuthorHeron's user id", text=author_me["id"]),
        Secret("AuthorHeron's help zone", point=ZONE),
        Secret("AuthorHeron's last-seen position", point=SEEN),
        Secret("the offer's private meeting point", text="Private bakery side door"),
    ]
    values = {
        "request_id": request_id,
        "org_id": org.json()["id"],
        "alert_id": "1",
        "report_id": "1",
        "nickname": "AuthorHeron",
        "offer_id": offer.json()["id"],
        "exchange_id": interest.json()["exchange"]["id"],
    }
    queries = {
        "/pins": {"bbox": "9.9,36.6,10.45,37.0"},
        "/offers": {"lat": "36.81", "lon": "10.18"},
        "/geo/search": {"q": "Menzah"},
        "/admin/metrics/latency": {"route": "GET /pins"},
    }
    leaks = []
    answered = 0
    for who, client in (
        ("anonymous", anonymous),
        ("an unrelated user", stranger),
        ("an admin", admin),
    ):
        for template in get_route_templates(app):
            response = await client.get(template.format(**values), params=queries.get(template))
            answered += response.status_code == 200
            leaks += find_leaks(response.text, secrets, f"GET {template} as {who}")

    public = (await stranger.get(f"/requests/{request_id}")).json()
    assert public["distance_km"] is not None
    assert public["distance_km"] * 2 == int(public["distance_km"] * 2), "0.5 km steps"

    everywhere = TUNISIA_BBOX
    connections = [
        ("anonymous", Connection(user_id=None, admin=False, bbox=everywhere)),
        (
            "an unrelated user",
            Connection(user_id=UUID(stranger_me["id"]), admin=False, bbox=everywhere),
        ),
        (
            "an admin watching the request",
            Connection(
                user_id=UUID(admin_me["id"]),
                admin=True,
                bbox=everywhere,
                watching=UUID(request_id),
            ),
        ),
    ]
    seen_events = 0
    seen_types = set()
    for event, payload, audience in events.sent:
        for who, connection in connections:
            if connection.wants(audience):
                seen_events += 1
                seen_types.add(event["type"])
                leaks += find_leaks(payload, secrets, f"the {event['type']} event to {who}")
    assert {"pin.created", "pin.updated", "request.updated"} <= seen_types
    assert "message.created" not in seen_types, "a chat reaches its members only"
    app.state.hub.watch_ended(UUID(request_id))

    assert answered >= 30, "enough routes answered to make the scan meaningful"
    assert seen_events >= 3
    assert [str(leak) for leak in leaks] == []

    location = await author.get(f"/requests/{request_id}/location")
    assert find_leaks(location.text, secrets[:1], "control")


def test_the_scanner_matches_coordinates_at_their_own_precision() -> None:
    secret = [Secret("x", point=(10.176543, 36.812345))]
    assert find_leaks('{"lat": 36.812}', secret, "a")
    assert find_leaks('{"lat": 36.8123}', secret, "b")
    assert find_leaks("destination=36.812345,10.176543", secret, "c")
    assert not find_leaks('{"lat": 36.81}', secret, "d"), "2 decimals is about 1 km: allowed"
    assert not find_leaks('{"lat": 36.81302468135}', secret, "e"), "a public point 100 m away"


async def test_area_labels_come_from_the_public_point(app: FastAPI, member: AsyncClient) -> None:
    posted = (await member.post("/requests", json=request_body(lon=EXACT[0], lat=EXACT[1]))).json()
    await app.state.labeler.idle()
    geocoder: FakeGeocoder = app.state.labeler.geocoder
    assert geocoder.asked == [(posted["lon"], posted["lat"])]
    assert geocoder.asked[0] != EXACT


_WEST, _SOUTH, _EAST, _NORTH = TUNISIA_BBOX


@pytest.fixture
async def fuzz_author(db: AsyncEngine) -> UUID:
    async with db.begin() as conn:
        author_id: UUID = await conn.scalar(
            text("INSERT INTO users (nickname) VALUES ('FuzzAuthor') RETURNING id")
        )
    return author_id


@settings(
    max_examples=1000, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture]
)
@given(
    lon=st.floats(_WEST, _EAST, allow_nan=False),
    lat=st.floats(_SOUTH, _NORTH, allow_nan=False),
)
async def test_the_public_point_is_drawn_once_inside_the_rough_area(
    app: FastAPI, client: AsyncClient, fuzz_author: UUID, lon: float, lat: float
) -> None:
    async with app.state.sessionmaker() as db:
        request_id = await store.insert_request(
            db,
            store.NewRequest(
                author_id=fuzz_author,
                category="essentials",
                need="water",
                urgency=1,
                title="Water",
                description=None,
                lon=lon,
                lat=lat,
            ),
        )
        await db.commit()
        row = (
            await db.execute(
                text("""
                SELECT ST_Distance(exact_geog, public_geog) AS offset_m, public_radius_m,
                       ST_X(exact_geog::geometry) AS lon, ST_Y(exact_geog::geometry) AS lat
                FROM requests WHERE id = :id
                """),
                {"id": request_id},
            )
        ).one()
    assert (row.lon, row.lat) == pytest.approx((lon, lat), abs=1e-9)
    assert 0 < row.offset_m <= MAX_OFFSET_M + 1e-6, "at most 180 m, never the centre"
    assert row.offset_m < row.public_radius_m == PUBLIC_RADIUS_M, "inside the 300 m circle"

    first = (await client.get(f"/requests/{request_id}")).json()
    second = (await client.get(f"/requests/{request_id}")).json()
    assert (first["lon"], first["lat"]) == (second["lon"], second["lat"]), "never redrawn"
    assert (first["lon"], first["lat"]) != (lon, lat)


async def _closed_request(engine: AsyncEngine, author: UUID, closed_days_ago: float) -> UUID:
    async with engine.begin() as conn:
        request_id: UUID = await conn.scalar(
            text("""
            INSERT INTO requests (author_id, category, need, urgency, title, exact_geog,
                                  public_geog, public_radius_m, status, expires_at, closed_at)
            VALUES (:author, 'essentials', 'food', 1, 'Food',
                    ST_SetSRID(ST_MakePoint(10.18, 36.80), 4326)::geography,
                    ST_SetSRID(ST_MakePoint(10.181, 36.801), 4326)::geography, 300, 'cancelled',
                    now(), now() - make_interval(secs => :days * 86400))
            RETURNING id
            """),
            {"author": author, "days": closed_days_ago},
        )
        await conn.execute(
            text("INSERT INTO messages (request_id, sender_id, body) VALUES (:id, :author, 'hi')"),
            {"id": request_id, "author": author},
        )
    return request_id


async def test_the_daily_purge_forgets_chats_then_exact_points(
    app: FastAPI, db: AsyncEngine, fuzz_author: UUID
) -> None:
    recent = await _closed_request(db, fuzz_author, 2)
    week_old = await _closed_request(db, fuzz_author, 8)
    month_old = await _closed_request(db, fuzz_author, 31)
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO sessions (token_hash, user_id, expires_at)
            VALUES ('\\x01', :id, now() - interval '1 day'),
                   ('\\x02', :id, now() + interval '1 day')
            """),
            {"id": fuzz_author},
        )

    matching = app.state.matching
    before_three = await matching.run_once(now=datetime(2026, 12, 6, 2, 30, tzinfo=TUNIS))
    assert before_three.purged is None, "the purge waits for 03:00 Africa/Tunis"
    result = await matching.run_once(now=datetime(2026, 12, 6, 3, 5, tzinfo=TUNIS))
    assert result.purged == store.Purged(messages=2, exact_points=1, sessions=1, email_codes=0)
    again = await matching.run_once(now=datetime(2026, 12, 6, 15, 0, tzinfo=TUNIS))
    assert again.purged is None, "once a day"

    async with db.connect() as conn:
        rows = {
            row.id: row
            for row in await conn.execute(
                text("""
                SELECT r.id, r.exact_geog IS NOT NULL AS has_exact,
                       (SELECT count(*) FROM messages m WHERE m.request_id = r.id) AS messages,
                       (SELECT count(*) FROM request_events e
                        WHERE e.request_id = r.id AND e.kind = 'purged') AS purged
                FROM requests r
                """)
            )
        }
    assert (rows[recent].has_exact, rows[recent].messages) == (True, 1)
    assert (rows[week_old].has_exact, rows[week_old].messages) == (True, 0)
    assert (rows[month_old].has_exact, rows[month_old].messages, rows[month_old].purged) == (
        False,
        0,
        1,
    )
