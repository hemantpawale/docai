from __future__ import annotations

import base64
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import SignatureAsset, User
from app.schemas import AssetRenameRequest, AssetReprocessRequest, DrawSignatureRequest, TypeSignatureRequest
from app.services.audit_service import record_audit
from app.services.document_service import validate_asset_image_upload
from app.services.storage_service import get_storage_service
from app.services.transparency_service import process_transparent_asset, render_typed_signature_png

router = APIRouter(prefix="/signatures", tags=["Signatures"])


def _serialize_sig(sig: SignatureAsset, storage) -> dict:
    return {
        "id": sig.id,
        "name": sig.name,
        "creation_method": sig.creation_method,
        "ink_color": sig.ink_color,
        "width_px": sig.width_px,
        "height_px": sig.height_px,
        "has_alpha_channel": sig.has_alpha_channel,
        "alpha_verified": sig.alpha_verified,
        "transparent_pixel_ratio": sig.transparent_pixel_ratio,
        "processing_status": sig.processing_status,
        "confidence_score": sig.confidence_score,
        "processing_notes": sig.processing_notes,
        "authorized_confirmed": sig.authorized_confirmed,
        "is_default": sig.is_default,
        "original_url": storage.generate_signed_url(sig.original_storage_key),
        "processed_url": storage.generate_signed_url(sig.processed_storage_key),
        "thumbnail_url": storage.generate_signed_url(sig.thumbnail_storage_key),
        "created_at": sig.created_at,
        "updated_at": sig.updated_at,
    }


@router.post("/transparent-preview")
async def transparent_preview_stateless(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
) -> dict:
    """Stateless background removal returning verified RGBA PNG data URL for session-only use."""
    _ = user
    raw = await file.read()
    validate_asset_image_upload(file.filename or "asset.png", raw)
    result = process_transparent_asset(raw)
    b64 = base64.b64encode(result.processed_png).decode("ascii")
    return {
        "width_px": result.width_px,
        "height_px": result.height_px,
        "alpha_verified": result.alpha_verified,
        "confidence": result.confidence_score,
        "processing_status": result.status,
        "data_url": f"data:image/png;base64,{b64}",
    }


@router.get("")
def list_signatures(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    storage = get_storage_service()
    rows = db.scalars(
        select(SignatureAsset)
        .where(SignatureAsset.owner_id == user.id, SignatureAsset.is_deleted.is_(False))
        .order_by(SignatureAsset.is_default.desc(), SignatureAsset.created_at.desc())
    ).all()
    return {"items": [_serialize_sig(s, storage) for s in rows]}


@router.post("/upload", status_code=201)
async def upload_signature(
    file: UploadFile = File(...),
    name: str = Form(default="My Signature"),
    creation_method: str = Form(default="upload"),
    ink_color: str = Form(default="#0F172A"),
    authorized_confirmed: bool = Form(default=False),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    if not authorized_confirmed:
        raise AppError(
            "AUTHORIZATION_REQUIRED",
            "You must confirm that you own or are authorized to use this signature.",
            422,
        )
    raw_bytes = await file.read()
    ext, mime = validate_asset_image_upload(file.filename or "signature.png", raw_bytes)
    res = process_transparent_asset(
        raw_bytes,
        asset_kind="signature",
        creation_method=creation_method if creation_method in ("upload", "camera") else "upload",
    )

    storage = get_storage_service()
    sig = SignatureAsset(
        owner_id=user.id,
        name=name.strip()[:160] or "My Signature",
        creation_method="camera" if creation_method == "camera" else "upload",
        ink_color=ink_color,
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
    db.add(sig)
    db.flush()

    orig_key = f"signatures/{user.id}/{sig.id}/original.{ext}"
    proc_key = f"signatures/{user.id}/{sig.id}/processed.png"
    thumb_key = f"signatures/{user.id}/{sig.id}/thumb.png"
    storage.put_bytes(orig_key, raw_bytes, content_type=mime)
    storage.put_bytes(proc_key, res.processed_png, content_type="image/png")
    storage.put_bytes(thumb_key, res.thumbnail_png, content_type="image/png")

    sig.original_storage_key = orig_key
    sig.processed_storage_key = proc_key
    sig.thumbnail_storage_key = thumb_key

    record_audit(db, actor_id=user.id, resource_type="signature", resource_id=sig.id, action="signature.uploaded", details={"status": sig.processing_status, "confidence": sig.confidence_score})
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, storage)


@router.post("/draw", status_code=201)
def create_drawn_signature(payload: DrawSignatureRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    if not payload.authorized_confirmed:
        raise AppError("AUTHORIZATION_REQUIRED", "You must confirm that this signature belongs to you or is authorized.", 422)
    try:
        raw_bytes = base64.b64decode(payload.image_data_url.split(",")[-1])
    except Exception:
        raise AppError("INVALID_IMAGE_DATA", "Invalid drawn signature image payload.", 422)

    res = process_transparent_asset(raw_bytes, asset_kind="signature", creation_method="draw")
    storage = get_storage_service()
    sig = SignatureAsset(
        owner_id=user.id,
        name=payload.name.strip(),
        creation_method="draw",
        ink_color=payload.ink_color,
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
    db.add(sig)
    db.flush()

    orig_key = f"signatures/{user.id}/{sig.id}/original.png"
    proc_key = f"signatures/{user.id}/{sig.id}/processed.png"
    thumb_key = f"signatures/{user.id}/{sig.id}/thumb.png"
    storage.put_bytes(orig_key, raw_bytes, content_type="image/png")
    storage.put_bytes(proc_key, res.processed_png, content_type="image/png")
    storage.put_bytes(thumb_key, res.thumbnail_png, content_type="image/png")
    sig.original_storage_key = orig_key
    sig.processed_storage_key = proc_key
    sig.thumbnail_storage_key = thumb_key

    record_audit(db, actor_id=user.id, resource_type="signature", resource_id=sig.id, action="signature.drawn")
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, storage)


@router.post("/type", status_code=201)
def create_typed_signature(payload: TypeSignatureRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    if not payload.authorized_confirmed:
        raise AppError("AUTHORIZATION_REQUIRED", "You must confirm that you are authorized to use this signature.", 422)
    raw_png = render_typed_signature_png(payload.typed_text, font_style=payload.font_style, ink_color=payload.ink_color)
    res = process_transparent_asset(raw_png, asset_kind="signature", creation_method="type")

    storage = get_storage_service()
    sig = SignatureAsset(
        owner_id=user.id,
        name=payload.name.strip(),
        creation_method="type",
        ink_color=payload.ink_color,
        original_storage_key="",
        processed_storage_key="",
        thumbnail_storage_key="",
        width_px=res.width_px,
        height_px=res.height_px,
        has_alpha_channel=res.has_alpha_channel,
        alpha_verified=res.alpha_verified,
        transparent_pixel_ratio=res.transparent_pixel_ratio,
        processing_status="verified",
        confidence_score=0.99,
        processing_notes={"pipeline": "typed_transparent_render", "font_style": payload.font_style},
        authorized_confirmed=True,
    )
    db.add(sig)
    db.flush()

    orig_key = f"signatures/{user.id}/{sig.id}/original.png"
    proc_key = f"signatures/{user.id}/{sig.id}/processed.png"
    thumb_key = f"signatures/{user.id}/{sig.id}/thumb.png"
    storage.put_bytes(orig_key, raw_png, content_type="image/png")
    storage.put_bytes(proc_key, res.processed_png, content_type="image/png")
    storage.put_bytes(thumb_key, res.thumbnail_png, content_type="image/png")
    sig.original_storage_key = orig_key
    sig.processed_storage_key = proc_key
    sig.thumbnail_storage_key = thumb_key

    record_audit(db, actor_id=user.id, resource_type="signature", resource_id=sig.id, action="signature.typed")
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, storage)


@router.post("/{sig_id}/reprocess")
def reprocess_signature(
    sig_id: str,
    payload: AssetReprocessRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    sig = db.get(SignatureAsset, sig_id)
    if not sig or sig.is_deleted or sig.owner_id != user.id:
        raise AppError("SIGNATURE_NOT_FOUND", "Signature asset not found.", 404)

    storage = get_storage_service()
    orig_bytes = storage.get_bytes(sig.original_storage_key)
    crop = tuple(payload.crop_box) if payload.crop_box else None
    res = process_transparent_asset(
        orig_bytes,
        asset_kind="signature",
        creation_method=sig.creation_method,
        bg_color_hex=payload.bg_color_hex,
        sensitivity=payload.sensitivity,
        rotate_deg=payload.rotate_deg,
        crop_box=crop,  # type: ignore[arg-type]
        manual_mask_b64=payload.manual_mask_b64,
    )
    storage.put_bytes(sig.processed_storage_key, res.processed_png, content_type="image/png")
    storage.put_bytes(sig.thumbnail_storage_key, res.thumbnail_png, content_type="image/png")

    sig.width_px = res.width_px
    sig.height_px = res.height_px
    sig.alpha_verified = res.alpha_verified
    sig.transparent_pixel_ratio = res.transparent_pixel_ratio
    sig.confidence_score = res.confidence_score
    sig.processing_status = res.status
    sig.processing_notes = res.notes
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, storage)


@router.post("/{sig_id}/approve")
def approve_signature(
    sig_id: str,
    approved: bool = Query(default=True),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    sig = db.get(SignatureAsset, sig_id)
    if not sig or sig.is_deleted or sig.owner_id != user.id:
        raise AppError("SIGNATURE_NOT_FOUND", "Signature not found.", 404)
    if approved and not sig.alpha_verified:
        raise AppError("UNVERIFIED_TRANSPARENCY", "Processed image failed alpha verification and cannot be approved yet.", 422)
    sig.processing_status = "approved" if approved else "rejected"
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, get_storage_service())


@router.patch("/{sig_id}")
def update_signature(sig_id: str, payload: AssetRenameRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    sig = db.get(SignatureAsset, sig_id)
    if not sig or sig.is_deleted or sig.owner_id != user.id:
        raise AppError("SIGNATURE_NOT_FOUND", "Signature not found.", 404)
    sig.name = payload.name.strip()
    if payload.is_default is True:
        others = db.scalars(select(SignatureAsset).where(SignatureAsset.owner_id == user.id, SignatureAsset.id != sig.id)).all()
        for o in others:
            o.is_default = False
        sig.is_default = True
    elif payload.is_default is False:
        sig.is_default = False
    db.commit()
    db.refresh(sig)
    return _serialize_sig(sig, get_storage_service())


@router.delete("/{sig_id}")
def delete_signature(sig_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    sig = db.get(SignatureAsset, sig_id)
    if not sig or sig.is_deleted or sig.owner_id != user.id:
        raise AppError("SIGNATURE_NOT_FOUND", "Signature not found.", 404)
    sig.is_deleted = True
    sig.deleted_at = datetime.now(timezone.utc)
    record_audit(db, actor_id=user.id, resource_type="signature", resource_id=sig.id, action="signature.deleted")
    db.commit()
    return {"status": "deleted", "id": sig_id}


@router.get("/{sig_id}/image")
def download_signature_image(
    sig_id: str,
    kind: str = Query(default="processed", pattern="^(processed|original|thumbnail)$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    sig = db.get(SignatureAsset, sig_id)
    if not sig or sig.is_deleted or sig.owner_id != user.id:
        raise AppError("SIGNATURE_NOT_FOUND", "Signature not found.", 404)
    storage = get_storage_service()
    key = sig.processed_storage_key if kind == "processed" else (sig.original_storage_key if kind == "original" else sig.thumbnail_storage_key)
    data = storage.get_bytes(key)
    return Response(content=data, media_type="image/png")
