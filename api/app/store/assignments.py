from collections.abc import Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.lifecycle import Status
from app.queries import ACCEPT


@dataclass(frozen=True, slots=True)
class Helper:
    id: UUID
    nickname: str


_ACTIVE = text("""
SELECT 1 FROM assignments
WHERE request_id = :request_id AND helper_id = :helper_id AND withdrawn_at IS NULL
""")


async def has_accepted(db: AsyncSession, request_id: UUID, helper_id: UUID) -> bool:
    found = await db.scalar(_ACTIVE, {"request_id": request_id, "helper_id": helper_id})
    return found is not None


async def take_place(db: AsyncSession, request_id: UUID, helper_id: UUID) -> Status | None:
    status: Status | None = await db.scalar(ACCEPT, {"id": request_id, "helper_id": helper_id})
    return status


_ASSIGN = text("""
INSERT INTO assignments (request_id, helper_id) VALUES (:request_id, :helper_id)
ON CONFLICT (request_id, helper_id) DO UPDATE
  SET accepted_at = now(), withdrawn_at = NULL, confirmed_at = NULL
  WHERE assignments.withdrawn_at IS NOT NULL
RETURNING accepted_at
""")


async def assign(db: AsyncSession, request_id: UUID, helper_id: UUID) -> bool:
    row = (await db.execute(_ASSIGN, {"request_id": request_id, "helper_id": helper_id})).first()
    return row is not None


@dataclass(frozen=True, slots=True)
class Answered:
    alert_id: int
    wave: int
    since_sent_ms: int


_ANSWER = text("""
WITH answered AS (
  UPDATE alerts SET response = 'accepted', responded_at = clock_timestamp()
  WHERE request_id = :request_id AND helper_id = :helper_id
    AND response IS DISTINCT FROM 'accepted'
  RETURNING id, wave, sent_at, responded_at
),
counted AS (
  UPDATE users SET alerts_accepted = alerts_accepted + 1
  WHERE id = :helper_id AND EXISTS (SELECT 1 FROM answered)
)
SELECT id, wave, round(extract(epoch FROM responded_at - sent_at) * 1000) AS ms FROM answered
""")


async def answer_alert(db: AsyncSession, request_id: UUID, helper_id: UUID) -> Answered | None:
    row = (await db.execute(_ANSWER, {"request_id": request_id, "helper_id": helper_id})).first()
    return None if row is None else Answered(row.id, row.wave, int(row.ms))


_UNANSWERED = text("""
SELECT helper_id FROM alerts
WHERE request_id = :request_id AND response IS NULL AND helper_id <> :except
""")


async def undecided_helpers(db: AsyncSession, request_id: UUID, except_id: UUID) -> list[UUID]:
    rows = await db.scalars(_UNANSWERED, {"request_id": request_id, "except": except_id})
    return list(rows)


_WITHDRAW = text("""
UPDATE assignments SET withdrawn_at = now()
WHERE request_id = :request_id AND helper_id = :helper_id
  AND withdrawn_at IS NULL AND confirmed_at IS NULL
RETURNING accepted_at
""")
_FREE_PLACE = text("""
UPDATE requests SET
  accepted_count = accepted_count - 1,
  status       = 'open',
  accepted_at  = NULL,
  wave         = CASE WHEN status = 'accepted' THEN LEAST(wave, 2) ELSE wave END,
  next_wave_at = CASE WHEN status = 'accepted' THEN now() ELSE next_wave_at END,
  expires_at   = CASE WHEN status = 'accepted'
                      THEN GREATEST(expires_at, now() + CAST(:ttl AS interval))
                      ELSE expires_at END
WHERE id = :id
""")


async def withdraw(db: AsyncSession, request_id: UUID, helper_id: UUID) -> bool:
    row = (await db.execute(_WITHDRAW, {"request_id": request_id, "helper_id": helper_id})).first()
    return row is not None


async def free_place(db: AsyncSession, request_id: UUID, ttl: timedelta) -> None:
    await db.execute(_FREE_PLACE, {"id": request_id, "ttl": ttl})


_ACTIVE_HELPERS = text("""
SELECT u.id, u.nickname FROM assignments x JOIN users u ON u.id = x.helper_id
WHERE x.request_id = :request_id AND x.withdrawn_at IS NULL
ORDER BY x.accepted_at
""")


async def active_helpers(db: AsyncSession, request_id: UUID) -> list[Helper]:
    rows = await db.execute(_ACTIVE_HELPERS, {"request_id": request_id})
    return [Helper(row.id, row.nickname) for row in rows]


_CONFIRM = text("""
UPDATE assignments SET confirmed_at = now()
WHERE request_id = :request_id AND helper_id = ANY(CAST(:ids AS uuid[]))
  AND withdrawn_at IS NULL AND confirmed_at IS NULL
""")


async def confirm(db: AsyncSession, request_id: UUID, helpers: Sequence[Helper]) -> None:
    await db.execute(_CONFIRM, {"request_id": request_id, "ids": [h.id for h in helpers]})


_CONFIRMED_HELPER = text("""
SELECT u.id, u.nickname FROM assignments x JOIN users u ON u.id = x.helper_id
WHERE x.request_id = :request_id AND u.nickname = :nickname AND x.confirmed_at IS NOT NULL
""")
_RATE = text("""
INSERT INTO ratings (request_id, rater_id, helper_id, stars, comment)
VALUES (:request_id, :rater_id, :helper_id, :stars, :comment)
ON CONFLICT (request_id, helper_id) DO NOTHING
RETURNING stars
""")

RateResult = Literal["rated", "not_confirmed", "already_rated"]


async def rate(
    db: AsyncSession,
    request_id: UUID,
    rater_id: UUID,
    nickname: str,
    stars: int,
    comment: str | None,
) -> tuple[RateResult, Helper | None]:
    row = (
        await db.execute(_CONFIRMED_HELPER, {"request_id": request_id, "nickname": nickname})
    ).first()
    if row is None:
        return "not_confirmed", None
    helper = Helper(row.id, row.nickname)
    stored = await db.scalar(
        _RATE,
        {
            "request_id": request_id,
            "rater_id": rater_id,
            "helper_id": helper.id,
            "stars": stars,
            "comment": comment,
        },
    )
    return ("rated" if stored is not None else "already_rated"), helper
