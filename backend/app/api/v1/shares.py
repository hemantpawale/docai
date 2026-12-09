from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import generate_secure_token, hash_token
from app.models import Document, DocumentShare, Notification, User
from app.schemas import ShareCreateRequest
from app.services.audit_service import record_audit
from app.services.storage_service import get_storage_service

router = APIRouter(prefix="/shares", tags=["Document Shares"])


@router.get("/received")
def list_received_shares(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    now = datetime.now(timezone.utc)
    rows = db.scalars(
        select(DocumentShare)
        .where(
            DocumentShare.revoked_at.is_(None),
            (DocumentShare.recipient_user_id == user.id) | (DocumentShare.recipient_email == user.email),
        )
        .order_by(DocumentShare.created_at.desc())
    ).all()
    items = []
    for s in rows:
        if s.expires_at and s.expires_at < now:
            continue
        doc = db.get(Document, s.document_id)
        if not doc or doc.is_deleted:
            continue
        items.append(
            {
                "share_id": s.id,
                "document_id": doc.id,
                "document_title": doc.title,
                "document_status": doc.status,
                "permission": s.permission,
                "can_download": s.can_download,
                "expires_at": s.expires_at,
                "created_at": s.created_at,
            }
        )
    return {"items": items}


@router.get("/sent")
def list_sent_shares(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(
        select(DocumentShare).where(DocumentShare.shared_by_id == user.id).order_by(DocumentShare.created_at.desc())
    ).all()
    items = []
    for s in rows:
        doc = db.get(Document, s.document_id)
        items.append(
            {
                "id": s.id,
                "document_id": s.document_id,
                "document_title": doc.title if doc else "Document",
                "recipient_email": s.recipient_email,
                "permission": s.permission,
                "can_download": s.can_download,
                "expires_at": s.expires_at,
                "revoked_at": s.revoked_at,
                "created_at": s.created_at,
            }
        )
    return {"items": items}


@router.post("/documents/{doc_id}", status_code=201)
def create_share_link(
    doc_id: str,
    payload: ShareCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, doc_id, user, require_edit=True)
    if doc.owner_id != user.id:
        raise AppError("FORBIDDEN", "Only the document owner can share this document.", 403)

    raw_token = generate_secure_token(32)
    recipient_user = None
    if payload.recipient_email:
        recipient_user = db.scalar(select(User).where(User.email == payload.recipient_email.lower(), User.is_deleted.is_(False)))

    share = DocumentShare(
        document_id=doc.id,
        shared_by_id=user.id,
        recipient_user_id=recipient_user.id if recipient_user else None,
        recipient_email=payload.recipient_email.lower() if payload.recipient_email else None,
        permission=payload.permission,
        can_download=payload.can_download,
        share_token_hash=hash_token(raw_token),
        expires_at=datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days),
    )
    db.add(share)
    if recipient_user:
        db.add(
            Notification(
                user_id=recipient_user.id,
                title="Document Shared With You",
                body=f"{user.full_name} shared '{doc.title}' with {payload.permission} access.",
                category="share",
                action_url=f"/editor/{doc.id}",
            )
        )
    record_audit(db, actor_id=user.id, resource_type="document_share", resource_id=doc.id, action="share.created", details={"permission": payload.permission})
    db.commit()
    settings = get_settings()
    return {
        "share_id": share.id,
        "share_token": raw_token,
        "share_url": f"{settings.FRONTEND_URL}/shared?token={raw_token}",
        "expires_at": share.expires_at,
        "permission": share.permission,
        "can_download": share.can_download,
    }


@router.get("/public/{token}")
def resolve_share_link(token: str, db: Session = Depends(get_db)) -> dict:
    share = db.scalar(select(DocumentShare).where(DocumentShare.share_token_hash == hash_token(token)))
    now = datetime.now(timezone.utc)
    if not share or share.revoked_at is not None or (share.expires_at and share.expires_at < now):
        raise AppError("SHARE_INVALID", "Share link is invalid, expired, or revoked.", 404)
    doc = db.get(Document, share.document_id)
    if not doc or doc.is_deleted:
        raise AppError("DOCUMENT_NOT_FOUND", "Document no longer exists.", 404)
    storage = get_storage_service()
    return {
        "document_id": doc.id,
        "title": doc.title,
        "page_count": doc.page_count,
        "permission": share.permission,
        "can_download": share.can_download,
        "pdf_url": storage.generate_signed_url(doc.pdf_storage_key, inline=True, filename=f"{doc.title}.pdf"),
    }


@router.delete("/{share_id}")
def revoke_share_link(share_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    share = db.get(DocumentShare, share_id)
    if not share or share.shared_by_id != user.id:
        raise AppError("SHARE_NOT_FOUND", "Share record not found.", 404)
    share.revoked_at = datetime.now(timezone.utc)
    record_audit(db, actor_id=user.id, resource_type="document_share", resource_id=share.id, action="share.revoked")
    db.commit()
    return {"status": "revoked", "id": share_id}
