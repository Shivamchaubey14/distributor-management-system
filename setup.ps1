<#
  One-step setup of the Distributor Management System on a Windows computer.
  Safe to run again at any time: every step checks first and only does what is missing.

    1. Looks at the computer (memory, processor) and sizes everything to it
    2. Installs missing tools with winget: Git, Node.js LTS, Python 3.13,
       Docker Desktop, Ollama, Windows Terminal; pnpm through corepack
    3. Starts Docker, Redis and MySQL (MySQL in Docker on 3307, or -LocalMySql)
    4. Creates or repairs apps\api\.env and apps\ai\.env (keeps secrets that exist)
    5. Installs the packages (pnpm) and the AI service's Python packages
    6. Creates the databases, imports a dump from the old laptop (-ImportDump),
       applies the migrations and seeds
    7. Installs the browser the API prints PDFs with, pulls the AI model
    8. Runs setup.local.ps1 if there is one (personal steps kept out of git)
    9. Checks everything and prints what is left

  Usage (from the project folder):
    powershell -ExecutionPolicy Bypass -File .\setup.ps1
    .\setup.ps1 -ImportDump D:\dms-move\dms-db-2026-12-07.sql   # bring the old laptop's data
    .\setup.ps1 -LocalMySql        # use a MySQL server installed on Windows (asks for its root password)
    .\setup.ps1 -Model qwen3:8b    # choose the AI model yourself
    .\setup.ps1 -SkipModel         # do not download the AI model now (it is large)
    .\setup.ps1 -Verify            # also run typecheck and the AI tests at the end
#>
param(
    [string]$ImportDump,
    [switch]$LocalMySql,
    [string]$Model,
    [switch]$SkipModel,
    [switch]$SkipInstall,
    [switch]$Verify
)

$ErrorActionPreference = 'Continue'
$Root = $PSScriptRoot
Set-Location $Root
$script:problems = New-Object System.Collections.Generic.List[string]

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg) { Write-Host "  OK    $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  WARN  $msg" -ForegroundColor Yellow; $script:problems.Add("WARN: $msg") }
function Write-Fail($msg) { Write-Host "  FAILED $msg" -ForegroundColor Red; $script:problems.Add("FAILED: $msg") }
function Test-Cmd($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
function Update-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Write-Utf8($path, $text) {
    # Without a byte-order mark: .env readers trip over one.
    [IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding $false))
}
function New-Secret([int]$bytes) {
    $b = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    [Convert]::ToBase64String($b)
}
function Get-EnvValue($file, $key) {
    if (-not (Test-Path $file)) { return $null }
    $line = Get-Content $file | Where-Object { $_ -match "^\s*$key=" } | Select-Object -First 1
    if ($line) { return ($line -replace "^\s*$key=", '').Trim() } else { return $null }
}
function Set-EnvValue($file, $key, $value) {
    $lines = @(Get-Content $file)
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^\s*#?\s*$key=") { $lines[$i] = "$key=$value"; $found = $true; break }
    }
    if (-not $found) { $lines += "$key=$value" }
    Write-Utf8 $file (($lines -join "`r`n") + "`r`n")
}
function Install-Winget($id, $label) {
    if ($SkipInstall) { Write-Warn "$label is missing (install skipped)"; return }
    if (-not (Test-Cmd winget)) { Write-Fail "$label is missing and winget is not available: install it from the Microsoft Store (App Installer), then run this again"; return }
    Write-Host "  installing $label ($id)..."
    winget install --id $id -e --accept-package-agreements --accept-source-agreements --silent
    Update-Path
}

# --- 1. The computer ----------------------------------------------------------
Write-Step 'Looking at this computer'
$ramGb = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$cores = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
Write-Ok "$ramGb GB memory, $cores logical processors"

# Everything sized to the memory: the AI model, MySQL's cache, Redis, Node's heap.
if ($ramGb -ge 32) {
    $tier = @{ Model = 'qwen3:30b-a3b'; KeepAlive = '30m'; Hindi = 'true'; Timeout = '120'; Pool = '2G'; Redis = '256mb'; NodeHeap = 8192 }
} elseif ($ramGb -ge 16) {
    $tier = @{ Model = 'qwen3:4b'; KeepAlive = '30m'; Hindi = 'true'; Timeout = '90'; Pool = '1G'; Redis = '256mb'; NodeHeap = 6144 }
} else {
    $tier = @{ Model = 'qwen3:1.7b'; KeepAlive = '5m'; Hindi = 'false'; Timeout = '90'; Pool = '256M'; Redis = '64mb'; NodeHeap = 0 }
}
if ($Model) { $tier.Model = $Model }
Write-Ok "AI model $($tier.Model), MySQL cache $($tier.Pool), Redis $($tier.Redis)"

# --- 2. Tools -----------------------------------------------------------------
Write-Step 'Checking tools'
Update-Path

if (-not (Test-Cmd git)) { Install-Winget 'Git.Git' 'Git' }
if (Test-Cmd git) { Write-Ok (git --version) }

$nodeOk = $false
if (Test-Cmd node) { $nodeOk = [int]((node -v) -replace '^v(\d+).*', '$1') -ge 22 }
if (-not $nodeOk) { Install-Winget 'OpenJS.NodeJS.LTS' 'Node.js LTS' }
if (Test-Cmd node) { Write-Ok "Node $(node -v)" } else { Write-Fail 'Node.js is not available: open a new terminal and run this again' }

# pnpm, the version package.json names
$pnpmWant = ((Get-Content "$Root\package.json" -Raw | ConvertFrom-Json).packageManager -replace '^pnpm@', '')
if (-not (Test-Cmd pnpm) -or ((pnpm -v) -ne $pnpmWant)) {
    if (Test-Cmd corepack) {
        corepack enable 2>$null
        corepack prepare "pnpm@$pnpmWant" --activate 2>$null
    }
    Update-Path
    if (-not (Test-Cmd pnpm) -and (Test-Cmd npm)) { npm install -g "pnpm@$pnpmWant" }
    Update-Path
}
if (Test-Cmd pnpm) { Write-Ok "pnpm $(pnpm -v)" } else { Write-Fail 'pnpm is not available' }

# Python 3.11 or newer (the Store's "python" stub does not count)
function Find-Python {
    foreach ($c in @('py -3.13', 'py -3.12', 'py -3.11', 'python')) {
        $parts = $c.Split(' ')
        $exe = $parts[0]
        if (-not (Test-Cmd $exe)) { continue }
        $v = & $exe @($parts[1..9] | Where-Object { $_ }) --version 2>$null
        if ($v -match 'Python 3\.(\d+)' -and [int]$Matches[1] -ge 11) { return $c }
    }
    return $null
}
$python = Find-Python
if (-not $python) { Install-Winget 'Python.Python.3.13' 'Python 3.13'; $python = Find-Python }
if ($python) { Write-Ok "Python ($python)" } else { Write-Fail 'Python 3.11+ is not available: open a new terminal and run this again' }

if (-not (Test-Cmd docker)) {
    Install-Winget 'Docker.DockerDesktop' 'Docker Desktop'
    Write-Warn 'Docker Desktop was just installed: restart Windows (or sign out and in), open Docker Desktop once, then run this script again'
}
if (-not (Test-Cmd ollama)) { Install-Winget 'Ollama.Ollama' 'Ollama' }
if (Test-Cmd ollama) { Write-Ok 'Ollama installed' }
if (-not (Test-Cmd wt)) { Install-Winget 'Microsoft.WindowsTerminal' 'Windows Terminal' }

# Node's memory for typecheck and builds on a bigger computer
if ($tier.NodeHeap -gt 0 -and -not [Environment]::GetEnvironmentVariable('NODE_OPTIONS', 'User')) {
    [Environment]::SetEnvironmentVariable('NODE_OPTIONS', "--max-old-space-size=$($tier.NodeHeap)", 'User')
    $env:NODE_OPTIONS = "--max-old-space-size=$($tier.NodeHeap)"
    Write-Ok "NODE_OPTIONS=--max-old-space-size=$($tier.NodeHeap) (for your user)"
}

# --- 3. Docker, Redis, MySQL --------------------------------------------------
Write-Step 'Starting Docker services'
$dockerUp = $false
if (Test-Cmd docker) {
    docker info *> $null
    if ($LASTEXITCODE -ne 0) {
        $dd = "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
        if (Test-Path $dd) {
            Write-Host '  starting Docker Desktop (up to 3 minutes)...'
            Start-Process $dd
            for ($i = 0; $i -lt 36; $i++) { Start-Sleep 5; docker info *> $null; if ($LASTEXITCODE -eq 0) { break } }
        }
    }
    docker info *> $null
    $dockerUp = ($LASTEXITCODE -eq 0)
}
if (-not $dockerUp) {
    Write-Fail 'Docker is not running: open Docker Desktop, wait until it says running, then run this again'
} else {
    # Sized to this computer; docker compose reads this file next to docker-compose.yml.
    $override = @"
# Written by setup.ps1 for this computer ($ramGb GB). Safe to delete; setup.ps1 writes it again.
services:
  redis:
    command: ['redis-server', '--maxmemory', '$($tier.Redis)', '--maxmemory-policy', 'noeviction', '--appendonly', 'yes']
  mysql:
    command:
      - --innodb-buffer-pool-size=$($tier.Pool)
      - --performance-schema=OFF
      - --character-set-server=utf8mb4
      - --collation-server=utf8mb4_0900_ai_ci
"@
    Write-Utf8 "$Root\docker-compose.override.yml" $override
    # Download missing images first, with retries: a short DNS or network drop
    # otherwise makes "compose up" fail with "lookup registry-1.docker.io: no such host".
    $images = if ($LocalMySql) { docker compose config --images } else { docker compose --profile mysql config --images }
    foreach ($img in $images) {
        docker image inspect $img *> $null
        if ($LASTEXITCODE -eq 0) { continue }
        for ($try = 1; $try -le 4; $try++) {
            Write-Host "  downloading $img (try $try of 4)..."
            docker pull $img *> $null
            if ($LASTEXITCODE -eq 0) { Write-Ok "Image $img downloaded"; break }
            if ($try -lt 4) { Start-Sleep 15 }
        }
        if ($LASTEXITCODE -ne 0) {
            Write-Fail "Could not download $img. Check the internet connection; if it is up, restart Docker Desktop (it keeps its own DNS) and run this again"
        }
    }
    docker compose up -d redis | Out-Null
    if ($LASTEXITCODE -eq 0) { Write-Ok 'Redis on 127.0.0.1:6380' } else { Write-Fail 'Redis did not start (docker compose up -d redis)' }
    if (-not $LocalMySql) {
        docker compose --profile mysql up -d mysql | Out-Null
        Write-Host '  waiting for MySQL...'
        $ready = $false
        for ($i = 0; $i -lt 60; $i++) {
            docker compose exec -T mysql mysqladmin ping -h 127.0.0.1 -pdms-local-root *> $null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Start-Sleep 3
        }
        if ($ready) {
            docker compose exec -T mysql mysql -uroot -pdms-local-root -e "CREATE DATABASE IF NOT EXISTS dms_shadow; CREATE DATABASE IF NOT EXISTS dms_test; GRANT ALL ON dms.* TO 'dms'@'%'; GRANT ALL ON dms_shadow.* TO 'dms'@'%'; GRANT ALL ON dms_test.* TO 'dms'@'%'; FLUSH PRIVILEGES;" 2>$null
            Write-Ok 'MySQL in Docker on 127.0.0.1:3307 (databases dms, dms_shadow, dms_test)'
        } else { Write-Fail 'MySQL in Docker did not become ready (docker compose --profile mysql logs mysql)' }
    }
}

# A MySQL server installed on Windows (-LocalMySql)
$dbUser = 'dms'; $dbPass = 'dms-local'; $dbHost = '127.0.0.1'; $dbPort = 3307
if ($LocalMySql) {
    $dbPort = 3306
    $existing = Get-EnvValue "$Root\apps\api\.env" 'DATABASE_URL'
    if ($existing -match '^mysql://([^:]+):([^@]+)@[^:]+:(\d+)/') { $dbUser = $Matches[1]; $dbPass = $Matches[2]; $dbPort = [int]$Matches[3] }
    else { $dbPass = (New-Secret 18) -replace '[^A-Za-z0-9]', '' }
    $mysqlExe = (Get-Command mysql -ErrorAction SilentlyContinue).Source
    if (-not $mysqlExe) { $mysqlExe = Get-ChildItem "$env:ProgramFiles\MySQL\*\bin\mysql.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
    if (-not $mysqlExe) {
        Write-Fail 'No MySQL server found: install MySQL 8 (winget install Oracle.MySQL) or run without -LocalMySql to use Docker'
    } else {
        $rootPw = Read-Host -AsSecureString 'MySQL root password'
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($rootPw))
        $sql = "CREATE DATABASE IF NOT EXISTS dms; CREATE DATABASE IF NOT EXISTS dms_shadow; CREATE DATABASE IF NOT EXISTS dms_test; " +
               "CREATE USER IF NOT EXISTS '$dbUser'@'localhost' IDENTIFIED BY '$dbPass'; CREATE USER IF NOT EXISTS '$dbUser'@'127.0.0.1' IDENTIFIED BY '$dbPass'; " +
               "GRANT ALL ON dms.* TO '$dbUser'@'localhost'; GRANT ALL ON dms_shadow.* TO '$dbUser'@'localhost'; GRANT ALL ON dms_test.* TO '$dbUser'@'localhost'; " +
               "GRANT ALL ON dms.* TO '$dbUser'@'127.0.0.1'; GRANT ALL ON dms_shadow.* TO '$dbUser'@'127.0.0.1'; GRANT ALL ON dms_test.* TO '$dbUser'@'127.0.0.1'; FLUSH PRIVILEGES;"
        $env:MYSQL_PWD = $plain
        & $mysqlExe -uroot -h 127.0.0.1 -P $dbPort -e $sql
        if ($LASTEXITCODE -eq 0) { Write-Ok "Local MySQL on $dbPort (databases dms, dms_shadow, dms_test)" } else { Write-Fail 'Could not prepare the local MySQL (wrong root password?)' }
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    }
}
$dbBase = "mysql://${dbUser}:${dbPass}@${dbHost}:${dbPort}"

# --- 4. Settings (.env files) -------------------------------------------------
Write-Step 'Settings (.env files)'
$apiEnv = "$Root\apps\api\.env"
if (-not (Test-Path $apiEnv)) {
    Copy-Item "$Root\apps\api\.env.example" $apiEnv
    Write-Ok 'apps\api\.env created from the example'
} else {
    Copy-Item $apiEnv "$apiEnv.before-setup" -Force
    Write-Ok 'apps\api\.env kept (a copy is in .env.before-setup)'
}
Set-EnvValue $apiEnv 'DATABASE_URL' "$dbBase/dms"
Set-EnvValue $apiEnv 'SHADOW_DATABASE_URL' "$dbBase/dms_shadow"
Set-EnvValue $apiEnv 'TEST_DATABASE_URL' "$dbBase/dms_test"
Set-EnvValue $apiEnv 'REDIS_URL' 'redis://127.0.0.1:6380'
# Secrets: made only when missing. DATA_ENCRYPTION_KEY must stay the old laptop's when its data is imported.
if (-not (Get-EnvValue $apiEnv 'DATA_ENCRYPTION_KEY')) {
    if ($ImportDump) { Write-Warn 'DATA_ENCRYPTION_KEY is missing but old data is being imported: bank account numbers in it cannot be read. Copy apps\api\.env from the old laptop.' }
    Set-EnvValue $apiEnv 'DATA_ENCRYPTION_KEY' (New-Secret 32)
}
if (-not (Get-EnvValue $apiEnv 'JWT_PRIVATE_KEY') -and (Test-Cmd node)) {
    $jwt = node -e "const {generateKeyPairSync}=require('crypto');const k=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});console.log(Buffer.from(k).toString('base64'))"
    Set-EnvValue $apiEnv 'JWT_PRIVATE_KEY' $jwt
    Set-EnvValue $apiEnv 'JWT_KEY_ID' 'dev-1'
}
if (-not (Get-EnvValue $apiEnv 'OTP_FIXED_CODE')) { Set-EnvValue $apiEnv 'OTP_FIXED_CODE' '123456' }
$aiToken = Get-EnvValue $apiEnv 'AI_SERVICE_TOKEN'
if (-not $aiToken -or $aiToken.Length -lt 32) { $aiToken = (New-Secret 36) -replace '[^A-Za-z0-9]', 'x'; Set-EnvValue $apiEnv 'AI_SERVICE_TOKEN' $aiToken }
Set-EnvValue $apiEnv 'AI_SERVICE_URL' 'http://127.0.0.1:8100'

$aiEnv = "$Root\apps\ai\.env"
if (-not (Test-Path $aiEnv)) { Copy-Item "$Root\apps\ai\.env.example" $aiEnv }
Set-EnvValue $aiEnv 'AI_SERVICE_TOKEN' $aiToken
Set-EnvValue $aiEnv 'AI_MODEL' $tier.Model
Set-EnvValue $aiEnv 'AI_KEEP_ALIVE' $tier.KeepAlive
Set-EnvValue $aiEnv 'AI_LLM_TIMEOUT' $tier.Timeout
Set-EnvValue $aiEnv 'AI_COMPOSE_HINDI' $tier.Hindi
Set-EnvValue $aiEnv 'REDIS_URL' 'redis://127.0.0.1:6380'
Write-Ok "apps\ai\.env: model $($tier.Model), same token as the API"

# --- 5. Packages --------------------------------------------------------------
Write-Step 'Installing packages (pnpm)'
if (Test-Cmd pnpm) {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { pnpm install }
    if ($LASTEXITCODE -eq 0) { Write-Ok 'Node packages installed' } else { Write-Fail 'pnpm install failed (see above)' }
}

Write-Step 'AI service (Python)'
if ($python) {
    $venvPy = "$Root\apps\ai\.venv\Scripts\python.exe"
    if (-not (Test-Path $venvPy)) {
        $parts = $python.Split(' ')
        & $parts[0] @($parts[1..9] | Where-Object { $_ }) -m venv "$Root\apps\ai\.venv"
    }
    & $venvPy -m pip install --upgrade pip -q
    & $venvPy -m pip install -r "$Root\apps\ai\requirements-dev.txt" -q
    if ($LASTEXITCODE -eq 0) { Write-Ok 'apps\ai\.venv ready' } else { Write-Fail 'pip install failed (see above)' }
}

# --- 6. Database --------------------------------------------------------------
Write-Step 'Database'
Push-Location "$Root\apps\api"
pnpm -s db:generate | Out-Null
function Get-TableCount {
    $q = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='dms'"
    if ($LocalMySql) {
        if (-not $mysqlExe) { return -1 }
        $env:MYSQL_PWD = $dbPass
        $n = & $mysqlExe -u $dbUser -h 127.0.0.1 -P $dbPort -N -e $q 2>$null
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
        if ($n) { return [int]($n | Select-Object -Last 1) } else { return -1 }
    }
    $n = docker compose -f "$Root\docker-compose.yml" -f "$Root\docker-compose.override.yml" exec -T mysql mysql -uroot -pdms-local-root -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='dms'" 2>$null
    if ($n) { return [int]($n | Select-Object -Last 1) } else { return -1 }
}
$tables = Get-TableCount
$imported = $false
if ($ImportDump) {
    if (-not (Test-Path $ImportDump)) { Write-Fail "Dump not found: $ImportDump" }
    elseif ($tables -gt 0) { Write-Warn "The dms database already has $tables tables: the dump was NOT imported (empty it first if you want the old laptop's data)" }
    else {
        Write-Host '  importing the old laptop''s data...'
        if ($LocalMySql) {
            $env:MYSQL_PWD = $dbPass
            cmd /c "`"$mysqlExe`" -u$dbUser -h 127.0.0.1 -P $dbPort dms < `"$ImportDump`""
            Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
        } else {
            docker compose -f "$Root\docker-compose.yml" -f "$Root\docker-compose.override.yml" cp "$ImportDump" mysql:/tmp/dms.sql
            docker compose -f "$Root\docker-compose.yml" -f "$Root\docker-compose.override.yml" exec -T mysql sh -c "mysql -uroot -pdms-local-root dms < /tmp/dms.sql && rm /tmp/dms.sql"
        }
        if ($LASTEXITCODE -eq 0) { $imported = $true; Write-Ok 'Old data imported' } else { Write-Fail 'Importing the dump failed (see above)' }
    }
}
pnpm -s db:deploy
if ($LASTEXITCODE -eq 0) { Write-Ok 'Migrations applied to dms' } else { Write-Fail 'prisma migrate deploy failed on dms' }
# Demo data only into an empty database (never over imported or existing data).
if (-not $imported -and $tables -eq 0) {
    pnpm -s db:seed
    if ($LASTEXITCODE -eq 0) { Write-Ok 'Seeded (roles, permissions, demo data)' } else { Write-Fail 'Seeding failed' }
} else {
    pnpm -s db:seed --system-only
    if ($LASTEXITCODE -eq 0) { Write-Ok 'Roles and permissions brought up to date' } else { Write-Warn 'System seed failed' }
}
# The integration tests' own database
$keepUrl = $env:DATABASE_URL
$env:DATABASE_URL = "$dbBase/dms_test"
pnpm -s db:deploy | Out-Null
pnpm -s db:seed --system-only | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Ok 'Test database dms_test ready' } else { Write-Warn 'Test database not prepared' }
$env:DATABASE_URL = $keepUrl

# --- 7. PDF browser and AI model ----------------------------------------------
Write-Step 'Browser for report PDFs'
pnpm exec playwright-core install chromium
if ($LASTEXITCODE -eq 0) { Write-Ok 'Chromium installed' } else { Write-Warn 'Chromium not installed; the API falls back to Edge or Chrome' }
Pop-Location

Write-Step "AI model ($($tier.Model))"
if (Test-Cmd ollama) {
    try { Invoke-WebRequest 'http://127.0.0.1:11434' -UseBasicParsing -TimeoutSec 3 | Out-Null }
    catch {
        $app = "$env:LOCALAPPDATA\Programs\Ollama\ollama app.exe"
        if (Test-Path $app) { Start-Process $app } else { Start-Process ollama -ArgumentList 'serve' -WindowStyle Hidden }
        Start-Sleep 5
    }
    if ($SkipModel) { Write-Warn "Model not downloaded (-SkipModel): later run  ollama pull $($tier.Model)" }
    else {
        ollama pull $tier.Model
        if ($LASTEXITCODE -eq 0) { Write-Ok "$($tier.Model) ready" } else { Write-Fail "ollama pull $($tier.Model) failed: run it again (it resumes)" }
    }
} else { Write-Fail 'Ollama is not available: open a new terminal and run this again' }

# --- 8. Local steps -----------------------------------------------------------
# Files that stay on this computer only, kept out of git.
$exclude = "$Root\.git\info\exclude"
if (Test-Path "$Root\.git") {
    if (-not (Test-Path $exclude)) { New-Item -ItemType File -Force $exclude | Out-Null }
    foreach ($p in @('docker-compose.override.yml', '*.before-setup', 'setup.local.ps1')) {
        if (-not (Select-String -Path $exclude -SimpleMatch $p -Quiet)) { Add-Content $exclude $p }
    }
}
# Personal steps for this computer, if any (dot-sourced: it sees $Root and the helpers).
if (Test-Path "$Root\setup.local.ps1") {
    Write-Step 'Local steps'
    . "$Root\setup.local.ps1"
}

# --- 9. Checks ----------------------------------------------------------------
Write-Step 'Checks'
foreach ($p in @(@{ Port = 6380; Name = 'Redis' }, @{ Port = $dbPort; Name = 'MySQL' }, @{ Port = 11434; Name = 'Ollama' })) {
    if (Get-NetTCPConnection -LocalPort $p.Port -State Listen -ErrorAction SilentlyContinue) { Write-Ok "$($p.Name) listening on $($p.Port)" }
    else { Write-Warn "$($p.Name) is not listening on $($p.Port)" }
}
if ($Verify) {
    pnpm typecheck
    if ($LASTEXITCODE -eq 0) { Write-Ok 'Typecheck passed' } else { Write-Fail 'Typecheck failed' }
    & "$Root\apps\ai\.venv\Scripts\python.exe" -m pytest -q "$Root\apps\ai"
    if ($LASTEXITCODE -eq 0) { Write-Ok 'AI tests passed' } else { Write-Fail 'AI tests failed' }
}

Write-Host ''
if ($script:problems.Count -eq 0) {
    Write-Host 'Setup complete.' -ForegroundColor Green
} else {
    Write-Host 'Setup finished with things to look at:' -ForegroundColor Yellow
    $script:problems | ForEach-Object { Write-Host "  - $_" }
}
Write-Host ''
Write-Host 'Next:'
Write-Host '  .\start_all.ps1            start everything (web http://localhost:5173, phone with Expo Go)'
Write-Host '  Demo sign-in code (OTP):   123456'
