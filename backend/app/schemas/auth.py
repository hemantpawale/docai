from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=160)
    account_type: str = Field(default="individual", pattern="^(individual|business)$")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    totp_code: Optional[str] = Field(default=None, max_length=12)
    device_name: str = Field(default="Web Browser", max_length=160)


class GoogleAuthRequest(BaseModel):
    id_token: str = Field(min_length=10)
    device_name: str = Field(default="Web Browser", max_length=160)


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=10)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10)
    new_password: str = Field(min_length=8, max_length=128)


class TwoFactorVerifyRequest(BaseModel):
    code: str = Field(min_length=6, max_length=12)


class ProfileSettingsUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    phone: Optional[str] = Field(default=None, max_length=32)
    job_title: Optional[str] = Field(default=None, max_length=120)
    company_name: Optional[str] = Field(default=None, max_length=160)
    country: Optional[str] = Field(default=None, max_length=80)
    timezone: Optional[str] = Field(default=None, max_length=80)
    theme: Optional[str] = Field(default=None, pattern="^(light|dark|system)$")
    locale: Optional[str] = Field(default=None, max_length=20)
    default_ink_color: Optional[str] = Field(default=None, max_length=20)
    auto_save_interval_sec: Optional[int] = Field(default=None, ge=1, le=60)
    snap_to_guides: Optional[bool] = None
    ai_external_consent: Optional[bool] = None
    email_notifications: Optional[bool] = None
