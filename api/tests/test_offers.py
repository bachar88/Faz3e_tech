from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx import AsyncClient

from tests.conftest import make_client, sign_in


def body() -> dict[str, object]:
    return {
        "kind": "give",
        "category": "essentials",
        "title": "Power bank available",
        "description": "A charged power bank for someone nearby.",
        "area_label": "Tunis Centre",
        "lat": 36.8065,
        "lon": 10.1815,
        "meeting": "At the bakery on Rue de Marseille",
        "condition": "good",
        "expires_at": (datetime.now(UTC) + timedelta(days=3)).isoformat(),
    }


async def test_offer_reservation_chat_completion_and_rating(
    app: FastAPI, member: AsyncClient
) -> None:
    recipient = make_client(app)
    stranger = make_client(app)
    await sign_in(recipient, "OfferRecipient")
    await sign_in(stranger, "OfferStranger")

    created = await member.post("/offers", json=body())
    assert created.status_code == 201, created.text
    offer_id = created.json()["id"]
    listed = await stranger.get("/offers?lat=36.8065&lon=10.1815")
    assert listed.status_code == 200
    assert listed.json()[0]["id"] == offer_id
    assert "meeting" not in listed.json()[0]
    assert "private_lat" not in listed.json()[0]
    assert listed.json()[0]["lat"] == pytest.approx(36.81, abs=0.00001)

    interest = await recipient.post(
        f"/offers/{offer_id}/interest", json={"note": "I can come today"}
    )
    assert interest.status_code == 201, interest.text
    exchange_id = interest.json()["exchange"]["id"]
    assert "meeting" not in interest.json()
    assert (await stranger.get(f"/offers/exchanges/{exchange_id}")).status_code == 403
    assert (await stranger.post(f"/offers/{offer_id}/interest", json={})).status_code == 409
    assert (
        await recipient.post(f"/offers/exchanges/{exchange_id}/actions/accept")
    ).status_code == 409

    accepted = await member.post(f"/offers/exchanges/{exchange_id}/actions/accept")
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["meeting"] == body()["meeting"]
    assert accepted.json()["private_lat"] == pytest.approx(body()["lat"], abs=0.00001)
    assert (await recipient.get(f"/offers/exchanges/{exchange_id}")).json()["meeting"] == body()[
        "meeting"
    ]
    assert (await stranger.get(f"/offers/{offer_id}")).status_code == 404

    sent = await recipient.post(
        f"/offers/exchanges/{exchange_id}/messages", json={"body": "Coming now"}
    )
    assert sent.status_code == 201, sent.text
    assert (await member.get(f"/offers/exchanges/{exchange_id}")).json()["exchange"]["messages"][0][
        "body"
    ] == "Coming now"
    assert (
        await stranger.post(f"/offers/exchanges/{exchange_id}/messages", json={"body": "Spy"})
    ).status_code == 403
    assert (
        await recipient.post(f"/offers/exchanges/{exchange_id}/actions/complete")
    ).status_code == 409
    assert (
        await member.post(f"/offers/exchanges/{exchange_id}/actions/handover")
    ).status_code == 200
    assert (
        await recipient.post(f"/offers/exchanges/{exchange_id}/actions/complete")
    ).status_code == 200
    rated = await recipient.post(f"/offers/exchanges/{exchange_id}/rating", json={"stars": 5})
    assert rated.status_code == 201, rated.text
    assert (
        await recipient.post(f"/offers/exchanges/{exchange_id}/rating", json={"stars": 1})
    ).status_code == 409
    me = (await member.get("/me")).json()
    assert me["rating_count"] == 1
    assert me["rating"] > 4.0
    assert me["confirmed_helps"] == 1

    activity = await member.get("/offers/activity")
    assert activity.status_code == 200
    assert activity.json()[0]["exchange"]["status"] == "completed"
    await recipient.aclose()
    await stranger.aclose()


async def test_offer_decline_reopens_and_private_place_stays_hidden(
    app: FastAPI, member: AsyncClient
) -> None:
    first = make_client(app)
    second = make_client(app)
    await sign_in(first, "FirstNeighbor")
    await sign_in(second, "SecondNeighbor")
    offer_id = (await member.post("/offers", json=body())).json()["id"]
    exchange = (await first.post(f"/offers/{offer_id}/interest", json={})).json()["exchange"]["id"]
    assert (await member.post(f"/offers/exchanges/{exchange}/actions/decline")).status_code == 200
    assert (await first.get(f"/offers/exchanges/{exchange}")).json().get("meeting") is None
    assert (await second.post(f"/offers/{offer_id}/interest", json={})).status_code == 201
    await first.aclose()
    await second.aclose()
