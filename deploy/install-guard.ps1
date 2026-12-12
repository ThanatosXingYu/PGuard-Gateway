param(
    [string]$Proxy = "",
    [string]$PipIndexUrl = "",
    [string]$OfflineDir = "",
    [string]$TorchIndexUrl = "https://download.pytorch.org/whl/cu128"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $root "temp/guard-venv"
$python = Join-Path $venv "Scripts/python.exe"
$logDir = Join-Path $root "temp/logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $root "models/downloaded") | Out-Null

if (-not $Proxy) {
    $Proxy = $env:PGUARD_GUARD_PROXY
}
if ($Proxy) {
    $env:HTTP_PROXY = $Proxy
    $env:HTTPS_PROXY = $Proxy
}

& python -m venv $venv
if ($LASTEXITCODE -ne 0) { throw "Could not create the guard Python environment" }
& $python -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { throw "Could not upgrade pip" }

$hasNvidia = $null -ne (Get-Command nvidia-smi -ErrorAction SilentlyContinue)
if ($hasNvidia -and $TorchIndexUrl) {
    $torchCuda = (& $python -c "import torch; print(torch.version.cuda or 'cpu')" 2>$null)
    if ($LASTEXITCODE -ne 0 -or $torchCuda -eq "cpu") {
        $torchArgs = @("-m", "pip", "install", "torch>=2.8", "--index-url", $TorchIndexUrl)
        if ($torchCuda -eq "cpu") {
            $torchArgs += @("--force-reinstall", "--no-deps")
        }
        & $python @torchArgs
        if ($LASTEXITCODE -ne 0) { throw "Could not install the CUDA PyTorch build" }
    }
}

$installArgs = @("-m", "pip", "install", "-e", "$root[guard]")
if ($PipIndexUrl) {
    $installArgs += @("-i", $PipIndexUrl)
}
& $python @installArgs
if ($LASTEXITCODE -ne 0) { throw "Could not install guard dependencies" }

$modelArgs = @(
    (Join-Path $root "scripts/install_guard_model.py"),
    "--manifest", (Join-Path $root "configs/qwen3guard-model.yaml")
)
if ($OfflineDir) {
    $modelArgs += @("--offline-dir", $OfflineDir)
}
& $python @modelArgs
if ($LASTEXITCODE -ne 0) { throw "Qwen3Guard model installation or verification failed" }
Write-Host "Qwen3Guard model is installed and verified."
