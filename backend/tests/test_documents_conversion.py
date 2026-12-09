from __future__ import annotations

import io

import pymupdf as fitz
from docx import Document as DocxDocument
from PIL import Image

from tests.conftest import auth_headers, register_and_login


def test_multipage_pdf_docx_image_trash_and_security(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    # 1. Multi-page PDF with portrait, landscape, and 90-deg rotated page
    pdf = fitz.open()
    p0 = pdf.new_page(width=595, height=842)
    p0.insert_text((72, 100), "Page 1 Portrait Contract")
    p1 = pdf.new_page(width=842, height=595)
    p1.insert_text((72, 100), "Page 2 Landscape Schedule")
    p2 = pdf.new_page(width=595, height=842)
    p2.insert_text((72, 100), "Page 3 Rotated Page")
    p2.set_rotation(90)
    pdf_bytes = pdf.tobytes()
    pdf.close()

    r1 = client.post("/api/v1/documents/upload", files=[("files", ("multi.pdf", pdf_bytes, "application/pdf"))], headers=hdrs)
    assert r1.status_code == 201
    doc1 = r1.json()["documents"][0]
    assert doc1["page_count"] == 3

    # Search inside document
    sr = client.get(f"/api/v1/documents/{doc1['id']}/search?q=Landscape", headers=hdrs)
    assert sr.status_code == 200
    assert sr.json()["matches"][0]["page_index"] == 1

    # 2. DOCX upload -> PDF conversion while keeping original DOCX
    docx = DocxDocument()
    docx.add_heading("Master Services Agreement", level=1)
    docx.add_paragraph("This agreement is entered between Acme Corp and DocSeal Labs.")
    tbl = docx.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Party"
    tbl.cell(0, 1).text = "Signatory"
    tbl.cell(1, 0).text = "Client"
    tbl.cell(1, 1).text = "Authorized Signatory"
    dbuf = io.BytesIO()
    docx.save(dbuf)

    r2 = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("agreement.docx", dbuf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))],
        headers=hdrs,
    )
    assert r2.status_code == 201
    doc2 = r2.json()["documents"][0]
    assert doc2["page_count"] >= 1
    assert "wordprocessingml" in doc2["original_mime_type"]

    # Verify DOCX search finds converted selectable PDF text!
    sr2 = client.get(f"/api/v1/documents/{doc2['id']}/search?q=Master Services Agreement", headers=hdrs)
    assert sr2.status_code == 200
    assert len(sr2.json()["matches"]) >= 1

    # 3. Multi-frame TIFF image upload
    img1 = Image.new("RGB", (600, 800), (245, 248, 255))
    img2 = Image.new("RGB", (800, 600), (255, 248, 240))
    tbuf = io.BytesIO()
    img1.save(tbuf, format="TIFF", save_all=True, append_images=[img2])
    r3 = client.post("/api/v1/documents/upload", files=[("files", ("scan.tiff", tbuf.getvalue(), "image/tiff"))], headers=hdrs)
    assert r3.status_code == 201
    assert r3.json()["documents"][0]["page_count"] == 2

    # 4. Password-protected PDF handling
    enc_pdf = fitz.open()
    ep = enc_pdf.new_page()
    ep.insert_text((72, 100), "Protected Salary Slip")
    enc_bytes = enc_pdf.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, user_pw="secret123", owner_pw="owner123")
    enc_pdf.close()

    fail_enc = client.post("/api/v1/documents/upload", files=[("files", ("locked.pdf", enc_bytes, "application/pdf"))], headers=hdrs)
    assert fail_enc.status_code == 422
    assert fail_enc.json()["error"]["code"] == "PDF_PASSWORD_REQUIRED"

    ok_enc = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("locked.pdf", enc_bytes, "application/pdf"))],
        data={"pdf_password": "secret123"},
        headers=hdrs,
    )
    assert ok_enc.status_code == 201

    # 5. Malware EICAR scan rejection
    mal = b"%PDF-1.4\n" + b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
    bad = client.post("/api/v1/documents/upload", files=[("files", ("bad.pdf", mal, "application/pdf"))], headers=hdrs)
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "MALWARE_DETECTED"

    # 6. Digital signature warning detection
    dsig_pdf = b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n/FT /Sig /ByteRange [0 10 20 30]\n" + pdf_bytes[8:]
    # Build valid PDF with /ByteRange marker appended inside metadata/object cleanly
    sdoc = fitz.open()
    sp = sdoc.new_page()
    sp.insert_text((72, 72), "Digitally Signed Tax Filing")
    raw_sp = sdoc.tobytes()
    sdoc.close()
    # Inject valid widget signature via PyMuPDF
    sdoc2 = fitz.open(stream=raw_sp, filetype="pdf")
    w = fitz.Widget()
    w.field_type = fitz.PDF_WIDGET_TYPE_SIGNATURE
    w.field_name = "DigitalSig1"
    w.rect = fitz.Rect(72, 200, 220, 260)
    sdoc2[0].add_widget(w)
    sig_pdf_bytes = sdoc2.tobytes() + b"\n% /FT /Sig /ByteRange [0 1 2 3]\n"
    sdoc2.close()

    r_sig = client.post("/api/v1/documents/upload", files=[("files", ("signed_dsc.pdf", sig_pdf_bytes, "application/pdf"))], headers=hdrs)
    assert r_sig.status_code == 201
    dsig_doc = r_sig.json()["documents"][0]
    assert dsig_doc["has_digital_signature"] is True

    exp_warn = client.post(f"/api/v1/documents/{dsig_doc['id']}/export", json={"flattened": False}, headers=hdrs)
    assert exp_warn.status_code == 409
    assert exp_warn.json()["error"]["code"] == "DIGITAL_SIGNATURE_WARNING"

    # 7. Trash & recovery
    assert client.delete(f"/api/v1/documents/{doc1['id']}", headers=hdrs).status_code == 200
    trash_list = client.get("/api/v1/documents?trash=true", headers=hdrs).json()["items"]
    assert any(d["id"] == doc1["id"] for d in trash_list)
    assert client.post(f"/api/v1/documents/{doc1['id']}/restore", headers=hdrs).status_code == 200
    active_list = client.get("/api/v1/documents?trash=false", headers=hdrs).json()["items"]
    assert any(d["id"] == doc1["id"] for d in active_list)
