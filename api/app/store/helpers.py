from collections.abc import Sequence
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.catalog import Skill
from app.schemas.users import Zone

DEFAULT_RADIUS_M: Final = 5000
POSITION_MIN_INTERVAL_S: Final = 120
POSITION_MIN_MOVE_M: Final = 200

_UPSERT_SETTINGS = text("""
INSERT INTO helper_settings (user_id, available, skills, default_radius_m)
VALUES (:id, COALESCE(:available, false), COALESCE(CAST(:skills AS text[]), '{}'),
        COALESCE(:radius, 5000))
ON CONFLICT (user_id) DO UPDATE SET
  available        = COALESCE(:available, helper_settings.available),
  skills           = COALESCE(CAST(:skills AS text[]), helper_settings.skills),
  default_radius_m = COALESCE(:radius, helper_settings.default_radius_m),
  updated_at       = now()
RETURNING default_radius_m
""")
_SEEN_RADIUS = text("""
UPDATE helper_points SET radius_m = :radius WHERE user_id = :id AND kind = 'last_seen'
""")


async def update_settings(
    db: AsyncSession,
    user_id: UUID,
    *,
    available: bool | None,
    skills: Sequence[Skill] | None,
    default_radius_m: int | None,
) -> None:
    radius = await db.scalar(
        _UPSERT_SETTINGS,
        {
            "id": user_id,
            "available": available,
            "skills": None if skills is None else sorted(set(skills)),
            "radius": default_radius_m,
        },
    )
    if default_radius_m is not None:
        await db.execute(_SEEN_RADIUS, {"id": user_id, "radius": radius})


_DROP_ZONES = text("DELETE FROM helper_points WHERE user_id = :id AND kind = 'zone'")
_ADD_ZONE = text("""
INSERT INTO helper_points (user_id, kind, label, geog, radius_m)
VALUES (:id, 'zone', :label, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :radius)
""")


async def replace_zones(db: AsyncSession, user_id: UUID, zones: Sequence[Zone]) -> None:
    await db.execute(_DROP_ZONES, {"id": user_id})
    for zone in zones:
        await db.execute(
            _ADD_ZONE,
            {
                "id": user_id,
                "label": zone.label,
                "lon": zone.lon,
                "lat": zone.lat,
                "radius": zone.radius_m,
            },
        )


_SEEN = text("""
INSERT INTO helper_points (user_id, kind, geog, radius_m, expires_at)
VALUES (:id, 'last_seen', ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
        COALESCE((SELECT default_radius_m FROM helper_settings WHERE user_id = :id), 5000),
        now() + interval '2 hours')
ON CONFLICT (user_id) WHERE kind = 'last_seen' DO UPDATE SET
  geog = EXCLUDED.geog, radius_m = EXCLUDED.radius_m, expires_at = EXCLUDED.expires_at
WHERE helper_points.expires_at < now() + interval '2 hours' - make_interval(secs => :interval)
   OR NOT ST_DWithin(helper_points.geog, EXCLUDED.geog, :move)
RETURNING id
""")


async def report_position(db: AsyncSession, user_id: UUID, lon: float, lat: float) -> bool:
    stored = await db.scalar(
        _SEEN,
        {
            "id": user_id,
            "lon": lon,
            "lat": lat,
            "interval": POSITION_MIN_INTERVAL_S,
            "move": POSITION_MIN_MOVE_M,
        },
    )
    return stored is not None


_SUBSCRIBE = text("""
INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
VALUES (:id, :endpoint, :p256dh, :auth, :agent)
ON CONFLICT (endpoint) DO UPDATE SET
  user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
  user_agent = EXCLUDED.user_agent
""")
_UNSUBSCRIBE = text("DELETE FROM push_subscriptions WHERE user_id = :id AND endpoint = :endpoint")


async def subscribe(
    db: AsyncSession, user_id: UUID, endpoint: str, p256dh: str, auth: str, agent: str | None
) -> None:
    await db.execute(
        _SUBSCRIBE,
        {
            "id": user_id,
            "endpoint": endpoint,
            "p256dh": p256dh,
            "auth": auth,
            "agent": agent[:200] if agent else None,
        },
    )


async def unsubscribe(db: AsyncSession, user_id: UUID, endpoint: str) -> None:
    await db.execute(_UNSUBSCRIBE, {"id": user_id, "endpoint": endpoint})
