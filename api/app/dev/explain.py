import argparse
import asyncio
import json
import statistics
import sys
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from typing import Any, Final
from uuid import uuid4

from sqlalchemy import TextClause, text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.config import Settings
from app.queries import CANDIDATES, PINS_IN_BBOX

TUNIS_CENTRE: Final = {"lon": 10.1815, "lat": 36.8065}
TUNIS_VIEW: Final = {"west": 9.9, "south": 36.6, "east": 10.45, "north": 37.0, "limit": 2000}
WIDEST_VIEW: Final = {"west": 8.6, "south": 34.6, "east": 11.6, "north": 37.55, "limit": 2000}


@dataclass(frozen=True)
class Check:
    name: str
    query: TextClause
    params: Mapping[str, Any]
    budget_ms: float
    index: str | None


def _checks() -> list[Check]:
    matching = {**TUNIS_CENTRE, "author_id": uuid4(), "request_id": uuid4(), "required_skill": None}
    return [
        Check(
            "Candidates, 3 km",
            CANDIDATES,
            {**matching, "wave_radius_m": 3000},
            25,
            "helper_points_geog",
        ),
        Check(
            "Candidates, 12 km",
            CANDIDATES,
            {**matching, "wave_radius_m": 12000},
            80,
            "helper_points_geog",
        ),
        Check(
            "Candidates, 3 km, blood",
            CANDIDATES,
            {**matching, "wave_radius_m": 3000, "required_skill": "blood_donor"},
            25,
            "helper_points_geog",
        ),
        Check("Pins, Grand Tunis view", PINS_IN_BBOX, TUNIS_VIEW, 20, "requests_live_public"),
        Check("Pins, widest bbox", PINS_IN_BBOX, WIDEST_VIEW, 20, None),
    ]


def _nodes(plan: Mapping[str, Any]) -> Iterator[Mapping[str, Any]]:
    yield plan
    for child in plan.get("Plans", ()):
        yield from _nodes(child)


def _indexes(plan: Mapping[str, Any]) -> set[str]:
    return {node["Index Name"] for node in _nodes(plan) if "Index Name" in node}


async def _explain(conn: AsyncConnection, check: Check, options: str) -> dict[str, Any]:
    raw = await conn.scalar(text(f"EXPLAIN ({options}) {check.query.text}"), dict(check.params))
    document = json.loads(raw) if isinstance(raw, str) else raw
    result: dict[str, Any] = document[0]
    return result


@dataclass(frozen=True)
class Measured:
    check: Check
    execution_ms: float
    planning_ms: float
    rows: int
    indexes: set[str]
    forced_indexes: set[str]

    @property
    def index_note(self) -> str:
        index = self.check.index
        if index is None:
            return ", ".join(sorted(self.indexes)) or "sequential scan"
        if index in self.indexes:
            return index
        if index in self.forced_indexes:
            return f"{index} (with seq scan off)"
        return f"not {index}, even with seq scan off"

    @property
    def ok(self) -> bool:
        index = self.check.index
        usable = index is None or index in self.indexes or index in self.forced_indexes
        return self.execution_ms < self.check.budget_ms and usable


async def measure(conn: AsyncConnection, check: Check, runs: int) -> Measured:
    await _explain(conn, check, "ANALYZE, FORMAT JSON")
    samples = [await _explain(conn, check, "ANALYZE, BUFFERS, FORMAT JSON") for _ in range(runs)]
    async with conn.begin_nested():
        await conn.execute(text("SET LOCAL enable_seqscan = off"))
        forced = await _explain(conn, check, "FORMAT JSON")
    return Measured(
        check=check,
        execution_ms=statistics.median(s["Execution Time"] for s in samples),
        planning_ms=statistics.median(s["Planning Time"] for s in samples),
        rows=samples[-1]["Plan"]["Actual Rows"],
        indexes=_indexes(samples[-1]["Plan"]),
        forced_indexes=_indexes(forced["Plan"]),
    )


async def _counts(conn: AsyncConnection) -> dict[str, Any]:
    row = await conn.execute(
        text("""
        SELECT (SELECT count(*) FROM helper_settings) AS helpers,
               (SELECT count(*) FROM helper_points) AS helper_points,
               (SELECT count(*) FROM requests WHERE status IN ('open', 'accepted')) AS live_pins
        """)
    )
    return dict(row.mappings().one())


def _report(counts: Mapping[str, Any], results: list[Measured], runs: int) -> str:
    lines = [
        f"Seeded: {counts['helpers']:,} helpers, {counts['helper_points']:,} helper points, "
        f"{counts['live_pins']:,} live pins. Median of {runs} runs of EXPLAIN ANALYZE.",
        "",
        f"{'Query':<26}{'Execution':>11}{'Planning':>10}{'Rows':>7}{'Budget':>9}   "
        f"{'Result':<15}Access path",
    ]
    lines.extend(
        f"{m.check.name:<26}{m.execution_ms:>8.1f} ms{m.planning_ms:>7.1f} ms{m.rows:>7}"
        f"{m.check.budget_ms:>6.0f} ms   {'within budget' if m.ok else 'OVER BUDGET':<15}"
        f"{m.index_note}"
        for m in results
    )
    return "\n".join(lines)


async def main(url: str, runs: int) -> int:
    engine = create_async_engine(url)
    try:
        async with engine.connect() as conn:
            counts = await _counts(conn)
            if not counts["helpers"]:
                sys.stderr.write("No helpers in this database: run `make seed` first.\n")
                return 1
            results = [await measure(conn, check, runs) for check in _checks()]
            await conn.rollback()
    finally:
        await engine.dispose()
    sys.stdout.write(_report(counts, results, runs) + "\n")
    return 0 if all(m.ok for m in results) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="EXPLAIN ANALYZE the hot queries on seeded data against their budgets."
    )
    parser.add_argument("--url", default=None, help="database URL (default: DATABASE_URL)")
    parser.add_argument("--runs", type=int, default=9)
    args = parser.parse_args()
    sys.exit(asyncio.run(main(args.url or Settings().database_url, args.runs)))
