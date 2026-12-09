import json
from pathlib import Path
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain.catalog import CATEGORIES, NEEDS
from app.domain.privacy import MAX_OFFSET_M
from app.routers.meta import build_meta
from app.schemas.ws import server_event_adapter
from tests.conftest import ADMIN_ORIGIN, distance_m, make_client, make_settings, sign_in

OPENAPI_JSON = Path(__file__).resolve().parent.parent / "openapi.json"
GRAND_TUNIS = "9.9,36.6,10.45,37.0"


def _request_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "category": "transport",
        "need": "flat_tire",
        "urgency": 2,
        "title": "Pneu crevé sur l'avenue",
        "lon": 10.1815,
        "lat": 36.8065,
        "turnstile_token": "XXXX.DUMMY.TOKEN",
    }
    body.update(overrides)
    return body


async def test_openapi_json_is_current(app: FastAPI) -> None:
    committed = json.loads(OPENAPI_JSON.read_text(encoding="utf-8"))
    assert app.openapi() == committed, "api/openapi.json is stale: run `make openapi`"


def _api_routes(app: FastAPI) -> list[tuple[str, set[str], str]]:
    return [
        (context.path or "", context.methods or set(), context.name or "")
        for context in iter_route_contexts(app.routes)
        if isinstance(context.original_route, APIRoute)
    ]


def test_operation_ids_are_unique(app: FastAPI) -> None:
    names = [name for _, _, name in _api_routes(app)]
    assert len(names) > 50
    assert len(names) == len(set(names))


def test_dev_routes_are_not_mounted_in_prod() -> None:
    from app.main import create_app

    prod = create_app(
        make_settings(
            faz3a_env="prod",
            session_secret="x" * 40,
            cookie_secure=True,
            turnstile_secret="0x" + "a" * 30,
            resend_api_key="re_test",
            email_from="Faz3a <no-reply@example.com>",
            ai_provider="groq",
            groq_api_key="gsk_test",
        )
    )
    paths = {path for path, _, _ in _api_routes(prod)}
    assert not [path for path in paths if path.startswith("/dev")]
    assert "/pins" in paths


async def test_meta_serves_the_catalog(member: AsyncClient) -> None:
    response = await member.get("/meta")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=3600"
    meta = response.json()
    assert [category["id"] for category in meta["categories"]] == list(CATEGORIES)
    needs = {need["id"]: need for category in meta["categories"] for need in category["needs"]}
    assert set(needs) == set(NEEDS)
    assert needs["blood"]["required_skill"] == "blood_donor"
    assert needs["generator"]["required_skill"] == "has_generator"
    assert needs["flat_tire"]["ttl_hours"] == 2
    numbers = {entry["name"]: entry["number"] for entry in meta["emergency_numbers"]}
    assert numbers == {
        "SAMU": "190",
        "Protection civile": "198",
        "Police": "197",
        "Garde nationale": "193",
    }
    assert meta["dev_tools"] is True


def test_meta_says_prod_has_no_dev_tools() -> None:
    prod = make_settings(
        faz3a_env="prod",
        session_secret="x" * 40,
        cookie_secure=True,
        turnstile_secret="0x" + "a" * 30,
        resend_api_key="re_test",
        email_from="Faz3a <no-reply@example.com>",
        ai_provider="groq",
        groq_api_key="gsk_test",
    )
    assert build_meta(prod).dev_tools is False


@pytest.mark.parametrize(
    "bbox",
    ["10,36,10.5", "a,b,c,d", "10.5,36,10,37", "8,33,11.5,37", "nan,36,10,37"],
)
async def test_pins_rejects_a_bad_bbox(member: AsyncClient, bbox: str) -> None:
    response = await member.get("/pins", params={"bbox": bbox})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


async def test_every_get_route_answers(app: FastAPI, member: AsyncClient, db: AsyncEngine) -> None:
    from tests.test_offers import body as offer_body

    posted = await member.post("/requests", json=_request_body())
    assert posted.status_code == 201, posted.text
    simulated = make_client(app)
    await sign_in(simulated, "SimAuthor")
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE users SET is_simulated = true WHERE nickname = 'SimAuthor'")
        )
    by_simulated = await simulated.post("/requests", json=_request_body())
    assert by_simulated.status_code == 201, by_simulated.text
    org = await member.post(
        "/orgs",
        json={
            "name": "Cedar Clinic",
            "kind": "hospital",
            "city": "Tunis",
            "contact_email": "contact@cedar.example.tn",
        },
    )
    assert org.status_code == 201, org.text
    offered = await member.post("/offers", json=offer_body())
    assert offered.status_code == 201, offered.text
    interested = await simulated.post(f"/offers/{offered.json()['id']}/interest", json={})
    assert interested.status_code == 201, interested.text
    path_values = {
        "request_id": posted.json()["id"],
        "org_id": org.json()["id"],
        "alert_id": "101",
        "report_id": "1",
        "nickname": "SandFox",
        "offer_id": offered.json()["id"],
        "exchange_id": interested.json()["exchange"]["id"],
    }
    queries = {
        "/pins": {"bbox": GRAND_TUNIS},
        "/offers": {"lat": "36.8065", "lon": "10.1815"},
        "/geo/search": {"q": "Tunis"},
        "/admin/metrics/latency": {"route": "GET /pins"},
    }
    stubs = {
        "/dev/requests/{request_id}/exact": {
            **path_values,
            "request_id": by_simulated.json()["id"],
        },
    }
    checked = 0
    for template, methods, _ in _api_routes(app):
        if "GET" not in methods:
            continue
        values = stubs.get(template, path_values)
        response = await member.get(template.format(**values), params=queries.get(template))
        assert response.status_code == 200, f"GET {template}: {response.text}"
        checked += 1
    assert checked >= 20


async def test_post_request_returns_the_authors_view(member: AsyncClient) -> None:
    response = await member.post("/requests", json=_request_body())
    assert response.status_code == 201
    request = response.json()
    assert request["my_role"] == "author"
    assert request["status"] == "open"
    assert request["radius_m"] == 300
    exact = (request["exact"]["lon"], request["exact"]["lat"])
    public = (request["lon"], request["lat"])
    assert distance_m(exact, public) <= MAX_OFFSET_M + 1


@pytest.mark.parametrize(
    ("overrides", "where"),
    [
        ({"lon": 2.35, "lat": 48.85}, "lon"),
        ({"need": "blood"}, "need"),
        ({"urgency": 4}, "urgency"),
        ({"title": "ab"}, "title"),
        ({"lng": 10.2}, "lng"),
    ],
)
async def test_post_request_validates(
    member: AsyncClient, overrides: dict[str, object], where: str
) -> None:
    response = await member.post("/requests", json=_request_body(**overrides))
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert any(
        where in ".".join(field["loc"]) or where in field["message"] for field in error["fields"]
    )


async def test_public_reads_never_carry_the_exact_point(member: AsyncClient) -> None:
    posted = (await member.post("/requests", json=_request_body())).json()
    response = await member.get(f"/requests/{posted['id']}")
    body = response.json()
    assert response.status_code == 200
    assert "exact" not in body
    assert "navigation" not in body
    assert body["author"].keys() == {"nickname", "trust_level", "is_org"}


async def test_unknown_request_is_a_404_envelope(member: AsyncClient) -> None:
    response = await member.get(f"/requests/{UUID(int=1)}")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


async def test_ai_chat_streams_server_sent_events(member: AsyncClient) -> None:
    body = {"messages": [{"role": "user", "content": "How does Faz3a work?"}]}
    async with member.stream("POST", "/ai/chat", json=body) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        events = [
            json.loads(line.removeprefix("data: "))
            async for line in response.aiter_lines()
            if line.startswith("data: ")
        ]
    assert events[-1] == {"type": "done", "text": ""}
    assert "190" in "".join(event["text"] for event in events)


async def test_ai_draft_returns_a_catalog_need(member: AsyncClient) -> None:
    response = await member.post("/ai/draft", json={"text": "karhba tay7a panne fi l'autoroute"})
    assert response.status_code == 200
    draft = response.json()
    assert draft["need"] in NEEDS
    assert NEEDS[draft["need"]].category == draft["category"]


def test_ws_server_events_validate() -> None:
    pin = {
        "id": "5f0c6a1e-8a51-4c1e-9d0b-2d6f3b8a9c10",
        "category": "transport",
        "need": "flat_tire",
        "urgency": 2,
        "title": "Pneu crevé sur l'avenue",
        "is_official": False,
        "status": "open",
        "lon": 10.18,
        "lat": 36.81,
        "radius_m": 300,
        "area_label": "El Menzah, Ariana",
        "org_name": None,
        "capacity": 1,
        "accepted_count": 0,
        "created_at": "2026-12-06T10:00:00Z",
        "expires_at": "2026-12-06T12:00:00Z",
    }
    event = server_event_adapter.validate_python({"type": "pin.created", "pin": pin})
    assert event.type == "pin.created"


def test_ws_accepts_client_messages() -> None:
    from starlette.testclient import TestClient

    from app.main import create_app

    origin = {"origin": ADMIN_ORIGIN}
    with (
        TestClient(create_app(make_settings())) as http,
        http.websocket_connect("/ws", headers=origin) as ws,
    ):
        ws.send_json({"type": "view", "bbox": [10.0, 36.7, 10.4, 36.9]})
        ws.send_text("not json")
        ws.send_json({"type": "metrics", "on": True})
