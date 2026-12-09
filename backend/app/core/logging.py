from __future__ import annotations

import contextvars
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict

request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
user_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("user_id", default="-")

REDACTED_KEYS = {
    "password",
    "password_hash",
    "token",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
    "secret",
    "api_key",
    "totp_secret",
    "signature_data",
    "raw_bytes",
    "document_text",
}


def scrub_sensitive(obj: Any) -> Any:
    """Recursively redact secrets, tokens, passwords, and raw document/signature data."""
    if isinstance(obj, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in obj.items():
            if str(k).lower() in REDACTED_KEYS:
                cleaned[k] = "[REDACTED]"
            else:
                cleaned[k] = scrub_sensitive(v)
        return cleaned
    if isinstance(obj, list):
        return [scrub_sensitive(item) for item in obj]
    return obj


class JsonFormatter(logging.Formatter):
    """Structured JSON formatter with correlation IDs and PII redaction."""

    def format(self, record: logging.LogRecord) -> str:
        payload: Dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "requestId": request_id_var.get("-"),
            "userId": user_id_var.get("-"),
        }
        extra_data = getattr(record, "extra_data", None)
        if isinstance(extra_data, dict):
            payload["context"] = scrub_sensitive(extra_data)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    root = logging.getLogger()
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root.handlers = [handler]
