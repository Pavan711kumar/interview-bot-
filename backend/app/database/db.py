"""SQLAlchemy database engine and session management (SQLite & PostgreSQL ready)."""

from pathlib import Path
from typing import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def _ensure_sqlite_dir(database_url: str) -> None:
    if database_url.startswith("sqlite:///"):
        raw_path = database_url.replace("sqlite:///", "", 1)
        if raw_path and raw_path != ":memory:":
            Path(raw_path).parent.mkdir(parents=True, exist_ok=True)


def build_engine_kwargs(url: str) -> dict:
    """Build SQLAlchemy create_engine kwargs tailored for SQLite or Neon/PostgreSQL."""
    is_sqlite = url.startswith("sqlite")
    if is_sqlite:
        return {"connect_args": {"check_same_thread": False}, "future": True}

    connect_args: dict = {}
    if url.startswith("postgresql+psycopg://"):
        # Disable automatic prepared statements so PgBouncer transaction poolers
        # (such as Neon's "-pooler" endpoint) never hit DuplicatePreparedStatement.
        connect_args["prepare_threshold"] = None
    return {
        "connect_args": connect_args,
        "pool_pre_ping": True,
        # Recycle pooled SSL connections so serverless Postgres (e.g., Neon) wakes cleanly
        "pool_recycle": 300,
        "future": True,
    }


def create_db_engine(database_url: str | None = None):
    url = database_url or get_settings().normalized_database_url
    _ensure_sqlite_dir(url)
    is_sqlite = url.startswith("sqlite")
    eng = create_engine(url, **build_engine_kwargs(url))

    if is_sqlite:
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

    return eng


engine = create_db_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


def init_db() -> None:
    # Import models so metadata is populated before create_all
    from app.models import entities  # noqa: F401
    Base.metadata.create_all(bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
