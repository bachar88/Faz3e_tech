from uuid import UUID

import pytest
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.domain import trust
from app.store import trust as trust_store


def standing(helps: int, people: int, rating: float, upheld: bool = False) -> trust.Standing:
    return trust.Standing(helps, people, rating, upheld)


@pytest.mark.parametrize(
    ("helps", "people", "rating", "expected"),
    [
        (0, 0, 4.0, 1),
        (1, 1, 1.0, 2),
        (5, 4, 4.0, 3),
        (5, 3, 4.9, 2),
        (4, 4, 4.9, 2),
        (5, 4, 3.99, 2),
        (15, 10, 4.3, 4),
        (15, 10, 4.29, 3),
        (14, 10, 4.9, 3),
        (40, 25, 4.5, 5),
        (40, 24, 5.0, 4),
        (39, 25, 5.0, 4),
        (40, 25, 4.49, 4),
        (400, 300, 5.0, 5),
    ],
)
def test_levels_follow_the_table(helps: int, people: int, rating: float, expected: int) -> None:
    assert trust.level(standing(helps, people, rating)) == expected


def test_a_rating_computed_just_under_a_threshold_still_reaches_it() -> None:
    assert trust.level(standing(15, 10, 4.3 - 1e-12)) == 4


@pytest.mark.parametrize("earned", [(1, 1, 4.0), (5, 4, 4.0), (15, 10, 4.5), (40, 25, 5.0)])
def test_an_upheld_report_caps_the_level_at_2(earned: tuple[int, int, float]) -> None:
    helps, people, rating = earned
    capped = trust.level(standing(helps, people, rating, upheld=True))
    assert capped == min(trust.level(standing(helps, people, rating)), 2)
    assert trust.level(standing(0, 0, 4.0, upheld=True)) == 1, "the cap never raises a level"


def test_at_most_two_helps_count_per_person() -> None:
    assert trust.capped_helps([]) == (0, 0)
    assert trust.capped_helps([1]) == (1, 1)
    assert trust.capped_helps([7]) == (2, 1)
    assert trust.capped_helps([3, 1, 2, 0]) == (5, 3)
    assert trust.level(trust.standing([10, 10], 50, 10, False)) == 2


def test_the_rating_is_a_bayesian_average() -> None:
    assert trust.bayesian_rating(0, 0) == 4.0, "the prior alone"
    assert trust.bayesian_rating(5, 1) == pytest.approx(25 / 6)
    assert trust.bayesian_rating(1, 1) == pytest.approx(21 / 6)
    assert trust.bayesian_rating(5 * 95, 95) == pytest.approx((20 + 475) / 100)


async def _user(conn: AsyncConnection, nickname: str) -> UUID:
    row = await conn.execute(
        text("INSERT INTO users (nickname) VALUES (:n) RETURNING id"), {"n": nickname}
    )
    user_id: UUID = row.scalar_one()
    return user_id


async def _confirmed_help(conn: AsyncConnection, author: UUID, helper: UUID) -> UUID:
    request_id: UUID = (
        await conn.execute(
            text("""
            INSERT INTO requests (author_id, category, need, urgency, title, exact_geog,
                                  public_geog, public_radius_m, status, expires_at, closed_at)
            VALUES (:author, 'transport', 'flat_tire', 2, 'Pneu crevé',
                    'SRID=4326;POINT(10.18 36.80)', 'SRID=4326;POINT(10.181 36.801)', 300,
                    'confirmed', now() + interval '2 hours', now())
            RETURNING id
            """),
            {"author": author},
        )
    ).scalar_one()
    await conn.execute(
        text("""
        INSERT INTO assignments (request_id, helper_id, confirmed_at)
        VALUES (:request, :helper, now())
        """),
        {"request": request_id, "helper": helper},
    )
    return request_id


async def _recompute(app: FastAPI, user_id: UUID) -> tuple[trust.Standing, int, tuple[object, ...]]:
    async with app.state.sessionmaker() as session:
        result, level = await trust_store.recompute(session, user_id)
        await session.commit()
    async with app.state.sessionmaker() as session:
        row = (
            await session.execute(
                text("SELECT trust_level, confirmed_helps, rating FROM users WHERE id = :id"),
                {"id": user_id},
            )
        ).one()
    return result, level, tuple(row)


async def test_recompute_reads_helps_ratings_and_reports(app: FastAPI, db: AsyncEngine) -> None:
    async with db.begin() as conn:
        helper = await _user(conn, "SteadyHand")
        authors = [await _user(conn, f"Neighbour{i}") for i in range(4)]
        requests = [await _confirmed_help(conn, authors[0], helper) for _ in range(3)]
        requests += [await _confirmed_help(conn, author, helper) for author in authors[1:]]
        open_one = await _confirmed_help(conn, authors[1], helper)
        await conn.execute(
            text("UPDATE assignments SET confirmed_at = NULL WHERE request_id = :id"),
            {"id": open_one},
        )
        for request_id, stars in zip(requests[:2], (5, 4), strict=True):
            await conn.execute(
                text("""
                INSERT INTO ratings (request_id, rater_id, helper_id, stars)
                SELECT id, author_id, :helper, :stars FROM requests WHERE id = :id
                """),
                {"id": request_id, "helper": helper, "stars": stars},
            )

    result, level, stored = await _recompute(app, helper)
    assert (result.confirmed_helps, result.distinct_people) == (5, 4)
    assert result.rating == pytest.approx((20 + 9) / 7)
    assert level == 3
    assert stored[0:2] == (3, 5)
    assert stored[2] == pytest.approx((20 + 9) / 7)

    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO reports (reporter_id, subject_id, target_type, target_id, reason, status,
                                 resolved_at)
            VALUES (:reporter, :helper, 'user', :target, 'abuse', 'upheld',
                    now() - interval '7 months')
            """),
            {"reporter": authors[0], "helper": helper, "target": str(helper)},
        )
    assert (await _recompute(app, helper))[1] == 3
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO reports (reporter_id, subject_id, target_type, target_id, reason, status,
                                 resolved_at)
            VALUES (:reporter, :helper, 'user', :target, 'abuse', 'dismissed',
                    now() - interval '1 week'),
                   (:reporter, :reporter, 'request', :target, 'abuse', 'upheld',
                    now() - interval '1 week')
            """),
            {"reporter": authors[1], "helper": helper, "target": str(helper)},
        )
    assert (await _recompute(app, helper))[1] == 3, "dismissed, or about something else"
    async with db.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO reports (reporter_id, subject_id, target_type, target_id, reason, status,
                                 resolved_at)
            VALUES (:reporter, :helper, 'user', :target, 'scam', 'upheld',
                    now() - interval '1 week')
            """),
            {"reporter": authors[2], "helper": helper, "target": str(helper)},
        )
    result, level, stored = await _recompute(app, helper)
    assert result.upheld_report
    assert level == 2
    assert stored[0] == 2


async def test_a_new_account_recomputes_to_level_1(app: FastAPI, db: AsyncEngine) -> None:
    async with db.begin() as conn:
        user = await _user(conn, "FreshStart")
    result, level, stored = await _recompute(app, user)
    assert result == trust.Standing(0, 0, 4.0, False)
    assert level == 1
    assert stored == (1, 0, 4.0)
