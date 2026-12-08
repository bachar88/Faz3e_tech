from fastapi import APIRouter, Request

from app.schemas.users import PushPublicKey

router = APIRouter(tags=["push"])


@router.get("/push/public-key", summary="VAPID public key for PushManager.subscribe()")
async def push_public_key(request: Request) -> PushPublicKey:
    return PushPublicKey(key=request.app.state.settings.vapid_public_key)
