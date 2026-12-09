# DocSeal AI Architecture

DocSeal AI is a multi-platform monorepo built for persistent, consent-gated document signing, transparent stamp extraction, and AI-assisted document analysis.

## Monorepo Components
- `backend/`: Python FastAPI REST API (`app/main.py`), SQLAlchemy 2.0 ORM (`app/models/`), Alembic migrations (`alembic/`), background worker (`app/worker_runner.py`), PyMuPDF vector PDF composer (`app/services/pdf_service.py`), CIELAB + illumination-normalized transparency extractor (`app/services/transparency_service.py`), OCR & smart placement (`app/services/ocr_service.py`), and consent-gated AI abstraction (`app/services/ai_service.py`).
- `web/`: Next.js 15 TypeScript App Router web app + PWA (`public/manifest.json`, `public/sw.js`) + Super Admin Portal (`/admin`).
- `mobile/`: Expo React Native TypeScript app for Android and iOS (`app.json`, `eas.json`) with Reanimated pinch/pan/drag gestures and SecureStore auth.

## Coordinate Canonical Model
Every placed element (`signature`, `stamp`, `text`, `date`, `initials`, `checkbox`, `highlight`, `freehand`) stores normalized coordinates `(x_norm, y_norm, width_norm, height_norm)` in `[0, 1]` relative to the visual cropped PDF page (`page.rect`), plus `rotation_deg`, `opacity`, `layer_order`, and `locked`.
This guarantees exact placement parity across web browsers, mobile viewports, zoom levels, portrait/landscape orientations, and rotated PDF pages (`0°`, `90°`, `180°`, `270°`).

## Privacy & Security Boundaries
- Private objects sit in S3/MinIO or isolated local object storage accessed only via short-lived HMAC/S3 pre-signed URLs.
- Super Admins cannot read private user documents or raw signature images unless the owner creates a time-bounded, audited `SupportAccessGrant`.
- External AI inference (Gemini / OpenAI) is blocked with `403 AI_CONSENT_REQUIRED` unless explicit user consent is granted, and document text is isolated as untrusted data.
