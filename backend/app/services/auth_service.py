from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple

import httpx
import pyotp
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.security import (
    create_access_token,
    decrypt_field,
    encrypt_field,
    generate_secure_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models import (
    Notification,
    OrganizationMember,
    SubscriptionPlan,
    UsageRecord,
    User,
    UserProfile,
    UserSession,
    UserSettings,
    UserSubscription,
    UserToken,
)
from app.services.audit_service import record_audit

logger = logging.getLogger(__name__)


def _ensure_user_defaults(db: Session, user: User) -> None:
    if not user.profile:
        db.add(UserProfile(user_id=user.id))
    if not user.settings:
        db.add(UserSettings(user_id=user.id))
    existing_sub = db.scalar(select(UserSubscription).where(UserSubscription.user_id == user.id))
    if not existing_sub:
        now = datetime.now(timezone.utc)
        db.add(
            UserSubscription(
                user_id=user.id,
                plan_code="free",
                status="active",
                current_period_start=now,
                current_period_end=now + timedelta(days=30),
            )
        )
    ym = datetime.now(timezone.utc).strftime("%Y-%m")
    existing_usage = db.scalar(
        select(UsageRecord).where(UsageRecord.user_id == user.id, UsageRecord.period_ym == ym)
    )
    if not existing_usage:
        db.add(UsageRecord(user_id=user.id, period_ym=ym))


def _issue_session_tokens(
    db: Session,
    user: User,
    *,
    device_name: str = "Web Browser",
    ip_address: str = "",
    user_agent: str = "",
) -> Dict[str, Any]:
    settings = get_settings()
    raw_refresh = generate_secure_token(40)
    session = UserSession(
        user_id=user.id,
        refresh_token_hash=hash_token(raw_refresh),
        device_name=device_name[:160],
        ip_address=ip_address[:64],
        user_agent=user_agent[:512],
        expires_at=datetime.now(timezone.utc) + timedelta(days=settings.JWT_REFRESH_EXPIRE_DAYS),
    )
    db.add(session)
    db.flush()

    membership = db.scalar(select(OrganizationMember).where(OrganizationMember.user_id == user.id))
    org_id = membership.organization_id if membership else None

    access_token = create_access_token(
        user_id=user.id,
        role=user.role,
        session_id=session.id,
        org_id=org_id,
    )
    user.last_login_at = datetime.now(timezone.utc)
    return {
        "access_token": access_token,
        "refresh_token": raw_refresh,
        "token_type": "bearer",
        "expires_in": settings.JWT_ACCESS_EXPIRE_MINUTES * 60,
        "session_id": session.id,
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "email_verified": user.email_verified,
            "two_factor_enabled": user.two_factor_enabled,
            "organization_id": org_id,
        },
    }


def create_guest_session(
    db: Session,
    *,
    ip_address: str = "",
    user_agent: str = "",
) -> Dict[str, Any]:
    """Provision a persistent anonymous workspace account so users can work without signing in."""
    guest_suffix = uuid.uuid4().hex[:12]
    user = User(
        email=f"guest-{guest_suffix}@guest.docseal.local",
        password_hash=hash_password(generate_secure_token(24)),
        full_name="Guest Workspace",
        role="individual",
        auth_provider="guest",
        email_verified=True,
        is_active=True,
    )
    db.add(user)
    db.flush()
    _ensure_user_defaults(db, user)
    tokens = _issue_session_tokens(
        db,
        user,
        device_name="Web Guest Workspace",
        ip_address=ip_address,
        user_agent=user_agent,
    )
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.guest_created")
    db.commit()
    return tokens


def register_user(
    db: Session,
    *,
    email: str,
    password: str,
    full_name: str,
    account_type: str = "individual",
    ip_address: str = "",
    user_agent: str = "",
) -> Tuple[Dict[str, Any], str]:
    clean_email = email.strip().lower()
    existing = db.scalar(select(User).where(User.email == clean_email))
    if existing and not existing.is_deleted:
        raise AppError("EMAIL_EXISTS", "An account with this email already exists.", 409)

    role = "business" if account_type == "business" else "individual"
    user = User(
        email=clean_email,
        password_hash=hash_password(password),
        full_name=full_name.strip(),
        role=role,
        auth_provider="password",
        email_verified=False,
    )
    db.add(user)
    db.flush()
    _ensure_user_defaults(db, user)

    verify_token = generate_secure_token(32)
    db.add(
        UserToken(
            user_id=user.id,
            token_type="email_verify",
            token_hash=hash_token(verify_token),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
        )
    )
    db.add(
        Notification(
            user_id=user.id,
            title="Welcome to DocSeal AI",
            body="Your account is created. Please verify your email address and create your first signature.",
            category="auth",
            action_url="/settings",
        )
    )
    record_audit(
        db,
        actor_id=user.id,
        resource_type="user",
        resource_id=user.id,
        action="user.registered",
        ip_address=ip_address,
        user_agent=user_agent,
    )
    tokens = _issue_session_tokens(db, user, ip_address=ip_address, user_agent=user_agent)
    db.commit()
    return tokens, verify_token


def login_user(
    db: Session,
    *,
    email: str,
    password: str,
    totp_code: Optional[str] = None,
    device_name: str = "Web Browser",
    ip_address: str = "",
    user_agent: str = "",
) -> Dict[str, Any]:
    clean_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == clean_email, User.is_deleted.is_(False)))
    if not user or not user.password_hash or not verify_password(password, user.password_hash):
        raise AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
    if not user.is_active:
        raise AppError("ACCOUNT_DISABLED", "This account has been suspended by an administrator.", 403)

    if user.two_factor_enabled:
        if not totp_code:
            raise AppError("TWO_FACTOR_REQUIRED", "Two-factor authentication code is required.", 401, {"two_factor_required": True})
        secret = decrypt_field(user.two_factor_secret_enc or "")
        if not secret or not pyotp.TOTP(secret).verify(totp_code.strip(), valid_window=1):
            raise AppError("INVALID_TWO_FACTOR_CODE", "Invalid authenticator code.", 401)

    _ensure_user_defaults(db, user)
    tokens = _issue_session_tokens(db, user, device_name=device_name, ip_address=ip_address, user_agent=user_agent)
    record_audit(
        db,
        actor_id=user.id,
        resource_type="session",
        resource_id=tokens["session_id"],
        action="auth.login",
        ip_address=ip_address,
        user_agent=user_agent,
    )
    db.commit()
    return tokens


def google_sign_in(
    db: Session,
    *,
    id_token: str,
    device_name: str = "Web Browser",
    ip_address: str = "",
    user_agent: str = "",
) -> Dict[str, Any]:
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID:
        raise AppError(
            "GOOGLE_OAUTH_NOT_CONFIGURED",
            "Google Sign-In requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in environment configuration.",
            501,
        )
    # Verify ID token with Google's official tokeninfo endpoint
    resp = httpx.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": id_token}, timeout=8.0)
    if resp.status_code != 200:
        raise AppError("INVALID_GOOGLE_TOKEN", "Could not verify Google ID token.", 401)
    info = resp.json()
    if info.get("aud") != settings.GOOGLE_CLIENT_ID:
        raise AppError("INVALID_GOOGLE_AUDIENCE", "Google token audience mismatch.", 401)

    email = str(info.get("email", "")).strip().lower()
    sub = str(info.get("sub", ""))
    full_name = str(info.get("name") or email.split("@")[0])
    if not email or not sub:
        raise AppError("INVALID_GOOGLE_CLAIMS", "Missing email or sub claim in Google token.", 401)

    user = db.scalar(select(User).where(User.email == email, User.is_deleted.is_(False)))
    if not user:
        user = User(
            email=email,
            full_name=full_name,
            auth_provider="google",
            google_sub=sub,
            email_verified=bool(info.get("email_verified", True)),
            role="individual",
        )
        db.add(user)
        db.flush()
    else:
        user.google_sub = user.google_sub or sub
        if info.get("email_verified"):
            user.email_verified = True

    _ensure_user_defaults(db, user)
    tokens = _issue_session_tokens(db, user, device_name=device_name, ip_address=ip_address, user_agent=user_agent)
    record_audit(db, actor_id=user.id, resource_type="session", resource_id=tokens["session_id"], action="auth.google_login", ip_address=ip_address)
    db.commit()
    return tokens


def rotate_refresh_token(db: Session, raw_refresh_token: str, ip_address: str = "", user_agent: str = "") -> Dict[str, Any]:
    token_hash = hash_token(raw_refresh_token)
    session = db.scalar(select(UserSession).where(UserSession.refresh_token_hash == token_hash))
    if not session:
        raise AppError("INVALID_REFRESH_TOKEN", "Session refresh token is invalid.", 401)
    if session.revoked_at is not None:
        # Refresh token reuse detected -> revoke all active sessions for security!
        active_sessions = db.scalars(
            select(UserSession).where(UserSession.user_id == session.user_id, UserSession.revoked_at.is_(None))
        ).all()
        now = datetime.now(timezone.utc)
        for s in active_sessions:
            s.revoked_at = now
        db.commit()
        raise AppError("SESSION_REVOKED", "Refresh token reuse detected. All sessions have been revoked.", 401)

    now = datetime.now(timezone.utc)
    if session.expires_at < now:
        raise AppError("REFRESH_EXPIRED", "Session has expired. Please log in again.", 401)

    user = db.get(User, session.user_id)
    if not user or not user.is_active or user.is_deleted:
        raise AppError("ACCOUNT_UNAVAILABLE", "Account is unavailable.", 401)

    # Revoke old session and issue rotated session
    session.revoked_at = now
    tokens = _issue_session_tokens(db, user, device_name=session.device_name, ip_address=ip_address, user_agent=user_agent)
    db.commit()
    return tokens
