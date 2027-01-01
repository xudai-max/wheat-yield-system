# One-shot local initialization for wheat-yield-system (Windows PowerShell).
# Steps: check server/.env + MySQL -> prisma migrate deploy -> seed varieties ->
# seed admin -> verify 3 model weights (existence/size/SHA-256) -> idempotent demo seed.
# Safe to re-run: migrations and seeds are idempotent; existing user data is not removed.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-local.ps1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $repo 'server'

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Fail([string]$Message) {
    Write-Host ''
    Write-Host "ERROR: $Message" -ForegroundColor Red
    exit 1
}

function Read-DotEnv([string]$Path) {
    $map = @{}
    $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    foreach ($line in ($text -split "`r?`n")) {
        $trimmed = $line.Trim()
        if ($trimmed.Length -eq 0 -or $trimmed.StartsWith('#')) { continue }
        $idx = $trimmed.IndexOf('=')
        if ($idx -le 0) { continue }
        $key = $trimmed.Substring(0, $idx).Trim()
        $value = $trimmed.Substring($idx + 1).Trim()
        if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
            if ($value.Length -ge 2) { $value = $value.Substring(1, $value.Length - 2) }
        }
        $map[$key] = $value
    }
    return $map
}

function Get-EnvOrDefault([string]$Name, [string]$DefaultValue) {
    $value = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if (-not [string]::IsNullOrWhiteSpace($value)) { return $value }
    return $DefaultValue
}

# ---------- 0. Prerequisites ----------
Write-Step 'Checking local prerequisites (Node, server/.env, server/node_modules)'
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) { Fail 'node was not found in PATH. Install Node.js 22+ first.' }
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCmd) { $npmCmd = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npmCmd) { Fail 'npm was not found in PATH.' }

$envPath = Join-Path $serverDir '.env'
if (-not (Test-Path -LiteralPath $envPath)) {
    Fail "server\.env is missing. Copy server\.env.example to server\.env and fill in DATABASE_URL, JWT_SECRET, ADMIN_USERNAME, ADMIN_PASSWORD."
}
$dotenv = Read-DotEnv $envPath
foreach ($key in @('DATABASE_URL', 'JWT_SECRET', 'ADMIN_USERNAME', 'ADMIN_PASSWORD')) {
    if (-not $dotenv.ContainsKey($key) -or [string]::IsNullOrWhiteSpace($dotenv[$key])) {
        Fail "server\.env is missing required key: $key"
    }
}
if ($dotenv['DATABASE_URL'] -like '*replace-with*' -or $dotenv['JWT_SECRET'] -like '*replace-with*' -or $dotenv['ADMIN_PASSWORD'] -like '*replace-with*') {
    Fail 'server\.env still contains placeholder values (replace-with-...). Fill in real values first.'
}

$prismaCli = Join-Path $serverDir 'node_modules\prisma\build\index.js'
if (-not (Test-Path -LiteralPath $prismaCli)) {
    Fail 'server\node_modules is incomplete (prisma CLI not found). Run: cd server; npm install'
}
$packageText = [System.IO.File]::ReadAllText((Join-Path $serverDir 'package.json'), [System.Text.Encoding]::UTF8)
$packageJson = $packageText | ConvertFrom-Json
$scriptNames = @($packageJson.scripts.PSObject.Properties.Name)
foreach ($scriptName in @('seed', 'seed:admin:ensure', 'seed:demo')) {
    if ($scriptNames -notcontains $scriptName) {
        Fail "server/package.json is missing npm script: $scriptName"
    }
}

# ---------- 1. MySQL connectivity ----------
Write-Step 'Checking MySQL connectivity from DATABASE_URL'
$dbUrl = $dotenv['DATABASE_URL']
$dbMatch = [regex]::Match($dbUrl, '^mysql://[^:@/]+(?::[^@]*)?@([^/:]+)(?::(\d+))?/([^?]+)')
if (-not $dbMatch.Success) {
    Fail 'DATABASE_URL format is not mysql://user:pass@host:port/dbname'
}
$dbHost = $dbMatch.Groups[1].Value
$dbPort = if ($dbMatch.Groups[2].Success) { [int]$dbMatch.Groups[2].Value } else { 3306 }
$dbName = $dbMatch.Groups[3].Value
$tcpClient = New-Object System.Net.Sockets.TcpClient
try {
    $async = $tcpClient.BeginConnect($dbHost, $dbPort, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(3000, $false)) {
        Fail "MySQL is not reachable at ${dbHost}:${dbPort} (timeout). Start MySQL service first."
    }
    $tcpClient.EndConnect($async)
} catch {
    Fail "MySQL is not reachable at ${dbHost}:${dbPort}: $($_.Exception.Message)"
} finally {
    $tcpClient.Close()
}
Write-Host "  [OK] MySQL TCP ${dbHost}:${dbPort} reachable (database: $dbName)"

function Invoke-NpmScript([string]$ScriptName) {
    Push-Location -LiteralPath $serverDir
    try {
        & $npmCmd.Source run $ScriptName
        if ($LASTEXITCODE -ne 0) { Fail "npm run $ScriptName failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

# ---------- 2. Prisma migrate deploy + generate ----------
Write-Step 'Applying Prisma migrations (prisma migrate deploy)'
Push-Location -LiteralPath $serverDir
try {
    & $nodeCmd.Source $prismaCli migrate deploy
    if ($LASTEXITCODE -ne 0) { Fail "prisma migrate deploy failed with exit code $LASTEXITCODE" }
    Write-Host '  [OK] migrate deploy finished'
    Write-Step 'Generating Prisma client'
    & $nodeCmd.Source $prismaCli generate
    if ($LASTEXITCODE -ne 0) { Fail "prisma generate failed with exit code $LASTEXITCODE" }
    Write-Host '  [OK] Prisma client generated'
} finally {
    Pop-Location
}

# ---------- 3. Seed varieties ----------
Write-Step 'Seeding crop varieties (idempotent: npm run seed)'
Invoke-NpmScript 'seed'

# ---------- 4. Ensure admin ----------
Write-Step 'Ensuring admin account (idempotent: npm run seed:admin:ensure; keeps existing password)'
Invoke-NpmScript 'seed:admin:ensure'

# ---------- 5. Verify three model weights ----------
Write-Step 'Verifying 3 model weights (existence, size, SHA-256)'
$projectRoot = Split-Path -Parent $repo
$e1Default = Join-Path $projectRoot 'wheat-data\gpu120-results\results-E1-main-120\E1-main-120\runs\yolov8n_gpu_e120\weights\best.pt'
$weights = @(
    @{
        Name = 'E1 detection (GPU 120, active)'
        Env = 'WHEAT_MODEL_PATH'
        Path = (Get-EnvOrDefault 'WHEAT_MODEL_PATH' $e1Default)
        Sha256 = 'e63fbd0916d91bee520677e23d92941be298741947fdc62c8833f8b505705b4c'
        Size = 6516266
    },
    @{
        Name = 'C1 seedling (degraded, retained)'
        Env = 'WHEAT_SEEDLING_MODEL_PATH'
        Path = (Get-EnvOrDefault 'WHEAT_SEEDLING_MODEL_PATH' 'D:\datasets\wheat\seedling_experiment\leaftip_cnn.pt')
        Sha256 = '467ed7c81c023c9c3475d672f32e57d54f43655ca70fa38fecad8e62c32ec8b4'
        Size = 66578
    },
    @{
        Name = 'E5 lodging (degraded, retained)'
        Env = 'WHEAT_LODGING_MODEL_PATH'
        Path = (Get-EnvOrDefault 'WHEAT_LODGING_MODEL_PATH' 'D:\datasets\wheat\lodging_e5\lodging_yolov8n_cls.pt')
        Sha256 = '61734acf8375cf8e1d4f5c79491d2aaf178bed0d4c77944229bb718f0a3b9533'
        Size = 2969672
    }
)
$weightFailures = @()
foreach ($w in $weights) {
    if (-not (Test-Path -LiteralPath $w.Path -PathType Leaf)) {
        $weightFailures += "$($w.Name): missing file $($w.Path) (override with env $($w.Env))"
        continue
    }
    $item = Get-Item -LiteralPath $w.Path
    $actualHash = (Get-FileHash -LiteralPath $w.Path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($item.Length -ne $w.Size) {
        $weightFailures += "$($w.Name): size mismatch, expected $($w.Size), got $($item.Length) ($($w.Path))"
        continue
    }
    if ($actualHash -ne $w.Sha256) {
        $weightFailures += "$($w.Name): SHA-256 mismatch, expected $($w.Sha256), got $actualHash ($($w.Path))"
        continue
    }
    Write-Host "  [OK] $($w.Name): $($item.Length) bytes, SHA-256 $actualHash"
}
if ($weightFailures.Count -gt 0) {
    Write-Host ''
    Write-Host 'Weight verification failed:' -ForegroundColor Red
    foreach ($failure in $weightFailures) { Write-Host "  - $failure" -ForegroundColor Red }
    Fail 'Fix the weight paths above (or set env overrides) and re-run scripts\setup-local.ps1.'
}

# ---------- 6. Seed demo data ----------
Write-Step 'Seeding demo data (idempotent: npm run seed:demo; marked isDemo=true)'
Invoke-NpmScript 'seed:demo'

Write-Host ''
Write-Host 'Setup completed successfully.' -ForegroundColor Green
Write-Host '  MySQL reachable; migrations applied; varieties + admin seeded; 3 weights verified; demo data seeded.'
Write-Host 'Next steps:'
Write-Host '  cd server; npm run build'
Write-Host '  cd ..\frontend; npm run build'
Write-Host '  scripts\start-local.bat'
