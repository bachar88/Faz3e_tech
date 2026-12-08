import math
import time
from functools import cache
from typing import Final

from limits import RateLimitItem, parse
from limits.aio.storage import MemoryStorage
from limits.aio.strategies import MovingWindowRateLimiter

from app.errors import ApiError

EMAIL_START_PER_EMAIL: Final = "5/hour"
EMAIL_START_PER_IP: Final = "20/hour"
SIGNIN_PER_EMAIL: Final = "10/hour"
SIGNIN_PER_IP: Final = "40/hour"
REQUESTS_PER_DAY: Final = "5/day"
ACCEPTS_PER_HOUR: Final = "30/hour"
MESSAGES_PER_MINUTE: Final = "30/minute"
AI_DRAFTS_PER_HOUR: Final = "20/hour"
AI_CHATS_PER_HOUR: Final = "30/hour"
GEO_SEARCH_PER_MINUTE: Final = "60/minute"


@cache
def _rule(rule: str) -> RateLimitItem:
    return parse(rule)


class RateLimiter:
    def __init__(self) -> None:
        self._limiter = MovingWindowRateLimiter(MemoryStorage())

    async def hit(self, rule: str, namespace: str, key: str) -> None:
        item = _rule(rule)
        if await self._limiter.hit(item, namespace, key):
            return
        stats = await self._limiter.get_window_stats(item, namespace, key)
        retry_after = max(1, math.ceil(stats.reset_time - time.time()))
        raise ApiError(429, "rate_limited", headers={"Retry-After": str(retry_after)})
