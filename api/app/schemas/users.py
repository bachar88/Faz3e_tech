from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field

from app.domain.catalog import Skill
from app.schemas.common import (
    Email,
    Input,
    Lat,
    Lon,
    Nickname,
    TrustLevel,
    TunisiaLat,
    TunisiaLon,
)
from app.schemas.orgs import OrgMine

Radius = Annotated[int, Field(ge=500, le=20000, description="Metres, 500 to 20,000.")]


class UserPublic(BaseModel):
    nickname: str
    trust_level: TrustLevel
    is_org: bool = Field(description="Owns a verified organization.")


class Zone(BaseModel):
    label: Annotated[str, Field(min_length=1, max_length=40)]
    lon: TunisiaLon
    lat: TunisiaLat
    radius_m: Radius


class HelperSettings(BaseModel):
    available: bool
    skills: list[Skill]
    default_radius_m: int
    zones: list[Zone]


class Me(BaseModel):
    id: UUID
    nickname: str
    email: str | None
    has_password: bool = False
    is_admin: bool
    trust_level: TrustLevel
    confirmed_helps: int
    rating: float
    rating_count: int
    helper: HelperSettings
    push_devices: int = Field(description="Devices subscribed to Web Push.")
    orgs: list[OrgMine] = Field(description="Organizations you registered, with their status.")


class MePatch(Input):
    nickname: Nickname | None = None


class HelperPatch(Input):
    available: bool | None = None
    skills: Annotated[list[Skill], Field(max_length=8)] | None = None
    default_radius_m: Radius | None = None


class ZonesPut(Input):
    zones: Annotated[list[Zone], Field(max_length=2)]


class PositionPut(Input):
    lon: Lon
    lat: Lat


class PushKeys(Input):
    p256dh: Annotated[str, Field(min_length=1, max_length=200)]
    auth: Annotated[str, Field(min_length=1, max_length=100)]


class PushSubscriptionIn(Input):
    endpoint: Annotated[str, Field(pattern=r"^https://", max_length=1000)]
    keys: PushKeys


class PushUnsubscribe(Input):
    endpoint: Annotated[str, Field(max_length=1000)]


class PushPublicKey(BaseModel):
    key: str = Field(description="VAPID public key, base64url, for PushManager.subscribe().")


class GoogleSignIn(Input):
    id_token: Annotated[str, Field(min_length=1, max_length=4096)]


class EmailStart(Input):
    email: Email
    turnstile_token: Annotated[str, Field(min_length=1, max_length=2048)]


Password = Annotated[str, Field(min_length=8, max_length=128)]


class PasswordRegister(Input):
    email: Email
    password: Password
    turnstile_token: Annotated[str, Field(min_length=1, max_length=2048)]


class PasswordLogin(Input):
    email: Email
    password: Annotated[str, Field(min_length=1, max_length=128)]


class PasswordSet(Input):
    password: Password
    current_password: Annotated[str, Field(max_length=128)] | None = None


class EmailVerify(Input):
    email: Email
    code: Annotated[str, Field(pattern=r"^\d{6}$")]
