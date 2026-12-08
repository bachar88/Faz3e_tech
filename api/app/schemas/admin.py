from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.requests import RequestPublic
from app.schemas.users import UserPublic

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
PushStatus = Literal["sent", "simulated", "no_subscription", "failed", "gone"]


class AdminRequest(RequestPublic):
    wave: int
    alerted: int
    delivered: int
    post_to_first_alert_ms: float | None


class ScoreParts(BaseModel):
    proximity: float
    skill: float
    trust: float
    response: float


class TimelineEvent(BaseModel):
    kind: EventKind
    at: datetime
    ms_since_posted: float
    data: dict[str, Any]


class TimelineWave(BaseModel):
    wave: int
    radius_m: int
    candidates: int
    chosen: int
    query_ms: float
    sent_at: datetime
    delivered: int
    opened: int
    accepted: int
    declined: int


class TimelineAlert(BaseModel):
    alert_id: int
    wave: int
    helper: UserPublic
    is_simulated: bool
    distance_km: float = Field(description="Rounded to 0.1 km.")
    score: float
    score_parts: ScoreParts
    push_status: PushStatus | None
    push_send_ms: int | None
    sent_at: datetime
    delivered_at: datetime | None
    opened_at: datetime | None
    response: Literal["accepted", "declined"] | None
    responded_at: datetime | None


class Timeline(BaseModel):
    request: AdminRequest
    events: list[TimelineEvent]
    waves: list[TimelineWave]
    alerts: list[TimelineAlert]


class Quantiles(BaseModel):
    count: int
    p50: float | None
    p95: float | None
    p99: float | None


class RouteMetrics(BaseModel):
    route: str = Field(description="Method and path template, e.g. 'GET /pins'.")
    count: int
    errors: int
    p50_ms: float | None
    p95_ms: float | None
    p99_ms: float | None
    rps: float = Field(description="Requests per second over the last 10 s.")


class MetricsSnapshot(BaseModel):
    at: datetime
    uptime_s: float
    rps: float
    pins_live: int
    routes: list[RouteMetrics]
    post_to_first_alert_ms: Quantiles
    alert_to_delivered_ms: Quantiles = Field(description="Real devices only (service worker ack).")
    alert_to_accepted_s: Quantiles
    matching_query_ms: Quantiles
    wave_duration_ms: Quantiles
    push_send_ms: Quantiles
    ws_connections: int
    ws_events_per_s: float
    db_pool_in_use: int
    db_pool_size: int


class TopQuery(BaseModel):
    query: str = Field(description="Normalized by pg_stat_statements: constants become $n.")
    calls: int
    mean_ms: float
    total_ms: float
    rows: int


class LatencyPoint(BaseModel):
    at: datetime = Field(description="Start of the 5 s step.")
    count: int
    p50_ms: float | None
    p95_ms: float | None


class LatencySeries(BaseModel):
    route: str
    step_s: int
    points: list[LatencyPoint] = Field(description="The last 5 minutes, oldest first.")


HistogramMeasure = Literal["post_to_first_alert_ms", "alert_to_delivered_ms", "alert_to_accepted_s"]


class HistogramBin(BaseModel):
    lo: float
    hi: float | None = Field(description="None for the last, open-ended bin.")
    count: int


class Histogram(BaseModel):
    measure: HistogramMeasure
    unit: Literal["ms", "s"]
    count: int = Field(description="Values measured since the API started.")
    bins: list[HistogramBin] = Field(description="Over the last 5,000 values.")
