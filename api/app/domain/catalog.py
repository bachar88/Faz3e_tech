from dataclasses import dataclass
from datetime import timedelta
from typing import Final, Literal, get_args

Category = Literal["transport", "medical", "essentials", "energy"]
Need = Literal[
    "flat_tire",
    "breakdown",
    "blood",
    "wheelchair",
    "medicine",
    "oxygen",
    "water",
    "food",
    "other_essential",
    "power_outage",
    "generator",
]
Skill = Literal[
    "has_car",
    "mechanic",
    "first_aid",
    "health_worker",
    "blood_donor",
    "has_generator",
    "electrician",
    "can_deliver",
]
Icon = Literal["tire", "wheel", "pill", "drop", "oxygen", "bag", "bolt"]
Urgency = Literal[1, 2, 3]
BloodGroup = Literal["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"]

CATEGORIES: Final[tuple[Category, ...]] = get_args(Category)
NEED_IDS: Final[tuple[Need, ...]] = get_args(Need)
SKILLS: Final[tuple[Skill, ...]] = get_args(Skill)
BLOOD_GROUPS: Final[tuple[BloodGroup, ...]] = get_args(BloodGroup)
URGENCIES: Final[tuple[Urgency, ...]] = (1, 2, 3)


@dataclass(frozen=True, slots=True)
class NeedSpec:
    id: Need
    category: Category
    label: str
    icon: Icon
    ttl: timedelta
    skills: tuple[Skill, ...]
    required_skill: Skill | None = None


def _hours(hours: int) -> timedelta:
    return timedelta(hours=hours)


NEEDS: Final[dict[Need, NeedSpec]] = {
    spec.id: spec
    for spec in (
        NeedSpec("flat_tire", "transport", "Flat tire", "tire", _hours(2), ("mechanic", "has_car")),
        NeedSpec(
            "breakdown", "transport", "Car breakdown", "tire", _hours(2), ("mechanic", "has_car")
        ),
        NeedSpec(
            "blood",
            "medical",
            "Blood donation",
            "drop",
            _hours(24),
            ("blood_donor",),
            "blood_donor",
        ),
        NeedSpec(
            "wheelchair", "medical", "Wheelchair", "wheel", _hours(12), ("has_car", "first_aid")
        ),
        NeedSpec("medicine", "medical", "Medicine", "pill", _hours(12), ("can_deliver", "has_car")),
        NeedSpec("oxygen", "medical", "Oxygen", "oxygen", _hours(6), ("health_worker", "has_car")),
        NeedSpec("water", "essentials", "Water", "bag", _hours(12), ("can_deliver", "has_car")),
        NeedSpec("food", "essentials", "Food", "bag", _hours(24), ("can_deliver",)),
        NeedSpec(
            "other_essential", "essentials", "Other necessity", "bag", _hours(24), ("can_deliver",)
        ),
        NeedSpec(
            "power_outage",
            "energy",
            "Power outage",
            "bolt",
            _hours(6),
            ("electrician", "has_generator"),
        ),
        NeedSpec(
            "generator",
            "energy",
            "Generator",
            "bolt",
            _hours(12),
            ("has_generator",),
            "has_generator",
        ),
    )
}

CATEGORY_LABELS: Final[dict[Category, str]] = {
    "transport": "Transport",
    "medical": "Medical",
    "essentials": "Essentials",
    "energy": "Energy",
}

CATEGORY_SHADES: Final[dict[Category, tuple[str, str, str]]] = {
    "transport": ("#A7C9F3", "#3C80D4", "#1B4D96"),
    "medical": ("#F4A9A9", "#DC4F4F", "#9F1D29"),
    "essentials": ("#A9DCB3", "#3C9F57", "#1C6633"),
    "energy": ("#F6D58E", "#E39A1B", "#A3600B"),
}

SKILL_LABELS: Final[dict[Skill, str]] = {
    "has_car": "Has a car",
    "mechanic": "Mechanic",
    "first_aid": "First aid",
    "health_worker": "Health worker",
    "blood_donor": "Blood donor",
    "has_generator": "Has a generator",
    "electrician": "Electrician",
    "can_deliver": "Can deliver",
}

URGENCY_LABELS: Final[dict[Urgency, tuple[str, str]]] = {
    1: ("Can wait", "Can wait a few hours."),
    2: ("Today", "Needed today."),
    3: ("Now", "Needed now."),
}

EMERGENCY_NUMBERS: Final[tuple[tuple[str, str], ...]] = (
    ("SAMU", "190"),
    ("Protection civile", "198"),
    ("Police", "197"),
    ("Garde nationale", "193"),
)

TUNISIA_BBOX: Final[tuple[float, float, float, float]] = (7.52, 30.23, 11.60, 37.55)


def need_spec(need: Need) -> NeedSpec:
    return NEEDS[need]


def needs_in(category: Category) -> tuple[NeedSpec, ...]:
    return tuple(spec for spec in NEEDS.values() if spec.category == category)


def in_tunisia(lon: float, lat: float) -> bool:
    west, south, east, north = TUNISIA_BBOX
    return west <= lon <= east and south <= lat <= north
