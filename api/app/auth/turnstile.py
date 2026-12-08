from typing import Final, Protocol

import httpx
import structlog

from app.errors import ApiError

SITEVERIFY_URL: Final = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
ALWAYS_PASSES: Final = "1x0000000000000000000000000000000AA"
ALWAYS_FAILS: Final = "2x0000000000000000000000000000000AA"
log = structlog.get_logger()


class BotCheck(Protocol):
    async def verify(self, token: str, remote_ip: str | None) -> bool: ...


class Turnstile:
    def __init__(self, http: httpx.AsyncClient, secret: str) -> None:
        self._http = http
        self._secret = secret

    async def verify(self, token: str, remote_ip: str | None) -> bool:
        if self._secret == ALWAYS_PASSES:
            return bool(token)
        if self._secret == ALWAYS_FAILS:
            return False
        data = {"secret": self._secret, "response": token}
        if remote_ip:
            data["remoteip"] = remote_ip
        try:
            response = await self._http.post(SITEVERIFY_URL, data=data, timeout=3.0)
            response.raise_for_status()
            return bool(response.json().get("success"))
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("turnstile.unreachable", error_type=type(exc).__name__)
            return False


async def require_human(check: BotCheck, token: str, remote_ip: str | None) -> None:
    if not await check.verify(token, remote_ip):
        raise ApiError(400, "turnstile_failed")
