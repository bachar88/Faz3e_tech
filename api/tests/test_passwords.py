import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.auth.passwords import hash_password, verify_password
from tests.conftest import make_client

pytestmark = pytest.mark.usefixtures("db")
EMAIL = "hamed@example.tn"
PASSWORD = "s3cret-pass"


def test_hash_round_trip() -> None:
    stored = hash_password("correct horse")
    assert stored.startswith("scrypt$")
    assert verify_password("correct horse", stored)
    assert not verify_password("wrong horse", stored)
    assert not verify_password("anything", None)
    assert not verify_password("anything", "garbage")


async def _register(
    client: AsyncClient, email: str = EMAIL, password: str = PASSWORD
) -> httpx.Response:
    return await client.post(
        "/auth/password/register",
        json={"email": email, "password": password, "turnstile_token": "ok"},
    )


async def test_register_then_sign_in_with_the_password(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    created = await _register(client)
    assert created.status_code == 201, created.text
    assert created.json()["email"] == EMAIL
    assert created.json()["has_password"] is True
    assert (await client.get("/me")).status_code == 200

    async with db.connect() as conn:
        stored = (await conn.execute(text("SELECT password_hash FROM users"))).scalar_one()
    assert stored.startswith("scrypt$")
    assert PASSWORD not in stored

    other = make_client(app)
    async with other:
        bad = await other.post("/auth/password/login", json={"email": EMAIL, "password": "nope"})
        assert bad.status_code == 401
        assert bad.json()["error"]["code"] == "bad_credentials"
        good = await other.post(
            "/auth/password/login", json={"email": EMAIL.upper(), "password": "s3cret-pass"}
        )
        assert good.status_code == 200, good.text
        assert good.json()["nickname"] == created.json()["nickname"]


async def test_email_taken_and_short_password(client: AsyncClient) -> None:
    assert (await _register(client)).status_code == 201
    again = await _register(client)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "email_taken"
    short = await _register(client, "other@example.tn", "short")
    assert short.status_code == 422


async def test_unknown_email_is_a_plain_bad_credentials(client: AsyncClient) -> None:
    response = await client.post(
        "/auth/password/login", json={"email": "ghost@example.tn", "password": "whatever1"}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "bad_credentials"


async def test_set_and_change_password_from_the_account(app: FastAPI, member: AsyncClient) -> None:
    me = (await member.get("/me")).json()
    assert me["has_password"] is False
    first = await member.put("/me/password", json={"password": "first-pass"})
    assert first.status_code == 204
    wrong = await member.put(
        "/me/password", json={"password": "second-pass", "current_password": "nope"}
    )
    assert wrong.status_code == 401
    changed = await member.put(
        "/me/password", json={"password": "second-pass", "current_password": "first-pass"}
    )
    assert changed.status_code == 204
    assert (await member.get("/me")).json()["has_password"] is True
