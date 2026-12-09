from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import AIProcessingJob, UsageRecord, User, UserSettings
from app.schemas import AIAnalyzeRequest
from app.services.audit_service import record_audit
from app.services.worker import run_ai_job_sync

router = APIRouter(prefix="/ai", tags=["AI Document Services"])


@router.get("/capabilities")
def get_ai_capabilities() -> dict:
    settings = get_settings()
    return {
        "local_ocr_enabled": True,
        "supported_languages": ["en", "hi", "mr"],
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "openai_configured": bool(settings.OPENAI_API_KEY),
        "default_provider": settings.AI_PROVIDER,
        "requires_explicit_external_consent": True,
    }


@router.post("/documents/{doc_id}/analyze")
def analyze_document(
    doc_id: str,
    payload: AIAnalyzeRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    doc = assert_document_access(db, doc_id, user)
    user_settings = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    effective_consent = bool(payload.external_consent_granted or (user_settings and user_settings.ai_external_consent))

    if payload.provider in ("gemini", "openai") and not effective_consent:
        raise AppError(
            "AI_CONSENT_REQUIRED",
            "Explicit informed consent is required before sending document text to an external AI provider.",
            403,
        )

    job = AIProcessingJob(
        user_id=user.id,
        document_id=doc.id,
        job_type=payload.job_type,
        provider=payload.provider or "local",
        external_consent_granted=effective_consent,
        status="queued",
        input_payload={"question": payload.question},
    )
    db.add(job)
    db.flush()

    ym = datetime.now(timezone.utc).strftime("%Y-%m")
    usage = db.scalar(select(UsageRecord).where(UsageRecord.user_id == user.id, UsageRecord.period_ym == ym))
    if usage:
        usage.ai_calls_used += 1

    record_audit(
        db,
        actor_id=user.id,
        resource_type="ai_job",
        resource_id=job.id,
        action="ai.document_analyzed",
        details={"job_type": payload.job_type, "external_consent": effective_consent},
    )
    db.commit()

    completed = run_ai_job_sync(db, job.id)
    if completed.status == "failed":
        raise AppError("AI_ANALYSIS_FAILED", completed.error_message or "AI analysis failed.", 500)

    return {
        "job_id": completed.id,
        "status": completed.status,
        "job_type": completed.job_type,
        "result": completed.result_payload,
    }


@router.get("/jobs/{job_id}")
def get_ai_job(job_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    job = db.get(AIProcessingJob, job_id)
    if not job or (job.user_id != user.id and user.role != "super_admin"):
        raise AppError("AI_JOB_NOT_FOUND", "AI job not found.", 404)
    return {
        "id": job.id,
        "document_id": job.document_id,
        "job_type": job.job_type,
        "provider": job.provider,
        "status": job.status,
        "progress": job.progress,
        "result": job.result_payload,
        "error_message": job.error_message,
        "created_at": job.created_at,
    }
