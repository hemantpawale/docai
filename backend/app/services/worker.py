from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import session_scope
from app.core.redis_client import get_redis
from app.models import (
    AIProcessingJob,
    Document,
    DocumentElement,
    DocumentVersion,
    ExportJob,
    Notification,
    SignatureAsset,
    StampAsset,
)
from app.services.ai_service import select_ai_provider
from app.services.ocr_service import analyze_document_ocr_and_placement, detect_overlapping_elements
from app.services.pdf_service import compose_final_pdf
from app.services.seal_service import compute_pdf_seal
from app.services.storage_service import get_storage_service

logger = logging.getLogger(__name__)
QUEUE_KEY = "docseal:jobs:queue"


def enqueue_job(job_kind: str, job_id: str) -> None:
    try:
        r = get_redis()
        r.rpush(QUEUE_KEY, f"{job_kind}:{job_id}")
    except Exception as exc:
        logger.warning("Failed to push job to Redis queue", extra={"extra_data": {"job_id": job_id, "error": str(exc)}})


def run_ai_job_sync(db: Session, job_id: str) -> AIProcessingJob:
    job = db.get(AIProcessingJob, job_id)
    if not job:
        raise ValueError(f"AIProcessingJob {job_id} not found")

    job.status = "running"
    job.attempts += 1
    job.progress = 20
    db.commit()

    storage = get_storage_service()
    try:
        doc = db.get(Document, job.document_id) if job.document_id else None
        if not doc:
            raise ValueError("Associated document not found")

        pdf_bytes = storage.get_bytes(doc.pdf_storage_key)
        job.progress = 50
        db.commit()

        ocr_res = analyze_document_ocr_and_placement(pdf_bytes)
        elements = db.scalars(select(DocumentElement).where(DocumentElement.document_id == doc.id)).all()
        el_dicts = [
            {
                "id": el.id,
                "page_index": el.page_index,
                "element_type": el.element_type,
                "x_norm": el.x_norm,
                "y_norm": el.y_norm,
                "width_norm": el.width_norm,
                "height_norm": el.height_norm,
            }
            for el in elements
        ]
        overlaps = detect_overlapping_elements(pdf_bytes, el_dicts)

        if job.job_type == "ocr_placement":
            result = {
                "suggestions": ocr_res["suggestions"],
                "overlap_warnings": overlaps,
                "page_count": ocr_res["page_count"],
                "pages_indexed": len(ocr_res["pages"]),
            }
        else:
            provider = select_ai_provider(
                external_consent_granted=job.external_consent_granted,
                requested_provider=job.provider if job.provider != "local" else "auto",
            )
            question = (job.input_payload or {}).get("question")
            try:
                result = provider.analyze_document(ocr_res["pages"], ocr_res["suggestions"], question=question)
            except Exception as ext_exc:
                logger.warning("External AI call failed; falling back to local analyzer", extra={"extra_data": {"error": str(ext_exc)}})
                local_provider = select_ai_provider(external_consent_granted=False, requested_provider="local")
                result = local_provider.analyze_document(ocr_res["pages"], ocr_res["suggestions"], question=question)
                result["fallback_note"] = "External AI provider unavailable; local privacy-safe analyzer was used."
            result["suggestions"] = ocr_res["suggestions"]
            result["overlap_warnings"] = overlaps

        job.result_payload = result
        job.status = "completed"
        job.progress = 100
        job.error_message = None
        db.commit()
        return job
    except Exception as exc:
        job.status = "failed"
        job.error_message = str(exc)
        db.commit()
        return job


def run_export_job_sync(db: Session, job_id: str) -> ExportJob:
    job = db.get(ExportJob, job_id)
    if not job:
        raise ValueError(f"ExportJob {job_id} not found")

    job.status = "running"
    db.commit()

    storage = get_storage_service()
    try:
        doc = db.get(Document, job.document_id)
        if not doc:
            raise ValueError("Document not found")

        pdf_bytes = storage.get_bytes(doc.pdf_storage_key)
        elements = db.scalars(
            select(DocumentElement)
            .where(DocumentElement.document_id == doc.id)
            .order_by(DocumentElement.layer_order.asc())
        ).all()

        def asset_loader(asset_id: str, asset_kind: str) -> bytes:
            if asset_kind == "stamp":
                asset = db.get(StampAsset, asset_id)
            else:
                asset = db.get(SignatureAsset, asset_id)
            if not asset:
                raise ValueError(f"Asset {asset_id} missing")
            return storage.get_bytes(asset.processed_storage_key)

        el_payloads: List[Dict[str, Any]] = [
            {
                "id": el.id,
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
                "payload": el.payload or {},
            }
            for el in elements
        ]

        out_pdf = compose_final_pdf(
            pdf_bytes,
            el_payloads,
            asset_loader,
            flattened=job.flattened,
            page_indices=job.page_indices,
        )

        next_version = doc.current_version_number + 1
        version_key = f"documents/{doc.owner_id}/{doc.id}/versions/v{next_version}_{job.id}.pdf"
        storage.put_bytes(version_key, out_pdf, content_type="application/pdf")

        note = "Visual electronic signature export"
        if job.flattened:
            note += " (flattened output to deter casual editing; not tamper-proof cryptographic signing)"

        seal_sha256, seal_signature = compute_pdf_seal(out_pdf)
        version = DocumentVersion(
            document_id=doc.id,
            version_number=next_version,
            created_by=job.user_id,
            storage_key=version_key,
            file_size_bytes=len(out_pdf),
            flattened=job.flattened,
            signing_type="visual_electronic",
            note=note,
            snapshot_elements=el_payloads,
            seal_sha256=seal_sha256,
            seal_signature=seal_signature,
        )
        db.add(version)
        db.flush()

        doc.current_version_number = next_version
        if doc.status == "draft" and any(e["element_type"] in ("signature", "stamp") for e in el_payloads):
            doc.status = "signed"
        doc.last_edited_at = datetime.now(timezone.utc)

        job.version_id = version.id
        job.output_storage_key = version_key
        job.status = "completed"

        db.add(
            Notification(
                user_id=job.user_id,
                title="Document Export Ready",
                body=f"{doc.title} (Version {next_version}) is ready to download.",
                category="export",
                action_url=f"/editor/{doc.id}",
            )
        )
        db.commit()
        return job
    except Exception as exc:
        job.status = "failed"
        job.error_message = str(exc)
        db.commit()
        return job


def process_pending_queue_once() -> bool:
    """Process one item from Redis queue (used by standalone worker process)."""
    r = get_redis()
    item = r.blpop(QUEUE_KEY, timeout=3)
    if not item:
        return False
    _, raw_val = item
    kind, job_id = raw_val.split(":", 1)
    with session_scope() as db:
        if kind == "ai":
            run_ai_job_sync(db, job_id)
        elif kind == "export":
            run_export_job_sync(db, job_id)
    return True
