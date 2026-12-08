import asyncio
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain.matching import wave_size
from app.store import trust as trust_store
from tests.conftest import Events, FakeGeocoder, FakePusher, make_client, request_body, sign_in
from tests.test_matching import add_helper, alerted, offset

CLINIC = (10.1658, 36.8188)
ORG = {
    "name": "Cedar Clinic",
    "kind": "hospital",
    "city": "Tunis",
    "contact_email": "contact@cedar-clinic.example.tn",
    "website": "https://cedar-clinic.example.tn",
}


def official_body(**overrides: object) -> dict[str, object]:
    body = request_body(
        category="medical",
        need="blood",
        urgency=2,
        title="Blood donors needed",
        lon=CLINIC[0],
        lat=CLINIC[1],
        capacity=5,
        blood_groups=["O+", "O-"],
    )
    body.update(overrides)
    return body


async def query(engine: AsyncEngine, sql: str, **params: object) -> list[Any]:
    async with engine.connect() as conn:
        return list((await conn.execute(text(sql), params)).all())


async def signed_in(app: FastAPI, nickname: str, *, admin: bool = False) -> AsyncClient:
    client = make_client(app)
    await sign_in(client, nickname, admin=admin)
    return client


async def verified_org(app: FastAPI, owner: AsyncClient) -> str:
    created = await owner.post("/orgs", json=ORG)
    assert created.status_code == 201, created.text
    org_id: str = created.json()["id"]
    admin = await signed_in(app, "ReviewOwl", admin=True)
    assert (await admin.post(f"/admin/orgs/{org_id}/verify")).status_code == 200
    return org_id


def pusher(app: FastAPI) -> FakePusher:
    fake: FakePusher = app.state.dispatcher.pusher
    return fake


async def test_an_organization_is_registered_verified_then_posts(
    app: FastAPI, db: AsyncEngine
) -> None:
    owner = await signed_in(app, "CedarClinic")
    created = await owner.post("/orgs", json=ORG)
    assert created.status_code == 201, created.text
    org = created.json()
    assert org == {
        "id": org["id"],
        "name": "Cedar Clinic",
        "kind": "hospital",
        "city": "Tunis",
        "verified": False,
    }
    assert (await owner.get(f"/orgs/{org['id']}")).json() == org, "anyone may read it"
    me = (await owner.get("/me")).json()
    assert [(o["name"], o["status"]) for o in me["orgs"]] == [("Cedar Clinic", "pending")]

    early = await owner.post(f"/orgs/{org['id']}/requests", json=official_body())
    assert early.status_code == 403
    assert early.json()["error"]["message"] == "This organization isn't verified yet."

    assert (await owner.get("/admin/orgs")).status_code == 403
    assert (await owner.post(f"/admin/orgs/{org['id']}/verify")).status_code == 403
    admin = await signed_in(app, "ReviewOwl", admin=True)
    queue = (await admin.get("/admin/orgs", params={"status": "pending"})).json()
    assert [(o["name"], o["owner"], o["contact_email"]) for o in queue] == [
        ("Cedar Clinic", "CedarClinic", ORG["contact_email"])
    ]
    verified = await admin.post(f"/admin/orgs/{org['id']}/verify")
    assert verified.json()["verified"] is True
    assert (await admin.get("/admin/orgs", params={"status": "pending"})).json() == []
    [row] = await query(
        db, "SELECT status, verified_at IS NOT NULL AS at, verified_by FROM organizations"
    )
    assert row.status == "verified"
    assert row.at
    assert str(row.verified_by) == (await admin.get("/me")).json()["id"]

    posted = await owner.post(f"/orgs/{org['id']}/requests", json=official_body())
    assert posted.status_code == 201, posted.text
    request = posted.json()
    assert request["is_official"] is True
    assert request["org_name"] == "Cedar Clinic"
    assert request["author"] == {"nickname": "CedarClinic", "trust_level": 1, "is_org": True}
    assert request["my_role"] == "author"
    assert request["capacity"] == 5
    assert request["blood_groups"] == ["O-", "O+"], "each once, in the usual order"
    public = (await make_client(app).get(f"/requests/{request['id']}")).json()
    assert public["is_official"] is True
    assert public["org_name"] == "Cedar Clinic"


async def test_only_the_owner_posts_and_only_while_verified(app: FastAPI, db: AsyncEngine) -> None:
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)

    stranger = await signed_in(app, "SandFox")
    response = await stranger.post(f"/orgs/{org_id}/requests", json=official_body())
    assert response.status_code == 403
    assert response.json()["error"]["message"] == "Only the organization's owner can post for it."
    missing = await owner.post(f"/orgs/{UUID(int=7)}/requests", json=official_body())
    assert missing.status_code == 404
    assert (await owner.get(f"/orgs/{UUID(int=7)}")).status_code == 404
    bot = await owner.post(f"/orgs/{org_id}/requests", json=official_body(turnstile_token="fail"))
    assert bot.json()["error"]["code"] == "turnstile_failed"
    anonymous = await make_client(app).post(f"/orgs/{org_id}/requests", json=official_body())
    assert anonymous.status_code == 401

    admin = await signed_in(app, "ReviewOwl", admin=True)
    rejected = await admin.post(f"/admin/orgs/{org_id}/reject")
    assert rejected.json()["verified"] is False
    after = await owner.post(f"/orgs/{org_id}/requests", json=official_body())
    assert after.status_code == 403
    assert (await admin.post(f"/admin/orgs/{UUID(int=7)}/verify")).status_code == 404
    [row] = await query(db, "SELECT count(*) AS n FROM requests")
    assert row.n == 0


@pytest.mark.parametrize(
    ("overrides", "where"),
    [
        ({"capacity": 0}, "capacity"),
        ({"capacity": 51}, "capacity"),
        ({"need": "oxygen", "blood_groups": ["A+"]}, "blood_groups"),
        ({"blood_groups": ["Z+"]}, "blood_groups"),
        ({"lon": 2.35, "lat": 48.85}, "lon"),
    ],
)
async def test_official_requests_validate(
    app: FastAPI, db: AsyncEngine, overrides: dict[str, object], where: str
) -> None:
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)
    response = await owner.post(f"/orgs/{org_id}/requests", json=official_body(**overrides))
    assert response.status_code == 422
    fields = response.json()["error"]["fields"]
    assert any(where in ".".join(f["loc"]) or where in f["message"] for f in fields)


async def test_an_organization_posts_at_most_20_a_day(app: FastAPI, db: AsyncEngine) -> None:
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)
    me = (await owner.get("/me")).json()
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO requests (author_id, org_id, is_official, category, need, urgency, title,
                                  exact_geog, public_geog, public_radius_m, status, expires_at,
                                  created_at, closed_at)
            SELECT :owner, :org, true, 'medical', 'blood', 2, 'Earlier call',
                   ST_SetSRID(ST_MakePoint(10.16, 36.81), 4326)::geography,
                   ST_SetSRID(ST_MakePoint(10.16, 36.81), 4326)::geography, 0, 'cancelled',
                   now(), now() - make_interval(hours => n), now()
            FROM generate_series(1, 19) AS n
            """),
            {"owner": me["id"], "org": org_id},
        )
    assert (await owner.post(f"/orgs/{org_id}/requests", json=official_body())).status_code == 201
    over = await owner.post(f"/orgs/{org_id}/requests", json=official_body())
    assert over.status_code == 429
    assert over.json()["error"]["code"] == "rate_limited"
    assert over.headers["retry-after"] == "3600"

    for _ in range(2):
        assert (await owner.post("/requests", json=request_body())).status_code == 201
    third = await owner.post("/requests", json=request_body())
    assert third.json()["error"]["code"] == "too_many_open_requests"


async def test_an_official_request_is_at_its_exact_public_address(
    app: FastAPI, db: AsyncEngine, events: Events
) -> None:
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)
    posted = (await owner.post(f"/orgs/{org_id}/requests", json=official_body())).json()
    await app.state.labeler.idle()

    assert (posted["lon"], posted["lat"]) == pytest.approx(CLINIC, abs=1e-9)
    assert (posted["exact"]["lon"], posted["exact"]["lat"]) == (posted["lon"], posted["lat"])
    assert posted["radius_m"] == 0
    [row] = await query(
        db,
        """
        SELECT ST_Equals(exact_geog::geometry, public_geog::geometry) AS same, public_radius_m
        FROM requests WHERE id = :id
        """,
        id=posted["id"],
    )
    assert row.same
    assert row.public_radius_m == 0

    anonymous = make_client(app)
    pins = (await anonymous.get("/pins", params={"bbox": "10.1,36.7,10.3,36.9"})).json()
    [pin] = [f for f in pins["features"] if f["id"] == posted["id"]]
    assert pin["geometry"]["coordinates"] == pytest.approx(list(CLINIC), abs=1e-9)
    assert pin["properties"]["radius_m"] == 0
    assert pin["properties"]["is_official"] is True
    [created] = events.of("pin.created")
    assert created["pin"]["radius_m"] == 0
    geocoder: FakeGeocoder = app.state.labeler.geocoder
    assert geocoder.asked == [pytest.approx(CLINIC, abs=1e-9)]
    [posted_event] = await query(
        db,
        "SELECT data FROM request_events WHERE request_id = :id AND kind = 'posted'",
        id=posted["id"],
    )
    assert posted_event.data == {"official": True, "capacity": 5}


async def test_an_official_request_takes_exactly_its_capacity(
    app: FastAPI, db: AsyncEngine
) -> None:
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)
    posted = (await owner.post(f"/orgs/{org_id}/requests", json=official_body(capacity=3))).json()
    donors = [await signed_in(app, f"Donor{index:02d}") for index in range(8)]

    responses = await asyncio.gather(
        *(donor.post(f"/requests/{posted['id']}/accept") for donor in donors)
    )
    outcomes = sorted(
        (r.status_code, r.json()["error"]["code"] if r.status_code >= 400 else None)
        for r in responses
    )
    assert outcomes == [(200, None)] * 3 + [(409, "request_taken")] * 5
    [row] = await query(
        db, "SELECT status, accepted_count FROM requests WHERE id = :id", id=posted["id"]
    )
    assert (row.status, row.accepted_count) == ("accepted", 3)
    view = (await owner.get(f"/requests/{posted['id']}/location")).json()
    assert view["exact"] == posted["exact"]


async def test_a_wave_for_an_official_request_alerts_three_per_free_place(
    app: FastAPI, db: AsyncEngine
) -> None:
    for index in range(14):
        await add_helper(db, f"Donor{index:02d}", 100 + 60 * index, skills=("blood_donor",))
    await add_helper(db, "NotADonor", 50, skills=("has_car",))
    owner = await signed_in(app, "CedarClinic")
    org_id = await verified_org(app, owner)
    lon, lat = offset(0)
    posted = await owner.post(
        f"/orgs/{org_id}/requests", json=official_body(capacity=4, lon=lon, lat=lat)
    )
    assert posted.status_code == 201, posted.text
    await app.state.matching.run_once()
    rows = await alerted(db, posted.json()["id"])
    assert len(rows) == wave_size(2, official=True, capacity=4, accepted=0) == 12
    assert "NotADonor" not in {row["nickname"] for row in rows}


async def _report(client: AsyncClient, target_type: str, target_id: str, **extra: Any) -> Any:
    body = {"target_type": target_type, "target_id": target_id, "reason": "scam", **extra}
    return await client.post("/reports", json=body)


async def test_reports_of_requests_users_and_messages(app: FastAPI, db: AsyncEngine) -> None:
    author = await signed_in(app, "AmberIbis")
    author_me = (await author.get("/me")).json()
    request = (await author.post("/requests", json=request_body())).json()
    helper = await signed_in(app, "BlueFalcon")
    assert (await helper.post(f"/requests/{request['id']}/accept")).status_code == 200
    message = (
        await helper.post(
            f"/requests/{request['id']}/messages", json={"body": "Send me 50 dinars first."}
        )
    ).json()
    stranger = await signed_in(app, "SandFox")

    for _ in range(2):
        response = await _report(stranger, "request", request["id"], details="Asks for money.")
        assert response.status_code == 204
    assert (await _report(author, "user", "BlueFalcon", reason="abuse")).status_code == 204
    assert (await _report(stranger, "message", str(message["id"]))).status_code == 404
    assert (await _report(author, "message", str(message["id"]))).status_code == 204

    for target_type, target_id in [
        ("request", str(UUID(int=3))),
        ("request", "not-a-uuid"),
        ("user", "NobodyHere"),
        ("message", "999999"),
        ("message", "12abc"),
    ]:
        missing = await _report(stranger, target_type, target_id)
        assert missing.status_code == 404, (target_type, target_id)
    for target_type, target_id in [("user", "AmberIbis"), ("request", request["id"])]:
        own = await _report(author, target_type, target_id)
        assert own.status_code == 422, "no reporting yourself"

    stored = await query(
        db,
        """
        SELECT p.target_type, p.target_id, s.nickname AS subject FROM reports p
        JOIN users s ON s.id = p.subject_id ORDER BY p.id
        """,
    )
    helper_id = (await helper.get("/me")).json()["id"]
    assert [tuple(row) for row in stored] == [
        ("request", request["id"], "AmberIbis"),
        ("user", helper_id, "BlueFalcon"),
        ("message", str(message["id"]), "BlueFalcon"),
    ]

    admin = await signed_in(app, "ReviewOwl", admin=True)
    listed = await admin.get("/admin/reports")
    assert helper_id not in listed.text
    assert author_me["id"] not in listed.text
    summary = [
        (r["target_type"], r["target_id"], r["subject"], r["reporter"], r["message"])
        for r in listed.json()
    ]
    assert summary == [
        ("request", request["id"], "AmberIbis", "SandFox", None),
        ("user", "BlueFalcon", "BlueFalcon", "AmberIbis", None),
        ("message", str(message["id"]), "BlueFalcon", "AmberIbis", "Send me 50 dinars first."),
    ]
    assert (await stranger.get("/admin/reports")).status_code == 403


async def test_an_upheld_report_caps_the_subjects_trust(app: FastAPI, db: AsyncEngine) -> None:
    author = await signed_in(app, "AmberIbis")
    request = (await author.post("/requests", json=request_body())).json()
    stranger = await signed_in(app, "SandFox")
    assert (await _report(stranger, "request", request["id"])).status_code == 204
    assert (await _report(stranger, "user", "AmberIbis", reason="fake")).status_code == 204
    author_id = UUID((await author.get("/me")).json()["id"])
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE users SET trust_level = 4 WHERE id = :id"), {"id": author_id}
        )

    admin = await signed_in(app, "ReviewOwl", admin=True)
    first, second = [r["id"] for r in (await admin.get("/admin/reports")).json()]
    dismiss = await admin.post(f"/admin/reports/{first}/resolve", json={"status": "dismissed"})
    assert dismiss.status_code == 204
    [row] = await query(db, "SELECT trust_level FROM users WHERE id = :id", id=author_id)
    assert row.trust_level == 4, "a dismissed report changes nothing"

    upheld = await admin.post(f"/admin/reports/{second}/resolve", json={"status": "upheld"})
    assert upheld.status_code == 204
    [row] = await query(db, "SELECT trust_level FROM users WHERE id = :id", id=author_id)
    assert row.trust_level == 1, "recomputed"
    async with app.state.sessionmaker() as session:
        standing, _ = await trust_store.recompute(session, author_id)
    assert standing.upheld_report

    again = await admin.post(f"/admin/reports/{second}/resolve", json={"status": "dismissed"})
    assert again.status_code == 409
    assert again.json()["error"]["message"] == "This report was already upheld."
    missing = await admin.post("/admin/reports/999999/resolve", json={"status": "upheld"})
    assert missing.status_code == 404
    bad = await admin.post(f"/admin/reports/{first}/resolve", json={"status": "open"})
    assert bad.status_code == 422
    resolved = (await admin.get("/admin/reports", params={"status": "upheld"})).json()
    assert [r["id"] for r in resolved] == [second]
    assert (await _report(stranger, "user", "AmberIbis", reason="fake")).status_code == 204
    assert len((await admin.get("/admin/reports", params={"status": "open"})).json()) == 1


async def test_a_ban_refuses_writes_and_takes_down_what_was_live(
    app: FastAPI, db: AsyncEngine, events: Events
) -> None:
    scammer = await signed_in(app, "SlyJackal")
    own = (await scammer.post("/requests", json=request_body(title="Free phones"))).json()
    author = await signed_in(app, "AmberIbis")
    await author.post(
        "/me/push",
        json={"endpoint": "https://push.example/amber", "keys": {"p256dh": "k", "auth": "a"}},
    )
    helped = (await author.post("/requests", json=request_body())).json()
    assert (await scammer.post(f"/requests/{helped['id']}/accept")).status_code == 200

    admin = await signed_in(app, "ReviewOwl", admin=True)
    assert (await admin.post("/admin/users/SlyJackal/ban")).status_code == 204

    states = {
        row.id: (row.status, row.accepted_count, row.next_wave_at)
        for row in await query(
            db,
            "SELECT id::text, status, accepted_count, next_wave_at IS NOT NULL AS next_wave_at "
            "FROM requests",
        )
    }
    assert states[own["id"]] == ("cancelled", 0, False)
    assert states[helped["id"]] == ("open", 0, True), "reopened for one more wave"
    [cancelled] = await query(
        db,
        "SELECT data FROM request_events WHERE request_id = :id AND kind = 'cancelled'",
        id=own["id"],
    )
    assert cancelled.data == {"from": "open", "by": "moderation"}
    assert [e["id"] for e in events.of("pin.removed")] == [own["id"]]
    assert helped["id"] in {e["pin"]["id"] for e in events.of("pin.updated")}
    [notice] = [p for p in pusher(app).payloads("withdrawn") if p["request_id"] == helped["id"]]
    assert "SlyJackal can't come after all" in notice["text"]

    for response in [
        await scammer.post("/requests", json=request_body()),
        await scammer.post(f"/requests/{helped['id']}/accept"),
        await scammer.post("/orgs", json=ORG),
        await _report(scammer, "user", "AmberIbis"),
    ]:
        assert response.status_code == 403
        assert response.json()["error"]["message"].startswith("This account is suspended.")
    assert (await scammer.get("/me")).status_code == 200
    assert (await scammer.get("/pins", params={"bbox": "10.1,36.7,10.3,36.9"})).status_code == 200

    assert (await admin.post("/admin/users/SlyJackal/ban")).status_code == 204
    assert (await admin.post("/admin/users/NobodyHere/ban")).status_code == 404
    assert (await admin.post("/admin/users/reviewowl/ban")).status_code == 409
    assert (await author.post("/admin/users/SlyJackal/ban")).status_code == 403
    [row] = await query(db, "SELECT count(*) AS n FROM users WHERE banned_at IS NOT NULL")
    assert row.n == 1
