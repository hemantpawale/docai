from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import require_super_admin
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.redis_client import get_redis
from app.models import (
    AIProcessingJob,
    AuditLog,
    Document,
    ExportJob,
    Notification,
    Organization,
    Role,
    SubscriptionPlan,
    SupportTicket,
    SystemConfig,
    UsageRecord,
    User,
    UserSubscription,
)
from app.schemas import AdminConfigUpdate, AdminTicketPatch, AdminUserPatch
from app.services.audit_service import record_audit
from app.services.worker import run_ai_job_sync, run_export_job_sync

router = APIRouter(prefix="/admin", tags=["Super Admin Portal"])


@router.get("/overview")
def admin_overview(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    total_users = db.scalar(select(func.count(User.id)).where(User.is_deleted.is_(False))) or 0
    total_orgs = db.scalar(select(func.count(Organization.id))) or 0
    total_docs = db.scalar(select(func.count(Document.id)).where(Document.is_deleted.is_(False))) or 0
    total_storage_bytes = db.scalar(select(func.coalesce(func.sum(Document.file_size_bytes), 0)).where(Document.is_deleted.is_(False))) or 0
    total_ai_jobs = db.scalar(select(func.count(AIProcessingJob.id))) or 0
    failed_ai_jobs = db.scalar(select(func.count(AIProcessingJob.id)).where(AIProcessingJob.status == "failed")) or 0
    failed_export_jobs = db.scalar(select(func.count(ExportJob.id)).where(ExportJob.status == "failed")) or 0
    open_tickets = db.scalar(select(func.count(SupportTicket.id)).where(SupportTicket.status.in_(["open", "in_progress"]))) or 0

    redis_ok = False
    try:
        redis_ok = bool(get_redis().ping())
    except Exception:
        redis_ok = False

    return {
        "metrics": {
            "total_users": int(total_users),
            "total_organizations": int(total_orgs),
            "total_documents": int(total_docs),
            "total_storage_bytes": int(total_storage_bytes),
            "total_ai_jobs": int(total_ai_jobs),
            "failed_jobs": int(failed_ai_jobs + failed_export_jobs),
            "open_support_tickets": int(open_tickets),
        },
        "health": {
            "database": "healthy",
            "redis": "healthy" if redis_ok else "degraded",
            "privacy_isolation_enforced": True,
        },
    }


@router.get("/users")
def admin_list_users(
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
) -> dict:
    stmt = select(User).where(User.is_deleted.is_(False))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.created_at.desc()).offset(offset).limit(limit)).all()
    items = []
    for u in rows:
        sub = db.scalar(select(UserSubscription).where(UserSubscription.user_id == u.id))
        doc_count = db.scalar(select(func.count(Document.id)).where(Document.owner_id == u.id, Document.is_deleted.is_(False))) or 0
        items.append(
            {
                "id": u.id,
                "email": u.email,
                "full_name": u.full_name,
                "role": u.role,
                "is_active": u.is_active,
                "email_verified": u.email_verified,
                "plan_code": sub.plan_code if sub else "free",
                "document_count": int(doc_count),
                "created_at": u.created_at,
                "last_login_at": u.last_login_at,
            }
        )
    return {"items": items, "pagination": {"total": int(total), "limit": limit, "offset": offset}}


@router.patch("/users/{target_user_id}")
def admin_update_user(
    target_user_id: str,
    payload: AdminUserPatch,
    admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
) -> dict:
    target = db.get(User, target_user_id)
    if not target or target.is_deleted:
        raise AppError("USER_NOT_FOUND", "User not found.", 404)
    if payload.role is not None:
        target.role = payload.role
    if payload.is_active is not None:
        target.is_active = payload.is_active
    record_audit(db, actor_id=admin.id, resource_type="user", resource_id=target.id, action="admin.user_updated", details=payload.model_dump(exclude_none=True))
    db.commit()
    return {"id": target.id, "role": target.role, "is_active": target.is_active}


@router.get("/organizations")
def admin_list_orgs(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Organization).order_by(Organization.created_at.desc())).all()
    return {
        "items": [
            {"id": o.id, "name": o.name, "slug": o.slug, "plan_code": o.plan_code, "is_active": o.is_active, "created_at": o.created_at}
            for o in rows
        ]
    }


@router.get("/roles")
def admin_list_roles(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Role).order_by(Role.name.asc())).all()
    return {"items": [{"id": r.id, "name": r.name, "description": r.description, "permissions": r.permissions} for r in rows]}


@router.get("/jobs")
def admin_list_jobs(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    ai_jobs = db.scalars(select(AIProcessingJob).order_by(AIProcessingJob.created_at.desc()).limit(30)).all()
    exp_jobs = db.scalars(select(ExportJob).order_by(ExportJob.created_at.desc()).limit(30)).all()
    return {
        "ai_jobs": [
            {"id": j.id, "kind": "ai", "job_type": j.job_type, "status": j.status, "provider": j.provider, "error_message": j.error_message, "created_at": j.created_at}
            for j in ai_jobs
        ],
        "export_jobs": [
            {"id": j.id, "kind": "export", "format": j.export_format, "status": j.status, "error_message": j.error_message, "created_at": j.created_at}
            for j in exp_jobs
        ],
    }


@router.post("/jobs/{kind}/{job_id}/retry")
def admin_retry_job(kind: str, job_id: str, admin: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    if kind == "ai":
        job = run_ai_job_sync(db, job_id)
        status = job.status
    elif kind == "export":
        job = run_export_job_sync(db, job_id)
        status = job.status
    else:
        raise AppError("INVALID_JOB_KIND", "Unknown job kind.", 400)
    record_audit(db, actor_id=admin.id, resource_type="job", resource_id=job_id, action="admin.job_retried", details={"kind": kind, "status": status})
    db.commit()
    return {"id": job_id, "kind": kind, "status": status}


@router.get("/audit-logs")
def admin_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    _: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
) -> dict:
    rows = db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)).all()
    return {
        "items": [
            {
                "id": a.id,
                "actor_id": a.actor_id,
                "resource_type": a.resource_type,
                "resource_id": a.resource_id,
                "action": a.action,
                "ip_address": a.ip_address,
                "details": a.details,
                "created_at": a.created_at,
            }
            for a in rows
        ]
    }


@router.get("/configs")
def admin_get_configs(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(SystemConfig)).all()
    return {"items": [{"key": c.key, "value": c.value, "description": c.description, "updated_at": c.updated_at} for c in rows]}


@router.put("/configs/{key}")
def admin_set_config(key: str, payload: AdminConfigUpdate, admin: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    cfg = db.get(SystemConfig, key)
    if not cfg:
        cfg = SystemConfig(key=key, value=payload.value, description=payload.description)
        db.add(cfg)
    else:
        cfg.value = payload.value
        if payload.description:
            cfg.description = payload.description
    record_audit(db, actor_id=admin.id, resource_type="system_config", resource_id=key, action="admin.config_updated", details=payload.value)
    db.commit()
    return {"key": cfg.key, "value": cfg.value}


@router.get("/tickets")
def admin_list_tickets(_: User = Depends(require_super_admin), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(SupportTicket).order_by(SupportTicket.created_at.desc())).all()
    return {
        "items": [
            {
                "id": t.id,
                "user_id": t.user_id,
                "subject": t.subject,
                "description": t.description,
                "category": t.category,
                "priority": t.priority,
                "status": t.status,
                "admin_response": t.admin_response,
                "created_at": t.created_at,
            }
            for t in rows
        ]
    }


@router.patch("/tickets/{ticket_id}")
def admin_update_ticket(
    ticket_id: str,
    payload: AdminTicketPatch,
    admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
) -> dict:
    t = db.get(SupportTicket, ticket_id)
    if not t:
        raise AppError("TICKET_NOT_FOUND", "Support ticket not found.", 404)
    t.status = payload.status
    if payload.admin_response is not None:
        t.admin_response = payload.admin_response
    db.add(
        Notification(
            user_id=t.user_id,
            title="Support Ticket Updated",
            body=f"Your ticket '{t.subject}' status is now {t.status}.",
            category="support",
            action_url="/support",
        )
    )
    record_audit(db, actor_id=admin.id, resource_type="support_ticket", resource_id=t.id, action="admin.ticket_updated", details={"status": t.status})
    db.commit()
    return {"id": t.id, "status": t.status, "admin_response": t.admin_response}
