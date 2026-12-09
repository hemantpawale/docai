from __future__ import annotations

import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import urlencode

import boto3
from botocore.exceptions import ClientError

from app.core.config import get_settings
from app.core.security import sign_storage_url, verify_storage_signature

logger = logging.getLogger(__name__)


class StorageService:
    """Private object storage abstraction supporting AWS S3/MinIO and local encrypted-ready disk storage."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self.backend = self.settings.STORAGE_BACKEND.lower()
        self._s3 = None
        if self.backend == "s3":
            self._s3 = boto3.client(
                "s3",
                endpoint_url=self.settings.S3_ENDPOINT_URL or None,
                aws_access_key_id=self.settings.S3_ACCESS_KEY_ID or None,
                aws_secret_access_key=self.settings.S3_SECRET_ACCESS_KEY or None,
                region_name=self.settings.S3_REGION,
            )
            self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        if not self._s3:
            return
        try:
            self._s3.head_bucket(Bucket=self.settings.S3_BUCKET_NAME)
        except ClientError:
            try:
                self._s3.create_bucket(Bucket=self.settings.S3_BUCKET_NAME)
            except Exception as exc:
                logger.warning("Could not auto-create S3 bucket", extra={"extra_data": {"error": str(exc)}})

    def _local_path(self, key: str) -> Path:
        safe_rel = Path(key.lstrip("/").replace("..", "_"))
        full = (self.settings.storage_root / safe_rel).resolve()
        if not str(full).startswith(str(self.settings.storage_root.resolve())):
            raise ValueError("Invalid storage object key")
        full.parent.mkdir(parents=True, exist_ok=True)
        return full

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        if self.backend == "s3" and self._s3 is not None:
            self._s3.put_object(
                Bucket=self.settings.S3_BUCKET_NAME,
                Key=key,
                Body=data,
                ContentType=content_type,
                ServerSideEncryption="AES256",
            )
            return key
        target = self._local_path(key)
        target.write_bytes(data)
        return key

    def get_bytes(self, key: str) -> bytes:
        if self.backend == "s3" and self._s3 is not None:
            resp = self._s3.get_object(Bucket=self.settings.S3_BUCKET_NAME, Key=key)
            return resp["Body"].read()
        target = self._local_path(key)
        if not target.exists():
            raise FileNotFoundError(f"Storage object missing: {key}")
        return target.read_bytes()

    def exists(self, key: str) -> bool:
        if self.backend == "s3" and self._s3 is not None:
            try:
                self._s3.head_object(Bucket=self.settings.S3_BUCKET_NAME, Key=key)
                return True
            except ClientError:
                return False
        return self._local_path(key).exists()

    def delete_object(self, key: str) -> None:
        if not key:
            return
        if self.backend == "s3" and self._s3 is not None:
            try:
                self._s3.delete_object(Bucket=self.settings.S3_BUCKET_NAME, Key=key)
            except Exception:
                pass
            return
        target = self._local_path(key)
        if target.exists():
            target.unlink()

    def generate_signed_url(
        self,
        key: str,
        expires_seconds: Optional[int] = None,
        inline: bool = True,
        filename: Optional[str] = None,
    ) -> str:
        ttl = expires_seconds or self.settings.SIGNED_URL_EXPIRE_SECONDS
        if self.backend == "s3" and self._s3 is not None:
            params: dict = {"Bucket": self.settings.S3_BUCKET_NAME, "Key": key}
            if filename:
                disp = "inline" if inline else "attachment"
                params["ResponseContentDisposition"] = f'{disp}; filename="{filename}"'
            return self._s3.generate_presigned_url("get_object", Params=params, ExpiresIn=ttl)

        expires_at = int(datetime.now(timezone.utc).timestamp()) + ttl
        sig = sign_storage_url(key, expires_at, inline=inline)
        query = {
            "key": key,
            "exp": str(expires_at),
            "inline": "1" if inline else "0",
            "sig": sig,
        }
        if filename:
            query["filename"] = filename
        return f"{self.settings.BACKEND_URL}{self.settings.API_V1_PREFIX}/storage/signed?{urlencode(query)}"

    def verify_signed_query(self, key: str, exp: int, sig: str, inline: bool) -> bool:
        return verify_storage_signature(key, exp, sig, inline=inline)


_storage_service: Optional[StorageService] = None


def get_storage_service() -> StorageService:
    global _storage_service
    if _storage_service is None:
        _storage_service = StorageService()
    return _storage_service
