# syntax=docker/dockerfile:1
# One container for free hosting (Render): the citizen app (web/) at /, the admin console at
# /admin/ and the API at /api.
# Build context: the repository root.

FROM node:24-slim AS admin
WORKDIR /admin
COPY admin/package.json admin/package-lock.json admin/.npmrc ./
RUN npm ci --no-audit --no-fund
COPY admin/ ./
# Render passes the service's environment variables as build arguments.
ARG VITE_API_BASE=/api
ARG VITE_GOOGLE_CLIENT_ID=
ARG VITE_TURNSTILE_SITEKEY=
ARG VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron
ENV VITE_BASE=/admin/ \
    VITE_API_BASE=$VITE_API_BASE \
    VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID \
    VITE_TURNSTILE_SITEKEY=$VITE_TURNSTILE_SITEKEY \
    VITE_MAP_STYLE_URL=$VITE_MAP_STYLE_URL
RUN npm run build

FROM python:3.13.15-slim-trixie
COPY --from=ghcr.io/astral-sh/uv:0.12.5 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    STATIC_DIR=/app/static \
    WEB_DIR=/app/web \
    PORT=8000
WORKDIR /app
COPY api/pyproject.toml api/uv.lock api/.python-version ./
RUN uv sync --locked --no-dev --no-install-project
COPY api/ ./
COPY --from=admin /admin/dist /app/static
COPY web/ /app/web/
# The citizen app is plain files: its live settings are written here, from Render's variables.
ARG VITE_TURNSTILE_SITEKEY=
ARG VITE_GOOGLE_CLIENT_ID=
RUN printf 'window.FAZ3A_CONFIG = %s;\n' \
      "$(python -c 'import json, os; print(json.dumps({"live": True, "turnstileSitekey": os.environ.get("VITE_TURNSTILE_SITEKEY", ""), "googleClientId": os.environ.get("VITE_GOOGLE_CLIENT_ID", "")}))')" \
      > /app/web/config.js
EXPOSE 8000
# Migrations run at start: Render's free plan has no pre-deploy step.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.serve:app --host 0.0.0.0 --port ${PORT} --loop uvloop --http httptools --ws-ping-interval 25 --proxy-headers --forwarded-allow-ips '*'"]
