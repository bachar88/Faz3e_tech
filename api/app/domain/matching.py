import asyncio
import contextlib
import time
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Final
from uuid import UUID
from zoneinfo import ZoneInfo

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.domain.catalog import EMERGENCY_NUMBERS, Skill, Urgency, need_spec
from app.domain.lifecycle import ACCEPTED_TIMEOUT
from app.domain.privacy import round_distance_km
from app.observability.metrics import Registry
from app.push.ack import ack_token
from app.push.dispatch import Delivery, Dispatcher, load_subscriptions, settle
from app.push.sender import PushMessage, PushUrgency, Subscription, topic_for
from app.push.sim import SimulatedAlert, SimulatedSink
from app.realtime.hub import Audience, Hub
from app.realtime.updates import publish_request
from app.schemas.common import Point
from app.schemas.requests import AlertForHelper, RequestPublic
from app.schemas.ws import WsAlertCreated, WsNotice, WsWaveSent
from app.store import requests as store
from app.store import waves as db_waves

log = structlog.get_logger()

PASS_EVERY_S: Final = 2.0
TUNIS: Final = ZoneInfo("Africa/Tunis")
PURGE_AFTER_HOUR: Final = 3

MAX_WAVES: Final = 3
RADII_M: Final[dict[Urgency, tuple[int, int, int]]] = {
    3: (3000, 6000, 12000),
    2: (2000, 5000, 10000),
    1: (1500, 4000, 8000),
}
WAVE_SIZE: Final[dict[Urgency, int]] = {3: 8, 2: 5, 1: 3}
WAVE_INTERVAL: Final[dict[Urgency, timedelta]] = {
    3: timedelta(minutes=2),
    2: timedelta(minutes=5),
    1: timedelta(minutes=10),
}

W_PROXIMITY: Final = 0.45
W_SKILL: Final = 0.25
W_TRUST: Final = 0.20
W_RESPONSE: Final = 0.10
BEST_SKILL: Final = 1.0
FITTING_SKILL: Final = 0.6


def wave_size(urgency: Urgency, *, official: bool, capacity: int, accepted: int) -> int:
    size = WAVE_SIZE[urgency]
    return max(size, 3 * (capacity - accepted)) if official else size


@dataclass(frozen=True, slots=True)
class Score:
    proximity: float
    skill: float
    trust: float
    response: float

    @property
    def total(self) -> float:
        return (
            W_PROXIMITY * self.proximity
            + W_SKILL * self.skill
            + W_TRUST * self.trust
            + W_RESPONSE * self.response
        )

    def parts(self) -> dict[str, float]:
        return {
            "proximity": round(self.proximity, 4),
            "skill": round(self.skill, 4),
            "trust": round(self.trust, 4),
            "response": round(self.response, 4),
        }


def score(candidate: db_waves.CandidateRow, fitting: Sequence[Skill], radius_m: int) -> Score:
    if fitting and fitting[0] in candidate.skills:
        skill = BEST_SKILL
    elif any(entry in candidate.skills for entry in fitting):
        skill = FITTING_SKILL
    else:
        skill = 0.0
    return Score(
        proximity=max(0.0, 1 - candidate.distance_m / radius_m),
        skill=skill,
        trust=candidate.trust_level / 5,
        response=(candidate.alerts_accepted + 1) / (candidate.alerts_received + 2),
    )


def choose(
    candidates: Sequence[db_waves.CandidateRow], fitting: Sequence[Skill], radius_m: int, k: int
) -> list[tuple[db_waves.CandidateRow, Score]]:
    scored = [(candidate, score(candidate, fitting, radius_m)) for candidate in candidates]
    scored.sort(key=lambda pair: (-pair[1].total, pair[0].distance_m, str(pair[0].user_id)))
    return scored[:k]


@dataclass
class Wave:
    due: db_waves.Due
    number: int
    radius_m: int
    started: float
    alerts: list[tuple[db_waves.StoredAlert, db_waves.CandidateRow]]
    places: dict[UUID, db_waves.HelperPlace]
    subscriptions: dict[UUID, list[Subscription]]
    request: RequestPublic | None


@dataclass(frozen=True, slots=True)
class WaveResult:
    request_id: UUID
    wave: int
    radius_m: int
    candidates: int
    alerted: list[UUID]
    statuses: dict[UUID, str]


@dataclass
class PassResult:
    expired: list[store.Expired] = field(default_factory=list)
    waves: list[WaveResult] = field(default_factory=list)
    no_helper_yet: list[UUID] = field(default_factory=list)
    purged: store.Purged | None = None


def no_helper_text(due: db_waves.Due) -> str:
    until = due.expires_at.astimezone(TUNIS).strftime("%H:%M")
    text = f"No helper has accepted yet. Your pin stays visible until {until}."
    if due.category == "medical":
        numbers = ", ".join(f"{name} {number}" for name, number in EMERGENCY_NUMBERS[:2])
        text += f" If a life is at risk, call {numbers}."
    return text


class MatchingLoop:
    def __init__(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        hub: Hub,
        dispatcher: Dispatcher,
        sink: SimulatedSink,
        *,
        ack_secret: str,
        dev: bool,
        metrics: Registry | None = None,
    ) -> None:
        self.signal = asyncio.Event()
        self._metrics = metrics or Registry()
        self._sessionmaker = sessionmaker
        self._hub = hub
        self._dispatcher = dispatcher
        self._sink = sink
        self._ack_secret = ack_secret
        self._dev = dev
        self._task: asyncio.Task[None] | None = None
        self._purged_on: date | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="matching-loop")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    async def _run(self) -> None:
        while True:
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self.signal.wait(), PASS_EVERY_S)
            self.signal.clear()
            try:
                await self.run_once()
            except Exception:
                log.exception("matching.pass_failed")

    async def run_once(self, now: datetime | None = None) -> PassResult:
        result = PassResult()
        async with self._sessionmaker() as db:
            result.expired = await store.expire_due(db, ACCEPTED_TIMEOUT)
            await db.commit()
            for expired in result.expired:
                self._hub.pin_removed(expired.id, expired.public_point)
                await publish_request(db, self._hub, expired.id)
        if result.expired:
            log.info("matching.expired", count=len(result.expired))

        await self._waves(result)

        local = (now or datetime.now(TUNIS)).astimezone(TUNIS)
        if local.hour >= PURGE_AFTER_HOUR and self._purged_on != local.date():
            async with self._sessionmaker() as db:
                result.purged = await store.purge(db)
                await db.commit()
            self._purged_on = local.date()
            log.info("matching.purged", **vars(result.purged))
        return result

    async def _waves(self, result: PassResult) -> None:
        planned: list[Wave] = []
        finished: list[db_waves.Due] = []
        counts: dict[UUID, int] = {}
        async with self._sessionmaker() as db:
            for due in await db_waves.claim_due(db):
                if due.wave >= MAX_WAVES:
                    await db_waves.finish(db, due.id)
                    finished.append(due)
                    continue
                wave, found = await self._match(db, due)
                planned.append(wave)
                counts[due.id] = found
            await db.commit()

        sent = await asyncio.gather(*(self._send(wave) for wave in planned))
        for wave, statuses in zip(planned, sent, strict=True):
            result.waves.append(
                WaveResult(
                    request_id=wave.due.id,
                    wave=wave.number,
                    radius_m=wave.radius_m,
                    candidates=counts[wave.due.id],
                    alerted=[candidate.user_id for _, candidate in wave.alerts],
                    statuses=statuses,
                )
            )
        for due in finished:
            await self._tell_no_helper_yet(due)
            result.no_helper_yet.append(due.id)

    async def _match(self, db: AsyncSession, due: db_waves.Due) -> tuple[Wave, int]:
        started = time.perf_counter()
        number = due.wave + 1
        radius_m = RADII_M[due.urgency][number - 1]
        spec = need_spec(due.need)
        size = wave_size(
            due.urgency,
            official=due.is_official,
            capacity=due.capacity,
            accepted=due.accepted_count,
        )
        found = await db_waves.candidates(db, due, radius_m, spec.required_skill)
        query_ms = (time.perf_counter() - started) * 1000
        self._metrics.add("matching_query_ms", query_ms)
        chosen = choose(found, spec.skills, radius_m, size)
        stored = await db_waves.insert_alerts(
            db,
            due.id,
            number,
            [
                db_waves.NewAlert(
                    helper_id=candidate.user_id,
                    distance_m=round(candidate.distance_m),
                    score=round(parts.total, 4),
                    score_parts=parts.parts(),
                )
                for candidate, parts in chosen
            ],
        )
        await db_waves.advance(db, due.id, number, WAVE_INTERVAL[due.urgency])
        await store.record_event(
            db,
            due.id,
            "wave_matched",
            {
                "wave": number,
                "radius_m": radius_m,
                "candidates": len(found),
                "chosen": len(chosen),
                "query_ms": round(query_ms, 1),
            },
        )
        by_helper = {candidate.user_id: candidate for candidate, _ in chosen}
        alerts = [(alert, by_helper[alert.helper_id]) for alert in stored]
        helper_ids = [candidate.user_id for candidate, _ in chosen]
        real = [candidate.user_id for candidate, _ in chosen if not candidate.is_simulated]
        places = await db_waves.helper_places(db, due.id, helper_ids)
        subscriptions = await load_subscriptions(db, real) if real else {}
        views = await store.read_requests(db, [due.id]) if alerts else {}
        request = views[due.id].public() if due.id in views else None
        wave = Wave(due, number, radius_m, started, alerts, places, subscriptions, request)
        return wave, len(found)

    def _payload(self, wave: Wave, alert: db_waves.StoredAlert) -> dict[str, object]:
        place = wave.places.get(alert.helper_id)
        return {
            "type": "alert",
            "alert_id": alert.id,
            "request_id": str(wave.due.id),
            "category": wave.due.category,
            "need": wave.due.need,
            "urgency": wave.due.urgency,
            "title": wave.due.title,
            "area_label": wave.due.area_label,
            "distance_km": round_distance_km(place.public_distance_m) if place else None,
            "ack": ack_token(self._ack_secret, alert.id),
        }

    async def _send(self, wave: Wave) -> dict[UUID, str]:
        message_ttl = int(WAVE_INTERVAL[wave.due.urgency].total_seconds())
        urgency: PushUrgency = "high" if wave.due.urgency == 3 else "normal"
        topic = topic_for(wave.due.id)

        async def deliver(
            alert: db_waves.StoredAlert, candidate: db_waves.CandidateRow
        ) -> tuple[int, Delivery]:
            payload = self._payload(wave, alert)
            if candidate.is_simulated:
                self._sink.deliver(SimulatedAlert(alert.id, wave.due.id, alert.helper_id, payload))
                return alert.id, Delivery("simulated", None)
            message = PushMessage(payload, message_ttl, urgency, topic)
            devices = wave.subscriptions.get(alert.helper_id, [])
            return alert.id, await self._dispatcher.to_devices(devices, message)

        self._publish_alerts(wave)
        sent = await asyncio.gather(
            *(deliver(alert, candidate) for alert, candidate in wave.alerts)
        )
        deliveries = dict(sent)
        duration_ms = round((time.perf_counter() - wave.started) * 1000)
        self._measure(wave, deliveries.values(), duration_ms)
        tally: dict[str, int] = {}
        for delivery in deliveries.values():
            tally[delivery.status] = tally.get(delivery.status, 0) + 1
        async with self._sessionmaker() as db:
            await db_waves.record_push_results(
                db, {alert_id: (d.status, d.ms) for alert_id, d in deliveries.items()}
            )
            await settle(db, list(deliveries.values()))
            await store.record_event(
                db,
                wave.due.id,
                "alerts_sent",
                {"wave": wave.number, "alerted": len(wave.alerts), "ms": duration_ms, **tally},
            )
            await db.commit()

        self._publish_wave(wave)
        log.info(
            "matching.wave_sent",
            request_id=str(wave.due.id),
            wave=wave.number,
            alerted=len(wave.alerts),
            ms=duration_ms,
            **tally,
        )
        return {alert.helper_id: deliveries[alert.id].status for alert, _ in wave.alerts}

    def _measure(self, wave: Wave, deliveries: Iterable[Delivery], duration_ms: int) -> None:
        self._metrics.add("wave_duration_ms", duration_ms)
        for delivery in deliveries:
            if delivery.ms is not None:
                self._metrics.add("push_send_ms", delivery.ms)
        if wave.number == 1 and wave.alerts:
            first = min(alert.sent_at for alert, _ in wave.alerts)
            self._metrics.add(
                "post_to_first_alert_ms", (first - wave.due.created_at).total_seconds() * 1000
            )

    def _publish_wave(self, wave: Wave) -> None:
        public_lon, public_lat = wave.due.public_point
        simulated = [
            wave.places[candidate.user_id].point
            for _, candidate in wave.alerts
            if candidate.is_simulated and candidate.user_id in wave.places
        ]
        self._hub.publish(
            WsWaveSent(
                request_id=wave.due.id,
                category=wave.due.category,
                wave=wave.number,
                radius_m=wave.radius_m,
                alerted=len(wave.alerts),
                center=Point(lon=public_lon, lat=public_lat),
                sim_helpers=[Point(lon=lon, lat=lat) for lon, lat in simulated]
                if self._dev
                else [],
            ),
            Audience(point=wave.due.public_point),
        )

    def _publish_alerts(self, wave: Wave) -> None:
        if wave.request is None:
            return
        for alert, candidate in wave.alerts:
            if candidate.is_simulated:
                continue
            place = wave.places.get(alert.helper_id)
            distance = round_distance_km(place.public_distance_m) if place else None
            self._hub.publish(
                WsAlertCreated(
                    alert=AlertForHelper(
                        alert_id=alert.id,
                        wave=wave.number,
                        distance_km=distance,
                        sent_at=alert.sent_at,
                        request=wave.request.model_copy(update={"distance_km": distance}),
                    )
                ),
                Audience(users=frozenset({alert.helper_id})),
            )

    async def _tell_no_helper_yet(self, due: db_waves.Due) -> None:
        text = no_helper_text(due)
        payload: dict[str, object] = {
            "type": "no_helper_yet",
            "request_id": str(due.id),
            "title": due.title,
            "text": text,
        }
        await self._dispatcher.to_users(
            self._sessionmaker, [due.author_id], PushMessage(payload, 3600, "normal")
        )
        self._hub.publish(
            WsNotice(request_id=due.id, kind="no_helper_yet", message=text),
            Audience(users=frozenset({due.author_id})),
        )
