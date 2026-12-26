"""Security utilities: token hashing, secret redaction, input guards, and bounded rate limiting."""

import hashlib
import hmac
import os
import re
import secrets
import time
from collections import OrderedDict, deque
from typing import Deque

from fastapi import HTTPException, status
from starlette.requests import HTTPConnection

from app.config import get_settings

_MAX_RATE_LIMIT_CLIENTS = 2048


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
    """Redact API keys, auth passwords, session tokens, and bearer headers from logs/errors."""
    if not text:
        return text
    out = text
    cfg = get_settings()
    secrets_to_hide = list(extra_secrets or [])
    for val in (cfg.ai_api_key, cfg.app_access_password, cfg.app_auth_secret):
        cleaned = (val or "").strip()
        if cleaned:
            secrets_to_hide.append(cleaned)
    for sec in secrets_to_hide:
        if sec and len(sec) >= 4:
            out = out.replace(sec, "[REDACTED]")
    out = re.sub(r"(Bearer\s+)[A-Za-z0-9._\-]+", r"\1[REDACTED]", out, flags=re.IGNORECASE)
    out = re.sub(r"\bv1\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b", "[REDACTED_TOKEN]", out)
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


def get_client_ip(connection: HTTPConnection) -> str:
    """Extract client IP safely behind Render's reverse proxy.

    On Render (RENDER=true), the rightmost entry of X-Forwarded-For is appended
    by Render's ingress proxy and cannot be spoofed by clients. Elsewhere we use
    the direct TCP peer address.
    """
    on_render = os.environ.get("RENDER", "").strip().lower() == "true"
    if on_render:
        xff = connection.headers.get("x-forwarded-for", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            if parts:
                return parts[-1][:64]
    return connection.client.host if connection.client else "unknown"


class InMemoryRateLimiter:
    """Bounded sliding-window per-client rate limiter for API & WS handshakes."""

    def __init__(self, max_clients: int = _MAX_RATE_LIMIT_CLIENTS) -> None:
        self.max_clients = max_clients
        self._buckets: OrderedDict[str, Deque[float]] = OrderedDict()

    def _evict_inactive(self, now: float) -> None:
        window_start = now - 60.0
        stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] < window_start]
        for k in stale:
            self._buckets.pop(k, None)
        while len(self._buckets) >= self.max_clients:
            self._buckets.popitem(last=False)

    def check(self, client_key: str, limit_per_min: int) -> None:
        now = time.monotonic()
        window_start = now - 60.0
        if client_key not in self._buckets and len(self._buckets) >= self.max_clients:
            self._evict_inactive(now)
        bucket = self._buckets.get(client_key)
        if bucket is None:
            bucket = deque()
            self._buckets[client_key] = bucket
        while bucket and bucket[0] < window_start:
            bucket.popleft()
        self._buckets.move_to_end(client_key)
        if len(bucket) >= limit_per_min:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please wait a moment and try again.",
            )
        bucket.append(now)

    def clear(self) -> None:
        self._buckets.clear()


rate_limiter = InMemoryRateLimiter()


async def enforce_rate_limit(connection: HTTPConnection) -> None:
    # Skip health, root status, & CORS preflight OPTIONS
    if connection.scope.get("type") == "http":
        method = connection.scope.get("method", "")
        if method == "OPTIONS" or connection.url.path in ("/api/health", "/"):
            return
    rate_limiter.check(get_client_ip(connection), get_settings().rate_limit_requests_per_min)
