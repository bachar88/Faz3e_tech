from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = structlog.get_logger()

MESSAGES: dict[str, str] = {
    "not_authenticated": "Sign in to do this.",
    "forbidden": "You can't do this.",
    "cannot_accept_own": "You can't accept your own request.",
    "not_found": "We couldn't find that.",
    "method_not_allowed": "This address doesn't accept that method.",
    "validation_error": "Some fields are missing or invalid.",
    "request_taken": "Someone else accepted this request a moment ago.",
    "already_accepted": "You already accepted this request.",
    "not_allowed": "This request can't change that way now.",
    "too_many_open_requests": "You already have 2 open requests. Close one before posting again.",
    "renew_limit": "This request was already renewed 3 times.",
    "nickname_taken": "That nickname is taken. Try another one.",
    "rate_limited": "Too many tries. Wait a little, then try again.",
    "turnstile_failed": "The bot check failed. Reload the page and try again.",
    "code_invalid": "That code isn't right. Check the email and try again.",
    "code_expired": "That code has expired. Ask for a new one.",
    "email_taken": "This email already has an account. Sign in instead.",
    "bad_credentials": "Wrong email or password.",
    "ai_unavailable": "The AI assistant isn't available right now. Pick the category below.",
    "internal_error": "Something went wrong on our side. Try again in a moment.",
}

_CODE_FOR_STATUS = {
    401: "not_authenticated",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    422: "validation_error",
    429: "rate_limited",
}


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str | None = None,
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(code)
        self.status_code = status_code
        self.code = code
        self.message = message or MESSAGES.get(code, code)
        self.headers = headers


def error_body(code: str, message: str, **extra: Any) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, **extra}}


async def _api_error(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, ApiError):  # pragma: no cover
        raise exc
    return JSONResponse(
        error_body(exc.code, exc.message), status_code=exc.status_code, headers=exc.headers
    )


async def _http_error(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, StarletteHTTPException):  # pragma: no cover
        raise exc
    code = _CODE_FOR_STATUS.get(exc.status_code, "http_error")
    message = MESSAGES.get(code) or str(exc.detail)
    return JSONResponse(error_body(code, message), status_code=exc.status_code, headers=exc.headers)


async def _validation_error(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, RequestValidationError):  # pragma: no cover
        raise exc
    fields = [
        {"loc": [str(part) for part in err.get("loc", ())], "message": err.get("msg", "")}
        for err in exc.errors()
    ]
    first = fields[0] if fields else None
    message = MESSAGES["validation_error"]
    if first:
        where = ".".join(part for part in first["loc"] if part not in ("body", "query", "path"))
        message = f"{where}: {first['message']}" if where else first["message"]
    return JSONResponse(error_body("validation_error", message, fields=fields), status_code=422)


async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
    log.error("unhandled_error", error_type=type(exc).__name__, exc_info=exc)
    return JSONResponse(error_body("internal_error", MESSAGES["internal_error"]), status_code=500)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _api_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(Exception, _unexpected)
