param(
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "temp/logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$backendScript = Join-Path $PSScriptRoot "local-backend.ps1"
$frontendScript = Join-Path $PSScriptRoot "local-frontend.ps1"

$backend = Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $backendScript,
    "-Port", $BackendPort
) -WorkingDirectory $root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir "backend-$BackendPort.out.log") `
    -RedirectStandardError (Join-Path $logDir "backend-$BackendPort.err.log")

$env:PGUARD_DEV_GATEWAY = "http://127.0.0.1:$BackendPort"
$frontend = Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $frontendScript,
    "-Port", $FrontendPort
) -WorkingDirectory $root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir "frontend-$FrontendPort.out.log") `
    -RedirectStandardError (Join-Path $logDir "frontend-$FrontendPort.err.log")

Write-Host "Gateway: http://127.0.0.1:$BackendPort"
Write-Host "Console: http://127.0.0.1:$FrontendPort"
Write-Host "Backend PID: $($backend.Id); Frontend PID: $($frontend.Id)"
