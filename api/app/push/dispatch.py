import asyncio
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.push.sender import Outcome, Pusher, PushMessage, Subscription

PushStatus = Literal["sent", "simulated", "no_subscription", "failed", "gone"]

CONCURRENCY: Final = 50

_SUBSCRIPTIONS = text("""
SELECT user_id, id, endpoint, p256dh, auth FROM push_subscriptions
WHERE user_id = ANY(CAST(:ids AS uuid[]))
ORDER BY id
""")
_FORGET = text("DELETE FROM push_subscriptions WHERE id = ANY(CAST(:ids AS bigint[]))")
_SEEN_OK = text(
    "UPDATE push_subscriptions SET last_ok_at = now() WHERE id = ANY(CAST(:ids AS bigint[]))"
)


async def load_subscriptions(
    db: AsyncSession, user_ids: Iterable[UUID]
) -> dict[UUID, list[Subscription]]:
    found: dict[UUID, list[Subscription]] = defaultdict(list)
    rows = await db.execute(_SUBSCRIPTIONS, {"ids": list(user_ids)})
    for row in rows:
        found[row.user_id].append(Subscription(row.id, row.endpoint, row.p256dh, row.auth))
    return found


@dataclass
class Delivery:
    status: PushStatus
    ms: int | None
    gone: list[int] = field(default_factory=list)
    ok: list[int] = field(default_factory=list)


def _summarize(subscriptions: Sequence[Subscription], outcomes: Sequence[Outcome]) -> Delivery:
    if not subscriptions:
        return Delivery("no_subscription", None)
    delivery = Delivery("failed", max(outcome.ms for outcome in outcomes))
    for subscription, outcome in zip(subscriptions, outcomes, strict=True):
        if outcome.status == "sent":
            delivery.ok.append(subscription.id)
        elif outcome.status == "gone":
            delivery.gone.append(subscription.id)
    if delivery.ok:
        delivery.status = "sent"
    elif len(delivery.gone) == len(subscriptions):
        delivery.status = "gone"
    return delivery


class Dispatcher:
    def __init__(self, pusher: Pusher) -> None:
        self.pusher = pusher
        self._slots = asyncio.Semaphore(CONCURRENCY)

    async def _send(self, subscription: Subscription, message: PushMessage) -> Outcome:
        async with self._slots:
            return await self.pusher.send(subscription, message)

    async def to_devices(
        self, subscriptions: Sequence[Subscription], message: PushMessage
    ) -> Delivery:
        outcomes = await asyncio.gather(*(self._send(s, message) for s in subscriptions))
        return _summarize(subscriptions, outcomes)

    async def to_users(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        user_ids: Iterable[UUID],
        message: PushMessage,
    ) -> dict[UUID, Delivery]:
        ids = list(user_ids)
        async with sessionmaker() as db:
            subscriptions = await load_subscriptions(db, ids)
        deliveries = await asyncio.gather(
            *(self.to_devices(subscriptions.get(user_id, []), message) for user_id in ids)
        )
        async with sessionmaker() as db:
            await settle(db, deliveries)
            await db.commit()
        return dict(zip(ids, deliveries, strict=True))


async def settle(db: AsyncSession, deliveries: Iterable[Delivery]) -> None:
    gone = [sid for delivery in deliveries for sid in delivery.gone]
    ok = [sid for delivery in deliveries for sid in delivery.ok]
    if gone:
        await db.execute(_FORGET, {"ids": gone})
    if ok:
        await db.execute(_SEEN_OK, {"ids": ok})
