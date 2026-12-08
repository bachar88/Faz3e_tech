import asyncio
import time

import structlog
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import Settings
from app.domain import catalog
from app.schemas.meta import (
    CategoryInfo,
    EmergencyNumber,
    Health,
    Meta,
    NeedInfo,
    Ready,
    SkillInfo,
    UrgencyInfo,
)

router = APIRouter(tags=["meta"])
log = structlog.get_logger()

READY_TIMEOUT_S = 2.0
META_MAX_AGE_S = 3600


@router.get("/healthz", summary="Liveness")
async def healthz() -> Health:
    return Health(ok=True)


@router.get(
    "/readyz",
    summary="Database ping",
    response_model=Ready,
    responses={503: {"model": Ready, "description": "The database did not answer."}},
)
async def readyz(request: Request) -> Ready | JSONResponse:
    engine: AsyncEngine = request.app.state.engine
    try:
        async with asyncio.timeout(READY_TIMEOUT_S), engine.connect() as conn:
            started = time.perf_counter()
            await conn.execute(text("SELECT 1"))
            db_ms = (time.perf_counter() - started) * 1000
    except Exception as exc:
        log.warning("readyz.db_unavailable", error_type=type(exc).__name__)
        return JSONResponse({"ok": False, "db_ms": None}, status_code=503)
    return Ready(ok=True, db_ms=round(db_ms, 2))


def build_meta(settings: Settings) -> Meta:
    categories = [
        CategoryInfo(
            id=category,
            label=catalog.CATEGORY_LABELS[category],
            shades=catalog.CATEGORY_SHADES[category],
            needs=[
                NeedInfo(
                    id=spec.id,
                    label=spec.label,
                    icon=spec.icon,
                    ttl_hours=int(spec.ttl.total_seconds() // 3600),
                    skills=list(spec.skills),
                    required_skill=spec.required_skill,
                )
                for spec in catalog.needs_in(category)
            ],
        )
        for category in catalog.CATEGORIES
    ]
    return Meta(
        categories=categories,
        skills=[SkillInfo(id=skill, label=catalog.SKILL_LABELS[skill]) for skill in catalog.SKILLS],
        urgency=[
            UrgencyInfo(level=level, label=label, description=description)
            for level, (label, description) in catalog.URGENCY_LABELS.items()
        ],
        emergency_numbers=[
            EmergencyNumber(name=name, number=number) for name, number in catalog.EMERGENCY_NUMBERS
        ],
        blood_groups=list(catalog.BLOOD_GROUPS),
        map_style_url=settings.map_style_url,
        tunisia_bbox=catalog.TUNISIA_BBOX,
        dev_tools=settings.is_dev,
    )


@router.get("/meta", summary="Catalog, skills, urgency, emergency numbers and map style")
async def get_meta(request: Request, response: Response) -> Meta:
    response.headers["Cache-Control"] = f"public, max-age={META_MAX_AGE_S}"
    return build_meta(request.app.state.settings)
