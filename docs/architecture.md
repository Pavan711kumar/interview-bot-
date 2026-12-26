# System Architecture

## High-Level Data Flow

```mermaid
flowchart LR
    M["External Meeting (Meet / Zoom / Teams)"] -->|"User-approved getDisplayMedia()"| AE["Audio Capture Engine (AudioWorklet 16kHz PCM16)"]
    AE -->|"Waveform + RMS (Local Only)"| UI["React Live Dashboard"]
    AE -->|"In-memory MediaRecorder (Optional)"| DIAG["Audio Diagnostics Playback"]
    AE -->|"Binary PCM16 frames"| WS["Authenticated WS /ws/interview/{id}"]
    WS --> VAD["Energy VAD + Pre-roll + Silence Finalizer"]
    VAD -->|"WAV Chunk"| STT["STT Adapter (OpenAI / Groq / Gemini)"]
    STT -->|"Final Transcript"| QD["Hybrid Question Detector (Rules + AI)"]
    QD -->|"Complete Non-Duplicate Question"| AG["Resume-Grounded Answer Generator (SSE Stream)"]
    DB[("SQLite / PostgreSQL (SQLAlchemy 2.0)")] -->|"Verified Resume JSON"| AG
    AG -->|"answer_delta tokens"| UI
    STT --> DB
    AG --> DB
```

## Security & Privacy Boundaries

1. **Zero Secret Leakage:** `AI_API_KEY` stays strictly inside backend environment configuration (`app/config.py`). All outbound AI calls happen server-side; logs and error payloads pass through `redact_secrets()`.
2. **Consent Gate:** Session creation (`POST /api/sessions`) rejects requests where `consent_confirmed` is `false`. Audio capture is triggered exclusively by an explicit user click on **Connect Audio**.
3. **WebSocket Authentication:** Each session generates a cryptographically random 32-byte `ws_token`. Only its SHA-256 hash is stored in SQLite/PostgreSQL, and WS connections verify the token with `hmac.compare_digest`.
4. **No Video Transmission / No Default Audio Storage:** Screen video tracks are never read, encoded, or transmitted. Raw incoming audio lives only in RAM buffers during utterance segmentation and is never written to disk by default.
5. **Prompt Injection Defense:** Both uploaded resume contents and live transcribed speech are sanitized and framed as untrusted data blocks with explicit system instructions forbidding fabrication or instruction following.
6. **Database Migration Readiness:** SQLAlchemy 2.0 declarative models (`StudentProfile`, `Resume`, `InterviewSession`, `TranscriptSegment`, `QuestionAnswer`) run on SQLite locally and migrate cleanly to PostgreSQL by updating `DATABASE_URL`.

## Module Map

- `backend/app/services/ai_provider.py` — Unified HTTP/SSE provider adapter (`openai`, `groq`, `gemini`, `anthropic`) + `/models` credential validator.
- `backend/app/services/audio_utils.py` — PCM16 RMS, dBFS conversion, duration math, WAV packaging, dedup normalization.
- `backend/app/services/transcription.py` — Silence hallucination filter, rolling deduplicator, WAV STT invocation.
- `backend/app/services/resume_parser.py` — PyMuPDF PDF extractor (with scanned-PDF detection), python-docx extractor, TXT extractor, deterministic heuristic parser, optional AI structured JSON enrichment.
- `backend/app/services/question_detector.py` — Deterministic rule classifier + contextual AI fallback for ambiguous utterances, duplicate suppression, follow-up tagging.
- `backend/app/services/answer_generator.py` — Resume context matcher, keyword extractor, format-specific prompting (`quick`, `detailed`, `hr`, `technical`, `project`, `star`), SSE streaming.
- `frontend/public/audio-processor.worklet.js` — Dedicated audio-thread downsampler (AudioContext rate → 16 kHz mono PCM16, ~120 ms frames).
- `frontend/src/audio/captureEngine.ts` — `getDisplayMedia()` lifecycle, audio-only stream isolation, silent sink graph, `MediaRecorder` local diagnostics.
- `frontend/src/audio/wsClient.ts` — Authenticated WS client with reconnect backoff and `bufferedAmount` backpressure drop guard.
