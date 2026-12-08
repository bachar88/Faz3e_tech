from collections.abc import Sequence

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UPGRADE: tuple[str, ...] = (
    "ALTER TABLE reports ADD COLUMN subject_id uuid REFERENCES users(id)",
    """
    UPDATE reports SET subject_id = CAST(target_id AS uuid)
    WHERE target_type = 'user' AND target_id ~ '^[0-9a-f-]{36}$'
    """,
    """
    UPDATE reports p SET subject_id = r.author_id
    FROM requests r WHERE p.target_type = 'request' AND r.id::text = p.target_id
    """,
    """
    UPDATE reports p SET subject_id = m.sender_id
    FROM messages m WHERE p.target_type = 'message' AND m.id::text = p.target_id
    """,
    "CREATE INDEX reports_subject ON reports (subject_id, resolved_at) WHERE status = 'upheld'",
    "CREATE INDEX reports_open ON reports (created_at) WHERE status = 'open'",
    """
    CREATE UNIQUE INDEX reports_one_open ON reports (reporter_id, target_type, target_id)
    WHERE status = 'open'
    """,
)

DOWNGRADE: tuple[str, ...] = (
    "DROP INDEX IF EXISTS reports_one_open",
    "DROP INDEX IF EXISTS reports_open",
    "DROP INDEX IF EXISTS reports_subject",
    "ALTER TABLE reports DROP COLUMN IF EXISTS subject_id",
)


def upgrade() -> None:
    for statement in UPGRADE:
        op.execute(statement)


def downgrade() -> None:
    for statement in DOWNGRADE:
        op.execute(statement)
