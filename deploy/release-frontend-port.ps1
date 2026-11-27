param(
    [ValidateRange(1, 65535)]
    [int]$Port = 5173,
    [int]$ServerProcessId = 0
)

$ErrorActionPreference = "Stop"
$activePorts = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
if ($Port -notin $activePorts.Port) { return }

$owners = Get-NetTCPConnection -State Listen |
    Where-Object LocalPort -eq $Port |
    Select-Object -ExpandProperty OwningProcess -Unique

foreach ($ownerId in $owners) {
    if ($ownerId -eq $ServerProcessId) { continue }
    $owner = Get-Process -Id $ownerId -ErrorAction SilentlyContinue
    if ($null -eq $owner) { continue }
    Write-Host "Releasing TCP port $Port from $($owner.ProcessName) (PID $ownerId)"
    Stop-Process -InputObject $owner -Force
    if (-not $owner.WaitForExit(5000)) {
        throw "Timed out stopping PID $ownerId on TCP port $Port."
    }
}
