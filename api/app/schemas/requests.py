from datetime import datetime
from typing import Annotated, Literal, Self, get_args
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.domain.catalog import NEEDS, BloodGroup, Category, Need, Urgency
from app.schemas.common import (
    Input,
    Navigation,
    Nickname,
    Output,
    Point,
    TunisiaLat,
    TunisiaLon,
)
from app.schemas.users import UserPublic

RequestStatus = Literal["open", "accepted", "confirmed", "cancelled", "expired"]
MyRole = Literal["author", "helper"]


class PinPublic(BaseModel):
    id: UUID
    category: Category
    need: Need
    urgency: Urgency
    title: str
    is_official: bool
    status: RequestStatus
    lon: float = Field(description="Public point: the rough area's centre, or the org's address.")
    lat: float
    radius_m: int = Field(description="Rough area radius: 300, or 0 for official requests.")
    area_label: str | None = Field(
        description="Neighbourhood name, filled in a moment after posting."
    )
    capacity: int
    accepted_count: int
    created_at: datetime
    expires_at: datetime
    org_name: str | None


class RequestPublic(PinPublic):
    description: str | None
    author: UserPublic
    blood_groups: list[BloodGroup] | None
    distance_km: float | None = Field(
        description="From the public point to your last-seen position, rounded to 0.5 km."
    )


class AssignedHelper(UserPublic):
    accepted_at: datetime
    confirmed_at: datetime | None
    stars: int | None = Field(
        description="The author's rating of this helper. Only the author's view carries it."
    )


class RequestPrivate(RequestPublic):
    exact: Point | None = Field(description="null once the retention purge has run.")
    navigation: Navigation | None
    helpers: list[AssignedHelper]
    my_role: MyRole


class RequestLocation(BaseModel):
    exact: Point
    navigation: Navigation


class PinGeometry(Output):
    type: Literal["Point"] = "Point"
    coordinates: tuple[float, float] = Field(description="[lon, lat] of the public point.")


class PinFeature(Output):
    type: Literal["Feature"] = "Feature"
    id: UUID
    geometry: PinGeometry
    properties: PinPublic


class PinCollection(Output):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[PinFeature]


Title = Annotated[str, Field(min_length=3, max_length=80)]
Description = Annotated[str, Field(max_length=500)]


class RequestCreate(Input):
    category: Category
    need: Need
    urgency: Urgency
    title: Title
    description: Description | None = None
    meeting_note: str | None = Field(
        default=None,
        max_length=180,
        description="Optional first message in the private request chat.",
    )
    lon: TunisiaLon
    lat: TunisiaLat
    turnstile_token: Annotated[str, Field(min_length=1, max_length=2048)]

    @model_validator(mode="after")
    def _need_in_category(self) -> Self:
        if NEEDS[self.need].category != self.category:
            raise ValueError(f"need '{self.need}' is not in category '{self.category}'")
        return self


class OfficialRequestCreate(RequestCreate):
    capacity: Annotated[int, Field(ge=1, le=50)] = 1
    blood_groups: Annotated[list[BloodGroup], Field(min_length=1, max_length=8)] | None = None

    @model_validator(mode="after")
    def _blood_groups_only_for_blood(self) -> Self:
        if self.blood_groups is not None and self.need != "blood":
            raise ValueError("blood_groups only go with need 'blood'")
        if self.blood_groups is not None:
            self.blood_groups = [g for g in get_args(BloodGroup) if g in self.blood_groups]
        return self


class ConfirmBody(Input):
    helpers: Annotated[list[Nickname], Field(min_length=1, max_length=50)] | None = Field(
        default=None, description="Who helped. Default: every active helper."
    )


class RatingBody(Input):
    helper: Nickname
    stars: Annotated[int, Field(ge=1, le=5)]
    comment: Annotated[str, Field(max_length=280)] | None = None


class AlertForHelper(BaseModel):
    alert_id: int
    wave: int
    distance_km: float | None = Field(
        description="From the public point to your closest help zone or position, rounded to "
        "0.5 km. Null if you no longer have any."
    )
    sent_at: datetime
    request: RequestPublic


class MyAlerts(BaseModel):
    alerts: list[AlertForHelper]
    active: list[RequestPrivate] = Field(description="Requests you accepted that are still going.")
    history: list[RequestPublic] = Field(
        default_factory=list,
        description="Recently closed requests you helped with, when requested.",
    )


class AlertAck(Input):
    ack: Annotated[str, Field(min_length=22, max_length=22, description="From the push payload.")]


class Message(BaseModel):
    id: int
    sender: str = Field(description="The sender's nickname.")
    body: str
    created_at: datetime
    mine: bool


class MessageCreate(Input):
    body: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=1000),
        Field(description="1 to 1,000 characters, trimmed."),
    ]
