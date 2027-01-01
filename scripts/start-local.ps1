# Start the local wheat-yield demo stack in 3 visible PowerShell windows.
# Each window runs one service in the foreground: press Ctrl+C or close the window to stop it.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-local.ps1
[CmdletBinding()]
param(
    [string]$PythonExe = $(if ($env:WHEAT_PYTHON) { $env:WHEAT_PYTHON } else { 'D:\dev\sdk\anaconda3\python.exe' }),
    [int]$VisionPort = 8000,
    [int]$ServerPort = 3000,
    [int]$FrontendPort = 4173,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$visionDir = Join-Path $repo 'vision'
$serverDir = Join-Path $repo 'server'
$frontDir = Join-Path $repo 'frontend'

function Test-PortBusy([int]$Port) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return [bool]$conn
}

if (-not (Test-Path -LiteralPath $PythonExe)) {
    throw "Python not found: $PythonExe . Set WHEAT_PYTHON or pass -PythonExe."
}
if (-not (Test-Path -LiteralPath (Join-Path $serverDir '.env'))) {
    throw 'server\.env is missing. Copy server\.env.example to server\.env and fill in values.'
}
if (-not (Test-Path -LiteralPath (Join-Path $serverDir 'dist\index.js'))) {
    throw 'server\dist\index.js is missing. Run: cd server; npm run build'
}
if (-not (Test-Path -LiteralPath (Join-Path $frontDir 'dist\index.html'))) {
    throw 'frontend\dist\index.html is missing. Run: cd frontend; npm run build'
}
foreach ($port in @($VisionPort, $ServerPort, $FrontendPort)) {
    if (Test-PortBusy $port) {
        throw "Port $port is already in use. Run scripts\stop-local.bat first or free the port."
    }
}

$projectRoot = Split-Path -Parent $repo
$e1Default = Join-Path $projectRoot 'wheat-data\gpu120-results\results-E1-main-120\E1-main-120\runs\yolov8n_gpu_e120\weights\best.pt'
$e1Path = if ($env:WHEAT_MODEL_PATH) { $env:WHEAT_MODEL_PATH } else { $e1Default }
$seedlingPath = if ($env:WHEAT_SEEDLING_MODEL_PATH) { $env:WHEAT_SEEDLING_MODEL_PATH } else { 'D:\datasets\wheat\seedling_experiment\leaftip_cnn.pt' }
$lodgingPath = if ($env:WHEAT_LODGING_MODEL_PATH) { $env:WHEAT_LODGING_MODEL_PATH } else { 'D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt' }
$weights = @(
    @{ Name = 'E1 detection (GPU 120)'; Path = $e1Path },
    @{ Name = 'C1 seedling'; Path = $seedlingPath },
    @{ Name = 'E5 lodging'; Path = $lodgingPath }
)
foreach ($w in $weights) {
    if (-not (Test-Path -LiteralPath $w.Path)) {
        Write-Warning "$($w.Name) weight not found: $($w.Path) . The related API will return 503."
    }
}

function Start-ServiceWindow {
    param([string]$Title, [string]$WorkDir, [string]$Command)
    $body = "`$Host.UI.RawUI.WindowTitle = '$Title'; Set-Location -LiteralPath '$WorkDir'; $Command"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($body))
    Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded | Out-Null
}

Start-ServiceWindow -Title 'wheat-vision :8000 (Ctrl+C to stop)' -WorkDir $visionDir `
    -Command "& '$PythonExe' -m uvicorn wheat_vision.service:app --host 127.0.0.1 --port $VisionPort"
Start-ServiceWindow -Title 'wheat-server :3000 (Ctrl+C to stop)' -WorkDir $serverDir `
    -Command "`$env:PORT='$ServerPort'; node dist/index.js"
Start-ServiceWindow -Title 'wheat-frontend :4173 (Ctrl+C to stop)' -WorkDir $frontDir `
    -Command "node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port $FrontendPort"

Write-Host 'Started 3 visible PowerShell windows (vision, server, frontend).'
Write-Host 'Waiting for HTTP health checks (MySQL 3306 must already be running)...'
$okAll = $true
$checks = @(
    @{ Name = 'vision'; Url = "http://127.0.0.1:$VisionPort/health"; Max = 40 },
    @{ Name = 'server'; Url = "http://127.0.0.1:$ServerPort/api/health"; Max = 20 },
    @{ Name = 'frontend'; Url = "http://127.0.0.1:$FrontendPort/"; Max = 15 }
)
foreach ($c in $checks) {
    $ok = $false
    for ($i = 0; $i -lt $c.Max; $i++) {
        Start-Sleep -Seconds 1
        try {
            $resp = Invoke-WebRequest -Uri $c.Url -UseBasicParsing -TimeoutSec 3
            if ($resp.StatusCode -eq 200) { $ok = $true; break }
        } catch { }
    }
    if ($ok) { Write-Host "  OK   $($c.Name) $($c.Url)" }
    else { Write-Host "  WAIT $($c.Name) did not respond yet: $($c.Url)"; $okAll = $false }
}
if (-not $NoBrowser) {
    Start-Process "http://localhost:$FrontendPort/login"
    Write-Host "Browser opened: http://localhost:$FrontendPort/login"
}
Write-Host 'To stop all 3 services run: scripts\stop-local.bat (MySQL is left running).'
Write-Host 'Optional check: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-local.ps1'
if (-not $okAll) { exit 2 }
