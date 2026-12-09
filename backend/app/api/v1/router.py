from fastapi import APIRouter

from app.api.v1 import (
    admin,
    ai,
    auth,
    documents,
    elements,
    health,
    operations,
    shares,
    signatures,
    signing_requests,
    stamps,
    storage,
    templates,
    verify,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(storage.router)
api_router.include_router(auth.router)
api_router.include_router(documents.router)
api_router.include_router(elements.router)
api_router.include_router(signatures.router)
api_router.include_router(stamps.router)
api_router.include_router(ai.router)
api_router.include_router(templates.router)
api_router.include_router(shares.router)
api_router.include_router(signing_requests.router)
api_router.include_router(operations.router)
api_router.include_router(admin.router)
api_router.include_router(verify.router)
