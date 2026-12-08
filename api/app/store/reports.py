from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.orgs import ReportAdmin, ReportCreate, ReportStatus, ReportTarget


@dataclass(frozen=True, slots=True)
class Target:
    type: ReportTarget
    id: str
    subject_id: UUID


_REQUEST = text("SELECT author_id FROM requests WHERE id = CAST(:id AS uuid)")
_USER = text("SELECT id FROM users WHERE nickname = :nickname")
_MESSAGE = text("""
SELECT m.sender_id FROM messages m JOIN requests r ON r.id = m.request_id
WHERE m.id = :id
  AND (r.author_id = :reporter
       OR EXISTS (SELECT 1 FROM assignments x WHERE x.request_id = r.id
                  AND x.helper_id = :reporter AND x.withdrawn_at IS NULL))
""")


def _uuid(value: str) -> UUID | None:
    try:
        return UUID(value)
    except ValueError:
        return None


async def find_target(db: AsyncSession, body: ReportCreate, reporter_id: UUID) -> Target | None:
    if body.target_type == "request":
        request_id = _uuid(body.target_id)
        if request_id is None:
            return None
        author: UUID | None = await db.scalar(_REQUEST, {"id": str(request_id)})
        return None if author is None else Target("request", str(request_id), author)
    if body.target_type == "user":
        user: UUID | None = await db.scalar(_USER, {"nickname": body.target_id})
        return None if user is None else Target("user", str(user), user)
    if not body.target_id.isdecimal() or len(body.target_id) > 18:
        return None
    message_id = int(body.target_id)
    sender: UUID | None = await db.scalar(_MESSAGE, {"id": message_id, "reporter": reporter_id})
    return None if sender is None else Target("message", str(message_id), sender)


_INSERT = text("""
INSERT INTO reports (reporter_id, subject_id, target_type, target_id, reason, details)
VALUES (:reporter, :subject, :type, :target, :reason, :details)
ON CONFLICT (reporter_id, target_type, target_id) WHERE status = 'open' DO NOTHING
""")


async def add(db: AsyncSession, reporter_id: UUID, target: Target, body: ReportCreate) -> None:
    await db.execute(
        _INSERT,
        {
            "reporter": reporter_id,
            "subject": target.subject_id,
            "type": target.type,
            "target": target.id,
            "reason": body.reason,
            "details": body.details,
        },
    )


_ADMIN_VIEW = text("""
SELECT p.id, rep.nickname AS reporter, p.target_type,
       CASE WHEN p.target_type = 'user' THEN COALESCE(subj.nickname, '(deleted)')
            ELSE p.target_id END AS target_id,
       subj.nickname AS subject,
       m.body AS message,
       p.reason, p.details, p.status, p.created_at, p.resolved_at
FROM reports p
JOIN users rep ON rep.id = p.reporter_id
LEFT JOIN users subj ON subj.id = p.subject_id
LEFT JOIN messages m ON p.target_type = 'message' AND m.id::text = p.target_id
WHERE CAST(:status AS text) IS NULL OR p.status = :status
ORDER BY p.status <> 'open', CASE WHEN p.status = 'open' THEN p.created_at END,
         p.created_at DESC
LIMIT :limit
""")


async def for_admin(
    db: AsyncSession, status: ReportStatus | None, limit: int = 200
) -> list[ReportAdmin]:
    rows = await db.execute(_ADMIN_VIEW, {"status": status, "limit": limit})
    return [ReportAdmin.model_validate(dict(row)) for row in rows.mappings()]


@dataclass(frozen=True, slots=True)
class Resolved:
    subject_id: UUID | None


_RESOLVE = text("""
UPDATE reports SET status = :status, resolved_at = now(), resolved_by = :admin
WHERE id = :id AND status = 'open'
RETURNING subject_id
""")
_EXISTS = text("SELECT status FROM reports WHERE id = :id")


async def resolve(
    db: AsyncSession, report_id: int, status: ReportStatus, admin_id: UUID
) -> Resolved | ReportStatus | None:
    row = (
        await db.execute(_RESOLVE, {"id": report_id, "status": status, "admin": admin_id})
    ).first()
    if row is not None:
        return Resolved(row.subject_id)
    current: ReportStatus | None = await db.scalar(_EXISTS, {"id": report_id})
    return current
