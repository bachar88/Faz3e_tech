from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.lifecycle import Status
from app.schemas.requests import Message

HISTORY_LIMIT: Final = 500


@dataclass(frozen=True, slots=True)
class Participation:
    status: Status
    is_author: bool
    is_helper: bool

    @property
    def takes_part(self) -> bool:
        return self.is_author or self.is_helper


_PARTICIPATION = text("""
SELECT r.status, r.author_id = :user AS is_author,
       EXISTS (SELECT 1 FROM assignments x
               WHERE x.request_id = r.id AND x.helper_id = :user AND x.withdrawn_at IS NULL)
         AS is_helper
FROM requests r WHERE r.id = :id
""")


async def participation(db: AsyncSession, request_id: UUID, user_id: UUID) -> Participation | None:
    row = (await db.execute(_PARTICIPATION, {"id": request_id, "user": user_id})).first()
    return None if row is None else Participation(row.status, row.is_author, row.is_helper)


_PARTICIPANTS = text("""
SELECT author_id AS id FROM requests WHERE id = :id
UNION
SELECT helper_id FROM assignments WHERE request_id = :id AND withdrawn_at IS NULL
""")


async def participants(db: AsyncSession, request_id: UUID) -> frozenset[UUID]:
    return frozenset(await db.scalars(_PARTICIPANTS, {"id": request_id}))


_HISTORY = text("""
SELECT m.id, u.nickname AS sender, m.body, m.created_at, m.sender_id = :viewer AS mine
FROM messages m JOIN users u ON u.id = m.sender_id
WHERE m.request_id = :id AND m.id > :after
ORDER BY m.id
LIMIT :limit
""")


async def history(
    db: AsyncSession, request_id: UUID, viewer_id: UUID, after: int = 0
) -> list[Message]:
    rows = await db.execute(
        _HISTORY, {"id": request_id, "viewer": viewer_id, "after": after, "limit": HISTORY_LIMIT}
    )
    return [Message.model_validate(dict(row)) for row in rows.mappings()]


_ADD = text("""
INSERT INTO messages (request_id, sender_id, body) VALUES (:id, :sender, :body)
RETURNING id, created_at
""")


async def add(
    db: AsyncSession, request_id: UUID, sender_id: UUID, nickname: str, body: str
) -> Message:
    row = (await db.execute(_ADD, {"id": request_id, "sender": sender_id, "body": body})).one()
    return Message(id=row.id, sender=nickname, body=body, created_at=row.created_at, mine=True)
