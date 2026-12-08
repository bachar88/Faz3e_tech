"""A table for the VAPID key pair, for hosts that can't set it in the environment."""

from collections.abc import Sequence

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE vapid_keys (
          id           smallint PRIMARY KEY CHECK (id = 1),
          public_key   text NOT NULL,
          private_key  text NOT NULL,
          created_at   timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("ALTER TABLE vapid_keys ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("DROP TABLE vapid_keys")
