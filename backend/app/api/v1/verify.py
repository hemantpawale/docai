from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models import Document, DocumentVersion, SigningRequest
from app.services.seal_service import verify_seal_signature

router = APIRouter(prefix="/verify", tags=["Verification"])


class VerifyHashRequest(BaseModel):
    sha256_hash: str = Field(min_length=64, max_length=64, pattern="^[a-fA-F0-9]{64}$")


@router.post("")
def verify_document_fingerprint(payload: VerifyHashRequest, db: Session = Depends(get_db)) -> dict:
    """Public verification endpoint: checks SHA-256 fingerprint without uploading the PDF."""
    digest = payload.sha256_hash.lower()
    ver: Optional[DocumentVersion] = db.scalar(
        select(DocumentVersion)
        .where(DocumentVersion.seal_sha256 == digest)
        .order_by(DocumentVersion.created_at.desc())
    )
    if not ver:
        return {
            "verified": False,
            "sha256_hash": digest,
            "reason": "No sealed DocSign document matches this SHA-256 fingerprint.",
        }

    doc = db.get(Document, ver.document_id)
    if not doc or doc.is_deleted:
        return {
            "verified": False,
            "sha256_hash": digest,
            "reason": "Document record is no longer active.",
        }

    sig_valid = verify_seal_signature(digest, ver.seal_signature)
    reqs = db.scalars(
        select(SigningRequest).where(SigningRequest.document_id == doc.id).order_by(SigningRequest.created_at.desc())
    ).all()
    signers = []
    for sr in reqs:
        for r in sr.recipients:
            signers.append(
                {
                    "name": r.name,
                    "email": r.email,
                    "status": r.status,
                    "signed_at": r.signed_at,
                }
            )

    return {
        "verified": sig_valid,
        "document_id": doc.id,
        "document_title": doc.title,
        "status": doc.status,
        "version_number": ver.version_number,
        "sealed_at": ver.created_at,
        "sha256_hash": digest,
        "seal_signature": ver.seal_signature,
        "signers": signers,
    }
