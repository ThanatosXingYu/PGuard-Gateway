param([int]$Port = 5173)
& (Join-Path $PSScriptRoot "../deploy/local-frontend.ps1") -Port $Port
