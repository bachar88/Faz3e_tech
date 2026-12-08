from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field

from app.schemas.common import Input, Nickname, Point


class DevLogin(Input):
    nickname: Nickname
    admin: bool = False


class SeedIn(Input):
    helpers: Annotated[int, Field(ge=0, le=20000)] = 5000
    requests: Annotated[int, Field(ge=0, le=5000)] = 300
    replace: bool = Field(
        default=False,
        description="Remove earlier simulated users and their requests first. Real accounts stay.",
    )


class SeedResult(BaseModel):
    helpers: int
    requests: int
    took_ms: float


class SimSettings(Input):
    posts_per_min: Annotated[float, Field(gt=0, le=600)] = 6
    accept_prob: Annotated[float, Field(ge=0, le=1)] = 0.25
    time_scale: Annotated[float, Field(ge=1, le=100)] = 10


class SimCounters(BaseModel):
    posted: int
    alerts: int
    delivered: int
    opened: int
    accepted: int
    missed: int = Field(description="Tried to accept, but the request was already taken.")
    declined: int
    ignored: int
    confirmed: int
    rated: int
    errors: int = Field(description="Calls that failed for another reason; see the API log.")


class SimStatus(BaseModel):
    running: bool
    settings: SimSettings | None
    counters: SimCounters = Field(description="Since the simulation last started.")
    started_at: datetime | None


class Leak(BaseModel):
    where: str = Field(description="The route or WebSocket event that leaked.")
    what: str = Field(description="What leaked, in plain words.")


class PrivacyAudit(BaseModel):
    responses_checked: int
    ws_events_checked: int
    leaks: list[Leak]


class DevExact(BaseModel):
    exact: Point
    public: Point
    radius_m: int
    offset_m: float
