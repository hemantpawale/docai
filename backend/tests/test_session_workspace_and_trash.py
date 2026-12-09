from __future__ import annotations

import base64
import io

import numpy as np
import pymupdf as fitz
from PIL import Image, ImageDraw

from tests.conftest import auth_headers, register_and_login


def _make_pdf_bytes(text: str = "Session Workspace Test") -> bytes:
    pdf = fitz.open()
    page = pdf.new_page(width=595, height=842)
    page.draw_rect(fitz.Rect(40, 40, 555, 800), color=None, fill=(0.88, 0.95, 0.88))
    page.insert_text((72, 200), text, fontsize=14, color=(0.1, 0.1, 0.1))
    data = pdf.tobytes()
    pdf.close()
    return data


def _make_white_bg_signature_png() -> bytes:
    img = Image.new("RGB", (260, 90), (255, 255, 255))
    ImageDraw.Draw(img).line([(20, 65), (90, 20), (170, 70), (240, 30)], fill=(15, 45, 190), width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_transparent_preview_is_stateless(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    resp = client.post(
        "/api/v1/signatures/transparent-preview",
        files={"file": ("sig.png", _make_white_bg_signature_png(), "image/png")},
        headers=hdrs,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["alpha_verified"] is True
    assert body["data_url"].startswith("data:image/png;base64,")

    # Decode returned PNG and confirm transparent corners
    raw = base64.b64decode(body["data_url"].split(",", 1)[1])
    rgba = np.array(Image.open(io.BytesIO(raw)).convert("RGBA"))
    assert rgba[0, 0, 3] == 0

    # Confirm nothing was persisted to the user's signature library
    lib = client.get("/api/v1/signatures", headers=hdrs)
    assert lib.status_code == 200
    assert lib.json()["items"] == []


def test_session_inline_layer_serialization_and_pdf_export(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    up = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("inline_layers.pdf", _make_pdf_bytes(), "application/pdf"))],
        headers=hdrs,
    )
    assert up.status_code == 201, up.text
    doc_id = up.json()["documents"][0]["id"]

    # Create a stateless transparent PNG data URL
    prev = client.post(
        "/api/v1/signatures/transparent-preview",
        files={"file": ("sig.png", _make_white_bg_signature_png(), "image/png")},
        headers=hdrs,
    ).json()

    sync_resp = client.put(
        f"/api/v1/documents/{doc_id}/elements",
        json={
            "mark_signed": True,
            "elements": [
                {
                    "page_index": 0,
                    "asset_id": None,
                    "asset_kind": "signature",
                    "element_type": "signature",
                    "x_norm": 0.25,
                    "y_norm": 0.22,
                    "width_norm": 0.30,
                    "height_norm": 0.10,
                    "rotation_deg": 0.0,
                    "opacity": 1.0,
                    "layer_order": 1,
                    "locked": False,
                    "payload": {"image_data_url": prev["data_url"], "label": "Session Sign"},
                }
            ],
        },
        headers=hdrs,
    )
    assert sync_resp.status_code == 200, sync_resp.text
    saved_elements = sync_resp.json()["elements"]
    assert len(saved_elements) == 1
    assert saved_elements[0]["payload"]["image_data_url"].startswith("data:image/png;base64,")

    doc_after_save = client.get(f"/api/v1/documents/{doc_id}", headers=hdrs).json()
    assert doc_after_save["status"] == "signed"

    exp_resp = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={"flatten": False},
        headers=hdrs,
    )
    assert exp_resp.status_code == 200, exp_resp.text
    exp_json = exp_resp.json()
    assert exp_json["download_url"]

    dl = client.get(exp_json["download_url"], headers=hdrs)
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-")

    doc_after_export = client.get(f"/api/v1/documents/{doc_id}", headers=hdrs).json()
    assert doc_after_export["status"] == "exported"


def test_document_password_unlock_and_trash_bulk_lifecycle(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    up = client.post(
        "/api/v1/documents/upload",
        files=[
            ("files", ("protected.pdf", _make_pdf_bytes("Protected"), "application/pdf")),
            ("files", ("regular.pdf", _make_pdf_bytes("Regular"), "application/pdf")),
        ],
        data={"doc_password": "secret-pass"},
        headers=hdrs,
    )
    assert up.status_code == 201, up.text
    docs = up.json()["documents"]
    assert len(docs) == 2
    assert docs[0]["is_password_protected"] is True

    doc_id_1 = docs[0]["id"]
    doc_id_2 = docs[1]["id"]

    bad_unlock = client.post(
        f"/api/v1/documents/{doc_id_1}/unlock",
        json={"password": "wrong"},
        headers=hdrs,
    )
    assert bad_unlock.status_code == 403

    good_unlock = client.post(
        f"/api/v1/documents/{doc_id_1}/unlock",
        json={"password": "secret-pass"},
        headers=hdrs,
    )
    assert good_unlock.status_code == 200
    assert good_unlock.json()["unlocked"] is True

    # Bulk move to trash
    bulk = client.post(
        "/api/v1/documents/bulk-trash",
        json={"document_ids": [doc_id_1, doc_id_2]},
        headers=hdrs,
    )
    assert bulk.status_code == 200
    assert bulk.json()["count"] == 2

    trash_list = client.get("/api/v1/documents?trash=true", headers=hdrs).json()
    assert len(trash_list["items"]) == 2
    assert trash_list["items"][0]["days_remaining"] == 30

    # Restore one document and duplicate it
    restore = client.post(f"/api/v1/documents/{doc_id_1}/restore", headers=hdrs)
    assert restore.status_code == 200
    assert restore.json()["status"] == "restored"

    dup = client.post(f"/api/v1/documents/{doc_id_1}/duplicate", headers=hdrs)
    assert dup.status_code == 201
    assert dup.json()["title"].endswith("(Copy)")

    # Empty remaining trash
    empty = client.post("/api/v1/documents/trash/empty", headers=hdrs)
    assert empty.status_code == 200
    assert empty.json()["count"] == 1

    trash_after = client.get("/api/v1/documents?trash=true", headers=hdrs).json()
    assert trash_after["items"] == []


def test_signudoc_seal_verify_audit_certificate_and_public_signing(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    up = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("seal_contract.pdf", _make_pdf_bytes("SignuDoc Seal Contract"), "application/pdf"))],
        headers=hdrs,
    )
    assert up.status_code == 201
    doc_id = up.json()["documents"][0]["id"]

    # Create signing request with 1 accountless signer
    sr = client.post(
        "/api/v1/signing/requests",
        json={
            "document_id": doc_id,
            "title": "Sign Contract",
            "message": "Please sign",
            "signing_mode": "parallel",
            "expires_in_days": 7,
            "recipients": [
                {"name": "Jordan Lee", "email": "jordan@example.com", "order_index": 1, "permission": "sign", "can_download": True}
            ],
        },
        headers=hdrs,
    )
    assert sr.status_code == 201, sr.text
    raw_token = sr.json()["recipients"][0]["signing_token"]

    # Public accountless GET session
    pub_get = client.get(f"/api/v1/signing/public/{raw_token}")
    assert pub_get.status_code == 200
    assert pub_get.json()["recipient"]["name"] == "Jordan Lee"

    # Public accountless POST sign
    prev = client.post(
        "/api/v1/signatures/transparent-preview",
        files={"file": ("sig.png", _make_white_bg_signature_png(), "image/png")},
        headers=hdrs,
    ).json()

    pub_sign = client.post(
        f"/api/v1/signing/public/{raw_token}/sign",
        json={
            "consent_given": True,
            "signature_data_url": prev["data_url"],
            "page_index": 0,
            "x_norm": 0.3,
            "y_norm": 0.7,
            "width_norm": 0.25,
            "height_norm": 0.1,
        },
    )
    assert pub_sign.status_code == 200, pub_sign.text
    seal_sha256 = pub_sign.json()["seal_sha256"]
    assert seal_sha256 and len(seal_sha256) == 64

    # Public Verify endpoint
    v_ok = client.post("/api/v1/verify", json={"sha256_hash": seal_sha256})
    assert v_ok.status_code == 200
    assert v_ok.json()["verified"] is True
    assert v_ok.json()["document_title"] == "seal_contract"

    v_bad = client.post("/api/v1/verify", json={"sha256_hash": "0" * 64})
    assert v_bad.status_code == 200
    assert v_bad.json()["verified"] is False

    # Audit Certificate PDF
    cert = client.get(f"/api/v1/documents/{doc_id}/audit-certificate", headers=hdrs)
    assert cert.status_code == 200
    assert cert.content.startswith(b"%PDF-")
