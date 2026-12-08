from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, TypeAdapter

from app.domain.catalog import Category
from app.schemas.admin import MetricsSnapshot
from app.schemas.common import Input, Output, Point
from app.schemas.requests import AlertForHelper, Message, PinPublic, RequestPrivate, RequestPublic


class WsView(Input):
    type: Literal["view"]
    bbox: tuple[float, float, float, float] = Field(description="west, south, east, north")


class WsWatch(Input):
    type: Literal["watch"]
    request_id: UUID | None


class WsMetrics(Input):
    type: Literal["metrics"]
    on: bool


WsClientMessage = Annotated[WsView | WsWatch | WsMetrics, Field(discriminator="type")]


class WsPinCreated(Output):
    type: Literal["pin.created"] = "pin.created"
    pin: PinPublic


class WsPinUpdated(Output):
    type: Literal["pin.updated"] = "pin.updated"
    pin: PinPublic


class WsPinRemoved(Output):
    type: Literal["pin.removed"] = "pin.removed"
    id: UUID


class WsRequestUpdated(Output):
    type: Literal["request.updated"] = "request.updated"
    request: RequestPrivate | RequestPublic


class WsMessageCreated(Output):
    type: Literal["message.created"] = "message.created"
    request_id: UUID
    message: Message


class WsAlertCreated(Output):
    type: Literal["alert.created"] = "alert.created"
    alert: AlertForHelper


class WsWaveSent(Output):
    type: Literal["wave.sent"] = "wave.sent"
    request_id: UUID
    category: Category
    wave: int
    radius_m: int
    alerted: int
    center: Point = Field(description="The public point.")
    sim_helpers: list[Point] = Field(
        description="Dev only: positions of the simulated helpers alerted. Empty in prod."
    )


class WsNotice(Output):
    type: Literal["notice"] = "notice"
    request_id: UUID
    kind: Literal["no_helper_yet", "accepted_by", "withdrawn", "confirmed", "taken"]
    message: str


class WsSimAccepted(Output):
    type: Literal["sim.accepted"] = "sim.accepted"
    request_id: UUID
    helper: Point = Field(description="The simulated helper's position.")
    center: Point = Field(description="The pin's public point.")


class WsMetricsTick(Output):
    type: Literal["metrics.tick"] = "metrics.tick"
    metrics: MetricsSnapshot


WsServerEvent = Annotated[
    WsPinCreated
    | WsPinUpdated
    | WsPinRemoved
    | WsRequestUpdated
    | WsMessageCreated
    | WsAlertCreated
    | WsWaveSent
    | WsNotice
    | WsSimAccepted
    | WsMetricsTick,
    Field(discriminator="type"),
]

client_message_adapter: TypeAdapter[WsClientMessage] = TypeAdapter(WsClientMessage)
server_event_adapter: TypeAdapter[WsServerEvent] = TypeAdapter(WsServerEvent)
