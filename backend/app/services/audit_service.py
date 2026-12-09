from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.operations import AuditLog


def record_audit(
    db: Session,
    *,
    actor_id: Optional[str],
    resource_type: str,
    action: str,
    resource_id: Optional[str] = None,
    organization_id: Optional[str] = None,
    ip_address: str = "",
    user_agent: str = "",
    details: Optional[dict[str, Any]] = None,
) -> AuditLog:
    entry = AuditLog(
        actor_id=actor_id,
        organization_id=organization_id,
        resource_type=resource_type,
        resource_id=resource_id,
        action=action,
        ip_address=ip_address[:64],
        user_agent=user_agent[:512],
        details=details or {},
    )
    db.add(entry)
    return entry
