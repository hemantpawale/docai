from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.identity import TimestampMixin, new_uuid


class DocumentShare(Base, TimestampMixin):
    __tablename__ = "document_shares"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    shared_by_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    recipient_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    recipient_email: Mapped[Optional[str]] = mapped_column(String(320), nullable=True, index=True)

    permission: Mapped[str] = mapped_column(String(30), default="view", nullable=False)  # view | edit | sign
    can_download: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    share_token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class SigningRequest(Base, TimestampMixin):
    __tablename__ = "signing_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    requester_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    signing_mode: Mapped[str] = mapped_column(String(20), default="parallel", nullable=False)  # parallel | sequential
    status: Mapped[str] = mapped_column(String(30), default="pending", nullable=False, index=True)
    # pending | in_progress | completed | expired | cancelled
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    recipients: Mapped[list["SigningRecipient"]] = relationship(
        back_populates="signing_request",
        cascade="all, delete-orphan",
        order_by="SigningRecipient.order_index",
    )


class SigningRecipient(Base, TimestampMixin):
    __tablename__ = "signing_recipients"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    signing_request_id: Mapped[str] = mapped_column(ForeignKey("signing_requests.id", ondelete="CASCADE"), nullable=False, index=True)
    recipient_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    permission: Mapped[str] = mapped_column(String(30), default="sign", nullable=False)  # sign | approve | view
    can_download: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="pending", nullable=False)
    # pending | notified | consented | signed | declined | expired

    access_token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    consent_given: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    consented_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    signed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    decline_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    signing_request: Mapped["SigningRequest"] = relationship(back_populates="recipients")
