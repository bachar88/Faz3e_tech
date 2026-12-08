import bisect
import math
import time
from collections import deque
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from typing import Final, Literal

RING: Final = 5000
RATE_WINDOW_S: Final = 10
STEP_S: Final = 5
HISTORY_S: Final = 300
BUCKET_KEEP: Final = 1000

Measure = Literal[
    "post_to_first_alert_ms",
    "alert_to_delivered_ms",
    "alert_to_accepted_s",
    "matching_query_ms",
    "wave_duration_ms",
    "push_send_ms",
]
MEASURES: Final[tuple[Measure, ...]] = (
    "post_to_first_alert_ms",
    "alert_to_delivered_ms",
    "alert_to_accepted_s",
    "matching_query_ms",
    "wave_duration_ms",
    "push_send_ms",
)
HISTOGRAM_EDGES: Final[dict[Measure, tuple[float, ...]]] = {
    "post_to_first_alert_ms": (0, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000),
    "alert_to_delivered_ms": (0, 250, 500, 1000, 2000, 3000, 5000, 8000, 12000, 20000, 30000),
    "alert_to_accepted_s": (0, 5, 10, 20, 30, 45, 60, 90, 120, 180, 300, 600),
}


def quantile(ordered: Sequence[float], q: float) -> float | None:
    if not ordered:
        return None
    rank = max(1, math.ceil(q * len(ordered)))
    return ordered[rank - 1]


@dataclass(frozen=True, slots=True)
class Summary:
    count: int
    p50: float | None
    p95: float | None
    p99: float | None


def summarize(values: Iterable[float], count: int) -> Summary:
    ordered = sorted(values)
    return Summary(count, quantile(ordered, 0.5), quantile(ordered, 0.95), quantile(ordered, 0.99))


class Rate:
    def __init__(self) -> None:
        self._seconds: deque[tuple[int, int]] = deque()

    def hit(self, now: float, n: int = 1) -> None:
        second = int(now)
        if self._seconds and self._seconds[-1][0] == second:
            self._seconds[-1] = (second, self._seconds[-1][1] + n)
        else:
            self._seconds.append((second, n))
        self._trim(second)

    def per_second(self, now: float) -> float:
        second = int(now)
        self._trim(second)
        total = sum(n for s, n in self._seconds if s < second)
        return total / RATE_WINDOW_S

    def _trim(self, second: int) -> None:
        while self._seconds and self._seconds[0][0] < second - RATE_WINDOW_S:
            self._seconds.popleft()


@dataclass(slots=True)
class Bucket:
    start: int
    count: int = 0
    values: list[float] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class LatencyPoint:
    at: int
    count: int
    p50: float | None
    p95: float | None


class RouteStats:
    def __init__(self) -> None:
        self.count = 0
        self.errors = 0
        self.durations: deque[float] = deque(maxlen=RING)
        self.rate = Rate()
        self.buckets: deque[Bucket] = deque(maxlen=HISTORY_S // STEP_S + 1)

    def observe(self, now: float, ms: float, error: bool) -> None:
        self.count += 1
        self.errors += error
        self.durations.append(ms)
        self.rate.hit(now)
        start = int(now) // STEP_S * STEP_S
        if not self.buckets or self.buckets[-1].start != start:
            self.buckets.append(Bucket(start))
        bucket = self.buckets[-1]
        bucket.count += 1
        if len(bucket.values) < BUCKET_KEEP:
            bucket.values.append(ms)

    def series(self, now: float) -> list[LatencyPoint]:
        last = int(now) // STEP_S * STEP_S
        first = last - HISTORY_S + STEP_S
        by_start = {bucket.start: bucket for bucket in self.buckets}
        points = []
        for start in range(first, last + 1, STEP_S):
            bucket = by_start.get(start)
            if bucket is None:
                points.append(LatencyPoint(start, 0, None, None))
                continue
            ordered = sorted(bucket.values)
            points.append(
                LatencyPoint(start, bucket.count, quantile(ordered, 0.5), quantile(ordered, 0.95))
            )
        return points


class Series:
    def __init__(self) -> None:
        self.count = 0
        self.values: deque[float] = deque(maxlen=RING)

    def add(self, value: float) -> None:
        self.count += 1
        self.values.append(value)

    def summary(self) -> Summary:
        return summarize(self.values, self.count)

    def histogram(self, edges: Sequence[float]) -> list[int]:
        counts = [0] * len(edges)
        for value in self.values:
            index = bisect.bisect_right(edges, value) - 1
            counts[max(index, 0)] += 1
        return counts


class Registry:
    def __init__(self, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.time
        self.started = self._clock()
        self.routes: dict[str, RouteStats] = {}
        self.rate = Rate()
        self.measures: dict[Measure, Series] = {name: Series() for name in MEASURES}
        self.ws_connections = 0
        self.ws_events = Rate()

    def now(self) -> float:
        return self._clock()

    def observe(self, route: str, ms: float, status: int) -> None:
        now = self._clock()
        stats = self.routes.get(route)
        if stats is None:
            stats = self.routes[route] = RouteStats()
        stats.observe(now, ms, status >= 500)
        self.rate.hit(now)

    def add(self, measure: Measure, value: float) -> None:
        self.measures[measure].add(value)

    def ws_opened(self) -> None:
        self.ws_connections += 1

    def ws_closed(self) -> None:
        self.ws_connections -= 1

    def ws_sent(self, n: int = 1) -> None:
        self.ws_events.hit(self._clock(), n)
