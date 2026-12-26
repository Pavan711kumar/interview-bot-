"""Single-user access control using HMAC-SHA256 signed Bearer session tokens.

Uses Python stdlib only (no new dependencies). Zero secrets are logged or returned.
"""

import base64
import binascii
import hashlib
import hmac
import json
import logging
import secrets
import time
from collections import OrderedDict, deque
from typing import Deque

from fastapi import HTTPException, Request, status
from sqlalchemy import delete

from app.config import Settings, get_settings
from app.services.security import get_client_ip

logger = logging.getLogger(__name__)
_TOKEN_PREFIX = "v1"
_MAX_REVOKED_CACHE = 2048
_MAX_RATE_LIMIT_CLIENTS = 2048


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    pad = "=" * ((4 - len(encoded) % 4) % 4)
    return base64.urlsafe_b64decode(encoded + pad)


def _password_kdf(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.strip().encode("utf-8"), salt, 100_000)


def _signing_key(settings: Settings) -> bytes:
    explicit = settings.app_auth_secret.strip()
    if explicit:
        return hashlib.sha256(explicit.encode("utf-8")).digest()
    # Derive deterministically from APP_ACCESS_PASSWORD so tokens survive restarts
    # while changing the password immediately invalidates all issued tokens.
    return hashlib.sha256(
        f"mock-interview-ai-session-v1:{settings.app_access_password.strip()}".encode("utf-8")
    ).digest()


def _keyed_password_fingerprint(settings: Settings) -> str:
    """Keyed HMAC fingerprint so token holders cannot brute-force the password offline."""
    msg = settings.app_access_password.strip().encode("utf-8")
    return hmac.new(_signing_key(settings), b"pwd_fp:" + msg, hashlib.sha256).hexdigest()[:16]


def verify_access_password(candidate: str, settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    if not cfg.auth_configured or not isinstance(candidate, str) or not candidate:
        return False
    # Fixed per-process salt isn't needed for equality comparison since we derive
    # both sides with the same fresh random salt (timing-safe PBKDF2 compare).
    salt = secrets.token_bytes(16)
    d1 = _password_kdf(candidate, salt)
    d2 = _password_kdf(cfg.app_access_password, salt)
    return hmac.compare_digest(d1, d2)


class _TokenRevocationStore:
    """Bounded in-memory revocation cache backed by SQL `revoked_tokens` table."""

    def __init__(self, max_entries: int = _MAX_REVOKED_CACHE) -> None:
        self._max_entries = max_entries
        self._revoked: OrderedDict[str, int] = OrderedDict()

    def _prune(self, now: int) -> None:
        expired = [jti for jti, exp in self._revoked.items() if exp <= now]
        for jti in expired:
            self._revoked.pop(jti, None)
        while len(self._revoked) > self._max_entries:
            self._revoked.popitem(last=False)

    def _persist_revoke(self, jti: str, exp: int, now: int) -> None:
        try:
            from app.database.db import SessionLocal
            from app.models.entities import RevokedToken

            with SessionLocal() as db:
                db.execute(delete(RevokedToken).where(RevokedToken.expires_at <= now))
                if not db.get(RevokedToken, jti):
                    db.add(RevokedToken(jti=jti, expires_at=exp))
                db.commit()
        except Exception as exc:
            logger.debug("Revocation DB persistence skipped: %s", type(exc).__name__)

    def _check_db(self, jti: str, now: int) -> bool:
        try:
            from app.database.db import SessionLocal
            from app.models.entities import RevokedToken

            with SessionLocal() as db:
                row = db.get(RevokedToken, jti)
                if row and row.expires_at > now:
                    self._revoked[jti] = row.expires_at
                    self._prune(now)
                    return True
        except Exception:
            return False
        return False

    def revoke(self, jti: str, exp: int, persist: bool = True) -> None:
        now = int(time.time())
        self._prune(now)
        if jti and exp > now:
            self._revoked[jti] = exp
            self._revoked.move_to_end(jti)
            self._prune(now)
            if persist:
                self._persist_revoke(jti, exp, now)

    def is_revoked(self, jti: str, check_db: bool = True) -> bool:
        now = int(time.time())
        self._prune(now)
        if jti in self._revoked:
            return True
        if check_db:
            return self._check_db(jti, now)
        return False

    def clear_memory(self) -> None:
        """Clear only the in-memory cache (simulating process restart)."""
        self._revoked.clear()

    def clear(self) -> None:
        self._revoked.clear()


revoked_tokens = _TokenRevocationStore()


class LoginRateLimiter:
    """Bounded brute-force protection for POST /api/auth/login."""

    def __init__(
        self,
        max_attempts: int = 10,
        window_seconds: float = 300.0,
        max_clients: int = _MAX_RATE_LIMIT_CLIENTS,
    ) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self.max_clients = max_clients
        self._attempts: OrderedDict[str, Deque[float]] = OrderedDict()

    def _evict_inactive(self, now: float) -> None:
        cutoff = now - self.window_seconds
        stale = [
            key for key, dq in self._attempts.items()
            if not dq or dq[-1] < cutoff
        ]
        for key in stale:
            self._attempts.pop(key, None)
        while len(self._attempts) >= self.max_clients:
            self._attempts.popitem(last=False)

    def check(self, client_key: str) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        if client_key not in self._attempts and len(self._attempts) >= self.max_clients:
            self._evict_inactive(now)
        bucket = self._attempts.get(client_key)
        if bucket is None:
            bucket = deque()
            self._attempts[client_key] = bucket
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        self._attempts.move_to_end(client_key)
        if len(bucket) >= self.max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many sign-in attempts. Please wait a few minutes and try again.",
            )
        bucket.append(now)

    def reset_client(self, client_key: str) -> None:
        self._attempts.pop(client_key, None)

    def clear(self) -> None:
        self._attempts.clear()


login_rate_limiter = LoginRateLimiter()


def create_access_token(settings: Settings | None = None) -> tuple[str, int]:
    cfg = settings or get_settings()
    if not cfg.auth_configured:
        raise RuntimeError(
            "Cannot issue session token: APP_ACCESS_PASSWORD (min 8 chars) "
            "or APP_AUTH_SECRET (min 16 chars if set) is not validly configured."
        )
    now = int(time.time())
    ttl = cfg.clamped_auth_ttl_seconds
    payload = {
        "sub": "owner",
        "iat": now,
        "exp": now + ttl,
        "jti": secrets.token_hex(16),
        "pwd_fp": _keyed_password_fingerprint(cfg),
    }
    payload_bytes = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    payload_b64 = _b64url_encode(payload_bytes)
    signing_input = f"{_TOKEN_PREFIX}.{payload_b64}".encode("ascii")
    sig = hmac.new(_signing_key(cfg), signing_input, hashlib.sha256).digest()
    token = f"{_TOKEN_PREFIX}.{payload_b64}.{_b64url_encode(sig)}"
    return token, ttl


def verify_access_token(token: object, settings: Settings | None = None) -> dict | None:
    cfg = settings or get_settings()
    if not isinstance(token, str) or not cfg.auth_configured:
        return None
    cleaned = token.strip()
    if not cleaned or not cleaned.isascii():
        return None
    parts = cleaned.split(".")
    if len(parts) != 3 or parts[0] != _TOKEN_PREFIX:
        return None
    _prefix, payload_b64, sig_b64 = parts
    try:
        signing_input = f"{_TOKEN_PREFIX}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(_signing_key(cfg), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(sig_b64)
    except (UnicodeEncodeError, binascii.Error, ValueError):
        return None
    if not hmac.compare_digest(actual_sig, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None
    if not isinstance(payload, dict):
        return None
    exp = payload.get("exp")
    jti = str(payload.get("jti") or "")
    pwd_fp = str(payload.get("pwd_fp") or "")
    if not isinstance(exp, int) or exp <= int(time.time()):
        return None
    if not hmac.compare_digest(pwd_fp, _keyed_password_fingerprint(cfg)):
        return None
    if not jti or revoked_tokens.is_revoked(jti):
        return None
    return payload


def revoke_access_token(token: object, settings: Settings | None = None) -> None:
    payload = verify_access_token(token, settings=settings)
    if payload:
        revoked_tokens.revoke(str(payload["jti"]), int(payload["exp"]), persist=True)


def extract_bearer_token(authorization_header: str | None) -> str | None:
    if not authorization_header or not isinstance(authorization_header, str):
        return None
    parts = authorization_header.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


async def require_auth(request: Request) -> None:
    """FastAPI dependency protecting all data-bearing HTTP endpoints.

    Fails closed (HTTP 503) in production if authentication is missing or weak.
    """
    cfg = get_settings()
    if not cfg.auth_required:
        return
    if not cfg.auth_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Server authentication is not configured. Set APP_ACCESS_PASSWORD (min 8 chars) "
                "and, if provided, APP_AUTH_SECRET (min 16 chars) on the backend."
            ),
        )
    token = extract_bearer_token(request.headers.get("Authorization"))
    if verify_access_token(token, settings=cfg) is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def get_login_client_key(request: Request) -> str:
    return get_client_ip(request)
