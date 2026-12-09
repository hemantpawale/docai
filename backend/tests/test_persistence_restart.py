from __future__ import annotations

import pymupdf as fitz
from fastapi.testclient import TestClient

from app.core.database import SessionLocal, engine
from app.core.redis_client import reset_redis_client
from app.main import app
from app.services.seed_service import seed_reference_data
from tests.conftest import auth_headers, register_and_login


def test_data_persists_across_logout_login_seed_and_engine_reset(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    pdf = fitz.open()
    pdf.new_page().insert_text((72, 72), "Persistent Deed")
    doc_id = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("deed.pdf", pdf.tobytes(), "application/pdf"))],
        headers=hdrs,
    ).json()["documents"][0]["id"]
    pdf.close()

    sig = client.post(
        "/api/v1/signatures/type",
        json={"name": "Persistent Sig", "typed_text": "P. Deshmukh", "authorized_confirmed": True},
        headers=hdrs,
    ).json()

    client.put(
        f"/api/v1/documents/{doc_id}/elements",
        json={
            "expected_optimistic_version": 1,
            "elements": [
                {
                    "page_index": 0,
                    "asset_id": sig["id"],
                    "asset_kind": "signature",
                    "element_type": "signature",
                    "x_norm": 0.42,
                    "y_norm": 0.61,
                    "width_norm": 0.25,
                    "height_norm": 0.08,
                }
            ],
        },
        headers=hdrs,
    )

    # Logout, dispose DB pool, reset Redis, rerun idempotent startup seed (simulates backend restart/redeploy)
    client.post("/api/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]})
    engine.dispose()
    reset_redis_client()
    with SessionLocal() as db:
        seed_reference_data(db)

    # Re-authenticate in a fresh TestClient session and verify everything persists intact!
    with TestClient(app) as fresh_client:
        login = fresh_client.post("/api/v1/auth/login", json={"email": tokens["email"], "password": tokens["password"]}).json()
        fhdrs = auth_headers(login)
        doc = fresh_client.get(f"/api/v1/documents/{doc_id}", headers=fhdrs).json()
        assert doc["title"] == "deed"
        assert len(doc["elements"]) == 1
        assert abs(doc["elements"][0]["x_norm"] - 0.42) < 1e-6
        assert abs(doc["elements"][0]["y_norm"] - 0.61) < 1e-6
