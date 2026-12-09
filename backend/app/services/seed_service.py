from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import ROLE_PERMISSIONS
from app.models import Role, SubscriptionPlan, SystemConfig


def seed_reference_data(db: Session) -> None:
    """
    Idempotent startup reference data seeding (plans, roles, default limits).
    NEVER resets, truncates, or overwrites user data or modified configurations.
    """
    for role_name, perms in ROLE_PERMISSIONS.items():
        if not db.scalar(select(Role).where(Role.name == role_name)):
            db.add(
                Role(
                    name=role_name,
                    description=f"Default {role_name.replace('_', ' ')} role",
                    permissions=sorted(list(perms)),
                )
            )

    default_plans = [
        {
            "code": "free",
            "name": "Starter Free",
            "price_monthly_inr": 0,
            "max_documents": 25,
            "max_storage_mb": 500,
            "max_ai_calls_month": 30,
            "max_signatures": 5,
            "max_stamps": 5,
            "features": {"ocr": True, "ai_summary": True, "sharing": True},
        },
        {
            "code": "pro",
            "name": "Professional",
            "price_monthly_inr": 799,
            "max_documents": 500,
            "max_storage_mb": 10240,
            "max_ai_calls_month": 500,
            "max_signatures": 50,
            "max_stamps": 50,
            "features": {"ocr": True, "ai_summary": True, "sequential_signing": True, "version_history": True},
        },
        {
            "code": "business",
            "name": "Enterprise Business",
            "price_monthly_inr": 2499,
            "max_documents": 5000,
            "max_storage_mb": 102400,
            "max_ai_calls_month": 5000,
            "max_signatures": 500,
            "max_stamps": 500,
            "features": {"ocr": True, "ai_summary": True, "organization_stamps": True, "audit_export": True},
        },
    ]
    for p in default_plans:
        if not db.scalar(select(SubscriptionPlan).where(SubscriptionPlan.code == p["code"])):
            db.add(SubscriptionPlan(**p))

    default_configs = [
        ("upload_limits", {"max_upload_size_mb": 50, "max_asset_upload_size_mb": 15, "max_pdf_pages": 250}, "File upload guardrails"),
        ("ai_provider", {"default_provider": "auto", "require_user_consent": True}, "AI inference provider configuration"),
        ("feature_flags", {"google_oauth": True, "two_factor_auth": True, "ai_assistant": True, "esign_integration": False}, "Platform feature toggles"),
    ]
    for k, val, desc in default_configs:
        if not db.get(SystemConfig, k):
            db.add(SystemConfig(key=k, value=val, description=desc))

    db.commit()
