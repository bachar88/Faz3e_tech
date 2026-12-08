"""One origin for the app and the API, for hosts without a custom domain.

The admin console is served from `/` and the API from `/api`, so the session cookie,
the CSRF header and the WebSocket all stay same-origin (no third-party cookies).
Run with: uvicorn app.serve:app
"""

import os
from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Receive, Scope, Send

from app.main import create_app

API_PREFIX = "/api"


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


def create_combined(static_dir: Path | None = None) -> ASGIApp:
    api = create_app()
    static_dir = static_dir or Path(os.environ.get("STATIC_DIR", "/app/static"))
    static: ASGIApp | None = (
        SpaFiles(directory=static_dir, html=True) if static_dir.is_dir() else None
    )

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
        if static is None or scope["type"] != "http":
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await Response("Not found", status_code=404)(scope, receive, send)
            return
        await static(scope, receive, send)

    return app


app = create_combined()
