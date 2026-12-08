from typing import Annotated

from fastapi import Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.auth.google import GoogleVerifier
from app.auth.mailer import Mailer
from app.auth.sessions import COOKIE, set_cookie, user_for_token
from app.auth.turnstile import BotCheck
from app.config import Settings
from app.db import get_engine, get_session
from app.domain.matching import MatchingLoop
from app.errors import ApiError
from app.geo.labeler import AreaLabeler
from app.geo.photon import PlaceSearch
from app.limits import RateLimiter
from app.models import User
from app.observability.metrics import Registry
from app.push.notify import Notifier
from app.realtime.hub import Hub

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

Db = Annotated[AsyncSession, Depends(get_session)]


def get_settings_dep(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


AppSettings = Annotated[Settings, Depends(get_settings_dep)]


async def get_viewer(
    request: Request, response: Response, db: Db, settings: AppSettings
) -> User | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    found = await user_for_token(db, token)
    if found is None:
        return None
    user, refreshed = found
    if refreshed:
        set_cookie(response, token, settings)
    return user


Viewer = Annotated[User | None, Depends(get_viewer)]


async def get_current_user(request: Request, viewer: Viewer) -> User:
    if viewer is None:
        raise ApiError(401, "not_authenticated")
    if viewer.banned_at is not None and request.method not in SAFE_METHODS:
        raise ApiError(403, "forbidden", "This account is suspended. You can still read the map.")
    return viewer


CurrentUser = Annotated[User, Depends(get_current_user)]


async def get_admin(user: CurrentUser) -> User:
    if not user.is_admin:
        raise ApiError(403, "forbidden", "Only admins can do this.")
    return user


AdminUser = Annotated[User, Depends(get_admin)]


def client_ip(request: Request) -> str:
    header: str = request.app.state.settings.client_ip_header
    if header and (forwarded := request.headers.get(header, "").strip()):
        return forwarded
    return request.client.host if request.client else "unknown"


def _limiter(request: Request) -> RateLimiter:
    limiter: RateLimiter = request.app.state.limiter
    return limiter


def _bot_check(request: Request) -> BotCheck:
    check: BotCheck = request.app.state.turnstile
    return check


def _google(request: Request) -> GoogleVerifier:
    google: GoogleVerifier = request.app.state.google
    return google


def _mailer(request: Request) -> Mailer:
    mailer: Mailer = request.app.state.mailer
    return mailer


Limiter = Annotated[RateLimiter, Depends(_limiter)]
Turnstile = Annotated[BotCheck, Depends(_bot_check)]
Google = Annotated[GoogleVerifier, Depends(_google)]
Mail = Annotated[Mailer, Depends(_mailer)]


def _hub(request: Request) -> Hub:
    hub: Hub = request.app.state.hub
    return hub


def _labeler(request: Request) -> AreaLabeler:
    labeler: AreaLabeler = request.app.state.labeler
    return labeler


def _matching(request: Request) -> MatchingLoop:
    matching: MatchingLoop = request.app.state.matching
    return matching


def _notifier(request: Request) -> Notifier:
    notifier: Notifier = request.app.state.notifier
    return notifier


def _metrics(request: Request) -> Registry:
    registry: Registry = request.app.state.metrics
    return registry


def _places(request: Request) -> PlaceSearch:
    places: PlaceSearch = request.app.state.places
    return places


Events = Annotated[Hub, Depends(_hub)]
Labeler = Annotated[AreaLabeler, Depends(_labeler)]
Matching = Annotated[MatchingLoop, Depends(_matching)]
Places = Annotated[PlaceSearch, Depends(_places)]
Notices = Annotated[Notifier, Depends(_notifier)]
Metrics = Annotated[Registry, Depends(_metrics)]
Engine = Annotated[AsyncEngine, Depends(get_engine)]
