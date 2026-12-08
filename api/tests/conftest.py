import asyncio
import dataclasses
import math
import os
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Final

import asyncpg
import httpx2
import orjson
import pytest
from alembic import command
from alembic.config import Config
from asgi_lifespan import LifespanManager
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient, Request
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.ai.client import Assistant
from app.auth.google import GoogleIdentity
from app.config import Settings
from app.errors import ApiError
from app.main import create_app
from app.push.sender import Outcome, PushMessage, SendStatus, Subscription
from app.queries import TRUNCATE_ALL
from app.realtime.hub import Audience
from app.schemas.ai import Place

TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+asyncpg://faz3a:faz3a@127.0.0.1:5433/faz3a_test"
)
ADMIN_ORIGIN = "http://localhost:5173"
ALEMBIC_INI = Path(__file__).resolve().parent.parent / "alembic.ini"


def alembic_config(url: str) -> Config:
    config = Config(str(ALEMBIC_INI), attributes={"configure_logging": False})
    config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    return config


async def admin_connect(url: str) -> asyncpg.Connection:
    parsed = make_url(url)
    return await asyncpg.connect(
        user=parsed.username,
        password=parsed.password,
        host=parsed.host,
        port=parsed.port,
        database="postgres",
    )


def distance_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * 6_371_008.8 * math.asin(math.sqrt(h))


def make_settings(**overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "faz3a_env": "dev",
        "database_url": TEST_DATABASE_URL,
        "session_secret": "test-session-secret-0123456789abcdef",
        "cors_origins": [ADMIN_ORIGIN],
        "resend_api_key": "",
        "groq_api_key": "",
        "ai_provider": "cloudflare",
        "cloudflare_account_id": "test-account",
        "cloudflare_ai_token": "",
        "matching_loop": False,
        "gc_freeze": False,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


@pytest.fixture(scope="session", autouse=True)
async def test_database() -> None:
    url = make_url(TEST_DATABASE_URL)
    try:
        conn = await admin_connect(TEST_DATABASE_URL)
    except (OSError, asyncpg.PostgresError) as exc:
        pytest.exit(
            f"The test database at {url.host}:{url.port} is not reachable ({exc}). "
            "Start it with `make dev` (or set TEST_DATABASE_URL).",
            returncode=2,
        )
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", url.database)
        if not exists:
            await conn.execute(f'CREATE DATABASE "{url.database}"')
    finally:
        await conn.close()
    await asyncio.to_thread(command.upgrade, alembic_config(TEST_DATABASE_URL), "head")


@pytest.fixture(scope="session")
async def engine() -> AsyncIterator[AsyncEngine]:
    database = create_async_engine(TEST_DATABASE_URL, pool_size=25, max_overflow=5)
    yield database
    await database.dispose()


@pytest.fixture
async def db(engine: AsyncEngine) -> AsyncEngine:
    async with engine.begin() as conn:
        await conn.execute(TRUNCATE_ALL)
    return engine


@pytest.fixture
def settings() -> Settings:
    return make_settings()


class FakeTurnstile:
    async def verify(self, token: str, remote_ip: str | None) -> bool:
        return token != "fail"


class FakeGoogle:
    async def verify(self, id_token: str) -> GoogleIdentity:
        kind, _, rest = id_token.partition(":")
        if kind != "google" or not rest:
            raise ApiError(401, "not_authenticated", "Google sign-in didn't go through.")
        sub, _, email = rest.partition(":")
        return GoogleIdentity(sub=sub, email=email or None)


class FakeGeocoder:
    def __init__(self) -> None:
        self.asked: list[tuple[float, float]] = []

    async def reverse(self, lon: float, lat: float) -> str | None:
        self.asked.append((lon, lat))
        return "El Menzah, Ariana"


class FakePlaces:
    async def search(self, query: str, limit: int) -> list[Place]:
        return [Place(label=f"{query.title()}, Tunis", lon=10.18, lat=36.8)][:limit]


class RecordingMailer:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []

    async def send_code(self, email: str, code: str) -> None:
        self.sent.append((email, code))

    def last_code(self, email: str) -> str:
        return next(code for to, code in reversed(self.sent) if to == email)


class FakePusher:
    def __init__(self) -> None:
        self.sent: list[tuple[Subscription, PushMessage]] = []
        self.answers: dict[str, SendStatus] = {}

    async def send(self, subscription: Subscription, message: PushMessage) -> Outcome:
        self.sent.append((subscription, message))
        return Outcome(self.answers.get(subscription.endpoint, "sent"), 3)

    def payloads(self, kind: str | None = None) -> list[dict[str, Any]]:
        return [m.payload for _, m in self.sent if kind is None or m.payload["type"] == kind]


class FakeGroq:
    KEYWORDS: Final = {
        "flat_tire": ("pneu", "tire", "عجلة"),
        "breakdown": ("panne", "karhba"),
        "blood": ("sang", "blood", "دم"),
        "medicine": ("dwe", "médicament", "medicine", "دواء"),
        "oxygen": ("oxyg", "أكسجين"),
        "water": ("eau", "water", "ماء"),
        "power_outage": ("courant", "dhaw", "ضو"),
    }

    def __init__(self) -> None:
        self.urls: list[str] = []
        self.requests: list[dict[str, Any]] = []
        self.draft: dict[str, Any] | str | None = None
        self.answer: list[str] = [
            "Faz3a turns your request into a pin on the map. ",
            "If someone is in danger, call SAMU on 190 first.",
        ]
        self.status = 200
        self.delay_s = 0.0
        self.cut_after: int | None = None

    def client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(transport=httpx2.MockTransport(self.handle))

    async def handle(self, request: httpx2.Request) -> httpx2.Response:
        body = orjson.loads(request.content)
        self.requests.append(body)
        self.urls.append(str(request.url))
        if self.delay_s:
            await asyncio.sleep(self.delay_s)
        if self.status != 200:
            error = {"error": {"message": "fake failure", "type": "fake"}}
            return httpx2.Response(self.status, json=error)
        if body.get("stream"):
            return httpx2.Response(
                200, headers={"content-type": "text/event-stream"}, content=self._chunks(body)
            )
        content = self.draft if self.draft is not None else self._keyword_draft(body)
        if not isinstance(content, str):
            content = orjson.dumps(content).decode()
        return httpx2.Response(200, json=self._completion(body["model"], content))

    def _keyword_draft(self, body: dict[str, Any]) -> dict[str, Any]:
        from app.domain.catalog import NEEDS

        text = body["messages"][-1]["content"].casefold()
        need = next(
            (n for n, words in self.KEYWORDS.items() if any(w in text for w in words)),
            "other_essential",
        )
        return {
            "category": NEEDS[need].category,  # type: ignore[index]
            "need": need,
            "urgency": 3 if "urgent" in text or "tawa" in text else 2,
            "title": body["messages"][-1]["content"][:60],
            "confidence": 0.9 if need != "other_essential" else 0.3,
        }

    @staticmethod
    def _completion(model: str, content: str) -> dict[str, Any]:
        return {
            "id": "chatcmpl-fake",
            "object": "chat.completion",
            "created": 0,
            "model": model,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }

    async def _chunks(self, body: dict[str, Any]) -> AsyncIterator[bytes]:
        def frame(delta: dict[str, Any], finish: str | None = None) -> bytes:
            chunk = {
                "id": "chatcmpl-fake",
                "object": "chat.completion.chunk",
                "created": 0,
                "model": body["model"],
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            return b"data: " + orjson.dumps(chunk) + b"\n\n"

        yield frame({"role": "assistant", "content": ""})
        for index, piece in enumerate(self.answer):
            if self.cut_after is not None and index >= self.cut_after:
                raise httpx2.ReadError("connection lost")
            yield frame({"content": piece})
            await asyncio.sleep(0)
        yield frame({}, "stop")
        yield b"data: [DONE]\n\n"


@pytest.fixture
async def app(settings: Settings) -> AsyncIterator[FastAPI]:
    application = create_app(settings)
    async with LifespanManager(application):
        application.state.turnstile = FakeTurnstile()
        application.state.google = FakeGoogle()
        application.state.mailer = RecordingMailer()
        application.state.labeler.geocoder = FakeGeocoder()
        application.state.places = FakePlaces()
        application.state.dispatcher.pusher = FakePusher()
        groq = application.state.groq = FakeGroq()
        await application.state.assistant.close()
        application.state.assistant = Assistant(
            dataclasses.replace(settings.ai_endpoint, api_key="test-key", configured=True),
            http_client=groq.client(),
        )
        yield application


SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


async def _csrf_header(request: Request) -> None:
    if request.method not in SAFE_METHODS:
        request.headers.setdefault("X-Faz3a", "1")


def make_client(app: FastAPI, *, csrf: bool = True) -> AsyncClient:
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    hooks = {"request": [_csrf_header]} if csrf else {}
    return AsyncClient(transport=transport, base_url="http://test", event_hooks=hooks)


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[AsyncClient]:
    async with make_client(app) as http:
        yield http


async def sign_in(client: AsyncClient, nickname: str, *, admin: bool = False) -> dict[str, Any]:
    response = await client.post("/dev/login-as", json={"nickname": nickname, "admin": admin})
    assert response.status_code == 200, response.text
    me: dict[str, Any] = response.json()
    return me


@pytest.fixture
async def member(db: AsyncEngine, client: AsyncClient) -> AsyncClient:
    await sign_in(client, "BlueFalcon", admin=True)
    return client


TUNIS_CENTRE = (10.1815, 36.8065)


def request_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "category": "transport",
        "need": "flat_tire",
        "urgency": 2,
        "title": "Pneu crevé sur l'avenue",
        "lon": TUNIS_CENTRE[0],
        "lat": TUNIS_CENTRE[1],
        "turnstile_token": "XXXX.DUMMY.TOKEN.XXXX",
    }
    body.update(overrides)
    return body


class Events:
    def __init__(self) -> None:
        self.sent: list[tuple[dict[str, Any], str, Audience]] = []

    def __call__(self, text: str, audience: Audience) -> None:
        import json

        self.sent.append((json.loads(text), text, audience))

    def of(self, kind: str) -> list[dict[str, Any]]:
        return [event for event, _, _ in self.sent if event["type"] == kind]


@pytest.fixture
def events(app: FastAPI) -> Events:
    recorder = Events()
    app.state.hub.listen(recorder)
    return recorder
