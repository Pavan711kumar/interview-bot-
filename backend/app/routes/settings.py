"""Settings, AI credential validation, and privacy data-deletion routes."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models.entities import InterviewSession, QuestionAnswer, Resume, StudentProfile, TranscriptSegment
from app.schemas.api import AIStatusOut
from app.services.ai_provider import validate_provider_configuration

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("/ai-status", response_model=AIStatusOut)
async def get_ai_status():
    """Validate backend AI provider credentials and models without exposing the key."""
    return await validate_provider_configuration()


@router.delete("/all-data")
def delete_all_local_data(confirm: str = "", db: Session = Depends(get_db)):
    if confirm != "DELETE_ALL":
        raise HTTPException(
            status_code=400,
            detail="Pass query parameter confirm=DELETE_ALL to confirm permanent deletion of all local data.",
        )
    db.execute(delete(QuestionAnswer))
    db.execute(delete(TranscriptSegment))
    db.execute(delete(InterviewSession))
    db.execute(delete(Resume))
    db.execute(delete(StudentProfile))
    db.commit()
    return {"status": "deleted", "message": "All profiles, resumes, sessions, and transcripts have been permanently deleted."}
