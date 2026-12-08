import asyncio
import contextlib
from collections.abc import Callable
from uuid import UUID

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.dev.seed import nearest_city
from app.geo.nominatim import ReverseGeocoder
from app.realtime.hub import Hub
from app.realtime.updates import publish_request
from app.store import requests as store

log = structlog.get_logger()


class AreaLabeler:
    def __init__(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        hub: Hub,
        geocoder: ReverseGeocoder,
    ) -> None:
        self.geocoder = geocoder
        self._sessionmaker = sessionmaker
        self._hub = hub
        self._queue: asyncio.Queue[UUID] = asyncio.Queue(maxsize=10_000)
        self._worker: asyncio.Task[None] | None = None
        self.wake: Callable[[], None] | None = None

    def start(self) -> None:
        self._worker = asyncio.create_task(self._run(), name="area-labeler")

    async def stop(self) -> None:
        if self._worker:
            self._worker.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._worker

    def enqueue(self, request_id: UUID) -> None:
        try:
            self._queue.put_nowait(request_id)
        except asyncio.QueueFull:
            log.warning("area_labeler.queue_full")

    async def idle(self) -> None:
        await self._queue.join()

    async def _run(self) -> None:
        while True:
            request_id = await self._queue.get()
            try:
                await self.label(request_id)
            except Exception:
                log.exception("area_labeler.failed")
            finally:
                self._queue.task_done()

    async def label(self, request_id: UUID) -> None:
        async with self._sessionmaker() as db:
            row = (
                await db.execute(
                    text("""
                    SELECT ST_X(r.public_geog::geometry) AS lon,
                           ST_Y(r.public_geog::geometry) AS lat, u.is_simulated
                    FROM requests r JOIN users u ON u.id = r.author_id
                    WHERE r.id = :id AND r.area_label IS NULL
                      AND r.status IN ('open', 'accepted')
                    """),
                    {"id": request_id},
                )
            ).first()
            if row is None:
                return
            label = (
                nearest_city(row.lon, row.lat)
                if row.is_simulated
                else await self.geocoder.reverse(row.lon, row.lat)
            )
            if not label:
                return
            updated = await db.execute(
                text(
                    "UPDATE requests SET area_label = :label WHERE id = :id AND area_label IS NULL"
                ),
                {"id": request_id, "label": label},
            )
            if not updated.rowcount:  # type: ignore[attr-defined]
                return
            await store.record_event(db, request_id, "area_labeled", {"label": label})
            await db.commit()
            if self.wake is not None:
                self.wake()
            request = await store.read_request(db, request_id)
            if request is not None:
                self._hub.pin_updated(request.pin())
                await publish_request(db, self._hub, request_id)
