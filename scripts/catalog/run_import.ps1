# Imports data/catalog/candidates.csv into Supabase as unverified books,
# to be reviewed in the Admin Dashboard's Review Queue.
#
# Run from any folder:
#   powershell -ExecutionPolicy Bypass -File C:\Users\Bitan\sophia\scripts\catalog\run_import.ps1
#
# It asks for the Supabase secret key (hidden while typing, never saved)
# and your admin user ID, shows a preview, then asks before writing.

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

# Supabase URL: taken from the frontend's env file.
$envFile = Join-Path $root 'frontend\.env.local'
if (-not (Test-Path $envFile)) { $envFile = Join-Path $root 'frontend\.env' }
$urlLine = if (Test-Path $envFile) { Get-Content $envFile | Where-Object { $_ -match '^\s*VITE_SUPABASE_URL\s*=' } | Select-Object -First 1 }
if ($urlLine) {
    $env:SUPABASE_URL = ($urlLine -split '=', 2)[1].Trim().Trim('"').Trim("'")
} else {
    $env:SUPABASE_URL = (Read-Host 'Supabase project URL (https://xxxx.supabase.co)').Trim()
}
Write-Host "Supabase project: $($env:SUPABASE_URL)"

$secure = Read-Host 'Paste the Supabase SECRET key (sb_secret_..., hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim()
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
$env:CATALOG_CREATOR_ID = (Read-Host 'Your admin user ID (from Authentication > Users)').Trim()

$python = if (Get-Command python -ErrorAction SilentlyContinue) { 'python' } else { 'py' }
$importer = 'scripts\catalog\import_books.py'

try {
    Write-Host "`n=== Preview (nothing is written) ===" -ForegroundColor Cyan
    & $python $importer --include-pending --summary-only
    if ($LASTEXITCODE -eq 2 -or $LASTEXITCODE -eq 3) {
        Write-Host "`nStopped: see the message above. Nothing was written." -ForegroundColor Red
        Write-Host 'Common causes: wrong secret key, or the user ID is not an admin account.'
        return
    }

    $answer = Read-Host "`nImport these books now? Type yes to continue"
    if ($answer -ne 'yes') { Write-Host 'Cancelled. Nothing was written.'; return }

    Write-Host "`n=== Importing ===" -ForegroundColor Cyan
    & $python $importer --include-pending --apply --summary-only
    Write-Host "`nDone. Refresh the Admin Dashboard > Review Queue." -ForegroundColor Green
} finally {
    # Forget the key as soon as the import ends.
    Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
}
