"""Community offers and their private one-to-one exchanges."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.auth.deps import CurrentUser, Db, Viewer
from app.errors import ApiError
from app.schemas.offers import InterestInput, MessageInput, OfferInput, RatingInput
from app.store.trust import recompute

router = APIRouter(prefix="/offers", tags=["offers"])

_OFFER = """
SELECT o.*, u.nickname AS owner_nickname FROM offers o
JOIN users u ON u.id = o.owner_id WHERE o.id = :id
"""
_EXCHANGE = """
SELECT x.*, u.nickname AS recipient_nickname FROM offer_exchanges x
JOIN users u ON u.id = x.recipient_id WHERE x.id = :id
"""


def _bad(code: str = "not_allowed") -> ApiError:
    return ApiError(409, code)


async def _offer(db: Db, offer_id: UUID, *, lock: bool = False) -> dict[str, Any]:
    row = (
        (await db.execute(text(_OFFER + (" FOR UPDATE OF o" if lock else "")), {"id": offer_id}))
        .mappings()
        .first()
    )
    if row is None:
        raise ApiError(404, "not_found")
    return dict(row)


async def _exchange(db: Db, exchange_id: UUID, *, lock: bool = False) -> dict[str, Any]:
    row = (
        (
            await db.execute(
                text(_EXCHANGE + (" FOR UPDATE OF x" if lock else "")), {"id": exchange_id}
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise ApiError(404, "not_found")
    return dict(row)


async def _active(db: Db, offer_id: UUID) -> dict[str, Any] | None:
    row = (
        (
            await db.execute(
                text("""
        SELECT x.*, u.nickname AS recipient_nickname FROM offer_exchanges x
        JOIN users u ON u.id = x.recipient_id
        WHERE x.offer_id = :id AND x.status IN ('pending','reserved')
        ORDER BY x.created_at DESC LIMIT 1
    """),
                {"id": offer_id},
            )
        )
        .mappings()
        .first()
    )
    return dict(row) if row else None


async def _view(
    db: Db, offer: dict[str, Any], viewer_id: UUID | None, exchange: dict[str, Any] | None = None
) -> dict[str, Any]:
    owner = viewer_id == offer["owner_id"]
    if exchange is None and viewer_id:
        exchange = await _active(db, offer["id"])
        if exchange is None and not owner:
            row = (
                (
                    await db.execute(
                        text("""
                SELECT x.*, u.nickname AS recipient_nickname FROM offer_exchanges x
                JOIN users u ON u.id = x.recipient_id
                WHERE x.offer_id = :id AND x.recipient_id = :viewer
                ORDER BY x.created_at DESC LIMIT 1
            """),
                        {"id": offer["id"], "viewer": viewer_id},
                    )
                )
                .mappings()
                .first()
            )
            exchange = dict(row) if row else None
    participant = bool(exchange and viewer_id in (offer["owner_id"], exchange["recipient_id"]))
    result = {
        key: offer[key]
        for key in (
            "id",
            "kind",
            "category",
            "title",
            "description",
            "area_label",
            "lat",
            "lon",
            "condition",
            "availability",
            "photo",
            "status",
            "expires_at",
            "created_at",
            "updated_at",
        )
    }
    result.update(owner_nickname=offer["owner_nickname"], mine=owner)
    if owner or participant:
        result["owner_id"] = offer["owner_id"]
    if participant and exchange:
        result["exchange"] = {
            key: exchange[key]
            for key in (
                "id",
                "recipient_id",
                "recipient_nickname",
                "note",
                "status",
                "completion_requested",
                "created_at",
                "updated_at",
            )
        }
        result["exchange"]["mine"] = viewer_id == exchange["recipient_id"]
        ratings = (
            (
                await db.execute(
                    text(
                        "SELECT rater_id, subject_id, stars, comment "
                        "FROM offer_ratings WHERE exchange_id = :id"
                    ),
                    {"id": exchange["id"]},
                )
            )
            .mappings()
            .all()
        )
        result["exchange"]["my_rating"] = next(
            (r.stars for r in ratings if r.rater_id == viewer_id), None
        )
        result["exchange"]["messages"] = [
            dict(row)
            for row in (
                await db.execute(
                    text("""
            SELECT id, sender_id, body, created_at FROM (
              SELECT id, sender_id, body, created_at FROM offer_messages
              WHERE exchange_id = :id ORDER BY id DESC LIMIT 500
            ) recent ORDER BY id
        """),
                    {"id": exchange["id"]},
                )
            )
            .mappings()
            .all()
        ]
    if owner or (participant and exchange and exchange["status"] == "reserved"):
        result["meeting"] = offer["meeting"]
        result["private_lat"] = offer["private_lat"]
        result["private_lon"] = offer["private_lon"]
    return result


def _participant(offer: dict[str, Any], exchange: dict[str, Any], user_id: UUID) -> None:
    if exchange["offer_id"] != offer["id"] or user_id not in (
        offer["owner_id"],
        exchange["recipient_id"],
    ):
        raise ApiError(403, "forbidden")


def _validate_time(body: OfferInput) -> None:
    if not datetime.now(UTC) < body.expires_at < datetime.now(UTC) + timedelta(days=31):
        raise ApiError(422, "validation_error", "Offer expiry must be within 30 days.")
    if body.kind == "time" and not body.availability.strip():
        raise ApiError(422, "validation_error", "Availability is required for time offers.")
    if body.category == "medical" and any(
        word in (body.title + " " + body.description).casefold()
        for word in ("دواء", "أدوية", "medicine", "medication", "médicament")
    ):
        raise ApiError(422, "not_allowed", "Medicines cannot be offered person to person.")


@router.get("")
async def list_offers(
    db: Db,
    viewer: Viewer,
    lat: float = Query(ge=30, le=38),
    lon: float = Query(ge=7, le=12),
    radius_km: float = Query(default=10, ge=0.1, le=50),
) -> list[dict[str, Any]]:
    rows = (
        (
            await db.execute(
                text("""
        SELECT o.*, u.nickname AS owner_nickname FROM offers o JOIN users u ON u.id = o.owner_id
        WHERE o.status = 'available' AND o.expires_at > now() AND u.banned_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM offer_exchanges x WHERE x.offer_id=o.id
                          AND x.status IN ('pending','reserved'))
          AND ST_DWithin(ST_SetSRID(ST_MakePoint(o.lon,o.lat),4326)::geography,
                         ST_SetSRID(ST_MakePoint(:lon,:lat),4326)::geography, :meters)
        ORDER BY o.created_at DESC LIMIT 100
    """),
                {"lon": lon, "lat": lat, "meters": radius_km * 1000},
            )
        )
        .mappings()
        .all()
    )
    return [await _view(db, dict(row), viewer.id if viewer else None) for row in rows]


@router.get("/activity")
async def offer_activity(db: Db, user: CurrentUser) -> list[dict[str, Any]]:
    rows = (
        (
            await db.execute(
                text("""
        SELECT o.*, u.nickname AS owner_nickname, x.id AS exchange_id
        FROM offers o JOIN users u ON u.id = o.owner_id
        LEFT JOIN offer_exchanges x ON x.offer_id = o.id
          AND (o.owner_id = :id OR x.recipient_id = :id)
        WHERE o.owner_id = :id OR x.recipient_id = :id
        ORDER BY COALESCE(x.updated_at,o.updated_at) DESC LIMIT 100
    """),
                {"id": user.id},
            )
        )
        .mappings()
        .all()
    )
    result = []
    for row in rows:
        exchange_id = row["exchange_id"]
        offer = dict(row)
        result.append(
            await _view(
                db, offer, user.id, await _exchange(db, exchange_id) if exchange_id else None
            )
        )
    return result


@router.post("", status_code=201)
async def create_offer(body: OfferInput, db: Db, user: CurrentUser) -> dict[str, Any]:
    _validate_time(body)
    count = await db.scalar(
        text(
            "SELECT count(*) FROM offers WHERE owner_id = :id "
            "AND status IN ('available','reserved') AND expires_at > now()"
        ),
        {"id": user.id},
    )
    if count >= 5:
        raise _bad("too_many_open_requests")
    row = (
        await db.execute(
            text("""
        INSERT INTO offers (owner_id,kind,category,title,description,area_label,
                            lat,lon,private_lat,private_lon,meeting,condition,availability,photo,expires_at)
        VALUES (:owner_id,:kind,:category,:title,:description,:area_label,
                :lat,:lon,:private_lat,:private_lon,:meeting,:condition,:availability,:photo,:expires_at)
        RETURNING id
    """),
            {
                **body.model_dump(),
                "lat": round(body.lat, 2),
                "lon": round(body.lon, 2),
                "private_lat": body.lat,
                "private_lon": body.lon,
                "owner_id": user.id,
            },
        )
    ).one()
    await db.commit()
    return await _view(db, await _offer(db, row.id), user.id)


@router.get("/exchanges/{exchange_id}")
async def exchange_detail(exchange_id: UUID, db: Db, user: CurrentUser) -> dict[str, Any]:
    exchange = await _exchange(db, exchange_id)
    offer = await _offer(db, exchange["offer_id"])
    _participant(offer, exchange, user.id)
    return await _view(db, offer, user.id, exchange)


@router.get("/{offer_id}")
async def offer_detail(offer_id: UUID, db: Db, viewer: Viewer) -> dict[str, Any]:
    offer = await _offer(db, offer_id)
    viewer_id = viewer.id if viewer else None
    if offer["status"] != "available" and viewer_id is None:
        raise ApiError(404, "not_found")
    if offer["status"] != "available" and viewer_id != offer["owner_id"]:
        permitted = await db.scalar(
            text(
                "SELECT 1 FROM offer_exchanges WHERE offer_id = :id "
                "AND recipient_id = :viewer LIMIT 1"
            ),
            {"id": offer_id, "viewer": viewer_id},
        )
        if not permitted:
            raise ApiError(404, "not_found")
    return await _view(db, offer, viewer_id)


@router.patch("/{offer_id}")
async def edit_offer(offer_id: UUID, body: OfferInput, db: Db, user: CurrentUser) -> dict[str, Any]:
    _validate_time(body)
    offer = await _offer(db, offer_id, lock=True)
    if offer["owner_id"] != user.id:
        raise ApiError(403, "forbidden")
    if offer["status"] != "available" or await _active(db, offer_id):
        raise _bad()
    await db.execute(
        text("""
        UPDATE offers SET kind=:kind,category=:category,title=:title,description=:description,
        area_label=:area_label,lat=:lat,lon=:lon,private_lat=:private_lat,
        private_lon=:private_lon,meeting=:meeting,condition=:condition,
        availability=:availability,photo=:photo,expires_at=:expires_at,updated_at=now() WHERE id=:id
    """),
        {
            **body.model_dump(),
            "lat": round(body.lat, 2),
            "lon": round(body.lon, 2),
            "private_lat": body.lat,
            "private_lon": body.lon,
            "id": offer_id,
        },
    )
    await db.commit()
    return await _view(db, await _offer(db, offer_id), user.id)


@router.post("/{offer_id}/interest", status_code=201)
async def ask_for_offer(
    offer_id: UUID, body: InterestInput, db: Db, user: CurrentUser
) -> dict[str, Any]:
    offer = await _offer(db, offer_id, lock=True)
    if offer["owner_id"] == user.id:
        raise _bad("cannot_accept_own")
    if (
        offer["status"] != "available"
        or offer["expires_at"] <= datetime.now(UTC)
        or await _active(db, offer_id)
    ):
        raise _bad("request_taken")
    row = (
        await db.execute(
            text("""
        INSERT INTO offer_exchanges (offer_id,recipient_id,note)
        VALUES (:offer,:recipient,:note) RETURNING id
    """),
            {"offer": offer_id, "recipient": user.id, "note": body.note.strip()},
        )
    ).one()
    await db.commit()
    return await exchange_detail(row.id, db, user)


@router.post("/exchanges/{exchange_id}/actions/{action}")
async def transition(exchange_id: UUID, action: str, db: Db, user: CurrentUser) -> dict[str, Any]:
    exchange = await _exchange(db, exchange_id, lock=True)
    offer = await _offer(db, exchange["offer_id"], lock=True)
    _participant(offer, exchange, user.id)
    owner = user.id == offer["owner_id"]
    status = exchange["status"]
    target: str | None = None
    if action == "accept" and owner and status == "pending":
        target = "reserved"
    elif action == "decline" and owner and status == "pending":
        target = "declined"
    elif action == "withdraw" and not owner and status == "pending":
        target = "withdrawn"
    elif action == "cancel" and status == "reserved":
        target = "cancelled"
    elif action == "handover" and owner and status == "reserved":
        await db.execute(
            text(
                "UPDATE offer_exchanges SET completion_requested=true,updated_at=now() WHERE id=:id"
            ),
            {"id": exchange_id},
        )
    elif (
        action == "complete"
        and not owner
        and status == "reserved"
        and exchange["completion_requested"]
    ):
        target = "completed"
    else:
        raise _bad()
    if target:
        await db.execute(
            text("UPDATE offer_exchanges SET status=:status,updated_at=now() WHERE id=:id"),
            {"status": target, "id": exchange_id},
        )
        if target in ("reserved", "completed"):
            await db.execute(
                text("UPDATE offers SET status=:status,updated_at=now() WHERE id=:id"),
                {"status": target, "id": offer["id"]},
            )
        elif status == "reserved":
            await db.execute(
                text(
                    "UPDATE offers SET status=CASE WHEN expires_at>now() "
                    "THEN 'available' ELSE 'cancelled' END, updated_at=now() WHERE id=:id"
                ),
                {"id": offer["id"]},
            )
    await db.commit()
    if target == "completed":
        await recompute(db, offer["owner_id"])
        await db.commit()
    return await exchange_detail(exchange_id, db, user)


@router.post("/exchanges/{exchange_id}/messages", status_code=201)
async def send_message(
    exchange_id: UUID, body: MessageInput, db: Db, user: CurrentUser
) -> dict[str, Any]:
    exchange = await _exchange(db, exchange_id)
    offer = await _offer(db, exchange["offer_id"])
    _participant(offer, exchange, user.id)
    if exchange["status"] != "reserved":
        raise _bad()
    row = (
        (
            await db.execute(
                text("""
        INSERT INTO offer_messages (exchange_id,sender_id,body) VALUES (:exchange,:sender,:body)
        RETURNING id,sender_id,body,created_at
    """),
                {"exchange": exchange_id, "sender": user.id, "body": body.body.strip()},
            )
        )
        .mappings()
        .one()
    )
    await db.commit()
    return dict(row)


@router.post("/exchanges/{exchange_id}/rating", status_code=201)
async def rate_exchange(
    exchange_id: UUID, body: RatingInput, db: Db, user: CurrentUser
) -> dict[str, Any]:
    exchange = await _exchange(db, exchange_id)
    offer = await _offer(db, exchange["offer_id"])
    _participant(offer, exchange, user.id)
    if exchange["status"] != "completed":
        raise _bad()
    subject = exchange["recipient_id"] if user.id == offer["owner_id"] else offer["owner_id"]
    try:
        await db.execute(
            text("""
            INSERT INTO offer_ratings (exchange_id,rater_id,subject_id,stars,comment)
            VALUES (:exchange,:rater,:subject,:stars,:comment)
        """),
            {
                "exchange": exchange_id,
                "rater": user.id,
                "subject": subject,
                "stars": body.stars,
                "comment": body.comment,
            },
        )
        await recompute(db, subject)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise _bad("already_rated") from exc
    return await exchange_detail(exchange_id, db, user)


@router.post("/{offer_id}/close")
async def close_offer(offer_id: UUID, db: Db, user: CurrentUser) -> dict[str, Any]:
    offer = await _offer(db, offer_id, lock=True)
    if offer["owner_id"] != user.id:
        raise ApiError(403, "forbidden")
    if offer["status"] != "available":
        raise _bad()
    active = await _active(db, offer_id)
    if active:
        await db.execute(
            text("UPDATE offer_exchanges SET status='cancelled',updated_at=now() WHERE id=:id"),
            {"id": active["id"]},
        )
    await db.execute(
        text("UPDATE offers SET status='cancelled',updated_at=now() WHERE id=:id"), {"id": offer_id}
    )
    await db.commit()
    return await _view(db, await _offer(db, offer_id), user.id)


@router.post("/{offer_id}/renew")
async def renew_offer(offer_id: UUID, db: Db, user: CurrentUser) -> dict[str, Any]:
    offer = await _offer(db, offer_id, lock=True)
    if offer["owner_id"] != user.id:
        raise ApiError(403, "forbidden")
    if offer["status"] != "available" or await _active(db, offer_id):
        raise _bad()
    await db.execute(
        text("UPDATE offers SET expires_at=now()+interval '3 days',updated_at=now() WHERE id=:id"),
        {"id": offer_id},
    )
    await db.commit()
    return await _view(db, await _offer(db, offer_id), user.id)
