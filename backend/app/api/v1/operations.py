from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import (
    AuditLog,
    Document,
    Notification,
    Organization,
    OrganizationMember,
    SubscriptionPlan,
    SupportAccessGrant,
    SupportTicket,
    UsageRecord,
    User,
    UserSubscription,
)
from app.schemas import SupportAccessGrantCreate, SupportTicketCreate
from app.services.audit_service import record_audit

router = APIRouter(tags=["Workspace Operations"])


@router.get("/activity")
def list_activity_history(
    limit: int = Query(default=40, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    stmt = select(AuditLog).where(AuditLog.actor_id == user.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.created_at.desc()).offset(offset).limit(limit)).all()
    return {
        "items": [
            {
                "id": a.id,
                "action": a.action,
                "resource_type": a.resource_type,
                "resource_id": a.resource_id,
                "details": a.details,
                "ip_address": a.ip_address,
                "created_at": a.created_at,
            }
            for a in rows
        ],
        "pagination": {"total": int(total), "limit": limit, "offset": offset, "has_more": offset + len(rows) < total},
    }


@router.get("/notifications")
def list_notifications(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(50)
    ).all()
    unread = sum(1 for n in rows if not n.is_read)
    return {
        "unread_count": unread,
        "items": [
            {
                "id": n.id,
                "title": n.title,
                "body": n.body,
                "category": n.category,
                "is_read": n.is_read,
                "action_url": n.action_url,
                "created_at": n.created_at,
            }
            for n in rows
        ],
    }


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(notif_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    n = db.get(Notification, notif_id)
    if not n or n.user_id != user.id:
        raise AppError("NOTIFICATION_NOT_FOUND", "Notification not found.", 404)
    n.is_read = True
    db.commit()
    return {"status": "read"}


@router.post("/notifications/read-all")
def mark_all_notifications_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Notification).where(Notification.user_id == user.id, Notification.is_read.is_(False))).all()
    for n in rows:
        n.is_read = True
    db.commit()
    return {"marked_count": len(rows)}


@router.get("/billing/overview")
def get_billing_overview(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    plans = db.scalars(select(SubscriptionPlan).order_by(SubscriptionPlan.price_monthly_inr.asc())).all()
    sub = db.scalar(select(UserSubscription).where(UserSubscription.user_id == user.id))
    ym = datetime.now(timezone.utc).strftime("%Y-%m")
    usage = db.scalar(select(UsageRecord).where(UsageRecord.user_id == user.id, UsageRecord.period_ym == ym))
    storage_bytes = db.scalar(select(func.coalesce(func.sum(Document.file_size_bytes), 0)).where(Document.owner_id == user.id, Document.is_deleted.is_(False))) or 0

    return {
        "current_plan": sub.plan_code if sub else "free",
        "subscription_status": sub.status if sub else "active",
        "period_end": sub.current_period_end if sub else None,
        "usage": {
            "period_ym": ym,
            "documents_uploaded": usage.documents_uploaded if usage else 0,
            "storage_bytes_used": int(storage_bytes),
            "ai_calls_used": usage.ai_calls_used if usage else 0,
            "exports_count": usage.exports_count if usage else 0,
        },
        "plans": [
            {
                "code": p.code,
                "name": p.name,
                "price_monthly_inr": p.price_monthly_inr,
                "max_documents": p.max_documents,
                "max_storage_mb": p.max_storage_mb,
                "max_ai_calls_month": p.max_ai_calls_month,
                "max_signatures": p.max_signatures,
                "max_stamps": p.max_stamps,
                "features": p.features,
            }
            for p in plans
        ],
    }


@router.post("/billing/subscribe")
def switch_subscription_plan(plan_code: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    plan = db.scalar(select(SubscriptionPlan).where(SubscriptionPlan.code == plan_code))
    if not plan:
        raise AppError("PLAN_NOT_FOUND", "Subscription plan not found.", 404)
    now = datetime.now(timezone.utc)
    sub = db.scalar(select(UserSubscription).where(UserSubscription.user_id == user.id))
    if not sub:
        sub = UserSubscription(
            user_id=user.id,
            plan_code=plan.code,
            status="active",
            current_period_start=now,
            current_period_end=now + timedelta(days=30),
        )
        db.add(sub)
    else:
        sub.plan_code = plan.code
        sub.status = "active"
        sub.current_period_start = now
        sub.current_period_end = now + timedelta(days=30)
    record_audit(db, actor_id=user.id, resource_type="subscription", action="billing.plan_changed", details={"plan": plan.code})
    db.commit()
    return {"plan_code": sub.plan_code, "status": sub.status, "period_end": sub.current_period_end}


@router.get("/organizations")
def list_my_organizations(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    memberships = db.scalars(select(OrganizationMember).where(OrganizationMember.user_id == user.id)).all()
    items = []
    for m in memberships:
        org = db.get(Organization, m.organization_id)
        if org:
            items.append({"id": org.id, "name": org.name, "slug": org.slug, "org_role": m.org_role, "plan_code": org.plan_code})
    return {"items": items}


@router.post("/organizations", status_code=201)
def create_organization(name: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    clean = name.strip()
    slug = clean.lower().replace(" ", "-")[:60] + f"-{user.id[:6]}"
    org = Organization(name=clean, slug=slug)
    db.add(org)
    db.flush()
    db.add(OrganizationMember(organization_id=org.id, user_id=user.id, org_role="org_admin"))
    if user.role == "individual":
        user.role = "org_admin"
    record_audit(db, actor_id=user.id, organization_id=org.id, resource_type="organization", resource_id=org.id, action="organization.created")
    db.commit()
    return {"id": org.id, "name": org.name, "slug": org.slug}


@router.get("/support/tickets")
def list_my_tickets(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(SupportTicket).where(SupportTicket.user_id == user.id).order_by(SupportTicket.created_at.desc())).all()
    return {
        "items": [
            {
                "id": t.id,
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


@router.post("/support/tickets", status_code=201)
def create_support_ticket(payload: SupportTicketCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    ticket = SupportTicket(
        user_id=user.id,
        subject=payload.subject.strip(),
        description=payload.description.strip(),
        category=payload.category,
        priority=payload.priority,
    )
    db.add(ticket)
    record_audit(db, actor_id=user.id, resource_type="support_ticket", action="support.ticket_created")
    db.commit()
    db.refresh(ticket)
    return {"id": ticket.id, "status": ticket.status, "created_at": ticket.created_at}


@router.post("/support/access-grants", status_code=201)
def grant_support_access(payload: SupportAccessGrantCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """User explicitly authorizes time-bounded audited admin access to troubleshoot a document."""
    grant = SupportAccessGrant(
        user_id=user.id,
        document_id=payload.document_id,
        reason=payload.reason.strip(),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=payload.expires_hours),
    )
    db.add(grant)
    record_audit(db, actor_id=user.id, resource_type="support_grant", action="support.access_granted", details={"document_id": payload.document_id, "hours": payload.expires_hours})
    db.commit()
    db.refresh(grant)
    return {"id": grant.id, "expires_at": grant.expires_at}
