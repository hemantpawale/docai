from __future__ import annotations

import base64
import io
from datetime import datetime, timedelta, timezone

import pyotp
import qrcode
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import decrypt_field, encrypt_field, generate_secure_token, hash_password, hash_token
from app.models import User, UserProfile, UserSession, UserSettings, UserToken
from app.schemas import (
    ForgotPasswordRequest,
    GoogleAuthRequest,
    LoginRequest,
    ProfileSettingsUpdate,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    TwoFactorVerifyRequest,
    VerifyEmailRequest,
)
from app.services.audit_service import record_audit
from app.services.auth_service import create_guest_session, google_sign_in, login_user, register_user, rotate_refresh_token

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _set_auth_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    settings = get_settings()
    secure = settings.APP_ENV == "production"
    response.set_cookie(
        "docseal_access_token",
        access_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.JWT_ACCESS_EXPIRE_MINUTES * 60,
        path="/",
    )
    response.set_cookie(
        "docseal_refresh_token",
        refresh_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.JWT_REFRESH_EXPIRE_DAYS * 86400,
        path="/",
    )


@router.post("/register", status_code=201)
def register(payload: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    tokens, verify_token = register_user(
        db,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        account_type=payload.account_type,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    _set_auth_cookies(response, tokens["access_token"], tokens["refresh_token"])
    # Include verification token in dev mode only when SMTP is unconfigured so local/E2E verification works cleanly
    settings = get_settings()
    if not settings.SMTP_HOST and settings.APP_ENV != "production":
        tokens["dev_verification_token"] = verify_token
    return tokens


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    tokens = login_user(
        db,
        email=payload.email,
        password=payload.password,
        totp_code=payload.totp_code,
        device_name=payload.device_name,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    _set_auth_cookies(response, tokens["access_token"], tokens["refresh_token"])
    return tokens


@router.post("/google")
def google_oauth(payload: GoogleAuthRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    tokens = google_sign_in(
        db,
        id_token=payload.id_token,
        device_name=payload.device_name,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    _set_auth_cookies(response, tokens["access_token"], tokens["refresh_token"])
    return tokens


@router.post("/refresh")
def refresh(payload: RefreshRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    raw_refresh = payload.refresh_token or request.cookies.get("docseal_refresh_token")
    if not raw_refresh:
        raise AppError("MISSING_REFRESH_TOKEN", "Refresh token is required.", 401)
    tokens = rotate_refresh_token(
        db,
        raw_refresh,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    _set_auth_cookies(response, tokens["access_token"], tokens["refresh_token"])
    return tokens


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    db: Session = Depends(get_db),
) -> dict:
    raw_refresh = (payload.refresh_token if payload else None) or request.cookies.get("docseal_refresh_token")
    if raw_refresh:
        sess = db.scalar(select(UserSession).where(UserSession.refresh_token_hash == hash_token(raw_refresh)))
        if sess and not sess.revoked_at:
            sess.revoked_at = datetime.now(timezone.utc)
            db.commit()
    response.delete_cookie("docseal_access_token", path="/")
    response.delete_cookie("docseal_refresh_token", path="/")
    return {"status": "logged_out"}


@router.post("/logout-all")
def logout_all_devices(response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    now = datetime.now(timezone.utc)
    sessions = db.scalars(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))).all()
    for s in sessions:
        s.revoked_at = now
    record_audit(db, actor_id=user.id, resource_type="session", action="auth.logout_all", details={"revoked_count": len(sessions)})
    db.commit()
    response.delete_cookie("docseal_access_token", path="/")
    response.delete_cookie("docseal_refresh_token", path="/")
    return {"status": "all_sessions_revoked", "revoked_count": len(sessions)}


@router.post("/verify-email")
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)) -> dict:
    tok = db.scalar(
        select(UserToken).where(
            UserToken.token_hash == hash_token(payload.token),
            UserToken.token_type == "email_verify",
        )
    )
    now = datetime.now(timezone.utc)
    if not tok or tok.used_at is not None or tok.expires_at < now:
        raise AppError("INVALID_TOKEN", "Verification token is invalid or expired.", 400)
    user = db.get(User, tok.user_id)
    if not user:
        raise AppError("USER_NOT_FOUND", "User not found.", 404)
    user.email_verified = True
    tok.used_at = now
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.email_verified")
    db.commit()
    return {"status": "verified", "email_verified": True}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)) -> dict:
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower(), User.is_deleted.is_(False)))
    out: dict = {"status": "ok", "message": "If an account exists for that email, a password reset token has been generated."}
    if user:
        raw_tok = generate_secure_token(32)
        db.add(
            UserToken(
                user_id=user.id,
                token_type="password_reset",
                token_hash=hash_token(raw_tok),
                expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
            )
        )
        record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.password_reset_requested")
        db.commit()
        settings = get_settings()
        if not settings.SMTP_HOST and settings.APP_ENV != "production":
            out["dev_reset_token"] = raw_tok
    return out


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)) -> dict:
    tok = db.scalar(
        select(UserToken).where(
            UserToken.token_hash == hash_token(payload.token),
            UserToken.token_type == "password_reset",
        )
    )
    now = datetime.now(timezone.utc)
    if not tok or tok.used_at is not None or tok.expires_at < now:
        raise AppError("INVALID_TOKEN", "Reset token is invalid or expired.", 400)
    user = db.get(User, tok.user_id)
    if not user:
        raise AppError("USER_NOT_FOUND", "User not found.", 404)
    user.password_hash = hash_password(payload.new_password)
    tok.used_at = now
    # Invalidate active sessions after password reset
    sessions = db.scalars(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))).all()
    for s in sessions:
        s.revoked_at = now
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.password_reset_completed")
    db.commit()
    return {"status": "password_updated"}


@router.post("/guest", status_code=201)
def guest_session(request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    """Create or resume an instant persistent guest workspace session with no sign-in required."""
    try:
        user = get_current_user(request=request, authorization=request.headers.get("authorization"), db=db)
        return {"authenticated": True, "user": get_me(user=user, db=db)}
    except AppError:
        tokens = create_guest_session(
            db,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent", ""),
        )
        _set_auth_cookies(response, tokens["access_token"], tokens["refresh_token"])
        return tokens


@router.get("/session")
def get_session_state(request: Request, db: Session = Depends(get_db)) -> dict:
    """Non-error session hydration probe for web app startup without 401 console noise."""
    try:
        user = get_current_user(request=request, authorization=request.headers.get("authorization"), db=db)
        return {"authenticated": True, "user": get_me(user=user, db=db)}
    except AppError:
        return {"authenticated": False, "user": None}


@router.get("/me")
def get_me(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    user_settings = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "email_verified": user.email_verified,
        "two_factor_enabled": user.two_factor_enabled,
        "auth_provider": user.auth_provider,
        "created_at": user.created_at,
        "profile": {
            "phone": profile.phone if profile else None,
            "job_title": profile.job_title if profile else None,
            "company_name": profile.company_name if profile else None,
            "country": profile.country if profile else "IN",
            "timezone": profile.timezone if profile else "Asia/Kolkata",
        },
        "settings": {
            "theme": user_settings.theme if user_settings else "system",
            "locale": user_settings.locale if user_settings else "en",
            "default_ink_color": user_settings.default_ink_color if user_settings else "#0F172A",
            "auto_save_interval_sec": user_settings.auto_save_interval_sec if user_settings else 3,
            "snap_to_guides": user_settings.snap_to_guides if user_settings else True,
            "ai_external_consent": user_settings.ai_external_consent if user_settings else False,
            "email_notifications": user_settings.email_notifications if user_settings else True,
        },
    }


@router.patch("/me")
def update_me(payload: ProfileSettingsUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()

    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    for field in ("phone", "job_title", "company_name", "country", "timezone"):
        val = getattr(payload, field)
        if val is not None:
            setattr(profile, field, val)

    user_settings = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    if not user_settings:
        user_settings = UserSettings(user_id=user.id)
        db.add(user_settings)
    for field in ("theme", "locale", "default_ink_color", "auto_save_interval_sec", "snap_to_guides", "ai_external_consent", "email_notifications"):
        val = getattr(payload, field)
        if val is not None:
            setattr(user_settings, field, val)

    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="user.profile_updated")
    db.commit()
    return get_me(user=user, db=db)


@router.post("/2fa/setup")
def setup_2fa(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    secret = pyotp.random_base32()
    user.two_factor_secret_enc = encrypt_field(secret)
    db.commit()
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name="DocSeal AI")
    qr = qrcode.make(uri)
    buf = io.BytesIO()
    qr.save(buf, format="PNG")
    qr_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return {
        "secret": secret,
        "otpauth_uri": uri,
        "qr_code_data_url": f"data:image/png;base64,{qr_b64}",
    }


@router.post("/2fa/enable")
def enable_2fa(payload: TwoFactorVerifyRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    secret = decrypt_field(user.two_factor_secret_enc or "")
    if not secret:
        raise AppError("TWO_FACTOR_NOT_SETUP", "Initialize 2FA setup first.", 400)
    if not pyotp.TOTP(secret).verify(payload.code.strip(), valid_window=1):
        raise AppError("INVALID_TWO_FACTOR_CODE", "Invalid 2FA verification code.", 400)
    user.two_factor_enabled = True
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.2fa_enabled")
    db.commit()
    return {"two_factor_enabled": True}


@router.post("/2fa/disable")
def disable_2fa(payload: TwoFactorVerifyRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    if not user.two_factor_enabled:
        return {"two_factor_enabled": False}
    secret = decrypt_field(user.two_factor_secret_enc or "")
    if not secret or not pyotp.TOTP(secret).verify(payload.code.strip(), valid_window=1):
        raise AppError("INVALID_TWO_FACTOR_CODE", "Invalid 2FA verification code.", 400)
    user.two_factor_enabled = False
    user.two_factor_secret_enc = None
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="auth.2fa_disabled")
    db.commit()
    return {"two_factor_enabled": False}


@router.get("/sessions")
def list_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(
        select(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .order_by(UserSession.created_at.desc())
    ).all()
    return {
        "sessions": [
            {
                "id": s.id,
                "device_name": s.device_name,
                "ip_address": s.ip_address,
                "created_at": s.created_at,
                "expires_at": s.expires_at,
            }
            for s in rows
        ]
    }


@router.delete("/account")
def delete_account(response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    now = datetime.now(timezone.utc)
    user.is_deleted = True
    user.is_active = False
    user.deleted_at = now
    user.email = f"deleted_{user.id}@deleted.docseal.local"
    for s in db.scalars(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))).all():
        s.revoked_at = now
    record_audit(db, actor_id=user.id, resource_type="user", resource_id=user.id, action="user.account_deleted")
    db.commit()
    response.delete_cookie("docseal_access_token", path="/")
    response.delete_cookie("docseal_refresh_token", path="/")
    return {"status": "account_deleted"}
