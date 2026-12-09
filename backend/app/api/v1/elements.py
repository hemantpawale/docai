from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_current_user
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import DocumentElement, SignatureAsset, StampAsset, User
from app.schemas import ElementsBatchSyncRequest
from app.services.audit_service import record_audit

router = APIRouter(prefix="/documents/{doc_id}/elements", tags=["Document Elements"])


def _serialize_el(el: DocumentElement) -> dict:
    return {
        "id": el.id,
        "document_id": el.document_id,
        "page_index": el.page_index,
        "asset_id": el.asset_id,
        "asset_kind": el.asset_kind,
        "element_type": el.element_type,
        "x_norm": el.x_norm,
        "y_norm": el.y_norm,
        "width_norm": el.width_norm,
        "height_norm": el.height_norm,
        "rotation_deg": el.rotation_deg,
        "opacity": el.opacity,
        "layer_order": el.layer_order,
        "locked": el.locked,
        "maintain_aspect_ratio": el.maintain_aspect_ratio,
        "payload": el.payload,
    }


@router.get("")
def list_document_elements(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user)
    elements = db.scalars(
        select(DocumentElement)
        .where(DocumentElement.document_id == doc.id)
        .order_by(DocumentElement.layer_order.asc())
    ).all()
    return {
        "document_id": doc.id,
        "optimistic_version": doc.optimistic_version,
        "elements": [_serialize_el(e) for e in elements],
    }


@router.put("")
def sync_document_elements(
    doc_id: str,
    payload: ElementsBatchSyncRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """
    Optimistic-concurrency batch persistence for editor auto-save, manual save, and undo/redo sync.
    """
    doc = assert_document_access(db, doc_id, user, require_edit=True)
    if payload.expected_optimistic_version is not None and payload.expected_optimistic_version != doc.optimistic_version:
        raise AppError(
            "VERSION_CONFLICT",
            "Document was modified in another session or device. Reload latest draft before saving.",
            409,
            {"server_optimistic_version": doc.optimistic_version},
        )

    # Validate asset ownership & verified alpha status before inserting into document!
    for item in payload.elements:
        if item.page_index >= doc.page_count:
            raise AppError("INVALID_PAGE_INDEX", f"Page index {item.page_index} does not exist in document.", 422)
        if item.element_type == "signature" and item.asset_id:
            sig = db.get(SignatureAsset, item.asset_id)
            if not sig or sig.is_deleted or sig.owner_id != user.id:
                raise AppError("FORBIDDEN_ASSET", "Unauthorized signature asset referenced.", 403)
            if not sig.alpha_verified:
                raise AppError("UNVERIFIED_TRANSPARENCY", "Signature must pass alpha transparency verification before placement.", 422)
        elif item.element_type == "stamp" and item.asset_id:
            stp = db.get(StampAsset, item.asset_id)
            if not stp or stp.is_deleted:
                raise AppError("ASSET_NOT_FOUND", "Stamp asset not found.", 404)
            if stp.owner_id != user.id and stp.access_scope != "organization":
                raise AppError("FORBIDDEN_ASSET", "Unauthorized stamp asset referenced.", 403)
            if not stp.alpha_verified:
                raise AppError("UNVERIFIED_TRANSPARENCY", "Stamp must pass alpha transparency verification before placement.", 422)

    existing = db.scalars(select(DocumentElement).where(DocumentElement.document_id == doc.id)).all()
    for old in existing:
        db.delete(old)
    db.flush()

    created: list[DocumentElement] = []
    for idx, item in enumerate(payload.elements):
        el_id = item.id or str(uuid.uuid4())
        new_el = DocumentElement(
            id=el_id,
            document_id=doc.id,
            page_index=item.page_index,
            asset_id=item.asset_id,
            asset_kind=item.asset_kind,
            element_type=item.element_type,
            x_norm=item.x_norm,
            y_norm=item.y_norm,
            width_norm=item.width_norm,
            height_norm=item.height_norm,
            rotation_deg=item.rotation_deg,
            opacity=item.opacity,
            layer_order=item.layer_order if item.layer_order is not None else idx + 1,
            locked=item.locked,
            maintain_aspect_ratio=item.maintain_aspect_ratio,
            payload=item.payload,
            created_by=user.id,
        )
        db.add(new_el)
        created.append(new_el)

    doc.optimistic_version += 1
    doc.last_edited_at = datetime.now(timezone.utc)
    if payload.mark_signed is True:
        doc.status = "signed"
    elif payload.mark_signed is False:
        doc.status = "draft"
    record_audit(
        db,
        actor_id=user.id,
        resource_type="document",
        resource_id=doc.id,
        action="document.elements_saved",
        details={"element_count": len(created), "optimistic_version": doc.optimistic_version},
    )
    db.commit()
    return {
        "document_id": doc.id,
        "optimistic_version": doc.optimistic_version,
        "saved_at": doc.last_edited_at,
        "elements": [_serialize_el(e) for e in created],
    }
