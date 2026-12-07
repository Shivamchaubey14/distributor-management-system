<#
  Starts the whole Distributor Management System for local development,
  each part in its own tab of one Windows Terminal window ("dms"):

    Redis (Docker)  -> 127.0.0.1:6380
    API             -> http://<LAN-IP>:4000   (HOST=0.0.0.0 so the phone can reach it)
    Worker          -> background jobs (APP_ROLE=worker)
    AI service      -> http://127.0.0.1:8100  (needs Ollama running)
    Web (live API)  -> http://localhost:5173
    Mobile (Expo Go)-> exp://<LAN-IP>:8071

  Usage (from D:\distributor-management-system):
    .\start_all.ps1                 # everything
    .\start_all.ps1 -Demo           # web + mobile on demo data only (no Docker, API or AI)
    .\start_all.ps1 -NoAI -NoWorker # lighter: skip the AI service and the worker
    .\start_all.ps1 -NoWeb          # phone testing only, saves memory
    .\start_all.ps1 -Ip 192.168.1.20  # use this LAN address instead of the detected one
    .\start_all.ps1 -Windows        # a separate PowerShell window per part, as before

  If PowerShell refuses to run scripts:
    powershell -ExecutionPolicy Bypass -File .\start_all.ps1
#>
param(
    [switch]$Demo,
    [switch]$NoAI,
    [switch]$NoWorker,
    [switch]$NoWeb,
    [switch]$NoMobile,
    [string]$Ip,
    [switch]$Windows
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "  ! $msg" -ForegroundColor Yellow }

# --- LAN address (the interface that has the default route) -----------------
if (-not $Ip) {
    $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
    if ($route) {
        $Ip = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue |
            Select-Object -First 1).IPAddress
    }
    if (-not $Ip) { $Ip = '127.0.0.1'; Write-Warn 'Could not find the LAN address; the phone will not reach this PC. Pass -Ip.' }
}
Write-Step "LAN address: $Ip"

# --- Free the ports this script uses ----------------------------------------
$ports = @(5173, 8071, 8081)
if (-not $Demo) { $ports += 4000; if (-not $NoAI) { $ports += 8100 } }
foreach ($port in $ports) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($procId in ($conns | Select-Object -ExpandProperty OwningProcess -Unique)) {
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($proc) {
            Write-Warn "Port $port is used by $($proc.ProcessName) (PID $procId): stopping it"
            Stop-Process -Id $procId -Force -Confirm:$false -ErrorAction SilentlyContinue
        }
    }
}

# --- Run a command in a new tab of the "dms" Windows Terminal window ----------
# Every part opens as a tab of one window. Without Windows Terminal (or with
# -Windows) each part gets its own PowerShell window instead.
$wt = if ($Windows) { $null } else { Get-Command wt.exe -ErrorAction SilentlyContinue }
$script:tabs = 0
function Start-Window($title, $dir, $command) {
    $script = "`$Host.UI.RawUI.WindowTitle = '$title'; Set-Location '$dir'; $command"
    if ($wt) {
        # Encoded, so the ';' and quotes in the command are not read by Windows Terminal.
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
        Start-Process $wt.Source -ArgumentList @(
            '-w', 'dms', 'new-tab', '--title', "`"$title`"", '--suppressApplicationTitle',
            '-d', "`"$dir`"", 'powershell', '-NoExit', '-NoProfile', '-EncodedCommand', $encoded
        ) | Out-Null
        # The first tab creates the window; give it a moment so the next tabs join it.
        if ($script:tabs++ -eq 0) { Start-Sleep -Seconds 2 } else { Start-Sleep -Milliseconds 400 }
    } else {
        Start-Process powershell -WorkingDirectory $dir -ArgumentList '-NoExit', '-NoProfile', '-Command', $script | Out-Null
    }
    Write-Step "Started $title"
}

if (-not $Demo) {
    # --- Redis in Docker ------------------------------------------------------
    Write-Step 'Starting Redis (Docker)'
    docker info *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Warn 'Docker is not running. Start Docker Desktop, wait for it, then run this script again.'
        exit 1
    }
    Push-Location $Root
    docker compose up -d redis

    # --- MySQL: the local service on 3306, or MySQL in Docker on 3307 (setup.ps1) ---
    $dbUrl = (Get-Content "$Root\apps\api\.env" -ErrorAction SilentlyContinue | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1)
    $dbPort = if ($dbUrl -match ':(\d+)/') { [int]$Matches[1] } else { 3306 }
    if ($dbPort -eq 3307) { docker compose --profile mysql up -d mysql }
    Pop-Location
    if (-not (Get-NetTCPConnection -LocalPort $dbPort -State Listen -ErrorAction SilentlyContinue)) {
        Write-Warn "Nothing is listening on port ${dbPort}: start MySQL, or the API will fail."
    }

    # --- API, listening on all addresses -------------------------------------
    Start-Window 'DMS API :4000' "$Root\apps\api" "`$env:HOST = '0.0.0.0'; pnpm dev"

    # --- Worker ----------------------------------------------------------------
    if (-not $NoWorker) {
        Start-Window 'DMS Worker' "$Root\apps\api" "`$env:APP_ROLE = 'worker'; pnpm dev"
    }

    # --- AI service --------------------------------------------------------------
    if (-not $NoAI) {
        $py = "$Root\apps\ai\.venv\Scripts\python.exe"
        if (-not (Test-Path $py)) {
            Write-Warn 'apps\ai\.venv is missing; skipping the AI service (see apps\ai\README.md).'
        } else {
            try { Invoke-WebRequest 'http://127.0.0.1:11434' -UseBasicParsing -TimeoutSec 3 | Out-Null }
            catch { Write-Warn 'Ollama does not answer on :11434; the assistant will not reply until it runs.' }
            Start-Window 'DMS AI :8100' "$Root\apps\ai" "& '$py' -m uvicorn dms_ai.main:create_app --factory --host 127.0.0.1 --port 8100"
        }
    }

    # --- Wait for the API before starting the clients -----------------------
    Write-Step 'Waiting for the API on :4000'
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        try {
            Invoke-WebRequest 'http://127.0.0.1:4000/api/v1/health/ready' -UseBasicParsing -TimeoutSec 2 | Out-Null
            $ready = $true; break
        } catch { Start-Sleep -Seconds 2 }
    }
    if ($ready) { Write-Step 'API is ready' } else { Write-Warn 'API not ready after 2 minutes; check its window. Starting the apps anyway.' }
}

# --- Web --------------------------------------------------------------------
if (-not $NoWeb) {
    $webScript = if ($Demo) { 'dev' } else { 'dev:live' }
    Start-Window 'DMS Web :5173' "$Root\apps\web" "pnpm $webScript -- --port 5173 --strictPort --host"
}

# --- Mobile (Expo Go) --------------------------------------------------------
if (-not $NoMobile) {
    $apiEnv = if ($Demo) { "Remove-Item Env:EXPO_PUBLIC_API_URL -ErrorAction SilentlyContinue" }
              else { "`$env:EXPO_PUBLIC_API_URL = 'http://${Ip}:4000'" }
    Start-Window 'DMS Mobile :8071' "$Root\apps\mobile" "$apiEnv; `$env:REACT_NATIVE_PACKAGER_HOSTNAME = '$Ip'; pnpm exec expo start --lan --port 8071 --go"
}

# --- Summary -----------------------------------------------------------------
Write-Host ''
Write-Host 'Running:' -ForegroundColor Green
if (-not $Demo) {
    Write-Host "  API      http://${Ip}:4000/api/v1"
    if (-not $NoAI) { Write-Host '  AI       http://127.0.0.1:8100' }
}
if (-not $NoWeb)    { Write-Host "  Web      http://localhost:5173   (phone: http://${Ip}:5173)" }
if (-not $NoMobile) { Write-Host "  Mobile   exp://${Ip}:8071   (Expo Go: Enter URL, or scan the QR in its window)" }
Write-Host "  Mode     $(if ($Demo) { 'demo data' } else { 'live API' })"
Write-Host ''
Write-Host 'To stop: close the windows (and "docker compose stop redis" if you want Redis down).'
