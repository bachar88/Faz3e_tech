from collections.abc import Sequence

from alembic import op

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UPGRADE: tuple[str, ...] = (
    "CREATE EXTENSION IF NOT EXISTS postgis",
    "CREATE EXTENSION IF NOT EXISTS citext",
    "CREATE EXTENSION IF NOT EXISTS pg_stat_statements",
    """
    CREATE TABLE users (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      nickname         citext NOT NULL UNIQUE CHECK (nickname ~ '^[A-Za-z0-9_]{3,24}$'),
      email            citext UNIQUE,
      google_sub       text UNIQUE,
      is_admin         boolean NOT NULL DEFAULT false,
      is_simulated     boolean NOT NULL DEFAULT false,
      trust_level      smallint NOT NULL DEFAULT 1 CHECK (trust_level BETWEEN 1 AND 5),
      confirmed_helps  integer NOT NULL DEFAULT 0,
      rating           real NOT NULL DEFAULT 4.0,
      alerts_received  integer NOT NULL DEFAULT 0,
      alerts_accepted  integer NOT NULL DEFAULT 0,
      banned_at        timestamptz,
      created_at       timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE sessions (
      token_hash  bytea PRIMARY KEY,
      user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  timestamptz NOT NULL DEFAULT now(),
      expires_at  timestamptz NOT NULL
    )
    """,
    "CREATE INDEX sessions_user ON sessions (user_id)",
    """
    CREATE TABLE email_codes (
      email       citext PRIMARY KEY,
      code_hash   bytea NOT NULL,
      attempts    smallint NOT NULL DEFAULT 0,
      expires_at  timestamptz NOT NULL
    )
    """,
    """
    CREATE TABLE helper_settings (
      user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      available         boolean NOT NULL DEFAULT false,
      skills            text[] NOT NULL DEFAULT '{}',
      default_radius_m  integer NOT NULL DEFAULT 5000
                        CHECK (default_radius_m BETWEEN 500 AND 20000),
      updated_at        timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE helper_points (
      id          bigserial PRIMARY KEY,
      user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind        text NOT NULL CHECK (kind IN ('zone', 'last_seen')),
      label       text,
      geog        geography(Point, 4326) NOT NULL,
      radius_m    integer NOT NULL CHECK (radius_m BETWEEN 500 AND 20000),
      expires_at  timestamptz
    )
    """,
    "CREATE INDEX helper_points_geog ON helper_points USING gist (geog)",
    """
    CREATE UNIQUE INDEX helper_points_one_last_seen ON helper_points (user_id)
      WHERE kind = 'last_seen'
    """,
    """
    CREATE TABLE push_subscriptions (
      id          bigserial PRIMARY KEY,
      user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint    text NOT NULL UNIQUE,
      p256dh      text NOT NULL,
      auth        text NOT NULL,
      user_agent  text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      last_ok_at  timestamptz
    )
    """,
    "CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id)",
    """
    CREATE TABLE organizations (
      id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name           text NOT NULL,
      kind           text NOT NULL CHECK (kind IN ('hospital', 'blood_center', 'association',
                                                   'civil_protection', 'other')),
      city           text NOT NULL,
      contact_email  citext NOT NULL,
      website        text,
      status         text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'verified', 'rejected')),
      owner_id       uuid NOT NULL REFERENCES users(id),
      verified_at    timestamptz,
      verified_by    uuid REFERENCES users(id),
      created_at     timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE requests (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      author_id        uuid NOT NULL REFERENCES users(id),
      org_id           uuid REFERENCES organizations(id),
      is_official      boolean NOT NULL DEFAULT false,
      category         text NOT NULL
                       CHECK (category IN ('transport', 'medical', 'essentials', 'energy')),
      need             text NOT NULL,
      urgency          smallint NOT NULL CHECK (urgency BETWEEN 1 AND 3),
      title            text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
      description      text CHECK (char_length(description) <= 500),
      blood_groups     text[]
                       CHECK (blood_groups <@ ARRAY['O-','O+','A-','A+','B-','B+','AB-','AB+']),
      exact_geog       geography(Point, 4326),
      public_geog      geography(Point, 4326) NOT NULL,
      public_radius_m  integer NOT NULL,
      area_label       text,
      status           text NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open', 'accepted', 'confirmed', 'cancelled', 'expired')),
      capacity         smallint NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 50),
      accepted_count   smallint NOT NULL DEFAULT 0,
      wave             smallint NOT NULL DEFAULT 0,
      next_wave_at     timestamptz,
      renewals         smallint NOT NULL DEFAULT 0,
      expires_at       timestamptz NOT NULL,
      created_at       timestamptz NOT NULL DEFAULT now(),
      accepted_at      timestamptz,
      closed_at        timestamptz,
      CHECK (accepted_count BETWEEN 0 AND capacity),
      CHECK (is_official = (org_id IS NOT NULL))
    )
    """,
    """
    CREATE INDEX requests_live_public ON requests USING gist (public_geog)
      WHERE status IN ('open', 'accepted')
    """,
    """
    CREATE INDEX requests_due ON requests (next_wave_at)
      WHERE status = 'open' AND next_wave_at IS NOT NULL
    """,
    "CREATE INDEX requests_expiry ON requests (expires_at) WHERE status IN ('open', 'accepted')",
    "CREATE INDEX requests_closed ON requests (closed_at) WHERE closed_at IS NOT NULL",
    "CREATE INDEX requests_author ON requests (author_id, created_at DESC)",
    """
    CREATE TABLE assignments (
      request_id    uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      helper_id     uuid NOT NULL REFERENCES users(id),
      accepted_at   timestamptz NOT NULL DEFAULT now(),
      withdrawn_at  timestamptz,
      confirmed_at  timestamptz,
      PRIMARY KEY (request_id, helper_id)
    )
    """,
    """
    CREATE INDEX assignments_active ON assignments (helper_id)
      WHERE withdrawn_at IS NULL AND confirmed_at IS NULL
    """,
    """
    CREATE TABLE alerts (
      id            bigserial PRIMARY KEY,
      request_id    uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      helper_id     uuid NOT NULL REFERENCES users(id),
      wave          smallint NOT NULL,
      distance_m    integer NOT NULL,
      score         real NOT NULL,
      score_parts   jsonb NOT NULL,
      sent_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
      push_status   text CHECK (push_status IN ('sent', 'simulated', 'no_subscription', 'failed',
                                                'gone')),
      push_send_ms  integer,
      delivered_at  timestamptz,
      opened_at     timestamptz,
      response      text CHECK (response IN ('accepted', 'declined')),
      responded_at  timestamptz,
      UNIQUE (request_id, helper_id)
    )
    """,
    "CREATE INDEX alerts_helper_recent ON alerts (helper_id, sent_at DESC)",
    """
    CREATE TABLE request_events (
      id          bigserial PRIMARY KEY,
      request_id  uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      kind        text NOT NULL,
      at          timestamptz NOT NULL DEFAULT clock_timestamp(),
      data        jsonb NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX request_events_request ON request_events (request_id, at)",
    """
    CREATE TABLE messages (
      id          bigserial PRIMARY KEY,
      request_id  uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      sender_id   uuid NOT NULL REFERENCES users(id),
      body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
      created_at  timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX messages_request ON messages (request_id, id)",
    """
    CREATE TABLE ratings (
      request_id  uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      rater_id    uuid NOT NULL REFERENCES users(id),
      helper_id   uuid NOT NULL REFERENCES users(id),
      stars       smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
      comment     text CHECK (char_length(comment) <= 280),
      created_at  timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (request_id, helper_id)
    )
    """,
    """
    CREATE TABLE reports (
      id           bigserial PRIMARY KEY,
      reporter_id  uuid NOT NULL REFERENCES users(id),
      target_type  text NOT NULL CHECK (target_type IN ('request', 'user', 'message')),
      target_id    text NOT NULL,
      reason       text NOT NULL CHECK (reason IN ('scam', 'abuse', 'fake', 'dangerous', 'other')),
      details      text CHECK (char_length(details) <= 500),
      status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed')),
      created_at   timestamptz NOT NULL DEFAULT now(),
      resolved_at  timestamptz,
      resolved_by  uuid REFERENCES users(id)
    )
    """,
)

TABLES: tuple[str, ...] = (
    "reports",
    "ratings",
    "messages",
    "request_events",
    "alerts",
    "assignments",
    "requests",
    "organizations",
    "push_subscriptions",
    "helper_points",
    "helper_settings",
    "email_codes",
    "sessions",
    "users",
)


def upgrade() -> None:
    for statement in UPGRADE:
        op.execute(statement)


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"DROP TABLE IF EXISTS {table}")
