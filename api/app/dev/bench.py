import argparse
import asyncio
import statistics
import sys
import time
from collections.abc import Awaitable
from dataclasses import dataclass
from typing import Final

import httpx

GRAND_TUNIS_VIEW: Final = "9.9,36.6,10.45,37.0"
WIDEST_VIEW: Final = "8.6,34.6,11.6,37.55"
WRITE: Final = {"X-Faz3a": "1"}
POSTS_PER_AUTHOR: Final = 5
ACCEPTS_PER_HELPER: Final = 25
FAR_SOUTH: Final = (10.30, 32.60)


@dataclass(frozen=True)
class Result:
    name: str
    samples: list[float]
    budget_ms: float | None
    note: str = ""

    def quantile(self, q: float) -> float:
        ordered = sorted(self.samples)
        return ordered[min(len(ordered) - 1, round(q * (len(ordered) - 1)))]

    @property
    def ok(self) -> bool:
        return self.budget_ms is None or self.quantile(0.95) < self.budget_ms


async def _timed(call: Awaitable[httpx.Response]) -> tuple[float, httpx.Response]:
    started = time.perf_counter()
    response = await call
    return (time.perf_counter() - started) * 1000, response


async def bench_pins(http: httpx.AsyncClient, bbox: str, calls: int) -> tuple[list[float], int]:
    await http.get("/pins", params={"bbox": bbox})
    samples, count = [], 0
    for _ in range(calls):
        ms, response = await _timed(http.get("/pins", params={"bbox": bbox}))
        response.raise_for_status()
        samples.append(ms)
        count = len(response.json()["features"])
    return samples, count


async def _signed_in(base: str, nickname: str) -> httpx.AsyncClient:
    http = httpx.AsyncClient(base_url=base, timeout=10)
    login = await http.post("/dev/login-as", json={"nickname": nickname}, headers=WRITE)
    login.raise_for_status()
    return http


def _expect(response: httpx.Response, status: int, call: str) -> None:
    if response.status_code != status:
        raise RuntimeError(f"{call} answered {response.status_code}: {response.text}")


async def bench_posts(base: str, posts: int) -> tuple[list[float], list[float]]:
    post_samples: list[float] = []
    accept_samples: list[float] = []
    run = int(time.time()) % 100_000
    authors: dict[int, httpx.AsyncClient] = {}
    helpers: dict[int, httpx.AsyncClient] = {}
    try:
        for index in range(posts):
            batch = index // POSTS_PER_AUTHOR
            if batch not in authors:
                authors[batch] = await _signed_in(base, f"Bench{run:05d}_{batch:03d}")
            author = authors[batch]
            shift = index // ACCEPTS_PER_HELPER
            if shift not in helpers:
                helpers[shift] = await _signed_in(base, f"BenchHelper{run:05d}_{shift:02d}")
            helper = helpers[shift]
            body = {
                "category": "transport",
                "need": "flat_tire",
                "urgency": 2,
                "title": "Bench: flat tire",
                "lon": FAR_SOUTH[0] + (index % 50) * 0.002,
                "lat": FAR_SOUTH[1] + (index // 50) * 0.002,
                "turnstile_token": "XXXX.DUMMY.TOKEN.XXXX",
            }
            ms, response = await _timed(author.post("/requests", json=body, headers=WRITE))
            _expect(response, 201, "POST /requests")
            post_samples.append(ms)
            request_id = response.json()["id"]
            ms, response = await _timed(
                helper.post(f"/requests/{request_id}/accept", headers=WRITE)
            )
            _expect(response, 200, "accept")
            accept_samples.append(ms)
            cancelled = await author.post(f"/requests/{request_id}/cancel", headers=WRITE)
            _expect(cancelled, 204, "cancel")
    finally:
        for http in (*authors.values(), *helpers.values()):
            await http.aclose()
    return post_samples, accept_samples


def report(results: list[Result]) -> str:
    lines = [
        f"{'Call':<34}{'Calls':>7}{'p50':>10}{'p95':>10}{'p99':>10}{'Budget p95':>13}   Result"
    ]
    for r in results:
        budget = f"{r.budget_ms:.0f} ms" if r.budget_ms else "none"
        verdict = "within budget" if r.ok and r.budget_ms else ("OVER BUDGET" if not r.ok else "")
        lines.append(
            f"{r.name:<34}{len(r.samples):>7}{r.quantile(0.5):>7.1f} ms{r.quantile(0.95):>7.1f} ms"
            f"{r.quantile(0.99):>7.1f} ms{budget:>13}   {verdict}{r.note}"
        )
    return "\n".join(lines)


async def main(base: str, pin_calls: int, posts: int) -> int:
    async with httpx.AsyncClient(base_url=base, timeout=10) as http:
        tunis, in_view = await bench_pins(http, GRAND_TUNIS_VIEW, pin_calls)
        widest, in_widest = await bench_pins(http, WIDEST_VIEW, pin_calls // 3)
    post_samples, accept_samples = await bench_posts(base, posts)
    results = [
        Result("GET /pins, Grand Tunis view", tunis, 50, f"  ({in_view} pins)"),
        Result("GET /pins, widest bbox", widest, 50, f"  ({in_widest} pins)"),
        Result("POST /requests", post_samples, 100),
        Result("POST /requests/{id}/accept", accept_samples, 80),
    ]
    sys.stdout.write(report(results) + "\n")
    every = tunis + widest + post_samples + accept_samples
    sys.stdout.write(f"Mean of all calls: {statistics.mean(every):.1f} ms\n")
    return 0 if all(r.ok for r in results) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Time GET /pins, POST /requests and accept against their budgets."
    )
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--pin-calls", type=int, default=300)
    parser.add_argument("--posts", type=int, default=100)
    args = parser.parse_args()
    sys.exit(asyncio.run(main(args.base, args.pin_calls, args.posts)))
