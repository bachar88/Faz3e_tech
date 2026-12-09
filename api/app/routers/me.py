from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError

from app.auth import passwords
from app.auth.accounts import load_me
from app.auth.deps import CurrentUser, Db, get_current_user
from app.domain.privacy import round_distance_km
from app.errors import ApiError
from app.models import User
from app.openapi import errors
from app.schemas.requests import AlertForHelper, MyAlerts, RequestPrivate, RequestStatus
from app.schemas.users import (
    HelperPatch,
    Me,
    MePatch,
    PasswordSet,
    PositionPut,
    PushSubscriptionIn,
    PushUnsubscribe,
    ZonesPut,
)
from app.store import alerts as alert_store
from app.store import helpers
from app.store import requests as store

router = APIRouter(
    prefix="/me",
    tags=["me"],
    dependencies=[Depends(get_current_user)],
    responses=errors(401, 403),
)


@router.get("", summary="Me")
async def get_me(user: CurrentUser, db: Db) -> Me:
    return await load_me(db, user)


@router.patch("", summary="Change my nickname", responses=errors(409, 422))
async def patch_me(body: MePatch, user: CurrentUser, db: Db) -> Me:
    if body.nickname is not None and body.nickname != user.nickname:
        try:
            await db.execute(update(User).where(User.id == user.id).values(nickname=body.nickname))
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            raise ApiError(409, "nickname_taken") from exc
        await db.refresh(user)
    return await load_me(db, user)


@router.put(
    "/password",
    status_code=204,
    summary="Set or change my password",
    responses=errors(401, 422),
)
async def put_password(body: PasswordSet, user: CurrentUser, db: Db) -> None:
    if user.password_hash is not None and not await passwords.verify_async(
        body.current_password or "", user.password_hash
    ):
        raise ApiError(401, "bad_credentials", "The current password isn't right.")
    hashed = await passwords.hash_async(body.password)
    await db.execute(update(User).where(User.id == user.id).values(password_hash=hashed))
    await db.commit()


@router.put("/helper", summary="Helper settings: available, skills, radius", responses=errors(422))
async def put_helper(body: HelperPatch, user: CurrentUser, db: Db) -> Me:
    await helpers.update_settings(
        db,
        user.id,
        available=body.available,
        skills=body.skills,
        default_radius_m=body.default_radius_m,
    )
    await db.commit()
    return await load_me(db, user)


@router.put("/zones", summary="Replace my help zones (at most 2)", responses=errors(422))
async def put_zones(body: ZonesPut, user: CurrentUser, db: Db) -> Me:
    await helpers.replace_zones(db, user.id, body.zones)
    await db.commit()
    return await load_me(db, user)


@router.put(
    "/position",
    status_code=204,
    summary="Report my last-seen position (kept 2 hours)",
    description="Ignored when the last report is under 2 minutes old and under 200 m away.",
    responses=errors(422),
)
async def put_position(body: PositionPut, user: CurrentUser, db: Db) -> None:
    if await helpers.report_position(db, user.id, body.lon, body.lat):
        await db.commit()


@router.post(
    "/push", status_code=204, summary="Subscribe this device to Web Push", responses=errors(422)
)
async def subscribe_push(
    body: PushSubscriptionIn, user: CurrentUser, db: Db, request: Request
) -> None:
    await helpers.subscribe(
        db,
        user.id,
        body.endpoint,
        body.keys.p256dh,
        body.keys.auth,
        request.headers.get("user-agent"),
    )
    await db.commit()


@router.delete(
    "/push", status_code=204, summary="Unsubscribe a device from Web Push", responses=errors(422)
)
async def unsubscribe_push(body: PushUnsubscribe, user: CurrentUser, db: Db) -> None:
    await helpers.unsubscribe(db, user.id, body.endpoint)
    await db.commit()


@router.get("/requests", summary="My requests, newest first", responses=errors(422))
async def my_requests(
    user: CurrentUser,
    db: Db,
    status: Annotated[RequestStatus | None, Query()] = None,
) -> list[RequestPrivate]:
    mine = await store.read_authored(db, user.id, status)
    parts = await store.private_parts(db, [request.id for request in mine])
    return [parts.view(request, "author") for request in mine]


@router.get("/alerts", summary="Alerts I received, and requests I accepted")
async def my_alerts(user: CurrentUser, db: Db, include_history: bool = False) -> MyAlerts:
    waiting = await alert_store.inbox(db, user.id)
    active_ids = await alert_store.active_requests(db, user.id)
    closed_ids = await alert_store.closed_requests(db, user.id) if include_history else []
    views = await store.read_requests(
        db, [row.request_id for row in waiting] + active_ids + closed_ids, viewer=user.id
    )
    alerts = []
    for row in waiting:
        distance = (
            None if row.public_distance_m is None else round_distance_km(row.public_distance_m)
        )
        public = views[row.request_id].public().model_copy(update={"distance_km": distance})
        alerts.append(
            AlertForHelper(
                alert_id=row.alert_id,
                wave=row.wave,
                distance_km=distance,
                sent_at=row.sent_at,
                request=public,
            )
        )
    accepted = [views[request_id] for request_id in active_ids if request_id in views]
    parts = await store.private_parts(db, [request.id for request in accepted])
    return MyAlerts(
        alerts=alerts,
        active=[parts.view(request, "helper") for request in accepted],
        history=[views[id_].public() for id_ in closed_ids if id_ in views],
    )
