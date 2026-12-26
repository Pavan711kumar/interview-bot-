"""Audio utility helpers for PCM16 conversion, WAV packaging, RMS level, and VAD."""

import io
import math
import struct
import wave


def pcm16_rms(pcm_bytes: bytes) -> float:
    """Return normalized RMS energy in [0.0, 1.0] for little-endian 16-bit mono PCM."""
    sample_count = len(pcm_bytes) // 2
    if sample_count == 0:
        return 0.0
    # Unpack safely even if length is odd
    usable = sample_count * 2
    samples = struct.unpack(f"<{sample_count}h", pcm_bytes[:usable])
    sum_sq = 0.0
    for s in samples:
        norm = s / 32768.0
        sum_sq += norm * norm
    return math.sqrt(sum_sq / sample_count)


def pcm16_to_dbfs(rms: float) -> float:
    if rms <= 1e-6:
        return -96.0
    return max(-96.0, round(20.0 * math.log10(rms), 1))


def pcm16_duration_ms(pcm_bytes: bytes, sample_rate: int = 16000, channels: int = 1) -> int:
    bytes_per_sample = 2 * max(channels, 1)
    if sample_rate <= 0 or bytes_per_sample <= 0:
        return 0
    return int(round((len(pcm_bytes) / (sample_rate * bytes_per_sample)) * 1000))


def wrap_pcm16_as_wav(pcm_bytes: bytes, sample_rate: int = 16000, channels: int = 1) -> bytes:
    """Wrap raw little-endian PCM16 samples in a standard RIFF/WAV container."""
    if len(pcm_bytes) % 2 == 1:
        pcm_bytes = pcm_bytes[:-1]
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)  # 16-bit PCM
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def is_speech_frame(pcm_bytes: bytes, threshold: float = 0.015) -> tuple[bool, float]:
    rms = pcm16_rms(pcm_bytes)
    return rms >= threshold, rms


def normalize_text_for_dedup(text: str) -> str:
    return " ".join(
        "".join(ch.lower() if ch.isalnum() or ch.isspace() else " " for ch in (text or "")).split()
    )
