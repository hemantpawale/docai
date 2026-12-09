from __future__ import annotations

import base64
import hashlib
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from cryptography.fernet import Fernet
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _workspace_base_dir() -> Path:
    """Resolve writable base directory for local .local files in both monorepo and Docker (/app)."""
    backend_root = Path(__file__).resolve().parents[2]
    monorepo_root = backend_root.parent
    if monorepo_root != Path("/") and (monorepo_root / ".local").exists():
        return monorepo_root
    return backend_root


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    APP_NAME: str = "DocSeal AI"
    APP_ENV: str = "development"
    DEBUG: bool = False
    API_V1_PREFIX: str = "/api/v1"

    SECRET_KEY: str = ""
    FIELD_ENCRYPTION_KEY: str = ""
    JWT_ACCESS_EXPIRE_MINUTES: int = 15
    JWT_REFRESH_EXPIRE_DAYS: int = 7

    FRONTEND_URL: str = "http://localhost:3000"
    BACKEND_URL: str = "http://localhost:8000"
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8081"

    DATABASE_URL: str = "postgresql+psycopg://docseal:docseal_dev_password@localhost:5433/docseal_ai"
    REDIS_URL: str = "redis://localhost:6379/0"
    USE_LOCAL_REDIS_FALLBACK: bool = True

    STORAGE_BACKEND: str = "local"  # local | s3
    LOCAL_STORAGE_PATH: str = "./.local/storage"
    S3_ENDPOINT_URL: str = ""
    S3_BUCKET_NAME: str = "docseal-private-assets"
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_REGION: str = "ap-south-1"
    SIGNED_URL_EXPIRE_SECONDS: int = 900

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:3000/auth/google/callback"

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "noreply@docseal.ai"

    AI_PROVIDER: str = "auto"  # auto | gemini | openai | local
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"

    OCR_PROVIDER: str = "auto"  # auto | rapidocr | tesseract | pymupdf
    TESSERACT_CMD: str = ""
    LIBREOFFICE_CMD: str = ""

    MAX_UPLOAD_SIZE_MB: int = 50
    MAX_ASSET_UPLOAD_SIZE_MB: int = 15
    MAX_PDF_PAGES: int = 250
    RATE_LIMIT_PER_MINUTE: int = 120
    AUTH_RATE_LIMIT_PER_MINUTE: int = 20

    ESIGN_PROVIDER: str = "disabled"
    ESIGN_API_URL: str = ""
    ESIGN_API_KEY: str = ""
    ESIGN_ASP_ID: str = ""
    ESIGN_CALLBACK_URL: str = ""

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        val = (value or "").strip()
        if val.startswith("postgres://"):
            return "postgresql+psycopg://" + val[len("postgres://") :]
        if val.startswith("postgresql://"):
            return "postgresql+psycopg://" + val[len("postgresql://") :]
        return val

    @field_validator("SECRET_KEY", mode="before")
    @classmethod
    def validate_secret_key(cls, value: str) -> str:
        val = (value or "").strip()
        if not val or val.startswith("replace-with"):
            # Persist a deterministic local dev key in .local so restarts keep valid tokens
            local_key_file = _workspace_base_dir() / ".local" / "dev_secret.key"
            local_key_file.parent.mkdir(parents=True, exist_ok=True)
            if local_key_file.exists():
                return local_key_file.read_text(encoding="utf-8").strip()
            generated = secrets.token_urlsafe(48)
            local_key_file.write_text(generated, encoding="utf-8")
            return generated
        return val

    @field_validator("FIELD_ENCRYPTION_KEY", mode="before")
    @classmethod
    def validate_field_key(cls, value: str) -> str:
        val = (value or "").strip()
        if not val or val.startswith("replace-with"):
            local_key_file = _workspace_base_dir() / ".local" / "dev_fernet.key"
            local_key_file.parent.mkdir(parents=True, exist_ok=True)
            if local_key_file.exists():
                return local_key_file.read_text(encoding="utf-8").strip()
            generated = Fernet.generate_key().decode("utf-8")
            local_key_file.write_text(generated, encoding="utf-8")
            return generated
        try:
            Fernet(val.encode("utf-8"))
            return val
        except Exception:
            return base64.urlsafe_b64encode(hashlib.sha256(val.encode("utf-8")).digest()).decode("utf-8")

    @property
    def cors_origin_list(self) -> List[str]:
        origins = [o.strip().rstrip("/") for o in self.CORS_ORIGINS.split(",") if o.strip()]
        frontend = (self.FRONTEND_URL or "").strip().rstrip("/")
        if frontend and frontend not in origins:
            origins.append(frontend)
        return origins

    @property
    def storage_root(self) -> Path:
        p = Path(self.LOCAL_STORAGE_PATH)
        if not p.is_absolute():
            p = (_workspace_base_dir() / p).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    def assert_production_safety(self) -> None:
        if self.APP_ENV.lower() == "production":
            if len(self.SECRET_KEY) < 32:
                raise RuntimeError("SECRET_KEY must be at least 32 characters in production")


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.assert_production_safety()
    return settings
