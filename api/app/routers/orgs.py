import asyncio
from uuid import UUID

from fastapi import APIRouter, Depends, Request

from app.auth.deps import (
    CurrentUser,
    Db,
    Events,
    Labeler,
    Matching,
    Turnstile,
    client_ip,
    get_current_user,
)
from app.errors import ApiError
from app.openapi import errors
from app.routers.requests import announce_posted
from app.schemas.orgs import OrgCreate, OrgPublic
from app.schemas.requests import OfficialRequestCreate, RequestPrivate
from app.store import orgs
from app.store import requests as request_store

router = APIRouter(tags=["orgs"])
SIGNED_IN = [Depends(get_current_user)]


def _not_found() -> ApiError:
    return ApiError(404, "not_found", "This organization doesn't exist.")


@router.post(
    "/orgs",
    dependencies=SIGNED_IN,
    status_code=201,
    summary="Register an organization (pending until an admin verifies it)",
    responses=errors(401, 403, 422),
)
async def create_org(body: OrgCreate, user: CurrentUser, db: Db) -> OrgPublic:
    org = await orgs.create(db, user.id, body)
    await db.commit()
    return org


@router.get("/orgs/{org_id}", summary="An organization", responses=errors(404))
async def get_org(org_id: UUID, db: Db) -> OrgPublic:
    org = await orgs.public(db, org_id)
    if org is None:
        raise _not_found()
    return org


@router.post(
    "/orgs/{org_id}/requests",
    dependencies=SIGNED_IN,
    status_code=201,
    summary="Post an official request (owner of a verified organization)",
    responses=errors(400, 401, 403, 404, 422, 429),
)
async def create_official_request(
    org_id: UUID,
    body: OfficialRequestCreate,
    http_request: Request,
    user: CurrentUser,
    db: Db,
    turnstile: Turnstile,
    hub: Events,
    labeler: Labeler,
    matching: Matching,
) -> RequestPrivate:
    human = asyncio.create_task(turnstile.verify(body.turnstile_token, client_ip(http_request)))
    try:
        org = await orgs.lock(db, org_id)
        if org is None:
            raise _not_found()
        if org.owner_id != user.id:
            raise ApiError(403, "forbidden", "Only the organization's owner can post for it.")
        if org.status != "verified":
            raise ApiError(403, "forbidden", "This organization isn't verified yet.")
        if not await human:
            raise ApiError(400, "turnstile_failed")
    finally:
        human.cancel()
    if await orgs.posted_today(db, org_id) >= orgs.OFFICIAL_PER_DAY:
        raise ApiError(
            429,
            "rate_limited",
            f"{org.name} posted {orgs.OFFICIAL_PER_DAY} official requests in the last 24 hours. "
            "Try again later.",
            headers={"Retry-After": "3600"},
        )
    request_id = await request_store.insert_request(
        db,
        request_store.NewRequest(
            author_id=user.id,
            category=body.category,
            need=body.need,
            urgency=body.urgency,
            title=body.title,
            description=body.description,
            lon=body.lon,
            lat=body.lat,
            org_id=org_id,
            capacity=body.capacity,
            blood_groups=body.blood_groups,
        ),
    )
    await db.commit()
    return await announce_posted(db, hub, labeler, matching, request_id, user.id)
