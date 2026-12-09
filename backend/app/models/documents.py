from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.identity import JsonType, TimestampMixin, new_uuid


class Document(Base, TimestampMixin):
    __tablename__ = "documents"
    __table_args__ = (
        Index("ix_documents_owner_deleted", "owner_id", "is_deleted"),
        Index("ix_documents_owner_hash", "owner_id", "file_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id: Mapped[Optional[str]] = mapped_column(ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True, index=True)

    title: Mapped[str] = mapped_column(String(255), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    original_mime_type: Mapped[str] = mapped_column(String(120), nullable=False)
    file_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)

    original_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    pdf_storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    thumbnail_key: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)

    status: Mapped[str] = mapped_column(String(40), default="draft", nullable=False, index=True)
    # draft | processing | pending_signature | partially_signed | signed | failed
    page_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    has_digital_signature: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    digital_signature_info: Mapped[Optional[dict]] = mapped_column(JsonType, nullable=True)
    is_password_protected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    password_hash: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    optimistic_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    current_version_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    last_edited_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    pages: Mapped[list["DocumentPage"]] = relationship(back_populates="document", cascade="all, delete-orphan", order_by="DocumentPage.page_index")
    versions: Mapped[list["DocumentVersion"]] = relationship(back_populates="document", cascade="all, delete-orphan", order_by="DocumentVersion.version_number.desc()")
    elements: Mapped[list["DocumentElement"]] = relationship(back_populates="document", cascade="all, delete-orphan", order_by="DocumentElement.layer_order")


class DocumentPage(Base, TimestampMixin):
    __tablename__ = "document_pages"
    __table_args__ = (UniqueConstraint("document_id", "page_index", name="uq_doc_page_index"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    page_index: Mapped[int] = mapped_column(Integer, nullable=False)
    width_pt: Mapped[float] = mapped_column(Float, nullable=False)
    height_pt: Mapped[float] = mapped_column(Float, nullable=False)
    rotation: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    crop_box: Mapped[Optional[list]] = mapped_column(JsonType, nullable=True)
    media_box: Mapped[Optional[list]] = mapped_column(JsonType, nullable=True)
    thumbnail_key: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    extracted_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    document: Mapped["Document"] = relationship(back_populates="pages")


class DocumentVersion(Base, TimestampMixin):
    __tablename__ = "document_versions"
    __table_args__ = (UniqueConstraint("document_id", "version_number", name="uq_doc_version_num"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    flattened: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    signing_type: Mapped[str] = mapped_column(String(40), default="visual_electronic", nullable=False)
    note: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    snapshot_elements: Mapped[list] = mapped_column(JsonType, default=list, nullable=False)
    seal_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    seal_signature: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)

    document: Mapped["Document"] = relationship(back_populates="versions")


class DocumentElement(Base, TimestampMixin):
    """Canonical page-relative coordinate storage (normalized [0..1] against rendered cropbox)."""

    __tablename__ = "document_elements"
    __table_args__ = (Index("ix_doc_elements_doc_page", "document_id", "page_index"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    page_index: Mapped[int] = mapped_column(Integer, nullable=False)
    asset_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True, index=True)
    asset_kind: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)  # signature | stamp | null
    element_type: Mapped[str] = mapped_column(String(30), nullable=False)
    # signature | stamp | text | date | initials | checkbox | highlight | freehand

    x_norm: Mapped[float] = mapped_column(Float, nullable=False)
    y_norm: Mapped[float] = mapped_column(Float, nullable=False)
    width_norm: Mapped[float] = mapped_column(Float, nullable=False)
    height_norm: Mapped[float] = mapped_column(Float, nullable=False)
    rotation_deg: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    opacity: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    layer_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    maintain_aspect_ratio: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    payload: Mapped[Optional[dict]] = mapped_column(JsonType, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    document: Mapped["Document"] = relationship(back_populates="elements")
