from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import lifecycle
from app.domain.catalog import NEEDS
from app.store import assignments
from app.store import requests as store


@dataclass(slots=True)
class Ban:
    user_id: UUID
    nickname: str
    already: bool
    cancelled: list[UUID] = field(default_factory=list)
    left: list[tuple[UUID, UUID, bool]] = field(default_factory=list)


_BAN = text("""
UPDATE users SET banned_at = COALESCE(banned_at, now())
WHERE nickname = :nickname
RETURNING id, nickname, banned_at < now() AS already
""")
_AUTHORED = text("""
SELECT id FROM requests WHERE author_id = :id AND status IN ('open', 'accepted')
ORDER BY id
""")
_HELPING = text("""
SELECT x.request_id FROM assignments x JOIN requests r ON r.id = x.request_id
WHERE x.helper_id = :id AND x.withdrawn_at IS NULL AND x.confirmed_at IS NULL
  AND r.status IN ('open', 'accepted')
ORDER BY x.request_id
""")


async def ban(db: AsyncSession, nickname: str) -> Ban | None:
    row = (await db.execute(_BAN, {"nickname": nickname})).first()
    if row is None:
        return None
    result = Ban(user_id=row.id, nickname=row.nickname, already=bool(row.already))
    for request_id in list(await db.scalars(_AUTHORED, {"id": row.id})):
        locked = await store.lock_request(db, request_id)
        if locked is None or locked.status not in lifecycle.LIVE:
            continue
        lifecycle.require(locked.status, "cancelled")
        await store.close(db, locked, "cancelled", "cancelled", {"by": "moderation"})
        result.cancelled.append(request_id)
    for request_id in list(await db.scalars(_HELPING, {"id": row.id})):
        locked = await store.lock_request(db, request_id)
        if locked is None or locked.status not in lifecycle.LIVE:
            continue
        if not await assignments.withdraw(db, request_id, row.id):
            continue
        reopened = locked.status == "accepted"
        await assignments.free_place(db, request_id, NEEDS[locked.need].ttl)
        await store.record_event(
            db,
            request_id,
            "withdrawn",
            {"helper": row.nickname, "reopened": reopened, "by": "moderation"},
        )
        result.left.append((request_id, locked.author_id, reopened))
    return result
