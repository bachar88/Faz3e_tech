"""Persistent community offers, reservations, chat and ratings."""

from collections.abc import Sequence

from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    statements = """
    CREATE TABLE offers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid NOT NULL REFERENCES users(id),
      kind text NOT NULL CHECK (kind IN ('give', 'time')),
      category text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      area_label text NOT NULL,
      lat real NOT NULL CHECK (lat BETWEEN 30 AND 38),
      lon real NOT NULL CHECK (lon BETWEEN 7 AND 12),
      meeting text NOT NULL,
      condition text NOT NULL DEFAULT 'good',
      availability text NOT NULL DEFAULT '',
      photo text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'available'
        CHECK (status IN ('available','reserved','completed','cancelled')),
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX offers_visible ON offers (expires_at, created_at DESC) WHERE status = 'available';
    CREATE TABLE offer_exchanges (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      offer_id uuid NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
      recipient_id uuid NOT NULL REFERENCES users(id),
      note text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','reserved','completed','declined','withdrawn','cancelled')),
      completion_requested boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX offer_one_active_exchange ON offer_exchanges (offer_id)
      WHERE status IN ('pending','reserved');
    CREATE INDEX offer_exchanges_recipient ON offer_exchanges (recipient_id, updated_at DESC);
    CREATE TABLE offer_messages (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      exchange_id uuid NOT NULL REFERENCES offer_exchanges(id) ON DELETE CASCADE,
      sender_id uuid NOT NULL REFERENCES users(id),
      body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 600),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX offer_messages_exchange ON offer_messages (exchange_id, id);
    CREATE TABLE offer_ratings (
      exchange_id uuid NOT NULL REFERENCES offer_exchanges(id) ON DELETE CASCADE,
      rater_id uuid NOT NULL REFERENCES users(id),
      subject_id uuid NOT NULL REFERENCES users(id),
      stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
      comment text,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (exchange_id, rater_id),
      CHECK (rater_id <> subject_id)
    );
    CREATE INDEX offer_ratings_subject ON offer_ratings (subject_id);
    ALTER TABLE offers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE offer_exchanges ENABLE ROW LEVEL SECURITY;
    ALTER TABLE offer_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE offer_ratings ENABLE ROW LEVEL SECURITY;
    """
    for statement in statements.split(";"):
        if statement.strip():
            op.execute(statement)


def downgrade() -> None:
    for table in ("offer_ratings", "offer_messages", "offer_exchanges", "offers"):
        op.execute(f"DROP TABLE {table}")
