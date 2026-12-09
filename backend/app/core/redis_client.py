from __future__ import annotations

import logging
from typing import Optional

import fakeredis
import redis

from app.core.config import get_settings

logger = logging.getLogger(__name__)
_redis_client: Optional[redis.Redis] = None


def get_redis() -> redis.Redis:
    """Return a shared Redis client, falling back to fakeredis only when configured for local dev."""
    global _redis_client
    if _redis_client is not None:
        return _redis_client

    settings = get_settings()
    try:
        client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1.5)
        client.ping()
        _redis_client = client
        logger.info("Connected to Redis")
        return _redis_client
    except Exception as exc:
        if settings.USE_LOCAL_REDIS_FALLBACK and settings.APP_ENV != "production":
            logger.warning("Redis unavailable; using local fakeredis fallback for development", extra={"extra_data": {"reason": str(exc)}})
            _redis_client = fakeredis.FakeRedis(decode_responses=True)
            return _redis_client
        raise RuntimeError(f"Redis connection required in {settings.APP_ENV}: {exc}") from exc


def reset_redis_client() -> None:
    global _redis_client
    _redis_client = None
