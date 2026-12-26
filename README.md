# Mock Interview AI Assistant

A consensual, browser-based full-stack AI assistant that helps students practice mock interviews alongside external meeting platforms (**Google Meet Web**, **Zoom Web/Desktop**, **Microsoft Teams Web/Desktop**).

It captures incoming meeting audio after explicit browser permission via `getDisplayMedia()` + Web Audio API + `AudioWorklet`, transcribes speech via the configured AI provider, detects interview questions automatically, and streams personalized practice answers grounded strictly in the student's uploaded resume.

> **Important:** This app does **not** join meetings as a bot, does **not** bypass browser permissions, does **not** transmit or store screen video, does **not** request microphone access by default, and never fabricates experience not supported by the uploaded resume.

---

## Features Implemented

1. **Universal Incoming Audio Capture Engine** (`frontend/src/audio/captureEngine.ts`)
   - Uses `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: "include" })`.
   - Extracts audio tracks into an audio-only `MediaStream` for processing; never sends video frames.
   - `AudioWorklet` downsamples audio to **16 kHz mono PCM16** low-latency chunks (~120 ms) without routing audio back to speakers (no feedback/echo loop).
   - Live waveform (`WaveformCanvas`), dBFS level meter, silence detection, native "Stop sharing" detection, permission-denied handling, and clean resource teardown.
2. **Audio Diagnostics & Local Playback** (`Audio Diagnostics` page)
   - Live waveform, input level, track metadata (sample rate, channels, displaySurface, muted/echoCancel flags).
   - Explicit consent-gated temporary local recording (`MediaRecorder`) and in-memory playback with **Clear Recording** button.
3. **Real-Time Speech-to-Text Engine** (`backend/app/websocket/interview_ws.py`, `backend/app/services/transcription.py`)
   - Authenticated WebSocket (`WS /ws/interview/{session_id}?token=...`) with Voice Activity Detection (VAD), 320 ms pre-roll, silence finalization, partial transcripts, duplicate suppression, hallucination filtering, and backpressure protection.
   - Controlled WAV segmentation adapter supporting **OpenAI**, **Groq**, and **Google Gemini** (`en`, `en-IN`, `en-US`, `en-GB`).
4. **Hybrid Automatic Question Detection** (`backend/app/services/question_detector.py`)
   - Combines fast deterministic rules with optional AI contextual classification.
   - Detects direct & indirect questions, follow-ups, incomplete fragments, greetings/audio checks (ignored), and duplicates (suppressed).
   - Manual question entry and inline question edit/re-run fallbacks.
5. **Resume Manager & Parser** (`backend/app/services/resume_parser.py`)
   - Supports **PDF** (PyMuPDF), **DOCX** (python-docx), and **TXT** with file-size limits, empty-file rejection, and scanned/image-only PDF detection.
   - Deterministic local heuristic extraction + optional AI JSON enrichment.
   - Full editable review UI for name, email, summary, languages, frameworks, technical skills, education, projects, internships, work experience, certifications, and achievements.
6. **Resume-Grounded Streaming AI Answers** (`backend/app/services/answer_generator.py`)
   - Supports **Quick**, **Detailed**, **HR**, **Technical**, **Project-Based**, and **STAR** formats.
   - Prompt-injection safeguards treat transcripts and resumes strictly as untrusted data.
   - Highlights technical keywords, displays matched resume points, measures actual TTFT and total latency, supports cancel-on-new-question, copy, and regenerate.
7. **Complete SaaS Dashboard UI**
   - Dark & Light themes, responsive desktop-first layout, Dashboard, Resume Manager, Interview Setup, three-column Live Interview Dashboard, Audio Diagnostics, Interview History (with honest evaluation scope note), and Settings & Privacy (AI credential verification + permanent data deletion).

---

## Prerequisites

- **Node.js** 18+ (tested with v22.14.0)
- **Python** 3.11+ (tested with 3.12.10)
- **Google Chrome** or **Microsoft Edge** desktop (recommended for tab/system audio capture)
- An API key for one of: **OpenAI**, **Groq**, **Google Gemini**, or **Anthropic** *(note: Anthropic has no native STT endpoint)*

---

## Quick Start (Windows PowerShell)

### 1. Configure Environment Variables

Copy `.env.example` to `.env` in the repository root and set your credentials:

```powershell
Copy-Item .env.example .env
```

Edit `.env`:

```env
AI_PROVIDER=groq
AI_API_KEY=your_real_key_here
AI_ANSWER_MODEL=llama-3.3-70b-versatile
AI_TRANSCRIPTION_MODEL=whisper-large-v3-turbo
```

Supported providers (see [docs/api-verification.md](docs/api-verification.md) for verified endpoints and latency notes):
- `openai`: `AI_ANSWER_MODEL=gpt-4o-mini`, `AI_TRANSCRIPTION_MODEL=gpt-transcribe`
- `groq`: `AI_ANSWER_MODEL=llama-3.3-70b-versatile`, `AI_TRANSCRIPTION_MODEL=whisper-large-v3-turbo`
- `gemini`: `AI_ANSWER_MODEL=gemini-2.5-flash`, `AI_TRANSCRIPTION_MODEL=gemini-2.5-flash`
- `anthropic`: `AI_ANSWER_MODEL=claude-sonnet-4-20250514` *(answer generation only — no native STT endpoint)*

> Running without `.env` credentials still lets you test audio capture, Audio Diagnostics recording/playback, resume upload & heuristic parsing, rule-based question detection, and session storage. Live STT and AI answer generation require valid API credentials and return explicit errors otherwise (no fake/simulated answers).

### 2. Install & Run Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Backend API runs at `http://127.0.0.1:8000` (interactive docs at `http://127.0.0.1:8000/docs`).

### 3. Install & Run Frontend (separate terminal)

```powershell
cd frontend
npm install
npm run dev
```

Frontend runs at `http://127.0.0.1:5173` (proxying `/api` and `/ws` to `http://127.0.0.1:8000`).

---

## Automated Testing

```powershell
# Backend tests
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend type-check & production build
cd frontend
npm run build
```

See [docs/qa-checklist.md](docs/qa-checklist.md) for the complete status breakdown across automated tests, baseline POC validations, and manual laptop/meeting tests.

---

## Cloud Deployment (Vercel + Render Free + Neon Postgres)

Deploy the **frontend on Vercel** (`frontend/vercel.json`) and the **backend on Render Free** (`render.yaml`) paired with a free external PostgreSQL database (recommended: **Neon Free**, 1 GB) for durable \$0/month storage. Do not rely on SQLite on Render Free (ephemeral filesystem wipes data on restart/redeploy) and do not deploy the backend to Vercel Serverless Functions (no persistent WebSockets).

See [docs/deployment.md](docs/deployment.md) for exact settings, free-tier trade-offs, cold-start behavior, and optional paid upgrades.

---

## API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check + provider configured flag |
| `GET` | `/api/settings/ai-status` | Live credential/model verification (key masked) |
| `DELETE` | `/api/settings/all-data?confirm=DELETE_ALL` | Permanently delete local SQLite data |
| `GET/POST` | `/api/profiles` | List/create student profiles |
| `GET/PUT/DELETE` | `/api/profiles/{id}` | Manage student profile |
| `POST` | `/api/resumes/upload` | Upload & parse PDF/DOCX/TXT resume |
| `GET/PUT/DELETE` | `/api/resumes/{id}` | View, edit (verify), or delete resume |
| `GET/POST` | `/api/sessions` | List/create consent-gated interview sessions |
| `GET/DELETE` | `/api/sessions/{id}` | View transcripts/Q&A/summary or delete session |
| `POST` | `/api/sessions/{id}/stop` | End session & generate recommendations summary |
| `POST` | `/api/questions/detect` | Hybrid question detection endpoint |
| `POST` | `/api/answers/generate` | Resume-grounded answer generation endpoint |
| `WS` | `/ws/interview/{session_id}?token=...` | Authenticated live audio streaming, STT & answer streaming |

---

## Known Limitations & Compatibility

- **Baseline POC compatibility:** Chrome tab audio, Google Meet Web incoming signal detection, Zoom Desktop system/window audio, Redmi Buds 5 Bluetooth headphones, and Zoom mic exclusion (remote muted) passed **signal detection only**. Zoom Web and Microsoft Teams (Web & Desktop) were **not tested** in the baseline POC.
- **Speaker exclusion:** System audio capture cannot guarantee 100% exclusion of the student's voice, echoes, notification chimes, or loopback sound across all OS/headset configurations.
- **Transcription latency:** OpenAI, Groq, and Gemini REST adapters use controlled utterance-level WAV chunking rather than bidirectional audio WebSockets; expect ~0.3s–2.5s after a speaker pauses depending on provider.
- **Anthropic STT:** Anthropic does not offer a native speech-to-text endpoint; no other provider is substituted silently.
- **Evaluation scope:** Session summaries do not claim to score the student's spoken delivery, confidence, or fluency because student microphone audio is excluded by default.
- **Browser support:** Best results require desktop **Chrome** or **Edge** over `localhost` or `HTTPS`. Firefox and Safari have limited or unsupported tab/system audio capture in `getDisplayMedia()`.
