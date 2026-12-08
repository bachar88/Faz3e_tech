"""VAPID keys kept in the database when the environment doesn't provide them.

Hosts where nobody can run `make vapid` (Render's free plan has no shell) still get
Web Push: the first start makes a key pair and every later start reuses it, so
phones that subscribed keep working.
"""

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.cli import vapid_keys
from app.config import Settings

log = structlog.get_logger()

_SELECT = text("SELECT public_key, private_key FROM vapid_keys WHERE id = 1")
_INSERT = text(
    "INSERT INTO vapid_keys (id, public_key, private_key) VALUES (1, :public, :private) "
    "ON CONFLICT (id) DO NOTHING"
)


async def ensure_vapid_keys(
    sessionmaker: async_sessionmaker[AsyncSession], settings: Settings
) -> None:
    if settings.vapid_private_key or settings.is_dev:
        return
    async with sessionmaker() as db:
        row = (await db.execute(_SELECT)).first()
        if row is None:
            public, private = vapid_keys()
            await db.execute(_INSERT, {"public": public, "private": private})
            await db.commit()
            row = (await db.execute(_SELECT)).first()
            log.info("push.vapid_generated")
    if row is not None:
        settings.vapid_public_key, settings.vapid_private_key = row[0], row[1]
