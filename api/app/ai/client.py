import asyncio
import time
from collections.abc import AsyncGenerator, AsyncIterator, Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal

import structlog
from openai import APITimeoutError, AsyncOpenAI
from openai.types.chat import ChatCompletionMessageParam

from app.ai.draft import RESPONSE_FORMAT, InvalidDraftError, parse_draft
from app.ai.prompts import CHAT_SYSTEM, DRAFT_SYSTEM
from app.ai.redact import redact
from app.config import AiEndpoint
from app.schemas.ai import ChatMessage, Draft

log = structlog.get_logger()

DRAFT_TIMEOUT_S: Final = 3.0
CHAT_FIRST_WORDS_S: Final = 10.0
CHAT_TOTAL_S: Final = 60.0
DRAFT_MAX_TOKENS: Final = 400
CHAT_MAX_TOKENS: Final = 800

Reason = Literal["timeout", "unavailable", "invalid", "not_configured"]


class AiUnavailable(Exception):  # noqa: N818
    def __init__(self, reason: Reason) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass
class ChatStream:
    first: str
    rest: AsyncGenerator[str]


class Assistant:
    def __init__(
        self,
        endpoint: AiEndpoint,
        *,
        http_client: Any = None,
        draft_timeout_s: float = DRAFT_TIMEOUT_S,
    ) -> None:
        self.provider = endpoint.provider
        self.draft_model = endpoint.draft_model
        self.chat_model = endpoint.chat_model
        self.draft_timeout_s = draft_timeout_s
        self.configured = endpoint.configured
        self._extra: dict[str, Any] = (
            {"include_reasoning": False} if endpoint.provider == "groq" else {}
        )
        self._client = AsyncOpenAI(
            api_key=endpoint.api_key or "not-configured",
            base_url=endpoint.base_url,
            max_retries=0,
            timeout=CHAT_TOTAL_S,
            http_client=http_client,
        )

    async def close(self) -> None:
        await self._client.close()

    def _ready(self) -> None:
        if not self.configured:
            raise AiUnavailable("not_configured")

    async def draft(self, text: str, model: str | None = None) -> Draft:
        self._ready()
        model = model or self.draft_model
        started = time.perf_counter()
        outcome: Reason | Literal["ok"] = "ok"
        try:
            async with asyncio.timeout(self.draft_timeout_s):
                completion = await self._client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": DRAFT_SYSTEM},
                        {"role": "user", "content": redact(text)},
                    ],
                    temperature=0,
                    response_format=RESPONSE_FORMAT,
                    reasoning_effort="low",
                    max_completion_tokens=DRAFT_MAX_TOKENS,
                    extra_body=self._extra,
                    timeout=self.draft_timeout_s,
                )
            answer = completion.choices[0].message.content if completion.choices else None
            return parse_draft(answer)
        except TimeoutError as error:
            outcome = "timeout"
            raise AiUnavailable("timeout") from error
        except InvalidDraftError as error:
            outcome = "invalid"
            raise AiUnavailable("invalid") from error
        except Exception as error:
            outcome = "timeout" if _timed_out(error) else "unavailable"
            raise AiUnavailable(outcome) from error
        finally:
            log.info(
                "ai.draft",
                model=model,
                ms=round((time.perf_counter() - started) * 1000),
                outcome=outcome,
            )

    async def chat(self, messages: Sequence[ChatMessage]) -> ChatStream:
        self._ready()
        started = time.perf_counter()
        history: list[ChatCompletionMessageParam] = [{"role": "system", "content": CHAT_SYSTEM}]
        for message in messages:
            if message.role == "user":
                history.append({"role": "user", "content": redact(message.content)})
            else:
                history.append({"role": "assistant", "content": message.content})
        try:
            async with asyncio.timeout(CHAT_FIRST_WORDS_S):
                stream = await self._client.chat.completions.create(
                    model=self.chat_model,
                    messages=history,
                    temperature=0.3,
                    reasoning_effort="low",
                    max_completion_tokens=CHAT_MAX_TOKENS,
                    extra_body=self._extra,
                    stream=True,
                )
                chunks = _texts(stream)
                first = await anext(chunks, None)
        except Exception as error:
            log.info("ai.chat", model=self.chat_model, outcome="unavailable")
            raise AiUnavailable("timeout" if _timed_out(error) else "unavailable") from error
        if first is None:
            log.info("ai.chat", model=self.chat_model, outcome="empty")
            raise AiUnavailable("invalid")
        first_ms = round((time.perf_counter() - started) * 1000)
        return ChatStream(first, self._rest(chunks, stream, started, first_ms))

    async def _rest(
        self, chunks: AsyncIterator[str], stream: Any, started: float, first_ms: int
    ) -> AsyncGenerator[str]:
        outcome = "ok"
        left = CHAT_TOTAL_S - (time.perf_counter() - started)
        deadline = asyncio.get_running_loop().time() + left
        try:
            while True:
                try:
                    async with asyncio.timeout_at(deadline):
                        text = await anext(chunks, None)
                except Exception as error:
                    outcome = "cut"
                    raise AiUnavailable(
                        "timeout" if _timed_out(error) else "unavailable"
                    ) from error
                if text is None:
                    return
                yield text
        finally:
            await stream.close()
            log.info(
                "ai.chat",
                model=self.chat_model,
                first_ms=first_ms,
                ms=round((time.perf_counter() - started) * 1000),
                outcome=outcome,
            )


def _timed_out(error: BaseException) -> bool:
    return isinstance(error, TimeoutError | APITimeoutError)


async def _texts(stream: Any) -> AsyncIterator[str]:
    async for chunk in stream:
        for choice in chunk.choices:
            content = choice.delta.content if choice.delta else None
            if content:
                yield content
