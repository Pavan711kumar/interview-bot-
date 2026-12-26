from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateIndex, CreateTable

from app.config import Settings, reload_settings
from app.database.db import Base, _ensure_sqlite_dir, build_engine_kwargs
from app.main import app
from app.models import entities  # noqa: F401
from app.models.entities import (
    InterviewSession,
    QuestionAnswer,
    Resume,
    StudentProfile,
    TranscriptSegment,
)
from app.websocket.interview_ws import LiveInterviewCoordinator


def test_root_status_endpoint():
    client = TestClient(app)
    resp = client.get("/")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["health"] == "/api/health"


def test_allowed_origins_strips_trailing_slashes():
    cfg = Settings(
        ALLOWED_ORIGINS=" https://my-app.vercel.app/ , http://localhost:5173/ , "
    )
    assert cfg.origins_list == [
        "https://my-app.vercel.app",
        "http://localhost:5173",
    ]


def test_normalized_database_url_postgres_sqlite_and_blank():
    s_blank = Settings(DATABASE_URL="   ")
    assert s_blank.normalized_database_url.startswith("sqlite:///")
    assert s_blank.database_backend == "sqlite"

    s_sqlite = Settings(DATABASE_URL="sqlite:////var/data/interview_assistant.db")
    assert s_sqlite.normalized_database_url == "sqlite:////var/data/interview_assistant.db"
    assert s_sqlite.database_backend == "sqlite"

    neon_legacy = "postgres://user:pass@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
    s_pg_legacy = Settings(DATABASE_URL=neon_legacy)
    assert s_pg_legacy.database_backend == "postgresql"
    parsed_legacy = make_url(s_pg_legacy.normalized_database_url)
    assert parsed_legacy.drivername == "postgresql+psycopg"
    assert parsed_legacy.query["sslmode"] == "require"
    assert parsed_legacy.host == "ep-demo-pooler.us-east-2.aws.neon.tech"

    neon_pg = "postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    s_pg = Settings(DATABASE_URL=neon_pg)
    parsed_pg = make_url(s_pg.normalized_database_url)
    assert parsed_pg.drivername == "postgresql+psycopg"
    assert parsed_pg.query["sslmode"] == "require"
    assert parsed_pg.query["channel_binding"] == "require"

    s_pg_explicit = Settings(DATABASE_URL="postgresql+psycopg://user:pass@host:5432/dbname")
    assert s_pg_explicit.normalized_database_url == "postgresql+psycopg://user:pass@host:5432/dbname"


def test_build_engine_kwargs_neon_and_sqlite():
    pg_kwargs = build_engine_kwargs(
        "postgresql+psycopg://user:pass@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
    )
    assert pg_kwargs["connect_args"] == {"prepare_threshold": None}
    assert pg_kwargs["pool_pre_ping"] is True
    assert pg_kwargs["pool_recycle"] == 300

    sqlite_kwargs = build_engine_kwargs("sqlite:///./data/interview_assistant.db")
    assert sqlite_kwargs["connect_args"] == {"check_same_thread": False}
    assert "pool_recycle" not in sqlite_kwargs


def test_postgresql_ddl_compilation_for_all_tables():
    dialect = postgresql.dialect()
    table_names = set(Base.metadata.tables.keys())
    assert table_names == {
        "student_profiles",
        "resumes",
        "interview_sessions",
        "transcript_segments",
        "question_answers",
        "revoked_tokens",
    }

    ddls: dict[str, str] = {}
    for name, table in Base.metadata.tables.items():
        ddl = str(CreateTable(table).compile(dialect=dialect))
        ddls[name] = ddl
        for idx in table.indexes:
            idx_ddl = str(CreateIndex(idx).compile(dialect=dialect))
            assert "CREATE INDEX" in idx_ddl

    assert "TIMESTAMP WITH TIME ZONE" in ddls["student_profiles"]
    assert "JSON" in ddls["resumes"]
    assert "ON DELETE CASCADE" in ddls["resumes"]
    assert "ON DELETE SET NULL" in ddls["interview_sessions"]
    assert "ON DELETE CASCADE" in ddls["transcript_segments"]
    assert "ON DELETE CASCADE" in ddls["question_answers"]
    assert "FLOAT" in ddls["interview_sessions"]
    assert "BOOLEAN" in ddls["interview_sessions"]

    # Verify core SELECT & DELETE statements compile under PostgreSQL dialect
    for stmt in (
        select(StudentProfile).order_by(StudentProfile.created_at.desc()),
        select(Resume).order_by(Resume.updated_at.desc()),
        select(InterviewSession).order_by(InterviewSession.created_at.desc()),
        select(QuestionAnswer.question_text).where(QuestionAnswer.session_id == "abc").order_by(QuestionAnswer.created_at),
        delete(QuestionAnswer),
        delete(TranscriptSegment),
        delete(InterviewSession),
        delete(Resume),
        delete(StudentProfile),
    ):
        sql = str(stmt.compile(dialect=dialect))
        assert len(sql) > 10


def test_delete_all_order_respects_foreign_keys():
    eng = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    from sqlalchemy import event

    @event.listens_for(eng, "connect")
    def _fk_on(conn, _rec):
        conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(bind=eng)
    Session = sessionmaker(bind=eng)
    with Session() as db:
        prof = StudentProfile(name="Test Student")
        db.add(prof)
        db.flush()
        res = Resume(profile_id=prof.id, filename="r.txt", file_type="txt", raw_text="sample", structured_data={})
        db.add(res)
        db.flush()
        sess = InterviewSession(profile_id=prof.id, resume_id=res.id, ws_token_hash="a" * 64, consent_confirmed=True)
        db.add(sess)
        db.flush()
        db.add(TranscriptSegment(session_id=sess.id, text="Hello"))
        db.add(QuestionAnswer(session_id=sess.id, question_text="Why?"))
        db.commit()

        # Mirror /api/settings/all-data child-to-parent delete order
        db.execute(delete(QuestionAnswer))
        db.execute(delete(TranscriptSegment))
        db.execute(delete(InterviewSession))
        db.execute(delete(Resume))
        db.execute(delete(StudentProfile))
        db.commit()

        assert db.execute(select(StudentProfile)).scalars().all() == []
        assert db.execute(select(InterviewSession)).scalars().all() == []


@pytest.mark.asyncio
async def test_ws_config_clamps_string_lengths_for_postgres():
    class _DummyWs:
        async def send_text(self, _text: str) -> None:
            return None

    coord = LiveInterviewCoordinator(_DummyWs(), "sess-1")  # type: ignore[arg-type]
    await coord.handle_control({
        "type": "config",
        "language": "x" * 100,
        "answer_format": "y" * 100,
    })
    assert len(coord.language) == 20
    assert len(coord.answer_format) == 40


def test_ephemeral_sqlite_warning_on_render(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    s_ephemeral = Settings(DATABASE_URL="sqlite:///./data/interview_assistant.db")
    assert s_ephemeral.is_ephemeral_sqlite_on_render is True

    s_disk = Settings(DATABASE_URL="sqlite:////var/data/interview_assistant.db")
    assert s_disk.is_ephemeral_sqlite_on_render is False

    s_pg = Settings(DATABASE_URL="postgresql://user:pass@host:5432/dbname?sslmode=require")
    assert s_pg.is_ephemeral_sqlite_on_render is False

    monkeypatch.delenv("RENDER", raising=False)
    assert s_ephemeral.is_ephemeral_sqlite_on_render is False


def test_health_exposes_backend_type_without_leaking_url(monkeypatch):
    monkeypatch.delenv("RENDER", raising=False)
    reload_settings()
    client = TestClient(app)
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["database_backend"] in ("sqlite", "postgresql", "other")
    assert "ephemeral_storage_warning" in body
    assert "database_url" not in {k.lower() for k in body.keys()}


def test_ensure_sqlite_dir_handles_memory_and_absolute_paths():
    with patch.object(Path, "mkdir") as mock_mkdir:
        _ensure_sqlite_dir("sqlite:///:memory:")
        mock_mkdir.assert_not_called()

        _ensure_sqlite_dir("sqlite:////var/data/interview_assistant.db")
        mock_mkdir.assert_called_once_with(parents=True, exist_ok=True)
