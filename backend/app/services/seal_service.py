from __future__ import annotations

import hashlib
import hmac
import io
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import qrcode
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.core.config import get_settings


def compute_pdf_seal(pdf_bytes: bytes) -> tuple[str, str]:
    """Compute SHA-256 fingerprint and HMAC-SHA256 seal signature for a finalized PDF."""
    sha256_hex = hashlib.sha256(pdf_bytes).hexdigest()
    secret = get_settings().SECRET_KEY.encode("utf-8")
    seal_sig = hmac.new(secret, sha256_hex.encode("ascii"), hashlib.sha256).hexdigest()
    return sha256_hex, seal_sig


def verify_seal_signature(sha256_hex: str, seal_signature: Optional[str]) -> bool:
    if not seal_signature:
        return False
    secret = get_settings().SECRET_KEY.encode("utf-8")
    expected = hmac.new(secret, sha256_hex.encode("ascii"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, seal_signature)


def build_audit_certificate_pdf(
    *,
    document_title: str,
    document_id: str,
    status: str,
    version_number: int,
    seal_sha256: str,
    seal_signature: str,
    sealed_at: datetime,
    verify_url: str,
    recipients: List[Dict[str, Any]],
    audit_events: List[Dict[str, Any]],
) -> bytes:
    """Generate a PDF Audit & Seal Certificate with QR verification link."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4

    # Header band
    c.setFillColor(colors.HexColor("#4F46E5"))
    c.rect(0, height - 28 * mm, width, 28 * mm, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(18 * mm, height - 14 * mm, "DocSign — Certificate of Completion & Seal")
    c.setFont("Helvetica", 9.5)
    c.drawString(18 * mm, height - 21 * mm, "Tamper-evident SHA-256 fingerprint & electronic signing audit record")

    y = height - 40 * mm
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 12)
    c.drawString(18 * mm, y, "Document Summary")
    y -= 6 * mm

    summary_rows = [
        ("Document Title", document_title[:80]),
        ("Document ID", document_id),
        ("Status", f"{status.upper()} (Version v{version_number})"),
        ("Sealed Timestamp", sealed_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")),
        ("SHA-256 Fingerprint", seal_sha256),
        ("HMAC Seal Signature", seal_signature[:48] + "..."),
    ]
    c.setFont("Helvetica", 9)
    for label, val in summary_rows:
        c.setFillColor(colors.HexColor("#64748B"))
        c.drawString(18 * mm, y, f"{label}:")
        c.setFillColor(colors.HexColor("#0F172A"))
        c.drawString(58 * mm, y, val)
        y -= 5.5 * mm

    # QR Code on top-right of summary
    qr_img = qrcode.make(verify_url)
    qr_buf = io.BytesIO()
    qr_img.save(qr_buf, format="PNG")
    qr_buf.seek(0)
    c.drawImage(ImageReader(qr_buf), width - 46 * mm, height - 68 * mm, width=28 * mm, height=28 * mm)
    c.setFont("Helvetica", 7.5)
    c.setFillColor(colors.HexColor("#4F46E5"))
    c.drawCentredString(width - 32 * mm, height - 72 * mm, "Scan to Verify")

    y -= 6 * mm
    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.line(18 * mm, y, width - 18 * mm, y)
    y -= 8 * mm

    # Recipients / Signers section
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 12)
    c.drawString(18 * mm, y, "Signer & Recipient Evidence")
    y -= 6 * mm

    if not recipients:
        c.setFont("Helvetica", 9)
        c.setFillColor(colors.HexColor("#64748B"))
        c.drawString(18 * mm, y, "Self-signed / owner-finalized document.")
        y -= 6 * mm
    else:
        for rec in recipients[:15]:
            c.setFont("Helvetica-Bold", 9)
            c.setFillColor(colors.HexColor("#0F172A"))
            c.drawString(18 * mm, y, f"#{rec.get('order_index', 1)} {rec.get('name', '')} <{rec.get('email', '')}>")
            c.setFont("Helvetica", 8.5)
            c.setFillColor(colors.HexColor("#15803D") if rec.get("status") == "signed" else colors.HexColor("#475569"))
            signed_str = rec.get("signed_at") or "Pending"
            c.drawRightString(width - 18 * mm, y, f"{str(rec.get('status', '')).upper()} · {signed_str}")
            y -= 5.2 * mm

    y -= 5 * mm
    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.line(18 * mm, y, width - 18 * mm, y)
    y -= 8 * mm

    # Audit Events section
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 12)
    c.drawString(18 * mm, y, "Audit Trail Events")
    y -= 6 * mm
    c.setFont("Helvetica", 8.5)
    for ev in audit_events[:18]:
        if y < 22 * mm:
            c.showPage()
            y = height - 20 * mm
        c.setFillColor(colors.HexColor("#64748B"))
        c.drawString(18 * mm, y, str(ev.get("created_at", ""))[:19])
        c.setFillColor(colors.HexColor("#0F172A"))
        c.drawString(56 * mm, y, str(ev.get("action", "")))
        ip = ev.get("ip_address") or "-"
        c.setFillColor(colors.HexColor("#64748B"))
        c.drawRightString(width - 18 * mm, y, f"IP: {ip}")
        y -= 4.8 * mm

    c.setFont("Helvetica", 8)
    c.setFillColor(colors.HexColor("#64748B"))
    c.drawString(18 * mm, 12 * mm, f"Verify authenticity online at: {verify_url}")
    c.save()
    return buf.getvalue()
