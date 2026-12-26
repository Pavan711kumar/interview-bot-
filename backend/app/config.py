"""Application configuration loaded from environment variables."""

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
ENV_FILE = ROOT_DIR / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(ENV_FILE), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Environment & Single-User Access Control (NEVER exposed to frontend)
    app_env: str = Field(default="development", alias="APP_ENV")
    app_access_password: str = Field(default="", alias="APP_ACCESS_PASSWORD")
    app_auth_secret: str = Field(default="", alias="APP_AUTH_SECRET")
    auth_session_ttl_hours: int = Field(default=12, alias="AUTH_SESSION_TTL_HOURS")

    # AI Provider configuration (never exposed to frontend)
    ai_provider: str = Field(default="", alias="AI_PROVIDER")
    ai_api_key: str = Field(default="", alias="AI_API_KEY")
    ai_answer_model: str = Field(default="", alias="AI_ANSWER_MODEL")
    ai_transcription_model: str = Field(default="", alias="AI_TRANSCRIPTION_MODEL")

    # Server
    backend_host: str = Field(default="127.0.0.1", alias="BACKEND_HOST")
    backend_port: int = Field(default=8000, alias="BACKEND_PORT")
    debug: bool = Field(default=False, alias="DEBUG")

    # Database (SQLite default; PostgreSQL compatible)
    database_url: str = Field(
        default=f"sqlite:///{(ROOT_DIR / 'data' / 'interview_assistant.db').as_posix()}",
        alias="DATABASE_URL",
    )

    # Security / CORS
    allowed_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        alias="ALLOWED_ORIGINS",
    )
    max_resume_size_mb: int = Field(default=5, alias="MAX_RESUME_SIZE_MB")
    max_audio_chunk_bytes: int = Field(default=1048576, alias="MAX_AUDIO_CHUNK_BYTES")
    rate_limit_requests_per_min: int = Field(default=120, alias="RATE_LIMIT_REQUESTS_PER_MIN")

    @property
    def normalized_provider(self) -> str:
        return self.ai_provider.strip().lower()

    @property
    def normalized_database_url(self) -> str:
        url = self.database_url.strip()
        if not url:
            return f"sqlite:///{(ROOT_DIR / 'data' / 'interview_assistant.db').as_posix()}"
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg://", 1)
        if url.startswith("postgresql://"):
            return url.replace("postgresql://", "postgresql+psycopg://", 1)
        return url

    @property
    def database_backend(self) -> str:
        url = self.normalized_database_url.lower()
        if url.startswith("postgresql"):
            return "postgresql"
        if url.startswith("sqlite"):
            return "sqlite"
        return "other"

    @property
    def is_production(self) -> bool:
        env = self.app_env.strip().lower()
        on_render = os.environ.get("RENDER", "").strip().lower() == "true"
        return env in ("production", "prod") or on_render

    @property
    def auth_configured(self) -> bool:
        pwd_ok = len(self.app_access_password.strip()) >= 8
        secret = self.app_auth_secret.strip()
        secret_ok = (not secret) or len(secret) >= 16
        return pwd_ok and secret_ok

    @property
    def auth_required(self) -> bool:
        # Always fail closed in production/Render; also enforce locally whenever a password is set.
        return self.is_production or bool(self.app_access_password.strip())

    @property
    def clamped_auth_ttl_seconds(self) -> int:
        raw = 12 if self.auth_session_ttl_hours is None else int(self.auth_session_ttl_hours)
        hours = max(1, min(168, raw))
        return hours * 3600

    @property
    def is_ephemeral_sqlite_on_render(self) -> bool:
        on_render = os.environ.get("RENDER", "").strip().lower() == "true"
        if not on_render or self.database_backend != "sqlite":
            return False
        # Treat SQLite as persistent only if explicitly placed on a mounted disk (e.g. /var/data)
        return "/var/data/" not in self.normalized_database_url

    @property
    def origins_list(self) -> List[str]:
        raw = [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]
        if self.is_production:
            # Never allow wildcard CORS in production
            return [o for o in raw if o != "*"]
        return raw

    @property
    def max_resume_bytes(self) -> int:
        return self.max_resume_size_mb * 1024 * 1024

    @property
    def is_ai_configured(self) -> bool:
        return bool(self.normalized_provider and self.ai_api_key.strip())

    def masked_key(self) -> str:
        key = self.ai_api_key.strip()
        if not key:
            return ""
        if len(key) <= 8:
            return "*" * len(key)
        return f"{key[:4]}{'*' * (len(key) - 8)}{key[-4:]}"


@lru_cache()
def get_settings() -> Settings:
    return Settings()


def reload_settings() -> Settings:
    get_settings.cache_clear()
    return get_settings()
