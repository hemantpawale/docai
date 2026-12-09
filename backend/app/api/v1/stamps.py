from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_user_org_ids
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import StampAsset, User
from app.schemas import AssetRenameRequest, AssetReprocessRequest
from app.services.audit_service import record_audit
from app.services.document_service import validate_asset_image_upload
from app.services.storage_service import get_storage_service
from app.services.transparency_service import process_transparent_asset

router = APIRouter(prefix="/stamps", tags=["Stamps"])


def _serialize_stamp(stamp: StampAsset, storage) -> dict:
    return {
        "id": stamp.id,
        "name": stamp.name,
        "stamp_shape": stamp.stamp_shape,
        "category": stamp.category,
        "access_scope": stamp.access_scope,
        "organization_id": stamp.organization_id,
        "width_px": stamp.width_px,
        "height_px": stamp.height_px,
        "has_alpha_channel": stamp.has_alpha_channel,
        "alpha_verified": stamp.alpha_verified,
        "transparent_pixel_ratio": stamp.transparent_pixel_ratio,
        "processing_status": stamp.processing_status,
        "confidence_score": stamp.confidence_score,
        "processing_notes": stamp.processing_notes,
        "authorized_confirmed": stamp.authorized_confirmed,
        "original_url": storage.generate_signed_url(stamp.original_storage_key),
        "processed_url": storage.generate_signed_url(stamp.processed_storage_key),
        "thumbnail_url": storage.generate_signed_url(stamp.thumbnail_storage_key),
        "created_at": stamp.created_at,
        "updated_at": stamp.updated_at,
    }


def _assert_stamp_access(db: Session, stamp: Optional[StampAsset], user: User, *, write: bool = False) -> StampAsset:
    if not stamp or stamp.is_deleted:
        raise AppError("STAMP_NOT_FOUND", "Stamp asset not found.", 404)
    if stamp.owner_id == user.id:
        return stamp
    if not write and stamp.access_scope == "organization" and stamp.organization_id and stamp.organization_id in get_user_org_ids(db, user.id):
        return stamp
    raise AppError("FORBIDDEN", "You do not have access to this stamp asset.", 403)


@router.get("")
def list_stamps(
    category: Optional[str] = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    storage = get_storage_service()
    org_ids = get_user_org_ids(db, user.id)
    stmt = select(StampAsset).where(
        StampAsset.is_deleted.is_(False),
        (StampAsset.owner_id == user.id)
        | ((StampAsset.access_scope == "organization") & (StampAsset.organization_id.in_(org_ids) if org_ids else False)),
    )
    if category:
        stmt = stmt.where(StampAsset.category == category)
    rows = db.scalars(stmt.order_by(StampAsset.created_at.desc())).all()
    return {"items": [_serialize_stamp(s, storage) for s in rows]}


@router.post("/upload", status_code=201)
async def upload_stamp(
    file: UploadFile = File(...),
    name: str = Form(default="Company Stamp"),
    stamp_shape: str = Form(default="round"),
    category: str = Form(default="company"),
    access_scope: str = Form(default="private"),
    creation_method: str = Form(default="upload"),
    authorized_confirmed: bool = Form(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    if not authorized_confirmed:
        raise AppError("AUTHORIZATION_REQUIRED", "You must confirm authorization to upload and use this stamp/seal.", 422)

    raw_bytes = await file.read()
    ext, mime = validate_asset_image_upload(file.filename or "stamp.png", raw_bytes)
    res = process_transparent_asset(
        raw_bytes,
        asset_kind="stamp",
        creation_method="camera" if creation_method == "camera" else "upload",
    )

    org_ids = get_user_org_ids(db, user.id)
    org_id = org_ids[0] if access_scope == "organization" and org_ids else None

    storage = get_storage_service()
    stamp = StampAsset(
        owner_id=user.id,
        organization_id=org_id,
        name=name.strip()[:160] or "Company Stamp",
        stamp_shape=stamp_shape if stamp_shape in ("round", "rectangular", "oval", "company_seal", "department", "custom") else "custom",
        category=category.strip()[:80] or "company",
        access_scope="organization" if org_id else "private",
        original_storage_key="",
        processed_storage_key="",
        thumbnail_storage_key="",
        width_px=res.width_px,
        height_px=res.height_px,
        has_alpha_channel=res.has_alpha_channel,
        alpha_verified=res.alpha_verified,
        transparent_pixel_ratio=res.transparent_pixel_ratio,
        processing_status=res.status,
        confidence_score=res.confidence_score,
        processing_notes=res.notes,
        authorized_confirmed=True,
    )
    db.add(stamp)
    db.flush()

    orig_key = f"stamps/{user.id}/{stamp.id}/original.{ext}"
    proc_key = f"stamps/{user.id}/{stamp.id}/processed.png"
    thumb_key = f"stamps/{user.id}/{stamp.id}/thumb.png"
    storage.put_bytes(orig_key, raw_bytes, content_type=mime)
    storage.put_bytes(proc_key, res.processed_png, content_type="image/png")
    storage.put_bytes(thumb_key, res.thumbnail_png, content_type="image/png")

    stamp.original_storage_key = orig_key
    stamp.processed_storage_key = proc_key
    stamp.thumbnail_storage_key = thumb_key

    record_audit(db, actor_id=user.id, resource_type="stamp", resource_id=stamp.id, action="stamp.uploaded", details={"status": stamp.processing_status, "confidence": stamp.confidence_score})
    db.commit()
    db.refresh(stamp)
    return _serialize_stamp(stamp, storage)


@router.post("/{stamp_id}/reprocess")
def reprocess_stamp(
    stamp_id: str,
    payload: AssetReprocessRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    stamp = _assert_stamp_access(db, db.get(StampAsset, stamp_id), user, write=True)
    storage = get_storage_service()
    orig_bytes = storage.get_bytes(stamp.original_storage_key)
    crop = tuple(payload.crop_box) if payload.crop_box else None
    res = process_transparent_asset(
        orig_bytes,
        asset_kind="stamp",
        creation_method="upload",
        bg_color_hex=payload.bg_color_hex,
        sensitivity=payload.sensitivity,
        rotate_deg=payload.rotate_deg,
        crop_box=crop,  # type: ignore[arg-type]
        manual_mask_b64=payload.manual_mask_b64,
    )
    storage.put_bytes(stamp.processed_storage_key, res.processed_png, content_type="image/png")
    storage.put_bytes(stamp.thumbnail_storage_key, res.thumbnail_png, content_type="image/png")

    stamp.width_px = res.width_px
    stamp.height_px = res.height_px
    stamp.alpha_verified = res.alpha_verified
    stamp.transparent_pixel_ratio = res.transparent_pixel_ratio
    stamp.confidence_score = res.confidence_score
    stamp.processing_status = res.status
    stamp.processing_notes = res.notes
    db.commit()
    db.refresh(stamp)
    return _serialize_stamp(stamp, storage)


@router.post("/{stamp_id}/approve")
def approve_stamp(
    stamp_id: str,
    approved: bool = Query(default=True),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    stamp = _assert_stamp_access(db, db.get(StampAsset, stamp_id), user, write=True)
    if approved and not stamp.alpha_verified:
        raise AppError("UNVERIFIED_TRANSPARENCY", "Stamp failed alpha verification and cannot be approved yet.", 422)
    stamp.processing_status = "approved" if approved else "rejected"
    db.commit()
    db.refresh(stamp)
    return _serialize_stamp(stamp, get_storage_service())


@router.patch("/{stamp_id}")
def update_stamp(stamp_id: str, payload: AssetRenameRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    stamp = _assert_stamp_access(db, db.get(StampAsset, stamp_id), user, write=True)
    stamp.name = payload.name.strip()
    if payload.category:
        stamp.category = payload.category.strip()
    if payload.access_scope:
        if payload.access_scope == "organization":
            orgs = get_user_org_ids(db, user.id)
            if orgs:
                stamp.organization_id = orgs[0]
                stamp.access_scope = "organization"
        else:
            stamp.access_scope = "private"
    db.commit()
    db.refresh(stamp)
    return _serialize_stamp(stamp, get_storage_service())


@router.delete("/{stamp_id}")
def delete_stamp(stamp_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    stamp = _assert_stamp_access(db, db.get(StampAsset, stamp_id), user, write=True)
    stamp.is_deleted = True
    stamp.deleted_at = datetime.now(timezone.utc)
    record_audit(db, actor_id=user.id, resource_type="stamp", resource_id=stamp.id, action="stamp.deleted")
    db.commit()
    return {"status": "deleted", "id": stamp_id}


@router.get("/{stamp_id}/image")
def download_stamp_image(
    stamp_id: str,
    kind: str = Query(default="processed", pattern="^(processed|original|thumbnail)$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    stamp = _assert_stamp_access(db, db.get(StampAsset, stamp_id), user, write=False)
    storage = get_storage_service()
    key = stamp.processed_storage_key if kind == "processed" else (stamp.original_storage_key if kind == "original" else stamp.thumbnail_storage_key)
    data = storage.get_bytes(key)
    return Response(content=data, media_type="image/png")
