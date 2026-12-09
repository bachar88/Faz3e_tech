from typing import Final

from sqlalchemy import TextClause, text

FUZZ_SQL: Final = "ST_Project({point}, 180 * sqrt(1 - random()), 2 * pi() * random())"

PUBLIC_COLUMNS: Final = """
r.id, r.category, r.need, r.urgency, r.title, r.is_official, r.status,
ST_X(r.public_geog::geometry) AS lon, ST_Y(r.public_geog::geometry) AS lat,
r.public_radius_m AS radius_m, r.area_label, r.capacity, r.accepted_count,
r.created_at, r.expires_at, o.name AS org_name
"""

CANDIDATES: Final[TextClause] = text("""
WITH q AS (
  SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS p
),
pts AS MATERIALIZED (
  SELECT DISTINCT ON (hp.user_id) hp.user_id, ST_Distance(hp.geog, q.p) AS d
  FROM helper_points hp, q
  WHERE ST_DWithin(hp.geog, q.p, :wave_radius_m)
    AND (hp.expires_at IS NULL OR hp.expires_at > now())
    AND ST_Distance(hp.geog, q.p) <= hp.radius_m
  ORDER BY hp.user_id, ST_Distance(hp.geog, q.p)
)
SELECT h.id, pts.d, h.trust_level, h.alerts_received, h.alerts_accepted, h.is_simulated, h.skills
FROM pts
CROSS JOIN LATERAL (
  SELECT u.id, u.trust_level, u.alerts_received, u.alerts_accepted, u.is_simulated, hs.skills
  FROM users u
  JOIN helper_settings hs ON hs.user_id = u.id
  WHERE u.id = pts.user_id
    AND hs.available
    AND u.id <> :author_id
    AND u.banned_at IS NULL
    AND (CAST(:required_skill AS text) IS NULL OR CAST(:required_skill AS text) = ANY (hs.skills))
    AND (u.is_simulated OR EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id))
    AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.request_id = :request_id AND a.helper_id = u.id)
    AND (SELECT count(*) FROM alerts a2
         WHERE a2.helper_id = u.id AND a2.sent_at > now() - interval '1 hour') < 3
    AND NOT EXISTS (SELECT 1 FROM assignments x JOIN requests r2 ON r2.id = x.request_id
                    WHERE x.helper_id = u.id AND x.withdrawn_at IS NULL AND x.confirmed_at IS NULL
                      AND r2.status = 'accepted')
  LIMIT 1
) h
ORDER BY pts.d
LIMIT 300
""")

PINS_IN_BBOX: Final[TextClause] = text(f"""
SELECT {PUBLIC_COLUMNS}
FROM requests r
LEFT JOIN organizations o ON o.id = r.org_id
WHERE r.status IN ('open', 'accepted')
  AND r.public_geog && ST_MakeEnvelope(:west, :south, :east, :north, 4326)::geography
ORDER BY r.urgency DESC, r.created_at DESC
LIMIT :limit
""")  # noqa: S608

ACCEPT: Final[TextClause] = text("""
UPDATE requests
SET accepted_count = accepted_count + 1,
    status       = CASE WHEN accepted_count + 1 >= capacity THEN 'accepted' ELSE status END,
    accepted_at  = CASE WHEN accepted_count + 1 >= capacity THEN now() ELSE accepted_at END,
    next_wave_at = CASE WHEN accepted_count + 1 >= capacity THEN NULL ELSE next_wave_at END
WHERE id = :id AND status = 'open' AND accepted_count < capacity AND author_id <> :helper_id
RETURNING status
""")

INSERT_ASSIGNMENT: Final[TextClause] = text(
    "INSERT INTO assignments (request_id, helper_id) VALUES (:request_id, :helper_id)"
)

TABLES: Final = (
    "offer_ratings",
    "offer_messages",
    "offer_exchanges",
    "offers",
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

TRUNCATE_ALL: Final[TextClause] = text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE")
