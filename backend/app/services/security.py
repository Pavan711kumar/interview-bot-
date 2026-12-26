"""Security utilities: token hashing, secret redaction, input guards, and rate limiting."""

import hashlib
import hmac
import re
import secrets
import time
from collections import defaultdict, deque
from typing import Deque

from fastapi import HTTPException, Request, status

from app.config import get_settings


def generate_ws_token() -> tuple[str, str]:
    """Generate a random WebSocket session token and its SHA-256 hash."""
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    return raw_token, token_hash


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def verify_token(raw_token: str | None, stored_hash: str) -> bool:
    if not raw_token or not stored_hash:
        return False
    return hmac.compare_digest(hash_token(raw_token), stored_hash)


def redact_secrets(text: str, extra_secrets: list[str] | None = None) -> str:
    """Redact API keys and bearer tokens from logs and error messages."""
    if not text:
        return text
    out = text
    secrets_to_hide = list(extra_secrets or [])
    configured_key = get_settings().ai_api_key.strip()
    if configured_key:
        secrets_to_hide.append(configured_key)
    for sec in secrets_to_hide:
        if sec and len(sec) >= 6:
            out = out.replace(sec, "[REDACTED]")
    out = re.sub(r"(Bearer\s+)[A-Za-z0-9._\-]+", r"\1[REDACTED]", out, flags=re.IGNORECASE)
    out = re.sub(r"(sk-[A-Za-z0-9_\-]{10,})", "[REDACTED]", out)
    out = re.sub(r"(gsk_[A-Za-z0-9_\-]{10,})", "[REDACTED]", out)
    out = re.sub(r"(AIza[0-9A-Za-z_\-]{15,})", "[REDACTED]", out)
    return out


def sanitize_filename(filename: str) -> str:
    name = (filename or "resume").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[^\w.\- ()]", "_", name).strip()
    return name[:200] or "resume"


def sanitize_untrusted_text(text: str, max_chars: int = 12000) -> str:
    """Normalize control characters in untrusted speech/resume text."""
    if not text:
        return ""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", text)
    return cleaned[:max_chars].strip()


class InMemoryRateLimiter:
    """Simple sliding-window per-client rate limiter for API endpoints."""

    def __init__(self) -> None:
        self._buckets: dict[str, Deque[float]] = defaultdict(deque)

    def check(self, client_key: str, limit_per_min: int) -> None:
        now = time.monotonic()
        window_start = now - 60.0
        bucket = self._buckets[client_key]
        while bucket and bucket[0] < window_start:
            bucket.popleft()
        if len(bucket) >= limit_per_min:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please wait a moment and try again.",
            )
        bucket.append(now)


rate_limiter = InMemoryRateLimiter()


async def enforce_rate_limit(request: Request) -> None:
    # Skip health, root status, & OPTIONS
    if request.method == "OPTIONS" or request.url.path in ("/api/health", "/"):
        return
    client_ip = request.client.host if request.client else "unknown"
    rate_limiter.check(client_ip, get_settings().rate_limit_requests_per_min)
