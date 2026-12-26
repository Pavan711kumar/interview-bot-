"""Security & access-control tests for single-user auth, fail-closed prod mode, WS gate, and Gemini model normalization."""

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, reload_settings
from app.database.db import Base, get_db
from app.main import app
from app.models.entities import InterviewSession
from app.services.ai_provider import get_answer_model, get_transcription_model
from app.services.auth import (
    create_access_token,
    login_rate_limiter,
    revoked_tokens,
    verify_access_token,
)
from app.services.security import redact_secrets


def _setup_test_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestingSession


def _clear_state():
    app.dependency_overrides.clear()
    login_rate_limiter.clear()
    revoked_tokens.clear()
    reload_settings()


def test_production_fails_closed_when_password_missing(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("APP_ACCESS_PASSWORD", raising=False)
    monkeypatch.delenv("RENDER", raising=False)
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)

        # Public health check stays usable and reports auth unconfigured
        health = client.get("/api/health")
        assert health.status_code == 200
        hbody = health.json()
        assert hbody["auth_required"] is True
        assert hbody["auth_configured"] is False
        assert "ai_answer_model" not in hbody
        assert "ai_transcription_model" not in hbody

        st = client.get("/api/auth/status")
        assert st.status_code == 200
        assert st.json() == {
            "auth_required": True,
            "auth_configured": False,
            "authenticated": False,
        }

        assert client.post("/api/auth/login", json={"password": "anything-here"}).status_code == 503

        # Every data-bearing route fails closed with 503
        for method, path, kwargs in [
            ("get", "/api/profiles", {}),
            ("get", "/api/resumes", {}),
            ("get", "/api/sessions", {}),
            ("post", "/api/sessions", {"json": {"title": "x", "consent_confirmed": True}}),
            ("post", "/api/questions/detect", {"json": {"text": "What is Python?", "use_ai": False}}),
            ("post", "/api/answers/generate", {"json": {"question": "What is Python?"}}),
            ("get", "/api/settings/ai-status", {}),
            ("delete", "/api/settings/all-data?confirm=DELETE_ALL", {}),
        ]:
            resp = getattr(client, method)(path, **kwargs)
            assert resp.status_code == 503, f"Expected 503 for {method.upper()} {path}, got {resp.status_code}"
    finally:
        _clear_state()


def test_short_password_rejected_as_unconfigured(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "short")
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)
        assert client.get("/api/resumes").status_code == 503
        assert client.get("/api/auth/status").json()["auth_configured"] is False
    finally:
        _clear_state()


def test_auth_lifecycle_protects_all_routes_and_revokes_on_logout(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "correct-horse-battery-99")
    monkeypatch.setenv("APP_AUTH_SECRET", "separate-signing-secret-for-tests-123456")
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)

        # Unauthenticated requests blocked with 401
        for method, path, kwargs in [
            ("get", "/api/profiles", {}),
            ("get", "/api/resumes", {}),
            ("get", "/api/sessions", {}),
            ("post", "/api/questions/detect", {"json": {"text": "What is SQL?", "use_ai": False}}),
            ("get", "/api/settings/ai-status", {}),
            ("delete", "/api/settings/all-data?confirm=DELETE_ALL", {}),
        ]:
            resp = getattr(client, method)(path, **kwargs)
            assert resp.status_code == 401, f"Expected 401 for {method.upper()} {path}, got {resp.status_code}"

        # Wrong password -> 401
        bad_login = client.post("/api/auth/login", json={"password": "wrong-password-123"})
        assert bad_login.status_code == 401

        # Correct password -> Bearer token
        good_login = client.post("/api/auth/login", json={"password": "correct-horse-battery-99"})
        assert good_login.status_code == 200
        token = good_login.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Token works on protected endpoints
        assert client.get("/api/auth/status", headers=headers).json()["authenticated"] is True
        assert client.get("/api/resumes", headers=headers).status_code == 200
        assert client.get("/api/sessions", headers=headers).status_code == 200
        assert client.get("/api/settings/ai-status", headers=headers).status_code == 200

        # Tampered token rejected
        tampered = token[:-4] + ("AAAA" if token[-4:] != "AAAA" else "BBBB")
        assert client.get("/api/resumes", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401

        # Logout revokes token immediately
        assert client.post("/api/auth/logout", headers=headers).status_code == 200
        assert client.get("/api/resumes", headers=headers).status_code == 401
    finally:
        _clear_state()


def test_login_rate_limit_blocks_brute_force(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "super-strong-passphrase-42")
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)
        for _ in range(10):
            r = client.post("/api/auth/login", json={"password": "nope-wrong-password"})
            assert r.status_code == 401
        blocked = client.post("/api/auth/login", json={"password": "nope-wrong-password"})
        assert blocked.status_code == 429
    finally:
        _clear_state()


def test_password_rotation_invalidates_existing_tokens():
    cfg_old = Settings(APP_ENV="production", APP_ACCESS_PASSWORD="old-password-12345")
    token, _ = create_access_token(cfg_old)
    assert verify_access_token(token, cfg_old) is not None

    cfg_new = Settings(APP_ENV="production", APP_ACCESS_PASSWORD="new-password-67890")
    assert verify_access_token(token, cfg_new) is None


def test_redact_secrets_hides_password_and_session_tokens(monkeypatch):
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "my-very-secret-pass-999")
    monkeypatch.setenv("APP_AUTH_SECRET", "my-signing-secret-888")
    reload_settings()
    try:
        sample = "leak my-very-secret-pass-999 my-signing-secret-888 v1.abcDEF_123.xyz789-sig"
        cleaned = redact_secrets(sample)
        assert "my-very-secret-pass-999" not in cleaned
        assert "my-signing-secret-888" not in cleaned
        assert "v1.abcDEF_123.xyz789-sig" not in cleaned
    finally:
        _clear_state()


def test_websocket_requires_auth_handshake_before_touching_db(monkeypatch):
    import app.websocket.interview_ws as ws_mod

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "ws-test-password-12345")
    TestingSession = _setup_test_db()
    # Route WS handler's SessionLocal to the isolated in-memory test DB for ALL cases.
    monkeypatch.setattr(ws_mod, "SessionLocal", TestingSession)
    reload_settings()
    try:
        client = TestClient(app)
        login_res = client.post("/api/auth/login", json={"password": "ws-test-password-12345"})
        access_token = login_res.json()["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}

        sess_res = client.post(
            "/api/sessions",
            json={"title": "WS Auth Guard", "consent_confirmed": True},
            headers=headers,
        )
        assert sess_res.status_code == 201
        session_id = sess_res.json()["id"]
        ws_token = sess_res.json()["ws_token"]

        # 1. Bad owner access_token in first frame -> closed 4401, session stays 'created'
        with pytest.raises(WebSocketDisconnect) as exc_bad_auth:
            with client.websocket_connect(f"/ws/interview/{session_id}?token={ws_token}") as ws:
                ws.send_json({"type": "auth", "access_token": "v1.bad.token"})
                ws.receive_json()
        assert exc_bad_auth.value.code == 4401
        assert exc_bad_auth.value.reason == "Invalid or expired access token."

        with TestingSession() as db:
            sess = db.get(InterviewSession, session_id)
            assert sess is not None
            assert sess.status == "created"

        # 2. Valid owner token + bad ws_token -> closed 4401 with bad-token reason
        with pytest.raises(WebSocketDisconnect) as exc_bad_ws:
            with client.websocket_connect(f"/ws/interview/{session_id}?token=wrong") as ws:
                ws.send_json({"type": "auth", "access_token": access_token})
                ws.receive_json()
        assert exc_bad_ws.value.code == 4401
        assert exc_bad_ws.value.reason == "Invalid or missing WebSocket session token."

        # 3. Valid owner token + valid ws_token -> connected!
        with client.websocket_connect(f"/ws/interview/{session_id}?token={ws_token}") as ws:
            ws.send_json({"type": "auth", "access_token": access_token})
            msg = ws.receive_json()
            assert msg["type"] == "connected"
            assert msg["session_id"] == session_id
    finally:
        _clear_state()


def test_gemini_strips_models_prefix():
    cfg = Settings(
        AI_PROVIDER="gemini",
        AI_ANSWER_MODEL="MODELS/gemini-2.5-flash",
        AI_TRANSCRIPTION_MODEL="models/gemini-2.5-flash",
    )
    assert get_answer_model(cfg) == "gemini-2.5-flash"
    assert get_transcription_model(cfg) == "gemini-2.5-flash"


def test_revocation_persists_in_db_across_memory_clear(monkeypatch):
    import app.database.db as db_mod

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "persist-revoke-password-99")
    TestingSession = _setup_test_db()
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    reload_settings()
    try:
        client = TestClient(app)
        token = client.post("/api/auth/login", json={"password": "persist-revoke-password-99"}).json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/api/resumes", headers=headers).status_code == 200

        assert client.post("/api/auth/logout", headers=headers).status_code == 200
        # Simulate Render Free restart / sleep wiping RAM
        revoked_tokens.clear_memory()
        assert client.get("/api/resumes", headers=headers).status_code == 401
    finally:
        _clear_state()


def test_malformed_non_ascii_and_non_string_tokens_rejected():
    cfg = Settings(APP_ENV="production", APP_ACCESS_PASSWORD="valid-password-12345")
    assert verify_access_token("v1.é.sig", cfg) is None
    assert verify_access_token(12345, cfg) is None
    assert verify_access_token({"a": 1}, cfg) is None
    assert verify_access_token("v1.bad!!!.sig", cfg) is None


def test_short_auth_secret_fails_closed_and_ttl_zero_clamps():
    cfg_short_secret = Settings(
        APP_ENV="production",
        APP_ACCESS_PASSWORD="valid-password-12345",
        APP_AUTH_SECRET="too-short",
    )
    assert cfg_short_secret.auth_configured is False

    cfg_zero_ttl = Settings(
        APP_ENV="production",
        APP_ACCESS_PASSWORD="valid-password-12345",
        AUTH_SESSION_TTL_HOURS=0,
    )
    assert cfg_zero_ttl.clamped_auth_ttl_seconds == 3600


def test_keyed_pwd_fp_uses_signing_secret():
    import base64
    import json

    cfg_a = Settings(
        APP_ENV="production",
        APP_ACCESS_PASSWORD="same-password-12345",
        APP_AUTH_SECRET="first-strong-signing-secret-aaaa",
    )
    cfg_b = Settings(
        APP_ENV="production",
        APP_ACCESS_PASSWORD="same-password-12345",
        APP_AUTH_SECRET="second-strong-signing-secret-bbb",
    )
    tok_a, _ = create_access_token(cfg_a)
    tok_b, _ = create_access_token(cfg_b)
    def _fp(tok: str) -> str:
        seg = tok.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(seg + "=" * ((4 - len(seg) % 4) % 4)))["pwd_fp"]
    import hashlib
    raw_unsalted = hashlib.sha256(b"same-password-12345").hexdigest()[:16]
    assert _fp(tok_a) != raw_unsalted
    assert _fp(tok_a) != _fp(tok_b)


def test_ws_rejects_binary_first_frame_bad_origin_unconfigured_and_revoked_live(monkeypatch):
    import app.database.db as db_mod
    import app.websocket.interview_ws as ws_mod

    # 1. Unconfigured prod WS returns explicit close code 4503 (not HTTP 403 / 1006)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("APP_ACCESS_PASSWORD", raising=False)
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://allowed.example")
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)
        with pytest.raises(WebSocketDisconnect) as exc_unconf:
            with client.websocket_connect("/ws/interview/s1?token=x") as ws:
                ws.receive_json()
        assert exc_unconf.value.code == 4503
    finally:
        _clear_state()

    # 2. Disallowed Origin -> 4403; binary first frame -> 4401; logout closes live WS -> 4401
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "ws-full-guard-password-12")
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://allowed.example")
    TestingSession = _setup_test_db()
    monkeypatch.setattr(db_mod, "SessionLocal", TestingSession)
    monkeypatch.setattr(ws_mod, "SessionLocal", TestingSession)
    reload_settings()
    try:
        client = TestClient(app)
        token = client.post("/api/auth/login", json={"password": "ws-full-guard-password-12"}).json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        sess = client.post(
            "/api/sessions",
            json={"title": "WS Guard 2", "consent_confirmed": True},
            headers=headers,
        ).json()
        sid, ws_tok = sess["id"], sess["ws_token"]

        with pytest.raises(WebSocketDisconnect) as exc_orig:
            with client.websocket_connect(
                f"/ws/interview/{sid}?token={ws_tok}",
                headers={"origin": "https://evil.example"},
            ) as ws:
                ws.receive_json()
        assert exc_orig.value.code == 4403

        with pytest.raises(WebSocketDisconnect) as exc_bin:
            with client.websocket_connect(f"/ws/interview/{sid}?token={ws_tok}") as ws:
                ws.send_bytes(b"\x00\x01\x02")
                ws.receive_json()
        assert exc_bin.value.code == 4401

        with client.websocket_connect(f"/ws/interview/{sid}?token={ws_tok}") as ws:
            ws.send_json({"type": "auth", "access_token": token})
            assert ws.receive_json()["type"] == "connected"
            # Logout revokes token -> next WS message must close with 4401
            assert client.post("/api/auth/logout", headers=headers).status_code == 200
            ws.send_json({"type": "ping"})
            with pytest.raises(WebSocketDisconnect) as exc_rev:
                ws.receive_json()
            assert exc_rev.value.code == 4401
    finally:
        _clear_state()


def test_wildcard_cors_blocked_in_production_and_rate_limiters_bounded(monkeypatch):
    from app.services.auth import LoginRateLimiter
    from app.services.security import InMemoryRateLimiter, get_client_ip

    cfg_prod = Settings(APP_ENV="production", ALLOWED_ORIGINS="*, https://good.example/")
    assert cfg_prod.origins_list == ["https://good.example"]

    limiter = LoginRateLimiter(max_attempts=5, window_seconds=60.0, max_clients=3)
    for i in range(10):
        limiter.check(f"ip-{i}")
    assert len(limiter._attempts) <= 3

    api_lim = InMemoryRateLimiter(max_clients=3)
    for i in range(10):
        api_lim.check(f"ip-{i}", 10)
    assert len(api_lim._buckets) <= 3

    monkeypatch.setenv("RENDER", "true")
    class _FakeConn:
        headers = {"x-forwarded-for": "1.1.1.1, 203.0.113.9"}
        client = type("C", (), {"host": "10.0.0.1"})()
    assert get_client_ip(_FakeConn()) == "203.0.113.9"


def test_oversized_resume_upload_rejected_incrementally(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_ACCESS_PASSWORD", "upload-test-password-123")
    monkeypatch.setenv("MAX_RESUME_SIZE_MB", "1")
    _setup_test_db()
    reload_settings()
    try:
        client = TestClient(app)
        token = client.post("/api/auth/login", json={"password": "upload-test-password-123"}).json()["access_token"]
        big = b"A" * (1024 * 1024 + 1024)
        resp = client.post(
            "/api/resumes/upload",
            files={"file": ("big.txt", big, "text/plain")},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert resp.status_code == 413
    finally:
        _clear_state()
