import re
from typing import Final

EMAIL: Final = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_NUMBERISH: Final = re.compile(r"(?:\+|00)?\d(?:[\d .\-]*\d)?")
PHONE_DIGITS: Final = 8


def _phone(match: re.Match[str]) -> str:
    text = match.group(0)
    return "[phone number]" if sum(ch.isdigit() for ch in text) >= PHONE_DIGITS else text


def redact(text: str) -> str:
    return _NUMBERISH.sub(_phone, EMAIL.sub("[email]", text))
