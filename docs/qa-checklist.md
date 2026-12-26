# QA Test Matrix & Manual Verification Instructions

Status labels are strictly honest: nothing is marked **Passed** unless actually verified.

## 1. Automated Tests (Backend & Frontend Build)

| Test Area | Status | Notes |
| --- | --- | --- |
| PCM16 RMS, dBFS, VAD silence vs speech, WAV container | Verified by pytest (`test_audio_utils.py`) | Exact run results reported after execution. |
| Resume TXT/PDF/DOCX extraction, scanned PDF rejection, unsupported extension rejection | Verified by pytest (`test_resume_parser.py`) | Uses real PyMuPDF & python-docx in-memory files. |
| Direct, indirect, follow-up, greeting/audio-check ignore, duplicate, incomplete detection | Verified by pytest (`test_question_detector.py`) | Covers deterministic rule engine. |
| Secret redaction, HTTP 400/401/404/429 error mapping, unconfigured/invalid provider, Anthropic STT disclosure | Verified by pytest (`test_ai_provider.py`) | No fake live API keys used. |
| Profile CRUD, Resume upload/edit, consent rejection, session lifecycle, `/api/questions/detect`, WS bad-token rejection | Verified by pytest (`test_api.py`) | Uses isolated in-memory SQLite database. |
| TypeScript strict check + Vite production bundle | Verified by `npm run build` | Exact run results reported after execution. |

## 2. Previously Completed Baseline Proof of Concept (Signal Detection Only)

| Scenario | Status | Notes |
| --- | --- | --- |
| Normal Chrome tab audio capture | Manually tested and passed (baseline POC) | Signal detection only; STT/recording not yet tested on laptop. |
| Google Meet Web incoming audio detection | Manually tested and passed (baseline POC) | Student voice exclusion was NOT independently tested in Meet. |
| Zoom Desktop incoming audio (window/system share) | Manually tested and passed (baseline POC) | Signal detection only. |
| Redmi Buds 5 Bluetooth headphones compatibility | Manually tested and passed (baseline POC) | Verify playback clarity again with local MediaRecorder test. |
| Zoom student mic exclusion while remote muted | Manually tested and passed (baseline POC) | Passed in that specific configuration only. |
| Stop Listening & Stop Sharing cleanup | Manually tested and passed (baseline POC) | Re-verify after full AudioWorklet + WS integration. |

## 3. Manual Verification Tests Required on Your Laptop

Because external meeting audio, physical headphones, browser permissions, and live paid API credentials cannot be exercised inside an automated headless check, run these steps locally:

| Scenario | Status | How to Test |
| --- | --- | --- |
| Google Meet Web full pipeline (STT + Q detection + answer) | Not tested | Open Google Meet in Chrome, start session in **Interview Setup**, click **Connect Audio**, pick the Meet tab with **Share tab audio** checked. Have partner ask: *"Explain your final year project."* |
| Zoom Web (Browser tab audio) | Not tested | Open Zoom Web in Chrome/Edge, repeat Diagnostics + Live test. |
| Microsoft Teams Web / Desktop | Not tested | Run in **Audio Diagnostics** first with explicit consent; document whether audio track appears. |
| Audio Diagnostics local recording & playback | Not tested | On **Audio Diagnostics**, check consent → **Connect Audio** → **Start Test Recording** (10s) → **Stop Recording** → play back audio → verify interviewer clarity, student voice exclusion, and Bluetooth audio → **Clear Recording**. |
| Unexpected system audio / notifications | Not tested | Trigger a Windows notification chime during Zoom Desktop system-audio capture and check waveform/transcript. |
| Permission denied & sharing cancelled | Not tested | Click **Connect Audio** → click **Cancel** in native picker → verify clear error banner and clean state. |
| Browser "Stop sharing" button recovery | Not tested | Click Chrome's floating **Stop sharing** bar → confirm status shifts to **Connection lost** and tracks release. |
| Audio tracks unavailable | Not tested | Select a tab/window **without** checking "Share audio" → confirm explicit rejection message. |
| Live AI credentials (valid key, invalid key, quota/429) | Not tested | Configure real `.env`, visit **Settings → Verify Credentials**. Test with a bad key temporarily to confirm masked error display. |
| End-to-end STT accuracy (`en-IN` Indian English) & latency | Not tested | Record actual STT ms, TTFT ms, and Total ms shown in Live Transcript and History summary. |
| Resume-grounded answers & follow-ups | Not tested | Upload your real PDF/DOCX resume, verify fields, run *"Tell me about yourself"* followed by *"Can you explain that project in more detail?"* and confirm no hallucinated employers/metrics. |
| Stop Listening & History persistence | Not tested | Click **Stop**, verify redirect to **History**, confirm summary includes evaluation scope disclaimer. |
