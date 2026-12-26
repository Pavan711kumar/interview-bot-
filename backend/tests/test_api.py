import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.db import Base, get_db
from app.main import app
import app.websocket.interview_ws as ws_mod


def _make_test_env():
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
    return TestClient(app), TestingSession


def _make_test_client():
    client, _ = _make_test_env()
    return client


def test_health_and_settings_endpoints():
    client = _make_test_client()
    try:
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        st = client.get("/api/settings/ai-status")
        assert st.status_code == 200
        body = st.json()
        assert "key_masked" in body
        assert "stt_mode" in body
    finally:
        app.dependency_overrides.clear()


def test_full_profile_resume_session_lifecycle():
    client = _make_test_client()
    try:
        # 1. Create profile
        prof = client.post(
            "/api/profiles",
            json={
                "name": "Priya Nair",
                "target_role": "Backend Engineer",
                "experience_level": "Fresher / Entry-Level",
                "default_answer_format": "quick",
                "default_language": "en-IN",
            },
        )
        assert prof.status_code == 201
        profile_id = prof.json()["id"]

        # 2. Upload resume (.txt)
        resume_text = (
            "Priya Nair\npriya@example.com\n\nSkills\nPython, FastAPI, SQL, Docker\n\n"
            "Projects\nSmart Library API\n- Built REST APIs with FastAPI and SQLite.\n"
        ).encode("utf-8")
        res_up = client.post(
            "/api/resumes/upload",
            files={"file": ("priya_resume.txt", resume_text, "text/plain")},
            data={"profile_id": profile_id},
        )
        assert res_up.status_code == 201
        resume_id = res_up.json()["id"]
        assert "FastAPI" in res_up.json()["structured_data"]["frameworks"]

        # 3. Edit resume
        updated_data = res_up.json()["structured_data"]
        updated_data["achievements"] = ["Winner, College Hackathon 2025"]
        res_edit = client.put(f"/api/resumes/{resume_id}", json={"structured_data": updated_data})
        assert res_edit.status_code == 200
        assert res_edit.json()["extraction_method"] == "user_verified"

        # 4. Reject session without consent
        no_consent = client.post(
            "/api/sessions",
            json={
                "profile_id": profile_id,
                "resume_id": resume_id,
                "title": "No Consent Test",
                "consent_confirmed": False,
            },
        )
        assert no_consent.status_code == 400

        # 5. Create session with consent
        sess = client.post(
            "/api/sessions",
            json={
                "profile_id": profile_id,
                "resume_id": resume_id,
                "title": "Backend Mock 1",
                "target_role": "Backend Engineer",
                "consent_confirmed": True,
            },
        )
        assert sess.status_code == 201
        session_id = sess.json()["id"]
        ws_token = sess.json()["ws_token"]
        assert len(ws_token) > 20

        # 6. Question detect endpoint (rule-based)
        qd = client.post(
            "/api/questions/detect",
            json={"text": "What is the difference between SQL and NoSQL?", "use_ai": False},
        )
        assert qd.status_code == 200
        assert qd.json()["is_question"] is True

        # 7. Stop session & verify summary disclosure
        stopped = client.post(f"/api/sessions/{session_id}/stop")
        assert stopped.status_code == 200
        assert stopped.json()["status"] == "stopped"
        assert "NOT evaluated" in stopped.json()["summary_data"]["evaluation_scope_note"]
    finally:
        app.dependency_overrides.clear()


def test_ws_rejects_missing_or_bad_token(monkeypatch):
    client, TestingSession = _make_test_env()
    monkeypatch.setattr(ws_mod, "SessionLocal", TestingSession)
    try:
        sess = client.post(
            "/api/sessions",
            json={"title": "WS Auth Test", "consent_confirmed": True},
        )
        assert sess.status_code == 201
        session_id = sess.json()["id"]
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect(f"/ws/interview/{session_id}?token=invalid") as ws:
                ws.receive_json()
        assert exc_info.value.code == 4401
        assert exc_info.value.reason == "Invalid or missing WebSocket session token."
    finally:
        app.dependency_overrides.clear()
