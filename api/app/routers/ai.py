from collections.abc import AsyncIterator
from typing import Annotated, Final

from fastapi import APIRouter, Depends, Request
from fastapi.sse import EventSourceResponse

from app.ai.client import AiUnavailable, Assistant, ChatStream
from app.auth.deps import CurrentUser, Limiter, get_current_user
from app.errors import ApiError
from app.limits import AI_CHATS_PER_HOUR, AI_DRAFTS_PER_HOUR
from app.openapi import errors
from app.schemas.ai import ChatEvent, ChatIn, Draft, DraftIn

router = APIRouter(
    prefix="/ai",
    tags=["ai"],
    responses=errors(401, 422, 429, 503),
    dependencies=[Depends(get_current_user)],
)

DRAFT_TOO_SLOW: Final = "The AI draft took longer than 3 seconds. Pick the category below."
CHAT_UNAVAILABLE: Final = "The assistant isn't available right now. Try again in a moment."
CHAT_CUT: Final = "The assistant stopped answering. Try again in a moment."


def _assistant(request: Request) -> Assistant:
    assistant: Assistant = request.app.state.assistant
    return assistant


Ai = Annotated[Assistant, Depends(_assistant)]


@router.post("/draft", summary="Draft category, need, urgency and title from free text")
async def ai_draft(body: DraftIn, user: CurrentUser, limiter: Limiter, ai: Ai) -> Draft:
    await limiter.hit(AI_DRAFTS_PER_HOUR, "ai_draft", str(user.id))
    try:
        return await ai.draft(body.text)
    except AiUnavailable as error:
        message = DRAFT_TOO_SLOW if error.reason == "timeout" else None
        raise ApiError(503, "ai_unavailable", message) from error


async def open_chat(body: ChatIn, user: CurrentUser, limiter: Limiter, ai: Ai) -> ChatStream:
    await limiter.hit(AI_CHATS_PER_HOUR, "ai_chat", str(user.id))
    try:
        return await ai.chat(body.messages)
    except AiUnavailable as error:
        raise ApiError(503, "ai_unavailable", CHAT_UNAVAILABLE) from error


@router.post(
    "/chat",
    response_class=EventSourceResponse,
    summary="Ask the assistant (server-sent events)",
)
async def ai_chat(stream: Annotated[ChatStream, Depends(open_chat)]) -> AsyncIterator[ChatEvent]:
    try:
        yield ChatEvent(type="delta", text=stream.first)
        try:
            async for text in stream.rest:
                yield ChatEvent(type="delta", text=text)
        except AiUnavailable:
            yield ChatEvent(type="error", text=CHAT_CUT)
            return
        yield ChatEvent(type="done", text="")
    finally:
        await stream.rest.aclose()
