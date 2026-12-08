from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.realtime.hub import Hub
from app.schemas.requests import RequestPrivate
from app.store import requests as store


async def publish_request(db: AsyncSession, hub: Hub, request_id: UUID) -> None:
    if not hub.watched(request_id):
        return
    row = await store.read_request(db, request_id)
    if row is None:
        return
    parts = await store.private_parts(db, [request_id])
    private: dict[UUID, RequestPrivate] = {row.author_id: parts.view(row, "author")}
    for helper_id, _ in parts.helpers.get(request_id, []):
        private.setdefault(helper_id, parts.view(row, "helper"))
    hub.request_updated(row.public(), private)
