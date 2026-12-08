import re
import time
from dataclasses import dataclass
from typing import Any, Final, Protocol

import httpx
import structlog
from google.auth import exceptions as google_exceptions
from google.auth import jwt

from app.errors import ApiError

CERTS_URL: Final = "https://www.googleapis.com/oauth2/v1/certs"
ISSUERS: Final = frozenset({"accounts.google.com", "https://accounts.google.com"})
log = structlog.get_logger()


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str | None


class GoogleVerifier(Protocol):
    async def verify(self, id_token: str) -> GoogleIdentity: ...


def _rejected(message: str = "Google sign-in didn't go through. Try again.") -> ApiError:
    return ApiError(401, "not_authenticated", message)


class GoogleTokens:
    def __init__(self, http: httpx.AsyncClient, client_id: str) -> None:
        self._http = http
        self._client_id = client_id
        self._certs: dict[str, str] = {}
        self._certs_until = 0.0

    async def _signing_certs(self) -> dict[str, str]:
        if self._certs and time.monotonic() < self._certs_until:
            return self._certs
        try:
            response = await self._http.get(CERTS_URL, timeout=3.0)
            response.raise_for_status()
            certs: dict[str, str] = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("google.certs_unreachable", error_type=type(exc).__name__)
            raise _rejected("Google can't be reached right now. Try again in a minute.") from exc
        match = re.search(r"max-age=(\d+)", response.headers.get("cache-control", ""))
        self._certs = certs
        self._certs_until = time.monotonic() + (int(match.group(1)) if match else 3600)
        return certs

    async def verify(self, id_token: str) -> GoogleIdentity:
        if not self._client_id:
            raise _rejected("Google sign-in isn't set up on this server yet. Use an email code.")
        certs = await self._signing_certs()
        try:
            claims: dict[str, Any] = jwt.decode(
                id_token, certs=certs, audience=self._client_id, clock_skew_in_seconds=10
            )
        except (ValueError, google_exceptions.GoogleAuthError) as exc:
            log.info("google.token_rejected", error_type=type(exc).__name__)
            raise _rejected() from exc
        if claims.get("iss") not in ISSUERS or not claims.get("sub"):
            raise _rejected()
        email = claims.get("email") if claims.get("email_verified") is True else None
        return GoogleIdentity(sub=str(claims["sub"]), email=str(email).lower() if email else None)
