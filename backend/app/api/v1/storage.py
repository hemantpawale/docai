from __future__ import annotations

import mimetypes
from urllib.parse import quote

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.core.exceptions import AppError
from app.services.storage_service import get_storage_service

router = APIRouter(prefix="/storage", tags=["Storage"])


@router.get("/signed")
def download_signed_object(
    key: str = Query(...),
    exp: int = Query(...),
    sig: str = Query(...),
    inline: int = Query(default=1),
    filename: str | None = Query(default=None),
) -> Response:
    storage = get_storage_service()
    is_inline = inline == 1
    if not storage.verify_signed_query(key, exp, sig, inline=is_inline):
        raise AppError("INVALID_OR_EXPIRED_URL", "Signed storage URL is invalid or expired.", 403)
    try:
        data = storage.get_bytes(key)
    except FileNotFoundError:
        raise AppError("OBJECT_NOT_FOUND", "Stored asset does not exist.", 404)

    ctype, _ = mimetypes.guess_type(key)
    if key.endswith(".png"):
        ctype = "image/png"
    elif key.endswith(".pdf"):
        ctype = "application/pdf"
    elif key.endswith(".zip"):
        ctype = "application/zip"
    ctype = ctype or "application/octet-stream"

    disp = "inline" if is_inline else "attachment"
    fname = filename or key.split("/")[-1]
    headers = {
        "Content-Disposition": f"{disp}; filename*=UTF-8''{quote(fname)}",
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
    }
    return Response(content=data, media_type=ctype, headers=headers)
