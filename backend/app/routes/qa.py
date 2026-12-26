"""Question detection and resume-grounded AI answer generation routes."""

import time

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.db import get_db
from app.models.entities import InterviewSession, QuestionAnswer, Resume
from app.schemas.api import (
    AnswerGenerateRequest,
    AnswerGenerateResponse,
    QuestionDetectRequest,
    QuestionDetectResponse,
)
from app.services.answer_generator import (
    extract_keywords,
    find_relevant_resume_points,
    stream_interview_answer,
)
from app.services.ai_provider import AIProviderError
from app.services.audio_utils import normalize_text_for_dedup
from app.services.question_detector import detect_question_hybrid

router = APIRouter(prefix="/api", tags=["questions-answers"])


@router.post("/questions/detect", response_model=QuestionDetectResponse)
async def detect_question(payload: QuestionDetectRequest):
    result = await detect_question_hybrid(
        text=payload.text,
        recent_transcript=payload.recent_transcript,
        previous_questions=payload.previous_questions,
        use_ai=payload.use_ai,
    )
    return QuestionDetectResponse(
        is_question=result.is_question,
        question_text=result.question_text,
        question_type=result.question_type,
        is_complete=result.is_complete,
        is_follow_up=result.is_follow_up,
        is_duplicate=result.is_duplicate,
        confidence=result.confidence,
        method=result.method,
        reason=result.reason,
        latency_ms=result.latency_ms,
    )


@router.post("/answers/generate", response_model=AnswerGenerateResponse)
async def generate_answer(payload: AnswerGenerateRequest, db: Session = Depends(get_db)):
    structured_resume: dict | None = None
    raw_resume_text = ""
    session_obj: InterviewSession | None = None

    if payload.session_id:
        session_obj = db.get(InterviewSession, payload.session_id)
        if not session_obj:
            raise HTTPException(status_code=404, detail="Session not found.")
        if not payload.resume_id and session_obj.resume_id:
            payload.resume_id = session_obj.resume_id

    if payload.resume_id:
        resume_obj = db.get(Resume, payload.resume_id)
        if resume_obj:
            structured_resume = resume_obj.structured_data
            raw_resume_text = resume_obj.raw_text or ""

    t0 = time.perf_counter()
    chunks: list[str] = []
    model_used = ""
    try:
        async for delta, model in stream_interview_answer(
            question=payload.question,
            structured_resume=structured_resume,
            raw_resume_text=raw_resume_text,
            answer_format=payload.answer_format,
            target_role=payload.target_role,
            experience_level=payload.experience_level,
            previous_questions=payload.previous_questions,
            conversation_context=payload.conversation_context,
        ):
            if model:
                model_used = model
            chunks.append(delta)
    except AIProviderError as exc:
        raise HTTPException(status_code=exc.status_code or 502, detail=exc.message) from exc

    latency_ms = int(round((time.perf_counter() - t0) * 1000))
    full_answer = "".join(chunks).strip()
    relevant = find_relevant_resume_points(payload.question, structured_resume)
    keywords = extract_keywords(payload.question, full_answer, structured_resume)

    if session_obj is not None:
        qa = QuestionAnswer(
            session_id=session_obj.id,
            question_text=payload.question,
            normalized_question=normalize_text_for_dedup(payload.question)[:500],
            question_type="general",
            detection_method="manual" if payload.source == "manual" else "api",
            confidence=1.0,
            is_follow_up=False,
            source=payload.source,
            answer_text=full_answer,
            answer_format=payload.answer_format,
            relevant_resume_points=relevant,
            keywords=keywords,
            model_used=model_used,
            total_latency_ms=latency_ms,
            status="ready",
        )
        db.add(qa)
        db.commit()

    return AnswerGenerateResponse(
        question=payload.question,
        answer=full_answer,
        answer_format=payload.answer_format,
        relevant_resume_points=relevant,
        keywords=keywords,
        model_used=model_used,
        provider=get_settings().normalized_provider,
        latency_ms=latency_ms,
    )
