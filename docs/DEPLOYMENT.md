# DocSeal AI Deployment Guide

## Production Stack (Docker Compose)
1. Copy `.env.example` to `.env` and populate strong random values for `SECRET_KEY` and `FIELD_ENCRYPTION_KEY`, plus PostgreSQL/S3 credentials.
2. Start the full production stack:
   ```bash
   docker compose up -d --build
   ```
3. Verify readiness:
   - API: `http://localhost:8000/api/v1/readyz`
   - Web App: `http://localhost:3000`
   - MinIO Console: `http://localhost:9001`

## Deploying on Render.com (Blueprint)
1. Push this repository (`docseal-ai`) to GitHub or GitLab.
2. In the **Render Dashboard**, click **New + → Blueprint**, select your repository, and Render will automatically read `render.yaml` to create:
   - `docseal-db` (PostgreSQL)
   - `docseal-redis` (Redis / Key Value)
   - `docseal-api` (FastAPI Docker service with LibreOffice + Tesseract + PyMuPDF)
   - `docseal-worker` (Background worker)
   - `docseal-web` (Next.js PWA Docker service)
3. Configure your S3-compatible storage credentials (`S3_BUCKET_NAME`, `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` — e.g., Cloudflare R2 or AWS S3) and URLs (`FRONTEND_URL`, `BACKEND_URL`, `CORS_ORIGINS`, `NEXT_PUBLIC_APP_URL`) in Render's Environment settings, and copy the generated `SECRET_KEY` and `FIELD_ENCRYPTION_KEY` from `docseal-api` to `docseal-worker`.

## Optional External Integrations
- **Google Sign-In**: Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
- **Gemini / OpenAI**: Set `GEMINI_API_KEY` or `OPENAI_API_KEY` (only invoked when user consents).
- **Authorized Cryptographic eSign (PAdES / India IT Act)**: Set `ESIGN_PROVIDER`, `ESIGN_API_URL`, `ESIGN_API_KEY`, `ESIGN_ASP_ID`.

## Android & iOS Mobile Builds (`mobile/`)
- Configure EAS project in `mobile/eas.json` and run:
  - Android: `eas build --platform android --profile production`
  - iOS: `eas build --platform ios --profile production`
- Set `EXPO_PUBLIC_API_URL` to your HTTPS production API endpoint.

## Data Persistence Guarantee
Startup runs `alembic upgrade head` and idempotent reference seeding (`seed_reference_data`) without truncating or resetting existing PostgreSQL data or S3 objects.
