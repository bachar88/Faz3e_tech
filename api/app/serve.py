"""One origin for the app and the API, for hosts without a custom domain.

The citizen app (web/, Arabic) is served from `/`, the admin console from `/admin/` and the
API from `/api`, so the session cookie, the CSRF header and the WebSocket all stay
same-origin (no third-party cookies). Without a WEB_DIR, the admin console stays at `/`.
Run with: uvicorn app.serve:app
"""

import os
from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.responses import RedirectResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Receive, Scope, Send

from app.main import create_app

API_PREFIX = "/api"
ADMIN_PREFIX = "/admin"


class SpaFiles(StaticFiles):
    """Static files that fall back to index.html, for client-side routes."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            if "." in path.rsplit("/", 1)[-1]:
                return Response("Not found", status_code=404)
        else:
            if response.status_code != 404:
                if path in ("", ".", "index.html", "sw.js"):
                    response.headers["Cache-Control"] = "no-cache"
                return response
            if "." in path.rsplit("/", 1)[-1]:
                return response
        response = await super().get_response("index.html", scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


class WebFiles(StaticFiles):
    """The citizen app: hash-routed, so no fallback; the entry points are never cached."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            return Response("Not found", status_code=404)
        if path in ("", ".", "index.html", "config.js", "sw.js") or path.endswith((".js", ".css")):
            response.headers["Cache-Control"] = "no-cache"
        return response


def create_combined(static_dir: Path | None = None, web_dir: Path | None = None) -> ASGIApp:
    api = create_app()
    static_dir = static_dir or Path(os.environ.get("STATIC_DIR", "/app/static"))
    web_dir = web_dir or Path(os.environ.get("WEB_DIR", "/app/web"))
    admin: ASGIApp | None = (
        SpaFiles(directory=static_dir, html=True) if static_dir.is_dir() else None
    )
    web: ASGIApp | None = WebFiles(directory=web_dir, html=True) if web_dir.is_dir() else None
    # With the citizen app at /, the admin console moves to /admin/ (built with that base).
    admin_prefix = ADMIN_PREFIX if web is not None else ""

    async def app(scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            await api(scope, receive, send)
            return
        path: str = scope["path"]
        if path == API_PREFIX or path.startswith(API_PREFIX + "/"):
            await api(
                {**scope, "root_path": scope.get("root_path", "") + API_PREFIX}, receive, send
            )
            return
        if scope["type"] != "http":
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            return
        if admin_prefix and path == admin_prefix:
            await RedirectResponse(admin_prefix + "/", status_code=308)(scope, receive, send)
            return
        if admin_prefix and path.startswith(admin_prefix + "/"):
            target: ASGIApp | None = admin
            scope = {**scope, "root_path": scope.get("root_path", "") + admin_prefix}
        else:
            target = web if web is not None else admin
        if target is None:
            await Response("Not found", status_code=404)(scope, receive, send)
            return
        await target(scope, receive, send)

    return app


app = create_combined()
