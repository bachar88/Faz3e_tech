from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.auth.deps import AdminUser, Db, Engine, Events, Matching, Metrics, Notices, get_admin
from app.errors import ApiError
from app.observability.snapshot import build_snapshot, histograms, latency_series
from app.openapi import errors
from app.realtime.updates import publish_request
from app.schemas.admin import (
    AdminRequest,
    Histogram,
    LatencySeries,
    MetricsSnapshot,
    Timeline,
    TopQuery,
)
from app.schemas.common import Nickname
from app.schemas.orgs import (
    OrgAdmin,
    OrgPublic,
    OrgStatus,
    ReportAdmin,
    ReportResolve,
    ReportStatus,
)
from app.store import inspector, moderation, orgs, reports
from app.store import requests as request_store
from app.store import trust as trust_store

router = APIRouter(
    prefix="/admin", tags=["admin"], responses=errors(401, 403), dependencies=[Depends(get_admin)]
)


@router.get("/orgs", summary="Organizations, with contact details", responses=errors(422))
async def admin_list_orgs(
    db: Db, status: Annotated[OrgStatus | None, Query()] = None
) -> list[OrgAdmin]:
    return await orgs.for_admin(db, status)


async def _review(db: Db, org_id: UUID, status: OrgStatus, admin: AdminUser) -> OrgPublic:
    org = await orgs.review(db, org_id, status, admin.id)
    if org is None:
        raise ApiError(404, "not_found", "This organization doesn't exist.")
    await db.commit()
    return org


@router.post("/orgs/{org_id}/verify", summary="Verify an organization", responses=errors(404))
async def admin_verify_org(org_id: UUID, db: Db, admin: AdminUser) -> OrgPublic:
    return await _review(db, org_id, "verified", admin)


@router.post("/orgs/{org_id}/reject", summary="Reject an organization", responses=errors(404))
async def admin_reject_org(org_id: UUID, db: Db, admin: AdminUser) -> OrgPublic:
    return await _review(db, org_id, "rejected", admin)


@router.get("/reports", summary="Reports", responses=errors(422))
async def admin_list_reports(
    db: Db, status: Annotated[ReportStatus | None, Query()] = None
) -> list[ReportAdmin]:
    return await reports.for_admin(db, status)


@router.post(
    "/reports/{report_id}/resolve",
    status_code=204,
    summary="Uphold or dismiss a report",
    responses=errors(404, 409, 422),
)
async def admin_resolve_report(
    report_id: int, body: ReportResolve, db: Db, admin: AdminUser
) -> None:
    outcome = await reports.resolve(db, report_id, body.status, admin.id)
    if outcome is None:
        raise ApiError(404, "not_found", "This report doesn't exist.")
    if not isinstance(outcome, reports.Resolved):
        raise ApiError(409, "not_allowed", f"This report was already {outcome}.")
    if body.status == "upheld" and outcome.subject_id is not None:
        await trust_store.recompute(db, outcome.subject_id)
    await db.commit()


@router.post(
    "/users/{nickname}/ban",
    status_code=204,
    summary="Ban a user: every write is refused, and what they had live is taken down",
    responses=errors(404, 409),
)
async def admin_ban_user(
    nickname: Nickname,
    db: Db,
    admin: AdminUser,
    hub: Events,
    notices: Notices,
    matching: Matching,
) -> None:
    if nickname.casefold() == admin.nickname.casefold():
        raise ApiError(409, "not_allowed", "You can't ban yourself.")
    ban = await moderation.ban(db, nickname)
    if ban is None:
        raise ApiError(404, "not_found", "No user has this nickname.")
    await db.commit()
    if any(reopened for _, _, reopened in ban.left):
        matching.signal.set()

    for request_id in ban.cancelled:
        row = await request_store.read_request(db, request_id)
        if row is not None:
            hub.pin_removed(request_id, row.public_point)
        await publish_request(db, hub, request_id)
    for request_id, author_id, reopened in ban.left:
        row = await request_store.read_request(db, request_id)
        if row is None:
            continue
        hub.pin_updated(row.pin())
        await publish_request(db, hub, request_id)
        more = " More helpers nearby will be alerted." if reopened else ""
        notices.notify(
            [author_id],
            request_id,
            "withdrawn",
            f"{ban.nickname} can't come after all. Your request is open again.{more}",
            title=row.pin().title,
        )


@router.get("/metrics", summary="Metrics snapshot")
async def admin_metrics(metrics: Metrics, engine: Engine) -> MetricsSnapshot:
    return await build_snapshot(metrics, engine)


@router.get(
    "/metrics/latency",
    summary="One route's p50 and p95 per 5 s over the last 5 minutes",
    responses=errors(422),
)
async def admin_metrics_latency(
    metrics: Metrics, route: Annotated[str, Query(min_length=3, max_length=200)]
) -> LatencySeries:
    return latency_series(metrics, route)


@router.get("/metrics/histograms", summary="The life of a request as histograms")
async def admin_metrics_histograms(metrics: Metrics) -> list[Histogram]:
    return histograms(metrics)


@router.get("/requests", summary="Recent requests, for the Inspector", responses=errors(422))
async def admin_list_requests(
    db: Db, limit: Annotated[int, Query(ge=1, le=500)] = 50
) -> list[AdminRequest]:
    return await inspector.recent_requests(db, limit)


@router.get(
    "/requests/{request_id}/timeline",
    summary="Every step of a request, its waves and its alerts",
    responses=errors(404),
)
async def admin_request_timeline(request_id: UUID, db: Db) -> Timeline:
    found = await inspector.timeline(db, request_id)
    if found is None:
        raise ApiError(404, "not_found", "This request doesn't exist.")
    return found


@router.get("/db/top-queries", summary="Top 10 statements by total time")
async def admin_top_queries(db: Db) -> list[TopQuery]:
    return await inspector.top_queries(db)
