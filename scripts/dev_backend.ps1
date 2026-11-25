param([int]$Port = 8000)
& (Join-Path $PSScriptRoot "../deploy/local-backend.ps1") -Port $Port
