from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import trust

_STANDING = text("""
WITH each_help AS (
  SELECT r.author_id AS person_id
  FROM assignments x JOIN requests r ON r.id = x.request_id
  WHERE x.helper_id = :id AND x.confirmed_at IS NOT NULL
  UNION ALL SELECT x.recipient_id AS person_id
  FROM offer_exchanges x JOIN offers o ON o.id = x.offer_id
  WHERE o.owner_id = :id AND x.status = 'completed'
), helps AS (
  SELECT person_id, count(*) AS n FROM each_help GROUP BY person_id
)
SELECT COALESCE((SELECT array_agg(n) FROM helps), '{}') AS per_person,
       (SELECT COALESCE(sum(stars), 0) FROM ratings WHERE helper_id = :id)
       + (SELECT COALESCE(sum(stars), 0) FROM offer_ratings WHERE subject_id = :id) AS star_sum,
       (SELECT count(*) FROM ratings WHERE helper_id = :id)
       + (SELECT count(*) FROM offer_ratings WHERE subject_id = :id) AS ratings,
       EXISTS (SELECT 1 FROM reports
               WHERE subject_id = :id
                 AND status = 'upheld' AND resolved_at > now() - interval '6 months') AS upheld
""")
_SAVE = text("""
UPDATE users SET confirmed_helps = :helps, rating = :rating, trust_level = :level WHERE id = :id
""")


async def recompute(db: AsyncSession, user_id: UUID) -> tuple[trust.Standing, int]:
    row = (await db.execute(_STANDING, {"id": user_id})).one()
    standing = trust.standing(row.per_person, row.star_sum, row.ratings, row.upheld)
    level = trust.level(standing)
    await db.execute(
        _SAVE,
        {
            "id": user_id,
            "helps": standing.confirmed_helps,
            "rating": standing.rating,
            "level": level,
        },
    )
    return standing, level
