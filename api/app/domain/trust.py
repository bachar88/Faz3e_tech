from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final

PRIOR_RATING: Final = 4.0
PRIOR_WEIGHT: Final = 5
PAIR_CAP: Final = 2
REPORT_CAP: Final = 2
_EPSILON: Final = 1e-9


@dataclass(frozen=True, slots=True)
class Requirement:
    level: int
    helps: int
    people: int
    rating: float


REQUIREMENTS: Final[tuple[Requirement, ...]] = (
    Requirement(level=5, helps=40, people=25, rating=4.5),
    Requirement(level=4, helps=15, people=10, rating=4.3),
    Requirement(level=3, helps=5, people=4, rating=4.0),
    Requirement(level=2, helps=1, people=1, rating=0.0),
)


@dataclass(frozen=True, slots=True)
class Standing:
    confirmed_helps: int
    distinct_people: int
    rating: float
    upheld_report: bool


def bayesian_rating(star_sum: int, ratings: int) -> float:
    return (PRIOR_WEIGHT * PRIOR_RATING + star_sum) / (PRIOR_WEIGHT + ratings)


def capped_helps(helps_per_person: Iterable[int]) -> tuple[int, int]:
    counts = [count for count in helps_per_person if count > 0]
    return sum(min(count, PAIR_CAP) for count in counts), len(counts)


def standing(
    helps_per_person: Iterable[int], star_sum: int, ratings: int, upheld: bool
) -> Standing:
    helps, people = capped_helps(helps_per_person)
    return Standing(helps, people, bayesian_rating(star_sum, ratings), upheld)


def level(of: Standing) -> int:
    earned = next(
        (
            need.level
            for need in REQUIREMENTS
            if of.confirmed_helps >= need.helps
            and of.distinct_people >= need.people
            and of.rating + _EPSILON >= need.rating
        ),
        1,
    )
    return min(earned, REPORT_CAP) if of.upheld_report else earned
