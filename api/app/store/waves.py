from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import orjson
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.catalog import Category, Need, Skill, Urgency
from app.queries import CANDIDATES


@dataclass(frozen=True, slots=True)
class Due:
    id: UUID
    author_id: UUID
    category: Category
    need: Need
    urgency: Urgency
    title: str
    area_label: str | None
    wave: int
    capacity: int
    accepted_count: int
    is_official: bool
    expires_at: datetime
    created_at: datetime
    match_point: tuple[float, float]
    public_point: tuple[float, float]


_CLAIM = text("""
SELECT r.id, r.author_id, r.category, r.need, r.urgency, r.title, r.area_label, r.wave,
       r.capacity, r.accepted_count, r.is_official, r.expires_at, r.created_at,
       ST_X(COALESCE(r.exact_geog, r.public_geog)::geometry) AS match_lon,
       ST_Y(COALESCE(r.exact_geog, r.public_geog)::geometry) AS match_lat,
       ST_X(r.public_geog::geometry) AS public_lon, ST_Y(r.public_geog::geometry) AS public_lat
FROM requests r
WHERE r.status = 'open' AND r.next_wave_at <= now()
ORDER BY r.urgency DESC, r.next_wave_at
LIMIT 20
FOR NO KEY UPDATE OF r SKIP LOCKED
""")


async def claim_due(db: AsyncSession) -> list[Due]:
    rows = await db.execute(_CLAIM)
    return [
        Due(
            id=row.id,
            author_id=row.author_id,
            category=row.category,
            need=row.need,
            urgency=row.urgency,
            title=row.title,
            area_label=row.area_label,
            wave=row.wave,
            capacity=row.capacity,
            accepted_count=row.accepted_count,
            is_official=row.is_official,
            expires_at=row.expires_at,
            created_at=row.created_at,
            match_point=(row.match_lon, row.match_lat),
            public_point=(row.public_lon, row.public_lat),
        )
        for row in rows
    ]


@dataclass(frozen=True, slots=True)
class CandidateRow:
    user_id: UUID
    distance_m: float
    trust_level: int
    alerts_received: int
    alerts_accepted: int
    is_simulated: bool
    skills: tuple[Skill, ...]


async def candidates(
    db: AsyncSession, due: Due, radius_m: int, required_skill: Skill | None
) -> list[CandidateRow]:
    lon, lat = due.match_point
    rows = await db.execute(
        CANDIDATES,
        {
            "lon": lon,
            "lat": lat,
            "wave_radius_m": radius_m,
            "author_id": due.author_id,
            "required_skill": required_skill,
            "request_id": due.id,
        },
    )
    return [
        CandidateRow(
            user_id=row.id,
            distance_m=row.d,
            trust_level=row.trust_level,
            alerts_received=row.alerts_received,
            alerts_accepted=row.alerts_accepted,
            is_simulated=row.is_simulated,
            skills=tuple(row.skills or ()),
        )
        for row in rows
    ]


@dataclass(frozen=True, slots=True)
class NewAlert:
    helper_id: UUID
    distance_m: int
    score: float
    score_parts: Mapping[str, float]


@dataclass(frozen=True, slots=True)
class StoredAlert:
    id: int
    helper_id: UUID
    sent_at: datetime


_INSERT_ALERTS = text("""
INSERT INTO alerts (request_id, helper_id, wave, distance_m, score, score_parts)
SELECT :request_id, x.helper_id, :wave, x.distance_m, x.score, x.score_parts
FROM jsonb_to_recordset(CAST(:rows AS jsonb))
     AS x(helper_id uuid, distance_m integer, score real, score_parts jsonb)
RETURNING id, helper_id, sent_at
""")
_COUNT_RECEIVED = text(
    "UPDATE users SET alerts_received = alerts_received + 1 WHERE id = ANY(CAST(:ids AS uuid[]))"
)


async def insert_alerts(
    db: AsyncSession, request_id: UUID, wave: int, alerts: Sequence[NewAlert]
) -> list[StoredAlert]:
    if not alerts:
        return []
    rows = orjson.dumps(
        [
            {
                "helper_id": str(alert.helper_id),
                "distance_m": alert.distance_m,
                "score": alert.score,
                "score_parts": dict(alert.score_parts),
            }
            for alert in alerts
        ]
    ).decode()
    stored = await db.execute(
        _INSERT_ALERTS, {"request_id": request_id, "wave": wave, "rows": rows}
    )
    result = [StoredAlert(row.id, row.helper_id, row.sent_at) for row in stored]
    await db.execute(_COUNT_RECEIVED, {"ids": [alert.helper_id for alert in alerts]})
    return result


_ADVANCE = text("""
UPDATE requests SET wave = :wave, next_wave_at = now() + CAST(:interval AS interval)
WHERE id = :id
""")
_FINISH = text("UPDATE requests SET next_wave_at = NULL WHERE id = :id")


async def advance(db: AsyncSession, request_id: UUID, wave: int, interval: timedelta) -> None:
    await db.execute(_ADVANCE, {"id": request_id, "wave": wave, "interval": interval})


async def finish(db: AsyncSession, request_id: UUID) -> None:
    await db.execute(_FINISH, {"id": request_id})


@dataclass(frozen=True, slots=True)
class HelperPlace:
    public_distance_m: float
    point: tuple[float, float]


_PLACES = text("""
SELECT DISTINCT ON (hp.user_id) hp.user_id, ST_Distance(hp.geog, r.public_geog) AS d,
       ST_X(hp.geog::geometry) AS lon, ST_Y(hp.geog::geometry) AS lat
FROM helper_points hp
JOIN requests r ON r.id = :request_id
WHERE hp.user_id = ANY(CAST(:ids AS uuid[]))
  AND (hp.expires_at IS NULL OR hp.expires_at > now())
ORDER BY hp.user_id, ST_Distance(hp.geog, r.public_geog)
""")


async def helper_places(
    db: AsyncSession, request_id: UUID, helper_ids: Sequence[UUID]
) -> dict[UUID, HelperPlace]:
    if not helper_ids:
        return {}
    rows = await db.execute(_PLACES, {"request_id": request_id, "ids": list(helper_ids)})
    return {row.user_id: HelperPlace(row.d, (row.lon, row.lat)) for row in rows}


_PUSH_RESULTS = text("""
UPDATE alerts a SET push_status = x.status, push_send_ms = x.ms
FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(id bigint, status text, ms integer)
WHERE a.id = x.id
""")


async def record_push_results(
    db: AsyncSession, results: Mapping[int, tuple[str, int | None]]
) -> None:
    if not results:
        return
    rows: list[dict[str, Any]] = [
        {"id": alert_id, "status": status, "ms": ms} for alert_id, (status, ms) in results.items()
    ]
    await db.execute(_PUSH_RESULTS, {"rows": orjson.dumps(rows).decode()})
