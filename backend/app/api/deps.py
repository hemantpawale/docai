from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

import jwt
from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.logging import user_id_var
from app.core.security import decode_access_token, has_permission
from app.models import (
    Document,
    DocumentShare,
    OrganizationMember,
    SigningRecipient,
    SigningRequest,
    SupportAccessGrant,
    User,
    UserSession,
)
from app.services.audit_service import record_audit


def get_client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else ""


def get_current_user(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    token = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif request.cookies.get("docseal_access_token"):
        token = request.cookies.get("docseal_access_token")

    if not token:
        raise AppError("UNAUTHORIZED", "Authentication required.", 401)

    try:
        payload = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise AppError("TOKEN_EXPIRED", "Access token has expired.", 401)
    except Exception:
        raise AppError("INVALID_TOKEN", "Invalid authentication token.", 401)

    user_id = payload.get("sub")
    session_id = payload.get("sid")
    if not user_id or not session_id:
        raise AppError("INVALID_TOKEN", "Malformed authentication token.", 401)

    session = db.get(UserSession, session_id)
    now = datetime.now(timezone.utc)
    if not session or session.revoked_at is not None or session.expires_at < now:
        raise AppError("SESSION_REVOKED", "Session is no longer active. Please log in again.", 401)

    user = db.get(User, user_id)
    if not user or user.is_deleted or not user.is_active:
        raise AppError("UNAUTHORIZED", "User account is disabled or deleted.", 401)

    user_id_var.set(user.id)
    return user


def require_permission(permission: str):
    def _dep(user: User = Depends(get_current_user)) -> User:
        if not has_permission(user.role, permission):
            raise AppError("FORBIDDEN", f"Missing required permission: {permission}", 403)
        return user

    return _dep


def require_super_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "super_admin":
        raise AppError("FORBIDDEN", "Super Admin privileges are required.", 403)
    return user


def get_user_org_ids(db: Session, user_id: str) -> list[str]:
    rows = db.scalars(
        select(OrganizationMember.organization_id).where(OrganizationMember.user_id == user_id)
    ).all()
    return list(rows)


def assert_document_access(
    db: Session,
    doc_id: str,
    user: User,
    *,
    require_edit: bool = False,
    allow_trash: bool = False,
) -> Document:
    """
    Strictly isolate private documents:
    - Owner always has access
    - Organization members have access if doc belongs to their org
    - Explicit unrevoked DocumentShare or SigningRecipient grants scoped access
    - Super Admins do NOT have unrestricted access unless an active SupportAccessGrant exists (and it is audited!)
    """
    doc = db.get(Document, doc_id)
    if not doc or (doc.is_deleted and not allow_trash):
        raise AppError("DOCUMENT_NOT_FOUND", "Document not found.", 404)

    if doc.owner_id == user.id:
        return doc

    if doc.organization_id and doc.organization_id in get_user_org_ids(db, user.id):
        return doc

    now = datetime.now(timezone.utc)
    share = db.scalar(
        select(DocumentShare).where(
            DocumentShare.document_id == doc_id,
            DocumentShare.revoked_at.is_(None),
            (DocumentShare.recipient_user_id == user.id) | (DocumentShare.recipient_email == user.email),
        )
    )
    if share and (share.expires_at is None or share.expires_at > now):
        if not require_edit or share.permission in ("edit", "sign"):
            return doc

    recipient = db.scalar(
        select(SigningRecipient)
        .join(SigningRequest, SigningRequest.id == SigningRecipient.signing_request_id)
        .where(
            SigningRequest.document_id == doc_id,
            SigningRequest.status.in_(["pending", "in_progress", "completed"]),
            (SigningRecipient.recipient_user_id == user.id) | (SigningRecipient.email == user.email),
        )
    )
    if recipient:
        if not require_edit or recipient.permission in ("sign", "approve"):
            return doc

    # Explicit audited support grant only for super_admin
    if user.role == "super_admin":
        grant = db.scalar(
            select(SupportAccessGrant).where(
                SupportAccessGrant.user_id == doc.owner_id,
                SupportAccessGrant.revoked_at.is_(None),
                SupportAccessGrant.expires_at > now,
                (SupportAccessGrant.document_id == doc_id) | (SupportAccessGrant.document_id.is_(None)),
            )
        )
        if grant:
            record_audit(
                db,
                actor_id=user.id,
                resource_type="document",
                resource_id=doc.id,
                action="admin.support_access_used",
                details={"grant_id": grant.id, "reason": grant.reason},
            )
            db.commit()
            return doc

    raise AppError("FORBIDDEN", "You do not have permission to access this document.", 403)
