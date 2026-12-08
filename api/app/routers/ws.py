import asyncio
import contextlib
from dataclasses import dataclass, field
from typing import Final
from urllib.parse import urlsplit
from uuid import UUID

import structlog
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth.sessions import COOKIE, user_for_token
from app.config import Settings
from app.models import User
from app.observability.metrics import Registry
from app.realtime.hub import Audience, Hub
from app.schemas.ws import WsMetrics, WsView, WsWatch, client_message_adapter
from app.store import chat

router = APIRouter()
log = structlog.get_logger()

FOREIGN_ORIGIN: Final = 4401
QUEUE_SIZE: Final = 1000


@dataclass(eq=False)
class Connection:
    user_id: UUID | None
    admin: bool
    bbox: tuple[float, float, float, float] | None = None
    watching: UUID | None = None
    metrics: bool = False
    queue: asyncio.Queue[str] = field(default_factory=lambda: asyncio.Queue(QUEUE_SIZE))
    dropped: int = 0

    def wants(self, audience: Audience) -> bool:
        if audience.metrics:
            return self.metrics
        if audience.watching is not None:
            if self.watching != audience.watching or self.user_id in audience.except_users:
                return False
            return not audience.users or self.user_id in audience.users
        if self.user_id is not None and self.user_id in audience.users:
            return True
        if audience.admins and self.admin:
            return True
        if audience.point is None or self.bbox is None:
            return False
        lon, lat = audience.point
        west, south, east, north = self.bbox
        return west <= lon <= east and south <= lat <= north

    def offer(self, text: str, audience: Audience) -> None:
        if not self.wants(audience):
            return
        try:
            self.queue.put_nowait(text)
        except asyncio.QueueFull:
            self.dropped += 1


async def _pump(websocket: WebSocket, connection: Connection, registry: Registry) -> None:
    while True:
        await websocket.send_text(await connection.queue.get())
        registry.ws_sent()


def origin_allowed(websocket: WebSocket, settings: Settings) -> bool:
    origin = websocket.headers.get("origin")
    if not origin:
        return False
    if origin.rstrip("/") in settings.cors_origins:
        return True
    host = websocket.headers.get("host")
    return host is not None and urlsplit(origin).netloc == host


async def may_watch(
    sessionmaker: async_sessionmaker[AsyncSession], connection: Connection, request_id: UUID
) -> bool:
    if connection.user_id is None:
        return False
    async with sessionmaker() as db:
        found = await chat.participation(db, request_id, connection.user_id)
    return found is not None and (found.takes_part or connection.admin)


def set_watch(hub: Hub, connection: Connection, request_id: UUID | None) -> None:
    if connection.watching == request_id:
        return
    if connection.watching is not None:
        hub.watch_ended(connection.watching)
    connection.watching = request_id
    if request_id is not None:
        hub.watch_started(request_id)


def set_metrics(hub: Hub, connection: Connection, on: bool) -> None:
    on = on and connection.admin
    if connection.metrics == on:
        return
    connection.metrics = on
    if on:
        hub.metrics_started()
    else:
        hub.metrics_ended()


async def _viewer(websocket: WebSocket) -> User | None:
    token = websocket.cookies.get(COOKIE)
    if not token:
        return None
    sessionmaker: async_sessionmaker[AsyncSession] = websocket.app.state.sessionmaker
    async with sessionmaker() as db:
        found = await user_for_token(db, token)
    return found[0] if found else None


@router.websocket("/ws")
async def ws(websocket: WebSocket) -> None:
    settings: Settings = websocket.app.state.settings
    await websocket.accept()
    if not origin_allowed(websocket, settings):
        log.info("ws.foreign_origin")
        await websocket.close(code=FOREIGN_ORIGIN, reason="Origin not allowed")
        return
    viewer = await _viewer(websocket)
    connection = Connection(
        user_id=viewer.id if viewer else None, admin=bool(viewer and viewer.is_admin)
    )
    hub: Hub = websocket.app.state.hub
    registry: Registry = websocket.app.state.metrics
    stop_listening = hub.listen(connection.offer)
    registry.ws_opened()
    sender = asyncio.create_task(_pump(websocket, connection, registry), name="ws-send")
    log.info("ws.connected", signed_in=viewer is not None)
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = client_message_adapter.validate_json(raw)
            except ValidationError:
                log.info("ws.bad_message")
                continue
            if isinstance(message, WsView):
                connection.bbox = message.bbox
            elif isinstance(message, WsWatch):
                target = message.request_id
                if target is not None and not await may_watch(
                    websocket.app.state.sessionmaker, connection, target
                ):
                    log.info("ws.watch_refused")
                    target = None
                set_watch(hub, connection, target)
            elif isinstance(message, WsMetrics):
                set_metrics(hub, connection, message.on)
    except WebSocketDisconnect:
        pass
    finally:
        set_watch(hub, connection, None)
        set_metrics(hub, connection, False)
        stop_listening()
        registry.ws_closed()
        sender.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await sender
        log.info("ws.closed", dropped=connection.dropped)
