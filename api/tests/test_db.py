import asyncio
from typing import Any
from uuid import UUID, uuid4

import pytest
from alembic import command
from sqlalchemy import inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.dev.seed import seed
from app.models import Base
from app.queries import ACCEPT, CANDIDATES, INSERT_ASSIGNMENT, PINS_IN_BBOX, TABLES
from tests.conftest import TEST_DATABASE_URL, admin_connect, alembic_config

TUNIS = {"lon": 10.1815, "lat": 36.8065}


async def _tables(conn: AsyncConnection) -> set[str]:
    rows = await conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"))
    return {row[0] for row in rows} - {"spatial_ref_sys", "alembic_version"}


async def test_migration_goes_up_and_down_cleanly() -> None:
    scratch = "faz3a_migration_check"
    url = make_url(TEST_DATABASE_URL).set(database=scratch).render_as_string(hide_password=False)
    admin = await admin_connect(TEST_DATABASE_URL)
    try:
        await admin.execute(f'DROP DATABASE IF EXISTS "{scratch}"')
        await admin.execute(f'CREATE DATABASE "{scratch}"')
        config = alembic_config(url)
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(url)
        try:
            await asyncio.to_thread(command.upgrade, config, "head")
            async with engine.connect() as conn:
                assert await _tables(conn) == set(TABLES) | {"vapid_keys"}
            await asyncio.to_thread(command.downgrade, config, "base")
            async with engine.connect() as conn:
                assert await _tables(conn) == set()
            await asyncio.to_thread(command.upgrade, config, "head")
            async with engine.connect() as conn:
                assert await _tables(conn) == set(TABLES) | {"vapid_keys"}
        finally:
            await engine.dispose()
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')
        await admin.close()


async def test_models_match_the_migrated_tables(engine: AsyncEngine) -> None:
    def columns(sync_conn: Any) -> dict[str, set[tuple[str, bool]]]:
        inspector = inspect(sync_conn)
        return {
            table: {(c["name"], c["nullable"]) for c in inspector.get_columns(table)}
            for table in TABLES
        }

    async with engine.connect() as conn:
        live = await conn.run_sync(columns)
    for table in TABLES:
        model = {(c.name, bool(c.nullable)) for c in Base.metadata.tables[table].columns}
        assert model == live[table], f"models.py and the migration disagree on {table}"


async def _user(conn: AsyncConnection, nickname: str) -> UUID:
    user_id = uuid4()
    await conn.execute(
        text("INSERT INTO users (id, nickname) VALUES (:id, :nickname)"),
        {"id": user_id, "nickname": nickname},
    )
    return user_id


async def _request(conn: AsyncConnection, author: UUID, capacity: int = 1) -> UUID:
    request_id = uuid4()
    await conn.execute(
        text("""
        INSERT INTO requests (id, author_id, category, need, urgency, title, exact_geog,
                              public_geog, public_radius_m, capacity, expires_at, next_wave_at)
        VALUES (:id, :author, 'transport', 'flat_tire', 2, 'Pneu crevé',
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                300, :capacity, now() + interval '2 hours', now())
        """),
        {"id": request_id, "author": author, "capacity": capacity, **TUNIS},
    )
    return request_id


async def _accept(engine: AsyncEngine, request_id: UUID, helper_id: UUID) -> bool:
    async with engine.begin() as conn:
        status = (
            await conn.execute(ACCEPT, {"id": request_id, "helper_id": helper_id})
        ).scalar_one_or_none()
        if status is None:
            return False
        await conn.execute(INSERT_ASSIGNMENT, {"request_id": request_id, "helper_id": helper_id})
        return True


@pytest.mark.parametrize("capacity", [1, 10])
async def test_concurrent_accepts_fill_exactly_the_capacity(db: AsyncEngine, capacity: int) -> None:
    async with db.begin() as conn:
        author = await _user(conn, "PersonInNeed")
        helpers = [await _user(conn, f"Helper{index:02d}") for index in range(20)]
        request_id = await _request(conn, author, capacity=capacity)

    results = await asyncio.gather(*(_accept(db, request_id, helper) for helper in helpers))

    assert sum(results) == capacity
    async with db.connect() as conn:
        row = (
            await conn.execute(
                text("""
                SELECT status, accepted_count, accepted_at IS NOT NULL, next_wave_at IS NULL,
                       (SELECT count(*) FROM assignments WHERE request_id = r.id)
                FROM requests r WHERE id = :id
                """),
                {"id": request_id},
            )
        ).one()
    assert tuple(row) == ("accepted", capacity, True, True, capacity)


async def test_the_author_cannot_win_their_own_accept(db: AsyncEngine) -> None:
    async with db.begin() as conn:
        author = await _user(conn, "PersonInNeed")
        request_id = await _request(conn, author)
    assert await _accept(db, request_id, author) is False


async def test_seed_creates_simulated_helpers_and_fuzzed_requests(db: AsyncEngine) -> None:
    async with db.begin() as conn:
        counts = await seed(conn, helpers=400, requests=120, seed=7)
    assert (counts.helpers, counts.requests) == (400, 120)

    async with db.connect() as conn:
        users = await conn.scalar(text("SELECT count(*) FROM users WHERE is_simulated"))
        no_zone = await conn.scalar(
            text("""
            SELECT count(*) FROM users u WHERE NOT EXISTS (
              SELECT 1 FROM helper_points p WHERE p.user_id = u.id AND p.kind = 'zone')
            """)
        )
        offsets = (
            await conn.execute(
                text("""
                SELECT min(ST_Distance(exact_geog, public_geog)),
                       max(ST_Distance(exact_geog, public_geog)),
                       bool_and(public_radius_m = 300)
                FROM requests
                """)
            )
        ).one()
        own_accepts = await conn.scalar(
            text("""
            SELECT count(*) FROM assignments a JOIN requests r ON r.id = a.request_id
            WHERE a.helper_id = r.author_id
            """)
        )
    assert users == 400
    assert no_zone == 0
    minimum, maximum, radius_ok = offsets
    assert minimum > 0, "the public point is never the exact one"
    assert maximum <= 180.01, "the offset is at most 180 m"
    assert radius_ok
    assert own_accepts == 0


async def test_hot_queries_run_on_seeded_data(db: AsyncEngine) -> None:
    async with db.begin() as conn:
        await seed(conn, helpers=600, requests=150, seed=11)
    params = {
        **TUNIS,
        "wave_radius_m": 3000,
        "author_id": uuid4(),
        "request_id": uuid4(),
        "required_skill": None,
    }
    async with db.connect() as conn:
        candidates = (await conn.execute(CANDIDATES, params)).all()
        blood = (await conn.execute(CANDIDATES, {**params, "required_skill": "blood_donor"})).all()
        pins = (
            await conn.execute(
                PINS_IN_BBOX,
                {"west": 9.9, "south": 36.6, "east": 10.45, "north": 37.0, "limit": 2000},
            )
        ).all()
    distances = [row.d for row in candidates]
    assert distances, "seeded helpers around Tunis should match a 3 km wave"
    assert distances == sorted(distances)
    assert max(distances) <= 3000
    assert all("blood_donor" in row.skills for row in blood)
    assert len(blood) < len(candidates)
    assert pins
    assert {row.status for row in pins} <= {"open", "accepted"}


async def test_replacing_the_seed_keeps_real_accounts(db: AsyncEngine) -> None:
    from app.dev.seed import remove_simulated

    async with db.begin() as conn:
        await seed(conn, helpers=50, requests=20, seed=3)
        real = await _user(conn, "RealPerson")
        request_id = await _request(conn, real)
        simulated_helper = await conn.scalar(
            text("SELECT id FROM users WHERE is_simulated LIMIT 1")
        )
        await conn.execute(
            INSERT_ASSIGNMENT, {"request_id": request_id, "helper_id": simulated_helper}
        )
    async with db.begin() as conn:
        await remove_simulated(conn)
    async with db.connect() as conn:
        counts = (
            await conn.execute(
                text("""
                SELECT (SELECT count(*) FROM users WHERE is_simulated),
                       (SELECT count(*) FROM users), (SELECT count(*) FROM requests),
                       (SELECT count(*) FROM assignments)
                """)
            )
        ).one()
    assert tuple(counts) == (0, 1, 1, 0), "only RealPerson and their own request remain"
