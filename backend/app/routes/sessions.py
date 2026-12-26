"""Interview session lifecycle & history routes."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database.db import get_db
from app.models.entities import InterviewSession, Resume, StudentProfile
from app.schemas.api import SessionCreate, SessionCreateResponse, SessionDetailOut, SessionOut
from app.services.security import generate_ws_token
from app.services.session_service import build_session_summary

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.post("", response_model=SessionCreateResponse, status_code=status.HTTP_201_CREATED)
def create_session(payload: SessionCreate, db: Session = Depends(get_db)):
    if not payload.consent_confirmed:
        raise HTTPException(
            status_code=400,
            detail="Explicit participant consent confirmation is required before starting a session.",
        )
    if payload.profile_id and not db.get(StudentProfile, payload.profile_id):
        raise HTTPException(status_code=404, detail="Selected profile not found.")
    if payload.resume_id and not db.get(Resume, payload.resume_id):
        raise HTTPException(status_code=404, detail="Selected resume not found.")

    raw_token, token_hash = generate_ws_token()
    now = datetime.now(timezone.utc)
    session = InterviewSession(
        profile_id=payload.profile_id or None,
        resume_id=payload.resume_id or None,
        ws_token_hash=token_hash,
        title=payload.title,
        target_role=payload.target_role,
        interview_type=payload.interview_type,
        experience_level=payload.experience_level,
        answer_format=payload.answer_format,
        language=payload.language,
        audio_source_hint=payload.audio_source_hint,
        consent_confirmed=True,
        consent_confirmed_at=now,
        status="created",
        started_at=now,
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    out = SessionOut.model_validate(session).model_dump()
    return SessionCreateResponse(**out, ws_token=raw_token)


@router.get("", response_model=list[SessionOut])
def list_sessions(profile_id: str | None = None, db: Session = Depends(get_db)):
    stmt = select(InterviewSession).order_by(InterviewSession.created_at.desc())
    if profile_id:
        stmt = stmt.where(InterviewSession.profile_id == profile_id)
    return db.execute(stmt).scalars().all()


@router.get("/{session_id}", response_model=SessionDetailOut)
def get_session(session_id: str, db: Session = Depends(get_db)):
    stmt = (
        select(InterviewSession)
        .options(
            selectinload(InterviewSession.transcripts),
            selectinload(InterviewSession.qa_items),
        )
        .where(InterviewSession.id == session_id)
    )
    session = db.execute(stmt).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found.")
    return session


@router.post("/{session_id}/stop", response_model=SessionDetailOut)
def stop_session(session_id: str, db: Session = Depends(get_db)):
    stmt = (
        select(InterviewSession)
        .options(
            selectinload(InterviewSession.transcripts),
            selectinload(InterviewSession.qa_items),
        )
        .where(InterviewSession.id == session_id)
    )
    session = db.execute(stmt).scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found.")

    now = datetime.now(timezone.utc)
    if session.status != "stopped":
        session.status = "stopped"
        session.ended_at = now
        started = session.started_at
        if started.tzinfo is None:
            started = started.replace(tzinfo=timezone.utc)
        session.duration_seconds = max(0.0, round((now - started).total_seconds(), 2))
    session.summary_data = build_session_summary(session)
    db.commit()
    db.refresh(session)
    return session


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(session_id: str, db: Session = Depends(get_db)):
    session = db.get(InterviewSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found.")
    db.delete(session)
    db.commit()
