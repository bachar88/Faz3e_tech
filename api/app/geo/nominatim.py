import asyncio
import time
from typing import Any, Final, Protocol

import httpx
import structlog

from app.geo.cache import TtlCache

REVERSE_URL: Final = "https://nominatim.openstreetmap.org/reverse"
log = structlog.get_logger()

_PLACE_KEYS: Final = ("neighbourhood", "quarter", "suburb", "village", "town", "city_district")
_TOWN_KEYS: Final = ("city", "town", "municipality", "county", "state")


class ReverseGeocoder(Protocol):
    async def reverse(self, lon: float, lat: float) -> str | None: ...


def area_label(answer: dict[str, Any]) -> str | None:
    address: dict[str, str] = answer.get("address") or {}
    place = next((address[key] for key in _PLACE_KEYS if address.get(key)), None)
    town = next((address[key] for key in _TOWN_KEYS if address.get(key)), None)
    parts = [part for part in (place, town) if part]
    if len(parts) == 2 and parts[0] == parts[1]:
        parts = parts[:1]
    label = ", ".join(parts) or answer.get("name") or None
    return label[:80] if label else None


class Nominatim:
    MIN_INTERVAL_S: Final = 1.0

    def __init__(self, http: httpx.AsyncClient, user_agent: str) -> None:
        self._http = http
        self._user_agent = user_agent
        self._cache: TtlCache[tuple[float, float], str | None] = TtlCache(20_000, 7 * 86_400)
        self._gate = asyncio.Lock()
        self._last = 0.0

    async def reverse(self, lon: float, lat: float) -> str | None:
        key = (round(lon, 3), round(lat, 3))
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        async with self._gate:
            wait = self._last + self.MIN_INTERVAL_S - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                response = await self._http.get(
                    REVERSE_URL,
                    params={
                        "format": "jsonv2",
                        "lat": f"{lat:.5f}",
                        "lon": f"{lon:.5f}",
                        "zoom": 14,
                        "accept-language": "fr",
                    },
                    headers={"User-Agent": self._user_agent},
                    timeout=5.0,
                )
                response.raise_for_status()
                label = area_label(response.json())
            except (httpx.HTTPError, ValueError) as exc:
                log.warning("nominatim.failed", error_type=type(exc).__name__)
                return None
            finally:
                self._last = time.monotonic()
        self._cache.put(key, label)
        return label
