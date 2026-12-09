from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+psycopg://docseal:docseal_dev_password@localhost:5433/docseal_ai",
)
os.environ.setdefault("USE_LOCAL_REDIS_FALLBACK", "true")
os.environ.setdefault("STORAGE_BACKEND", "local")

from app.main import app  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.services.seed_service import seed_reference_data  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def ensure_seed():
    with SessionLocal() as db:
        seed_reference_data(db)


@pytest.fixture()
def client() -> TestClient:
    with TestClient(app) as c:
        yield c


def register_and_login(client: TestClient, *, role_account_type: str = "individual") -> dict:
    email = f"user_{uuid.uuid4().hex[:10]}@example.com"
    password = "StrongPassword#2026"
    resp = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": password,
            "full_name": "Test Signer",
            "account_type": role_account_type,
        },
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    data["email"] = email
    data["password"] = password
    return data


def auth_headers(tokens: dict) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}
