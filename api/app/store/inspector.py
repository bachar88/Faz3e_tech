from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.admin import (
    AdminRequest,
    ScoreParts,
    Timeline,
    TimelineAlert,
    TimelineEvent,
    TimelineWave,
    TopQuery,
)
from app.schemas.users import UserPublic
from app.store.requests import _IS_ORG, RequestRow, read_requests

_RECENT = text("""
SELECT r.id, r.wave,
       count(a.id) AS alerted,
       count(a.delivered_at) AS delivered,
       EXTRACT(EPOCH FROM min(a.sent_at) - r.created_at) * 1000 AS post_to_first_alert_ms
FROM (SELECT id, wave, created_at FROM requests ORDER BY created_at DESC LIMIT :limit) r
LEFT JOIN alerts a ON a.request_id = r.id
GROUP BY r.id, r.wave, r.created_at
ORDER BY r.created_at DESC
""")


def _admin_request(row: RequestRow, counts: Any) -> AdminRequest:
    first = counts.post_to_first_alert_ms
    return AdminRequest.model_validate(
        {
            **row.public().model_dump(),
            "wave": counts.wave,
            "alerted": counts.alerted,
            "delivered": counts.delivered,
            "post_to_first_alert_ms": None if first is None else round(float(first), 1),
        }
    )


async def recent_requests(db: AsyncSession, limit: int) -> list[AdminRequest]:
    counts = (await db.execute(_RECENT, {"limit": limit})).all()
    rows = await read_requests(db, [count.id for count in counts])
    return [_admin_request(rows[c.id], c) for c in counts if c.id in rows]


_EVENTS = text("""
SELECT kind, at, data FROM request_events WHERE request_id = :id ORDER BY at, id
""")
_ALERTS = text(f"""
SELECT a.id, a.wave, a.distance_m, a.score, a.score_parts, a.push_status, a.push_send_ms,
       a.sent_at, a.delivered_at, a.opened_at, a.response, a.responded_at,
       u.nickname, u.trust_level, u.is_simulated, {_IS_ORG.format(user="u.id")} AS is_org
FROM alerts a JOIN users u ON u.id = a.helper_id
WHERE a.request_id = :id
ORDER BY a.wave, a.score DESC, a.id
""")  # noqa: S608
_COUNTS = text("""
SELECT r.id, r.wave, count(a.id) AS alerted, count(a.delivered_at) AS delivered,
       EXTRACT(EPOCH FROM min(a.sent_at) - r.created_at) * 1000 AS post_to_first_alert_ms
FROM requests r LEFT JOIN alerts a ON a.request_id = r.id
WHERE r.id = :id
GROUP BY r.id
""")


def _km(metres: int) -> float:
    return round(metres / 1000, 1)


def _waves(events: Sequence[TimelineEvent], alerts: Sequence[TimelineAlert]) -> list[TimelineWave]:
    sent = {event.data.get("wave"): event.at for event in events if event.kind == "alerts_sent"}
    waves = []
    for event in events:
        if event.kind != "wave_matched":
            continue
        number = int(event.data.get("wave", 0))
        mine = [alert for alert in alerts if alert.wave == number]
        waves.append(
            TimelineWave(
                wave=number,
                radius_m=int(event.data.get("radius_m", 0)),
                candidates=int(event.data.get("candidates", 0)),
                chosen=int(event.data.get("chosen", len(mine))),
                query_ms=float(event.data.get("query_ms", 0.0)),
                sent_at=sent.get(number, event.at),
                delivered=sum(alert.delivered_at is not None for alert in mine),
                opened=sum(alert.opened_at is not None for alert in mine),
                accepted=sum(alert.response == "accepted" for alert in mine),
                declined=sum(alert.response == "declined" for alert in mine),
            )
        )
    return waves


async def timeline(db: AsyncSession, request_id: UUID) -> Timeline | None:
    rows = await read_requests(db, [request_id])
    row = rows.get(request_id)
    counts = (await db.execute(_COUNTS, {"id": request_id})).first()
    if row is None or counts is None:
        return None
    posted_at = row.row["created_at"]
    events = [
        TimelineEvent(
            kind=event.kind,
            at=event.at,
            ms_since_posted=round((event.at - posted_at).total_seconds() * 1000, 1),
            data=event.data,
        )
        for event in await db.execute(_EVENTS, {"id": request_id})
    ]
    alerts = [
        TimelineAlert(
            alert_id=alert.id,
            wave=alert.wave,
            helper=UserPublic(
                nickname=alert.nickname, trust_level=alert.trust_level, is_org=alert.is_org
            ),
            is_simulated=alert.is_simulated,
            distance_km=_km(alert.distance_m),
            score=round(alert.score, 3),
            score_parts=ScoreParts.model_validate(alert.score_parts),
            push_status=alert.push_status,
            push_send_ms=alert.push_send_ms,
            sent_at=alert.sent_at,
            delivered_at=alert.delivered_at,
            opened_at=alert.opened_at,
            response=alert.response,
            responded_at=alert.responded_at,
        )
        for alert in await db.execute(_ALERTS, {"id": request_id})
    ]
    return Timeline(
        request=_admin_request(row, counts),
        events=events,
        waves=_waves(events, alerts),
        alerts=alerts,
    )


_TOP = text("""
SELECT query, calls, mean_exec_time AS mean_ms, total_exec_time AS total_ms, rows
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND query NOT ILIKE '%pg_stat_statements%'
ORDER BY total_exec_time DESC
LIMIT 10
""")


async def top_queries(db: AsyncSession) -> list[TopQuery]:
    rows = (await db.execute(_TOP)).all()
    return [
        TopQuery(
            query=" ".join(row.query.split()),
            calls=row.calls,
            mean_ms=round(row.mean_ms, 2),
            total_ms=round(row.total_ms, 1),
            rows=row.rows,
        )
        for row in rows
    ]
