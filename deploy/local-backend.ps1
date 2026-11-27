param(
    [int]$Port = 8000,
    [string]$Bind = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $root "temp/.venv"
$python = Join-Path $venv "Scripts/python.exe"
$logDir = Join-Path $root "temp/logs"

if (-not (Test-Path $python)) {
    Write-Host "Creating Python environment in temp/.venv"
    python -m venv $venv
}

& $python -c "import cryptography.fernet, fastapi, httpx, uvicorn, pydantic, yaml" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Installing gateway dependencies into temp/.venv"
    & $python -m pip install -e ($root + "[dev]")
}

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Write-Host "Starting PGuard Gateway on http://${Bind}:$Port"
Push-Location $root
try {
    & $python -m uvicorn app.main:app --app-dir backend --host $Bind --port $Port
} finally {
    Pop-Location
}
