import asyncio
from collections.abc import Iterable
from typing import Literal
from uuid import UUID

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.push.dispatch import Dispatcher
from app.push.sender import PushMessage, PushUrgency
from app.realtime.hub import Audience, Hub
from app.schemas.ws import WsNotice

log = structlog.get_logger()

NoticeKind = Literal["no_helper_yet", "accepted_by", "withdrawn", "confirmed", "taken"]
DEFAULT_TTL_S = 3600


class Notifier:
    def __init__(
        self, sessionmaker: async_sessionmaker[AsyncSession], hub: Hub, dispatcher: Dispatcher
    ) -> None:
        self._sessionmaker = sessionmaker
        self._hub = hub
        self._dispatcher = dispatcher
        self._tasks: set[asyncio.Task[None]] = set()

    def notify(
        self,
        user_ids: Iterable[UUID],
        request_id: UUID,
        kind: NoticeKind,
        text: str,
        *,
        title: str,
        ttl_s: int = DEFAULT_TTL_S,
        urgency: PushUrgency = "normal",
        topic: str | None = None,
    ) -> None:
        ids = frozenset(user_ids)
        if not ids:
            return
        self._hub.publish(
            WsNotice(request_id=request_id, kind=kind, message=text), Audience(users=ids)
        )
        payload = {"type": kind, "request_id": str(request_id), "title": title, "text": text}
        task = asyncio.create_task(self._push(ids, PushMessage(payload, ttl_s, urgency, topic)))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _push(self, ids: frozenset[UUID], message: PushMessage) -> None:
        try:
            await self._dispatcher.to_users(self._sessionmaker, ids, message)
        except Exception:
            log.exception("notify.push_failed", kind=message.payload["type"])

    async def drain(self) -> None:
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)
