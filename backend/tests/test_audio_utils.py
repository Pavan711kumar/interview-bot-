import math
import struct
import wave
import io

from app.services.audio_utils import (
    is_speech_frame,
    normalize_text_for_dedup,
    pcm16_duration_ms,
    pcm16_rms,
    pcm16_to_dbfs,
    wrap_pcm16_as_wav,
)


def _sine_pcm16(freq: float = 440.0, amplitude: float = 0.5, sample_rate: int = 16000, duration_s: float = 0.2) -> bytes:
    n = int(sample_rate * duration_s)
    samples = [int(amplitude * 32767 * math.sin(2 * math.pi * freq * i / sample_rate)) for i in range(n)]
    return struct.pack(f"<{n}h", *samples)


def test_silence_rms_and_dbfs():
    silence = b"\x00\x00" * 1600
    rms = pcm16_rms(silence)
    assert rms == 0.0
    assert pcm16_to_dbfs(rms) == -96.0
    speaking, _ = is_speech_frame(silence, threshold=0.015)
    assert speaking is False


def test_sine_wave_speech_detection_and_duration():
    tone = _sine_pcm16(amplitude=0.4, duration_s=0.25)
    assert pcm16_duration_ms(tone, sample_rate=16000) == 250
    speaking, rms = is_speech_frame(tone, threshold=0.015)
    assert speaking is True
    assert 0.25 < rms < 0.35


def test_wrap_pcm16_as_valid_wav():
    tone = _sine_pcm16(duration_s=0.1)
    wav_bytes = wrap_pcm16_as_wav(tone, sample_rate=16000, channels=1)
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getsampwidth() == 2
        assert wf.getframerate() == 16000
        assert wf.getnframes() == 1600


def test_normalize_text_for_dedup():
    assert normalize_text_for_dedup("  What is Python?!! ") == "what is python"
    assert normalize_text_for_dedup("Tell me, about yourself.") == "tell me about yourself"
