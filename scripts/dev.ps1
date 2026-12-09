# Start DocSeal AI local development stack (PostgreSQL 18 + FastAPI on 8010 + Next.js on 3000)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$pgBin = "C:\Program Files\PostgreSQL\18\bin"
$pgData = Join-Path $root ".local\pgdata"

if (!(Test-Path "$pgData\PG_VERSION")) {
    & "$pgBin\initdb.exe" -D $pgData -U docseal -A trust -E UTF8
}

$pgRunning = Get-NetTCPConnection -LocalPort 5433 -State Listen -ErrorAction SilentlyContinue
if (-not $pgRunning) {
    Write-Host "Starting PostgreSQL 18 on port 5433..."
    Start-Process -FilePath "$pgBin\postgres.exe" -ArgumentList "-D `"$pgData`" -p 5433 -k `"$root\.local`"" -WindowStyle Minimized
    Start-Sleep -Seconds 2
} else {
    Write-Host "PostgreSQL 18 already running on port 5433."
}

$env:DATABASE_URL = "postgresql+psycopg://docseal:docseal_dev_password@localhost:5433/docseal_ai"
$env:USE_LOCAL_REDIS_FALLBACK = "true"
$env:BACKEND_URL = "http://localhost:8010"
$env:FRONTEND_URL = "http://localhost:3000"
$env:CORS_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8081"
$env:BACKEND_INTERNAL_URL = "http://127.0.0.1:8010"
$env:NEXT_PUBLIC_API_URL = "/api/v1"

$apiRunning = Get-NetTCPConnection -LocalPort 8010 -State Listen -ErrorAction SilentlyContinue
if (-not $apiRunning) {
    Write-Host "Starting FastAPI backend on http://127.0.0.1:8010..."
    Start-Process -FilePath "$root\backend\.venv\Scripts\uvicorn.exe" -ArgumentList "app.main:app --host 127.0.0.1 --port 8010" -WorkingDirectory "$root\backend"
    Start-Sleep -Seconds 2
} else {
    Write-Host "FastAPI backend already running on port 8010."
}

$webRunning = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
if (-not $webRunning) {
    Write-Host "Starting Next.js web app on http://localhost:3000..."
    Start-Process -FilePath "npm.cmd" -ArgumentList "run dev" -WorkingDirectory "$root\web"
} else {
    Write-Host "Next.js web app already running on port 3000."
}

Write-Host ""
Write-Host "DocSeal AI is ready:"
Write-Host "  Sign In:     http://localhost:3000/login"
Write-Host "  Register:    http://localhost:3000/register"
Write-Host "  API Docs:    http://127.0.0.1:8010/api/v1/docs"
Write-Host "  Super Admin: http://localhost:3000/admin"
