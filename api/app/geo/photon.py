from typing import Any, Final, Protocol

import httpx
import structlog

from app.domain.catalog import TUNISIA_BBOX
from app.errors import ApiError
from app.geo.cache import TtlCache
from app.schemas.ai import Place

SEARCH_URL: Final = "https://photon.komoot.io/api/"
log = structlog.get_logger()


class PlaceSearch(Protocol):
    async def search(self, query: str, limit: int) -> list[Place]: ...


def _label(properties: dict[str, Any]) -> str:
    parts = [
        properties.get("name"),
        properties.get("district") or properties.get("locality"),
        properties.get("city") or properties.get("county"),
    ]
    seen: list[str] = []
    for part in parts:
        if part and part not in seen:
            seen.append(str(part))
    return ", ".join(seen) or "Unnamed place"


class Photon:
    def __init__(self, http: httpx.AsyncClient, user_agent: str) -> None:
        self._http = http
        self._user_agent = user_agent
        self._cache: TtlCache[tuple[str, int], list[Place]] = TtlCache(5_000, 86_400)

    async def search(self, query: str, limit: int) -> list[Place]:
        key = (" ".join(query.lower().split()), limit)
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        try:
            response = await self._http.get(
                SEARCH_URL,
                params={
                    "q": key[0],
                    "limit": limit,
                    "lang": "fr",
                    "bbox": ",".join(str(value) for value in TUNISIA_BBOX),
                },
                headers={"User-Agent": self._user_agent},
                timeout=2.0,
            )
            response.raise_for_status()
            features = response.json().get("features", [])
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("photon.failed", error_type=type(exc).__name__)
            raise ApiError(
                503, "internal_error", "Place search isn't answering. Move the map by hand."
            ) from exc
        places = [
            Place(
                label=_label(feature.get("properties", {})),
                lon=feature["geometry"]["coordinates"][0],
                lat=feature["geometry"]["coordinates"][1],
            )
            for feature in features
            if feature.get("geometry", {}).get("type") == "Point"
        ]
        self._cache.put(key, places)
        return places
