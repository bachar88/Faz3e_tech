"""Inputs for community offers. The meeting point is never part of the public list."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.domain.catalog import CATEGORIES


class OfferInput(BaseModel):
    kind: Literal["give", "time"]
    category: str
    title: str = Field(min_length=3, max_length=75)
    description: str = Field(min_length=10, max_length=700)
    area_label: str = Field(min_length=2, max_length=120)
    lat: float = Field(ge=30, le=38)
    lon: float = Field(ge=7, le=12)
    meeting: str = Field(min_length=3, max_length=180)
    condition: Literal["new", "good", "used"] = "good"
    availability: str = Field(default="", max_length=160)
    photo: str = Field(default="", max_length=240000)
    expires_at: datetime

    @field_validator("title", "description", "area_label", "meeting")
    @classmethod
    def nonempty_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Text cannot be blank")
        return value

    @field_validator("expires_at")
    @classmethod
    def timezone_required(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("A timezone is required")
        return value

    @field_validator("category")
    @classmethod
    def category_known(cls, value: str) -> str:
        if value not in CATEGORIES:
            raise ValueError("Unknown category")
        return value

    @field_validator("photo")
    @classmethod
    def image_safe(cls, value: str) -> str:
        import re

        if value and not re.fullmatch(
            r"data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+", value
        ):
            raise ValueError("Unsupported image")
        return value


class InterestInput(BaseModel):
    note: str = Field(default="", max_length=180)


class MessageInput(BaseModel):
    body: str = Field(min_length=1, max_length=600)

    @field_validator("body")
    @classmethod
    def message_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Message cannot be blank")
        return value


class RatingInput(BaseModel):
    stars: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=300)
