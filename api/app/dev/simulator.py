import asyncio
import contextlib
import random
from collections.abc import Coroutine
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

import httpx
import structlog
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth.sessions import COOKIE, start_session, token_hash
from app.dev.seed import NEED_WEIGHTS, SPREAD_M, TITLES, pick_city, point_near
from app.domain.catalog import NEEDS
from app.push.sim import SimulatedAlert, SimulatedSink
from app.realtime.hub import Audience, Hub
from app.schemas.common import Point
from app.schemas.dev import SimCounters, SimSettings, SimStatus
from app.schemas.ws import WsSimAccepted

log = structlog.get_logger()

DELIVERED_AFTER_S: Final = (0.3, 1.5)
OPENED_AFTER_S: Final = (2.0, 20.0)
ANSWER_AFTER_S: Final = (5.0, 90.0)
CONFIRM_AFTER_S: Final = (60.0, 600.0)
OPEN_ODDS: Final = 0.7
DECLINE_ODDS: Final = 0.3
URGENCY_WEIGHTS: Final = {1: 0.3, 2: 0.45, 3: 0.25}
STAR_WEIGHTS: Final = {5: 0.6, 4: 0.28, 3: 0.08, 2: 0.03, 1: 0.01}
TICK_S: Final = 0.25
CONFIRM_CHECK_S: Final = 1.0
CONCURRENT_CALLS: Final = 8
TURNSTILE_DUMMY: Final = "XXXX.DUMMY.TOKEN.XXXX"

_PEOPLE = text("""
SELECT id FROM users WHERE is_simulated AND banned_at IS NULL AND NOT is_admin
""")
_DUE_CONFIRMS = text("""
SELECT r.id, r.author_id, EXTRACT(EPOCH FROM now() - r.accepted_at) AS since_s
FROM requests r JOIN users u ON u.id = r.author_id
WHERE r.status = 'accepted' AND u.is_simulated
""")
_HELPER_PLACE = text("""
SELECT ST_X(hp.geog::geometry) AS lon, ST_Y(hp.geog::geometry) AS lat,
       ST_X(r.public_geog::geometry) AS center_lon, ST_Y(r.public_geog::geometry) AS center_lat
FROM requests r
JOIN helper_points hp ON hp.user_id = :helper
JOIN users u ON u.id = hp.user_id AND u.is_simulated
WHERE r.id = :request
ORDER BY ST_Distance(hp.geog, COALESCE(r.exact_geog, r.public_geog))
LIMIT 1
""")
_FORGET_SESSIONS = text("DELETE FROM sessions WHERE token_hash = ANY(CAST(:hashes AS bytea[]))")


class NothingToSimulate(Exception):  # noqa: N818
    pass


@dataclass
class Counters:
    posted: int = 0
    alerts: int = 0
    delivered: int = 0
    opened: int = 0
    accepted: int = 0
    missed: int = 0
    declined: int = 0
    ignored: int = 0
    confirmed: int = 0
    rated: int = 0
    errors: int = 0


class Simulator:
    def __init__(
        self,
        app: FastAPI,
        sessionmaker: async_sessionmaker[AsyncSession],
        sink: SimulatedSink,
        hub: Hub,
        *,
        rng: random.Random | None = None,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._sink = sink
        self._hub = hub
        self._rng = rng or random.Random()  # noqa: S311
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        self._http = httpx.AsyncClient(
            transport=transport, base_url="http://simulator", headers={"X-Faz3a": "1"}
        )
        self._slots = asyncio.Semaphore(CONCURRENT_CALLS)
        self._settings = SimSettings()
        self._counters = Counters()
        self._started_at: datetime | None = None
        self._people: list[UUID] = []
        self._tokens: dict[UUID, str] = {}
        self._session_hashes: set[bytes] = set()
        self._confirming: set[UUID] = set()
        self._tasks: set[asyncio.Task[None]] = set()
        self._loop_task: asyncio.Task[None] | None = None
        self._unsubscribe: Any = None

    @property
    def running(self) -> bool:
        return self._loop_task is not None

    def status(self) -> SimStatus:
        return SimStatus(
            running=self.running,
            settings=self._settings if self._started_at else None,
            counters=SimCounters(**asdict(self._counters)),
            started_at=self._started_at,
        )

    async def start(self, settings: SimSettings) -> SimStatus:
        await self.stop()
        async with self._sessionmaker() as db:
            self._people = list((await db.scalars(_PEOPLE)).all())
        if not self._people:
            raise NothingToSimulate
        self._settings = settings
        self._counters = Counters()
        self._started_at = datetime.now(UTC)
        self._unsubscribe = self._sink.subscribe(self._on_alert)
        self._loop_task = asyncio.create_task(self._run(), name="simulator")
        log.info("sim.started", people=len(self._people), **settings.model_dump())
        return self.status()

    async def stop(self) -> SimStatus:
        if self._loop_task is None:
            return self.status()
        if self._unsubscribe is not None:
            self._unsubscribe()
            self._unsubscribe = None
        tasks = [self._loop_task, *self._tasks]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._loop_task = None
        self._tasks.clear()
        self._confirming.clear()
        await self._forget_sessions()
        log.info("sim.stopped", **asdict(self._counters))
        return self.status()

    async def close(self) -> None:
        await self.stop()
        await self._http.aclose()

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        next_post = loop.time()
        next_check = loop.time()
        while True:
            now = loop.time()
            while next_post <= now:
                self._spawn(self._post())
                next_post += self._rng.expovariate(self._posts_per_s())
            if next_check <= now:
                next_check = now + CONFIRM_CHECK_S
                try:
                    await self._confirm_due()
                except Exception:
                    log.exception("sim.confirm_check_failed")
            await asyncio.sleep(TICK_S)

    def _posts_per_s(self) -> float:
        return self._settings.posts_per_min / 60

    def _scaled(self, bounds: tuple[float, float]) -> float:
        return self._rng.uniform(*bounds) / self._settings.time_scale

    def _spawn(self, work: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _request_body(self) -> dict[str, Any]:
        need = self._rng.choices(list(NEED_WEIGHTS), weights=list(NEED_WEIGHTS.values()))[0]
        urgency = self._rng.choices(list(URGENCY_WEIGHTS), weights=list(URGENCY_WEIGHTS.values()))[
            0
        ]
        _, city_lon, city_lat = pick_city(self._rng)
        lon, lat = point_near(self._rng, city_lon, city_lat, SPREAD_M)
        return {
            "category": NEEDS[need].category,
            "need": need,
            "urgency": urgency,
            "title": self._rng.choice(TITLES[need]),
            "lon": lon,
            "lat": lat,
            "turnstile_token": TURNSTILE_DUMMY,
        }

    async def _post(self) -> None:
        for _ in range(3):
            author = self._rng.choice(self._people)
            response = await self._call("POST", "/requests", author, json=self._request_body())
            if response.status_code == 201:
                self._counters.posted += 1
                return
            if response.status_code not in (409, 429):
                self._failed("post", response)
                return

    def _on_alert(self, alert: SimulatedAlert) -> None:
        self._counters.alerts += 1
        self._spawn(self._answer(alert))

    async def _answer(self, alert: SimulatedAlert) -> None:
        loop = asyncio.get_running_loop()
        received = loop.time()

        async def at(offset_s: float) -> None:
            await asyncio.sleep(max(0.0, received + offset_s - loop.time()))

        ack = {"ack": alert.payload["ack"]}
        await at(self._scaled(DELIVERED_AFTER_S))
        delivered = await self._call("POST", f"/alerts/{alert.alert_id}/delivered", json=ack)
        if delivered.status_code != 204:
            self._failed("delivered", delivered)
            return
        self._counters.delivered += 1
        if self._rng.random() >= OPEN_ODDS:
            self._counters.ignored += 1
            return

        opened_after = self._scaled(OPENED_AFTER_S)
        await at(opened_after)
        opened = await self._call("POST", f"/alerts/{alert.alert_id}/opened", json=ack)
        if opened.status_code != 204:
            self._failed("opened", opened)
            return
        self._counters.opened += 1
        await self._call("GET", f"/requests/{alert.request_id}", alert.helper_id)

        answer_after = max(opened_after, self._scaled(ANSWER_AFTER_S))
        if self._rng.random() < self._settings.accept_prob:
            await at(answer_after)
            await self._accept(alert)
        elif self._rng.random() < DECLINE_ODDS:
            await at(answer_after)
            path = f"/requests/{alert.request_id}/decline"
            declined = await self._call("POST", path, alert.helper_id)
            if declined.status_code == 204:
                self._counters.declined += 1
            else:
                self._failed("decline", declined)
        else:
            self._counters.ignored += 1

    async def _accept(self, alert: SimulatedAlert) -> None:
        path = f"/requests/{alert.request_id}/accept"
        response = await self._call("POST", path, alert.helper_id)
        if response.status_code == 409:
            self._counters.missed += 1
            return
        if response.status_code != 200:
            self._failed("accept", response)
            return
        self._counters.accepted += 1
        async with self._sessionmaker() as db:
            place = (
                await db.execute(
                    _HELPER_PLACE, {"helper": alert.helper_id, "request": alert.request_id}
                )
            ).first()
        if place is not None:
            self._hub.publish(
                WsSimAccepted(
                    request_id=alert.request_id,
                    helper=Point(lon=place.lon, lat=place.lat),
                    center=Point(lon=place.center_lon, lat=place.center_lat),
                ),
                Audience(point=(place.center_lon, place.center_lat)),
            )

    def _confirm_delay_s(self, request_id: UUID) -> float:
        draw = random.Random(request_id.int).uniform(*CONFIRM_AFTER_S)  # noqa: S311
        return draw / self._settings.time_scale

    async def _confirm_due(self) -> None:
        async with self._sessionmaker() as db:
            rows = (await db.execute(_DUE_CONFIRMS)).all()
        for row in rows:
            if row.id in self._confirming or row.since_s < self._confirm_delay_s(row.id):
                continue
            self._confirming.add(row.id)
            self._spawn(self._confirm(row.id, row.author_id))

    async def _confirm(self, request_id: UUID, author_id: UUID) -> None:
        try:
            confirmed = await self._call("POST", f"/requests/{request_id}/confirm", author_id)
            if confirmed.status_code != 200:
                if confirmed.status_code != 409:
                    self._failed("confirm", confirmed)
                return
            self._counters.confirmed += 1
            for helper in confirmed.json()["helpers"]:
                stars = self._rng.choices(list(STAR_WEIGHTS), weights=list(STAR_WEIGHTS.values()))
                rating = {"helper": helper["nickname"], "stars": stars[0]}
                path = f"/requests/{request_id}/rating"
                rated = await self._call("POST", path, author_id, json=rating)
                if rated.status_code == 204:
                    self._counters.rated += 1
                else:
                    self._failed("rating", rated)
        finally:
            self._confirming.discard(request_id)

    async def _session(self, user_id: UUID) -> str:
        token = self._tokens.get(user_id)
        if token is None:
            async with self._sessionmaker() as db:
                token = await start_session(db, user_id)
                # A worker may be cancelled while its commit is finishing.
                self._session_hashes.add(token_hash(token))
                await db.commit()
            self._tokens[user_id] = token
        return token

    async def _call(
        self, method: str, path: str, as_user: UUID | None = None, **kwargs: Any
    ) -> httpx.Response:
        headers = {}
        if as_user is not None:
            headers["Cookie"] = f"{COOKIE}={await self._session(as_user)}"
        async with self._slots:
            response = await self._http.request(method, path, headers=headers, **kwargs)
        self._http.cookies.clear()
        return response

    def _failed(self, step: str, response: httpx.Response) -> None:
        self._counters.errors += 1
        code = None
        with contextlib.suppress(ValueError, KeyError, TypeError):
            code = response.json()["error"]["code"]
        log.warning("sim.call_failed", step=step, status=response.status_code, code=code)

    async def _forget_sessions(self) -> None:
        if not self._session_hashes:
            return
        async with self._sessionmaker() as db:
            await db.execute(_FORGET_SESSIONS, {"hashes": list(self._session_hashes)})
            await db.commit()
        self._tokens.clear()
        self._session_hashes.clear()
