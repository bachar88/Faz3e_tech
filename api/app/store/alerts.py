from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.store.requests import record_event


@dataclass(frozen=True, slots=True)
class InboxRow:
    alert_id: int
    request_id: UUID
    wave: int
    sent_at: datetime
    public_distance_m: float | None


_INBOX = text("""
SELECT a.id, a.request_id, a.wave, a.sent_at,
       (SELECT min(ST_Distance(hp.geog, r.public_geog))
        FROM helper_points hp WHERE hp.user_id = a.helper_id) AS public_d
FROM alerts a
JOIN requests r ON r.id = a.request_id
WHERE a.helper_id = :helper AND a.response IS NULL AND r.status = 'open'
ORDER BY a.sent_at DESC
LIMIT 50
""")
_ACTIVE = text("""
SELECT x.request_id FROM assignments x
JOIN requests r ON r.id = x.request_id
WHERE x.helper_id = :helper AND x.withdrawn_at IS NULL AND x.confirmed_at IS NULL
  AND r.status IN ('open', 'accepted')
ORDER BY x.accepted_at DESC
""")


async def inbox(db: AsyncSession, helper_id: UUID) -> list[InboxRow]:
    rows = await db.execute(_INBOX, {"helper": helper_id})
    return [InboxRow(row.id, row.request_id, row.wave, row.sent_at, row.public_d) for row in rows]


async def active_requests(db: AsyncSession, helper_id: UUID) -> list[UUID]:
    return list((await db.scalars(_ACTIVE, {"helper": helper_id})).all())


async def closed_requests(db: AsyncSession, helper_id: UUID) -> list[UUID]:
    query = text("""
        SELECT r.id FROM assignments x JOIN requests r ON r.id = x.request_id
        WHERE x.helper_id = :helper AND x.withdrawn_at IS NULL
          AND r.status IN ('confirmed', 'expired', 'cancelled')
        ORDER BY r.closed_at DESC, r.id LIMIT 100
    """)
    return list((await db.scalars(query, {"helper": helper_id})).all())


DeclineResult = Literal["declined", "not_alerted", "already_answered"]

_DECLINE = text("""
UPDATE alerts SET response = 'declined', responded_at = clock_timestamp()
WHERE request_id = :request_id AND helper_id = :helper AND response IS NULL
RETURNING id, wave
""")
_ANSWER = text("SELECT response FROM alerts WHERE request_id = :request_id AND helper_id = :helper")


async def decline(db: AsyncSession, request_id: UUID, helper_id: UUID) -> DeclineResult:
    declined = (await db.execute(_DECLINE, {"request_id": request_id, "helper": helper_id})).first()
    if declined is not None:
        await record_event(
            db, request_id, "declined", {"alert_id": declined.id, "wave": declined.wave}
        )
        return "declined"
    answer = await db.scalar(_ANSWER, {"request_id": request_id, "helper": helper_id})
    return "not_alerted" if answer is None else "already_answered"


AckKind = Literal["delivered", "opened"]


@dataclass(frozen=True, slots=True)
class Acked:
    request_id: UUID
    first: bool
    since_sent_ms: int
    simulated: bool


_ACKS = {
    "delivered": text("""
    WITH before AS (SELECT delivered_at AS stamp FROM alerts WHERE id = :id)
    UPDATE alerts SET delivered_at = COALESCE(delivered_at, clock_timestamp())
    WHERE id = :id
    RETURNING request_id, wave, sent_at, delivered_at AS stamp,
              (SELECT stamp IS NULL FROM before) AS first,
              (SELECT is_simulated FROM users WHERE id = helper_id) AS simulated
    """),
    "opened": text("""
    WITH before AS (SELECT opened_at AS stamp FROM alerts WHERE id = :id)
    UPDATE alerts SET opened_at = COALESCE(opened_at, clock_timestamp()),
                      delivered_at = COALESCE(delivered_at, clock_timestamp())
    WHERE id = :id
    RETURNING request_id, wave, sent_at, opened_at AS stamp,
              (SELECT stamp IS NULL FROM before) AS first,
              (SELECT is_simulated FROM users WHERE id = helper_id) AS simulated
    """),
}


async def acknowledge(db: AsyncSession, alert_id: int, kind: AckKind) -> Acked | None:
    row = (await db.execute(_ACKS[kind], {"id": alert_id})).first()
    if row is None:
        return None
    since_sent_ms = round((row.stamp - row.sent_at).total_seconds() * 1000)
    if row.first:
        await record_event(
            db,
            row.request_id,
            f"alert_{kind}",
            {"alert_id": alert_id, "wave": row.wave, "ms": since_sent_ms},
        )
    return Acked(row.request_id, bool(row.first), since_sent_ms, bool(row.simulated))
