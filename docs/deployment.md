# Deployment Guide: Vercel (Frontend) + Render (Backend)

This architecture keeps the **React/Vite frontend on Vercel** and runs the **FastAPI + WebSocket backend on Render** with persistent storage.

## Why Not Backend on Vercel?
- **No WebSockets:** Vercel Serverless Functions cannot hold persistent `WS /ws/interview/{session_id}` connections required for live audio streaming, STT, and streaming answers.
- **No persistent SQLite filesystem:** Vercel functions are stateless and read-only (outside ephemeral `/tmp`).
- **Local dev proxy absent in prod:** Vite's `/api` and `/ws` proxy only runs during `npm run dev`. In production, `VITE_API_BASE_URL` must point directly to your Render backend URL.

---

## Option A — Recommended: Render Blueprint (`render.yaml`) + SQLite Persistent Disk

The repository root includes [render.yaml](../render.yaml) configured for:
- **Runtime:** Python `3.12.10` (`rootDir: backend`)
- **Single worker:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1` *(required for SQLite + in-memory WebSocket/rate-limiter state)*
- **Health check:** `GET /api/health`
- **Persistent disk:** 1 GB mounted at `/var/data` (`DATABASE_URL=sqlite:////var/data/interview_assistant.db`)

### Step 1: Deploy Backend on Render
1. Push the updated repository to GitHub (when ready).
2. In Render Dashboard: **New → Blueprint** → connect your GitHub repo (`interview-bot-`).
3. Render reads `render.yaml` and prompts for the `sync: false` environment variables:
   - `ALLOWED_ORIGINS`: Your Vercel frontend URL, e.g. `https://<your-frontend>.vercel.app` *(comma-separated if you have multiple domains; trailing slashes are stripped automatically)*
   - `AI_PROVIDER`: `groq`, `openai`, `gemini`, or `anthropic` *(note: Anthropic has no native STT)*
   - `AI_API_KEY`: Your **valid** provider API key *(never commit this to Git)*
   - `AI_ANSWER_MODEL`: Exact model ID (e.g., `llama-3.3-70b-versatile`, `gpt-4o-mini`, or `gemini-2.5-flash`)
   - `AI_TRANSCRIPTION_MODEL`: Exact STT model ID (e.g., `whisper-large-v3-turbo`, `gpt-transcribe`, or `gemini-2.5-flash`)
4. Deploy and copy your Render backend URL (e.g. `https://mock-interview-ai-backend.onrender.com`).
5. Confirm `GET https://<your-backend>.onrender.com/` and `GET https://<your-backend>.onrender.com/api/health` both return HTTP `200`.

### Step 2: Deploy Frontend on Vercel
1. Open your **frontend** project in Vercel (**Settings → General**):
   - **Root Directory:** `frontend`
   - **Framework Preset:** Vite *(auto-read from [frontend/vercel.json](../frontend/vercel.json))*
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
2. In **Settings → Environment Variables**, add:
   - `VITE_API_BASE_URL=https://<your-backend>.onrender.com` *(no trailing slash; trailing slashes are also stripped automatically)*
   - `VITE_WS_BASE_URL=wss://<your-backend>.onrender.com` *(optional — derived automatically from `VITE_API_BASE_URL` if omitted)*
   - **Never** add `AI_API_KEY` to Vercel!
3. Trigger a **Redeploy** so Vite bakes the new `VITE_*` variables into the production bundle.
4. Remove the broken **backend** Vercel project (if you created a separate one) so you aren't paying for or hitting an unused deployment.

---

## Option B — Migrating to Managed PostgreSQL (Render Postgres / Neon / Supabase)

If you want multi-instance scaling or managed database backups later:
1. Add `psycopg[binary]>=3.2.0` to `backend/requirements.txt`.
2. Remove the `disk:` section from `render.yaml`.
3. Set `DATABASE_URL` to your PostgreSQL connection string. The backend automatically normalizes `postgres://` and `postgresql://` URLs to `postgresql+psycopg://` and enables `pool_pre_ping=True`.

---

## Estimated Monthly Costs

| Component | Tier | Estimated Cost | Important Limitations |
| --- | --- | --- | --- |
| **Vercel (Frontend)** | Hobby | **$0/mo** | Non-commercial/personal use limits apply. |
| **Render Web Service** | Starter (`0.5 CPU / 512 MB`) | **~$7.00/mo** | Always-on (no 15-min sleep / 60s cold starts). Free tier sleeps and **cannot** attach persistent disks. |
| **Render Persistent Disk** | 1 GB | **~$0.25/mo** | Locks web service to 1 instance (matches `--workers 1`). |
| **Alternative: Render Postgres** | Paid `0.1c-256mb` + 1 GB | **~$6.30/mo** *(replaces $0.25 disk)* | Free Render Postgres expires after **30 days** and deletes data. |
| **AI Provider API** | OpenAI / Groq / Gemini | **Pay-as-you-go** | Separate from hosting; Groq/Gemini offer limited free tiers depending on account. |

**Recommended minimum always-on total (SQLite on persistent disk):** **~$7.25/mo** + AI API usage.

---

## Post-Deploy Verification Checklist

1. Open `https://<your-backend>.onrender.com/api/health` → confirm `status: "ok"` and `database: "connected"`.
2. Open `https://<your-frontend>.vercel.app` → go to **Settings → Verify Credentials** → confirm `validation_status: "valid"`.
3. Upload a PDF/DOCX/TXT resume on **Resume Manager** → confirm HTTP `201`, refresh page, and verify it persists.
4. Start a session in **Interview Setup**, verify **WS: Connected** on **Live Interview**, and test **Audio Diagnostics**.

## Quick Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `404` on `/api/resumes/upload` | `VITE_API_BASE_URL` missing or not baked in | Set `VITE_API_BASE_URL` in Vercel **and redeploy**. |
| CORS error in browser console | `ALLOWED_ORIGINS` doesn't match Vercel URL | Set exact `https://<your-frontend>.vercel.app` in Render env vars. |
| WebSocket fails (`WS: Disconnected`) | Frontend calling `wss://<vercel>` or backend on Vercel | Confirm backend is on Render and `VITE_API_BASE_URL` / `VITE_WS_BASE_URL` points to Render. |
| `401 invalid_credentials` in Settings | Invalid/expired/misformatted `AI_API_KEY` | Generate a fresh key from your AI provider and update `AI_API_KEY` in Render. |
| Resumes vanish after redeploy | Missing persistent disk or wrong `DATABASE_URL` | Confirm disk mounted at `/var/data` and `DATABASE_URL=sqlite:////var/data/interview_assistant.db`. |
