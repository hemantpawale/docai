from __future__ import annotations

import io
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import cv2
import pymupdf as fitz
import numpy as np
from PIL import Image

from app.core.config import get_settings

logger = logging.getLogger(__name__)

SIGNATURE_KEYWORDS = [
    ("authorized signatory", "signature", "Authorized Signatory"),
    ("authorised signatory", "signature", "Authorized Signatory"),
    ("signature of applicant", "signature", "Applicant Signature"),
    ("applicant signature", "signature", "Applicant Signature"),
    ("customer signature", "signature", "Customer Signature"),
    ("director signature", "signature", "Director Signature"),
    ("signed by", "signature", "Signed By"),
    ("signature", "signature", "Signature"),
    # Hindi
    ("अधिकृत हस्ताक्षरकर्ता", "signature", "Authorized Signatory (Hindi)"),
    ("प्रार्थी के हस्ताक्षर", "signature", "Applicant Signature (Hindi)"),
    ("हस्ताक्षर", "signature", "Signature (Hindi)"),
    # Marathi
    ("अधिकृत स्वाक्षरीकर्ता", "signature", "Authorized Signatory (Marathi)"),
    ("अर्जदाराची स्वाक्षरी", "signature", "Applicant Signature (Marathi)"),
    ("स्वाक्षरी", "signature", "Signature (Marathi)"),
]

STAMP_KEYWORDS = [
    ("company seal", "stamp", "Company Seal"),
    ("common seal", "stamp", "Company Seal"),
    ("official seal", "stamp", "Official Seal"),
    ("stamp here", "stamp", "Stamp Here"),
    ("affix stamp", "stamp", "Affix Stamp"),
    ("seal & signature", "stamp", "Seal & Signature"),
    ("seal", "stamp", "Seal"),
    # Hindi & Marathi
    ("कंपनी की मुहर", "stamp", "Company Seal (Hindi)"),
    ("मुहर", "stamp", "Stamp (Hindi)"),
    ("कंपनीचा शिक्का", "stamp", "Company Seal (Marathi)"),
    ("शिक्का", "stamp", "Stamp (Marathi)"),
]

_rapid_ocr_instance = None


def _get_rapid_ocr():
    global _rapid_ocr_instance
    if _rapid_ocr_instance is None:
        try:
            from rapidocr_onnxruntime import RapidOCR  # type: ignore

            _rapid_ocr_instance = RapidOCR()
        except Exception:
            _rapid_ocr_instance = False
    return _rapid_ocr_instance if _rapid_ocr_instance is not False else None


def _run_ocr_on_image(img_rgb: np.ndarray) -> List[Tuple[Tuple[float, float, float, float], str]]:
    """
    Run OCR via Tesseract (eng+hin+mar) or RapidOCR when installed.
    Returns list of ((x0_norm, y0_norm, x1_norm, y1_norm), text).
    """
    settings = get_settings()
    h, w, _ = img_rgb.shape
    results: List[Tuple[Tuple[float, float, float, float], str]] = []

    provider = settings.OCR_PROVIDER.lower()
    if provider in ("auto", "tesseract"):
        try:
            import pytesseract  # type: ignore

            if settings.TESSERACT_CMD:
                pytesseract.pytesseract.tesseract_cmd = settings.TESSERACT_CMD
            langs = "eng+hin+mar"
            try:
                data = pytesseract.image_to_data(
                    Image.fromarray(img_rgb), lang=langs, output_type=pytesseract.Output.DICT
                )
            except Exception:
                data = pytesseract.image_to_data(
                    Image.fromarray(img_rgb), lang="eng", output_type=pytesseract.Output.DICT
                )
            n = len(data["text"])
            for i in range(n):
                txt = (data["text"][i] or "").strip()
                if not txt:
                    continue
                x0 = data["left"][i] / w
                y0 = data["top"][i] / h
                x1 = (data["left"][i] + data["width"][i]) / w
                y1 = (data["top"][i] + data["height"][i]) / h
                results.append(((x0, y0, x1, y1), txt))
            if results:
                return results
        except Exception:
            if provider == "tesseract":
                return []

    if provider in ("auto", "rapidocr"):
        engine = _get_rapid_ocr()
        if engine is not None:
            try:
                ocr_out, _ = engine(img_rgb)
                if ocr_out:
                    for box, txt, _score in ocr_out:
                        xs = [p[0] for p in box]
                        ys = [p[1] for p in box]
                        results.append(((min(xs) / w, min(ys) / h, max(xs) / w, max(ys) / h), str(txt)))
            except Exception as exc:
                logger.warning("RapidOCR failed", extra={"extra_data": {"error": str(exc)}})
    return results


def _detect_blank_lines(img_gray: np.ndarray) -> List[Tuple[float, float, float, float]]:
    """Detect blank horizontal signature lines in a rendered page image (normalized coords)."""
    h, w = img_gray.shape
    edges = cv2.Canny(img_gray, 50, 150)
    lines = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 180,
        threshold=60,
        minLineLength=max(40, int(w * 0.12)),
        maxLineGap=8,
    )
    found: List[Tuple[float, float, float, float]] = []
    if lines is None:
        return found
    for x1, y1, x2, y2 in np.reshape(lines, (-1, 4)):
        x1, y1, x2, y2 = int(x1), int(y1), int(x2), int(y2)
        if abs(y2 - y1) <= 3 and abs(x2 - x1) >= w * 0.12 and abs(x2 - x1) <= w * 0.6:
            # Skip top/bottom page headers/footers
            yn = y1 / h
            if 0.12 <= yn <= 0.94:
                found.append((min(x1, x2) / w, max(0.02, yn - 0.065), abs(x2 - x1) / w, 0.06))
    # Deduplicate close lines
    deduped: List[Tuple[float, float, float, float]] = []
    for box in found:
        if not any(abs(box[0] - b[0]) < 0.06 and abs(box[1] - b[1]) < 0.04 for b in deduped):
            deduped.append(box)
    return deduped[:8]


def _extract_page_text_and_suggestions(
    page: fitz.Page,
    page_index: int,
) -> Tuple[str, List[Dict[str, Any]]]:
    rect = page.rect
    pw = max(1.0, float(rect.width))
    ph = max(1.0, float(rect.height))

    lines_info: List[Tuple[Tuple[float, float, float, float], str]] = []
    text_dict = page.get_text("dict") or {}
    native_text_chunks: List[str] = []

    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            line_text = "".join(sp.get("text", "") for sp in spans).strip()
            if not line_text:
                continue
            native_text_chunks.append(line_text)
            bx0, by0, bx1, by1 = line.get("bbox", (0, 0, 0, 0))
            lines_info.append(
                (
                    (
                        max(0.0, (bx0 - rect.x0) / pw),
                        max(0.0, (by0 - rect.y0) / ph),
                        min(1.0, (bx1 - rect.x0) / pw),
                        min(1.0, (by1 - rect.y0) / ph),
                    ),
                    line_text,
                )
            )

    pix = page.get_pixmap(matrix=fitz.Matrix(150.0 / 72.0, 150.0 / 72.0), alpha=False)
    img_rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)[:, :, :3]

    # Run OCR fallback when PDF is scanned or image-based
    if len(" ".join(native_text_chunks).strip()) < 20:
        ocr_lines = _run_ocr_on_image(img_rgb)
        if ocr_lines:
            lines_info.extend(ocr_lines)
            native_text_chunks.extend(txt for _, txt in ocr_lines)

    suggestions: List[Dict[str, Any]] = []
    for bbox, line_txt in lines_info:
        lower = line_txt.lower()
        x0, y0, x1, y1 = bbox
        # Check stamp keywords first (more specific)
        matched = False
        for kw, kind, label in STAMP_KEYWORDS:
            if kw in lower:
                w_norm = 0.16
                h_norm = min(0.14, max(0.09, w_norm * (pw / ph)))
                # Place slightly above or next to stamp label
                sug_x = min(0.82, max(0.04, x0))
                sug_y = max(0.03, y0 - h_norm - 0.01) if y0 > h_norm + 0.05 else min(0.84, y1 + 0.01)
                suggestions.append(
                    {
                        "page_index": page_index,
                        "element_type": kind,
                        "x_norm": round(sug_x, 4),
                        "y_norm": round(sug_y, 4),
                        "width_norm": round(w_norm, 4),
                        "height_norm": round(h_norm, 4),
                        "label": label,
                        "matched_text": line_txt[:120],
                        "confidence": 0.91,
                    }
                )
                matched = True
                break

        if matched:
            continue

        for kw, kind, label in SIGNATURE_KEYWORDS:
            if kw in lower:
                w_norm = 0.22
                h_norm = 0.075
                sug_x = min(0.75, max(0.04, x0))
                sug_y = max(0.03, y0 - h_norm - 0.008) if y0 > h_norm + 0.04 else min(0.88, y1 + 0.008)
                suggestions.append(
                    {
                        "page_index": page_index,
                        "element_type": kind,
                        "x_norm": round(sug_x, 4),
                        "y_norm": round(sug_y, 4),
                        "width_norm": round(w_norm, 4),
                        "height_norm": round(h_norm, 4),
                        "label": label,
                        "matched_text": line_txt[:120],
                        "confidence": 0.92,
                    }
                )
                matched = True
                break

        # Detect underscore blank lines like "_______"
        if not matched and re.search(r"_{5,}", line_txt):
            suggestions.append(
                {
                    "page_index": page_index,
                    "element_type": "signature",
                    "x_norm": round(max(0.04, x0), 4),
                    "y_norm": round(max(0.03, y0 - 0.065), 4),
                    "width_norm": round(min(0.32, max(0.18, x1 - x0)), 4),
                    "height_norm": 0.065,
                    "label": "Blank Signature Line",
                    "matched_text": line_txt[:80],
                    "confidence": 0.78,
                }
            )

    # Also inspect visual horizontal blank lines if few suggestions found
    if len(suggestions) < 2:
        img_gray = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2GRAY)
        for bx, by, bw, bh in _detect_blank_lines(img_gray):
            if not any(abs(bx - s["x_norm"]) < 0.08 and abs(by - s["y_norm"]) < 0.06 for s in suggestions):
                suggestions.append(
                    {
                        "page_index": page_index,
                        "element_type": "signature",
                        "x_norm": round(bx, 4),
                        "y_norm": round(by, 4),
                        "width_norm": round(min(0.26, max(0.16, bw)), 4),
                        "height_norm": 0.065,
                        "label": "Detected Signature Line",
                        "matched_text": "Horizontal signature line",
                        "confidence": 0.72,
                    }
                )

    # Provide an empty-region fallback guide on last/first page if nothing matched
    if not suggestions:
        suggestions.append(
            {
                "page_index": page_index,
                "element_type": "signature",
                "x_norm": 0.66,
                "y_norm": 0.80,
                "width_norm": 0.24,
                "height_norm": 0.075,
                "label": "Suggested Bottom-Right Region",
                "matched_text": "Open whitespace region",
                "confidence": 0.58,
            }
        )

    return "\n".join(native_text_chunks), suggestions


def analyze_document_ocr_and_placement(pdf_bytes: bytes) -> Dict[str, Any]:
    """Extract text across all pages (with OCR fallback for scanned PDFs) and detect signature/stamp placement guides."""
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        pages_text: List[Dict[str, Any]] = []
        all_suggestions: List[Dict[str, Any]] = []
        for idx in range(doc.page_count):
            page = doc[idx]
            txt, sugs = _extract_page_text_and_suggestions(page, idx)
            pages_text.append({"page_index": idx, "text": txt})
            all_suggestions.extend(sugs)
        return {
            "page_count": doc.page_count,
            "pages": pages_text,
            "suggestions": all_suggestions,
        }
    finally:
        doc.close()


def detect_overlapping_elements(
    pdf_bytes: bytes,
    elements: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Warn user when placed signatures/stamps/boxes overlap substantial existing document text."""
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    warnings: List[Dict[str, Any]] = []
    try:
        for el in elements:
            p_idx = int(el.get("page_index", 0))
            if p_idx < 0 or p_idx >= doc.page_count:
                continue
            if el.get("element_type") == "highlight":
                continue
            page = doc[p_idx]
            rect = page.rect
            pw = max(1.0, float(rect.width))
            ph = max(1.0, float(rect.height))
            el_box = fitz.Rect(
                rect.x0 + float(el["x_norm"]) * pw,
                rect.y0 + float(el["y_norm"]) * ph,
                rect.x0 + (float(el["x_norm"]) + float(el["width_norm"])) * pw,
                rect.y0 + (float(el["y_norm"]) + float(el["height_norm"])) * ph,
            )
            for block in page.get_text("blocks") or []:
                bx0, by0, bx1, by1, btext, _, btype = block
                if btype != 0 or len((btext or "").strip()) < 15:
                    continue
                t_rect = fitz.Rect(bx0, by0, bx1, by1)
                inter = el_box & t_rect
                if not inter.is_empty and (inter.get_area() / max(1.0, el_box.get_area())) > 0.22:
                    warnings.append(
                        {
                            "element_id": el.get("id"),
                            "page_index": p_idx,
                            "overlapped_text_preview": btext.strip()[:90],
                            "message": f"Element on page {p_idx + 1} overlaps existing text: '{btext.strip()[:50]}...'",
                        }
                    )
                    break
        return warnings
    finally:
        doc.close()
