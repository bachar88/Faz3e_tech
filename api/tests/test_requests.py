import time
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.domain.privacy import MAX_OFFSET_M
from app.geo.nominatim import REVERSE_URL, Nominatim, area_label
from app.geo.photon import SEARCH_URL, Photon
from app.queries import INSERT_ASSIGNMENT
from tests.conftest import TUNIS_CENTRE, Events, distance_m, make_client, request_body, sign_in

GRAND_TUNIS = "9.9,36.6,10.45,37.0"


def _distance_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    return distance_m(a, b)


async def _post(client: AsyncClient, **overrides: object) -> dict[str, Any]:
    response = await client.post("/requests", json=request_body(**overrides))
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


async def _kinds(engine: AsyncEngine, request_id: str) -> list[str]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT kind FROM request_events WHERE request_id = :id ORDER BY id"),
            {"id": request_id},
        )
        return [row.kind for row in rows]


async def test_posting_returns_the_authors_view_and_pins_the_rough_area(
    app: FastAPI, member: AsyncClient, db: AsyncEngine, events: Events
) -> None:
    request = await _post(member, description="Near the roundabout.")
    assert request["my_role"] == "author"
    assert request["status"] == "open"
    assert request["exact"] == {"lon": TUNIS_CENTRE[0], "lat": TUNIS_CENTRE[1]}
    assert request["radius_m"] == 300
    assert 0 < _distance_m(TUNIS_CENTRE, (request["lon"], request["lat"])) <= MAX_OFFSET_M + 1
    assert request["author"] == {"nickname": "BlueFalcon", "trust_level": 1, "is_org": False}
    assert request["navigation"]["google_maps"].endswith("destination=36.806500,10.181500")
    created = datetime.fromisoformat(request["created_at"])
    assert datetime.fromisoformat(request["expires_at"]) - created == timedelta(hours=2)

    assert await _kinds(db, request["id"]) == ["posted", "pinned"]
    [created_event] = events.of("pin.created")
    assert created_event["pin"]["id"] == request["id"]
    assert (created_event["pin"]["lon"], created_event["pin"]["lat"]) == (
        request["lon"],
        request["lat"],
    )
    assert "exact" not in created_event["pin"]
    assert app.state.matching.signal.is_set(), "matching wakes at once"

    await app.state.labeler.idle()
    assert await _kinds(db, request["id"]) == ["posted", "pinned", "area_labeled"]
    [updated] = events.of("pin.updated")
    assert updated["pin"]["area_label"] == "El Menzah, Ariana"
    assert (await member.get(f"/requests/{request['id']}")).json()["area_label"] == (
        "El Menzah, Ariana"
    )


async def test_an_area_label_wakes_the_matching_loop_again(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request = await _post(member)
    await app.state.labeler.idle()
    async with db.begin() as conn:
        await conn.execute(
            text("UPDATE requests SET area_label = NULL WHERE id = :id"), {"id": request["id"]}
        )
    app.state.matching.signal.clear()
    await app.state.labeler.label(UUID(request["id"]))
    assert app.state.matching.signal.is_set()


async def test_posting_needs_the_bot_check(member: AsyncClient, db: AsyncEngine) -> None:
    response = await member.post("/requests", json=request_body(turnstile_token="fail"))
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "turnstile_failed"
    async with db.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM requests")) == 0


async def test_a_person_has_2_live_requests_and_5_posts_a_day(member: AsyncClient) -> None:
    first = await _post(member)
    await _post(member)
    third = await member.post("/requests", json=request_body())
    assert third.status_code == 409
    assert third.json()["error"]["code"] == "too_many_open_requests"

    await member.post(f"/requests/{first['id']}/cancel")
    posted = 2
    while posted < 5:
        request = await _post(member)
        await member.post(f"/requests/{request['id']}/cancel")
        posted += 1
    sixth = await member.post("/requests", json=request_body())
    assert sixth.status_code == 429
    assert sixth.json()["error"]["code"] == "rate_limited"


async def test_posting_requires_a_signed_in_unbanned_person(
    client: AsyncClient, db: AsyncEngine
) -> None:
    assert (await client.post("/requests", json=request_body())).status_code == 401
    await sign_in(client, "BannedPoster")
    async with db.begin() as conn:
        await conn.execute(text("UPDATE users SET banned_at = now()"))
    assert (await client.post("/requests", json=request_body())).status_code == 403


@pytest.mark.parametrize(
    ("overrides", "where"),
    [
        ({"lon": 2.35, "lat": 48.85}, "lon"),
        ({"need": "blood"}, "need"),
        ({"urgency": 4}, "urgency"),
        ({"title": "ab"}, "title"),
        ({"description": "x" * 501}, "description"),
    ],
)
async def test_posting_validates(
    member: AsyncClient, overrides: dict[str, object], where: str
) -> None:
    response = await member.post("/requests", json=request_body(**overrides))
    assert response.status_code == 422
    fields = response.json()["error"]["fields"]
    assert any(where in ".".join(f["loc"]) or where in f["message"] for f in fields)


async def test_pins_are_live_requests_in_view_most_urgent_then_newest(
    member: AsyncClient, app: FastAPI
) -> None:
    other = make_client(app)
    await sign_in(other, "SecondPoster")
    calm = await _post(member, urgency=1, need="water", category="essentials", title="Eau")
    urgent = await _post(member, urgency=3, need="medicine", category="medical", title="Insuline")
    newer_calm = await _post(other, urgency=1, need="food", category="essentials", title="Repas")
    sfax = await _post(other, lon=10.7603, lat=34.7406)
    await member.post(f"/requests/{calm['id']}/cancel")

    response = await member.get("/pins", params={"bbox": GRAND_TUNIS})
    assert response.status_code == 200
    collection = response.json()
    assert collection["type"] == "FeatureCollection"
    ids = [feature["id"] for feature in collection["features"]]
    assert ids == [urgent["id"], newer_calm["id"]], "no cancelled pin, nothing outside the view"
    assert sfax["id"] not in ids
    for feature in collection["features"]:
        properties = feature["properties"]
        assert feature["geometry"] == {
            "type": "Point",
            "coordinates": [properties["lon"], properties["lat"]],
        }
        assert {"exact", "navigation", "author", "description"}.isdisjoint(properties)

    limited = await member.get("/pins", params={"bbox": GRAND_TUNIS, "limit": 1})
    assert [feature["id"] for feature in limited.json()["features"]] == [urgent["id"]]


@pytest.mark.parametrize("bbox", ["10,36,10.5", "a,b,c,d", "10.5,36,10,37", "8,33,11.5,37"])
async def test_pins_reject_a_bad_bbox(client: AsyncClient, bbox: str) -> None:
    response = await client.get("/pins", params={"bbox": bbox})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


async def test_anyone_reads_the_public_view_with_a_rounded_distance(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request = await _post(member, description="Près de la pharmacie.")
    anonymous = await make_client(app).get(f"/requests/{request['id']}")
    assert anonymous.status_code == 200
    public = anonymous.json()
    assert {"exact", "navigation", "helpers", "my_role"}.isdisjoint(public)
    assert public["author"] == {"nickname": "BlueFalcon", "trust_level": 1, "is_org": False}
    assert public["description"] == "Près de la pharmacie."
    assert public["distance_km"] is None, "no position, no distance"

    viewer = make_client(app)
    me = await sign_in(viewer, "NearbyViewer")
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, geog, radius_m, expires_at)
            SELECT :id, 'last_seen', ST_Project(public_geog, 2200, 0), 2000,
                   now() + interval '2 hours'
            FROM requests WHERE id = :request
            """),
            {"id": me["id"], "request": request["id"]},
        )
    seen = (await viewer.get(f"/requests/{request['id']}")).json()
    assert seen["distance_km"] == 2.0, "from the public point, rounded to 0.5 km"


async def test_unknown_request_is_a_404(client: AsyncClient) -> None:
    response = await client.get("/requests/00000000-0000-0000-0000-000000000000")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


async def test_the_exact_location_is_for_the_author_and_accepted_helpers(
    app: FastAPI, member: AsyncClient, db: AsyncEngine
) -> None:
    request = await _post(member)
    path = f"/requests/{request['id']}/location"
    own = await member.get(path)
    assert own.status_code == 200
    assert own.json()["exact"] == {"lon": TUNIS_CENTRE[0], "lat": TUNIS_CENTRE[1]}
    assert (
        own.json()["navigation"]["waze"]
        == "https://waze.com/ul?ll=36.806500,10.181500&navigate=yes"
    )

    assert (await make_client(app).get(path)).status_code == 401
    helper = make_client(app)
    helper_me = await sign_in(helper, "AcceptedHelper")
    refused = await helper.get(path)
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "forbidden"

    async with db.begin() as conn:
        await conn.execute(
            INSERT_ASSIGNMENT, {"request_id": request["id"], "helper_id": helper_me["id"]}
        )
    assert (await helper.get(path)).json()["exact"] == own.json()["exact"]

    async with db.begin() as conn:
        await conn.execute(text("UPDATE assignments SET withdrawn_at = now()"))
    assert (await helper.get(path)).status_code == 403, "a withdrawn helper loses the point"

    async with db.begin() as conn:
        await conn.execute(text("UPDATE requests SET exact_geog = NULL"))
    purged = await member.get(path)
    assert purged.status_code == 404, "gone after the retention purge"


async def test_my_requests_are_mine_newest_first(app: FastAPI, member: AsyncClient) -> None:
    older = await _post(member)
    newer = await _post(member, need="breakdown", title="Batterie à plat")
    await member.post(f"/requests/{older['id']}/cancel")
    other = make_client(app)
    await sign_in(other, "SomeoneElse")
    await _post(other)

    mine = (await member.get("/me/requests")).json()
    assert [request["id"] for request in mine] == [newer["id"], older["id"]]
    assert {request["my_role"] for request in mine} == {"author"}
    assert all(request["exact"] is not None for request in mine)
    cancelled = (await member.get("/me/requests", params={"status": "cancelled"})).json()
    assert [request["id"] for request in cancelled] == [older["id"]]


def test_area_labels_are_the_neighbourhood_then_the_town() -> None:
    answer = {"address": {"suburb": "El Menzah", "city": "Ariana", "country": "Tunisie"}}
    assert area_label(answer) == "El Menzah, Ariana"
    assert area_label({"address": {"city": "Sfax"}}) == "Sfax"
    assert area_label({"address": {"town": "Hammamet", "city": "Hammamet"}}) == "Hammamet"
    assert area_label({"name": "Lac Tunis", "address": {}}) == "Lac Tunis"
    assert area_label({}) is None


async def test_nominatim_is_asked_politely_and_cached() -> None:
    asked: list[tuple[httpx.Request, float]] = []

    def nominatim(request: httpx.Request) -> httpx.Response:
        assert str(request.url).startswith(REVERSE_URL)
        asked.append((request, time.monotonic()))
        return httpx.Response(200, json={"address": {"suburb": "La Marsa", "city": "Tunis"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(nominatim)) as http:
        geocoder = Nominatim(http, "Faz3a/0.1 (test)")
        geocoder.MIN_INTERVAL_S = 0.3  # type: ignore[misc]
        assert await geocoder.reverse(10.3247, 36.8782) == "La Marsa, Tunis"
        assert await geocoder.reverse(10.32471, 36.87821) == "La Marsa, Tunis", "cached (3 dp)"
        await geocoder.reverse(10.2, 36.9)
    assert len(asked) == 2
    first, second = asked
    params = first[0].url.params
    assert (params["format"], params["zoom"], params["accept-language"]) == ("jsonv2", "14", "fr")
    assert first[0].headers["user-agent"] == "Faz3a/0.1 (test)"
    assert second[1] - first[1] >= 0.29, "at most one request per interval, app-wide"


async def test_photon_search_stays_in_tunisia_and_is_cached() -> None:
    asked: list[httpx.Request] = []

    def photon(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        feature = {
            "geometry": {"type": "Point", "coordinates": [10.1658, 36.8189]},
            "properties": {"name": "Bab Bhar", "district": "Médina", "city": "Tunis"},
        }
        return httpx.Response(200, json={"features": [feature]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(photon)) as http:
        search = Photon(http, "Faz3a/0.1 (test)")
        places = await search.search("Bab  Bhar", 5)
        again = await search.search("bab bhar", 5)
    assert [place.label for place in places] == ["Bab Bhar, Médina, Tunis"]
    assert again == places
    assert len(asked) == 1, "normalized queries share the cache"
    assert str(asked[0].url).startswith(SEARCH_URL)
    assert asked[0].url.params["bbox"] == "7.52,30.23,11.6,37.55"
    assert asked[0].url.params["lang"] == "fr"


async def test_geo_search_is_limited_per_ip(client: AsyncClient) -> None:
    for _ in range(60):
        assert (await client.get("/geo/search", params={"q": "Menzah"})).status_code == 200
    limited = await client.get("/geo/search", params={"q": "Menzah"})
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"
