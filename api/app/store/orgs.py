from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.orgs import OrgAdmin, OrgCreate, OrgMine, OrgPublic, OrgStatus

OFFICIAL_PER_DAY: Final = 20

_COLUMNS = "o.id, o.name, o.kind, o.city, o.status = 'verified' AS verified"


@dataclass(frozen=True, slots=True)
class Org:
    id: UUID
    owner_id: UUID
    status: OrgStatus
    name: str


async def create(db: AsyncSession, owner_id: UUID, body: OrgCreate) -> OrgPublic:
    row = (
        (
            await db.execute(
                text(f"""
            INSERT INTO organizations AS o (name, kind, city, contact_email, website, owner_id)
            VALUES (:name, :kind, :city, :email, :website, :owner)
            RETURNING {_COLUMNS}
            """),  # noqa: S608
                {
                    "name": body.name,
                    "kind": body.kind,
                    "city": body.city,
                    "email": body.contact_email,
                    "website": body.website,
                    "owner": owner_id,
                },
            )
        )
        .mappings()
        .one()
    )
    return OrgPublic.model_validate(dict(row))


async def public(db: AsyncSession, org_id: UUID) -> OrgPublic | None:
    row = (
        (
            await db.execute(
                text(f"SELECT {_COLUMNS} FROM organizations o WHERE o.id = :id"),  # noqa: S608
                {"id": org_id},
            )
        )
        .mappings()
        .first()
    )
    return None if row is None else OrgPublic.model_validate(dict(row))


async def lock(db: AsyncSession, org_id: UUID) -> Org | None:
    row = (
        await db.execute(
            text("SELECT id, owner_id, status, name FROM organizations WHERE id = :id FOR UPDATE"),
            {"id": org_id},
        )
    ).first()
    return None if row is None else Org(row.id, row.owner_id, row.status, row.name)


async def posted_today(db: AsyncSession, org_id: UUID) -> int:
    count: int = await db.scalar(
        text("""
        SELECT count(*) FROM requests
        WHERE org_id = :org AND created_at > now() - interval '1 day'
        """),
        {"org": org_id},
    )
    return count


async def owned_by(db: AsyncSession, owner_id: UUID) -> list[OrgMine]:
    rows = await db.execute(
        text(f"""
        SELECT {_COLUMNS}, o.status FROM organizations o
        WHERE o.owner_id = :owner ORDER BY o.created_at
        """),  # noqa: S608
        {"owner": owner_id},
    )
    return [OrgMine.model_validate(dict(row)) for row in rows.mappings()]


_ADMIN_VIEW = f"""
SELECT {_COLUMNS}, o.status, o.contact_email, o.website, u.nickname AS owner,
       o.created_at, o.verified_at
FROM organizations o JOIN users u ON u.id = o.owner_id
"""  # noqa: S608


async def for_admin(db: AsyncSession, status: OrgStatus | None, limit: int = 200) -> list[OrgAdmin]:
    rows = await db.execute(
        text(
            _ADMIN_VIEW
            + """WHERE CAST(:status AS text) IS NULL OR o.status = :status
            ORDER BY o.status <> 'pending',
                     CASE WHEN o.status = 'pending' THEN o.created_at END,
                     o.created_at DESC
            LIMIT :limit"""
        ),
        {"status": status, "limit": limit},
    )
    return [OrgAdmin.model_validate(dict(row)) for row in rows.mappings()]


async def review(
    db: AsyncSession, org_id: UUID, status: OrgStatus, admin_id: UUID
) -> OrgPublic | None:
    row = (
        (
            await db.execute(
                text(f"""
            UPDATE organizations AS o
            SET status = :status,
                verified_at = CASE WHEN :status = 'verified' THEN now() END,
                verified_by = :admin
            WHERE o.id = :id
            RETURNING {_COLUMNS}
            """),  # noqa: S608
                {"id": org_id, "status": status, "admin": admin_id},
            )
        )
        .mappings()
        .first()
    )
    return None if row is None else OrgPublic.model_validate(dict(row))
