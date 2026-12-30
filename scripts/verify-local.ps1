# Verify that the local wheat-yield demo stack is up and model metadata is readable.
# Exit code 0 = all checks passed; 1 = at least one check failed.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-local.ps1
[CmdletBinding()]
param(
    [int]$VisionPort = 8000,
    [int]$ServerPort = 3000,
    [int]$FrontendPort = 4173
)

$script:passed = 0
$script:failed = 0

function Check-Step {
    param([string]$Name, [scriptblock]$Body)
    try {
        $detail = & $Body
        $script:passed++
        Write-Host ("PASS  {0}  {1}" -f $Name, $detail)
    } catch {
        $script:failed++
        Write-Host ("FAIL  {0}  {1}" -f $Name, $_.Exception.Message)
    }
}

Check-Step 'vision /health' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$VisionPort/health" -TimeoutSec 5
    if ($r.status -ne 'ok') { throw "status=$($r.status)" }
    "status=ok service=$($r.service)"
}
Check-Step 'vision E1 model' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$VisionPort/api/v1/model" -TimeoutSec 15
    if (-not $r.exists) { throw 'weight missing' }
    if ($r.matches_expected -eq $false) { throw 'sha256 does not match expected E1 weight' }
    "exists=true size=$($r.size_bytes) sha256=$($r.sha256.Substring(0, 12))..."
}
Check-Step 'vision C1 seedling model' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$VisionPort/api/v1/seedling/model" -TimeoutSec 15
    if (-not $r.exists) { throw 'weight missing' }
    "exists=true size=$($r.size_bytes) version=$($r.model_version)"
}
Check-Step 'vision E5 lodging model' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$VisionPort/api/v1/lodging/model" -TimeoutSec 15
    if (-not $r.exists) { throw 'weight missing' }
    "exists=true size=$($r.size_bytes) grid=$($r.grid_rows)x$($r.grid_cols) version=$($r.model_version)"
}
Check-Step 'server /api/health' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$ServerPort/api/health" -TimeoutSec 5
    if ($r.status -ne 'ok') { throw "status=$($r.status)" }
    "status=ok"
}
Check-Step 'server /api/varieties' {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$ServerPort/api/varieties" -TimeoutSec 5
    $items = if ($r -is [array]) { $r } elseif ($r.PSObject.Properties.Name -contains 'varieties') { $r.varieties } else { @() }
    if ($items.Count -lt 1) { throw 'no varieties returned' }
    "varieties=$($items.Count)"
}
Check-Step 'server protected route returns 401' {
    try {
        Invoke-WebRequest -Uri "http://127.0.0.1:$ServerPort/api/plots" -UseBasicParsing -TimeoutSec 5 | Out-Null
        throw 'expected 401 but request succeeded'
    } catch {
        $code = $_.Exception.Response.StatusCode.value__
        if ($code -ne 401) { throw "expected 401 but got $code" }
    }
    'GET /api/plots -> 401 without token'
}
Check-Step 'frontend preview' {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$FrontendPort/" -UseBasicParsing -TimeoutSec 5
    if ($r.StatusCode -ne 200) { throw "HTTP $($r.StatusCode)" }
    if ($r.Content -notmatch 'assets/index-') { throw 'unexpected index.html' }
    "HTTP 200 built assets present"
}

Write-Host ''
Write-Host ("RESULT: {0} passed, {1} failed" -f $script:passed, $script:failed)
if ($script:failed -gt 0) { exit 1 }
