from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.identity import JsonType, TimestampMixin, new_uuid


class SignatureAsset(Base, TimestampMixin):
    __tablename__ = "signature_assets"
    __table_args__ = (Index("ix_sig_owner_deleted", "owner_id", "is_deleted"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    creation_method: Mapped[str] = mapped_column(String(30), nullable=False)  # draw | type | upload | camera
    ink_color: Mapped[str] = mapped_column(String(20), default="#0F172A", nullable=False)

    original_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    processed_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    thumbnail_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)

    width_px: Mapped[int] = mapped_column(Integer, nullable=False)
    height_px: Mapped[int] = mapped_column(Integer, nullable=False)
    has_alpha_channel: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    alpha_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    transparent_pixel_ratio: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)

    processing_status: Mapped[str] = mapped_column(String(30), default="verified", nullable=False)
    # verified | needs_review | approved | rejected
    confidence_score: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    processing_notes: Mapped[Optional[dict]] = mapped_column(JsonType, nullable=True)

    authorized_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class StampAsset(Base, TimestampMixin):
    __tablename__ = "stamp_assets"
    __table_args__ = (Index("ix_stamp_owner_org_deleted", "owner_id", "organization_id", "is_deleted"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id: Mapped[Optional[str]] = mapped_column(ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True, index=True)

    name: Mapped[str] = mapped_column(String(160), nullable=False)
    stamp_shape: Mapped[str] = mapped_column(String(40), default="round", nullable=False)
    # round | rectangular | oval | company_seal | department | custom
    category: Mapped[str] = mapped_column(String(80), default="company", nullable=False)
    access_scope: Mapped[str] = mapped_column(String(30), default="private", nullable=False)  # private | organization

    original_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    processed_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    thumbnail_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)

    width_px: Mapped[int] = mapped_column(Integer, nullable=False)
    height_px: Mapped[int] = mapped_column(Integer, nullable=False)
    has_alpha_channel: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    alpha_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    transparent_pixel_ratio: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)

    processing_status: Mapped[str] = mapped_column(String(30), default="verified", nullable=False)
    confidence_score: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    processing_notes: Mapped[Optional[dict]] = mapped_column(JsonType, nullable=True)

    authorized_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class Template(Base, TimestampMixin):
    __tablename__ = "templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id: Mapped[Optional[str]] = mapped_column(ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    category: Mapped[str] = mapped_column(String(80), default="general", nullable=False)
    source_document_id: Mapped[Optional[str]] = mapped_column(ForeignKey("documents.id", ondelete="SET NULL"), nullable=True)
    field_schema: Mapped[list] = mapped_column(JsonType, default=list, nullable=False)
    is_public: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
