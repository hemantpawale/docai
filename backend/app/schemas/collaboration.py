from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, EmailStr, Field


class AIAnalyzeRequest(BaseModel):
    job_type: str = Field(default="summarize", pattern="^(ocr_placement|summarize|qa|extract_entities|sensitive_scan)$")
    question: Optional[str] = Field(default=None, max_length=1000)
    external_consent_granted: bool = False
    provider: Optional[str] = Field(default=None, pattern="^(auto|local|gemini|openai)$")


class TemplateCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=500)
    category: str = Field(default="general", max_length=80)
    source_document_id: Optional[str] = None
    field_schema: List[Dict[str, Any]] = Field(default_factory=list)
    organization_id: Optional[str] = None


class ShareCreateRequest(BaseModel):
    recipient_email: Optional[EmailStr] = None
    permission: str = Field(default="view", pattern="^(view|edit|sign)$")
    can_download: bool = True
    expires_in_days: int = Field(default=14, ge=1, le=365)


class SigningRecipientInput(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=160)
    order_index: int = Field(default=1, ge=1)
    permission: str = Field(default="sign", pattern="^(sign|approve|view)$")
    can_download: bool = True


class SigningRequestCreate(BaseModel):
    document_id: str
    title: str = Field(min_length=1, max_length=255)
    message: str = Field(default="", max_length=2000)
    signing_mode: str = Field(default="parallel", pattern="^(parallel|sequential)$")
    expires_in_days: int = Field(default=14, ge=1, le=180)
    recipients: List[SigningRecipientInput] = Field(min_length=1, max_length=20)


class RecipientSignPayload(BaseModel):
    consent_confirmed: bool
    signature_asset_id: Optional[str] = None
    stamp_asset_id: Optional[str] = None
    page_index: int = Field(default=0, ge=0)
    x_norm: float = Field(default=0.65, ge=0.0, le=1.0)
    y_norm: float = Field(default=0.78, ge=0.0, le=1.0)
    width_norm: float = Field(default=0.22, gt=0.0, le=1.0)
    height_norm: float = Field(default=0.08, gt=0.0, le=1.0)


class SupportTicketCreate(BaseModel):
    subject: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=5, max_length=4000)
    category: str = Field(default="general", max_length=60)
    priority: str = Field(default="medium", pattern="^(low|medium|high|urgent)$")


class SupportAccessGrantCreate(BaseModel):
    document_id: Optional[str] = None
    reason: str = Field(min_length=5, max_length=255)
    expires_hours: int = Field(default=24, ge=1, le=168)


class AdminUserPatch(BaseModel):
    role: Optional[str] = Field(default=None, pattern="^(individual|business|org_admin|super_admin)$")
    is_active: Optional[bool] = None


class AdminConfigUpdate(BaseModel):
    value: Dict[str, Any]
    description: str = ""


class AdminTicketPatch(BaseModel):
    status: str = Field(pattern="^(open|in_progress|resolved|closed)$")
    admin_response: Optional[str] = Field(default=None, max_length=4000)
