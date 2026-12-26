"""Pydantic schemas for request validation and API responses."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

AnswerFormat = Literal["quick", "detailed", "hr", "technical", "project", "star"]
LanguageCode = Literal["en", "en-IN", "en-US", "en-GB"]


# ---------- Profiles ----------

class ProfileCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    email: str | None = Field(default=None, max_length=200)
    target_role: str = Field(default="Software Engineer", max_length=160)
    experience_level: str = Field(default="Fresher / Entry-Level", max_length=64)
    default_answer_format: AnswerFormat = "quick"
    default_language: LanguageCode = "en-IN"


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, max_length=200)
    target_role: str | None = Field(default=None, max_length=160)
    experience_level: str | None = Field(default=None, max_length=64)
    default_answer_format: AnswerFormat | None = None
    default_language: LanguageCode | None = None


class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    email: str | None
    target_role: str
    experience_level: str
    default_answer_format: str
    default_language: str
    created_at: datetime
    updated_at: datetime


# ---------- Resumes ----------

class ResumeStructuredData(BaseModel):
    name: str = ""
    email: str = ""
    phone: str = ""
    summary: str = ""
    education: list[str] = Field(default_factory=list)
    technical_skills: list[str] = Field(default_factory=list)
    programming_languages: list[str] = Field(default_factory=list)
    frameworks: list[str] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    projects: list[dict[str, Any]] = Field(default_factory=list)
    internships: list[str] = Field(default_factory=list)
    work_experience: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    achievements: list[str] = Field(default_factory=list)


class ResumeUpdate(BaseModel):
    structured_data: dict[str, Any]


class ResumeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    profile_id: str | None
    filename: str
    file_type: str
    file_size_bytes: int
    raw_text: str
    structured_data: dict[str, Any]
    extraction_method: str
    extraction_warnings: list[str]
    created_at: datetime
    updated_at: datetime


# ---------- Sessions ----------

class SessionCreate(BaseModel):
    profile_id: str | None = None
    resume_id: str | None = None
    title: str = Field(default="Mock Interview Practice", max_length=200)
    target_role: str = Field(default="Software Engineer", max_length=160)
    interview_type: str = Field(default="Mixed (Technical + HR)", max_length=80)
    experience_level: str = Field(default="Fresher / Entry-Level", max_length=64)
    answer_format: AnswerFormat = "quick"
    language: LanguageCode = "en-IN"
    audio_source_hint: str = Field(default="Browser Tab / Window Audio", max_length=120)
    consent_confirmed: bool = False


class TranscriptSegmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    session_id: str
    text: str
    is_final: bool
    timestamp_ms: int
    duration_ms: int
    language: str
    stt_latency_ms: int | None
    created_at: datetime


class QuestionAnswerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    session_id: str
    question_text: str
    question_type: str
    detection_method: str
    confidence: float
    is_follow_up: bool
    source: str
    answer_text: str
    answer_format: str
    relevant_resume_points: list[str]
    keywords: list[str]
    model_used: str
    detection_latency_ms: int | None
    first_token_latency_ms: int | None
    total_latency_ms: int | None
    status: str
    error_message: str | None
    created_at: datetime


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    profile_id: str | None
    resume_id: str | None
    title: str
    target_role: str
    interview_type: str
    experience_level: str
    answer_format: str
    language: str
    audio_source_hint: str
    consent_confirmed: bool
    status: str
    started_at: datetime
    ended_at: datetime | None
    duration_seconds: float
    summary_data: dict[str, Any]
    created_at: datetime


class SessionCreateResponse(SessionOut):
    ws_token: str


class SessionDetailOut(SessionOut):
    transcripts: list[TranscriptSegmentOut] = Field(default_factory=list)
    qa_items: list[QuestionAnswerOut] = Field(default_factory=list)


# ---------- Questions & Answers ----------

class QuestionDetectRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)
    recent_transcript: list[str] = Field(default_factory=list)
    previous_questions: list[str] = Field(default_factory=list)
    use_ai: bool = True


class QuestionDetectResponse(BaseModel):
    is_question: bool
    question_text: str
    question_type: str
    is_complete: bool
    is_follow_up: bool
    is_duplicate: bool
    confidence: float
    method: str
    reason: str
    latency_ms: int


class AnswerGenerateRequest(BaseModel):
    session_id: str | None = None
    resume_id: str | None = None
    question: str = Field(..., min_length=1, max_length=2000)
    answer_format: AnswerFormat = "quick"
    target_role: str = Field(default="Software Engineer", max_length=160)
    experience_level: str = Field(default="Fresher / Entry-Level", max_length=64)
    previous_questions: list[str] = Field(default_factory=list)
    conversation_context: str = Field(default="", max_length=4000)
    source: str = Field(default="manual", max_length=30)


class AnswerGenerateResponse(BaseModel):
    question: str
    answer: str
    answer_format: str
    relevant_resume_points: list[str]
    keywords: list[str]
    model_used: str
    provider: str
    latency_ms: int
    ai_generated_notice: str = "AI-generated practice suggestion — verify all personal claims against your actual experience."


# ---------- Settings / Health ----------

class AIStatusOut(BaseModel):
    provider: str
    configured: bool
    key_masked: str
    answer_model: str
    transcription_model: str
    supports_native_stt: bool
    stt_mode: str
    stt_notes: str
    validation_status: str
    validation_message: str
    available_models_sample: list[str] = Field(default_factory=list)


class RuntimePreferences(BaseModel):
    default_language: LanguageCode = "en-IN"
    default_answer_format: AnswerFormat = "quick"
    vad_threshold: float = Field(default=0.015, ge=0.002, le=0.2)
    silence_ms_to_finalize: int = Field(default=1100, ge=400, le=4000)
    max_segment_seconds: int = Field(default=14, ge=4, le=30)
