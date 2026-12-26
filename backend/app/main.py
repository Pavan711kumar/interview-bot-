"""FastAPI entry point for Mock Interview AI Assistant backend."""

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.database.db import init_db
from app.routes import auth as auth_route, health, profiles, qa, resumes, sessions, settings as settings_route
from app.services.auth import require_auth
from app.services.security import enforce_rate_limit, redact_secrets
from app.websocket.interview_ws import router as ws_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("mock-interview-ai")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    cfg = get_settings()
    logger.info(
        "Backend started | env=%s | auth_required=%s | auth_configured=%s | db=%s | provider=%s | ai_configured=%s | key=%s",
        "production" if cfg.is_production else "development",
        cfg.auth_required,
        cfg.auth_configured,
        cfg.database_backend,
        cfg.normalized_provider or "unconfigured",
        cfg.is_ai_configured,
        cfg.masked_key() or "none",
    )
    if cfg.auth_required and not cfg.auth_configured:
        logger.error(
            "AUTH FAIL-CLOSED: Running in production/Render without APP_ACCESS_PASSWORD (min 8 chars). "
            "All protected API endpoints and WebSockets will reject requests until configured."
        )
    if cfg.is_ephemeral_sqlite_on_render:
        logger.warning(
            "EPHEMERAL STORAGE WARNING: Running SQLite without a mounted persistent disk on Render. "
            "All profiles, resumes, sessions, and transcripts WILL BE LOST on restart, redeploy, or spin-down. "
            "Set DATABASE_URL to a durable PostgreSQL database (e.g., Neon Free)."
        )
    yield


cfg = get_settings()
app = FastAPI(
    title="Mock Interview AI Assistant API",
    version="1.0.0",
    description=(
        "Backend service for consensual mock interview preparation: "
        "resume parsing, WebSocket audio transcription, question detection, "
        "and resume-grounded streaming AI answer generation."
    ),
    docs_url=None if cfg.is_production else "/docs",
    redoc_url=None if cfg.is_production else "/redoc",
    openapi_url=None if cfg.is_production else "/openapi.json",
    lifespan=lifespan,
    dependencies=[Depends(enforce_rate_limit)],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cfg.origins_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Exception)
async def global_exception_handler(_request, exc: Exception):
    safe_msg = redact_secrets(str(exc))
    logger.exception("Unhandled backend error: %s", safe_msg)
    body = {"detail": "An internal server error occurred."}
    if get_settings().debug:
        body["message"] = safe_msg[:200]
    return JSONResponse(status_code=500, content=body)


@app.get("/", tags=["health"])
def root_status():
    return {
        "service": "Mock Interview AI Assistant API",
        "status": "ok",
        "health": "/api/health",
    }


app.include_router(health.router)
app.include_router(auth_route.router)

_protected_deps = [Depends(require_auth)]
app.include_router(profiles.router, dependencies=_protected_deps)
app.include_router(resumes.router, dependencies=_protected_deps)
app.include_router(sessions.router, dependencies=_protected_deps)
app.include_router(qa.router, dependencies=_protected_deps)
app.include_router(settings_route.router, dependencies=_protected_deps)
app.include_router(ws_router)
