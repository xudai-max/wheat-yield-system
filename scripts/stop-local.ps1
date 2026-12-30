# Stop the local wheat-yield demo services listening on the configured ports.
# MySQL (3306) and other apps are NOT touched.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-local.ps1
[CmdletBinding()]
param(
    [int[]]$Ports = @(8000, 3000, 4173)
)

$stopped = 0
foreach ($port in $Ports) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    $procIds = @($conns | Select-Object -ExpandProperty OwningProcess -Unique)
    foreach ($procId in $procIds) {
        if ($procId -gt 0) {
            try {
                $p = Get-Process -Id $procId -ErrorAction Stop
                Stop-Process -Id $procId -Force -ErrorAction Stop
                Write-Host "Stopped PID $procId ($($p.ProcessName)) on port $port"
                $stopped++
            } catch {
                Write-Warning "Could not stop PID $procId on port ${port}: $($_.Exception.Message)"
            }
        }
    }
}
if ($stopped -eq 0) {
    Write-Host "No listening service found on ports: $($Ports -join ', ')"
} else {
    Write-Host "Stopped $stopped process(es). MySQL (3306) is left running."
}
