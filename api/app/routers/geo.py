from typing import Annotated

from fastapi import APIRouter, Query, Request

from app.auth.deps import Limiter, Places, client_ip
from app.limits import GEO_SEARCH_PER_MINUTE
from app.openapi import errors
from app.schemas.ai import Place

router = APIRouter(prefix="/geo", tags=["geo"])


@router.get("/search", summary="Search places in Tunisia", responses=errors(422, 429, 503))
async def geo_search(
    q: Annotated[str, Query(min_length=2, max_length=100)],
    request: Request,
    limiter: Limiter,
    places: Places,
    limit: Annotated[int, Query(ge=1, le=10)] = 5,
) -> list[Place]:
    await limiter.hit(GEO_SEARCH_PER_MINUTE, "geo_search_ip", client_ip(request))
    return await places.search(q, limit)
