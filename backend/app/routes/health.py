"""Health check route."""

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.db import get_db

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
def health_check(db: Session = Depends(get_db)):
    cfg = get_settings()
    db_ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False
    return {
        "status": "ok" if db_ok else "degraded",
        "database": "connected" if db_ok else "error",
        "database_backend": cfg.database_backend,
        "ephemeral_storage_warning": cfg.is_ephemeral_sqlite_on_render,
        "ai_provider": cfg.normalized_provider or "unconfigured",
        "ai_configured": cfg.is_ai_configured,
        "ai_answer_model": cfg.ai_answer_model or "",
        "ai_transcription_model": cfg.ai_transcription_model or "",
    }
