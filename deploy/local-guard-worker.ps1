param(
    [int]$Port = 8010,
    [string]$Bind = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root "temp/guard-venv/Scripts/python.exe"
if (-not (Test-Path -LiteralPath $python)) {
    throw "Guard environment is not installed. Run deploy/install-guard.ps1 first."
}
$env:PGUARD_GUARD_CONFIG = Join-Path $root "configs/guard.yaml"
Push-Location $root
try {
    & $python -m uvicorn guard_worker.main:app --app-dir backend --host $Bind --port $Port
} finally {
    Pop-Location
}
