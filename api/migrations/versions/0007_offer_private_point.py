"""Keep the precise offer meeting point separate from its public area."""

from collections.abc import Sequence

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE offers ADD COLUMN private_lat real")
    op.execute("ALTER TABLE offers ADD COLUMN private_lon real")
    op.execute("UPDATE offers SET private_lat = lat, private_lon = lon")
    op.execute("ALTER TABLE offers ALTER COLUMN private_lat SET NOT NULL")
    op.execute("ALTER TABLE offers ALTER COLUMN private_lon SET NOT NULL")


def downgrade() -> None:
    op.execute("ALTER TABLE offers DROP COLUMN private_lat")
    op.execute("ALTER TABLE offers DROP COLUMN private_lon")
