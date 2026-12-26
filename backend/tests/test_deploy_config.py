from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import Settings
from app.database.db import _ensure_sqlite_dir
from app.main import app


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


def test_normalized_database_url_postgres_and_sqlite():
    s_sqlite = Settings(DATABASE_URL="sqlite:////var/data/interview_assistant.db")
    assert s_sqlite.normalized_database_url == "sqlite:////var/data/interview_assistant.db"

    s_pg_legacy = Settings(DATABASE_URL="postgres://user:pass@host:5432/dbname")
    assert s_pg_legacy.normalized_database_url == "postgresql+psycopg://user:pass@host:5432/dbname"

    s_pg = Settings(DATABASE_URL="postgresql://user:pass@host:5432/dbname")
    assert s_pg.normalized_database_url == "postgresql+psycopg://user:pass@host:5432/dbname"

    s_pg_explicit = Settings(DATABASE_URL="postgresql+psycopg://user:pass@host:5432/dbname")
    assert s_pg_explicit.normalized_database_url == "postgresql+psycopg://user:pass@host:5432/dbname"


def test_ensure_sqlite_dir_handles_memory_and_absolute_paths():
    with patch.object(Path, "mkdir") as mock_mkdir:
        _ensure_sqlite_dir("sqlite:///:memory:")
        mock_mkdir.assert_not_called()

        _ensure_sqlite_dir("sqlite:////var/data/interview_assistant.db")
        mock_mkdir.assert_called_once_with(parents=True, exist_ok=True)
