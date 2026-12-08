from datetime import timedelta
from typing import Final, Literal, get_args

from app.errors import ApiError

Status = Literal["open", "accepted", "confirmed", "cancelled", "expired"]
STATUSES: Final[tuple[Status, ...]] = get_args(Status)
LIVE: Final[frozenset[Status]] = frozenset({"open", "accepted"})
TERMINAL: Final[frozenset[Status]] = frozenset({"confirmed", "cancelled", "expired"})

TRANSITIONS: Final[frozenset[tuple[Status, Status]]] = frozenset(
    {
        ("open", "accepted"),
        ("open", "cancelled"),
        ("open", "expired"),
        ("accepted", "open"),
        ("accepted", "confirmed"),
        ("accepted", "cancelled"),
        ("accepted", "expired"),
    }
)

EventKind = Literal[
    "posted",
    "pinned",
    "area_labeled",
    "wave_matched",
    "alerts_sent",
    "alert_delivered",
    "alert_opened",
    "accepted",
    "declined",
    "withdrawn",
    "confirmed",
    "rated",
    "renewed",
    "cancelled",
    "expired",
    "purged",
]
EVENT_KINDS: Final[frozenset[str]] = frozenset(get_args(EventKind))

ACCEPTED_TIMEOUT: Final = timedelta(hours=24)
MAX_RENEWALS: Final = 3
MESSAGES_KEPT: Final = timedelta(days=7)
EXACT_POINT_KEPT: Final = timedelta(days=30)


def allowed(current: Status, target: Status) -> bool:
    return (current, target) in TRANSITIONS


def require(current: Status, target: Status) -> None:
    if not allowed(current, target):
        raise ApiError(409, "not_allowed", _not_allowed_message(current, target))


def _not_allowed_message(current: Status, target: Status) -> str:
    if current in TERMINAL:
        return f"This request is already {current}, so it can't change any more."
    verbs = {"cancelled": "cancelled", "open": "reopened", "accepted": "accepted"}
    return f"This request is {current}: it can't be {verbs.get(target, target)} now."
