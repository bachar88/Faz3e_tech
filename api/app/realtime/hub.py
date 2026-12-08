from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from uuid import UUID

import structlog
from pydantic import BaseModel

from app.schemas.requests import Message, PinPublic, RequestPrivate, RequestPublic
from app.schemas.ws import (
    WsMessageCreated,
    WsPinCreated,
    WsPinRemoved,
    WsPinUpdated,
    WsRequestUpdated,
)

log = structlog.get_logger()


@dataclass(frozen=True)
class Audience:
    point: tuple[float, float] | None = None
    users: frozenset[UUID] = field(default_factory=frozenset)
    admins: bool = False
    watching: UUID | None = None
    except_users: frozenset[UUID] = field(default_factory=frozenset)
    metrics: bool = False

    @property
    def public(self) -> bool:
        return self.point is not None


Listener = Callable[[str, Audience], None]


class Hub:
    def __init__(self) -> None:
        self._listeners: list[Listener] = []
        self._watchers: Counter[UUID] = Counter()
        self._metrics_on = 0

    def listen(self, listener: Listener) -> Callable[[], None]:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener)

    def watch_started(self, request_id: UUID) -> None:
        self._watchers[request_id] += 1

    def watch_ended(self, request_id: UUID) -> None:
        self._watchers[request_id] -= 1
        if self._watchers[request_id] <= 0:
            del self._watchers[request_id]

    def watchers(self, request_id: UUID) -> int:
        return self._watchers[request_id]

    def watched(self, request_id: UUID) -> bool:
        return self.watchers(request_id) > 0

    def metrics_started(self) -> None:
        self._metrics_on += 1

    def metrics_ended(self) -> None:
        self._metrics_on = max(0, self._metrics_on - 1)

    def metrics_wanted(self) -> bool:
        return self._metrics_on > 0

    def publish(self, event: BaseModel, audience: Audience) -> None:
        text = event.model_dump_json()
        for listener in list(self._listeners):
            try:
                listener(text, audience)
            except Exception:
                log.exception("hub.listener_failed")

    def pin_created(self, pin: PinPublic) -> None:
        self.publish(WsPinCreated(pin=pin), Audience(point=(pin.lon, pin.lat)))

    def pin_updated(self, pin: PinPublic) -> None:
        self.publish(WsPinUpdated(pin=pin), Audience(point=(pin.lon, pin.lat)))

    def pin_removed(self, pin_id: UUID, public_point: tuple[float, float]) -> None:
        self.publish(WsPinRemoved(id=pin_id), Audience(point=public_point))

    def request_updated(
        self, public: RequestPublic, private: Mapping[UUID, RequestPrivate]
    ) -> None:
        for user_id, view in private.items():
            self.publish(
                WsRequestUpdated(request=view),
                Audience(watching=public.id, users=frozenset({user_id})),
            )
        self.publish(
            WsRequestUpdated(request=public),
            Audience(watching=public.id, except_users=frozenset(private)),
        )

    def message_created(
        self, request_id: UUID, message: Message, sender_id: UUID, to: frozenset[UUID]
    ) -> None:
        for user_id in to:
            copy = message.model_copy(update={"mine": user_id == sender_id})
            self.publish(
                WsMessageCreated(request_id=request_id, message=copy),
                Audience(users=frozenset({user_id})),
            )
