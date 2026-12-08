from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID


@dataclass(frozen=True, slots=True)
class SimulatedAlert:
    alert_id: int
    request_id: UUID
    helper_id: UUID
    payload: dict[str, Any]


class SimulatedSink:
    def __init__(self, keep: int = 1000) -> None:
        self.recent: deque[SimulatedAlert] = deque(maxlen=keep)
        self._subscribers: list[Callable[[SimulatedAlert], None]] = []

    def subscribe(self, callback: Callable[[SimulatedAlert], None]) -> Callable[[], None]:
        self._subscribers.append(callback)
        return lambda: self._subscribers.remove(callback)

    def deliver(self, alert: SimulatedAlert) -> None:
        self.recent.append(alert)
        for callback in list(self._subscribers):
            callback(alert)
