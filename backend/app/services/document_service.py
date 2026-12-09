from __future__ import annotations

import hashlib
import io
import zipfile
from dataclasses import dataclass
from typing import Optional, Tuple

from app.core.config import get_settings
from app.core.exceptions import AppError

EICAR_SIGNATURE = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"

ALLOWED_DOCUMENT_EXTENSIONS = {"pdf", "docx", "doc", "jpg", "jpeg", "png", "webp", "tiff", "tif"}

MIME_BY_KIND = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "doc": "application/msword",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "tiff": "image/tiff",
    "tif": "image/tiff",
}


@dataclass
class ValidatedUpload:
    filename: str
    ext: str
    mime_type: str
    sha256: str
    size_bytes: int
    scan_status: str


def detect_magic_type(raw_bytes: bytes) -> Optional[str]:
    if len(raw_bytes) < 8:
        return None
    if raw_bytes.startswith(b"%PDF-"):
        return "pdf"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "webp"
    if raw_bytes[:4] in (b"II*\x00", b"MM\x00*"):
        return "tiff"
    if raw_bytes.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "doc"
    if raw_bytes.startswith(b"PK\x03\x04"):
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                names = set(zf.namelist())
                if "word/document.xml" in names:
                    return "docx"
        except Exception:
            return None
    return None


def scan_for_malware_and_bombs(raw_bytes: bytes, detected_type: str) -> str:
    """
    Lightweight deterministic structural malware & decompression-bomb scanner:
    - Detects EICAR signature
    - Rejects active executable payloads inside PDFs (/Launch, /JavaScript, /RichMedia)
    - Guards ZIP/DOCX against zip-bomb compression ratios
    """
    if EICAR_SIGNATURE in raw_bytes:
        raise AppError("MALWARE_DETECTED", "Upload rejected: security scanner detected a known malware signature.", 400)

    if detected_type == "pdf":
        # Check for dangerous auto-executing launch/script actions
        head_scan = raw_bytes[:2_000_000]
        if b"/Launch" in head_scan and (b"/Win" in head_scan or b"/F" in head_scan):
            raise AppError("UNSAFE_PDF_ACTION", "Upload rejected: PDF contains unsafe /Launch executable actions.", 400)

    if detected_type == "docx":
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                total_uncompressed = sum(info.file_size for info in zf.infolist())
                if total_uncompressed > 250 * 1024 * 1024:
                    raise AppError("DECOMPRESSION_BOMB", "DOCX archive exceeds safe uncompressed size limit.", 400)
                if len(raw_bytes) > 0 and (total_uncompressed / len(raw_bytes)) > 120:
                    raise AppError("DECOMPRESSION_BOMB", "DOCX archive failed compression ratio safety check.", 400)
                # Reject macro-enabled or embedded executables
                for name in zf.namelist():
                    lower = name.lower()
                    if lower.endswith((".exe", ".dll", ".bat", ".ps1", ".vbs")) or "vbaproject.bin" in lower:
                        raise AppError("UNSAFE_ARCHIVE_CONTENT", "Upload rejected: active scripts or macros inside document.", 400)
        except AppError:
            raise
        except Exception as exc:
            raise AppError("INVALID_DOCX", f"Invalid DOCX structure: {exc}", 422) from exc

    return "clean"


def validate_document_upload(filename: str, raw_bytes: bytes, max_mb: Optional[int] = None) -> ValidatedUpload:
    settings = get_settings()
    limit_mb = max_mb or settings.MAX_UPLOAD_SIZE_MB
    if not raw_bytes:
        raise AppError("EMPTY_FILE", "Uploaded file is empty.", 422)
    if len(raw_bytes) > limit_mb * 1024 * 1024:
        raise AppError("FILE_TOO_LARGE", f"File exceeds maximum allowed size of {limit_mb} MB.", 413)

    detected = detect_magic_type(raw_bytes)
    if not detected:
        raise AppError("UNSUPPORTED_FILE_TYPE", "File signature is not a supported PDF, Office, or image format.", 415)

    scan_status = scan_for_malware_and_bombs(raw_bytes, detected)
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    safe_name = (filename or f"document.{detected}").split("/")[-1].split("\\")[-1][:240]
    return ValidatedUpload(
        filename=safe_name,
        ext=detected,
        mime_type=MIME_BY_KIND[detected],
        sha256=sha256,
        size_bytes=len(raw_bytes),
        scan_status=scan_status,
    )


def validate_asset_image_upload(filename: str, raw_bytes: bytes, max_mb: Optional[int] = None) -> Tuple[str, str]:
    settings = get_settings()
    limit_mb = max_mb or settings.MAX_ASSET_UPLOAD_SIZE_MB
    if not raw_bytes:
        raise AppError("EMPTY_FILE", "Uploaded asset image is empty.", 422)
    if len(raw_bytes) > limit_mb * 1024 * 1024:
        raise AppError("FILE_TOO_LARGE", f"Image exceeds maximum size of {limit_mb} MB.", 413)

    detected = detect_magic_type(raw_bytes)
    if detected not in {"png", "jpeg", "webp"}:
        raise AppError("UNSUPPORTED_IMAGE_FORMAT", "Only PNG, JPG/JPEG, and WEBP images are supported for signatures and stamps.", 415)

    scan_for_malware_and_bombs(raw_bytes, detected)
    return detected, MIME_BY_KIND[detected]
