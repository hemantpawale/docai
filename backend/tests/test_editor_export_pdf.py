from __future__ import annotations

import io

import numpy as np
import pymupdf as fitz
from PIL import Image, ImageDraw

from tests.conftest import auth_headers, register_and_login


def test_arbitrary_placement_rotation_transparency_and_rotated_pages_export(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    # Create a 3-page PDF with colored background & dark text under signature area:
    # Page 0: Portrait (595x842) with pale-green background band & dark text
    # Page 1: Landscape (842x595) with pale-amber background
    # Page 2: Portrait rotated 90 degrees with pale-blue background
    pdf = fitz.open()
    p0 = pdf.new_page(width=595, height=842)
    p0.draw_rect(fitz.Rect(40, 40, 555, 800), color=None, fill=(0.82, 0.94, 0.84))
    p0.insert_text((80, 320), "CONTRACT TEXT BEHIND SIGNATURE MUST STAY VISIBLE", fontsize=14, color=(0.1, 0.1, 0.1))

    p1 = pdf.new_page(width=842, height=595)
    p1.draw_rect(fitz.Rect(40, 40, 800, 555), color=None, fill=(0.98, 0.92, 0.78))
    p1.insert_text((80, 100), "Landscape Page Schedule", fontsize=14)

    p2 = pdf.new_page(width=595, height=842)
    p2.draw_rect(fitz.Rect(40, 40, 555, 800), color=None, fill=(0.82, 0.88, 0.98))
    p2.insert_text((80, 120), "Rotated Page Content", fontsize=14)
    p2.set_rotation(90)

    up_doc = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("colored_test.pdf", pdf.tobytes(), "application/pdf"))],
        headers=hdrs,
    )
    pdf.close()
    assert up_doc.status_code == 201
    doc_id = up_doc.json()["documents"][0]["id"]

    # Create signature (blue ink on white bg -> auto transparent) & stamp (red ring on white bg -> auto transparent)
    sig_img = Image.new("RGB", (360, 120), (255, 255, 255))
    ImageDraw.Draw(sig_img).line([(25, 85), (140, 25), (260, 95), (335, 40)], fill=(15, 50, 200), width=8)
    sbuf = io.BytesIO()
    sig_img.save(sbuf, format="JPEG")
    sig = client.post(
        "/api/v1/signatures/upload",
        files={"file": ("sig.jpg", sbuf.getvalue(), "image/jpeg")},
        data={"name": "Exec Sig", "authorized_confirmed": "true"},
        headers=hdrs,
    ).json()

    stp_img = Image.new("RGB", (240, 240), (255, 255, 255))
    ImageDraw.Draw(stp_img).ellipse([(20, 20), (220, 220)], outline=(200, 20, 20), width=10)
    stbuf = io.BytesIO()
    stp_img.save(stbuf, format="PNG")
    stp = client.post(
        "/api/v1/stamps/upload",
        files={"file": ("stp.png", stbuf.getvalue(), "image/png")},
        data={"name": "Dept Seal", "authorized_confirmed": "true"},
        headers=hdrs,
    ).json()

    # Place signature right over the colored background + text on Page 0, rotated 22 degrees, opacity 0.85!
    # Plus stamp on Landscape Page 1 and rotated Page 2!
    elements = [
        {
            "page_index": 0,
            "asset_id": sig["id"],
            "asset_kind": "signature",
            "element_type": "signature",
            "x_norm": 0.20,
            "y_norm": 0.32,
            "width_norm": 0.32,
            "height_norm": 0.11,
            "rotation_deg": 22.0,
            "opacity": 0.85,
            "layer_order": 1,
            "locked": False,
        },
        {
            "page_index": 1,
            "asset_id": stp["id"],
            "asset_kind": "stamp",
            "element_type": "stamp",
            "x_norm": 0.65,
            "y_norm": 0.55,
            "width_norm": 0.18,
            "height_norm": 0.24,
            "rotation_deg": -15.0,
            "opacity": 0.9,
            "layer_order": 2,
            "locked": False,
        },
        {
            "page_index": 2,
            "asset_id": stp["id"],
            "asset_kind": "stamp",
            "element_type": "stamp",
            "x_norm": 0.15,
            "y_norm": 0.18,
            "width_norm": 0.14,
            "height_norm": 0.18,
            "rotation_deg": 45.0,
            "opacity": 1.0,
            "layer_order": 3,
            "locked": False,
        },
        {
            "page_index": 0,
            "element_type": "text",
            "x_norm": 0.20,
            "y_norm": 0.72,
            "width_norm": 0.30,
            "height_norm": 0.05,
            "rotation_deg": 0.0,
            "opacity": 1.0,
            "layer_order": 4,
            "payload": {"text": "Authorized By Board", "color": "#0F172A"},
        },
    ]

    # Optimistic concurrency conflict check
    bad_save = client.put(
        f"/api/v1/documents/{doc_id}/elements",
        json={"expected_optimistic_version": 999, "elements": elements},
        headers=hdrs,
    )
    assert bad_save.status_code == 409

    save_resp = client.put(
        f"/api/v1/documents/{doc_id}/elements",
        json={"expected_optimistic_version": 1, "elements": elements},
        headers=hdrs,
    )
    assert save_resp.status_code == 200
    assert save_resp.json()["optimistic_version"] == 2

    # Export authoritative vector PDF
    exp_resp = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={"flattened": False, "export_format": "pdf"},
        headers=hdrs,
    )
    assert exp_resp.status_code == 200
    version_id = exp_resp.json()["version_id"]

    pdf_out = client.get(f"/api/v1/documents/{doc_id}/download?version_id={version_id}", headers=hdrs).content
    out_doc = fitz.open(stream=pdf_out, filetype="pdf")
    try:
        assert out_doc.page_count == 3
        # 1. Selectable original & added vector text preserved
        p0_text = out_doc[0].get_text("text")
        assert "CONTRACT TEXT BEHIND SIGNATURE" in p0_text
        assert "Authorized By Board" in p0_text

        # 2. Verify NO opaque white box on Page 0 colored background inside signature bounding box!
        pix0 = out_doc[0].get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
        arr0 = np.frombuffer(pix0.samples, dtype=np.uint8).reshape(pix0.height, pix0.width, pix0.n)[:, :, :3]
        bx0 = int(0.21 * pix0.width)
        by0 = int(0.33 * pix0.height)
        bx1 = int(0.51 * pix0.width)
        by1 = int(0.42 * pix0.height)
        roi = arr0[by0:by1, bx0:bx1]
        # Pure white (R>248 & G>248 & B>248) pixels inside the signature box must be ~0 because background is pale green (209, 240, 214)!
        white_fraction = float(np.mean((roi[:, :, 0] > 248) & (roi[:, :, 1] > 248) & (roi[:, :, 2] > 248)))
        assert white_fraction < 0.01, f"Detected opaque white rectangle inside exported signature ROI: {white_fraction}"
        # Green background & blue ink strokes both present!
        assert np.any((roi[:, :, 1] > roi[:, :, 0] + 15) & (roi[:, :, 1] > 210))  # pale green background visible
        assert np.any(roi[:, :, 2] > roi[:, :, 0] + 40)  # blue signature ink visible

        # 3. Verify Page 1 landscape stamp placement (red pixels present around (0.65..0.83, 0.55..0.79) and NOT at (0.1, 0.1))
        pix1 = out_doc[1].get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
        arr1 = np.frombuffer(pix1.samples, dtype=np.uint8).reshape(pix1.height, pix1.width, pix1.n)[:, :, :3]
        stamp_roi = arr1[int(0.54 * pix1.height) : int(0.80 * pix1.height), int(0.64 * pix1.width) : int(0.84 * pix1.width)]
        assert np.any(stamp_roi[:, :, 0] > stamp_roi[:, :, 2] + 80)

        # 4. Verify Page 2 (90-degree rotated page) stamp rendered at exact visual top-left region!
        pix2 = out_doc[2].get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
        arr2 = np.frombuffer(pix2.samples, dtype=np.uint8).reshape(pix2.height, pix2.width, pix2.n)[:, :, :3]
        rot_roi = arr2[int(0.15 * pix2.height) : int(0.40 * pix2.height), int(0.12 * pix2.width) : int(0.32 * pix2.width)]
        assert np.any(rot_roi[:, :, 0] > rot_roi[:, :, 2] + 80)
    finally:
        out_doc.close()

    # Check version history & restore
    detail = client.get(f"/api/v1/documents/{doc_id}", headers=hdrs).json()
    assert len(detail["versions"]) >= 2
    v1_id = [v["id"] for v in detail["versions"] if v["version_number"] == 1][0]
    assert client.post(f"/api/v1/documents/{doc_id}/versions/{v1_id}/restore", headers=hdrs).status_code == 200
    assert len(client.get(f"/api/v1/documents/{doc_id}/elements", headers=hdrs).json()["elements"]) == 0
