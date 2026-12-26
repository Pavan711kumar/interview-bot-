import pytest

from app.config import Settings
from app.services.ai_provider import (
    AIProviderError,
    _map_http_error,
    validate_provider_configuration,
)
from app.services.security import redact_secrets


def test_redact_secrets_masks_keys():
    sample = "Error with Authorization: Bearer sk-1234567890abcdefghijklmnop and gsk_abcdefghijklmno"
    redacted = redact_secrets(sample)
    assert "sk-1234567890" not in redacted
    assert "gsk_abcdefghijklmno" not in redacted
    assert "[REDACTED]" in redacted


def test_http_error_mapping():
    err401 = _map_http_error("openai", 401, "invalid api key")
    assert err401.code == "invalid_credentials"
    err429 = _map_http_error("groq", 429, "rate limit reached")
    assert err429.code == "rate_limit_or_quota"
    err404 = _map_http_error("gemini", 404, "model not found")
    assert err404.code == "model_not_found"
    err400 = _map_http_error("openai", 400, "invalid audio format")
    assert err400.code == "bad_request"


@pytest.mark.asyncio
async def test_validate_unconfigured_provider():
    cfg = Settings(AI_PROVIDER="", AI_API_KEY="")
    status = await validate_provider_configuration(cfg)
    assert status["configured"] is False
    assert status["validation_status"] == "unconfigured"
    assert status["key_masked"] == ""


@pytest.mark.asyncio
async def test_validate_invalid_provider_name():
    cfg = Settings(AI_PROVIDER="unknown_xyz", AI_API_KEY="abc123456789")
    status = await validate_provider_configuration(cfg)
    assert status["configured"] is False
    assert status["validation_status"] == "invalid_provider"
    assert "abc123456789" not in status["validation_message"]


def test_anthropic_stt_capability_honest():
    from app.services.ai_provider import PROVIDER_META
    assert PROVIDER_META["anthropic"]["supports_native_stt"] is False
    assert PROVIDER_META["anthropic"]["stt_mode"] == "unsupported"


@pytest.mark.asyncio
async def test_shared_http_client_reused_within_loop():
    from app.services.ai_provider import _get_http_client
    c1 = _get_http_client()
    c2 = _get_http_client()
    assert c1 is c2
    assert not c1.is_closed
