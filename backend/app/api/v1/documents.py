from __future__ import annotations

import io
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import List, Optional

import pymupdf as fitz
from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_client_ip, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import hash_password, verify_password
from app.models import (
    AuditLog,
    Document,
    DocumentElement,
    DocumentPage,
    DocumentVersion,
    ExportJob,
    Notification,
    SignatureAsset,
    SigningRecipient,
    SigningRequest,
    StampAsset,
    SystemConfig,
    UsageRecord,
)
from app.schemas import BulkTrashRequest, DocumentUnlockRequest, DocumentUpdate, ExportRequest
from app.services.audit_service import record_audit
from app.services.document_service import validate_document_upload
from app.services.pdf_service import (
    convert_image_to_pdf,
    convert_office_to_pdf,
    inspect_and_prepare_pdf,
    render_pdf_pages_as_png_images,
)
from app.services.seal_service import build_audit_certificate_pdf, compute_pdf_seal
from app.services.storage_service import get_storage_service
from app.services.worker import run_export_job_sync

router = APIRouter(prefix="/documents", tags=["Documents"])


def _serialize_doc_summary(doc: Document, storage) -> dict:
    days_remaining = None
    if doc.is_deleted and doc.deleted_at:
        del_at = doc.deleted_at if doc.deleted_at.tzinfo else doc.deleted_at.replace(tzinfo=timezone.utc)
        elapsed = (datetime.now(timezone.utc) - del_at).days
        days_remaining = max(0, 30 - elapsed)
    return {
        "id": doc.id,
        "title": doc.title,
        "original_filename": doc.original_filename,
        "original_mime_type": doc.original_mime_type,
        "file_size_bytes": doc.file_size_bytes,
        "status": doc.status,
        "page_count": doc.page_count,
        "has_digital_signature": doc.has_digital_signature,
        "digital_signature_info": doc.digital_signature_info,
        "is_password_protected": doc.is_password_protected,
        "current_version_number": doc.current_version_number,
        "optimistic_version": doc.optimistic_version,
        "thumbnail_url": storage.generate_signed_url(doc.thumbnail_key) if doc.thumbnail_key else None,
        "is_deleted": doc.is_deleted,
        "deleted_at": doc.deleted_at,
        "days_remaining": days_remaining,
        "last_edited_at": doc.last_edited_at,
        "created_at": doc.created_at,
        "updated_at": doc.updated_at,
    }


def _purge_document_storage(doc: Document, storage) -> None:
    storage.delete_object(doc.original_storage_key)
    storage.delete_object(doc.pdf_storage_key)
    if doc.thumbnail_key:
        storage.delete_object(doc.thumbnail_key)
    for p in doc.pages:
        if p.thumbnail_key:
            storage.delete_object(p.thumbnail_key)
    for v in doc.versions:
        storage.delete_object(v.storage_key)


@router.get("/dashboard")
def get_dashboard_stats(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    storage = get_storage_service()
    total_docs = db.scalar(select(func.count(Document.id)).where(Document.owner_id == user.id, Document.is_deleted.is_(False))) or 0
    signed_docs = db.scalar(select(func.count(Document.id)).where(Document.owner_id == user.id, Document.is_deleted.is_(False), Document.status == "signed")) or 0
    draft_docs = db.scalar(select(func.count(Document.id)).where(Document.owner_id == user.id, Document.is_deleted.is_(False), Document.status == "draft")) or 0
    pending_requests = (
        db.scalar(
            select(func.count(SigningRequest.id)).where(
                SigningRequest.requester_id == user.id,
                SigningRequest.status.in_(["pending", "in_progress"]),
            )
        )
        or 0
    )
    incoming_requests = (
        db.scalar(
            select(func.count(SigningRecipient.id))
            .join(SigningRequest, SigningRequest.id == SigningRecipient.signing_request_id)
            .where(
                (SigningRecipient.recipient_user_id == user.id) | (SigningRecipient.email == user.email),
                SigningRecipient.status.in_(["pending", "notified"]),
                SigningRequest.status.in_(["pending", "in_progress"]),
            )
        )
        or 0
    )
    saved_signatures = db.scalar(select(func.count(SignatureAsset.id)).where(SignatureAsset.owner_id == user.id, SignatureAsset.is_deleted.is_(False))) or 0
    saved_stamps = db.scalar(select(func.count(StampAsset.id)).where(StampAsset.owner_id == user.id, StampAsset.is_deleted.is_(False))) or 0
    storage_bytes = db.scalar(select(func.coalesce(func.sum(Document.file_size_bytes), 0)).where(Document.owner_id == user.id, Document.is_deleted.is_(False))) or 0

    recent_docs = db.scalars(
        select(Document)
        .where(Document.owner_id == user.id, Document.is_deleted.is_(False))
        .order_by(Document.updated_at.desc())
        .limit(6)
    ).all()

    recent_activity = db.scalars(
        select(AuditLog)
        .where(AuditLog.actor_id == user.id)
        .order_by(AuditLog.created_at.desc())
        .limit(10)
    ).all()

    return {
        "stats": {
            "total_documents": int(total_docs),
            "signed_documents": int(signed_docs),
            "draft_documents": int(draft_docs),
            "pending_signature_requests": int(pending_requests + incoming_requests),
            "saved_signatures": int(saved_signatures),
            "saved_stamps": int(saved_stamps),
            "storage_used_bytes": int(storage_bytes),
        },
        "recent_documents": [_serialize_doc_summary(d, storage) for d in recent_docs],
        "recent_activity": [
            {
                "id": a.id,
                "action": a.action,
                "resource_type": a.resource_type,
                "resource_id": a.resource_id,
                "details": a.details,
                "created_at": a.created_at,
            }
            for a in recent_activity
        ],
    }


@router.get("")
def list_documents(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None),
    trash: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    storage = get_storage_service()
    if trash:
        cutoff = datetime.now(timezone.utc) - timedelta(days=30)
        expired = db.scalars(
            select(Document).where(
                Document.owner_id == user.id,
                Document.is_deleted.is_(True),
                Document.deleted_at.is_not(None),
                Document.deleted_at <= cutoff,
            )
        ).all()
        if expired:
            for exp_doc in expired:
                _purge_document_storage(exp_doc, storage)
                db.delete(exp_doc)
            db.commit()

    stmt = select(Document).where(Document.owner_id == user.id, Document.is_deleted.is_(trash))
    if status_filter:
        stmt = stmt.where(Document.status == status_filter)
    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(Document.title.ilike(term) | Document.original_filename.ilike(term))

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Document.updated_at.desc()).offset(offset).limit(limit)).all()
    return {
        "items": [_serialize_doc_summary(d, storage) for d in rows],
        "pagination": {"total": int(total), "limit": limit, "offset": offset, "has_more": offset + len(rows) < total},
    }


@router.post("/upload", status_code=201)
async def upload_documents(
    request: Request,
    files: List[UploadFile] = File(...),
    pdf_password: Optional[str] = Form(default=None),
    doc_password: Optional[str] = Form(default=None),
    allow_duplicate: bool = Form(default=True),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    settings = get_settings()
    storage = get_storage_service()

    # Check admin-configurable upload limit override
    cfg = db.get(SystemConfig, "upload_limits")
    max_mb = int((cfg.value or {}).get("max_upload_size_mb", settings.MAX_UPLOAD_SIZE_MB)) if cfg else settings.MAX_UPLOAD_SIZE_MB

    uploaded_items = []
    warnings = []

    for upload in files:
        raw_bytes = await upload.read()
        meta = validate_document_upload(upload.filename or "document", raw_bytes, max_mb=max_mb)

        dup = db.scalar(
            select(Document).where(
                Document.owner_id == user.id,
                Document.file_hash == meta.sha256,
                Document.is_deleted.is_(False),
            )
        )
        if dup:
            if not allow_duplicate:
                raise AppError("DUPLICATE_DOCUMENT", f"Duplicate document '{dup.title}' already exists.", 409, {"existing_document_id": dup.id})
            warnings.append({"filename": meta.filename, "duplicate_of_id": dup.id, "message": f"Same content as existing document '{dup.title}'."})

        if meta.ext == "pdf":
            pdf_raw = raw_bytes
        elif meta.ext in ("docx", "doc"):
            pdf_raw = convert_office_to_pdf(raw_bytes, meta.ext)
        else:
            pdf_raw = convert_image_to_pdf(raw_bytes)

        prepared_pdf, pages_meta, has_dsig, dsig_info = inspect_and_prepare_pdf(
            pdf_raw,
            password=pdf_password,
            max_pages=settings.MAX_PDF_PAGES,
        )

        title = meta.filename.rsplit(".", 1)[0][:240] or "Untitled Document"
        doc = Document(
            owner_id=user.id,
            title=title,
            original_filename=meta.filename,
            original_mime_type=meta.mime_type,
            file_hash=meta.sha256,
            file_size_bytes=meta.size_bytes,
            original_storage_key="",
            pdf_storage_key="",
            status="draft",
            page_count=len(pages_meta),
            has_digital_signature=has_dsig,
            digital_signature_info=dsig_info,
            is_password_protected=bool(pdf_password or (doc_password and doc_password.strip())),
            password_hash=hash_password(doc_password.strip()) if doc_password and doc_password.strip() else None,
        )
        db.add(doc)
        db.flush()

        orig_key = f"documents/{user.id}/{doc.id}/original/{meta.filename}"
        pdf_key = f"documents/{user.id}/{doc.id}/working.pdf"
        v1_key = f"documents/{user.id}/{doc.id}/versions/v1_initial.pdf"

        first_thumb_key = None
        upload_tasks: list[tuple[str, bytes, str]] = [
            (orig_key, raw_bytes, meta.mime_type),
            (pdf_key, prepared_pdf, "application/pdf"),
            (v1_key, prepared_pdf, "application/pdf"),
        ]

        for p in pages_meta:
            p_idx = p["page_index"]
            t_key = None
            if p_idx == 0 and p.get("thumbnail_bytes"):
                t_key = f"documents/{user.id}/{doc.id}/thumbs/page_{p_idx}.png"
                first_thumb_key = t_key
                upload_tasks.append((t_key, p["thumbnail_bytes"], "image/png"))
            db.add(
                DocumentPage(
                    document_id=doc.id,
                    page_index=p_idx,
                    width_pt=p["width_pt"],
                    height_pt=p["height_pt"],
                    rotation=p["rotation"],
                    crop_box=p["crop_box"],
                    media_box=p["media_box"],
                    thumbnail_key=t_key,
                    extracted_text=p["extracted_text"],
                )
            )

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda args: storage.put_bytes(args[0], args[1], content_type=args[2]), upload_tasks))

        doc.original_storage_key = orig_key
        doc.pdf_storage_key = pdf_key
        doc.thumbnail_key = first_thumb_key

        # Record initial baseline version (never overwriting original)
        db.add(
            DocumentVersion(
                document_id=doc.id,
                version_number=1,
                created_by=user.id,
                storage_key=v1_key,
                file_size_bytes=len(prepared_pdf),
                flattened=False,
                signing_type="original_converted",
                note="Initial uploaded document",
                snapshot_elements=[],
            )
        )

        # Update usage metrics
        ym = datetime.now(timezone.utc).strftime("%Y-%m")
        usage = db.scalar(select(UsageRecord).where(UsageRecord.user_id == user.id, UsageRecord.period_ym == ym))
        if not usage:
            usage = UsageRecord(user_id=user.id, period_ym=ym)
            db.add(usage)
        usage.documents_uploaded += 1
        usage.storage_bytes_used += meta.size_bytes

        record_audit(
            db,
            actor_id=user.id,
            resource_type="document",
            resource_id=doc.id,
            action="document.uploaded",
            ip_address=get_client_ip(request),
            details={"mime_type": meta.mime_type, "pages": len(pages_meta), "scan": meta.scan_status},
        )
        db.commit()
        db.refresh(doc)
        uploaded_items.append(_serialize_doc_summary(doc, storage))

    return {"documents": uploaded_items, "warnings": warnings}


@router.get("/{doc_id}")
def get_document_detail(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, allow_trash=True)
    storage = get_storage_service()
    pages = db.scalars(select(DocumentPage).where(DocumentPage.document_id == doc.id).order_by(DocumentPage.page_index)).all()
    elements = db.scalars(select(DocumentElement).where(DocumentElement.document_id == doc.id).order_by(DocumentElement.layer_order)).all()
    versions = db.scalars(select(DocumentVersion).where(DocumentVersion.document_id == doc.id).order_by(DocumentVersion.version_number.desc())).all()

    return {
        **_serialize_doc_summary(doc, storage),
        "pdf_url": storage.generate_signed_url(doc.pdf_storage_key, inline=True, filename=f"{doc.title}.pdf"),
        "original_url": storage.generate_signed_url(doc.original_storage_key, inline=False, filename=doc.original_filename),
        "pages": [
            {
                "page_index": p.page_index,
                "width_pt": p.width_pt,
                "height_pt": p.height_pt,
                "rotation": p.rotation,
                "crop_box": p.crop_box,
                "media_box": p.media_box,
                "thumbnail_url": storage.generate_signed_url(p.thumbnail_key) if p.thumbnail_key else f"/api/v1/documents/{doc.id}/pages/{p.page_index}/image?dpi=72",
            }
            for p in pages
        ],
        "elements": [
            {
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
            for el in elements
        ],
        "versions": [
            {
                "id": v.id,
                "version_number": v.version_number,
                "flattened": v.flattened,
                "signing_type": v.signing_type,
                "note": v.note,
                "file_size_bytes": v.file_size_bytes,
                "download_url": storage.generate_signed_url(v.storage_key, inline=False, filename=f"{doc.title}_v{v.version_number}.pdf"),
                "created_at": v.created_at,
            }
            for v in versions
        ],
    }


@router.patch("/{doc_id}")
def update_document(doc_id: str, payload: DocumentUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, require_edit=True)
    if payload.title is not None:
        doc.title = payload.title.strip()
    if payload.status is not None:
        doc.status = payload.status
    doc.last_edited_at = datetime.now(timezone.utc)
    record_audit(db, actor_id=user.id, resource_type="document", resource_id=doc.id, action="document.updated")
    db.commit()
    return _serialize_doc_summary(doc, get_storage_service())


@router.post("/{doc_id}/unlock")
def unlock_document(
    doc_id: str,
    payload: DocumentUnlockRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, doc_id, user)
    if doc.password_hash and not verify_password(payload.password, doc.password_hash):
        raise AppError("INVALID_DOCUMENT_PASSWORD", "Incorrect document password.", 403)
    return {"unlocked": True, "id": doc.id}


@router.post("/bulk-trash")
def bulk_trash_documents(
    payload: BulkTrashRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    now = datetime.now(timezone.utc)
    docs = db.scalars(
        select(Document).where(Document.owner_id == user.id, Document.id.in_(payload.document_ids), Document.is_deleted.is_(False))
    ).all()
    for d in docs:
        d.is_deleted = True
        d.deleted_at = now
    db.commit()
    return {"status": "trashed", "count": len(docs)}


@router.post("/trash/empty")
def empty_trash(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    storage = get_storage_service()
    trashed = db.scalars(
        select(Document).where(Document.owner_id == user.id, Document.is_deleted.is_(True))
    ).all()
    count = len(trashed)
    for d in trashed:
        _purge_document_storage(d, storage)
        db.delete(d)
    db.commit()
    return {"status": "emptied", "count": count}


@router.delete("/{doc_id}")
def soft_delete_document(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, require_edit=True)
    if doc.owner_id != user.id:
        raise AppError("FORBIDDEN", "Only the document owner can move it to trash.", 403)
    doc.is_deleted = True
    doc.deleted_at = datetime.now(timezone.utc)
    record_audit(db, actor_id=user.id, resource_type="document", resource_id=doc.id, action="document.trashed")
    db.commit()
    return {"status": "trashed", "id": doc.id}


@router.post("/{doc_id}/restore")
def restore_document(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, allow_trash=True)
    if doc.owner_id != user.id:
        raise AppError("FORBIDDEN", "Only the owner can restore this document.", 403)
    doc.is_deleted = False
    doc.deleted_at = None
    record_audit(db, actor_id=user.id, resource_type="document", resource_id=doc.id, action="document.restored")
    db.commit()
    return {"status": "restored", "id": doc.id}


@router.post("/{doc_id}/duplicate", status_code=201)
def duplicate_document(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    src = assert_document_access(db, doc_id, user)
    storage = get_storage_service()
    ext = (src.original_filename.rsplit(".", 1)[-1] if "." in src.original_filename else "pdf").lower()
    copy_doc = Document(
        owner_id=user.id,
        organization_id=src.organization_id,
        title=f"{src.title} (Copy)"[:240],
        original_filename=src.original_filename,
        original_mime_type=src.original_mime_type,
        file_size_bytes=src.file_size_bytes,
        file_hash=src.file_hash,
        page_count=src.page_count,
        status="draft",
        has_digital_signature=src.has_digital_signature,
        password_hash=src.password_hash,
        original_storage_key="",
        pdf_storage_key="",
    )
    db.add(copy_doc)
    db.flush()

    orig_key = f"documents/{user.id}/{copy_doc.id}/original.{ext}"
    pdf_key = f"documents/{user.id}/{copy_doc.id}/working.pdf"
    storage.put_bytes(orig_key, storage.get_bytes(src.original_storage_key), content_type=src.original_mime_type)
    storage.put_bytes(pdf_key, storage.get_bytes(src.pdf_storage_key), content_type="application/pdf")
    copy_doc.original_storage_key = orig_key
    copy_doc.pdf_storage_key = pdf_key

    src_pages = db.scalars(
        select(DocumentPage).where(DocumentPage.document_id == src.id).order_by(DocumentPage.page_index.asc())
    ).all()
    for p in src_pages:
        t_key = f"documents/{user.id}/{copy_doc.id}/thumbs/page_{p.page_index}.png"
        if p.thumbnail_key:
            storage.put_bytes(t_key, storage.get_bytes(p.thumbnail_key), content_type="image/png")
        else:
            t_key = None
        if p.page_index == 0:
            copy_doc.thumbnail_key = t_key
        db.add(
            DocumentPage(
                document_id=copy_doc.id,
                page_index=p.page_index,
                width_pt=p.width_pt,
                height_pt=p.height_pt,
                rotation=p.rotation,
                crop_box=p.crop_box,
                media_box=p.media_box,
                thumbnail_key=t_key,
                extracted_text=p.extracted_text,
            )
        )

    src_elements = db.scalars(
        select(DocumentElement).where(DocumentElement.document_id == src.id).order_by(DocumentElement.layer_order.asc())
    ).all()
    for el in src_elements:
        db.add(
            DocumentElement(
                document_id=copy_doc.id,
                page_index=el.page_index,
                asset_id=el.asset_id,
                asset_kind=el.asset_kind,
                element_type=el.element_type,
                x_norm=el.x_norm,
                y_norm=el.y_norm,
                width_norm=el.width_norm,
                height_norm=el.height_norm,
                rotation_deg=el.rotation_deg,
                opacity=el.opacity,
                layer_order=el.layer_order,
                locked=el.locked,
                payload=el.payload,
            )
        )

    db.commit()
    db.refresh(copy_doc)
    return _serialize_doc_summary(copy_doc, storage)


@router.delete("/{doc_id}/permanent")
def permanent_delete_document(doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, allow_trash=True)
    if doc.owner_id != user.id:
        raise AppError("FORBIDDEN", "Only the owner can permanently delete this document.", 403)
    storage = get_storage_service()
    _purge_document_storage(doc, storage)
    db.delete(doc)
    record_audit(db, actor_id=user.id, resource_type="document", resource_id=doc_id, action="document.deleted_permanently")
    db.commit()
    return {"status": "deleted_permanently", "id": doc_id}


@router.get("/{doc_id}/search")
def search_document_text(
    doc_id: str,
    q: str = Query(min_length=1, max_length=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, doc_id, user)
    storage = get_storage_service()
    pdf_bytes = storage.get_bytes(doc.pdf_storage_key)
    pdf = fitz.open(stream=pdf_bytes, filetype="pdf")
    matches = []
    try:
        for p_idx in range(pdf.page_count):
            page = pdf[p_idx]
            rects = page.search_for(q)
            if rects:
                pw = max(1.0, float(page.rect.width))
                ph = max(1.0, float(page.rect.height))
                matches.append(
                    {
                        "page_index": p_idx,
                        "count": len(rects),
                        "boxes": [
                            {
                                "x_norm": round((r.x0 - page.rect.x0) / pw, 4),
                                "y_norm": round((r.y0 - page.rect.y0) / ph, 4),
                                "width_norm": round((r.x1 - r.x0) / pw, 4),
                                "height_norm": round((r.y1 - r.y0) / ph, 4),
                            }
                            for r in rects[:20]
                        ],
                    }
                )
    finally:
        pdf.close()
    return {"query": q, "matches": matches}


@router.post("/{doc_id}/versions/{version_id}/restore")
def restore_document_version(doc_id: str, version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    doc = assert_document_access(db, doc_id, user, require_edit=True)
    ver = db.get(DocumentVersion, version_id)
    if not ver or ver.document_id != doc.id:
        raise AppError("VERSION_NOT_FOUND", "Document version not found.", 404)

    # Restore element snapshot from selected version without discarding version history
    existing = db.scalars(select(DocumentElement).where(DocumentElement.document_id == doc.id)).all()
    for el in existing:
        db.delete(el)
    db.flush()

    for snap in ver.snapshot_elements or []:
        db.add(
            DocumentElement(
                document_id=doc.id,
                page_index=snap["page_index"],
                asset_id=snap.get("asset_id"),
                asset_kind=snap.get("asset_kind"),
                element_type=snap["element_type"],
                x_norm=snap["x_norm"],
                y_norm=snap["y_norm"],
                width_norm=snap["width_norm"],
                height_norm=snap["height_norm"],
                rotation_deg=snap.get("rotation_deg", 0.0),
                opacity=snap.get("opacity", 1.0),
                layer_order=snap.get("layer_order", 1),
                locked=snap.get("locked", False),
                maintain_aspect_ratio=snap.get("maintain_aspect_ratio", True),
                payload=snap.get("payload"),
                created_by=user.id,
            )
        )
    doc.optimistic_version += 1
    record_audit(db, actor_id=user.id, resource_type="document", resource_id=doc.id, action="document.version_restored", details={"version_number": ver.version_number})
    db.commit()
    return {"status": "restored", "version_number": ver.version_number}


@router.post("/{doc_id}/export")
def export_document(
    doc_id: str,
    payload: ExportRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, doc_id, user)
    if doc.has_digital_signature and not payload.acknowledge_digital_signature_warning:
        raise AppError(
            "DIGITAL_SIGNATURE_WARNING",
            "This PDF has an existing digital signature. Modifying or exporting it may invalidate existing signatures. Acknowledge warning to proceed.",
            409,
        )

    job = ExportJob(
        user_id=user.id,
        document_id=doc.id,
        status="queued",
        export_format=payload.export_format,
        flattened=payload.flattened,
        page_indices=payload.page_indices,
    )
    db.add(job)
    db.commit()

    # Execute authoritative PDF composition and save immutable version
    job = run_export_job_sync(db, job.id)
    if job.status != "completed" or not job.output_storage_key:
        raise AppError("EXPORT_FAILED", job.error_message or "PDF export failed.", 500)

    storage = get_storage_service()
    if payload.export_format == "png_zip":
        pdf_bytes = storage.get_bytes(job.output_storage_key)
        images = render_pdf_pages_as_png_images(pdf_bytes, dpi=180)
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, png_bytes in images:
                zf.writestr(f"{doc.title}_page_{idx + 1}.png", png_bytes)
        zip_key = f"documents/{doc.owner_id}/{doc.id}/exports/{job.id}.zip"
        storage.put_bytes(zip_key, zbuf.getvalue(), content_type="application/zip")
        job.output_storage_key = zip_key
        db.commit()
        download_url = storage.generate_signed_url(zip_key, inline=False, filename=f"{doc.title}_pages.zip")
    else:
        download_url = storage.generate_signed_url(job.output_storage_key, inline=False, filename=f"{doc.title}_signed.pdf")

    doc.status = "exported"
    ym = datetime.now(timezone.utc).strftime("%Y-%m")
    usage = db.scalar(select(UsageRecord).where(UsageRecord.user_id == user.id, UsageRecord.period_ym == ym))
    if usage:
        usage.exports_count += 1
    record_audit(
        db,
        actor_id=user.id,
        resource_type="document",
        resource_id=doc.id,
        action="document.exported",
        ip_address=get_client_ip(request),
        details={"format": payload.export_format, "flattened": payload.flattened, "version_id": job.version_id},
    )
    db.commit()

    ver = db.get(DocumentVersion, job.version_id) if job.version_id else None
    return {
        "job_id": job.id,
        "status": job.status,
        "version_id": job.version_id,
        "download_url": download_url,
        "seal_sha256": ver.seal_sha256 if ver else None,
        "seal_signature": ver.seal_signature if ver else None,
    }


@router.get("/{doc_id}/audit-certificate")
def download_audit_certificate(
    doc_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    doc = assert_document_access(db, doc_id, user)
    storage = get_storage_service()
    latest = db.scalar(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.desc())
    )
    if latest and latest.seal_sha256 and latest.seal_signature:
        seal_sha256 = latest.seal_sha256
        seal_sig = latest.seal_signature
        sealed_at = latest.created_at
        ver_num = latest.version_number
    else:
        pdf_bytes = storage.get_bytes(latest.storage_key if latest else doc.pdf_storage_key)
        seal_sha256, seal_sig = compute_pdf_seal(pdf_bytes)
        sealed_at = latest.created_at if latest else doc.updated_at
        ver_num = latest.version_number if latest else doc.current_version_number
        if latest:
            latest.seal_sha256 = seal_sha256
            latest.seal_signature = seal_sig
            db.commit()

    reqs = db.scalars(
        select(SigningRequest).where(SigningRequest.document_id == doc.id).order_by(SigningRequest.created_at.desc())
    ).all()
    rec_rows = []
    for sr in reqs:
        for r in sr.recipients:
            rec_rows.append(
                {
                    "name": r.name,
                    "email": r.email,
                    "order_index": r.order_index,
                    "status": r.status,
                    "signed_at": r.signed_at.isoformat() if r.signed_at else None,
                }
            )
    audit_rows = db.scalars(
        select(AuditLog)
        .where(AuditLog.resource_id == doc.id)
        .order_by(AuditLog.created_at.desc())
        .limit(20)
    ).all()
    audit_events = [
        {"created_at": a.created_at.isoformat(), "action": a.action, "ip_address": a.ip_address}
        for a in audit_rows
    ]
    settings = get_settings()
    verify_url = f"{settings.FRONTEND_URL}/verify?hash={seal_sha256}"
    cert_pdf = build_audit_certificate_pdf(
        document_title=doc.title,
        document_id=doc.id,
        status=doc.status,
        version_number=ver_num,
        seal_sha256=seal_sha256,
        seal_signature=seal_sig,
        sealed_at=sealed_at,
        verify_url=verify_url,
        recipients=rec_rows,
        audit_events=audit_events,
    )
    return Response(
        content=cert_pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{doc.title}_audit_certificate.pdf"'},
    )


@router.get("/{doc_id}/download")
def download_latest_pdf(
    doc_id: str,
    version_id: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    doc = assert_document_access(db, doc_id, user)
    storage = get_storage_service()
    if version_id:
        ver = db.get(DocumentVersion, version_id)
        if not ver or ver.document_id != doc.id:
            raise AppError("VERSION_NOT_FOUND", "Version not found.", 404)
        data = storage.get_bytes(ver.storage_key)
    else:
        latest = db.scalar(
            select(DocumentVersion)
            .where(DocumentVersion.document_id == doc.id)
            .order_by(DocumentVersion.version_number.desc())
        )
        data = storage.get_bytes(latest.storage_key if latest else doc.pdf_storage_key)
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{doc.title}_signed.pdf"'},
    )


@router.get("/{doc_id}/pages/{page_index}/image")
def get_rendered_page_image(
    doc_id: str,
    page_index: int,
    dpi: int = Query(default=150, ge=72, le=300),
    include_elements: bool = Query(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    doc = assert_document_access(db, doc_id, user)
    if page_index < 0 or page_index >= doc.page_count:
        raise AppError("INVALID_PAGE_INDEX", "Page index out of range.", 404)

    storage = get_storage_service()
    pdf_bytes = storage.get_bytes(doc.pdf_storage_key)
    if include_elements:
        latest = db.scalar(
            select(DocumentVersion)
            .where(DocumentVersion.document_id == doc.id)
            .order_by(DocumentVersion.version_number.desc())
        )
        if latest:
            pdf_bytes = storage.get_bytes(latest.storage_key)

    rendered = render_pdf_pages_as_png_images(pdf_bytes, page_indices=[page_index], dpi=dpi)
    if not rendered:
        raise AppError("PAGE_RENDER_FAILED", "Failed to render PDF page.", 500)
    return Response(content=rendered[0][1], media_type="image/png", headers={"Cache-Control": "private, max-age=120"})
