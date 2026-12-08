import random
import re
from collections.abc import Iterator
from typing import Final

NICKNAME_PATTERN: Final = re.compile(r"^[A-Za-z0-9_]{3,24}$")

ADJECTIVES: Final = (
    "Amber", "Blue", "Bright", "Calm", "Cedar", "Coral", "Desert", "Golden", "Green", "Iron",
    "Jade", "Kind", "Mint", "Night", "Olive", "Quiet", "Red", "Salt", "Sand", "Silver", "Steady",
    "Swift", "Warm", "Wild",
)  # fmt: skip
ANIMALS: Final = (
    "Camel", "Dolphin", "Eagle", "Falcon", "Fennec", "Fox", "Gazelle", "Gecko", "Hawk", "Heron",
    "Ibis", "Jackal", "Lynx", "Oryx", "Owl", "Stork", "Swallow", "Tuna", "Viper", "Wolf",
)  # fmt: skip


def candidates(rng: random.Random, tries: int = 40) -> Iterator[str]:
    base = f"{rng.choice(ADJECTIVES)}{rng.choice(ANIMALS)}"
    yield base
    for attempt in range(tries):
        if attempt and attempt % 10 == 0:
            base = f"{rng.choice(ADJECTIVES)}{rng.choice(ANIMALS)}"
        yield f"{base}{rng.randint(10, 99)}"
