from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import RowMapping, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.catalog import NEEDS, Category, Need, Urgency
from app.domain.lifecycle import EVENT_KINDS, EXACT_POINT_KEPT, MESSAGES_KEPT, Status
from app.domain.privacy import PUBLIC_RADIUS_M, navigation_links, round_distance_km
from app.queries import FUZZ_SQL, PUBLIC_COLUMNS
from app.schemas.common import Navigation, Point
from app.schemas.requests import (
    AssignedHelper,
    MyRole,
    PinPublic,
    RequestPrivate,
    RequestPublic,
)
from app.schemas.users import UserPublic

MAX_LIVE_PER_PERSON: Final = 2
MAX_POSTS_PER_DAY: Final = 5

_IS_ORG = (
    "EXISTS (SELECT 1 FROM organizations vo WHERE vo.owner_id = {user} AND vo.status = 'verified')"
)


async def record_event(
    db: AsyncSession, request_id: UUID, kind: str, data: Mapping[str, Any] | None = None
) -> None:
    if kind not in EVENT_KINDS:
        raise ValueError(f"unknown request event kind: {kind}")
    await db.execute(
        text(
            "INSERT INTO request_events (request_id, kind, data) "
            "VALUES (:id, :kind, CAST(:data AS jsonb))"
        ),
        {"id": request_id, "kind": kind, "data": _json(data or {})},
    )


def _json(data: Mapping[str, Any]) -> str:
    import orjson

    return orjson.dumps(data, default=str).decode()


@dataclass(frozen=True)
class AuthorStanding:
    live: int
    posted_today: int


async def lock_author(db: AsyncSession, author_id: UUID) -> AuthorStanding:
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(CAST(CAST(:id AS uuid) AS text), 0))"),
        {"id": author_id},
    )
    row = (
        await db.execute(
            text("""
            SELECT count(*) FILTER (WHERE status IN ('open', 'accepted')) AS live,
                   count(*) FILTER (WHERE created_at > now() - interval '1 day') AS posted_today
            FROM requests WHERE author_id = :id AND org_id IS NULL
            """),
            {"id": author_id},
        )
    ).one()
    return AuthorStanding(live=row.live, posted_today=row.posted_today)


@dataclass(frozen=True)
class NewRequest:
    author_id: UUID
    category: Category
    need: Need
    urgency: Urgency
    title: str
    description: str | None
    lon: float
    lat: float
    org_id: UUID | None = None
    capacity: int = 1
    blood_groups: Sequence[str] | None = None


_INSERT = text(f"""
INSERT INTO requests (author_id, category, need, urgency, title, description, exact_geog,
                      public_geog, public_radius_m, expires_at, next_wave_at)
SELECT :author_id, :category, :need, :urgency, :title, :description, p,
       {FUZZ_SQL.format(point="p")}, :radius, now() + CAST(:ttl AS interval), now()
FROM (SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS p) AS exact
RETURNING id
""")  # noqa: S608
_INSERT_OFFICIAL = text("""
INSERT INTO requests (author_id, org_id, is_official, category, need, urgency, title, description,
                      blood_groups, exact_geog, public_geog, public_radius_m, capacity,
                      expires_at, next_wave_at)
SELECT :author_id, :org_id, true, :category, :need, :urgency, :title, :description,
       CAST(:blood_groups AS text[]), p, p, 0, :capacity,
       now() + CAST(:ttl AS interval), now()
FROM (SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS p) AS exact
RETURNING id
""")


async def insert_request(db: AsyncSession, new: NewRequest) -> UUID:
    values: dict[str, Any] = {
        "author_id": new.author_id,
        "category": new.category,
        "need": new.need,
        "urgency": new.urgency,
        "title": new.title,
        "description": new.description,
        "ttl": NEEDS[new.need].ttl,
        "lon": new.lon,
        "lat": new.lat,
    }
    if new.org_id is None:
        statement, values["radius"] = _INSERT, PUBLIC_RADIUS_M
    else:
        statement = _INSERT_OFFICIAL
        values |= {
            "org_id": new.org_id,
            "capacity": new.capacity,
            "blood_groups": None if new.blood_groups is None else list(new.blood_groups),
        }
    request_id: UUID = (await db.execute(statement, values)).scalar_one()
    data = {} if new.org_id is None else {"official": True, "capacity": new.capacity}
    await record_event(db, request_id, "posted", data)
    return request_id


_VIEWS = f"""
SELECT {PUBLIC_COLUMNS},
       r.description, r.blood_groups, r.author_id,
       a.nickname AS author_nickname, a.trust_level AS author_trust_level,
       {_IS_ORG.format(user="a.id")} AS author_is_org,
       ST_Distance(r.public_geog, seen.geog) AS distance_m
FROM requests r
JOIN users a ON a.id = r.author_id
LEFT JOIN organizations o ON o.id = r.org_id
LEFT JOIN helper_points seen
       ON seen.user_id = CAST(:viewer AS uuid) AND seen.kind = 'last_seen'
      AND seen.expires_at > now()
"""  # noqa: S608
_BY_IDS = text(_VIEWS + "WHERE r.id = ANY(CAST(:ids AS uuid[]))")
_BY_AUTHOR = text(
    _VIEWS
    + """WHERE r.author_id = :author AND (CAST(:status AS text) IS NULL OR r.status = :status)
    ORDER BY r.created_at DESC LIMIT :limit"""
)
_EXACT = text("""
SELECT id, ST_X(exact_geog::geometry) AS lon, ST_Y(exact_geog::geometry) AS lat
FROM requests WHERE id = ANY(CAST(:ids AS uuid[])) AND exact_geog IS NOT NULL
""")
_HELPERS = text(f"""
SELECT x.request_id, x.helper_id, u.nickname, u.trust_level,
       {_IS_ORG.format(user="u.id")} AS is_org, x.accepted_at, x.confirmed_at, g.stars
FROM assignments x JOIN users u ON u.id = x.helper_id
LEFT JOIN ratings g ON g.request_id = x.request_id AND g.helper_id = x.helper_id
WHERE x.request_id = ANY(CAST(:ids AS uuid[])) AND x.withdrawn_at IS NULL
ORDER BY x.accepted_at
""")  # noqa: S608


@dataclass(frozen=True)
class RequestRow:
    row: RowMapping

    @property
    def id(self) -> UUID:
        value: UUID = self.row["id"]
        return value

    @property
    def author_id(self) -> UUID:
        value: UUID = self.row["author_id"]
        return value

    @property
    def status(self) -> Status:
        value: Status = self.row["status"]
        return value

    @property
    def public_point(self) -> tuple[float, float]:
        return (self.row["lon"], self.row["lat"])

    def pin(self) -> PinPublic:
        return PinPublic.model_validate(dict(self.row))

    def public(self) -> RequestPublic:
        distance = self.row["distance_m"]
        return RequestPublic.model_validate(
            {
                **self.row,
                "author": UserPublic(
                    nickname=self.row["author_nickname"],
                    trust_level=self.row["author_trust_level"],
                    is_org=self.row["author_is_org"],
                ),
                "distance_km": None if distance is None else round_distance_km(distance),
            }
        )


async def read_requests(
    db: AsyncSession, ids: Sequence[UUID], viewer: UUID | None = None
) -> dict[UUID, RequestRow]:
    rows = (await db.execute(_BY_IDS, {"ids": list(ids), "viewer": viewer})).mappings()
    return {row["id"]: RequestRow(row) for row in rows}


async def read_request(
    db: AsyncSession, request_id: UUID, viewer: UUID | None = None
) -> RequestRow | None:
    return (await read_requests(db, [request_id], viewer)).get(request_id)


async def read_authored(
    db: AsyncSession, author_id: UUID, status: Status | None, limit: int = 100
) -> list[RequestRow]:
    rows = await db.execute(
        _BY_AUTHOR, {"author": author_id, "status": status, "limit": limit, "viewer": author_id}
    )
    return [RequestRow(row) for row in rows.mappings()]


@dataclass(frozen=True)
class PrivateParts:
    exact: dict[UUID, Point]
    helpers: dict[UUID, list[tuple[UUID, AssignedHelper]]]

    def role(self, request: RequestRow, user_id: UUID) -> MyRole | None:
        if request.author_id == user_id:
            return "author"
        if any(helper_id == user_id for helper_id, _ in self.helpers.get(request.id, [])):
            return "helper"
        return None

    def view(self, request: RequestRow, role: MyRole) -> RequestPrivate:
        exact = self.exact.get(request.id)
        navigation = None
        if exact is not None:
            google_maps, waze = navigation_links(exact.lon, exact.lat)
            navigation = Navigation(google_maps=google_maps, waze=waze)
        return RequestPrivate.model_validate(
            {
                **request.public().model_dump(),
                "exact": exact,
                "navigation": navigation,
                "helpers": [
                    helper if role == "author" else helper.model_copy(update={"stars": None})
                    for _, helper in self.helpers.get(request.id, [])
                ],
                "my_role": role,
            }
        )


async def private_parts(db: AsyncSession, ids: Sequence[UUID]) -> PrivateParts:
    exact = {
        row.id: Point(lon=row.lon, lat=row.lat)
        for row in await db.execute(_EXACT, {"ids": list(ids)})
    }
    helpers: dict[UUID, list[tuple[UUID, AssignedHelper]]] = {}
    for row in await db.execute(_HELPERS, {"ids": list(ids)}):
        helpers.setdefault(row.request_id, []).append(
            (
                row.helper_id,
                AssignedHelper(
                    nickname=row.nickname,
                    trust_level=row.trust_level,
                    is_org=row.is_org,
                    accepted_at=row.accepted_at,
                    confirmed_at=row.confirmed_at,
                    stars=row.stars,
                ),
            )
        )
    return PrivateParts(exact=exact, helpers=helpers)


@dataclass(frozen=True)
class Locked:
    id: UUID
    author_id: UUID
    status: Status
    need: Need
    renewals: int


async def lock_request(db: AsyncSession, request_id: UUID) -> Locked | None:
    row = (
        await db.execute(
            text(
                "SELECT id, author_id, status, need, renewals FROM requests "
                "WHERE id = :id FOR UPDATE"
            ),
            {"id": request_id},
        )
    ).first()
    if row is None:
        return None
    return Locked(
        id=row.id, author_id=row.author_id, status=row.status, need=row.need, renewals=row.renewals
    )


async def renew(db: AsyncSession, request: Locked) -> datetime:
    expires_at: datetime = (
        await db.execute(
            text("""
            UPDATE requests SET expires_at = now() + CAST(:ttl AS interval), renewals = renewals + 1
            WHERE id = :id RETURNING expires_at
            """),
            {"id": request.id, "ttl": NEEDS[request.need].ttl},
        )
    ).scalar_one()
    await record_event(
        db, request.id, "renewed", {"renewals": request.renewals + 1, "expires_at": expires_at}
    )
    return expires_at


async def close(
    db: AsyncSession,
    request: Locked,
    status: Status,
    kind: str,
    data: Mapping[str, Any] | None = None,
) -> None:
    await db.execute(
        text("""
        UPDATE requests SET status = :status, closed_at = now(), next_wave_at = NULL
        WHERE id = :id
        """),
        {"id": request.id, "status": status},
    )
    await record_event(db, request.id, kind, {"from": request.status, **(data or {})})


@dataclass(frozen=True)
class Expired:
    id: UUID
    was: Status
    public_point: tuple[float, float]


_EXPIRE = text("""
WITH due AS (
  SELECT id, status AS was FROM requests
  WHERE (status = 'open' AND expires_at <= now())
     OR (status = 'accepted' AND accepted_at <= now() - CAST(:accepted_timeout AS interval))
  FOR UPDATE SKIP LOCKED
),
expired AS (
  UPDATE requests r SET status = 'expired', closed_at = now(), next_wave_at = NULL
  FROM due WHERE r.id = due.id
  RETURNING r.id, due.was,
            ST_X(r.public_geog::geometry) AS lon, ST_Y(r.public_geog::geometry) AS lat
),
events AS (
  INSERT INTO request_events (request_id, kind, data)
  SELECT id, 'expired', jsonb_build_object('from', was) FROM expired
)
SELECT id, was, lon, lat FROM expired
""")


async def expire_due(db: AsyncSession, accepted_timeout: Any) -> list[Expired]:
    rows = await db.execute(_EXPIRE, {"accepted_timeout": accepted_timeout})
    return [Expired(id=row.id, was=row.was, public_point=(row.lon, row.lat)) for row in rows]


@dataclass(frozen=True)
class Purged:
    messages: int
    exact_points: int
    sessions: int
    email_codes: int


async def purge(db: AsyncSession) -> Purged:
    messages = await db.execute(
        text("""
        DELETE FROM messages m USING requests r
        WHERE m.request_id = r.id AND r.closed_at < now() - CAST(:kept AS interval)
        """),
        {"kept": MESSAGES_KEPT},
    )
    points = await db.execute(
        text("""
        WITH purged AS (
          UPDATE requests SET exact_geog = NULL
          WHERE closed_at < now() - CAST(:kept AS interval) AND exact_geog IS NOT NULL
          RETURNING id
        )
        INSERT INTO request_events (request_id, kind) SELECT id, 'purged' FROM purged
        """),
        {"kept": EXACT_POINT_KEPT},
    )
    sessions = await db.execute(text("DELETE FROM sessions WHERE expires_at < now()"))
    codes = await db.execute(text("DELETE FROM email_codes WHERE expires_at < now()"))
    return Purged(
        messages=_count(messages),
        exact_points=_count(points),
        sessions=_count(sessions),
        email_codes=_count(codes),
    )


def _count(result: Any) -> int:
    rowcount: int = result.rowcount
    return max(rowcount, 0)
