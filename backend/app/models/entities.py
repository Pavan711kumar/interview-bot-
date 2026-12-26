"""Database ORM models designed for SQLite development and PostgreSQL migration."""

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.db import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid4())


class StudentProfile(Base):
    __tablename__ = "student_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str | None] = mapped_column(String(200), nullable=True)
    target_role: Mapped[str] = mapped_column(String(160), default="Software Engineer")
    experience_level: Mapped[str] = mapped_column(String(64), default="Fresher / Entry-Level")
    default_answer_format: Mapped[str] = mapped_column(String(40), default="quick")
    default_language: Mapped[str] = mapped_column(String(20), default="en-IN")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    resumes: Mapped[list["Resume"]] = relationship(back_populates="profile", cascade="all, delete-orphan")
    sessions: Mapped[list["InterviewSession"]] = relationship(back_populates="profile", cascade="all, delete-orphan")


class Resume(Base):
    __tablename__ = "resumes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    profile_id: Mapped[str | None] = mapped_column(ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=True)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_type: Mapped[str] = mapped_column(String(20), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    raw_text: Mapped[str] = mapped_column(Text, default="")
    structured_data: Mapped[dict] = mapped_column(JSON, default=dict)
    extraction_method: Mapped[str] = mapped_column(String(40), default="heuristic")
    extraction_warnings: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    profile: Mapped[StudentProfile | None] = relationship(back_populates="resumes")
    sessions: Mapped[list["InterviewSession"]] = relationship(back_populates="resume")


class InterviewSession(Base):
    __tablename__ = "interview_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    profile_id: Mapped[str | None] = mapped_column(ForeignKey("student_profiles.id", ondelete="SET NULL"), nullable=True)
    resume_id: Mapped[str | None] = mapped_column(ForeignKey("resumes.id", ondelete="SET NULL"), nullable=True)
    ws_token_hash: Mapped[str] = mapped_column(String(128), nullable=False)

    title: Mapped[str] = mapped_column(String(200), default="Mock Interview Practice")
    target_role: Mapped[str] = mapped_column(String(160), default="Software Engineer")
    interview_type: Mapped[str] = mapped_column(String(80), default="Mixed (Technical + HR)")
    experience_level: Mapped[str] = mapped_column(String(64), default="Fresher / Entry-Level")
    answer_format: Mapped[str] = mapped_column(String(40), default="quick")
    language: Mapped[str] = mapped_column(String(20), default="en-IN")
    audio_source_hint: Mapped[str] = mapped_column(String(120), default="Browser Tab / Window Audio")

    consent_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    status: Mapped[str] = mapped_column(String(40), default="created")  # created | active | stopped
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[float] = mapped_column(Float, default=0.0)

    summary_data: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    profile: Mapped[StudentProfile | None] = relationship(back_populates="sessions")
    resume: Mapped[Resume | None] = relationship(back_populates="sessions")
    transcripts: Mapped[list["TranscriptSegment"]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="TranscriptSegment.created_at"
    )
    qa_items: Mapped[list["QuestionAnswer"]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="QuestionAnswer.created_at"
    )


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("interview_sessions.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    is_final: Mapped[bool] = mapped_column(Boolean, default=True)
    timestamp_ms: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    language: Mapped[str] = mapped_column(String(20), default="en-IN")
    stt_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped[InterviewSession] = relationship(back_populates="transcripts")


class QuestionAnswer(Base):
    __tablename__ = "question_answers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("interview_sessions.id", ondelete="CASCADE"), index=True)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    normalized_question: Mapped[str] = mapped_column(String(500), default="")
    question_type: Mapped[str] = mapped_column(String(50), default="general")
    detection_method: Mapped[str] = mapped_column(String(40), default="hybrid")
    confidence: Mapped[float] = mapped_column(Float, default=0.8)
    is_follow_up: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(30), default="auto")  # auto | manual | edited

    answer_text: Mapped[str] = mapped_column(Text, default="")
    answer_format: Mapped[str] = mapped_column(String(40), default="quick")
    relevant_resume_points: Mapped[list] = mapped_column(JSON, default=list)
    keywords: Mapped[list] = mapped_column(JSON, default=list)
    model_used: Mapped[str] = mapped_column(String(120), default="")
    detection_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    first_token_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="ready")  # pending | generating | ready | error | cancelled
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped[InterviewSession] = relationship(back_populates="qa_items")


class RevokedToken(Base):
    """Persistent JTI revocation table so sign-out survives restarts / Render Free sleep."""

    __tablename__ = "revoked_tokens"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
