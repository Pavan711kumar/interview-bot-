"""Unified AI provider adapter for OpenAI, Groq, Google Gemini, and Anthropic.

All API calls are executed server-side using environment variables:
  AI_PROVIDER, AI_API_KEY, AI_ANSWER_MODEL, AI_TRANSCRIPTION_MODEL

Never logs or returns the full API key.
"""

import asyncio
import base64
import json
import logging
import re
import weakref
from typing import Any, AsyncIterator

import httpx

from app.config import Settings, get_settings
from app.services.security import redact_secrets

logger = logging.getLogger(__name__)

_HTTP_CLIENTS: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, httpx.AsyncClient]" = (
    weakref.WeakKeyDictionary()
)


def _get_http_client() -> httpx.AsyncClient:
    """Return a keep-alive AsyncClient scoped to the running event loop.

    Reusing connections avoids repeated DNS/TCP/TLS handshakes across
    consecutive STT -> question detect -> streaming answer calls.
    """
    loop = asyncio.get_running_loop()
    client = _HTTP_CLIENTS.get(loop)
    if client is None or client.is_closed:
        client = httpx.AsyncClient(
            timeout=httpx.Timeout(60.0, connect=10.0),
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10, keepalive_expiry=60.0),
        )
        _HTTP_CLIENTS[loop] = client
    return client

SUPPORTED_PROVIDERS = {"openai", "groq", "gemini", "anthropic"}

PROVIDER_META: dict[str, dict[str, Any]] = {
    "openai": {
        "base_url": "https://api.openai.com/v1",
        "supports_native_stt": True,
        "stt_mode": "chunked_rest",
        "stt_notes": (
            "Uses OpenAI /v1/audio/transcriptions with controlled WAV segmentation (max 25 MB/chunk). "
            "Recommended model: gpt-transcribe (legacy whisper-1 / gpt-4o-transcribe are scheduled "
            "for deprecation on Feb 26, 2027). Typical latency: 0.8s–2.5s per finalized utterance."
        ),
        "recommended_answer_models": ["gpt-4o-mini", "gpt-4o"],
        "recommended_stt_models": ["gpt-transcribe", "gpt-4o-mini-transcribe", "whisper-1"],
    },
    "groq": {
        "base_url": "https://api.groq.com/openai/v1",
        "supports_native_stt": True,
        "stt_mode": "chunked_rest",
        "stt_notes": (
            "Uses Groq /openai/v1/audio/transcriptions (OpenAI-compatible) with controlled WAV "
            "segmentation (max 100 MB/chunk). Recommended model: whisper-large-v3-turbo for low latency "
            "or whisper-large-v3 for highest accuracy. Typical latency: 0.3s–1.2s per utterance."
        ),
        "recommended_answer_models": ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
        "recommended_stt_models": ["whisper-large-v3-turbo", "whisper-large-v3"],
    },
    "gemini": {
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "supports_native_stt": True,
        "stt_mode": "chunked_multimodal",
        "stt_notes": (
            "Uses Gemini v1beta generateContent with inline WAV audio for controlled utterance "
            "transcription (works with Gemini multimodal models and gemini-transcribe-1 where enabled). "
            "Note: For sub-second bidirectional streaming, Gemini Live API (gemini-transcribe-live-1) "
            "is available over stateful WebSockets in v1beta. Typical chunked latency: 0.7s–2.2s."
        ),
        "recommended_answer_models": ["gemini-2.5-flash", "gemini-2.5-pro"],
        "recommended_stt_models": ["gemini-2.5-flash", "gemini-transcribe-1"],
    },
    "anthropic": {
        "base_url": "https://api.anthropic.com/v1",
        "supports_native_stt": False,
        "stt_mode": "unsupported",
        "stt_notes": (
            "Anthropic does not provide a native speech-to-text endpoint. Answer generation and "
            "question classification work with Anthropic, but live audio transcription requires "
            "switching AI_PROVIDER to openai, groq, or gemini (or configuring a separate STT adapter). "
            "No other provider is substituted automatically."
        ),
        "recommended_answer_models": ["claude-sonnet-4-20250514", "claude-3-5-haiku-20241022"],
        "recommended_stt_models": [],
    },
}


class AIProviderError(RuntimeError):
    """Structured error surfaced cleanly to API and WebSocket clients."""

    def __init__(self, message: str, code: str = "provider_error", status_code: int | None = None):
        super().__init__(redact_secrets(message))
        self.message = redact_secrets(message)
        self.code = code
        self.status_code = status_code


def _map_http_error(provider: str, status_code: int, body_text: str) -> AIProviderError:
    safe_body = redact_secrets(body_text)[:300]
    if status_code in (401, 403):
        return AIProviderError(
            f"Authentication failed with {provider} (HTTP {status_code}). Verify AI_API_KEY.",
            code="invalid_credentials",
            status_code=status_code,
        )
    if status_code == 404:
        return AIProviderError(
            f"Requested model or endpoint was not found on {provider} (HTTP 404). "
            f"Verify AI_ANSWER_MODEL / AI_TRANSCRIPTION_MODEL. Details: {safe_body}",
            code="model_not_found",
            status_code=status_code,
        )
    if status_code == 429:
        return AIProviderError(
            f"Rate limit or quota exhausted on {provider} (HTTP 429). Details: {safe_body}",
            code="rate_limit_or_quota",
            status_code=status_code,
        )
    if status_code == 400:
        return AIProviderError(
            f"Invalid request or unsupported audio/model format on {provider} (HTTP 400). Details: {safe_body}",
            code="bad_request",
            status_code=status_code,
        )
    return AIProviderError(
        f"{provider} returned HTTP {status_code}. Details: {safe_body}",
        code="upstream_error",
        status_code=status_code,
    )


def _require_configured(settings: Settings) -> str:
    provider = settings.normalized_provider
    if not provider:
        raise AIProviderError(
            "AI_PROVIDER is not configured. Set AI_PROVIDER, AI_API_KEY, AI_ANSWER_MODEL, "
            "and AI_TRANSCRIPTION_MODEL in the backend .env file.",
            code="not_configured",
            status_code=503,
        )
    if provider not in SUPPORTED_PROVIDERS:
        raise AIProviderError(
            f"Unsupported AI_PROVIDER='{provider}'. Supported values: {', '.join(sorted(SUPPORTED_PROVIDERS))}.",
            code="unsupported_provider",
            status_code=400,
        )
    if not settings.ai_api_key.strip():
        raise AIProviderError(
            f"AI_API_KEY is missing for provider '{provider}'. Add it to your backend .env file.",
            code="missing_api_key",
            status_code=503,
        )
    return provider


def _normalize_model_id(provider: str, model: str) -> str:
    cleaned = model.strip()
    if provider == "gemini":
        cleaned = re.sub(r"^models/", "", cleaned, flags=re.IGNORECASE)
    return cleaned


def get_answer_model(settings: Settings) -> str:
    model = _normalize_model_id(settings.normalized_provider, settings.ai_answer_model)
    if model:
        return model
    meta = PROVIDER_META.get(settings.normalized_provider, {})
    recs = meta.get("recommended_answer_models", [])
    return recs[0] if recs else ""


def get_transcription_model(settings: Settings) -> str:
    model = _normalize_model_id(settings.normalized_provider, settings.ai_transcription_model)
    if model:
        return model
    meta = PROVIDER_META.get(settings.normalized_provider, {})
    recs = meta.get("recommended_stt_models", [])
    return recs[0] if recs else ""


async def validate_provider_configuration(settings: Settings | None = None) -> dict[str, Any]:
    """Validate provider credentials and check configured models against official /models API."""
    cfg = settings or get_settings()
    provider = cfg.normalized_provider
    meta = PROVIDER_META.get(provider, {})

    base_info: dict[str, Any] = {
        "provider": provider or "unconfigured",
        "configured": cfg.is_ai_configured and provider in SUPPORTED_PROVIDERS,
        "key_masked": cfg.masked_key(),
        "answer_model": get_answer_model(cfg),
        "transcription_model": get_transcription_model(cfg),
        "supports_native_stt": bool(meta.get("supports_native_stt", False)),
        "stt_mode": meta.get("stt_mode", "unconfigured"),
        "stt_notes": meta.get(
            "stt_notes",
            "Configure AI_PROVIDER (openai, groq, gemini, or anthropic) and AI_API_KEY in backend .env.",
        ),
        "validation_status": "unconfigured",
        "validation_message": "AI provider is not configured. Local features work without an API key.",
        "available_models_sample": [],
    }

    if not provider:
        return base_info
    if provider not in SUPPORTED_PROVIDERS:
        base_info["validation_status"] = "invalid_provider"
        base_info["validation_message"] = (
            f"Unsupported AI_PROVIDER='{provider}'. Use openai, groq, gemini, or anthropic."
        )
        return base_info
    if not cfg.ai_api_key.strip():
        base_info["validation_status"] = "missing_key"
        base_info["validation_message"] = f"AI_API_KEY is empty for provider '{provider}'."
        return base_info

    key = cfg.ai_api_key.strip()
    try:
        client = _get_http_client()
        if True:
            if provider in ("openai", "groq"):
                resp = await client.get(
                    f"{meta['base_url']}/models",
                    headers={"Authorization": f"Bearer {key}"},
                    timeout=12.0,
                )
                if resp.status_code >= 400:
                    err = _map_http_error(provider, resp.status_code, resp.text)
                    base_info["validation_status"] = err.code
                    base_info["validation_message"] = err.message
                    return base_info
                data = resp.json()
                model_ids = sorted([m.get("id", "") for m in data.get("data", []) if m.get("id")])
            elif provider == "gemini":
                resp = await client.get(
                    f"{meta['base_url']}/models",
                    headers={"x-goog-api-key": key},
                    timeout=12.0,
                )
                if resp.status_code >= 400:
                    err = _map_http_error(provider, resp.status_code, resp.text)
                    base_info["validation_status"] = err.code
                    base_info["validation_message"] = err.message
                    return base_info
                data = resp.json()
                model_ids = sorted(
                    [m.get("name", "").replace("models/", "") for m in data.get("models", []) if m.get("name")]
                )
            else:  # anthropic
                resp = await client.get(
                    f"{meta['base_url']}/models",
                    headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
                    timeout=12.0,
                )
                if resp.status_code >= 400:
                    err = _map_http_error(provider, resp.status_code, resp.text)
                    base_info["validation_status"] = err.code
                    base_info["validation_message"] = err.message
                    return base_info
                data = resp.json()
                model_ids = sorted([m.get("id", "") for m in data.get("data", []) if m.get("id")])

        base_info["available_models_sample"] = model_ids[:20]
        warnings = []
        ans_model = base_info["answer_model"]
        stt_model = base_info["transcription_model"]
        if ans_model and model_ids and ans_model not in model_ids:
            warnings.append(f"AI_ANSWER_MODEL '{ans_model}' not found in provider model list.")
        if stt_model and meta.get("supports_native_stt") and model_ids and stt_model not in model_ids:
            warnings.append(f"AI_TRANSCRIPTION_MODEL '{stt_model}' not found in provider model list.")

        if warnings:
            base_info["validation_status"] = "warning"
            base_info["validation_message"] = (
                f"Credentials valid for {provider}, but check model names: " + " ".join(warnings)
            )
        else:
            base_info["validation_status"] = "valid"
            base_info["validation_message"] = (
                f"Credentials and configured models verified against {provider} ({len(model_ids)} models visible)."
            )
        return base_info
    except httpx.TimeoutException:
        base_info["validation_status"] = "timeout"
        base_info["validation_message"] = f"Timed out while reaching {provider} API."
        return base_info
    except httpx.HTTPError as exc:
        base_info["validation_status"] = "network_error"
        base_info["validation_message"] = redact_secrets(f"Network error contacting {provider}: {exc}")
        return base_info


async def generate_text_complete(
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.3,
    max_tokens: int = 700,
    json_mode: bool = False,
) -> tuple[str, str]:
    """Run a non-streaming completion and return (text, model_used)."""
    chunks: list[str] = []
    model_used = ""
    async for chunk, model in stream_text_completion(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=temperature,
        max_tokens=max_tokens,
        json_mode=json_mode,
        prefer_non_stream=True,
    ):
        if model:
            model_used = model
        chunks.append(chunk)
    return "".join(chunks).strip(), model_used


async def stream_text_completion(
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.35,
    max_tokens: int = 900,
    json_mode: bool = False,
    prefer_non_stream: bool = False,
) -> AsyncIterator[tuple[str, str]]:
    """Yield (text_delta, model_used) tuples from the configured provider."""
    cfg = get_settings()
    provider = _require_configured(cfg)
    model = get_answer_model(cfg)
    if not model:
        raise AIProviderError(
            f"AI_ANSWER_MODEL is not set for provider '{provider}'.",
            code="missing_model",
            status_code=400,
        )
    key = cfg.ai_api_key.strip()
    meta = PROVIDER_META[provider]

    try:
        client = _get_http_client()
        if True:
            if provider in ("openai", "groq"):
                headers = {
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                }
                payload: dict[str, Any] = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "stream": not prefer_non_stream,
                }
                if json_mode:
                    payload["response_format"] = {"type": "json_object"}

                url = f"{meta['base_url']}/chat/completions"
                if prefer_non_stream:
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise _map_http_error(provider, resp.status_code, resp.text)
                    data = resp.json()
                    text = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                    yield text, model
                    return

                async with client.stream("POST", url, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        raw = await resp.aread()
                        raise _map_http_error(provider, resp.status_code, raw.decode("utf-8", errors="replace"))
                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if data_str == "[DONE]":
                            break
                        try:
                            event = json.loads(data_str)
                            delta = event.get("choices", [{}])[0].get("delta", {}).get("content", "")
                            if delta:
                                yield delta, model
                        except json.JSONDecodeError:
                            continue

            elif provider == "gemini":
                headers = {
                    "x-goog-api-key": key,
                    "Content-Type": "application/json",
                }
                gen_config: dict[str, Any] = {
                    "temperature": temperature,
                    "maxOutputTokens": max_tokens,
                }
                if json_mode:
                    gen_config["responseMimeType"] = "application/json"
                payload = {
                    "system_instruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                    "generationConfig": gen_config,
                }
                if prefer_non_stream:
                    url = f"{meta['base_url']}/models/{model}:generateContent"
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise _map_http_error(provider, resp.status_code, resp.text)
                    data = resp.json()
                    parts = (
                        data.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [])
                    )
                    text = "".join(p.get("text", "") for p in parts)
                    yield text, model
                    return

                url = f"{meta['base_url']}/models/{model}:streamGenerateContent?alt=sse"
                async with client.stream("POST", url, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        raw = await resp.aread()
                        raise _map_http_error(provider, resp.status_code, raw.decode("utf-8", errors="replace"))
                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        try:
                            event = json.loads(data_str)
                            parts = (
                                event.get("candidates", [{}])[0]
                                .get("content", {})
                                .get("parts", [])
                            )
                            delta = "".join(p.get("text", "") for p in parts)
                            if delta:
                                yield delta, model
                        except json.JSONDecodeError:
                            continue

            elif provider == "anthropic":
                headers = {
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                    "Content-Type": "application/json",
                }
                payload = {
                    "model": model,
                    "system": system_prompt,
                    "messages": [{"role": "user", "content": user_prompt}],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "stream": not prefer_non_stream,
                }
                url = f"{meta['base_url']}/messages"
                if prefer_non_stream:
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise _map_http_error(provider, resp.status_code, resp.text)
                    data = resp.json()
                    text = "".join(
                        block.get("text", "")
                        for block in data.get("content", [])
                        if block.get("type") == "text"
                    )
                    yield text, model
                    return

                async with client.stream("POST", url, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        raw = await resp.aread()
                        raise _map_http_error(provider, resp.status_code, raw.decode("utf-8", errors="replace"))
                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        try:
                            event = json.loads(data_str)
                            if event.get("type") == "content_block_delta":
                                delta = event.get("delta", {}).get("text", "")
                                if delta:
                                    yield delta, model
                        except json.JSONDecodeError:
                            continue
    except AIProviderError:
        raise
    except httpx.TimeoutException as exc:
        raise AIProviderError(
            f"Timed out waiting for {provider} ({model}): {exc}",
            code="timeout",
            status_code=504,
        ) from exc
    except httpx.HTTPError as exc:
        raise AIProviderError(
            f"Network error calling {provider}: {exc}",
            code="network_error",
            status_code=502,
        ) from exc


async def transcribe_wav_bytes(
    wav_bytes: bytes,
    language: str = "en-IN",
    prompt_hint: str = "",
) -> tuple[str, str]:
    """Transcribe a WAV audio buffer via the configured provider. Returns (text, model_used)."""
    cfg = get_settings()
    provider = _require_configured(cfg)
    meta = PROVIDER_META[provider]

    if not meta.get("supports_native_stt"):
        raise AIProviderError(
            meta.get("stt_notes", f"Provider '{provider}' does not support speech-to-text."),
            code="stt_not_supported",
            status_code=501,
        )

    model = get_transcription_model(cfg)
    if not model:
        raise AIProviderError(
            f"AI_TRANSCRIPTION_MODEL is not set for provider '{provider}'.",
            code="missing_model",
            status_code=400,
        )
    key = cfg.ai_api_key.strip()
    iso_lang = "en" if language.startswith("en") else language

    try:
        client = _get_http_client()
        if True:
            if provider in ("openai", "groq"):
                url = f"{meta['base_url']}/audio/transcriptions"
                headers = {"Authorization": f"Bearer {key}"}
                files = {"file": ("utterance.wav", wav_bytes, "audio/wav")}
                data: dict[str, str] = {"model": model, "language": iso_lang}
                if prompt_hint:
                    data["prompt"] = prompt_hint[:200]
                resp = await client.post(url, headers=headers, files=files, data=data, timeout=30.0)
                if resp.status_code >= 400:
                    raise _map_http_error(provider, resp.status_code, resp.text)
                payload = resp.json()
                return (payload.get("text") or "").strip(), model

            if provider == "gemini":
                url = f"{meta['base_url']}/models/{model}:generateContent"
                headers = {
                    "x-goog-api-key": key,
                    "Content-Type": "application/json",
                }
                audio_b64 = base64.b64encode(wav_bytes).decode("ascii")
                accent_note = "Indian English or general English" if language == "en-IN" else "English"
                instruction = (
                    f"Transcribe the spoken {accent_note} audio accurately verbatim. "
                    "Output ONLY the transcribed speech with proper punctuation. "
                    "If there is only silence, noise, or unintelligible audio, output an empty string. "
                    "Do not answer questions or add commentary."
                )
                if prompt_hint:
                    instruction += f" Context terms: {prompt_hint[:200]}"
                body = {
                    "contents": [
                        {
                            "role": "user",
                            "parts": [
                                {"text": instruction},
                                {"inlineData": {"mimeType": "audio/wav", "data": audio_b64}},
                            ],
                        }
                    ],
                    "generationConfig": {"temperature": 0.0, "maxOutputTokens": 400},
                }
                resp = await client.post(url, headers=headers, json=body, timeout=30.0)
                if resp.status_code >= 400:
                    raise _map_http_error(provider, resp.status_code, resp.text)
                res_data = resp.json()
                parts = (
                    res_data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [])
                )
                text = "".join(p.get("text", "") for p in parts).strip()
                # Filter common empty-silence hallucinations
                if text.lower() in {"", "[silence]", "(silence)", "silence", "none", "no speech"}:
                    return "", model
                return text, model

            raise AIProviderError(
                f"Transcription adapter is not implemented for provider '{provider}'.",
                code="stt_not_supported",
                status_code=501,
            )
    except AIProviderError:
        raise
    except httpx.TimeoutException as exc:
        raise AIProviderError(
            f"Transcription timed out on {provider} ({model}): {exc}",
            code="timeout",
            status_code=504,
        ) from exc
    except httpx.HTTPError as exc:
        raise AIProviderError(
            f"Network error during transcription with {provider}: {exc}",
            code="network_error",
            status_code=502,
        ) from exc
