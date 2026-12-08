import time
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.observability.metrics import Registry


@dataclass(slots=True)
class DbTime:
    ms: float = 0.0
    queries: int = 0


DB_TIME: ContextVar[DbTime | None] = ContextVar("db_time", default=None)
_STARTED = "faz3a_query_started"


def install_db_timing(engine: AsyncEngine) -> None:

    @event.listens_for(engine.sync_engine, "before_cursor_execute")
    def _before(conn: Connection, *_: Any) -> None:
        conn.info.setdefault(_STARTED, []).append(time.perf_counter())

    @event.listens_for(engine.sync_engine, "after_cursor_execute")
    def _after(conn: Connection, *_: Any) -> None:
        started: list[float] = conn.info.get(_STARTED, [])
        if not started:
            return
        elapsed = (time.perf_counter() - started.pop()) * 1000
        timing = DB_TIME.get()
        if timing is not None:
            timing.ms += elapsed
            timing.queries += 1

    @event.listens_for(engine.sync_engine, "handle_error")
    def _failed(context: Any) -> None:
        started: list[float] = (
            context.connection.info.get(_STARTED, []) if context.connection else []
        )
        if started:
            started.pop()


def server_timing(app_ms: float, db: DbTime) -> str:
    noun = "query" if db.queries == 1 else "queries"
    return f'app;dur={app_ms:.1f}, db;dur={db.ms:.1f};desc="{db.queries} {noun}"'


class ServerTimingMiddleware:
    def __init__(self, app: ASGIApp, registry: Registry, origins: list[str]) -> None:
        self.app = app
        self.registry = registry
        self.origins = frozenset(origin.rstrip("/") for origin in origins)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        db = DbTime()
        token = DB_TIME.set(db)
        status = 500
        origin = Headers(scope=scope).get("origin")

        async def send_timed(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = MutableHeaders(scope=message)
                headers.append("Server-Timing", server_timing(_ms_since(started), db))
                if origin is not None and origin.rstrip("/") in self.origins:
                    headers.append("Timing-Allow-Origin", origin)
            await send(message)

        try:
            await self.app(scope, receive, send_timed)
        finally:
            DB_TIME.reset(token)
            route = scope.get("route")
            path = getattr(route, "path", None)
            if path is not None:
                self.registry.observe(f"{scope['method']} {path}", _ms_since(started), status)


def _ms_since(started: float) -> float:
    return (time.perf_counter() - started) * 1000
