# DocSeal AI REST API Reference

Interactive OpenAPI documentation is served automatically at `/api/v1/docs` and `/api/v1/openapi.json`.

## Key Endpoints (`/api/v1`)
- **Health**: `GET /healthz`, `GET /readyz`
- **Auth & Account**: `POST /auth/register`, `POST /auth/login`, `POST /auth/google`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/verify-email`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `GET /auth/me`, `PATCH /auth/me`, `POST /auth/2fa/setup`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable`, `DELETE /auth/account`
- **Documents**: `GET /documents/dashboard`, `GET /documents`, `POST /documents/upload`, `GET /documents/{id}`, `PATCH /documents/{id}`, `DELETE /documents/{id}`, `POST /documents/{id}/restore`, `DELETE /documents/{id}/permanent`, `GET /documents/{id}/search`, `POST /documents/{id}/export`, `GET /documents/{id}/download`, `POST /documents/{id}/versions/{vid}/restore`
- **Editor Elements**: `GET /documents/{id}/elements`, `PUT /documents/{id}/elements`
- **Signatures & Stamps**: `GET /signatures`, `POST /signatures/upload`, `POST /signatures/draw`, `POST /signatures/type`, `POST /signatures/{id}/reprocess`, `POST /signatures/{id}/approve`, `GET /stamps`, `POST /stamps/upload`, `POST /stamps/{id}/reprocess`, `POST /stamps/{id}/approve`
- **AI & OCR**: `GET /ai/capabilities`, `POST /ai/documents/{id}/analyze`, `GET /ai/jobs/{job_id}`
- **Sharing & Signing**: `GET /signing/capabilities`, `GET /signing/requests`, `POST /signing/requests`, `GET /signing/by-token/{token}`, `POST /signing/by-token/{token}/sign`, `GET /shares/received`, `POST /shares/documents/{id}`, `DELETE /shares/{id}`
- **Admin Portal**: `GET /admin/overview`, `GET /admin/users`, `PATCH /admin/users/{id}`, `GET /admin/jobs`, `POST /admin/jobs/{kind}/{id}/retry`, `GET /admin/audit-logs`, `GET /admin/configs`, `PUT /admin/configs/{key}`, `GET /admin/tickets`, `PATCH /admin/tickets/{id}`

All errors conform to:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation",
    "requestId": "uuid"
  }
}
```
