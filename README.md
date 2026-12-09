# DocSeal AI

Production-ready document signing and stamping platform with single-screen PDF workspace, automatic RGBA transparent background processing, session-only signature/stamp creation, and persistent PostgreSQL/S3 storage.

## Architecture Overview

- **Web Frontend (`web/`)**: Next.js 15 (App Router, TypeScript), Tailwind CSS, React Query, Zustand, Lucide icons, PDF.js / server-rendered page previews, and Light/Dark theme support.
  - **Single-Screen Workspace**: Upload, edit, sign, stamp, save, and export all run inside one workspace under a fixed 56px top navigation bar (`DS DocSeal AI`, `Documents`, `Signatures`, `Stamps`, `Trash`) and a `<768px` mobile bottom tab bar.
  - **Session-Only Signatures & Stamps**: Signatures (`Draw`, `Type`, `Upload image`) and Stamps (`Presets`: `APPROVED`, `RECEIVED`, `PAID`, `CONFIDENTIAL`, `DRAFT`, plus custom text/shape and image upload) are processed via stateless transparent RGBA PNG extraction and stored only in memory for the active editing session—never saved to a persistent library.
  - **Non-Destructive Layers & PDF Export**: Placed elements are stored as normalized page-relative JSON (`layers` / `document_elements`) in PostgreSQL. Exporting renders transparent RGBA overlays onto the original PDF via PyMuPDF without modifying the original upload.
  - **Trash Lifecycle**: Soft-deleted documents move to Trash with a 30-day retention countdown, supporting Restore, Permanent Delete (with confirmation), Empty Trash (with confirmation), and automatic 30-day purge.

- **Backend API (`backend/`)**: Python FastAPI, SQLAlchemy 2, Alembic migrations, PyMuPDF, Pillow, OpenCV/NumPy transparency segmentation, Redis/local fallback, and local or S3-compatible object storage.

## Data Model Highlights

- `documents`: `id`, `owner_id`, `title`, `original_filename`, `mime_type`, `page_count`, `file_size_bytes`, `status` (`draft` | `signed` | `exported`), `original_storage_key`, `pdf_storage_key`, `thumbnail_key`, `password_hash` (nullable), `is_deleted`, `deleted_at`, `created_at`, `updated_at`.
- `document_pages`: `page_index`, `width_pt`, `height_pt`, `rotation`, `crop_box`, `media_box`, `thumbnail_key`.
- `document_elements`: `page_index`, `asset_id` (nullable), `asset_kind`, `element_type`, `x_norm`, `y_norm`, `width_norm`, `height_norm`, `rotation_deg`, `opacity`, `layer_order`, `locked`, `payload` (including inline `image_data_url` for session-only layers).
- `document_versions`: Immutable snapshots for every initial upload and final export.

## Local Development Setup

### Prerequisites
- Python 3.12+
- Node.js 20+
- PostgreSQL 16+ (or Docker Compose)

### 1. Database & Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt

# Set your PostgreSQL URL
$env:DATABASE_URL="postgresql+psycopg://docseal:docseal_dev_password@localhost:5433/docseal_ai"
$env:USE_LOCAL_REDIS_FALLBACK="true"
$env:STORAGE_BACKEND="local"

# Run migrations
.\.venv\Scripts\alembic.exe upgrade head

# Start FastAPI
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8010
```

### 2. Web Frontend

```powershell
cd web
npm install

$env:NEXT_PUBLIC_API_URL="/api/v1"
$env:BACKEND_INTERNAL_URL="http://127.0.0.1:8010"

npm run dev
```

Open `http://127.0.0.1:3000/documents`.

## Running Tests

### Backend (`pytest`)
```powershell
cd backend
$env:DATABASE_URL="postgresql+psycopg://docseal:docseal_dev_password@localhost:5433/docseal_ai"
.\.venv\Scripts\pytest.exe -q
```

### Web Typecheck, Build & Playwright E2E
```powershell
cd web
npm run typecheck
npx next build
$env:PLAYWRIGHT_BASE_URL="http://127.0.0.1:3010"
.\node_modules\.bin\playwright.cmd test
```
