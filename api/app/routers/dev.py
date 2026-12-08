from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncEngine

from app.auth.accounts import create_user, load_me
from app.auth.deps import AppSettings, Db
from app.auth.sessions import set_cookie, start_session
from app.db import get_engine
from app.dev.audit import run_audit
from app.dev.seed import remove_simulated, seed
from app.dev.simulator import NothingToSimulate, Simulator
from app.errors import ApiError
from app.models import User
from app.openapi import errors
from app.queries import TRUNCATE_ALL
from app.schemas.common import Point
from app.schemas.dev import (
    DevExact,
    DevLogin,
    PrivacyAudit,
    SeedIn,
    SeedResult,
    SimSettings,
    SimStatus,
)
from app.schemas.users import Me

router = APIRouter(prefix="/dev", tags=["dev"])


def _simulator(request: Request) -> Simulator:
    simulator: Simulator = request.app.state.simulator
    return simulator


Sim = Annotated[Simulator, Depends(_simulator)]


@router.post("/login-as", summary="Sign in as any nickname (persona switcher)")
async def dev_login_as(body: DevLogin, response: Response, db: Db, settings: AppSettings) -> Me:
    user = await db.scalar(select(User).where(User.nickname == body.nickname))
    if user is None:
        user = await create_user(db, nickname=body.nickname, is_admin=body.admin)
    elif body.admin and not user.is_admin:
        await db.execute(update(User).where(User.id == user.id).values(is_admin=True))
        await db.refresh(user)
    token = await start_session(db, user.id)
    await db.commit()
    set_cookie(response, token, settings)
    return await load_me(db, user)


Engine = Annotated[AsyncEngine, Depends(get_engine)]


@router.post("/seed", summary="Create simulated helpers and requests")
async def dev_seed(body: SeedIn, engine: Engine) -> SeedResult:
    async with engine.begin() as conn:
        if body.replace:
            await remove_simulated(conn)
        counts = await seed(conn, helpers=body.helpers, requests=body.requests)
    return SeedResult(helpers=counts.helpers, requests=counts.requests, took_ms=counts.took_ms)


@router.post("/sim/start", summary="Start the simulation", responses=errors(409, 422))
async def dev_sim_start(body: SimSettings, simulator: Sim) -> SimStatus:
    try:
        return await simulator.start(body)
    except NothingToSimulate:
        raise ApiError(
            409, "not_allowed", "There are no simulated people yet. Seed the city first."
        ) from None


@router.post("/sim/stop", summary="Stop the simulation")
async def dev_sim_stop(simulator: Sim) -> SimStatus:
    return await simulator.stop()


@router.get("/sim/status", summary="Simulation status and counters")
async def dev_sim_status(simulator: Sim) -> SimStatus:
    return simulator.status()


@router.post("/privacy-audit", summary="Run the privacy check")
async def dev_privacy_audit(request: Request) -> PrivacyAudit:
    state = request.app.state
    return await run_audit(request.app, state.sessionmaker, state.audit_recorder)


_EXACT = text("""
SELECT ST_X(r.exact_geog::geometry) AS lon, ST_Y(r.exact_geog::geometry) AS lat,
       ST_X(r.public_geog::geometry) AS public_lon, ST_Y(r.public_geog::geometry) AS public_lat,
       r.public_radius_m, ST_Distance(r.exact_geog, r.public_geog) AS offset_m
FROM requests r JOIN users u ON u.id = r.author_id
WHERE r.id = :id AND u.is_simulated AND r.exact_geog IS NOT NULL
""")


@router.get(
    "/requests/{request_id}/exact",
    summary="Exact vs public point of a simulated request (Privacy screen)",
    responses=errors(404),
)
async def dev_request_exact(request_id: UUID, db: Db) -> DevExact:
    row = (await db.execute(_EXACT, {"id": request_id})).first()
    if row is None:
        raise ApiError(404, "not_found", "No simulated request with this id.")
    return DevExact(
        exact=Point(lon=row.lon, lat=row.lat),
        public=Point(lon=row.public_lon, lat=row.public_lat),
        radius_m=row.public_radius_m,
        offset_m=round(row.offset_m, 1),
    )


@router.post("/reset", status_code=204, summary="Empty every table (dev database only)")
async def dev_reset(engine: Engine) -> None:
    async with engine.begin() as conn:
        await conn.execute(TRUNCATE_ALL)
