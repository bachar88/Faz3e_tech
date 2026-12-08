import hashlib
import json
import time
from datetime import UTC, datetime, timedelta
from http.cookies import SimpleCookie
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from google.auth import crypt
from google.auth import jwt as google_jwt
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.auth.email_codes import code_hash
from app.auth.google import CERTS_URL, GoogleTokens
from app.auth.turnstile import SITEVERIFY_URL, Turnstile
from app.cli import make_admin
from app.domain import nicknames
from app.errors import ApiError
from app.main import create_app
from tests.conftest import (
    ADMIN_ORIGIN,
    TEST_DATABASE_URL,
    RecordingMailer,
    make_client,
    make_settings,
    sign_in,
)

pytestmark = pytest.mark.usefixtures("db")
EMAIL = "salma@example.tn"


def _cookie(response: httpx.Response) -> SimpleCookie:
    jar = SimpleCookie()
    jar.load(response.headers["set-cookie"])
    return jar


async def _email_sign_in(client: AsyncClient, app: FastAPI, email: str = EMAIL) -> httpx.Response:
    start = await client.post("/auth/email/start", json={"email": email, "turnstile_token": "ok"})
    assert start.status_code == 204, start.text
    mailer: RecordingMailer = app.state.mailer
    return await client.post(
        "/auth/email/verify", json={"email": email, "code": mailer.last_code(email)}
    )


async def test_email_sign_in_sets_a_safe_cookie_and_stores_only_its_hash(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    response = await _email_sign_in(client, app)
    assert response.status_code == 200
    me = response.json()
    assert me["email"] == EMAIL
    assert nicknames.NICKNAME_PATTERN.match(me["nickname"])

    morsel = _cookie(response)["faz3a_session"]
    assert morsel["httponly"] is True
    assert morsel["samesite"].lower() == "lax"
    assert morsel["path"] == "/"
    assert morsel["max-age"] == str(30 * 24 * 3600)
    assert not morsel["secure"], "COOKIE_SECURE is false in dev"
    assert not morsel["domain"]
    token = morsel.value
    assert len(token) >= 43, "32 random bytes, base64url"

    async with db.connect() as conn:
        stored = (await conn.execute(text("SELECT token_hash FROM sessions"))).scalars().all()
    assert stored == [hashlib.sha256(token.encode()).digest()]

    assert (await client.get("/me")).json()["nickname"] == me["nickname"]


async def test_prod_cookie_flags() -> None:
    from asgi_lifespan import LifespanManager

    app = create_app(make_settings(cookie_secure=True, cookie_domain=".faz3a.me"))
    async with LifespanManager(app), make_client(app) as http:
        response = await http.post("/dev/login-as", json={"nickname": "SecureHeron"})
    morsel = _cookie(response)["faz3a_session"]
    assert morsel["secure"] is True
    assert morsel["domain"] == ".faz3a.me"


async def test_a_session_slides_when_it_gets_old(client: AsyncClient, db: AsyncEngine) -> None:
    await sign_in(client, "SlidingOwl")
    async with db.begin() as conn:
        await conn.execute(text("UPDATE sessions SET expires_at = now() + interval '10 days'"))
    fresh = await client.get("/me")
    assert fresh.status_code == 200
    assert "faz3a_session" in _cookie(fresh)
    async with db.connect() as conn:
        days = await conn.scalar(
            text("SELECT extract(epoch FROM expires_at - now()) / 86400 FROM sessions")
        )
    assert 29.9 < days <= 30

    again = await client.get("/me")
    assert "set-cookie" not in again.headers, "no refresh within a day of the last one"


async def test_an_expired_session_is_signed_out(client: AsyncClient, db: AsyncEngine) -> None:
    await sign_in(client, "ExpiredOwl")
    async with db.begin() as conn:
        await conn.execute(text("UPDATE sessions SET expires_at = now() - interval '1 second'"))
    response = await client.get("/me")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "not_authenticated"


async def test_logout_ends_the_session(client: AsyncClient, db: AsyncEngine) -> None:
    await sign_in(client, "LeavingOwl")
    response = await client.post("/auth/logout")
    assert response.status_code == 204
    assert _cookie(response)["faz3a_session"]["max-age"] == "0"
    async with db.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM sessions")) == 0
    assert (await client.get("/me")).status_code == 401


async def test_user_and_admin_routes_need_the_right_person(client: AsyncClient) -> None:
    assert (await client.get("/me")).status_code == 401
    assert (await client.get("/admin/metrics")).status_code == 401
    assert (await client.post("/requests/x/cancel")).status_code in (401, 422)
    assert (await client.get("/meta")).status_code == 200, "public routes stay open"

    await sign_in(client, "PlainHeron")
    forbidden = await client.get("/admin/metrics")
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["code"] == "forbidden"

    await sign_in(client, "PlainHeron", admin=True)
    assert (await client.get("/admin/metrics")).status_code == 200


async def test_a_banned_user_can_read_but_not_write(client: AsyncClient, db: AsyncEngine) -> None:
    await sign_in(client, "BannedJackal")
    async with db.begin() as conn:
        await conn.execute(text("UPDATE users SET banned_at = now()"))
    assert (await client.get("/me")).status_code == 200
    response = await client.patch("/me", json={"nickname": "NewName"})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


async def test_nickname_changes(client: AsyncClient) -> None:
    await sign_in(client, "TakenName")
    await sign_in(client, "Renamer")
    assert (await client.patch("/me", json={"nickname": "Fresh_Name1"})).json()["nickname"] == (
        "Fresh_Name1"
    )
    taken = await client.patch("/me", json={"nickname": "takenname"})
    assert taken.status_code == 409, "nicknames are case-insensitive (citext)"
    assert taken.json()["error"]["code"] == "nickname_taken"
    assert (await client.patch("/me", json={"nickname": "no spaces"})).status_code == 422


async def test_make_admin_cli(client: AsyncClient) -> None:
    await sign_in(client, "FutureAdmin")
    assert await make_admin("FutureAdmin", TEST_DATABASE_URL) == 0
    assert (await client.get("/me")).json()["is_admin"] is True
    assert await make_admin("NobodyHere", TEST_DATABASE_URL) == 1


async def test_writes_need_the_csrf_header(app: FastAPI) -> None:
    async with make_client(app, csrf=False) as bare:
        missing = await bare.post("/dev/login-as", json={"nickname": "NoHeader"})
        assert missing.status_code == 403
        assert missing.json()["error"]["code"] == "forbidden"
        wrong = await bare.post(
            "/dev/login-as", json={"nickname": "NoHeader"}, headers={"X-Faz3a": "0"}
        )
        assert wrong.status_code == 403
        assert (await bare.get("/meta")).status_code == 200, "reads need no header"
        ok = await bare.post(
            "/dev/login-as", json={"nickname": "WithHeader"}, headers={"X-Faz3a": "1"}
        )
        assert ok.status_code == 200


async def test_the_csrf_refusal_carries_cors_headers(app: FastAPI) -> None:
    async with make_client(app, csrf=False) as bare:
        response = await bare.post("/auth/logout", headers={"Origin": ADMIN_ORIGIN})
    assert response.status_code == 403
    assert response.headers["access-control-allow-origin"] == ADMIN_ORIGIN
    assert response.headers["access-control-allow-credentials"] == "true"


@pytest.mark.parametrize(
    ("headers", "allowed"),
    [
        ({"origin": ADMIN_ORIGIN}, True),
        (
            {"origin": "https://abc-def.trycloudflare.com", "host": "abc-def.trycloudflare.com"},
            True,
        ),
        ({"origin": "https://evil.example"}, False),
        ({"origin": "http://localhost:5173.evil.example"}, False),
        ({}, False),
    ],
)
def test_ws_rejects_a_foreign_origin(headers: dict[str, str], allowed: bool) -> None:
    with TestClient(create_app(make_settings())) as http:
        if allowed:
            with http.websocket_connect("/ws", headers=headers) as ws:
                ws.send_json({"type": "view", "bbox": [10.0, 36.7, 10.4, 36.9]})
            return
        with (
            pytest.raises(WebSocketDisconnect) as closed,
            http.websocket_connect("/ws", headers=headers) as ws,
        ):
            ws.receive_text()
        assert closed.value.code == 4401


async def test_email_codes_are_stored_hashed(
    app: FastAPI, client: AsyncClient, db: AsyncEngine, settings: Any
) -> None:
    await client.post("/auth/email/start", json={"email": EMAIL, "turnstile_token": "ok"})
    code = app.state.mailer.last_code(EMAIL)
    assert len(code) == 6
    assert code.isdigit()
    async with db.connect() as conn:
        row = (await conn.execute(text("SELECT code_hash, attempts FROM email_codes"))).one()
    assert bytes(row.code_hash) == code_hash(code, settings.session_secret)
    assert (
        bytes(row.code_hash) == hashlib.sha256((code + settings.session_secret).encode()).digest()
    )
    assert row.attempts == 0


async def test_an_email_code_expires_after_10_minutes(
    app: FastAPI, client: AsyncClient, db: AsyncEngine
) -> None:
    await client.post("/auth/email/start", json={"email": EMAIL, "turnstile_token": "ok"})
    code = app.state.mailer.last_code(EMAIL)
    async with db.connect() as conn:
        minutes = await conn.scalar(
            text("SELECT extract(epoch FROM expires_at - now()) / 60 FROM email_codes")
        )
    assert 9.9 < minutes <= 10
    async with db.begin() as conn:
        await conn.execute(text("UPDATE email_codes SET expires_at = now() - interval '1 second'"))
    response = await client.post("/auth/email/verify", json={"email": EMAIL, "code": code})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "code_expired"


async def test_an_email_code_allows_5_attempts(app: FastAPI, client: AsyncClient) -> None:
    await client.post("/auth/email/start", json={"email": EMAIL, "turnstile_token": "ok"})
    code = app.state.mailer.last_code(EMAIL)
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    messages = []
    for _ in range(5):
        response = await client.post("/auth/email/verify", json={"email": EMAIL, "code": wrong})
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "code_invalid"
        messages.append(response.json()["error"]["message"])
    assert messages[0] == "That code isn't right. 4 tries left."
    assert messages[3] == "That code isn't right. 1 try left."
    late = await client.post("/auth/email/verify", json={"email": EMAIL, "code": code})
    assert late.status_code == 400
    assert late.json()["error"]["code"] == "code_expired", "the right code is refused after 5 tries"


async def test_a_code_works_once_and_a_new_one_replaces_it(
    app: FastAPI, client: AsyncClient
) -> None:
    assert (await _email_sign_in(client, app)).status_code == 200
    reused = app.state.mailer.last_code(EMAIL)
    again = await client.post("/auth/email/verify", json={"email": EMAIL, "code": reused})
    assert again.json()["error"]["code"] == "code_expired"
    second = await _email_sign_in(client, app)
    assert second.status_code == 200
    assert second.json()["id"] == (await client.get("/me")).json()["id"], "same account"


async def test_email_start_needs_the_bot_check(client: AsyncClient) -> None:
    response = await client.post(
        "/auth/email/start", json={"email": EMAIL, "turnstile_token": "fail"}
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "turnstile_failed"


async def test_email_start_is_limited_to_5_per_hour_per_email(client: AsyncClient) -> None:
    body = {"email": EMAIL, "turnstile_token": "ok"}
    for _ in range(5):
        assert (await client.post("/auth/email/start", json=body)).status_code == 204
    limited = await client.post("/auth/email/start", json=body)
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"
    assert 3500 <= int(limited.headers["retry-after"]) <= 3600
    other = {"email": "other@example.tn", "turnstile_token": "ok"}
    assert (await client.post("/auth/email/start", json=other)).status_code == 204


async def test_email_start_is_limited_to_20_per_hour_per_ip(client: AsyncClient) -> None:
    for index in range(20):
        body = {"email": f"person{index}@example.tn", "turnstile_token": "ok"}
        assert (await client.post("/auth/email/start", json=body)).status_code == 204
    body = {"email": "person20@example.tn", "turnstile_token": "ok"}
    limited = await client.post("/auth/email/start", json=body)
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"


async def test_behind_cloudflare_the_ip_limit_keys_on_cf_connecting_ip(
    app: FastAPI, client: AsyncClient
) -> None:
    app.state.settings = app.state.settings.model_copy(
        update={"client_ip_header": "CF-Connecting-IP"}
    )
    first = {"CF-Connecting-IP": "196.203.1.1"}
    for index in range(20):
        body = {"email": f"person{index}@example.tn", "turnstile_token": "ok"}
        forged = {**first, "X-Forwarded-For": f"10.0.0.{index}"}
        response = await client.post("/auth/email/start", json=body, headers=forged)
        assert response.status_code == 204
    body = {"email": "person20@example.tn", "turnstile_token": "ok"}
    limited = await client.post("/auth/email/start", json=body, headers=first)
    assert limited.status_code == 429
    other = {"CF-Connecting-IP": "196.203.2.2"}
    assert (await client.post("/auth/email/start", json=body, headers=other)).status_code == 204


async def test_google_sign_in_creates_then_finds_the_account(client: AsyncClient) -> None:
    first = await client.post("/auth/google", json={"id_token": "google:sub-1:amel@example.tn"})
    assert first.status_code == 200
    me = first.json()
    assert me["email"] == "amel@example.tn"
    assert nicknames.NICKNAME_PATTERN.match(me["nickname"])
    again = await client.post("/auth/google", json={"id_token": "google:sub-1:amel@example.tn"})
    assert again.json()["id"] == me["id"]
    bad = await client.post("/auth/google", json={"id_token": "forged"})
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "not_authenticated"


async def test_a_verified_google_email_links_the_email_account(
    app: FastAPI, client: AsyncClient
) -> None:
    by_email = (await _email_sign_in(client, app)).json()
    by_google = await client.post("/auth/google", json={"id_token": f"google:sub-9:{EMAIL}"})
    assert by_google.json()["id"] == by_email["id"]


def _signed_token(signer: crypt.RSASigner, **claims: Any) -> str:
    now = int(time.time())
    payload = {
        "iss": "https://accounts.google.com",
        "aud": "client-123.apps.googleusercontent.com",
        "sub": "1001",
        "email": "rim@example.tn",
        "email_verified": True,
        "iat": now,
        "exp": now + 600,
        **claims,
    }
    return google_jwt.encode(signer, payload).decode()


@pytest.fixture(scope="module")
def google_keys() -> tuple[crypt.RSASigner, dict[str, str]]:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(1)
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    signer = crypt.RSASigner.from_string(pem, key_id="kid-1")
    return signer, {"kid-1": cert.public_bytes(serialization.Encoding.PEM).decode()}


async def test_google_tokens_are_verified_against_googles_certs(
    google_keys: tuple[crypt.RSASigner, dict[str, str]],
) -> None:
    signer, certs = google_keys
    fetches = []

    def google(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == CERTS_URL
        fetches.append(request)
        return httpx.Response(200, json=certs, headers={"cache-control": "max-age=3600"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(google)) as http:
        verifier = GoogleTokens(http, "client-123.apps.googleusercontent.com")
        identity = await verifier.verify(_signed_token(signer))
        assert (identity.sub, identity.email) == ("1001", "rim@example.tn")
        unverified = await verifier.verify(_signed_token(signer, email_verified=False))
        assert unverified.email is None
        for bad in (
            _signed_token(signer, aud="someone-else"),
            _signed_token(signer, iss="https://evil.example"),
            _signed_token(signer, exp=int(time.time()) - 3600),
            _signed_token(signer)[:-4] + "AAAA",
        ):
            with pytest.raises(ApiError) as refused:
                await verifier.verify(bad)
            assert refused.value.status_code == 401
    assert len(fetches) == 1, "certificates are cached"


async def test_google_sign_in_without_a_client_id_says_so() -> None:
    async with httpx.AsyncClient() as http:
        with pytest.raises(ApiError) as refused:
            await GoogleTokens(http, "").verify("anything")
    assert "isn't set up" in refused.value.message


async def test_turnstile_asks_cloudflare() -> None:
    answers = {"good": {"success": True}, "bad": {"success": False, "error-codes": ["x"]}}

    def cloudflare(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == SITEVERIFY_URL
        form = dict(item.split("=", 1) for item in request.content.decode().split("&"))
        assert form["secret"] == "secret-1"
        if form["response"] == "down":
            return httpx.Response(503)
        return httpx.Response(200, json=answers[form["response"]])

    async with httpx.AsyncClient(transport=httpx.MockTransport(cloudflare)) as http:
        turnstile = Turnstile(http, "secret-1")
        assert await turnstile.verify("good", "198.51.100.7") is True
        assert await turnstile.verify("bad", None) is False
        assert await turnstile.verify("down", None) is False, "fail closed"


def test_generated_nicknames_are_two_words_then_digits() -> None:
    import random

    names = list(nicknames.candidates(random.Random(3), tries=12))  # noqa: S311
    assert all(nicknames.NICKNAME_PATTERN.match(name) for name in names)
    assert not names[0][-1].isdigit()
    assert names[1].startswith(names[0])
    assert names[1][-2:].isdigit()
    words = [char for char in names[0] if char.isupper()]
    assert len(words) == 2, "two-word PascalCase"


async def test_dev_login_as_creates_the_user_once(client: AsyncClient, db: AsyncEngine) -> None:
    first = await sign_in(client, "PersonaFox")
    again = await sign_in(client, "PersonaFox", admin=True)
    assert first["id"] == again["id"]
    assert (first["is_admin"], again["is_admin"]) == (False, True)
    assert first["helper"] == {
        "available": False,
        "skills": [],
        "default_radius_m": 5000,
        "zones": [],
    }
    async with db.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM users")) == 1


async def test_brevo_sends_the_code_from_the_verified_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.auth.mailer import BrevoMailer

    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(201, json={"messageId": "x"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )
    await BrevoMailer("key", "Faz3a <me@example.com>").send_code("you@example.com", "123456")
    body = json.loads(sent[0].content)
    assert sent[0].headers["api-key"] == "key"
    assert body["sender"] == {"name": "Faz3a", "email": "me@example.com"}
    assert body["to"] == [{"email": "you@example.com"}]
    assert "123456" in body["subject"]
