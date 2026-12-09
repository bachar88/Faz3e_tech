import pytest
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from app.errors import ApiError
from app.main import create_app
from tests.conftest import ADMIN_ORIGIN, make_settings


async def test_healthz(client: AsyncClient) -> None:
    response = await client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"ok": True}


async def test_readyz_pings_the_database(client: AsyncClient) -> None:
    response = await client.get("/readyz")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert 0 <= body["db_ms"] < 500


async def test_readyz_answers_503_when_the_database_is_down() -> None:
    settings = make_settings(database_url="postgresql+asyncpg://faz3a:faz3a@127.0.0.1:1/nowhere")
    app = create_app(settings)
    async with (
        LifespanManager(app) as manager,
        AsyncClient(transport=ASGITransport(app=manager.app), base_url="http://test") as http,
    ):
        response = await http.get("/readyz")
    assert response.status_code == 503
    assert response.json() == {"ok": False, "db_ms": None}


async def test_unknown_route_uses_the_error_envelope(client: AsyncClient) -> None:
    response = await client.get("/no-such-route")
    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "We couldn't find that."}}


async def test_api_error_and_unexpected_errors_use_the_envelope() -> None:
    app = create_app(make_settings())

    @app.get("/boom/taken")
    async def taken() -> None:
        raise ApiError(409, "request_taken")

    @app.get("/boom/crash")
    async def crash() -> None:
        raise RuntimeError("kaboom")

    async with (
        LifespanManager(app) as manager,
        AsyncClient(
            transport=ASGITransport(app=manager.app, raise_app_exceptions=False),
            base_url="http://test",
        ) as http,
    ):
        taken_response = await http.get("/boom/taken")
        crash_response = await http.get("/boom/crash")

    assert taken_response.status_code == 409
    assert taken_response.json()["error"] == {
        "code": "request_taken",
        "message": "Someone else accepted this request a moment ago.",
    }
    assert crash_response.status_code == 500
    assert crash_response.json()["error"]["code"] == "internal_error"
    assert "kaboom" not in crash_response.text


async def test_cors_lets_the_admin_console_read_server_timing(client: AsyncClient) -> None:
    response = await client.get("/healthz", headers={"Origin": ADMIN_ORIGIN})
    assert response.headers["access-control-allow-origin"] == ADMIN_ORIGIN
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "server-timing" in response.headers["access-control-expose-headers"].lower()


async def test_cors_ignores_other_origins(client: AsyncClient) -> None:
    response = await client.get("/healthz", headers={"Origin": "https://elsewhere.example"})
    assert "access-control-allow-origin" not in response.headers


def test_prod_refuses_the_default_session_secret() -> None:
    with pytest.raises(ValidationError, match="SESSION_SECRET"):
        make_settings(faz3a_env="prod", session_secret="change-me", cookie_secure=True)


def test_cors_origins_split_on_commas() -> None:
    settings = make_settings(cors_origins="https://faz3a.me, https://lab.faz3a.me/")
    assert settings.cors_origins == ["https://faz3a.me", "https://lab.faz3a.me"]


def test_prod_refuses_the_turnstile_test_secret() -> None:
    with pytest.raises(ValidationError, match="TURNSTILE_SECRET"):
        make_settings(faz3a_env="prod", session_secret="s" * 40, cookie_secure=True)


def test_prod_requires_a_real_sender_and_ai_provider() -> None:
    ready = {
        "faz3a_env": "prod",
        "session_secret": "s" * 40,
        "cookie_secure": True,
        "turnstile_secret": "0x4AAAAAAA-real-secret",
        "resend_api_key": "re_test",
    }
    with pytest.raises(ValidationError, match="EMAIL_FROM"):
        make_settings(**ready, email_from="Faz3a <no-reply@localhost>")
    with pytest.raises(ValidationError, match="AI provider"):
        make_settings(**ready, email_from="Faz3a <no-reply@example.com>")
    # Resend's test sender is allowed while no domain is verified.
    with pytest.raises(ValidationError, match="AI provider"):
        make_settings(**ready, email_from="Faz3a <onboarding@resend.dev>")


async def test_json_is_gzipped_when_the_client_accepts_it(client: AsyncClient) -> None:
    compressed = await client.get("/meta", headers={"Accept-Encoding": "gzip"})
    assert compressed.status_code == 200
    assert compressed.headers["content-encoding"] == "gzip"
    assert compressed.json()["categories"], "httpx decodes it"

    small = await client.get("/healthz", headers={"Accept-Encoding": "gzip"})
    assert "content-encoding" not in small.headers, "under 1 KB stays plain"
