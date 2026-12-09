from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings

settings = get_settings()
_password_hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
_fernet = Fernet(settings.FIELD_ENCRYPTION_KEY.encode("utf-8"))


ROLE_PERMISSIONS: Dict[str, set[str]] = {
    "individual": {
        "documents:read",
        "documents:write",
        "documents:export",
        "documents:share",
        "signatures:manage",
        "stamps:manage",
        "ai:use",
        "templates:read",
        "billing:self",
        "support:create",
    },
    "business": {
        "documents:read",
        "documents:write",
        "documents:export",
        "documents:share",
        "signatures:manage",
        "stamps:manage",
        "org:read",
        "org:stamps:read",
        "ai:use",
        "templates:read",
        "templates:write",
        "billing:self",
        "support:create",
    },
    "org_admin": {
        "documents:read",
        "documents:write",
        "documents:export",
        "documents:share",
        "signatures:manage",
        "stamps:manage",
        "org:read",
        "org:manage",
        "org:members:manage",
        "org:stamps:read",
        "org:stamps:manage",
        "org:audit:read",
        "ai:use",
        "templates:read",
        "templates:write",
        "billing:self",
        "support:create",
    },
    "super_admin": {
        "*",
        "admin:portal",
        "admin:users",
        "admin:orgs",
        "admin:roles",
        "admin:stats",
        "admin:jobs",
        "admin:audit",
        "admin:config",
        "admin:tickets",
    },
}


def has_permission(role: str, permission: str) -> bool:
    perms = ROLE_PERMISSIONS.get(role, set())
    return "*" in perms or permission in perms


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return _password_hasher.verify(hashed_password, plain_password)
    except (VerifyMismatchError, Exception):
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_secure_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def encrypt_field(value: str) -> str:
    return _fernet.encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_field(encrypted: str) -> Optional[str]:
    try:
        return _fernet.decrypt(encrypted.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return None


def create_access_token(
    user_id: str,
    role: str,
    session_id: str,
    org_id: Optional[str] = None,
    expires_delta: Optional[timedelta] = None,
) -> str:
    now = datetime.now(timezone.utc)
    exp = now + (expires_delta or timedelta(minutes=settings.JWT_ACCESS_EXPIRE_MINUTES))
    payload: Dict[str, Any] = {
        "sub": user_id,
        "role": role,
        "sid": session_id,
        "org_id": org_id,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": secrets.token_hex(12),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> Dict[str, Any]:
    return jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])


def sign_storage_url(object_key: str, expires_at_ts: int, inline: bool = False) -> str:
    msg = f"{object_key}:{expires_at_ts}:{int(inline)}".encode("utf-8")
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_storage_signature(object_key: str, expires_at_ts: int, sig: str, inline: bool = False) -> bool:
    if expires_at_ts < int(datetime.now(timezone.utc).timestamp()):
        return False
    expected = sign_storage_url(object_key, expires_at_ts, inline=inline)
    return hmac.compare_digest(expected, sig)
