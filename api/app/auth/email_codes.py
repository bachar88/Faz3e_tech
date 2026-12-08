import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Final

from sqlalchemy import delete, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import ApiError
from app.models import EmailCode

VALID_FOR: Final = timedelta(minutes=10)
MAX_ATTEMPTS: Final = 5


def new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def code_hash(code: str, secret: str) -> bytes:
    return hashlib.sha256((code + secret).encode()).digest()


async def store_code(db: AsyncSession, email: str, code: str, secret: str) -> None:
    values = {
        "code_hash": code_hash(code, secret),
        "attempts": 0,
        "expires_at": datetime.now(UTC) + VALID_FOR,
    }
    await db.execute(
        insert(EmailCode)
        .values(email=email, **values)
        .on_conflict_do_update(index_elements=[EmailCode.email], set_=values)
    )


_ATTEMPT = text("""
UPDATE email_codes SET attempts = attempts + 1
WHERE email = :email
RETURNING code_hash, attempts, expires_at > now() AS live
""")


async def check_code(db: AsyncSession, email: str, code: str, secret: str) -> None:
    row = (await db.execute(_ATTEMPT, {"email": email})).first()
    if row is None or not row.live or row.attempts > MAX_ATTEMPTS:
        await db.execute(delete(EmailCode).where(EmailCode.email == email))
        await db.commit()
        raise ApiError(400, "code_expired")
    if hmac.compare_digest(bytes(row.code_hash), code_hash(code, secret)):
        await db.execute(delete(EmailCode).where(EmailCode.email == email))
        return
    await db.commit()
    left = MAX_ATTEMPTS - row.attempts
    if left == 0:
        raise ApiError(
            400,
            "code_invalid",
            "That code isn't right, and it has no tries left. Ask for a new one.",
        )
    tries = "1 try" if left == 1 else f"{left} tries"
    raise ApiError(400, "code_invalid", f"That code isn't right. {tries} left.")
