<#
  Run on the OLD laptop. Packs everything the new laptop needs into one folder:

    dms-<date>.zip       the project without what setup.ps1 rebuilds (node_modules,
                         .venv, builds, caches), WITH the .env files, the local-only
                         files kept out of git and uploaded files (apps\api\storage)
    dms-db-<date>.sql    the database (mysqldump of dms), if MySQL is reachable

  Both hold secrets (passwords, the key that decrypts bank account numbers):
  move them by USB or a private drive, never by email or a public upload.

  Usage:
    powershell -ExecutionPolicy Bypass -File .\pack_for_new_laptop.ps1
    .\pack_for_new_laptop.ps1 -Out E:\        # straight onto a USB drive
    .\pack_for_new_laptop.ps1 -NoDb           # code and settings only

  On the new laptop: unzip, then
    powershell -ExecutionPolicy Bypass -File .\setup.ps1 -ImportDump <path to dms-db-....sql>
#>
param(
    [string]$Out = 'D:\dms-move',
    [switch]$NoDb
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$stamp = Get-Date -Format 'yyyy-MM-dd'
New-Item -ItemType Directory -Force $Out | Out-Null
function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

# --- The database ---------------------------------------------------------------
if (-not $NoDb) {
    Write-Step 'Dumping the database'
    $url = (Get-Content "$Root\apps\api\.env" | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1) -replace '^DATABASE_URL=', ''
    if ($url -notmatch '^mysql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^?]+)') { throw 'DATABASE_URL in apps\api\.env is not a mysql:// address' }
    $u = $Matches[1]; $pw = [Uri]::UnescapeDataString($Matches[2]); $h = $Matches[3]; $port = $Matches[4]; $db = $Matches[5]
    $dump = Get-Command mysqldump -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
    if (-not $dump) { $dump = Get-ChildItem "$env:ProgramFiles\MySQL\*\bin\mysqldump.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
    $file = Join-Path $Out "dms-db-$stamp.sql"
    if ($dump) {
        $env:MYSQL_PWD = $pw
        & $dump -u $u -h $h -P $port --single-transaction --routines --triggers --no-tablespaces --default-character-set=utf8mb4 --result-file="$file" $db
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    } else {
        # MySQL in Docker (compose profile "mysql")
        Push-Location $Root
        docker compose exec -T mysql sh -c "mysqldump -uroot -pdms-local-root --single-transaction --routines --triggers --no-tablespaces --default-character-set=utf8mb4 $db > /tmp/dms.sql"
        docker compose cp mysql:/tmp/dms.sql "$file"
        Pop-Location
    }
    if (-not (Test-Path $file) -or (Get-Item $file).Length -lt 1000) { throw 'The database dump is missing or empty' }
    Write-Host "  $file ($([math]::Round((Get-Item $file).Length / 1MB, 1)) MB)"
}

# --- The project ----------------------------------------------------------------
Write-Step 'Packing the project'
$skip = @('node_modules', '.venv', '.turbo', 'dist', 'dist-demo', 'build', 'web-build', 'coverage', '.expo',
          '__pycache__', '.pytest_cache', 'test-results', 'playwright-report', 'generated', '.cache')
$staging = Join-Path $env:TEMP "dms-pack-$stamp"
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
# robocopy keeps hidden files (.env, .git) and skips the rebuilt folders.
robocopy $Root $staging /E /XD $skip /XF '*.log' '*.tsbuildinfo' /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying failed (robocopy exit $LASTEXITCODE)" }
foreach ($must in @('apps\api\.env', 'apps\ai\.env')) {
    if (Test-Path (Join-Path $staging $must)) { Write-Host "  included $must" }
    else { Write-Host "  ! $must is missing" -ForegroundColor Yellow }
}
$zip = Join-Path $Out "dms-$stamp.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
# Windows' own tar writes the zip with every file, hidden ones (.env, .git) included, and no 2 GB limit.
tar.exe -a -c -f "$zip" -C "$staging" .
if ($LASTEXITCODE -ne 0) { throw 'Making the zip failed' }
Remove-Item $staging -Recurse -Force
Write-Host "  $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)"

Write-Host ''
Write-Host "Done. Copy the folder $Out to the new laptop (USB or a private drive)." -ForegroundColor Green
Write-Host 'There: unzip dms-<date>.zip to a folder (e.g. D:\distributor-management-system), open PowerShell in it and run'
Write-Host "  powershell -ExecutionPolicy Bypass -File .\setup.ps1 -ImportDump <path>\dms-db-$stamp.sql"
