"""Turn on row level security for every table the API owns.

The API connects as the table owner, which bypasses RLS, so nothing changes for it.
On hosts that publish the public schema over HTTP (Supabase's Data API), RLS with
no policies keeps users, sessions and exact locations out of reach of the anon key.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_EACH_OWNED_TABLE = """
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND pg_get_userbyid(c.relowner) = current_user
  LOOP
    EXECUTE format('ALTER TABLE public.%I {action} ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$
"""


def upgrade() -> None:
    op.execute(_EACH_OWNED_TABLE.format(action="ENABLE"))


def downgrade() -> None:
    op.execute(_EACH_OWNED_TABLE.format(action="DISABLE"))
