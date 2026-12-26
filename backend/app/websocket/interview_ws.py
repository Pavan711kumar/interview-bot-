"""Authenticated WebSocket handler for real-time incoming audio, STT, question detection, and streaming answers."""

import asyncio
import json
import logging
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Deque

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.config import get_settings
from app.database.db import SessionLocal
from app.models.entities import InterviewSession, QuestionAnswer, Resume, TranscriptSegment
from app.services.ai_provider import AIProviderError
from app.services.answer_generator import (
    extract_keywords,
    find_relevant_resume_points,
    stream_interview_answer,
)
from app.services.audio_utils import is_speech_frame, normalize_text_for_dedup, pcm16_duration_ms
from app.services.auth import verify_access_token
from app.services.question_detector import detect_question_hybrid
from app.services.security import redact_secrets, sanitize_untrusted_text, verify_token
from app.services.session_service import build_session_summary
from app.services.transcription import TranscriptionDeduplicator, transcribe_pcm16_segment

logger = logging.getLogger(__name__)
router = APIRouter()


class LiveInterviewCoordinator:
    """Manages one live interview WebSocket connection with VAD, backpressure, and cancellation."""

    def __init__(self, websocket: WebSocket, session_id: str) -> None:
        self.ws = websocket
        self.session_id = session_id
        self.sample_rate = 16000
        self.language = "en-IN"
        self.answer_format = "quick"
        self.target_role = "Software Engineer"
        self.experience_level = "Fresher / Entry-Level"
        self.structured_resume: dict[str, Any] = {}
        self.raw_resume_text: str = ""
        self.prompt_hint = ""
        self.paused = False

        # VAD / audio buffering parameters (tuned for low speech-to-answer latency)
        self.vad_threshold = 0.015
        self.silence_ms_to_finalize = 750
        self.max_segment_seconds = 12
        self.speech_buffer = bytearray()
        self.preroll_buffer = bytearray()
        self.in_speech = False
        self.silence_ms_acc = 0
        self.session_clock_ms = 0
        self.segment_start_ms = 0
        self.partial_last_sent_at = 0.0
        self.partial_in_flight = False
        self.last_speech_state = False

        # State & concurrency
        self.send_lock = asyncio.Lock()
        self.stt_queue: asyncio.Queue[tuple[bytes, int]] = asyncio.Queue(maxsize=4)
        self.deduplicator = TranscriptionDeduplicator(window_size=10)
        self.recent_transcripts: list[str] = []
        self.previous_questions: list[str] = []
        self.active_answer_task: asyncio.Task | None = None
        self.stt_worker_task: asyncio.Task | None = None
        self.running = True
        self.owner_access_token: str | None = None
        self._manual_q_times: Deque[float] = deque()

    async def send_json(self, payload: dict[str, Any]) -> None:
        async with self.send_lock:
            try:
                await self.ws.send_text(json.dumps(payload))
            except Exception:
                self.running = False

    def _load_session_context(self, token: str | None) -> tuple[bool, str]:
        with SessionLocal() as db:
            session = db.get(InterviewSession, self.session_id)
            if not session:
                return False, "Session not found."
            if not verify_token(token, session.ws_token_hash):
                return False, "Invalid or missing WebSocket session token."
            if not session.consent_confirmed:
                return False, "Participant consent has not been confirmed for this session."

            self.language = session.language or "en-IN"
            self.answer_format = session.answer_format or "quick"
            self.target_role = session.target_role or "Software Engineer"
            self.experience_level = session.experience_level or "Fresher / Entry-Level"

            if session.resume_id:
                resume = db.get(Resume, session.resume_id)
                if resume:
                    self.structured_resume = resume.structured_data or {}
                    self.raw_resume_text = resume.raw_text or ""
                    skills = (
                        (self.structured_resume.get("programming_languages") or [])
                        + (self.structured_resume.get("frameworks") or [])
                        + (self.structured_resume.get("tools") or [])
                    )
                    self.prompt_hint = ", ".join(str(s) for s in skills[:18])

            # Load existing questions to keep dedup/context on reconnect
            existing_qs = db.execute(
                select(QuestionAnswer.question_text)
                .where(QuestionAnswer.session_id == self.session_id)
                .order_by(QuestionAnswer.created_at)
            ).scalars().all()
            self.previous_questions = list(existing_qs[-15:])

            session.status = "active"
            db.commit()
            return True, "ok"

    async def start(self) -> None:
        self.stt_worker_task = asyncio.create_task(self._stt_worker())

    async def stop(self) -> None:
        self.running = False
        if self.active_answer_task and not self.active_answer_task.done():
            self.active_answer_task.cancel()
        if self.stt_worker_task and not self.stt_worker_task.done():
            self.stt_worker_task.cancel()

    def _enqueue_utterance(self, pcm_bytes: bytes, start_ms: int) -> None:
        if len(pcm_bytes) < 6400:  # < 200ms at 16kHz PCM16
            return
        if self.stt_queue.full():
            try:
                _ = self.stt_queue.get_nowait()
                asyncio.create_task(
                    self.send_json({
                        "type": "warning",
                        "code": "backpressure",
                        "message": "Transcription queue is catching up; dropped oldest buffered audio chunk.",
                    })
                )
            except asyncio.QueueEmpty:
                pass
        try:
            self.stt_queue.put_nowait((pcm_bytes, start_ms))
        except asyncio.QueueFull:
            pass

    async def handle_audio_chunk(self, pcm_bytes: bytes) -> None:
        if self.paused or not pcm_bytes:
            return
        cfg = get_settings()
        if len(pcm_bytes) > cfg.max_audio_chunk_bytes:
            await self.send_json({
                "type": "error",
                "code": "chunk_too_large",
                "message": "Audio chunk exceeded configured limit.",
            })
            return

        frame_ms = pcm16_duration_ms(pcm_bytes, sample_rate=self.sample_rate)
        self.session_clock_ms += frame_ms
        speaking, rms = is_speech_frame(pcm_bytes, threshold=self.vad_threshold)

        # Keep ~320ms preroll before speech starts so first syllable is preserved
        max_preroll = int(self.sample_rate * 2 * 0.32)
        if not self.in_speech:
            self.preroll_buffer.extend(pcm_bytes)
            if len(self.preroll_buffer) > max_preroll:
                del self.preroll_buffer[: len(self.preroll_buffer) - max_preroll]

        if speaking:
            if not self.in_speech:
                self.in_speech = True
                self.silence_ms_acc = 0
                self.segment_start_ms = max(0, self.session_clock_ms - frame_ms)
                self.speech_buffer = bytearray(self.preroll_buffer)
                self.preroll_buffer.clear()
                await self.send_json({"type": "speech_state", "speaking": True, "rms": round(rms, 4)})
            else:
                self.silence_ms_acc = 0
            self.speech_buffer.extend(pcm_bytes)
            self.last_speech_state = True

            seg_ms = pcm16_duration_ms(bytes(self.speech_buffer), sample_rate=self.sample_rate)
            # Optional partial transcription every ~3.2s while interviewer keeps speaking
            # (spaced slightly further apart so it doesn't compete with final utterance STT)
            now = time.monotonic()
            if seg_ms >= 2800 and (now - self.partial_last_sent_at) >= 3.2 and not self.partial_in_flight:
                if get_settings().is_ai_configured and get_settings().normalized_provider != "anthropic":
                    self.partial_last_sent_at = now
                    snapshot = bytes(self.speech_buffer)
                    asyncio.create_task(self._emit_partial_transcript(snapshot))

            # Force flush long monologues so latency stays bounded
            if seg_ms >= self.max_segment_seconds * 1000:
                utterance = bytes(self.speech_buffer)
                start_ms = self.segment_start_ms
                self.speech_buffer.clear()
                self.segment_start_ms = self.session_clock_ms
                self.silence_ms_acc = 0
                self._enqueue_utterance(utterance, start_ms)
        else:
            if self.in_speech:
                self.speech_buffer.extend(pcm_bytes)
                self.silence_ms_acc += frame_ms
                if self.silence_ms_acc >= self.silence_ms_to_finalize:
                    utterance = bytes(self.speech_buffer)
                    start_ms = self.segment_start_ms
                    self.speech_buffer.clear()
                    self.in_speech = False
                    self.silence_ms_acc = 0
                    self.last_speech_state = False
                    await self.send_json({"type": "speech_state", "speaking": False, "rms": round(rms, 4)})
                    self._enqueue_utterance(utterance, start_ms)
            elif self.last_speech_state:
                self.last_speech_state = False
                await self.send_json({"type": "speech_state", "speaking": False, "rms": round(rms, 4)})

    async def _emit_partial_transcript(self, pcm_snapshot: bytes) -> None:
        self.partial_in_flight = True
        try:
            res = await transcribe_pcm16_segment(
                pcm_bytes=pcm_snapshot,
                sample_rate=self.sample_rate,
                language=self.language,
                prompt_hint=self.prompt_hint,
                is_partial=True,
            )
            if res.text:
                await self.send_json({
                    "type": "transcript_partial",
                    "text": res.text,
                    "timestamp_ms": self.segment_start_ms,
                    "stt_latency_ms": res.latency_ms,
                })
        except AIProviderError:
            pass  # Final utterance worker surfaces provider errors clearly
        finally:
            self.partial_in_flight = False

    async def _stt_worker(self) -> None:
        while self.running:
            pcm_bytes, start_ms = await self.stt_queue.get()
            try:
                res = await transcribe_pcm16_segment(
                    pcm_bytes=pcm_bytes,
                    sample_rate=self.sample_rate,
                    language=self.language,
                    prompt_hint=self.prompt_hint,
                    deduplicator=self.deduplicator,
                    is_partial=False,
                )
                if not res.text or res.is_duplicate:
                    continue

                # Persist final transcript segment
                seg_id = ""
                with SessionLocal() as db:
                    seg = TranscriptSegment(
                        session_id=self.session_id,
                        text=res.text,
                        is_final=True,
                        timestamp_ms=start_ms,
                        duration_ms=res.duration_ms,
                        language=self.language,
                        stt_latency_ms=res.latency_ms,
                    )
                    db.add(seg)
                    db.commit()
                    seg_id = seg.id

                self.recent_transcripts.append(res.text)
                if len(self.recent_transcripts) > 12:
                    self.recent_transcripts.pop(0)

                await self.send_json({
                    "type": "transcript_final",
                    "id": seg_id,
                    "text": res.text,
                    "timestamp_ms": start_ms,
                    "duration_ms": res.duration_ms,
                    "stt_latency_ms": res.latency_ms,
                    "model_used": res.model_used,
                })

                # Run hybrid question detection
                det = await detect_question_hybrid(
                    text=res.text,
                    recent_transcript=self.recent_transcripts,
                    previous_questions=self.previous_questions,
                    use_ai=True,
                )
                if det.is_question and det.is_complete and not det.is_duplicate and det.question_text:
                    await self._trigger_question_answer(
                        question_text=det.question_text,
                        question_type=det.question_type,
                        detection_method=det.method,
                        confidence=det.confidence,
                        is_follow_up=det.is_follow_up,
                        source="auto",
                        detection_latency_ms=det.latency_ms,
                    )
            except AIProviderError as exc:
                await self.send_json({
                    "type": "error",
                    "code": exc.code,
                    "message": exc.message,
                })
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("STT worker error")
                await self.send_json({
                    "type": "error",
                    "code": "stt_internal_error",
                    "message": redact_secrets(f"Transcription processing error: {exc}"),
                })

    async def _trigger_question_answer(
        self,
        question_text: str,
        question_type: str = "general",
        detection_method: str = "hybrid",
        confidence: float = 0.85,
        is_follow_up: bool = False,
        source: str = "auto",
        detection_latency_ms: int | None = None,
        answer_format: str | None = None,
    ) -> None:
        safe_q = sanitize_untrusted_text(question_text, max_chars=1500)
        if not safe_q:
            return
        fmt = answer_format or self.answer_format

        # Cancel obsolete in-flight generation so newer question wins cleanly
        if self.active_answer_task and not self.active_answer_task.done():
            self.active_answer_task.cancel()

        if source != "regenerate":
            self.previous_questions.append(safe_q)
            if len(self.previous_questions) > 20:
                self.previous_questions.pop(0)

        relevant_points = find_relevant_resume_points(safe_q, self.structured_resume)
        qa_id = ""
        with SessionLocal() as db:
            qa = QuestionAnswer(
                session_id=self.session_id,
                question_text=safe_q,
                normalized_question=normalize_text_for_dedup(safe_q)[:500],
                question_type=question_type[:50],
                detection_method=detection_method[:40],
                confidence=confidence,
                is_follow_up=is_follow_up,
                source=source[:30],
                answer_text="",
                answer_format=fmt[:40],
                relevant_resume_points=relevant_points,
                keywords=[],
                detection_latency_ms=detection_latency_ms,
                status="generating",
            )
            db.add(qa)
            db.commit()
            qa_id = qa.id

        await self.send_json({
            "type": "question_detected",
            "id": qa_id,
            "question_text": safe_q,
            "question_type": question_type,
            "detection_method": detection_method,
            "confidence": confidence,
            "is_follow_up": is_follow_up,
            "source": source,
            "answer_format": fmt,
            "relevant_resume_points": relevant_points,
            "detection_latency_ms": detection_latency_ms,
        })

        self.active_answer_task = asyncio.create_task(
            self._stream_answer_for_qa(qa_id, safe_q, fmt)
        )

    async def _stream_answer_for_qa(self, qa_id: str, question_text: str, answer_format: str) -> None:
        t0 = time.perf_counter()
        first_token_ms: int | None = None
        model_used = ""
        chunks: list[str] = []

        await self.send_json({"type": "answer_start", "id": qa_id, "answer_format": answer_format})
        try:
            async for delta, model in stream_interview_answer(
                question=question_text,
                structured_resume=self.structured_resume,
                raw_resume_text=self.raw_resume_text,
                answer_format=answer_format,
                target_role=self.target_role,
                experience_level=self.experience_level,
                previous_questions=self.previous_questions[:-1],
                conversation_context="\n".join(self.recent_transcripts[-6:]),
            ):
                if first_token_ms is None:
                    first_token_ms = int(round((time.perf_counter() - t0) * 1000))
                if model:
                    model_used = model
                chunks.append(delta)
                await self.send_json({"type": "answer_delta", "id": qa_id, "delta": delta})

            total_ms = int(round((time.perf_counter() - t0) * 1000))
            full_answer = "".join(chunks).strip()
            keywords = extract_keywords(question_text, full_answer, self.structured_resume)
            with SessionLocal() as db:
                qa = db.get(QuestionAnswer, qa_id)
                if qa:
                    qa.answer_text = full_answer
                    qa.keywords = keywords
                    qa.model_used = model_used[:120]
                    qa.first_token_latency_ms = first_token_ms
                    qa.total_latency_ms = total_ms
                    qa.status = "ready"
                    db.commit()

            await self.send_json({
                "type": "answer_complete",
                "id": qa_id,
                "answer_text": full_answer,
                "keywords": keywords,
                "model_used": model_used,
                "first_token_latency_ms": first_token_ms,
                "total_latency_ms": total_ms,
            })
        except asyncio.CancelledError:
            with SessionLocal() as db:
                qa = db.get(QuestionAnswer, qa_id)
                if qa and qa.status == "generating":
                    qa.status = "cancelled"
                    db.commit()
            await self.send_json({"type": "answer_cancelled", "id": qa_id})
            raise
        except AIProviderError as exc:
            with SessionLocal() as db:
                qa = db.get(QuestionAnswer, qa_id)
                if qa:
                    qa.status = "error"
                    qa.error_message = exc.message
                    db.commit()
            await self.send_json({
                "type": "answer_error",
                "id": qa_id,
                "code": exc.code,
                "message": exc.message,
            })

    async def handle_control(self, message: dict[str, Any]) -> None:
        mtype = message.get("type")
        if mtype == "ping":
            await self.send_json({"type": "pong", "ts": time.time()})
        elif mtype == "config":
            if isinstance(message.get("sample_rate"), int):
                self.sample_rate = max(8000, min(48000, message["sample_rate"]))
            if isinstance(message.get("language"), str) and message["language"].strip():
                self.language = message["language"].strip()[:20]
            if isinstance(message.get("answer_format"), str) and message["answer_format"].strip():
                self.answer_format = message["answer_format"].strip()[:40]
            if isinstance(message.get("vad_threshold"), (int, float)):
                self.vad_threshold = max(0.002, min(0.2, float(message["vad_threshold"])))
            if isinstance(message.get("silence_ms_to_finalize"), int):
                self.silence_ms_to_finalize = max(400, min(4000, message["silence_ms_to_finalize"]))
            await self.send_json({"type": "config_ack", "language": self.language, "answer_format": self.answer_format})
        elif mtype == "pause":
            self.paused = True
            self.speech_buffer.clear()
            self.in_speech = False
            await self.send_json({"type": "status", "state": "paused"})
        elif mtype == "resume":
            self.paused = False
            await self.send_json({"type": "status", "state": "listening"})
        elif mtype == "flush":
            if self.speech_buffer:
                utterance = bytes(self.speech_buffer)
                self.speech_buffer.clear()
                self.in_speech = False
                self._enqueue_utterance(utterance, self.segment_start_ms)
        elif mtype == "manual_question":
            now_mono = time.monotonic()
            while self._manual_q_times and now_mono - self._manual_q_times[0] > 60.0:
                self._manual_q_times.popleft()
            if len(self._manual_q_times) >= 20:
                await self.send_json({
                    "type": "error",
                    "code": "rate_limit",
                    "message": "Too many manual questions in the last minute. Please wait briefly.",
                })
                return
            self._manual_q_times.append(now_mono)
            q_text = str(message.get("question") or "").strip()
            fmt = str(message.get("answer_format") or self.answer_format)
            source = str(message.get("source") or "manual").strip()[:30] or "manual"
            if q_text:
                await self._trigger_question_answer(
                    question_text=q_text,
                    question_type="general",
                    detection_method="manual" if source == "manual" else "edited",
                    confidence=1.0,
                    source=source,
                    answer_format=fmt,
                )
        elif mtype == "cancel_answer":
            if self.active_answer_task and not self.active_answer_task.done():
                self.active_answer_task.cancel()
        elif mtype == "stop":
            if self.speech_buffer:
                self._enqueue_utterance(bytes(self.speech_buffer), self.segment_start_ms)
                self.speech_buffer.clear()
            with SessionLocal() as db:
                session = db.get(InterviewSession, self.session_id)
                if session:
                    now = datetime.now(timezone.utc)
                    session.status = "stopped"
                    session.ended_at = now
                    started = session.started_at
                    if started.tzinfo is None:
                        started = started.replace(tzinfo=timezone.utc)
                    session.duration_seconds = max(0.0, round((now - started).total_seconds(), 2))
                    session.summary_data = build_session_summary(session)
                    db.commit()
            await self.send_json({"type": "session_stopped"})


def _is_ws_origin_allowed(origin: str | None, allowed_origins: list[str]) -> bool:
    # Non-browser clients may omit Origin; browsers always send Origin on WS handshakes.
    if not origin:
        return True
    normalized = origin.strip().rstrip("/")
    if "*" in allowed_origins:
        return True
    return normalized in allowed_origins


@router.websocket("/ws/interview/{session_id}")
async def interview_websocket(websocket: WebSocket, session_id: str):
    cfg = get_settings()
    # Accept first so uvicorn transmits explicit custom close codes (4403/4503/4401)
    # instead of turning pre-accept closes into opaque HTTP 403 / browser code 1006.
    await websocket.accept()

    origin = websocket.headers.get("origin")
    if not _is_ws_origin_allowed(origin, cfg.origins_list):
        await websocket.close(code=4403, reason="Origin not allowed.")
        return

    if cfg.auth_required and not cfg.auth_configured:
        await websocket.close(code=4503, reason="Server authentication is not configured.")
        return

    token = websocket.query_params.get("token")
    coordinator = LiveInterviewCoordinator(websocket, session_id)

    # When authentication is enabled, require a valid owner access token in the
    # first JSON text frame BEFORE touching the DB, sending session metadata, or accepting audio.
    if cfg.auth_required:
        try:
            first_msg = await asyncio.wait_for(websocket.receive(), timeout=5.0)
        except (asyncio.TimeoutError, WebSocketDisconnect):
            await websocket.close(code=4401, reason="Authentication handshake required.")
            return
        if first_msg.get("type") == "websocket.disconnect":
            return
        raw_text = first_msg.get("text")
        if not isinstance(raw_text, str):
            await websocket.close(code=4401, reason="Authentication handshake must be a JSON text frame.")
            return
        try:
            auth_msg = json.loads(raw_text)
        except json.JSONDecodeError:
            await websocket.close(code=4401, reason="Authentication handshake required.")
            return
        access_token = (
            auth_msg.get("access_token")
            if isinstance(auth_msg, dict) and auth_msg.get("type") == "auth"
            else None
        )
        if verify_access_token(access_token, settings=cfg) is None:
            await websocket.close(code=4401, reason="Invalid or expired access token.")
            return
        coordinator.owner_access_token = str(access_token)

    ok, reason = coordinator._load_session_context(token)
    if not ok:
        await websocket.close(code=4401, reason=reason)
        return

    await coordinator.start()
    await coordinator.send_json({
        "type": "connected",
        "session_id": session_id,
        "ai_configured": cfg.is_ai_configured,
        "provider": cfg.normalized_provider or "unconfigured",
        "language": coordinator.language,
        "answer_format": coordinator.answer_format,
    })

    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            # Re-check token revocation / expiry on live connections so logout takes effect immediately
            if cfg.auth_required and verify_access_token(coordinator.owner_access_token, settings=cfg) is None:
                await websocket.close(code=4401, reason="Session expired or signed out.")
                break
            if "bytes" in msg and msg["bytes"] is not None:
                await coordinator.handle_audio_chunk(msg["bytes"])
            elif "text" in msg and msg["text"] is not None:
                try:
                    data = json.loads(msg["text"])
                except json.JSONDecodeError:
                    continue
                if isinstance(data, dict):
                    await coordinator.handle_control(data)
    except WebSocketDisconnect:
        pass
    finally:
        await coordinator.stop()
