from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth.deps import Db
from app.errors import ApiError
from app.openapi import errors
from app.queries import PINS_IN_BBOX
from app.schemas.requests import PinCollection

router = APIRouter(tags=["pins"])

MAX_BBOX_DEGREES = 3.0
BBox = tuple[float, float, float, float]


def parse_bbox(
    bbox: Annotated[
        str,
        Query(
            description="west,south,east,north in degrees; at most 3° x 3°.",
            examples=["10.0,36.65,10.45,36.95"],
        ),
    ],
) -> BBox:
    parts = bbox.split(",")
    try:
        west, south, east, north = (float(part) for part in parts)
    except ValueError:
        raise ApiError(
            422, "validation_error", "bbox must be four numbers: west,south,east,north."
        ) from None
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise ApiError(422, "validation_error", "bbox must be west,south,east,north, in order.")
    if east - west > MAX_BBOX_DEGREES or north - south > MAX_BBOX_DEGREES:
        raise ApiError(422, "validation_error", "bbox can be at most 3° x 3°. Zoom in.")
    return west, south, east, north


@router.get("/pins", summary="Live pins in a bounding box (GeoJSON)", responses=errors(422))
async def list_pins(
    bbox: Annotated[BBox, Depends(parse_bbox)],
    db: Db,
    limit: Annotated[int, Query(ge=1, le=2000)] = 2000,
) -> PinCollection:
    west, south, east, north = bbox
    rows = await db.execute(
        PINS_IN_BBOX, {"west": west, "south": south, "east": east, "north": north, "limit": limit}
    )
    return PinCollection.model_validate(
        {
            "features": [
                {
                    "id": row["id"],
                    "geometry": {"coordinates": (row["lon"], row["lat"])},
                    "properties": row,
                }
                for row in rows.mappings()
            ]
        }
    )
