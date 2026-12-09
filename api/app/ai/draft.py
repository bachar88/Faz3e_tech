import math
from typing import Any, Final

import orjson
from openai.types.shared_params import ResponseFormatJSONSchema
from pydantic import ValidationError

from app.domain.catalog import CATEGORIES, NEED_IDS, NEEDS, URGENCIES
from app.schemas.ai import Draft

TITLE_MIN: Final = 3
TITLE_MAX: Final = 80

DRAFT_SCHEMA: Final[dict[str, Any]] = {
    "type": "object",
    "properties": {
        "category": {"type": "string", "enum": list(CATEGORIES)},
        "need": {"type": "string", "enum": list(NEED_IDS)},
        "urgency": {"type": "integer", "enum": list(URGENCIES)},
        "title": {"type": "string"},
        "confidence": {"type": ["number", "string"]},
    },
    "required": ["category", "need", "urgency", "title", "confidence"],
    "additionalProperties": False,
}

RESPONSE_FORMAT: Final[ResponseFormatJSONSchema] = {
    "type": "json_schema",
    "json_schema": {"name": "faz3a_draft", "strict": True, "schema": DRAFT_SCHEMA},
}


class InvalidDraftError(ValueError): ...


def _title(value: object) -> str:
    if not isinstance(value, str):
        raise InvalidDraftError("title is not a string")
    title = " ".join(value.split())
    if len(title) > TITLE_MAX:
        title = title[: TITLE_MAX + 1].rsplit(" ", 1)[0][:TITLE_MAX].rstrip(" ,.;:-")
    if len(title) < TITLE_MIN:
        raise InvalidDraftError("title too short")
    return title


def parse_draft(content: str | None) -> Draft:
    if not content:
        raise InvalidDraftError("empty answer")
    try:
        data = orjson.loads(content)
    except orjson.JSONDecodeError as error:
        raise InvalidDraftError("not JSON") from error
    if not isinstance(data, dict) or set(data) != set(DRAFT_SCHEMA["properties"]):
        raise InvalidDraftError("not the draft object")
    confidence = data["confidence"]
    if isinstance(confidence, str):
        try:
            confidence = float(confidence)
        except ValueError as error:
            raise InvalidDraftError("confidence is not a number") from error
    if isinstance(confidence, bool) or not isinstance(confidence, int | float):
        raise InvalidDraftError("confidence is not a number")
    if not math.isfinite(confidence):
        raise InvalidDraftError("confidence is not finite")
    data["confidence"] = confidence
    try:
        draft = Draft.model_validate({**data, "title": _title(data["title"])}, strict=False)
    except ValidationError as error:
        raise InvalidDraftError("a value outside the catalog") from error
    if isinstance(data["urgency"], bool) or NEEDS[draft.need].category != draft.category:
        raise InvalidDraftError("need not in category")
    return draft
