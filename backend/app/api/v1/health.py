from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.redis_client import get_redis
from app.services.storage_service import get_storage_service

router = APIRouter(tags=["Health"])


@router.get("/healthz")
def liveness() -> dict:
    return {"status": "ok", "service": "docseal-api"}


@router.get("/readyz")
def readiness(db: Session = Depends(get_db)) -> dict:
    db.execute(text("SELECT 1"))
    redis_ok = False
    try:
        redis_ok = bool(get_redis().ping())
    except Exception:
        redis_ok = False
    storage = get_storage_service()
    return {
        "status": "ready",
        "database": "ok",
        "redis": "ok" if redis_ok else "degraded",
        "storage_backend": storage.backend,
    }
