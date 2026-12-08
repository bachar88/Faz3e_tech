from fastapi import APIRouter, Request

from app.auth.deps import Db, Metrics
from app.errors import ApiError
from app.openapi import errors
from app.push.ack import ack_valid
from app.schemas.requests import AlertAck
from app.store import alerts as store
from app.store.alerts import AckKind

router = APIRouter(prefix="/alerts", tags=["alerts"], responses=errors(403, 404, 422))


async def _ack(
    request: Request, db: Db, alert_id: int, body: AlertAck, kind: AckKind, metrics: Metrics
) -> None:
    if not ack_valid(request.app.state.settings.session_secret, alert_id, body.ack):
        raise ApiError(403, "forbidden", "This acknowledgement doesn't match the alert.")
    acked = await store.acknowledge(db, alert_id, kind)
    if acked is None:
        raise ApiError(404, "not_found", "This alert doesn't exist any more.")
    await db.commit()
    if kind == "delivered" and acked.first and not acked.simulated:
        metrics.add("alert_to_delivered_ms", acked.since_sent_ms)


@router.post(
    "/{alert_id}/delivered",
    status_code=204,
    summary="The service worker showed the notification",
)
async def alert_delivered(
    alert_id: int, body: AlertAck, request: Request, db: Db, metrics: Metrics
) -> None:
    await _ack(request, db, alert_id, body, "delivered", metrics)


@router.post("/{alert_id}/opened", status_code=204, summary="The notification was clicked")
async def alert_opened(
    alert_id: int, body: AlertAck, request: Request, db: Db, metrics: Metrics
) -> None:
    await _ack(request, db, alert_id, body, "opened", metrics)
