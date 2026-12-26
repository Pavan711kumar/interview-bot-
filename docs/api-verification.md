# AI Provider API Verification Summary

All provider endpoints, models, and authentication headers were checked against current official provider documentation before implementation. Runtime verification is available anytime in **Settings → Verify Credentials** (`GET /api/settings/ai-status`).

| Provider | Auth Header | Answer Endpoint (SSE Streaming) | STT Endpoint & Audio Format | Current Notes |
| --- | --- | --- | --- | --- |
| **OpenAI** (`openai`) | `Authorization: Bearer <key>` | `POST https://api.openai.com/v1/chat/completions` | `POST https://api.openai.com/v1/audio/transcriptions` (multipart WAV, max 25 MB) | Recommended STT model: `gpt-transcribe` (`whisper-1` and `gpt-4o-transcribe` are deprecated, shutting down Feb 26, 2027). Answer models: `gpt-4o-mini`, `gpt-4o`. |
| **Groq** (`groq`) | `Authorization: Bearer <key>` | `POST https://api.groq.com/openai/v1/chat/completions` | `POST https://api.groq.com/openai/v1/audio/transcriptions` (multipart WAV, max 100 MB) | Fastest chunked STT adapter (`whisper-large-v3-turbo` or `whisper-large-v3`). Answer models: `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`. |
| **Google Gemini** (`gemini`) | `x-goog-api-key: <key>` | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse` | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (inline base64 `audio/wav`) | Works with multimodal Gemini models (`gemini-2.5-flash`) and `gemini-transcribe-1` where enabled. For sub-second bidirectional audio streaming, Gemini Live API (`gemini-transcribe-live-1`) is offered over stateful v1beta WebSockets. |
| **Anthropic** (`anthropic`) | `x-api-key: <key>`, `anthropic-version: 2023-06-01` | `POST https://api.anthropic.com/v1/messages` | **Not natively supported** | Answer generation and question classification work; STT returns a clear `stt_not_supported` error without substituting another paid provider. |

## Runtime Validation Behavior

When `GET /api/settings/ai-status` is called:
- Keys are **never** returned in full — only a masked preview (e.g., `gsk_****9x2a`).
- The backend queries the provider's official `/models` endpoint to confirm both credential validity and model visibility.
- Specific errors are surfaced clearly for:
  - Missing `AI_PROVIDER` / `AI_API_KEY` (`not_configured` / `missing_key`)
  - Invalid/expired keys (`invalid_credentials`, HTTP 401/403)
  - Missing/unavailable models (`model_not_found`, HTTP 404)
  - Quota exhaustion / rate limiting (`rate_limit_or_quota`, HTTP 429)
  - Unsupported audio or request payload (`bad_request`, HTTP 400)
  - Provider lacking native STT (`stt_not_supported`, HTTP 501)
