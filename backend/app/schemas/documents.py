from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class DocumentUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    status: Optional[str] = Field(default=None, pattern="^(draft|pending_signature|partially_signed|signed|exported)$")


class DocumentElementInput(BaseModel):
    id: Optional[str] = None
    page_index: int = Field(ge=0)
    asset_id: Optional[str] = None
    asset_kind: Optional[str] = Field(default=None, pattern="^(signature|stamp)$")
    element_type: str = Field(pattern="^(signature|stamp|text|date|initials|checkbox|highlight|freehand)$")
    x_norm: float = Field(ge=0.0, le=1.0)
    y_norm: float = Field(ge=0.0, le=1.0)
    width_norm: float = Field(gt=0.0, le=1.0)
    height_norm: float = Field(gt=0.0, le=1.0)
    rotation_deg: float = Field(default=0.0, ge=-360.0, le=360.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    layer_order: int = Field(default=1, ge=0)
    locked: bool = False
    maintain_aspect_ratio: bool = True
    payload: Optional[Dict[str, Any]] = None


class ElementsBatchSyncRequest(BaseModel):
    expected_optimistic_version: Optional[int] = None
    mark_signed: Optional[bool] = None
    elements: List[DocumentElementInput]


class BulkTrashRequest(BaseModel):
    document_ids: List[str] = Field(min_length=1)


class DocumentUnlockRequest(BaseModel):
    password: str = Field(min_length=1, max_length=255)


class ExportRequest(BaseModel):
    flattened: bool = False
    export_format: str = Field(default="pdf", pattern="^(pdf|png_zip)$")
    page_indices: Optional[List[int]] = None
    acknowledge_digital_signature_warning: bool = False


class DrawSignatureRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    ink_color: str = Field(default="#0F172A", max_length=20)
    image_data_url: str = Field(min_length=30)
    authorized_confirmed: bool = False


class TypeSignatureRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    typed_text: str = Field(min_length=1, max_length=80)
    font_style: str = Field(default="serif_italic", pattern="^(script|serif_italic|elegant|modern)$")
    ink_color: str = Field(default="#0F172A", max_length=20)
    authorized_confirmed: bool = False


class AssetReprocessRequest(BaseModel):
    bg_color_hex: Optional[str] = Field(default=None, max_length=16)
    sensitivity: float = Field(default=0.5, ge=0.05, le=0.95)
    rotate_deg: float = Field(default=0.0, ge=-360.0, le=360.0)
    crop_box: Optional[List[float]] = Field(default=None, min_length=4, max_length=4)
    manual_mask_b64: Optional[str] = None


class AssetRenameRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    is_default: Optional[bool] = None
    category: Optional[str] = Field(default=None, max_length=80)
    access_scope: Optional[str] = Field(default=None, pattern="^(private|organization)$")
