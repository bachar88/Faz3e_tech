from fastapi import APIRouter, Depends

from app.auth.deps import CurrentUser, Db, get_current_user
from app.errors import ApiError
from app.openapi import errors
from app.schemas.orgs import ReportCreate
from app.store import reports

router = APIRouter(tags=["reports"], dependencies=[Depends(get_current_user)])

_NOT_FOUND = {
    "request": "This request doesn't exist or was removed.",
    "user": "No user has this nickname.",
    "message": "This message doesn't exist, or isn't in a chat you take part in.",
}


@router.post(
    "/reports",
    status_code=204,
    summary="Report a request, a user or a message",
    responses=errors(401, 403, 404, 422),
)
async def create_report(body: ReportCreate, user: CurrentUser, db: Db) -> None:
    target = await reports.find_target(db, body, user.id)
    if target is None:
        raise ApiError(404, "not_found", _NOT_FOUND[body.target_type])
    if target.subject_id == user.id:
        raise ApiError(422, "validation_error", "You can't report yourself or your own posts.")
    await reports.add(db, user.id, target, body)
    await db.commit()
