from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.domain.catalog import TUNISIA_BBOX

_WEST, _SOUTH, _EAST, _NORTH = TUNISIA_BBOX

Nickname = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_]{3,24}$")]
Email = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
    ),
]
Lon = Annotated[float, Field(ge=-180, le=180)]
Lat = Annotated[float, Field(ge=-90, le=90)]
TunisiaLon = Annotated[
    float, Field(ge=_WEST, le=_EAST, description="Inside Tunisia: 7.52 to 11.60")
]
TunisiaLat = Annotated[
    float, Field(ge=_SOUTH, le=_NORTH, description="Inside Tunisia: 30.23 to 37.55")
]
TrustLevel = Annotated[int, Field(ge=1, le=5)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Output(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class Point(BaseModel):
    lon: Lon
    lat: Lat


class Navigation(BaseModel):
    google_maps: str
    waze: str


ErrorCode = Literal[
    "not_authenticated",
    "forbidden",
    "cannot_accept_own",
    "not_found",
    "method_not_allowed",
    "validation_error",
    "request_taken",
    "already_accepted",
    "not_allowed",
    "too_many_open_requests",
    "renew_limit",
    "nickname_taken",
    "rate_limited",
    "turnstile_failed",
    "code_invalid",
    "code_expired",
    "email_taken",
    "bad_credentials",
    "ai_unavailable",
    "internal_error",
    "http_error",
]


class FieldError(BaseModel):
    loc: list[str]
    message: str


class ErrorDetail(Output):
    code: ErrorCode
    message: str = Field(description="Plain words for the person: what happened, what to do.")
    fields: list[FieldError] | None = Field(
        default=None, description="validation_error only: one entry per invalid field."
    )


class ErrorResponse(Output):
    error: ErrorDetail
