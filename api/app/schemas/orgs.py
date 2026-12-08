from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.common import Email, Input

OrgKind = Literal["hospital", "blood_center", "association", "civil_protection", "other"]
OrgStatus = Literal["pending", "verified", "rejected"]
ReportTarget = Literal["request", "user", "message"]
ReportReason = Literal["scam", "abuse", "fake", "dangerous", "other"]
ReportStatus = Literal["open", "upheld", "dismissed"]


class OrgPublic(BaseModel):
    id: UUID
    name: str
    kind: OrgKind
    city: str
    verified: bool


class OrgMine(OrgPublic):
    status: OrgStatus


class OrgCreate(Input):
    name: Annotated[str, Field(min_length=2, max_length=120)]
    kind: OrgKind
    city: Annotated[str, Field(min_length=2, max_length=80)]
    contact_email: Email
    website: Annotated[str, Field(pattern=r"^https?://", max_length=200)] | None = None


class OrgAdmin(OrgPublic):
    status: OrgStatus
    contact_email: str
    website: str | None
    owner: str = Field(description="The owner's nickname.")
    created_at: datetime
    verified_at: datetime | None


class ReportCreate(Input):
    target_type: ReportTarget
    target_id: Annotated[str, Field(min_length=1, max_length=64)] = Field(
        description="A request id, a message id, or a user's nickname."
    )
    reason: ReportReason
    details: Annotated[str, Field(max_length=500)] | None = None


class ReportAdmin(BaseModel):
    id: int
    reporter: str = Field(description="The reporter's nickname.")
    target_type: ReportTarget
    target_id: str = Field(
        description="The request id, the message id, or for a user their current nickname."
    )
    subject: str | None = Field(
        description="Nickname of the user the report is about: the request's author, the "
        "message's sender, or the user reported."
    )
    message: str | None = Field(description="The reported message's text, while the chat is kept.")
    reason: ReportReason
    details: str | None
    status: ReportStatus
    created_at: datetime
    resolved_at: datetime | None


class ReportResolve(Input):
    status: Literal["upheld", "dismissed"]
