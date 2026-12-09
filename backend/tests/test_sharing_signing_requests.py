from __future__ import annotations

import pymupdf as fitz

from tests.conftest import auth_headers, register_and_login


def test_sequential_signing_consent_and_share_revocation(client):
    owner = register_and_login(client)
    signer1 = register_and_login(client)
    signer2 = register_and_login(client)

    pdf = fitz.open()
    pdf.new_page().insert_text((72, 100), "Board Resolution")
    doc_id = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("resolution.pdf", pdf.tobytes(), "application/pdf"))],
        headers=auth_headers(owner),
    ).json()["documents"][0]["id"]
    pdf.close()

    # Share link creation, resolution, revocation
    sh = client.post(
        f"/api/v1/shares/documents/{doc_id}",
        json={"recipient_email": signer1["email"], "permission": "view", "can_download": False},
        headers=auth_headers(owner),
    )
    assert sh.status_code == 201
    share_token = sh.json()["share_token"]
    share_id = sh.json()["share_id"]
    assert client.get(f"/api/v1/shares/public/{share_token}").status_code == 200
    assert client.delete(f"/api/v1/shares/{share_id}", headers=auth_headers(owner)).status_code == 200
    assert client.get(f"/api/v1/shares/public/{share_token}").status_code == 404

    # Sequential signing request
    sr = client.post(
        "/api/v1/signing/requests",
        json={
            "document_id": doc_id,
            "title": "Sign Board Resolution",
            "signing_mode": "sequential",
            "recipients": [
                {"email": signer1["email"], "name": "Director 1", "order_index": 1},
                {"email": signer2["email"], "name": "Director 2", "order_index": 2},
            ],
        },
        headers=auth_headers(owner),
    )
    assert sr.status_code == 201
    recs = sr.json()["recipients"]
    tok1 = recs[0]["signing_token"]
    tok2 = recs[1]["signing_token"]

    # Signer 2 cannot sign before Signer 1
    early_s2 = client.post(
        f"/api/v1/signing/by-token/{tok2}/sign",
        json={"consent_confirmed": True},
        headers=auth_headers(signer2),
    )
    assert early_s2.status_code == 409

    # Signer 1 must provide explicit consent
    no_consent = client.post(
        f"/api/v1/signing/by-token/{tok1}/sign",
        json={"consent_confirmed": False},
        headers=auth_headers(signer1),
    )
    assert no_consent.status_code == 422

    # Signer 1 signs with consent -> Signer 2 can now sign -> Document completes!
    ok1 = client.post(
        f"/api/v1/signing/by-token/{tok1}/sign",
        json={"consent_confirmed": True},
        headers=auth_headers(signer1),
    )
    assert ok1.status_code == 200
    assert ok1.json()["request_status"] == "in_progress"

    ok2 = client.post(
        f"/api/v1/signing/by-token/{tok2}/sign",
        json={"consent_confirmed": True},
        headers=auth_headers(signer2),
    )
    assert ok2.status_code == 200
    assert ok2.json()["request_status"] == "completed"
