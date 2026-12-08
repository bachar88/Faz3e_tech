import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Final
from uuid import UUID

from fastapi import Response
from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import Session, User

COOKIE: Final = "faz3a_session"
LIFETIME: Final = timedelta(days=30)
REFRESH_AFTER: Final = timedelta(days=1)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def set_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(LIFETIME.total_seconds()),
        path="/",
        domain=settings.cookie_domain,
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


def clear_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        COOKIE,
        path="/",
        domain=settings.cookie_domain,
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


async def start_session(db: AsyncSession, user_id: UUID) -> str:
    token = new_token()
    await db.execute(
        insert(Session).values(
            token_hash=token_hash(token),
            user_id=user_id,
            expires_at=datetime.now(UTC) + LIFETIME,
        )
    )
    return token


async def end_session(db: AsyncSession, token: str) -> None:
    await db.execute(delete(Session).where(Session.token_hash == token_hash(token)))


async def user_for_token(db: AsyncSession, token: str) -> tuple[User, bool] | None:
    digest = token_hash(token)
    now = datetime.now(UTC)
    row = (
        await db.execute(
            select(User, Session.expires_at)
            .join(Session, Session.user_id == User.id)
            .where(Session.token_hash == digest, Session.expires_at > now)
        )
    ).first()
    if row is None:
        return None
    user, expires_at = row
    if expires_at - now >= LIFETIME - REFRESH_AFTER:
        return user, False
    await db.execute(
        update(Session).where(Session.token_hash == digest).values(expires_at=now + LIFETIME)
    )
    await db.commit()
    return user, True
