# Deployment Guide: Zero-Cost Setup (Vercel + Render Free + Neon Postgres)

This guide runs the **Mock Interview AI Assistant** at **\$0/month hosting cost** with **durable storage** and **WebSocket support**, and clearly documents all free-tier limitations.

---

## How This App Stores Data (Important!)

All persistent state is stored **exclusively inside the SQLAlchemy database** (`DATABASE_URL`):
- `student_profiles`
- `resumes` (`filename`, `file_type`, `file_size_bytes`, extracted `raw_text`, `structured_data` JSON — **uploaded PDF/DOCX/TXT binaries are parsed in memory and never saved to disk**)
- `interview_sessions` (metadata, consent timestamp, `ws_token_hash`, `summary_data` JSON)
- `transcript_segments`
- `question_answers`

Raw meeting audio and diagnostic `MediaRecorder` recordings are **never** saved to the server disk by default.

**What this means on Render Free:**
- Render Free has an **ephemeral container filesystem** and **cannot** attach persistent disks.
- If `DATABASE_URL` is omitted, the backend falls back to local SQLite (`data/interview_assistant.db`), and **all profiles, resumes, sessions, and transcripts will be wiped** on every restart, redeploy, or container replacement.
- `GET /api/health` explicitly reports `database_backend` and `ephemeral_storage_warning: true` if SQLite is used on Render without `/var/data`.

---

## Recommended \$0/Month Architecture

| Layer | Service | Monthly Cost | Key Free-Tier Limits |
| --- | --- | --- | --- |
| **Frontend** | Vercel Hobby | **\$0** | Personal/non-commercial use limits. |
| **Backend + WebSockets** | Render Web Service (`Free`) | **\$0** | 512 MB RAM, <1 CPU. **Spins down after 15 min inactivity** (~30–60s cold start on first request). **750 free instance hours/month** shared across workspace. **No persistent disk.** |
| **Durable Database** | **Neon Postgres (Free)** *(recommended)* | **\$0** | **1 GB storage**, 100 CU-hours/mo. Auto-sleeps after 5 min idle and **auto-wakes** in ~1–2s without manual intervention or 30-day deletion. |
| **AI Provider API** | Groq / Gemini / OpenAI | **\$0–usage** | Separate account; Groq & Gemini offer limited free tiers depending on account. |

### Free Database Alternatives Compared
- **Neon Postgres Free (Recommended):** \$0/mo, 1 GB storage, auto-wakes from sleep, does **not** expire after 30 days.
- **Supabase Postgres Free:** \$0/mo, 500 MB DB storage, **automatically pauses after 7 days of low activity** (requires manually clicking Restore in the Supabase dashboard, though data is preserved for up to 1 year).
- **Render Postgres Free (NOT recommended for long-term data):** \$0/mo, 1 GB storage, **expires and permanently deletes data 30 days after creation** unless upgraded (starts at ~\$6.30/mo).

> **Note:** On **Render Free** with **no external database**, data is strictly **temporary/ephemeral** and must **not** be treated as persistent.

---

## Exact Manual Setup Settings

### Step 1: Create a Free Durable Database (Neon)
1. Create a free project in **Neon** (`neon.tech`) — choose a region close to your Render region (e.g., US East or Singapore/Frankfurt).
2. Copy the **PostgreSQL connection string** (`postgresql://...?sslmode=require`). *(Do NOT commit this to Git.)*
3. `backend/requirements.txt` already includes `psycopg[binary]>=3.2.0`, and `backend/app/config.py` automatically normalizes `postgres://` / `postgresql://` → `postgresql+psycopg://`.

### Step 2: Deploy Backend on Render Free (`render.yaml`)
1. Push your local commits to GitHub (`https://github.com/Pavan711kumar/interview-bot-.git`).
2. In Render Dashboard, create a **Blueprint** from the repo (or manually create a **Web Service** with these exact settings):
   - **Name:** `mock-interview-ai-backend`
   - **Runtime:** Python
   - **Root Directory:** `backend`
   - **Plan:** `Free` (\$0/mo)
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`
   - **Health Check Path:** `/api/health`
   - **Disk:** **None** *(Render Free does not allow persistent disks)*
3. Set these **Environment Variables** in Render:

   | Key | Value |
   | --- | --- |
   | `PYTHON_VERSION` | `3.12.10` |
   | `DEBUG` | `false` |
   | `MAX_RESUME_SIZE_MB` | `5` |
   | `RATE_LIMIT_REQUESTS_PER_MIN` | `120` |
   | `DATABASE_URL` | *(secret)* Your Neon Postgres connection string |
   | `ALLOWED_ORIGINS` | `https://<your-frontend>.vercel.app` |
   | `AI_PROVIDER` | `groq`, `openai`, `gemini`, or `anthropic` |
   | `AI_API_KEY` | *(secret)* A fresh, valid API key *(rotate the earlier Gemini key that returned HTTP 401)* |
   | `AI_ANSWER_MODEL` | Exact model ID (e.g., `llama-3.3-70b-versatile`, `gpt-4o-mini`, `gemini-2.5-flash`) |
   | `AI_TRANSCRIPTION_MODEL` | Exact STT model ID (e.g., `whisper-large-v3-turbo`, `gpt-transcribe`, `gemini-2.5-flash`) |

4. Deploy and check `GET https://<your-backend>.onrender.com/api/health`:
   - Confirm `status: "ok"`, `database: "connected"`, `database_backend: "postgresql"`, and `ephemeral_storage_warning: false`.
   - *(If `database_backend` is `"sqlite"` and `ephemeral_storage_warning` is `true`, your data WILL be wiped on restart/redeploy.)*

### Step 3: Configure Frontend on Vercel
1. Open your **frontend** Vercel project → **Settings → General**:
   - **Root Directory:** `frontend`
   - **Framework Preset:** Vite *(uses [frontend/vercel.json](../frontend/vercel.json))*
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
2. In **Settings → Environment Variables**:
   - `VITE_API_BASE_URL=https://<your-backend>.onrender.com`
   - `VITE_WS_BASE_URL=wss://<your-backend>.onrender.com` *(optional; derived from `VITE_API_BASE_URL` if omitted)*
   - **Never** add `AI_API_KEY` or `DATABASE_URL` to Vercel.
3. Trigger a **Redeploy** so Vite bakes `VITE_*` into the build.
4. Delete any separate Vercel **backend** project if you created one earlier.

---

## Always-On Paid Upgrade Path (Optional)

If you later want to eliminate the 15-minute Render Free sleep (~30–60s cold starts):
- **Render Starter Web Service + Neon Free Postgres:** **~\$7.00/mo**
- **Render Starter Web Service + 1 GB Persistent Disk (SQLite):** **~\$7.25/mo**
- **Render Starter Web Service + Render Paid Postgres (256 MB + 1 GB):** **~\$13.30/mo**

---

## Quick Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `404` on `/api/resumes/upload` | `VITE_API_BASE_URL` missing on Vercel | Set `VITE_API_BASE_URL` in Vercel **and redeploy**. |
| First request hangs ~45s then works | Render Free cold start + Neon wake | Expected on free tier after 15 min idle. Open `/api/health` before starting an interview. |
| `ephemeral_storage_warning: true` | `DATABASE_URL` unset on Render Free | Add your Neon Postgres URL to `DATABASE_URL` in Render. |
| `ModuleNotFoundError: No module named 'psycopg'` | Old deploy missing updated `requirements.txt` | Push latest commit containing `psycopg[binary]>=3.2.0` and redeploy Render. |
| CORS error | `ALLOWED_ORIGINS` mismatch | Set exact `https://<your-frontend>.vercel.app` in Render. |
| WebSocket disconnects mid-interview | Render Free idle/restart or network drop | Free tier can restart occasionally; wait for reconnect or keep the tab active during practice. |
| `401 invalid_credentials` in Settings | Invalid/expired API key | Replace `AI_API_KEY` in Render with a valid key. |
