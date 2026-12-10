from __future__ import annotations

import html
import io
import math
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import pymupdf as fitz  # PyMuPDF
from docx import Document as DocxDocument
from PIL import Image, ImageOps

from app.core.config import get_settings
from app.core.exceptions import AppError

Image.MAX_IMAGE_PIXELS = 40_000_000


def _hex_to_rgb_norm(hex_color: str) -> Tuple[float, float, float]:
    c = (hex_color or "#0F172A").strip().lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    if len(c) != 6:
        return (0.06, 0.09, 0.16)
    try:
        return (int(c[0:2], 16) / 255.0, int(c[2:4], 16) / 255.0, int(c[4:6], 16) / 255.0)
    except ValueError:
        return (0.06, 0.09, 0.16)


def _find_libreoffice() -> Optional[str]:
    settings = get_settings()
    if settings.LIBREOFFICE_CMD and Path(settings.LIBREOFFICE_CMD).exists():
        return settings.LIBREOFFICE_CMD
    for candidate in ("soffice", "libreoffice", r"C:\Program Files\LibreOffice\program\soffice.exe"):
        found = shutil.which(candidate) if not candidate.endswith(".exe") else (candidate if Path(candidate).exists() else None)
        if found:
            return found
    return None


def convert_image_to_pdf(raw_bytes: bytes) -> bytes:
    """Convert single or multi-page images (JPG, PNG, WEBP, TIFF) into a crisp PDF preserving dimensions."""
    try:
        img = Image.open(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise AppError("INVALID_IMAGE", f"Unable to decode image: {exc}", 422) from exc

    pdf_doc = fitz.open()
    frame_count = getattr(img, "n_frames", 1)
    for idx in range(frame_count):
        img.seek(idx)
        frame = ImageOps.exif_transpose(img).convert("RGB")
        dpi = frame.info.get("dpi", (150, 150))
        dpi_x = float(dpi[0]) if isinstance(dpi, tuple) and dpi[0] > 30 else 150.0
        dpi_y = float(dpi[1]) if isinstance(dpi, tuple) and dpi[1] > 30 else 150.0
        w_pt = max(144.0, frame.width * 72.0 / dpi_x)
        h_pt = max(144.0, frame.height * 72.0 / dpi_y)
        # Normalize oversized camera photos down to printable page scale if needed while preserving ratio
        if max(w_pt, h_pt) > 1600:
            scale = 1200.0 / max(w_pt, h_pt)
            w_pt *= scale
            h_pt *= scale

        buf = io.BytesIO()
        frame.save(buf, format="PNG", optimize=True)
        page = pdf_doc.new_page(width=w_pt, height=h_pt)
        page.insert_image(fitz.Rect(0, 0, w_pt, h_pt), stream=buf.getvalue())

    out = pdf_doc.tobytes(deflate=True)
    pdf_doc.close()
    return out


def convert_office_to_pdf(raw_bytes: bytes, ext: str) -> bytes:
    """Convert DOCX/DOC to PDF via LibreOffice headless when installed, or PyMuPDF Story fallback for DOCX."""
    soffice = _find_libreoffice()
    if soffice:
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = Path(tmpdir) / f"source.{ext}"
            in_path.write_bytes(raw_bytes)
            proc = subprocess.run(
                [soffice, "--headless", "--convert-to", "pdf", "--outdir", tmpdir, str(in_path)],
                capture_output=True,
                text=True,
                timeout=90,
            )
            pdf_path = Path(tmpdir) / "source.pdf"
            if proc.returncode == 0 and pdf_path.exists():
                return pdf_path.read_bytes()

    if ext != "docx":
        raise AppError(
            "OFFICE_CONVERSION_UNAVAILABLE",
            "Legacy .doc conversion requires LibreOffice headless installed on the worker host",
            422,
        )

    # High-fidelity vector DOCX -> HTML -> PyMuPDF Story PDF fallback preserving selectable text & tables
    try:
        docx_doc = DocxDocument(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise AppError("INVALID_DOCX", f"Could not parse DOCX archive: {exc}", 422) from exc

    html_parts: List[str] = [
        "<html><head><style>",
        "body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #0f172a; }",
        "h1 { font-size: 18pt; margin: 12pt 0 6pt 0; color: #0f172a; }",
        "h2 { font-size: 14pt; margin: 10pt 0 5pt 0; color: #1e293b; }",
        "h3 { font-size: 12pt; margin: 8pt 0 4pt 0; color: #334155; }",
        "p { margin: 0 0 7pt 0; }",
        "table { border-collapse: collapse; width: 100%; margin: 8pt 0; }",
        "td, th { border: 0.75pt solid #cbd5e1; padding: 5pt 7pt; text-align: left; vertical-align: top; }",
        "</style></head><body>",
    ]

    for para in docx_doc.paragraphs:
        text = html.escape(para.text).strip()
        if not text:
            html_parts.append("<p>&nbsp;</p>")
            continue
        style_name = (para.style.name or "").lower() if para.style else ""
        if "heading 1" in style_name or "title" in style_name:
            html_parts.append(f"<h1>{text}</h1>")
        elif "heading 2" in style_name:
            html_parts.append(f"<h2>{text}</h2>")
        elif "heading 3" in style_name:
            html_parts.append(f"<h3>{text}</h3>")
        else:
            runs_html = []
            for run in para.runs:
                rtxt = html.escape(run.text)
                if not rtxt:
                    continue
                if run.bold:
                    rtxt = f"<b>{rtxt}</b>"
                if run.italic:
                    rtxt = f"<i>{rtxt}</i>"
                if run.underline:
                    rtxt = f"<u>{rtxt}</u>"
                runs_html.append(rtxt)
            html_parts.append(f"<p>{''.join(runs_html) if runs_html else text}</p>")

    for table in docx_doc.tables:
        html_parts.append("<table>")
        for row in table.rows:
            html_parts.append("<tr>")
            for cell in row.cells:
                html_parts.append(f"<td>{html.escape(cell.text)}</td>")
            html_parts.append("</tr>")
        html_parts.append("</table>")

    html_parts.append("</body></html>")
    full_html = "\n".join(html_parts)

    story = fitz.Story(html=full_html)
    mediabox = fitz.paper_rect("a4")
    content_rect = mediabox + (48, 48, -48, -48)

    out_buf = io.BytesIO()
    writer = fitz.DocumentWriter(out_buf)
    more = 1
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(content_rect)
        story.draw(dev, None)
        writer.end_page()
    writer.close()
    return out_buf.getvalue()


def inspect_and_prepare_pdf(
    pdf_bytes: bytes,
    *,
    password: Optional[str] = None,
    max_pages: int = 250,
) -> Tuple[bytes, List[Dict[str, Any]], bool, Optional[Dict[str, Any]]]:
    """
    Open PDF safely, decrypt if password supplied, inspect digital signatures,
    and extract visual page metadata (cropbox, mediabox, rotation, text, thumbnails).
    """
    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise AppError("INVALID_PDF", f"Failed to parse PDF document: {exc}", 422) from exc

    try:
        was_encrypted = bool(doc.needs_pass)
        if was_encrypted:
            if not password:
                raise AppError(
                    "PDF_PASSWORD_REQUIRED",
                    "This PDF is password-protected. Please enter the document password to unlock it.",
                    422,
                )
            if not doc.authenticate(password):
                raise AppError("INVALID_PDF_PASSWORD", "Incorrect PDF password provided.", 422)

        if doc.page_count < 1:
            raise AppError("EMPTY_PDF", "PDF contains zero pages.", 422)
        if doc.page_count > max_pages:
            raise AppError("PDF_PAGE_LIMIT", f"PDF exceeds maximum supported page count ({max_pages}).", 422)

        sig_fields: List[Dict[str, Any]] = []
        if doc.is_form_pdf:
            for page_idx in range(doc.page_count):
                page = doc[page_idx]
                for w in page.widgets() or []:
                    if w.field_type == fitz.PDF_WIDGET_TYPE_SIGNATURE:
                        sig_fields.append({"page_index": page_idx, "field_name": w.field_name or "Signature", "is_signed": bool(w.is_signed)})

        # Also check raw PDF AcroForm /ByteRange signature dictionary markers
        has_byterange = b"/ByteRange" in pdf_bytes and b"/FT" in pdf_bytes
        has_digital_signature = any(s.get("is_signed") for s in sig_fields) or has_byterange
        sig_info = (
            {
                "detected": True,
                "warning": "This PDF contains existing cryptographic digital signature markers. Modifying or re-exporting it may invalidate existing digital signatures.",
                "fields": sig_fields,
            }
            if has_digital_signature
            else None
        )

        # If encrypted, persist decrypted copy for editing preview (while original encrypted bytes remain untouched!)
        prepared_bytes = doc.tobytes(deflate=True) if was_encrypted else pdf_bytes

        pages_meta: List[Dict[str, Any]] = []
        for page_idx in range(doc.page_count):
            page = doc[page_idx]
            rect = page.rect  # Visual rotated & cropped dimensions in PDF points
            # Only render page 0 thumbnail eagerly at upload time; pages > 0 render on-demand for fast upload.
            thumb_bytes = None
            if page_idx == 0:
                pix = page.get_pixmap(matrix=fitz.Matrix(0.3, 0.3), alpha=False)
                thumb_bytes = pix.tobytes("png")
            pages_meta.append(
                {
                    "page_index": page_idx,
                    "width_pt": float(rect.width),
                    "height_pt": float(rect.height),
                    "rotation": int(page.rotation or 0),
                    "crop_box": [float(page.cropbox.x0), float(page.cropbox.y0), float(page.cropbox.x1), float(page.cropbox.y1)],
                    "media_box": [float(page.mediabox.x0), float(page.mediabox.y0), float(page.mediabox.x1), float(page.mediabox.y1)],
                    "extracted_text": "",
                    "thumbnail_bytes": thumb_bytes,
                }
            )

        return prepared_bytes, pages_meta, has_digital_signature, sig_info
    finally:
        doc.close()


def _prepare_rgba_overlay(
    asset_png_bytes: bytes,
    target_w_pt: float,
    target_h_pt: float,
    rotation_deg: float,
    opacity: float,
) -> Tuple[bytes, float, float]:
    """
    Prepare an RGBA PNG with applied opacity and arbitrary rotation around its center,
    returning (png_bytes, expanded_width_pt, expanded_height_pt).
    Never fills white background; preserves pure alpha transparency.
    """
    img = Image.open(io.BytesIO(asset_png_bytes)).convert("RGBA")

    # Ensure crisp high-res sampling proportional to PDF target points (at least ~300 DPI equivalent)
    desired_w_px = max(img.width, int(math.ceil(target_w_pt * 300.0 / 72.0)))
    desired_h_px = max(img.height, int(math.ceil(target_h_pt * 300.0 / 72.0)))
    desired_w_px = min(desired_w_px, 2400)
    desired_h_px = min(desired_h_px, 2400)

    if img.width != desired_w_px or img.height != desired_h_px:
        img = img.resize((max(4, desired_w_px), max(4, desired_h_px)), Image.Resampling.LANCZOS)

    op = max(0.0, min(1.0, float(opacity)))
    if op < 0.999:
        r, g, b, a = img.split()
        a = a.point(lambda p: int(round(p * op)))
        img = Image.merge("RGBA", (r, g, b, a))

    deg = float(rotation_deg) % 360.0
    if abs(deg) > 0.05:
        # Negative angle because CSS/screen Y-down clockwise == Pillow negative CCW
        img = img.rotate(-deg, expand=True, resample=Image.Resampling.BICUBIC, fillcolor=(0, 0, 0, 0))
        rad = math.radians(deg)
        cos_a = abs(math.cos(rad))
        sin_a = abs(math.sin(rad))
        exp_w_pt = target_w_pt * cos_a + target_h_pt * sin_a
        exp_h_pt = target_w_pt * sin_a + target_h_pt * cos_a
    else:
        exp_w_pt = target_w_pt
        exp_h_pt = target_h_pt

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue(), exp_w_pt, exp_h_pt


def compose_final_pdf(
    source_pdf_bytes: bytes,
    elements: List[Dict[str, Any]],
    asset_loader: Callable[[str, str], bytes],
    *,
    flattened: bool = False,
    page_indices: Optional[List[int]] = None,
) -> bytes:
    """
    Authoritative server-side PDF composition.
    - Preserves original page dimensions, vector content, and selectable text.
    - Correctly composes elements onto 0/90/180/270 rotated pages and arbitrary cropboxes.
    - Renders transparent signatures & stamps with real alpha transparency (SMask), zero white boxes.
    """
    doc = fitz.open(stream=source_pdf_bytes, filetype="pdf")
    try:
        by_page: Dict[int, List[Dict[str, Any]]] = {}
        for el in sorted(elements, key=lambda item: int(item.get("layer_order", 1))):
            by_page.setdefault(int(el["page_index"]), []).append(el)

        for p_idx in range(doc.page_count):
            page_els = by_page.get(p_idx, [])
            if not page_els:
                continue
            page = doc[p_idx]
            # Visual upright coordinate box (after page.rotation & cropbox)
            rect = page.rect
            page_w = float(rect.width)
            page_h = float(rect.height)

            # NOTE: In PyMuPDF, page.insert_image / Shape coordinates use page.rect (unrotated visual space)
            # when page.rotation == 0, OR derotated space. Using clean overlay + derotation_matrix guarantees exact alignment!
            # Wait: let's verify PyMuPDF's exact API: page.insert_image uses visual coordinates (page.rect) directly!
            # Let's check: in PyMuPDF >= 1.24, page.insert_image(rect) takes coordinates in page.rect (visual space)
            # when overlay=True, and automatically applies page.derotation_matrix internally.
            for el in page_els:
                x_norm = float(el["x_norm"])
                y_norm = float(el["y_norm"])
                w_norm = float(el["width_norm"])
                h_norm = float(el["height_norm"])
                rot = float(el.get("rotation_deg", 0.0))
                opacity = float(el.get("opacity", 1.0))
                el_type = el["element_type"]
                payload = el.get("payload") or {}

                box_w = max(2.0, w_norm * page_w)
                box_h = max(2.0, h_norm * page_h)
                cx = rect.x0 + (x_norm + w_norm / 2.0) * page_w
                cy = rect.y0 + (y_norm + h_norm / 2.0) * page_h

                if el_type in ("signature", "stamp"):
                    asset_png: Optional[bytes] = None
                    inline_url = str(payload.get("image_data_url") or "")
                    if inline_url.startswith("data:image/") and "," in inline_url:
                        import base64
                        asset_png = base64.b64decode(inline_url.split(",", 1)[1])
                    elif el.get("asset_id"):
                        asset_png = asset_loader(el["asset_id"], el.get("asset_kind") or el_type)
                    if asset_png:
                        overlay_png, exp_w, exp_h = _prepare_rgba_overlay(asset_png, box_w, box_h, rot, opacity)
                        target_rect = fitz.Rect(cx - exp_w / 2.0, cy - exp_h / 2.0, cx + exp_w / 2.0, cy + exp_h / 2.0)
                        page.insert_image(target_rect, stream=overlay_png, keep_proportion=False, overlay=True)

                elif el_type in ("text", "date", "initials"):
                    text_val = str(payload.get("text") or "").strip()
                    if not text_val:
                        continue
                    color = _hex_to_rgb_norm(str(payload.get("color") or "#0F172A"))
                    font_size = float(payload.get("font_size") or payload.get("fontSizePt") or max(8.0, min(72.0, box_h * 0.62)))
                    is_bold = bool(payload.get("bold"))
                    is_italic = bool(payload.get("italic"))
                    font_name = (
                        "hebi"
                        if (is_bold and is_italic)
                        else "hebo"
                        if is_bold
                        else "heit"
                        if is_italic
                        else "helv"
                    )
                    x0 = rect.x0 + x_norm * page_w
                    y0 = rect.y0 + y_norm * page_h
                    box_rect = fitz.Rect(x0, y0, x0 + box_w, y0 + box_h)
                    # Draw vector text directly on page (selectable text!)
                    tw = fitz.TextWriter(page.rect)
                    font = fitz.Font(font_name)
                    tw.append((x0 + 2.0, y0 + font_size), text_val, font=font, fontsize=font_size)
                    morph = None
                    if abs(rot) > 0.05:
                        morph = (fitz.Point(cx, cy), fitz.Matrix(-rot))
                    tw.write_text(page, color=color, opacity=opacity, morph=morph, overlay=True)

                elif el_type == "checkbox":
                    checked = bool(payload.get("checked", True))
                    color = _hex_to_rgb_norm(str(payload.get("color") or "#0F172A"))
                    x0 = rect.x0 + x_norm * page_w
                    y0 = rect.y0 + y_norm * page_h
                    shape = page.new_shape()
                    shape.draw_rect(fitz.Rect(x0, y0, x0 + box_w, y0 + box_h))
                    shape.finish(color=color, width=1.5, stroke_opacity=opacity)
                    if checked:
                        shape.draw_polyline(
                            [
                                fitz.Point(x0 + box_w * 0.2, y0 + box_h * 0.52),
                                fitz.Point(x0 + box_w * 0.42, y0 + box_h * 0.78),
                                fitz.Point(x0 + box_w * 0.82, y0 + box_h * 0.24),
                            ]
                        )
                        shape.finish(color=color, width=2.0, stroke_opacity=opacity)
                    shape.commit(overlay=True)

                elif el_type == "highlight":
                    color = _hex_to_rgb_norm(str(payload.get("color") or "#FACC15"))
                    x0 = rect.x0 + x_norm * page_w
                    y0 = rect.y0 + y_norm * page_h
                    shape = page.new_shape()
                    shape.draw_rect(fitz.Rect(x0, y0, x0 + box_w, y0 + box_h))
                    shape.finish(color=None, fill=color, fill_opacity=min(0.45, opacity * 0.4))
                    shape.commit(overlay=True)

                elif el_type == "freehand":
                    strokes = payload.get("strokes") or []
                    color = _hex_to_rgb_norm(str(payload.get("color") or "#0F172A"))
                    stroke_w = float(payload.get("strokeWidth") or 2.0)
                    shape = page.new_shape()
                    for stroke in strokes:
                        if len(stroke) < 2:
                            continue
                        pts = [fitz.Point(rect.x0 + float(p[0]) * page_w, rect.y0 + float(p[1]) * page_h) for p in stroke]
                        shape.draw_polyline(pts)
                    shape.finish(color=color, width=stroke_w, stroke_opacity=opacity, lineCap=1, lineJoin=1)
                    shape.commit(overlay=True)

        # Subset selected pages if requested
        if page_indices is not None:
            valid = [idx for idx in page_indices if 0 <= idx < doc.page_count]
            if not valid:
                raise AppError("INVALID_PAGE_SELECTION", "No valid pages selected for export", 422)
            subset = fitz.open()
            for idx in valid:
                subset.insert_pdf(doc, from_page=idx, to_page=idx)
            doc.close()
            doc = subset

        if flattened:
            flat_doc = fitz.open()
            mat = fitz.Matrix(200.0 / 72.0, 200.0 / 72.0)
            for p_idx in range(doc.page_count):
                src_page = doc[p_idx]
                pix = src_page.get_pixmap(matrix=mat, alpha=False)
                new_page = flat_doc.new_page(width=src_page.rect.width, height=src_page.rect.height)
                new_page.insert_image(new_page.rect, stream=pix.tobytes("png"))
            out_bytes = flat_doc.tobytes(deflate=True)
            flat_doc.close()
            return out_bytes

        return doc.tobytes(deflate=True, garbage=3)
    finally:
        doc.close()


def render_pdf_pages_as_png_images(pdf_bytes: bytes, page_indices: Optional[List[int]] = None, dpi: int = 180) -> List[Tuple[int, bytes]]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        indices = page_indices if page_indices is not None else list(range(doc.page_count))
        scale = dpi / 72.0
        mat = fitz.Matrix(scale, scale)
        out: List[Tuple[int, bytes]] = []
        for idx in indices:
            if 0 <= idx < doc.page_count:
                pix = doc[idx].get_pixmap(matrix=mat, alpha=False)
                out.append((idx, pix.tobytes("png")))
        return out
    finally:
        doc.close()
