import gc
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.routing import APIRoute

from app import __version__
from app.ai.client import Assistant
from app.auth.csrf import CsrfGuard
from app.auth.google import GoogleTokens
from app.auth.mailer import make_mailer
from app.auth.turnstile import Turnstile
from app.config import Settings, get_settings
from app.db import make_engine, make_sessionmaker
from app.dev.audit import EventRecorder
from app.dev.simulator import Simulator
from app.domain.matching import MatchingLoop
from app.errors import install_error_handlers
from app.geo.labeler import AreaLabeler
from app.geo.nominatim import Nominatim
from app.geo.photon import Photon
from app.limits import RateLimiter
from app.observability.logging import configure_logging
from app.observability.metrics import Registry
from app.observability.snapshot import MetricsTicker
from app.observability.timing import ServerTimingMiddleware, install_db_timing
from app.openapi import install_openapi
from app.push.dispatch import Dispatcher
from app.push.keys import ensure_vapid_keys
from app.push.notify import Notifier
from app.push.sender import WebPushSender
from app.push.sim import SimulatedSink
from app.realtime.hub import Hub
from app.routers import (
    admin,
    ai,
    alerts,
    auth,
    dev,
    geo,
    me,
    meta,
    offers,
    orgs,
    pins,
    push,
    reports,
    requests,
    ws,
)

log = structlog.get_logger()


def _operation_id(route: APIRoute) -> str:
    return route.name


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(json_logs=not settings.is_dev)
    registry = Registry()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = make_engine(settings)
        install_db_timing(engine)
        http = httpx.AsyncClient(headers={"User-Agent": f"Faz3a-API/{__version__}"})
        app.state.engine = engine
        app.state.sessionmaker = make_sessionmaker(engine)
        app.state.http = http
        app.state.limiter = RateLimiter()
        app.state.turnstile = Turnstile(http, settings.turnstile_secret)
        app.state.google = GoogleTokens(http, settings.google_client_id)
        app.state.mailer = make_mailer(settings)
        app.state.places = Photon(http, settings.nominatim_user_agent)
        assistant = app.state.assistant = Assistant(settings.ai_endpoint)
        if not assistant.configured:
            hint = (
                "set GROQ_API_KEY"
                if settings.ai_provider == "groq"
                else "set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN"
            )
            log.warning("ai.not_configured", provider=settings.ai_provider, hint=hint)
        hub = app.state.hub = Hub()
        labeler = app.state.labeler = AreaLabeler(
            app.state.sessionmaker, hub, Nominatim(http, settings.nominatim_user_agent)
        )
        await ensure_vapid_keys(app.state.sessionmaker, settings)
        sender = WebPushSender(
            settings.vapid_public_key, settings.vapid_private_key, settings.vapid_subject
        )
        await sender.start()
        app.state.dispatcher = Dispatcher(sender)
        app.state.notifier = Notifier(app.state.sessionmaker, hub, app.state.dispatcher)
        app.state.sim_sink = SimulatedSink()
        matching = app.state.matching = MatchingLoop(
            app.state.sessionmaker,
            hub,
            app.state.dispatcher,
            app.state.sim_sink,
            ack_secret=settings.session_secret,
            dev=settings.is_dev,
            metrics=registry,
        )
        labeler.wake = matching.signal.set
        ticker = app.state.ticker = MetricsTicker(registry, engine, hub)
        simulator = None
        if settings.is_dev:
            app.state.audit_recorder = EventRecorder(hub)
            simulator = app.state.simulator = Simulator(
                app, app.state.sessionmaker, app.state.sim_sink, hub
            )
        labeler.start()
        ticker.start()
        if settings.matching_loop:
            matching.start()
        if settings.gc_freeze:
            gc.collect()
            gc.freeze()
        log.info("api.started", env=settings.faz3a_env, version=__version__)
        try:
            yield
        finally:
            if simulator is not None:
                await simulator.close()
            await matching.stop()
            await ticker.stop()
            await labeler.stop()
            await app.state.notifier.drain()
            await sender.close()
            await assistant.close()
            await http.aclose()
            await engine.dispose()
            log.info("api.stopped")

    app = FastAPI(
        title="Faz3a API",
        version=__version__,
        summary="Calls for help become pins on the map of Tunisia.",
        lifespan=lifespan,
        redoc_url=None,
        generate_unique_id_function=_operation_id,
    )
    app.state.settings = settings
    app.state.metrics = registry

    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)
    app.add_middleware(CsrfGuard)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Server-Timing"],
        max_age=600,
    )
    app.add_middleware(ServerTimingMiddleware, registry=registry, origins=settings.cors_origins)
    install_error_handlers(app)
    for module in (
        meta,
        push,
        auth,
        me,
        pins,
        requests,
        offers,
        alerts,
        orgs,
        reports,
        admin,
        ai,
        geo,
        ws,
    ):
        app.include_router(module.router)
    if settings.is_dev:
        app.include_router(dev.router)
    install_openapi(app)
    return app
