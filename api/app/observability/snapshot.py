import asyncio
import contextlib
from datetime import UTC, datetime
from typing import Final, Literal

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.db import POOL_MAX
from app.observability.metrics import (
    HISTOGRAM_EDGES,
    STEP_S,
    Registry,
    RouteStats,
    Summary,
    summarize,
)
from app.realtime.hub import Audience, Hub
from app.schemas.admin import (
    Histogram,
    HistogramBin,
    LatencyPoint,
    LatencySeries,
    MetricsSnapshot,
    Quantiles,
    RouteMetrics,
)
from app.schemas.ws import WsMetricsTick

log = structlog.get_logger()

TICK_S: Final = 1.0
_PINS_LIVE = text("SELECT count(*) FROM requests WHERE status IN ('open', 'accepted')")
_UNITS: Final[dict[str, Literal["ms", "s"]]] = {
    "post_to_first_alert_ms": "ms",
    "alert_to_delivered_ms": "ms",
    "alert_to_accepted_s": "s",
}


def _round(value: float | None, digits: int = 1) -> float | None:
    return None if value is None else round(value, digits)


def _quantiles(summary: Summary) -> Quantiles:
    return Quantiles(
        count=summary.count,
        p50=_round(summary.p50),
        p95=_round(summary.p95),
        p99=_round(summary.p99),
    )


async def build_snapshot(registry: Registry, engine: AsyncEngine) -> MetricsSnapshot:
    now = registry.now()
    async with engine.connect() as conn:
        pins_live = int(await conn.scalar(_PINS_LIVE) or 0)
    routes = []
    for route, stats in sorted(registry.routes.items()):
        summary = summarize(stats.durations, stats.count)
        routes.append(
            RouteMetrics(
                route=route,
                count=stats.count,
                errors=stats.errors,
                p50_ms=_round(summary.p50),
                p95_ms=_round(summary.p95),
                p99_ms=_round(summary.p99),
                rps=round(stats.rate.per_second(now), 2),
            )
        )
    measures = {name: _quantiles(series.summary()) for name, series in registry.measures.items()}
    return MetricsSnapshot(
        at=datetime.fromtimestamp(now, UTC),
        uptime_s=round(now - registry.started, 1),
        rps=round(registry.rate.per_second(now), 2),
        pins_live=pins_live,
        routes=routes,
        **measures,
        ws_connections=registry.ws_connections,
        ws_events_per_s=round(registry.ws_events.per_second(now), 2),
        db_pool_in_use=engine.pool.checkedout(),  # type: ignore[attr-defined]
        db_pool_size=POOL_MAX,
    )


def latency_series(registry: Registry, route: str) -> LatencySeries:
    stats = registry.routes.get(route) or RouteStats()
    points = stats.series(registry.now())
    return LatencySeries(
        route=route,
        step_s=STEP_S,
        points=[
            LatencyPoint(
                at=datetime.fromtimestamp(point.at, UTC),
                count=point.count,
                p50_ms=_round(point.p50),
                p95_ms=_round(point.p95),
            )
            for point in points
        ],
    )


def histograms(registry: Registry) -> list[Histogram]:
    result = []
    for measure, edges in HISTOGRAM_EDGES.items():
        series = registry.measures[measure]
        counts = series.histogram(edges)
        result.append(
            Histogram(
                measure=measure,
                unit=_UNITS[measure],
                count=series.count,
                bins=[
                    HistogramBin(
                        lo=edge,
                        hi=edges[index + 1] if index + 1 < len(edges) else None,
                        count=counts[index],
                    )
                    for index, edge in enumerate(edges)
                ],
            )
        )
    return result


class MetricsTicker:
    def __init__(self, registry: Registry, engine: AsyncEngine, hub: Hub) -> None:
        self._registry = registry
        self._engine = engine
        self._hub = hub
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="metrics-ticker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    async def tick(self) -> None:
        snapshot = await build_snapshot(self._registry, self._engine)
        self._hub.publish(WsMetricsTick(metrics=snapshot), Audience(metrics=True))

    async def _run(self) -> None:
        while True:
            await asyncio.sleep(TICK_S)
            if not self._hub.metrics_wanted():
                continue
            try:
                await self.tick()
            except Exception:
                log.exception("metrics.tick_failed")
