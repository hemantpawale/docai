from __future__ import annotations

import pyotp

from app.core.database import SessionLocal
from app.models import User
from tests.conftest import auth_headers, register_and_login


def test_register_verify_login_refresh_and_logout_all(client):
    tokens = register_and_login(client)
    verify_tok = tokens["dev_verification_token"]

    # Verify email
    v_resp = client.post("/api/v1/auth/verify-email", json={"token": verify_tok})
    assert v_resp.status_code == 200
    assert v_resp.json()["email_verified"] is True

    # Refresh token rotation
    r_resp = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert r_resp.status_code == 200
    rotated = r_resp.json()
    assert rotated["access_token"] != tokens["access_token"]
    assert rotated["refresh_token"] != tokens["refresh_token"]

    # Reusing old refresh token triggers reuse detection & revokes active sessions
    reuse_resp = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert reuse_resp.status_code == 401

    me_after_reuse = client.get("/api/v1/auth/me", headers=auth_headers(rotated))
    assert me_after_reuse.status_code == 401

    # Fresh login works
    login_resp = client.post("/api/v1/auth/login", json={"email": tokens["email"], "password": tokens["password"]})
    assert login_resp.status_code == 200
    fresh = login_resp.json()

    # Setup & enable 2FA
    s2 = client.post("/api/v1/auth/2fa/setup", headers=auth_headers(fresh))
    assert s2.status_code == 200
    secret = s2.json()["secret"]
    code = pyotp.TOTP(secret).now()
    e2 = client.post("/api/v1/auth/2fa/enable", json={"code": code}, headers=auth_headers(fresh))
    assert e2.status_code == 200

    # Login without 2FA fails, with 2FA succeeds
    no_2fa = client.post("/api/v1/auth/login", json={"email": tokens["email"], "password": tokens["password"]})
    assert no_2fa.status_code == 401
    with_2fa = client.post(
        "/api/v1/auth/login",
        json={"email": tokens["email"], "password": tokens["password"], "totp_code": pyotp.TOTP(secret).now()},
    )
    assert with_2fa.status_code == 200

    # Logout all devices
    la = client.post("/api/v1/auth/logout-all", headers=auth_headers(with_2fa.json()))
    assert la.status_code == 200
    assert client.get("/api/v1/auth/me", headers=auth_headers(with_2fa.json())).status_code == 401


def test_rbac_and_super_admin_privacy_isolation(client):
    owner = register_and_login(client)
    other = register_and_login(client)

    # Non-admin blocked from admin endpoints
    assert client.get("/api/v1/admin/overview", headers=auth_headers(owner)).status_code == 403

    # Upload a private doc as owner
    import pymupdf as fitz

    pdf = fitz.open()
    p = pdf.new_page()
    p.insert_text((72, 72), "Confidential Agreement")
    pdf_bytes = pdf.tobytes()
    pdf.close()

    up = client.post(
        "/api/v1/documents/upload",
        files=[("files", ("secret.pdf", pdf_bytes, "application/pdf"))],
        headers=auth_headers(owner),
    )
    assert up.status_code == 201
    doc_id = up.json()["documents"][0]["id"]

    # Unauthorized user cannot access private document
    assert client.get(f"/api/v1/documents/{doc_id}", headers=auth_headers(other)).status_code == 403

    # Promote `other` to super_admin in DB: still MUST NOT access private document without explicit SupportAccessGrant!
    with SessionLocal() as db:
        u = db.get(User, other["user"]["id"])
        u.role = "super_admin"
        db.commit()

    # Super admin can see platform metrics...
    assert client.get("/api/v1/admin/overview", headers=auth_headers(other)).status_code == 200
    # ...but is BLOCKED from owner's private document without SupportAccessGrant!
    assert client.get(f"/api/v1/documents/{doc_id}", headers=auth_headers(other)).status_code == 403

    # Owner grants explicit time-bounded support access
    grant = client.post(
        "/api/v1/support/access-grants",
        json={"document_id": doc_id, "reason": "Troubleshoot rendering", "expires_hours": 2},
        headers=auth_headers(owner),
    )
    assert grant.status_code == 201
    assert client.get(f"/api/v1/documents/{doc_id}", headers=auth_headers(other)).status_code == 200
