import random
from typing import Any

from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import nicknames
from app.models import User
from app.schemas.orgs import OrgMine
from app.schemas.users import HelperSettings, Me, Zone

_rng = random.SystemRandom()


async def create_user(
    db: AsyncSession,
    *,
    nickname: str | None = None,
    email: str | None = None,
    google_sub: str | None = None,
    is_admin: bool = False,
) -> User:
    names = [nickname] if nickname else nicknames.candidates(_rng)
    for name in names:
        user_id = await db.scalar(
            insert(User)
            .values(nickname=name, email=email, google_sub=google_sub, is_admin=is_admin)
            .on_conflict_do_nothing()
            .returning(User.id)
        )
        if user_id is not None:
            return await _get(db, User.id == user_id)
        existing = await _existing(db, email=email, google_sub=google_sub)
        if existing is not None:
            return existing
    raise RuntimeError("no free nickname after 40 tries")  # pragma: no cover


async def _get(db: AsyncSession, *where: Any) -> User:
    user = await db.scalar(select(User).where(*where))
    if user is None:  # pragma: no cover
        raise LookupError("user vanished")
    return user


async def _existing(db: AsyncSession, *, email: str | None, google_sub: str | None) -> User | None:
    if google_sub is not None:
        user = await db.scalar(select(User).where(User.google_sub == google_sub))
        if user is not None:
            return user
    if email is not None:
        return await db.scalar(select(User).where(User.email == email))
    return None


async def user_by_email(db: AsyncSession, email: str) -> User | None:
    return await _existing(db, email=email, google_sub=None)


async def user_for_email(db: AsyncSession, email: str) -> User:
    existing = await _existing(db, email=email, google_sub=None)
    return existing or await create_user(db, email=email)


async def user_for_google(db: AsyncSession, sub: str, email: str | None) -> User:
    user = await _existing(db, email=None, google_sub=sub)
    if user is not None:
        return user
    if email is not None:
        user = await _existing(db, email=email, google_sub=None)
        if user is not None and user.google_sub is None:
            await db.execute(update(User).where(User.id == user.id).values(google_sub=sub))
            await db.refresh(user)
            return user
    return await create_user(db, email=email, google_sub=sub)


_ME_EXTRAS = text("""
SELECT hs.available, hs.skills, hs.default_radius_m,
       ((SELECT count(*) FROM ratings r WHERE r.helper_id = :id)
        + (SELECT count(*) FROM offer_ratings r WHERE r.subject_id = :id)) AS rating_count,
       (SELECT count(*) FROM push_subscriptions p WHERE p.user_id = :id) AS push_devices,
       COALESCE((
         SELECT json_agg(json_build_object(
                  'label', COALESCE(z.label, 'Zone'),
                  'lon', ST_X(z.geog::geometry), 'lat', ST_Y(z.geog::geometry),
                  'radius_m', z.radius_m) ORDER BY z.id)
         FROM helper_points z WHERE z.user_id = :id AND z.kind = 'zone'
       ), '[]'::json) AS zones,
       COALESCE((
         SELECT json_agg(json_build_object(
                  'id', o.id, 'name', o.name, 'kind', o.kind, 'city', o.city,
                  'verified', o.status = 'verified', 'status', o.status) ORDER BY o.created_at)
         FROM organizations o WHERE o.owner_id = :id
       ), '[]'::json) AS orgs
FROM (SELECT 1) AS one
LEFT JOIN helper_settings hs ON hs.user_id = :id
""")


async def load_me(db: AsyncSession, user: User) -> Me:
    extras = (await db.execute(_ME_EXTRAS, {"id": user.id})).one()
    return Me(
        id=user.id,
        nickname=user.nickname,
        email=user.email,
        has_password=user.password_hash is not None,
        is_admin=user.is_admin,
        trust_level=user.trust_level,
        confirmed_helps=user.confirmed_helps,
        rating=round(user.rating, 2),
        rating_count=extras.rating_count,
        helper=HelperSettings(
            available=bool(extras.available),
            skills=list(extras.skills or []),
            default_radius_m=extras.default_radius_m or 5000,
            zones=[Zone.model_validate(zone) for zone in extras.zones],
        ),
        push_devices=extras.push_devices,
        orgs=[OrgMine.model_validate(org) for org in extras.orgs],
    )
