"""Password sign-in: a scrypt hash per account, empty for code or Google accounts."""

from collections.abc import Sequence

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE users ADD COLUMN password_hash text")


def downgrade() -> None:
    op.execute("ALTER TABLE users DROP COLUMN password_hash")
