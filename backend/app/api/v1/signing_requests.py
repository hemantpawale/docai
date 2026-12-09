from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import generate_secure_token, hash_token
from app.models import (
    Document,
    DocumentElement,
    Notification,
    SignatureAsset,
    SigningRecipient,
    SigningRequest,
    StampAsset,
    User,
)
from app.schemas import RecipientSignPayload, SigningRequestCreate
from app.services.audit_service import record_audit
from app.services.esign_service import get_signing_capabilities
from app.services.storage_service import get_storage_service

router = APIRouter(prefix="/signing", tags=["Signing Requests"])


@router.get("/capabilities")
def signing_capabilities() -> dict:
    return get_signing_capabilities()


@router.get("/requests")
def list_signing_requests(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    sent = db.scalars(
        select(SigningRequest).where(SigningRequest.requester_id == user.id).order_by(SigningRequest.created_at.desc())
    ).all()
    received_links = db.scalars(
        select(SigningRecipient)
        .where((SigningRecipient.recipient_user_id == user.id) | (SigningRecipient.email == user.email))
        .order_by(SigningRecipient.created_at.desc())
    ).all()

    def serialize_req(sr: SigningRequest) -> dict:
        doc = db.get(Document, sr.document_id)
        return {
            "id": sr.id,
            "document_id": sr.document_id,
            "document_title": doc.title if doc else "Document",
            "title": sr.title,
            "message": sr.message,
            "signing_mode": sr.signing_mode,
            "status": sr.status,
            "expires_at": sr.expires_at,
            "completed_at": sr.completed_at,
            "created_at": sr.created_at,
            "recipients": [
                {
                    "id": r.id,
                    "name": r.name,
                    "email": r.email,
                    "order_index": r.order_index,
                    "permission": r.permission,
                    "can_download": r.can_download,
                    "status": r.status,
                    "consent_given": r.consent_given,
                    "signed_at": r.signed_at,
                }
                for r in sr.recipients
            ],
        }

    received_items = []
    for r in received_links:
        sr = db.get(SigningRequest, r.signing_request_id)
        if not sr:
            continue
        doc = db.get(Document, sr.document_id)
        received_items.append(
            {
                "recipient_id": r.id,
                "signing_request_id": sr.id,
                "document_id": sr.document_id,
                "document_title": doc.title if doc else "Document",
                "title": sr.title,
                "signing_mode": sr.signing_mode,
                "request_status": sr.status,
                "recipient_status": r.status,
                "order_index": r.order_index,
                "permission": r.permission,
                "can_download": r.can_download,
                "expires_at": sr.expires_at,
            }
        )

    return {
        "sent": [serialize_req(s) for s in sent],
        "received": received_items,
    }


@router.post("/requests", status_code=201)
def create_signing_request(
    payload: SigningRequestCreate,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, payload.document_id, user, require_edit=True)
    if doc.owner_id != user.id:
        raise AppError("FORBIDDEN", "Only the document owner can initiate a signing request.", 403)

    now = datetime.now(timezone.utc)
    sr = SigningRequest(
        document_id=doc.id,
        requester_id=user.id,
        title=payload.title.strip(),
        message=payload.message.strip(),
        signing_mode=payload.signing_mode,
        status="pending",
        expires_at=now + timedelta(days=payload.expires_in_days),
    )
    db.add(sr)
    db.flush()

    settings = get_settings()
    recipient_links = []
    sorted_rec = sorted(payload.recipients, key=lambda r: r.order_index)
    for idx, r_in in enumerate(sorted_rec):
        raw_tok = generate_secure_token(32)
        email_low = r_in.email.strip().lower()
        target_user = db.scalar(select(User).where(User.email == email_low, User.is_deleted.is_(False)))

        is_active_turn = (payload.signing_mode == "parallel") or (idx == 0)
        rec = SigningRecipient(
            signing_request_id=sr.id,
            recipient_user_id=target_user.id if target_user else None,
            email=email_low,
            name=r_in.name.strip(),
            order_index=r_in.order_index,
            permission=r_in.permission,
            can_download=r_in.can_download,
            status="notified" if is_active_turn else "pending",
            access_token_hash=hash_token(raw_tok),
        )
        db.add(rec)
        db.flush()

        if target_user and is_active_turn:
            db.add(
                Notification(
                    user_id=target_user.id,
                    title="Signature Requested",
                    body=f"{user.full_name} requested your signature on '{doc.title}'.",
                    category="signing_request",
                    action_url=f"/sign/{raw_tok}",
                )
            )
        recipient_links.append(
            {
                "id": rec.id,
                "email": rec.email,
                "name": rec.name,
                "order_index": rec.order_index,
                "status": rec.status,
                "signing_token": raw_tok,
                "signing_url": f"{settings.FRONTEND_URL}/sign/{raw_tok}",
            }
        )

    doc.status = "pending_signature"
    record_audit(
        db,
        actor_id=user.id,
        resource_type="signing_request",
        resource_id=sr.id,
        action="signing_request.created",
        ip_address=get_client_ip(request),
        details={"document_id": doc.id, "mode": sr.signing_mode, "recipient_count": len(sorted_rec)},
    )
    db.commit()
    return {
        "id": sr.id,
        "document_id": doc.id,
        "title": sr.title,
        "signing_mode": sr.signing_mode,
        "status": sr.status,
        "expires_at": sr.expires_at,
        "recipients": recipient_links,
    }


def _resolve_recipient_token(db: Session, raw_token: str) -> tuple[SigningRecipient, SigningRequest, Document]:
    rec = db.scalar(select(SigningRecipient).where(SigningRecipient.access_token_hash == hash_token(raw_token)))
    if not rec:
        raise AppError("SIGNING_TOKEN_INVALID", "Signing link is invalid.", 404)
    sr = db.get(SigningRequest, rec.signing_request_id)
    if not sr or sr.status in ("cancelled", "expired"):
        raise AppError("SIGNING_REQUEST_INACTIVE", "This signing request has been cancelled or expired.", 410)
    now = datetime.now(timezone.utc)
    if sr.expires_at and sr.expires_at < now:
        sr.status = "expired"
        db.commit()
        raise AppError("SIGNING_REQUEST_EXPIRED", "This signing request has expired.", 410)
    doc = db.get(Document, sr.document_id)
    if not doc or doc.is_deleted:
        raise AppError("DOCUMENT_NOT_FOUND", "Document no longer exists.", 404)
    return rec, sr, doc


@router.get("/by-token/{token}")
def get_signing_session_by_token(
    token: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    rec, sr, doc = _resolve_recipient_token(db, token)
    if rec.recipient_user_id and rec.recipient_user_id != user.id and user.email.lower() != rec.email.lower():
        raise AppError("FORBIDDEN", "This signing request is assigned to another recipient email.", 403)
    if not rec.recipient_user_id and user.email.lower() != rec.email.lower():
        raise AppError("RECIPIENT_MISMATCH", f"Please sign in with {rec.email} to complete this signing request.", 403)

    rec.recipient_user_id = user.id
    db.commit()

    # Check sequential turn order
    can_act_now = True
    if sr.signing_mode == "sequential":
        prior_unsigned = db.scalars(
            select(SigningRecipient).where(
                SigningRecipient.signing_request_id == sr.id,
                SigningRecipient.order_index < rec.order_index,
                SigningRecipient.status != "signed",
            )
        ).all()
        if prior_unsigned:
            can_act_now = False

    storage = get_storage_service()
    return {
        "signing_request_id": sr.id,
        "title": sr.title,
        "message": sr.message,
        "signing_mode": sr.signing_mode,
        "status": sr.status,
        "can_act_now": can_act_now,
        "recipient": {
            "id": rec.id,
            "name": rec.name,
            "email": rec.email,
            "permission": rec.permission,
            "can_download": rec.can_download,
            "status": rec.status,
            "consent_given": rec.consent_given,
            "signed_at": rec.signed_at,
        },
        "document": {
            "id": doc.id,
            "title": doc.title,
            "page_count": doc.page_count,
            "pdf_url": storage.generate_signed_url(doc.pdf_storage_key, inline=True, filename=f"{doc.title}.pdf"),
        },
    }


@router.post("/by-token/{token}/sign")
def execute_recipient_sign(
    token: str,
    payload: RecipientSignPayload,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    if not payload.consent_confirmed:
        raise AppError("CONSENT_REQUIRED", "Explicit recipient consent is required before signing.", 422)

    rec, sr, doc = _resolve_recipient_token(db, token)
    if user.email.lower() != rec.email.lower() and rec.recipient_user_id != user.id:
        raise AppError("FORBIDDEN", "Authenticated user does not match signing recipient.", 403)
    if rec.status == "signed":
        raise AppError("ALREADY_SIGNED", "You have already signed this request.", 409)
    if rec.permission == "view":
        raise AppError("FORBIDDEN", "Your permission is view-only on this request.", 403)

    if sr.signing_mode == "sequential":
        prior_unsigned = db.scalars(
            select(SigningRecipient).where(
                SigningRecipient.signing_request_id == sr.id,
                SigningRecipient.order_index < rec.order_index,
                SigningRecipient.status != "signed",
            )
        ).all()
        if prior_unsigned:
            raise AppError("SEQUENTIAL_ORDER_PENDING", "Waiting for an earlier recipient in sequential order to sign first.", 409)

    now = datetime.now(timezone.utc)
    rec.recipient_user_id = user.id
    rec.consent_given = True
    rec.consented_at = now
    rec.signed_at = now
    rec.status = "signed"

    record_audit(
        db,
        actor_id=user.id,
        resource_type="signing_request",
        resource_id=sr.id,
        action="signing_recipient.consented_and_signed",
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
        details={"document_id": doc.id, "recipient_id": rec.id},
    )

    if payload.signature_asset_id:
        sig = db.get(SignatureAsset, payload.signature_asset_id)
        if not sig or sig.owner_id != user.id or not sig.alpha_verified:
            raise AppError("INVALID_SIGNATURE_ASSET", "Authorized verified signature asset required.", 422)
        db.add(
            DocumentElement(
                id=str(uuid.uuid4()),
                document_id=doc.id,
                page_index=min(payload.page_index, doc.page_count - 1),
                asset_id=sig.id,
                asset_kind="signature",
                element_type="signature",
                x_norm=payload.x_norm,
                y_norm=payload.y_norm,
                width_norm=payload.width_norm,
                height_norm=payload.height_norm,
                rotation_deg=0.0,
                opacity=1.0,
                layer_order=99,
                created_by=user.id,
            )
        )
        doc.optimistic_version += 1

    if payload.stamp_asset_id:
        stp = db.get(StampAsset, payload.stamp_asset_id)
        if not stp or not stp.alpha_verified:
            raise AppError("INVALID_STAMP_ASSET", "Verified stamp asset required.", 422)
        db.add(
            DocumentElement(
                id=str(uuid.uuid4()),
                document_id=doc.id,
                page_index=min(payload.page_index, doc.page_count - 1),
                asset_id=stp.id,
                asset_kind="stamp",
                element_type="stamp",
                x_norm=max(0.05, payload.x_norm - 0.18),
                y_norm=payload.y_norm,
                width_norm=0.15,
                height_norm=0.12,
                rotation_deg=0.0,
                opacity=1.0,
                layer_order=100,
                created_by=user.id,
            )
        )

    # Check if all signers finished or notify next sequential signer
    remaining = db.scalars(
        select(SigningRecipient)
        .where(SigningRecipient.signing_request_id == sr.id, SigningRecipient.status != "signed", SigningRecipient.id != rec.id)
        .order_by(SigningRecipient.order_index.asc())
    ).all()

    if not remaining:
        sr.status = "completed"
        sr.completed_at = now
        doc.status = "signed"
        db.add(
            Notification(
                user_id=sr.requester_id,
                title="Document Fully Signed",
                body=f"All recipients completed signing '{doc.title}'.",
                category="signing_request",
                action_url=f"/editor/{doc.id}",
            )
        )
    else:
        sr.status = "in_progress"
        doc.status = "partially_signed"
        if sr.signing_mode == "sequential":
            nxt = remaining[0]
            nxt.status = "notified"
            if nxt.recipient_user_id:
                db.add(
                    Notification(
                        user_id=nxt.recipient_user_id,
                        title="Your Turn to Sign",
                        body=f"It is your turn in sequential signing for '{doc.title}'.",
                        category="signing_request",
                        action_url="/shared",
                    )
                )

    db.commit()
    return {"status": rec.status, "request_status": sr.status, "consented_at": rec.consented_at, "signed_at": rec.signed_at}


@router.post("/by-token/{token}/decline")
def decline_signing(
    token: str,
    reason: str = "Declined by recipient",
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    rec, sr, doc = _resolve_recipient_token(db, token)
    if user.email.lower() != rec.email.lower() and rec.recipient_user_id != user.id:
        raise AppError("FORBIDDEN", "Forbidden.", 403)
    rec.status = "declined"
    rec.decline_reason = reason[:500]
    record_audit(db, actor_id=user.id, resource_type="signing_request", resource_id=sr.id, action="signing_recipient.declined", details={"reason": rec.decline_reason})
    db.commit()
    return {"status": "declined"}


@router.post("/requests/{request_id}/cancel")
def cancel_signing_request(request_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    sr = db.get(SigningRequest, request_id)
    if not sr or sr.requester_id != user.id:
        raise AppError("SIGNING_REQUEST_NOT_FOUND", "Signing request not found.", 404)
    sr.status = "cancelled"
    record_audit(db, actor_id=user.id, resource_type="signing_request", resource_id=sr.id, action="signing_request.cancelled")
    db.commit()
    return {"status": "cancelled", "id": sr.id}
