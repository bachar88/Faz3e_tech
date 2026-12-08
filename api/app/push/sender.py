import re
import time
from dataclasses import dataclass
from typing import Any, Literal, Protocol

import aiohttp
import orjson
import structlog
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush_async

log = structlog.get_logger()

SendStatus = Literal["sent", "failed", "gone"]
PushUrgency = Literal["high", "normal"]


@dataclass(frozen=True, slots=True)
class Subscription:
    id: int
    endpoint: str
    p256dh: str
    auth: str


@dataclass(frozen=True, slots=True)
class PushMessage:
    payload: dict[str, Any]
    ttl_s: int
    urgency: PushUrgency
    topic: str | None = None


@dataclass(frozen=True, slots=True)
class Outcome:
    status: SendStatus
    ms: int


class Pusher(Protocol):
    async def send(self, subscription: Subscription, message: PushMessage) -> Outcome: ...


_SUBJECT = re.compile(r"^(mailto:[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+|https://[^\s<>]+)$")


def subject_valid(subject: str) -> bool:
    return bool(_SUBJECT.match(subject))


def topic_for(request_id: object) -> str:
    return str(request_id).replace("-", "")


class WebPushSender:
    def __init__(self, public_key: str, private_key: str, subject: str) -> None:
        self._vapid = Vapid02.from_string(private_key) if private_key else None
        self.public_key = public_key
        self._subject = subject
        self._session: aiohttp.ClientSession | None = None

    @property
    def configured(self) -> bool:
        return self._vapid is not None and subject_valid(self._subject)

    async def start(self) -> None:
        self._session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10))
        if self._vapid is None:
            log.warning("push.not_configured", hint="run `make vapid` and put the keys in .env")
        elif not subject_valid(self._subject):
            log.warning(
                "push.not_configured", hint="set VAPID_SUBJECT to mailto:<your email> in .env"
            )

    async def close(self) -> None:
        if self._session:
            await self._session.close()

    async def send(self, subscription: Subscription, message: PushMessage) -> Outcome:
        started = time.perf_counter()
        if not self.configured or self._session is None:
            return Outcome("failed", 0)
        headers: dict[str, str | int | float] = {"Urgency": message.urgency}
        if message.topic:
            headers["Topic"] = message.topic
        status: SendStatus = "sent"
        try:
            await webpush_async(
                subscription_info={
                    "endpoint": subscription.endpoint,
                    "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth},
                },
                data=orjson.dumps(message.payload).decode(),
                vapid_private_key=self._vapid,
                vapid_claims={"sub": self._subject},
                ttl=message.ttl_s,
                headers=headers,
                aiohttp_session=self._session,
                timeout=10,
            )
        except WebPushException as exc:
            status = "gone" if exc.status_code in (404, 410) else "failed"
            log.info("push.refused", status=exc.status_code, subscription=subscription.id)
        except Exception as exc:
            status = "failed"
            log.info("push.error", error=type(exc).__name__, subscription=subscription.id)
        return Outcome(status, round((time.perf_counter() - started) * 1000))
