# DocSeal AI Production Readiness Checklist

- [x] Monorepo architecture (`backend/`, `web/`, `mobile/`, `docs/`, `.github/workflows/ci.yml`)
- [x] PostgreSQL 21+ relational tables + Alembic migration (`0001_initial_schema`)
- [x] Non-destructive startup & deployment (`seed_reference_data` only inserts missing reference rows)
- [x] Argon2id password hashing, short-lived JWT access tokens, rotating refresh tokens with reuse detection, optional TOTP 2FA
- [x] Private object storage (S3/MinIO + local HMAC-signed expiring URLs)
- [x] Automatic transparent background removal + RGBA alpha validation + low-confidence manual workbench
- [x] Unrestricted normalized coordinate document editor + authoritative PyMuPDF vector-preserving PDF export
- [x] Multi-language (EN/HI/MR) OCR placement detection + consent-gated AI assistant + prompt-injection guards
- [x] Super Admin Portal with strict private-asset isolation & audited SupportAccessGrant mechanism
- [x] Native-quality Expo React Native Android & iOS source, gesture isolation, and build configuration
- [x] Automated backend Pytest suite, Playwright web E2E + 6-viewport checks, and Jest mobile tests
