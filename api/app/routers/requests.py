import asyncio
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request

from app.auth.deps import (
    CurrentUser,
    Db,
    Events,
    Labeler,
    Limiter,
    Matching,
    Metrics,
    Notices,
    Turnstile,
    Viewer,
    client_ip,
    get_current_user,
)
from app.domain import lifecycle
from app.domain.catalog import NEEDS
from app.domain.matching import WAVE_INTERVAL
from app.errors import ApiError
from app.limits import ACCEPTS_PER_HOUR, MESSAGES_PER_MINUTE
from app.openapi import errors
from app.push.sender import topic_for
from app.realtime.updates import publish_request
from app.schemas.requests import (
    ConfirmBody,
    Message,
    MessageCreate,
    RatingBody,
    RequestCreate,
    RequestLocation,
    RequestPrivate,
    RequestPublic,
)
from app.store import alerts as alert_store
from app.store import assignments, chat
from app.store import requests as store
from app.store import trust as trust_store

router = APIRouter(prefix="/requests", tags=["requests"])
SIGNED_IN = [Depends(get_current_user)]


def _not_found() -> ApiError:
    return ApiError(404, "not_found", "This request doesn't exist or was removed.")


async def _private_view(
    db: Db, request_id: UUID, user_id: UUID
) -> tuple[store.RequestRow, RequestPrivate]:
    request = await store.read_request(db, request_id, user_id)
    if request is None:
        raise _not_found()
    parts = await store.private_parts(db, [request_id])
    role = parts.role(request, user_id)
    if role is None:
        raise ApiError(403, "forbidden", "Only the author and accepted helpers can see this.")
    return request, parts.view(request, role)


@router.post(
    "",
    dependencies=SIGNED_IN,
    status_code=201,
    summary="Post a request (the author's view comes back)",
    responses=errors(400, 401, 403, 409, 422, 429),
)
async def create_request(
    body: RequestCreate,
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
        standing = await store.lock_author(db, user.id)
        if not await human:
            raise ApiError(400, "turnstile_failed")
    finally:
        human.cancel()
    if standing.live >= store.MAX_LIVE_PER_PERSON:
        raise ApiError(409, "too_many_open_requests")
    if standing.posted_today >= store.MAX_POSTS_PER_DAY:
        raise ApiError(
            429,
            "rate_limited",
            "You posted 5 requests in the last 24 hours. Try again later.",
            headers={"Retry-After": "3600"},
        )
    request_id = await store.insert_request(
        db,
        store.NewRequest(
            author_id=user.id,
            category=body.category,
            need=body.need,
            urgency=body.urgency,
            title=body.title,
            description=body.description,
            lon=body.lon,
            lat=body.lat,
        ),
    )
    return await announce_posted(db, hub, labeler, matching, request_id, user, body.meeting_note)


async def announce_posted(
    db: Db,
    hub: Events,
    labeler: Labeler,
    matching: Matching,
    request_id: UUID,
    user: CurrentUser,
    meeting_note: str | None,
) -> RequestPrivate:
    if meeting_note and (note := meeting_note.strip()):
        await chat.add(db, request_id, user.id, user.nickname, f"بلاصة التلاقي: {note}")
    await db.commit()
    matching.signal.set()
    row, view = await _private_view(db, request_id, user.id)
    hub.pin_created(row.pin())
    await store.record_event(db, request_id, "pinned")
    await db.commit()
    labeler.enqueue(request_id)
    return view


@router.get("/{request_id}", summary="A request, as anyone may see it", responses=errors(404))
async def get_request(request_id: UUID, db: Db, viewer: Viewer) -> RequestPublic:
    request = await store.read_request(db, request_id, viewer.id if viewer else None)
    if request is None:
        raise _not_found()
    return request.public()


@router.get(
    "/{request_id}/location",
    dependencies=SIGNED_IN,
    summary="Exact location and navigation links (author and accepted helpers only)",
    responses=errors(401, 403, 404),
)
async def get_request_location(request_id: UUID, user: CurrentUser, db: Db) -> RequestLocation:
    _, view = await _private_view(db, request_id, user.id)
    if view.exact is None or view.navigation is None:
        raise ApiError(404, "not_found", "The exact location was deleted 30 days after closing.")
    return RequestLocation(exact=view.exact, navigation=view.navigation)


async def _authors_request(db: Db, request_id: UUID, user_id: UUID) -> store.Locked:
    request = await store.lock_request(db, request_id)
    if request is None:
        raise _not_found()
    if request.author_id != user_id:
        raise ApiError(403, "forbidden", "Only the person who posted this request can do that.")
    return request


@router.post(
    "/{request_id}/renew",
    dependencies=SIGNED_IN,
    summary="Renew an open request (at most 3 times)",
    responses=errors(401, 403, 404, 409),
)
async def renew_request(request_id: UUID, user: CurrentUser, db: Db, hub: Events) -> RequestPrivate:
    request = await _authors_request(db, request_id, user.id)
    if request.status != "open":
        raise ApiError(409, "not_allowed", "Only an open request can be renewed.")
    if request.renewals >= lifecycle.MAX_RENEWALS:
        raise ApiError(409, "renew_limit")
    await store.renew(db, request)
    await db.commit()
    row, view = await _private_view(db, request_id, user.id)
    hub.pin_updated(row.pin())
    await publish_request(db, hub, request_id)
    return view


@router.post(
    "/{request_id}/cancel",
    dependencies=SIGNED_IN,
    status_code=204,
    summary="Cancel my request",
    responses=errors(401, 403, 404, 409),
)
async def cancel_request(request_id: UUID, user: CurrentUser, db: Db, hub: Events) -> None:
    request = await _authors_request(db, request_id, user.id)
    lifecycle.require(request.status, "cancelled")
    await store.close(db, request, "cancelled", "cancelled")
    await db.commit()
    row = await store.read_request(db, request_id)
    if row is not None:
        hub.pin_removed(request_id, row.public_point)
    await publish_request(db, hub, request_id)


@router.post(
    "/{request_id}/accept",
    dependencies=SIGNED_IN,
    summary="Accept a request: the exact location comes back",
    responses=errors(401, 403, 404, 409, 429),
)
async def accept_request(
    request_id: UUID,
    user: CurrentUser,
    db: Db,
    hub: Events,
    notices: Notices,
    limiter: Limiter,
    metrics: Metrics,
) -> RequestPrivate:
    await limiter.hit(ACCEPTS_PER_HOUR, "accept", str(user.id))
    request = await store.read_request(db, request_id)
    if request is None:
        raise _not_found()
    if request.author_id == user.id:
        raise ApiError(403, "cannot_accept_own")
    if await assignments.has_accepted(db, request_id, user.id):
        raise ApiError(409, "already_accepted")

    status = await assignments.take_place(db, request_id, user.id)
    if status is None:
        await db.rollback()
        if request.status in lifecycle.TERMINAL:
            raise ApiError(409, "not_allowed", f"This request is already {request.status}.")
        raise ApiError(409, "request_taken")
    if not await assignments.assign(db, request_id, user.id):
        await db.rollback()
        raise ApiError(409, "already_accepted")
    answered = await assignments.answer_alert(db, request_id, user.id)
    undecided = (
        await assignments.undecided_helpers(db, request_id, user.id) if status == "accepted" else []
    )
    alert = {} if answered is None else {"alert_id": answered.alert_id, "wave": answered.wave}
    since_alert = {} if answered is None else {"ms_since_alert": answered.since_sent_ms}
    await store.record_event(
        db,
        request_id,
        "accepted",
        {"helper": user.nickname, "status": status, **alert, **since_alert},
    )
    await db.commit()
    if answered is not None:
        metrics.add("alert_to_accepted_s", answered.since_sent_ms / 1000)

    row, view = await _private_view(db, request_id, user.id)
    hub.pin_updated(row.pin())
    await publish_request(db, hub, request_id)
    title = view.title
    notices.notify(
        [row.author_id],
        request_id,
        "accepted_by",
        f"{user.nickname} is coming to help.",
        title=title,
    )
    notices.notify(
        undecided,
        request_id,
        "taken",
        "Someone else accepted this request a moment ago.",
        title=title,
        ttl_s=int(WAVE_INTERVAL[view.urgency].total_seconds()),
        topic=topic_for(request_id),
    )
    return view


@router.post(
    "/{request_id}/decline",
    dependencies=SIGNED_IN,
    status_code=204,
    summary="Not now: decline an alert",
    description="Only a helper alerted about this request. Declining twice is fine.",
    responses=errors(401, 403, 409),
)
async def decline_request(request_id: UUID, user: CurrentUser, db: Db) -> None:
    result = await alert_store.decline(db, request_id, user.id)
    if result == "not_alerted":
        raise ApiError(403, "forbidden", "You weren't alerted about this request.")
    if result == "declined":
        await db.commit()


@router.post(
    "/{request_id}/withdraw",
    dependencies=SIGNED_IN,
    status_code=204,
    summary="Withdraw after accepting",
    responses=errors(401, 403, 404, 409),
)
async def withdraw_request(
    request_id: UUID, user: CurrentUser, db: Db, hub: Events, notices: Notices, matching: Matching
) -> None:
    locked = await store.lock_request(db, request_id)
    if locked is None:
        raise _not_found()
    if locked.status not in lifecycle.LIVE:
        raise ApiError(409, "not_allowed", f"This request is already {locked.status}.")
    if not await assignments.withdraw(db, request_id, user.id):
        raise ApiError(403, "forbidden", "Only a helper who accepted this request can withdraw.")
    reopened = locked.status == "accepted"
    if reopened:
        lifecycle.require("accepted", "open")
    await assignments.free_place(db, request_id, NEEDS[locked.need].ttl)
    await store.record_event(
        db, request_id, "withdrawn", {"helper": user.nickname, "reopened": reopened}
    )
    await db.commit()
    if reopened:
        matching.signal.set()

    row = await store.read_request(db, request_id)
    if row is None:
        return
    hub.pin_updated(row.pin())
    await publish_request(db, hub, request_id)
    more = " More helpers nearby will be alerted." if reopened else ""
    notices.notify(
        [locked.author_id],
        request_id,
        "withdrawn",
        f"{user.nickname} can't come after all. Your request is open again.{more}",
        title=row.pin().title,
    )


@router.post(
    "/{request_id}/confirm",
    dependencies=SIGNED_IN,
    summary="I got help: confirm the helpers",
    responses=errors(401, 403, 404, 409, 422),
)
async def confirm_request(
    request_id: UUID,
    user: CurrentUser,
    db: Db,
    hub: Events,
    notices: Notices,
    body: ConfirmBody | None = None,
) -> RequestPrivate:
    locked = await _authors_request(db, request_id, user.id)
    lifecycle.require(locked.status, "confirmed")
    active = await assignments.active_helpers(db, request_id)
    chosen = active
    if body is not None and body.helpers:
        wanted = {name.casefold(): name for name in body.helpers}
        chosen = [helper for helper in active if helper.nickname.casefold() in wanted]
        named = {helper.nickname.casefold() for helper in chosen}
        missing = [name for key, name in wanted.items() if key not in named]
        if missing:
            raise ApiError(422, "validation_error", f"{missing[0]} didn't accept this request.")
    await assignments.confirm(db, request_id, chosen)
    await store.close(
        db, locked, "confirmed", "confirmed", {"helpers": [helper.nickname for helper in chosen]}
    )
    for helper in chosen:
        await trust_store.recompute(db, helper.id)
    await db.commit()

    row, view = await _private_view(db, request_id, user.id)
    hub.pin_removed(request_id, row.public_point)
    await publish_request(db, hub, request_id)
    notices.notify(
        [helper.id for helper in chosen],
        request_id,
        "confirmed",
        "Your help was confirmed. Thank you.",
        title=view.title,
    )
    return view


@router.post(
    "/{request_id}/rating",
    dependencies=SIGNED_IN,
    status_code=204,
    summary="Rate a helper on a confirmed request",
    responses=errors(401, 403, 404, 409, 422),
)
async def rate_helper(
    request_id: UUID, body: RatingBody, user: CurrentUser, db: Db, hub: Events
) -> None:
    locked = await _authors_request(db, request_id, user.id)
    if locked.status != "confirmed":
        raise ApiError(
            409, "not_allowed", "You can rate a helper once you've confirmed you got help."
        )
    comment = body.comment.strip() if body.comment else None
    result, helper = await assignments.rate(
        db, request_id, user.id, body.helper, body.stars, comment or None
    )
    if helper is None:
        raise ApiError(
            422, "validation_error", f"{body.helper}'s help wasn't confirmed on this request."
        )
    if result == "already_rated":
        raise ApiError(409, "not_allowed", f"You already rated {helper.nickname} for this request.")
    await store.record_event(
        db, request_id, "rated", {"helper": helper.nickname, "stars": body.stars}
    )
    await trust_store.recompute(db, helper.id)
    await db.commit()
    await publish_request(db, hub, request_id)


async def _chat_member(db: Db, request_id: UUID, user_id: UUID) -> chat.Participation:
    found = await chat.participation(db, request_id, user_id)
    if found is None:
        raise _not_found()
    if not found.takes_part:
        raise ApiError(403, "forbidden", "Only the author and accepted helpers can use this chat.")
    return found


@router.get(
    "/{request_id}/messages",
    dependencies=SIGNED_IN,
    summary="Chat messages (author and accepted helpers), oldest first",
    responses=errors(401, 403, 404),
)
async def list_messages(
    request_id: UUID,
    user: CurrentUser,
    db: Db,
    after: Annotated[
        int | None, Query(ge=0, description="Only messages after this id (to catch up).")
    ] = None,
) -> list[Message]:
    await _chat_member(db, request_id, user.id)
    return await chat.history(db, request_id, user.id, after or 0)


@router.post(
    "/{request_id}/messages",
    dependencies=SIGNED_IN,
    status_code=201,
    summary="Send a chat message",
    responses=errors(401, 403, 404, 409, 422, 429),
)
async def post_message(
    request_id: UUID,
    body: MessageCreate,
    user: CurrentUser,
    db: Db,
    hub: Events,
    limiter: Limiter,
) -> Message:
    await limiter.hit(MESSAGES_PER_MINUTE, "message", str(user.id))
    member = await _chat_member(db, request_id, user.id)
    if member.status not in lifecycle.LIVE:
        raise ApiError(409, "not_allowed", "This request is closed, so its chat is read-only.")
    message = await chat.add(db, request_id, user.id, user.nickname, body.body)
    to = await chat.participants(db, request_id)
    await db.commit()
    hub.message_created(request_id, message, user.id, to)
    return message
