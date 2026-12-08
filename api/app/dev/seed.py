import math
import random
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.domain.catalog import NEEDS, SKILLS, TUNISIA_BBOX, Need, Skill
from app.domain.nicknames import ADJECTIVES, ANIMALS
from app.queries import FUZZ_SQL

CITIES: Final = (
    ("Grand Tunis", 10.1815, 36.8065, 0.6),
    ("Sfax", 10.7603, 34.7406, 0.2),
    ("Sousse", 10.6084, 35.8256, 0.2),
)
SPREAD_M: Final = 4000.0
METRES_PER_DEGREE: Final = 111_320.0

SKILL_ODDS: Final[dict[Skill, float]] = {
    "has_car": 0.55,
    "mechanic": 0.08,
    "first_aid": 0.2,
    "health_worker": 0.07,
    "blood_donor": 0.3,
    "has_generator": 0.08,
    "electrician": 0.06,
    "can_deliver": 0.35,
}
TRUST_WEIGHTS: Final = (0.5, 0.25, 0.15, 0.07, 0.03)
RADII_M: Final = (2000, 3000, 5000, 5000, 8000, 10000)
NEED_WEIGHTS: Final[dict[Need, float]] = {
    "flat_tire": 0.12,
    "breakdown": 0.1,
    "blood": 0.04,
    "wheelchair": 0.05,
    "medicine": 0.14,
    "oxygen": 0.04,
    "water": 0.14,
    "food": 0.13,
    "other_essential": 0.06,
    "power_outage": 0.12,
    "generator": 0.06,
}
TITLES: Final[dict[Need, tuple[str, ...]]] = {
    "flat_tire": ("Pneu crevé, pas de cric", "عجلة مثقوبة قرب المحطة", "Flat tire, ring road"),
    "breakdown": ("Panne de batterie", "karhba wa9fet, n7eb cable", "Car won't start"),
    "blood": ("Don de sang pour un proche", "نحتاج متبرع بالدم", "Blood donor needed"),
    "wheelchair": ("Fauteuil roulant pour demain", "كرسي متحرك للوالد", "Wheelchair for a visit"),
    "medicine": ("Médicament à récupérer", "دواء من صيدلية الليل", "Insulin pickup tonight"),
    "oxygen": ("Bouteille d'oxygène presque vide", "أكسجين للجدة", "Oxygen refill needed"),
    "water": ("Eau potable coupée", "ماء الشرب مقطوع", "Drinking water for the family"),
    "food": ("Panier de courses", "ماكلة لعائلة", "Food for an elderly neighbour"),
    "other_essential": ("Couches pour bébé", "حاجيات أساسية", "Basic supplies"),
    "power_outage": ("Coupure de courant", "الضو مقطوع", "Power cut since noon"),
    "generator": ("Groupe électrogène pour ce soir", "مولد كهربائي", "Generator for a fridge"),
}


@dataclass
class _Rows:
    columns: dict[str, list[Any]] = field(default_factory=dict)

    def add(self, **values: Any) -> None:
        for name, value in values.items():
            self.columns.setdefault(name, []).append(value)

    def __len__(self) -> int:
        return len(next(iter(self.columns.values()), []))


def point_near(rng: random.Random, lon: float, lat: float, sigma_m: float) -> tuple[float, float]:
    west, south, east, north = TUNISIA_BBOX
    dlat = rng.gauss(0, sigma_m) / METRES_PER_DEGREE
    dlon = rng.gauss(0, sigma_m) / (METRES_PER_DEGREE * math.cos(math.radians(lat)))
    return min(max(lon + dlon, west), east), min(max(lat + dlat, south), north)


def pick_city(rng: random.Random) -> tuple[str, float, float]:
    name, lon, lat, _ = rng.choices(CITIES, weights=[c[3] for c in CITIES])[0]
    return name, lon, lat


def nearest_city(lon: float, lat: float) -> str:
    return min(CITIES, key=lambda c: (c[1] - lon) ** 2 + (c[2] - lat) ** 2)[0]


async def remove_simulated(conn: AsyncConnection) -> None:
    for statement in (
        "DELETE FROM requests WHERE author_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM assignments WHERE helper_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM alerts WHERE helper_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM ratings WHERE helper_id IN (SELECT id FROM users WHERE is_simulated)"
        " OR rater_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM messages WHERE sender_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM reports WHERE reporter_id IN (SELECT id FROM users WHERE is_simulated)",
        "DELETE FROM users WHERE is_simulated",
    ):
        await conn.execute(text(statement))


@dataclass(frozen=True)
class SeedCounts:
    helpers: int
    requests: int
    took_ms: float


async def seed(
    conn: AsyncConnection, *, helpers: int, requests: int, seed: int | None = None
) -> SeedCounts:
    started = time.perf_counter()
    rng = random.Random(seed)  # noqa: S311
    now = datetime.now(UTC)
    offset = await conn.scalar(text("SELECT count(*) FROM users WHERE is_simulated")) or 0

    users, settings, points = _Rows(), _Rows(), _Rows()
    helper_ids: list[UUID] = []
    for index in range(helpers):
        user_id = uuid4()
        helper_ids.append(user_id)
        nickname = f"{rng.choice(ADJECTIVES)}{rng.choice(ANIMALS)}{offset + index:05d}"
        trust = rng.choices(range(1, 6), weights=TRUST_WEIGHTS)[0]
        received = rng.randint(0, 40)
        users.add(
            id=user_id,
            nickname=nickname,
            trust_level=trust,
            confirmed_helps=rng.randint(0, 3) if trust == 1 else rng.randint(trust * 3, trust * 10),
            rating=round(rng.uniform(3.6, 5.0), 2),
            alerts_received=received,
            alerts_accepted=rng.randint(0, received // 2),
        )
        skills = [skill for skill in SKILLS if rng.random() < SKILL_ODDS[skill]]
        radius = rng.choice(RADII_M)
        settings.add(
            user_id=user_id,
            available=rng.random() < 0.7,
            skills=",".join(skills),
            default_radius_m=radius,
        )
        _, city_lon, city_lat = pick_city(rng)
        home = point_near(rng, city_lon, city_lat, SPREAD_M)
        points.add(
            user_id=user_id, kind="zone", label="Home", lon=home[0], lat=home[1],
            radius_m=radius, expires_at=None,
        )  # fmt: skip
        if rng.random() < 0.3:
            work = point_near(rng, *home, 3000)
            points.add(
                user_id=user_id, kind="zone", label="Work", lon=work[0], lat=work[1],
                radius_m=rng.choice(RADII_M), expires_at=None,
            )  # fmt: skip
        if rng.random() < 0.5:
            seen = point_near(rng, *home, 1500)
            points.add(
                user_id=user_id, kind="last_seen", label=None, lon=seen[0], lat=seen[1],
                radius_m=radius, expires_at=now + timedelta(minutes=rng.uniform(5, 120)),
            )  # fmt: skip

    if users:
        await conn.execute(
            text("""
            INSERT INTO users (id, nickname, is_simulated, trust_level, confirmed_helps, rating,
                               alerts_received, alerts_accepted)
            SELECT id, nickname, true, trust_level, confirmed_helps, rating,
                   alerts_received, alerts_accepted
            FROM unnest(CAST(:id AS uuid[]), CAST(:nickname AS text[]),
                        CAST(:trust_level AS int2[]), CAST(:confirmed_helps AS int4[]),
                        CAST(:rating AS float4[]), CAST(:alerts_received AS int4[]),
                        CAST(:alerts_accepted AS int4[]))
              AS t(id, nickname, trust_level, confirmed_helps, rating, alerts_received,
                   alerts_accepted)
            """),
            users.columns,
        )
        await conn.execute(
            text("""
            INSERT INTO helper_settings (user_id, available, skills, default_radius_m)
            SELECT user_id, available, string_to_array(skills, ','), default_radius_m
            FROM unnest(CAST(:user_id AS uuid[]), CAST(:available AS bool[]),
                        CAST(:skills AS text[]), CAST(:default_radius_m AS int4[]))
              AS t(user_id, available, skills, default_radius_m)
            """),
            settings.columns,
        )
        await conn.execute(
            text("""
            INSERT INTO helper_points (user_id, kind, label, geog, radius_m, expires_at)
            SELECT user_id, kind, label,
                   ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography, radius_m, expires_at
            FROM unnest(CAST(:user_id AS uuid[]), CAST(:kind AS text[]), CAST(:label AS text[]),
                        CAST(:lon AS float8[]), CAST(:lat AS float8[]),
                        CAST(:radius_m AS int4[]), CAST(:expires_at AS timestamptz[]))
              AS t(user_id, kind, label, lon, lat, radius_m, expires_at)
            """),
            points.columns,
        )

    if requests and not helper_ids:
        raise ValueError("seed helpers too: simulated requests need simulated authors")
    rows, assignments = _Rows(), _Rows()
    needs = list(NEED_WEIGHTS)
    authors = helper_ids
    for _ in range(requests):
        need = rng.choices(needs, weights=list(NEED_WEIGHTS.values()))[0]
        spec = NEEDS[need]
        city_name, city_lon, city_lat = pick_city(rng)
        lon, lat = point_near(rng, city_lon, city_lat, SPREAD_M)
        created = now - spec.ttl * rng.uniform(0, 0.7)
        author = rng.choice(authors)
        helper = rng.choice(authors)
        accepted = helper != author and rng.random() < 0.1
        request_id = uuid4()
        rows.add(
            id=request_id,
            author_id=author,
            category=spec.category,
            need=need,
            urgency=rng.choices((1, 2, 3), weights=(0.3, 0.45, 0.25))[0],
            title=rng.choice(TITLES[need]),
            lon=lon,
            lat=lat,
            area_label=city_name,
            status="accepted" if accepted else "open",
            accepted_count=1 if accepted else 0,
            created_at=created,
            accepted_at=created + timedelta(minutes=rng.uniform(1, 10)) if accepted else None,
            expires_at=created + spec.ttl,
        )
        if accepted:
            assignments.add(request_id=request_id, helper_id=helper)

    if rows:
        await conn.execute(
            text(f"""
            INSERT INTO requests (id, author_id, category, need, urgency, title, exact_geog,
                                  public_geog, public_radius_m, area_label, status, accepted_count,
                                  created_at, accepted_at, expires_at)
            SELECT id, author_id, category, need, urgency, title, p,
                   {FUZZ_SQL.format(point="p")}, 300, area_label, status, accepted_count,
                   created_at, accepted_at, expires_at
            FROM (
              SELECT t.*, ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography AS p
              FROM unnest(CAST(:id AS uuid[]), CAST(:author_id AS uuid[]),
                          CAST(:category AS text[]), CAST(:need AS text[]),
                          CAST(:urgency AS int2[]), CAST(:title AS text[]),
                          CAST(:lon AS float8[]), CAST(:lat AS float8[]),
                          CAST(:area_label AS text[]), CAST(:status AS text[]),
                          CAST(:accepted_count AS int2[]), CAST(:created_at AS timestamptz[]),
                          CAST(:accepted_at AS timestamptz[]), CAST(:expires_at AS timestamptz[]))
                AS t(id, author_id, category, need, urgency, title, lon, lat, area_label, status,
                     accepted_count, created_at, accepted_at, expires_at)
            ) s
            """),  # noqa: S608
            rows.columns,
        )
    if assignments:
        await conn.execute(
            text("""
            INSERT INTO assignments (request_id, helper_id)
            SELECT * FROM unnest(CAST(:request_id AS uuid[]), CAST(:helper_id AS uuid[]))
            """),
            assignments.columns,
        )

    for table in ("users", "helper_settings", "helper_points", "requests", "assignments"):
        await conn.execute(text(f"ANALYZE {table}"))
    return SeedCounts(
        helpers=len(users),
        requests=len(rows),
        took_ms=round((time.perf_counter() - started) * 1000, 1),
    )
