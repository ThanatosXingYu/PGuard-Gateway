param(
    [int]$Port = 5173,
    [string]$Bind = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $root "frontend"
Push-Location $frontend
try {
    if (-not (Test-Path "node_modules")) {
        Write-Host "Installing frontend dependencies"
        npm install --no-audit --no-fund
    }
    npm.cmd run dev -- --host $Bind --port $Port --strictPort
} finally {
    Pop-Location
}
