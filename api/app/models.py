from datetime import datetime
from typing import Any
from uuid import UUID

from geoalchemy2 import Geography, WKBElement
from sqlalchemy import (
    REAL,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    SmallInteger,
    Text,
    false,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, CITEXT, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, MappedColumn, mapped_column


def _point() -> Geography:
    return Geography(geometry_type="POINT", srid=4326, spatial_index=False)


class Base(DeclarativeBase):
    type_annotation_map = {  # noqa: RUF012
        datetime: DateTime(timezone=True),
        str: Text(),
        bool: Boolean(),
        int: Integer(),
        float: REAL(),
    }


def _uuid_pk() -> MappedColumn[UUID]:
    return mapped_column(primary_key=True, server_default=text("gen_random_uuid()"))


class User(Base):
    __tablename__ = "users"

    id: Mapped[UUID] = _uuid_pk()
    nickname: Mapped[str] = mapped_column(CITEXT, unique=True)
    email: Mapped[str | None] = mapped_column(CITEXT, unique=True)
    google_sub: Mapped[str | None] = mapped_column(unique=True)
    password_hash: Mapped[str | None] = mapped_column()
    is_admin: Mapped[bool] = mapped_column(server_default=false())
    is_simulated: Mapped[bool] = mapped_column(server_default=false())
    trust_level: Mapped[int] = mapped_column(SmallInteger, server_default=text("1"))
    confirmed_helps: Mapped[int] = mapped_column(server_default=text("0"))
    rating: Mapped[float] = mapped_column(server_default=text("4.0"))
    alerts_received: Mapped[int] = mapped_column(server_default=text("0"))
    alerts_accepted: Mapped[int] = mapped_column(server_default=text("0"))
    banned_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Session(Base):
    __tablename__ = "sessions"

    token_hash: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]


class EmailCode(Base):
    __tablename__ = "email_codes"

    email: Mapped[str] = mapped_column(CITEXT, primary_key=True)
    code_hash: Mapped[bytes] = mapped_column(LargeBinary)
    attempts: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    expires_at: Mapped[datetime]


class HelperSettings(Base):
    __tablename__ = "helper_settings"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    available: Mapped[bool] = mapped_column(server_default=false())
    skills: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'"))
    default_radius_m: Mapped[int] = mapped_column(server_default=text("5000"))
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now())


class HelperPoint(Base):
    __tablename__ = "helper_points"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str]
    label: Mapped[str | None]
    geog: Mapped[WKBElement] = mapped_column(_point())
    radius_m: Mapped[int]
    expires_at: Mapped[datetime | None]


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    endpoint: Mapped[str] = mapped_column(unique=True)
    p256dh: Mapped[str]
    auth: Mapped[str]
    user_agent: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_ok_at: Mapped[datetime | None]


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[UUID] = _uuid_pk()
    name: Mapped[str]
    kind: Mapped[str]
    city: Mapped[str]
    contact_email: Mapped[str] = mapped_column(CITEXT)
    website: Mapped[str | None]
    status: Mapped[str] = mapped_column(server_default=text("'pending'"))
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    verified_at: Mapped[datetime | None]
    verified_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Request(Base):
    __tablename__ = "requests"

    id: Mapped[UUID] = _uuid_pk()
    author_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    org_id: Mapped[UUID | None] = mapped_column(ForeignKey("organizations.id"))
    is_official: Mapped[bool] = mapped_column(server_default=false())
    category: Mapped[str]
    need: Mapped[str]
    urgency: Mapped[int] = mapped_column(SmallInteger)
    title: Mapped[str]
    description: Mapped[str | None]
    blood_groups: Mapped[list[str] | None] = mapped_column(ARRAY(Text))
    exact_geog: Mapped[WKBElement | None] = mapped_column(_point())
    public_geog: Mapped[WKBElement] = mapped_column(_point())
    public_radius_m: Mapped[int]
    area_label: Mapped[str | None]
    status: Mapped[str] = mapped_column(server_default=text("'open'"))
    capacity: Mapped[int] = mapped_column(SmallInteger, server_default=text("1"))
    accepted_count: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    wave: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    next_wave_at: Mapped[datetime | None]
    renewals: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    expires_at: Mapped[datetime]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    accepted_at: Mapped[datetime | None]
    closed_at: Mapped[datetime | None]


class Assignment(Base):
    __tablename__ = "assignments"

    request_id: Mapped[UUID] = mapped_column(
        ForeignKey("requests.id", ondelete="CASCADE"), primary_key=True
    )
    helper_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    accepted_at: Mapped[datetime] = mapped_column(server_default=func.now())
    withdrawn_at: Mapped[datetime | None]
    confirmed_at: Mapped[datetime | None]


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    request_id: Mapped[UUID] = mapped_column(ForeignKey("requests.id", ondelete="CASCADE"))
    helper_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    wave: Mapped[int] = mapped_column(SmallInteger)
    distance_m: Mapped[int]
    score: Mapped[float]
    score_parts: Mapped[dict[str, Any]] = mapped_column(JSONB)
    sent_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    push_status: Mapped[str | None]
    push_send_ms: Mapped[int | None]
    delivered_at: Mapped[datetime | None]
    opened_at: Mapped[datetime | None]
    response: Mapped[str | None]
    responded_at: Mapped[datetime | None]


class RequestEvent(Base):
    __tablename__ = "request_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    request_id: Mapped[UUID] = mapped_column(ForeignKey("requests.id", ondelete="CASCADE"))
    kind: Mapped[str]
    at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'"))


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    request_id: Mapped[UUID] = mapped_column(ForeignKey("requests.id", ondelete="CASCADE"))
    sender_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Rating(Base):
    __tablename__ = "ratings"

    request_id: Mapped[UUID] = mapped_column(
        ForeignKey("requests.id", ondelete="CASCADE"), primary_key=True
    )
    rater_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    helper_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    stars: Mapped[int] = mapped_column(SmallInteger)
    comment: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Offer(Base):
    __tablename__ = "offers"

    id: Mapped[UUID] = _uuid_pk()
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str]
    category: Mapped[str]
    title: Mapped[str]
    description: Mapped[str]
    area_label: Mapped[str]
    lat: Mapped[float]
    lon: Mapped[float]
    private_lat: Mapped[float]
    private_lon: Mapped[float]
    meeting: Mapped[str]
    condition: Mapped[str] = mapped_column(server_default=text("'good'"))
    availability: Mapped[str] = mapped_column(server_default=text("''"))
    photo: Mapped[str] = mapped_column(server_default=text("''"))
    status: Mapped[str] = mapped_column(server_default=text("'available'"))
    expires_at: Mapped[datetime]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now())


class OfferExchange(Base):
    __tablename__ = "offer_exchanges"

    id: Mapped[UUID] = _uuid_pk()
    offer_id: Mapped[UUID] = mapped_column(ForeignKey("offers.id", ondelete="CASCADE"))
    recipient_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(server_default=text("''"))
    status: Mapped[str] = mapped_column(server_default=text("'pending'"))
    completion_requested: Mapped[bool] = mapped_column(server_default=false())
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now())


class OfferMessage(Base):
    __tablename__ = "offer_messages"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    exchange_id: Mapped[UUID] = mapped_column(ForeignKey("offer_exchanges.id", ondelete="CASCADE"))
    sender_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class OfferRating(Base):
    __tablename__ = "offer_ratings"

    exchange_id: Mapped[UUID] = mapped_column(
        ForeignKey("offer_exchanges.id", ondelete="CASCADE"), primary_key=True
    )
    rater_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    subject_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    stars: Mapped[int] = mapped_column(SmallInteger)
    comment: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Report(Base):
    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    reporter_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    subject_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    target_type: Mapped[str]
    target_id: Mapped[str]
    reason: Mapped[str]
    details: Mapped[str | None]
    status: Mapped[str] = mapped_column(server_default=text("'open'"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    resolved_at: Mapped[datetime | None]
    resolved_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
