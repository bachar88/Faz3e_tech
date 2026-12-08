# Faz3a

A call for help becomes a pin on the map of Tunisia. Faz3a alerts the right people nearby, chosen by distance, skills and trust level.

| Folder | What it is |
|---|---|
| `web/` | The public website (static HTML, CSS and JS, Leaflet map) |
| `api/` | The backend: FastAPI, PostgreSQL + PostGIS, matching, Web Push, WebSocket, AI |
| `admin/` | The admin console: live map, latency, request timelines, privacy check, simulator |
| `infra/` | Docker Compose for dev and prod, VM setup, backups |
| `loadtest/` | k6 load test |
| `docs/`, `presentation/` | UX handoff and pitch deck |

## Run it locally

Needs Docker, Node 22+ and [uv](https://docs.astral.sh/uv/).

```bash
make dev                      # database + API on http://localhost:8000 (API docs: /docs)
make seed                     # optional: a simulated city with helpers and requests

cd admin && npm install && npm run dev        # admin console on http://localhost:5173
python3 -m http.server 8080 --directory web   # public website on http://localhost:8080
```

`make` alone lists every target (`test`, `lint`, `openapi`, `loadtest`, `deploy`, ...).

## API contract

`api/openapi.json` describes every route and schema. Interactive docs run at http://localhost:8000/docs.

- Send cookies with every call (`credentials: 'include'`). Sign-in sets an HttpOnly session cookie.
- Every POST, PUT, PATCH and DELETE needs the header `X-Faz3a: 1`.
- Errors look like `{"error": {"code": "request_taken", "message": "..."}}`.
- Live updates (pins, alerts, chat) come over the WebSocket at `/ws`.
- The exact location of a request is only ever returned to its author and the helpers who accepted it. Everyone else gets the rough area: a 300 m circle.

Allow the website's origin in `.env`: `CORS_ORIGINS=http://localhost:5173,http://localhost:8080`.
