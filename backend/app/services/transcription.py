"""Speech-to-text service wrapping PCM16 buffering, WAV conversion, hallucination guards, and deduplication."""

import re
import time
from dataclasses import dataclass

from app.services.ai_provider import transcribe_wav_bytes
from app.services.audio_utils import normalize_text_for_dedup, pcm16_duration_ms, wrap_pcm16_as_wav

# Known Whisper silence hallucination phrases to suppress
_HALLUCINATION_PHRASES = {
    "thank you for watching",
    "thanks for watching",
    "please subscribe",
    "subscribe to my channel",
    "you",
    "thank you",
    "subtitles by",
    "amara org",
    "mbc",
}


@dataclass
class TranscriptionResult:
    text: str
    model_used: str
    latency_ms: int
    duration_ms: int
    is_duplicate: bool = False


class TranscriptionDeduplicator:
    """Prevents repeated identical transcripts from overlapping audio buffers."""

    def __init__(self, window_size: int = 8) -> None:
        self._recent: list[tuple[str, float]] = []
        self._window_size = window_size

    def check_and_record(self, text: str, ttl_seconds: float = 12.0) -> bool:
        """Return True if text is considered a duplicate of a recent utterance."""
        norm = normalize_text_for_dedup(text)
        if not norm:
            return True
        now = time.monotonic()
        self._recent = [(t, ts) for t, ts in self._recent if now - ts <= ttl_seconds]
        for prev, _ts in self._recent:
            if prev == norm:
                return True
        self._recent.append((norm, now))
        if len(self._recent) > self._window_size:
            self._recent.pop(0)
        return False


def _is_likely_hallucination(text: str, duration_ms: int) -> bool:
    norm = normalize_text_for_dedup(text)
    if not norm:
        return True
    if norm in _HALLUCINATION_PHRASES and duration_ms < 2200:
        return True
    if re.fullmatch(r"[\W_]+", text.strip()):
        return True
    # Filter bracketed non-speech tags like [Music], (applause)
    if re.fullmatch(r"[\[(].{1,30}[\])]", text.strip()):
        return True
    return False


async def transcribe_pcm16_segment(
    pcm_bytes: bytes,
    sample_rate: int = 16000,
    language: str = "en-IN",
    prompt_hint: str = "",
    deduplicator: TranscriptionDeduplicator | None = None,
    is_partial: bool = False,
) -> TranscriptionResult:
    """Convert raw PCM16 mono bytes to WAV and transcribe via the configured provider."""
    duration_ms = pcm16_duration_ms(pcm_bytes, sample_rate=sample_rate, channels=1)
    if duration_ms < 250:
        return TranscriptionResult(text="", model_used="", latency_ms=0, duration_ms=duration_ms)

    wav_bytes = wrap_pcm16_as_wav(pcm_bytes, sample_rate=sample_rate, channels=1)
    t0 = time.perf_counter()
    text, model_used = await transcribe_wav_bytes(
        wav_bytes=wav_bytes,
        language=language,
        prompt_hint=prompt_hint,
    )
    latency_ms = int(round((time.perf_counter() - t0) * 1000))

    cleaned = " ".join((text or "").split())
    if _is_likely_hallucination(cleaned, duration_ms):
        return TranscriptionResult(
            text="",
            model_used=model_used,
            latency_ms=latency_ms,
            duration_ms=duration_ms,
        )

    is_dup = False
    if not is_partial and deduplicator is not None:
        is_dup = deduplicator.check_and_record(cleaned)

    return TranscriptionResult(
        text=cleaned,
        model_used=model_used,
        latency_ms=latency_ms,
        duration_ms=duration_ms,
        is_duplicate=is_dup,
    )
