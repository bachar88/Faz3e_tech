from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final
from uuid import UUID

import httpx
import orjson
from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth.sessions import COOKIE, start_session
from app.dev.privacy_audit import Leak, Secret, find_leaks
from app.domain.catalog import TUNISIA_BBOX
from app.realtime.hub import Audience, Hub
from app.routers.ws import Connection
from app.schemas.dev import Leak as LeakOut
from app.schemas.dev import PrivacyAudit

RECENT_EVENTS: Final = 500
SECRET_REQUESTS: Final = 200
PROBED_REQUESTS: Final = 8
REAL_USERS: Final = 500
VIEWS: Final = (
    "9.9,36.6,10.45,37.0",
    "10.45,34.5,11.05,35.0",
    "10.35,35.6,10.85,36.05",
)
SKIPPED: Final = frozenset({"/geo/search"})
PROBE: Final = "PrivacyProbe"
PROBE_ADMIN: Final = "PrivacyProbeAdmin"


class EventRecorder:
    def __init__(self, hub: Hub, keep: int = RECENT_EVENTS) -> None:
        self.events: deque[tuple[str, Audience]] = deque(maxlen=keep)
        self.stop = hub.listen(self._record)

    def _record(self, text: str, audience: Audience) -> None:
        self.events.append((text, audience))


def get_route_templates(app: FastAPI) -> list[str]:
    return sorted(
        context.path or ""
        for context in iter_route_contexts(app.routes)
        if isinstance(context.original_route, APIRoute) and "GET" in (context.methods or set())
    )


_REQUESTS = text("""
SELECT r.id, r.status, u.id AS author_id, u.nickname,
       ST_X(r.exact_geog::geometry) AS lon, ST_Y(r.exact_geog::geometry) AS lat
FROM requests r JOIN users u ON u.id = r.author_id
WHERE NOT r.is_official AND r.exact_geog IS NOT NULL
ORDER BY r.created_at DESC
LIMIT :limit
""")
_REAL_USERS = text("""
SELECT id, nickname, email, google_sub FROM users
WHERE NOT is_simulated ORDER BY created_at DESC LIMIT :limit
""")
_REAL_POINTS = text("""
SELECT u.nickname, hp.kind, hp.label,
       ST_X(hp.geog::geometry) AS lon, ST_Y(hp.geog::geometry) AS lat
FROM helper_points hp JOIN users u ON u.id = hp.user_id
WHERE NOT u.is_simulated AND u.id = ANY(CAST(:ids AS uuid[]))
""")
_LATEST = text("""
SELECT (SELECT id FROM organizations ORDER BY created_at DESC LIMIT 1) AS org_id,
       (SELECT max(id) FROM alerts) AS alert_id,
       (SELECT max(id) FROM reports) AS report_id
""")
_PROBE = text("""
INSERT INTO users (nickname, is_simulated, is_admin) VALUES (:nickname, true, :admin)
ON CONFLICT (nickname) DO UPDATE SET is_admin = EXCLUDED.is_admin
RETURNING id
""")
_FORGET = text("DELETE FROM sessions WHERE user_id = ANY(CAST(:ids AS uuid[]))")


@dataclass(frozen=True)
class Probe:
    who: str
    user_id: UUID | None
    admin: bool
    cookie: str | None


async def _secrets(db: AsyncSession) -> tuple[list[Secret], list[tuple[UUID, str]]]:
    secrets: list[Secret] = []
    probed: list[tuple[UUID, str]] = []
    for row in await db.execute(_REQUESTS, {"limit": SECRET_REQUESTS}):
        secrets.append(
            Secret(f"the exact point of {row.nickname}'s request", point=(row.lon, row.lat))
        )
        secrets.append(Secret(f"{row.nickname}'s user id", text=str(row.author_id)))
        if row.status in ("open", "accepted") and len(probed) < PROBED_REQUESTS:
            probed.append((row.id, row.nickname))
    users = (await db.execute(_REAL_USERS, {"limit": REAL_USERS})).all()
    for user in users:
        secrets.append(Secret(f"{user.nickname}'s user id", text=str(user.id)))
        if user.email:
            secrets.append(Secret(f"{user.nickname}'s email", text=user.email))
        if user.google_sub:
            secrets.append(Secret(f"{user.nickname}'s Google account", text=user.google_sub))
    points = await db.execute(_REAL_POINTS, {"ids": [user.id for user in users]})
    for point in points:
        what = "help zone" if point.kind == "zone" else "last-seen position"
        secrets.append(Secret(f"{point.nickname}'s {what}", point=(point.lon, point.lat)))
    return _unique(secrets), probed


def _unique(secrets: Iterable[Secret]) -> list[Secret]:
    return list(dict.fromkeys(secrets))


async def _probes(db: AsyncSession) -> list[Probe]:
    probes = [Probe("anonymous", None, False, None)]
    for nickname, admin, who in (
        (PROBE, False, "an unrelated user"),
        (PROBE_ADMIN, True, "an admin"),
    ):
        user_id: UUID = (
            await db.execute(_PROBE, {"nickname": nickname, "admin": admin})
        ).scalar_one()
        token = await start_session(db, user_id)
        probes.append(Probe(who, user_id, admin, f"{COOKIE}={token}"))
    await db.commit()
    return probes


def _paths(
    templates: list[str], probed: list[tuple[UUID, str]], latest: dict[str, object]
) -> list[tuple[str, str, dict[str, str] | None]]:
    calls: list[tuple[str, str, dict[str, str] | None]] = []
    for template in templates:
        if template.startswith("/dev/") or template in SKIPPED:
            continue
        if template == "/pins":
            calls += [(template, template, {"bbox": bbox}) for bbox in VIEWS]
        elif "{request_id}" in template:
            calls += [(template, template.format(request_id=rid), None) for rid, _ in probed]
        elif "{nickname}" in template:
            calls += [(template, template.format(nickname=nick), None) for _, nick in probed[:1]]
        elif "{" in template:
            values = {key: str(value) for key, value in latest.items() if value is not None}
            try:
                calls.append((template, template.format(**values), None))
            except KeyError:
                continue
        else:
            calls.append((template, template, None))
    return calls


async def run_audit(
    app: FastAPI, sessionmaker: async_sessionmaker[AsyncSession], recorder: EventRecorder
) -> PrivacyAudit:
    async with sessionmaker() as db:
        secrets, probed = await _secrets(db)
        latest = dict((await db.execute(_LATEST)).mappings().one())
        probes = await _probes(db)

    leaks: list[Leak] = []
    checked = 0
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://audit") as http:
        try:
            for template, path, query in _paths(get_route_templates(app), probed, latest):
                for probe in probes:
                    headers = {"Cookie": probe.cookie} if probe.cookie else {}
                    response = await http.get(path, params=query, headers=headers)
                    http.cookies.clear()
                    checked += 1
                    shown = (
                        [s for s in secrets if not (s.text and "@" in s.text)]
                        if probe.admin and template.startswith("/admin/orgs")
                        else secrets
                    )
                    leaks += find_leaks(response.text, shown, f"GET {template} as {probe.who}")
        finally:
            async with sessionmaker() as db:
                ids = [probe.user_id for probe in probes if probe.user_id is not None]
                await db.execute(_FORGET, {"ids": ids})
                await db.commit()

    events_checked, event_leaks = _scan_events(recorder, secrets, probes)
    leaks += event_leaks
    unique = list(dict.fromkeys(leaks))
    return PrivacyAudit(
        responses_checked=checked,
        ws_events_checked=events_checked,
        leaks=[LeakOut(where=leak.where, what=leak.what) for leak in unique],
    )


def _scan_events(
    recorder: EventRecorder, secrets: list[Secret], probes: list[Probe]
) -> tuple[int, list[Leak]]:
    leaks: list[Leak] = []
    checked = 0
    for text_, audience in list(recorder.events):
        listeners = [
            (probe.who, Connection(user_id=probe.user_id, admin=probe.admin, bbox=TUNISIA_BBOX))
            for probe in probes
        ]
        if audience.watching is not None:
            admin = next(probe for probe in probes if probe.admin)
            watcher = Connection(
                user_id=admin.user_id, admin=True, bbox=TUNISIA_BBOX, watching=audience.watching
            )
            listeners.append(("an admin watching the request", watcher))
        received = [(who, c) for who, c in listeners if c.wants(audience)]
        if not received:
            continue
        checked += 1
        kind = _event_type(text_)
        for who, _ in received:
            leaks += find_leaks(text_, secrets, f"the {kind} event to {who}")
    return checked, leaks


def _event_type(payload: str) -> str:
    try:
        kind = orjson.loads(payload).get("type")
    except (orjson.JSONDecodeError, AttributeError):
        return "live"
    return kind if isinstance(kind, str) else "live"
