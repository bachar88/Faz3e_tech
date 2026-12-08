import bisect
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

_NUMBER: Final = re.compile(r"-?\d+\.(\d+)")
MIN_DECIMALS: Final = 3
_WIDEST: Final = 10.0**-MIN_DECIMALS


@dataclass(frozen=True)
class Secret:
    what: str
    point: tuple[float, float] | None = None
    text: str | None = None


@dataclass(frozen=True)
class Leak:
    where: str
    what: str

    def __str__(self) -> str:
        return f"{self.what} appears in {self.where}"


def _numbers(text: str) -> Iterable[tuple[float, int]]:
    for match in _NUMBER.finditer(text):
        decimals = len(match.group(1))
        if decimals >= MIN_DECIMALS:
            yield float(match.group(0)), decimals


def _coordinate_in(numbers: Sequence[tuple[float, int]], value: float) -> bool:
    start = bisect.bisect_left(numbers, (value - _WIDEST, 0))
    for number, decimals in numbers[start:]:
        if number > value + _WIDEST:
            return False
        if abs(number - value) < 10**-decimals:
            return True
    return False


def find_leaks(text: str, secrets: Sequence[Secret], where: str) -> list[Leak]:
    leaks = []
    lowered = text.lower()
    numbers = sorted(_numbers(text))
    for secret in secrets:
        found = False
        if secret.point is not None:
            lon, lat = secret.point
            found = _coordinate_in(numbers, lon) or _coordinate_in(numbers, lat)
        if secret.text is not None and secret.text.lower() in lowered:
            found = True
        if found:
            leaks.append(Leak(where=where, what=secret.what))
    return leaks
