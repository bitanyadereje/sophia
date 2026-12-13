# Removes the books added by the Open Library import (and the tags/traditions
# it created). Books added through the app are not touched.
#
# Run from any folder:
#   powershell -ExecutionPolicy Bypass -File C:\Users\Bitan\sophia\scripts\catalog\run_remove.ps1
#
# It asks for the Supabase secret key (hidden while typing, never saved),
# shows what would be removed, then asks before deleting.

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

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

$python = if (Get-Command python -ErrorAction SilentlyContinue) { 'python' } else { 'py' }
$remover = 'scripts\catalog\remove_imported_books.py'

try {
    Write-Host "`n=== Preview (nothing is deleted) ===" -ForegroundColor Cyan
    & $python $remover
    if ($LASTEXITCODE -ne 0) {
        Write-Host "`nStopped: see the message above. Nothing was deleted." -ForegroundColor Red
        return
    }

    $answer = Read-Host "`nDelete these permanently? There is no undo. Type yes to continue"
    if ($answer -ne 'yes') { Write-Host 'Cancelled. Nothing was deleted.'; return }

    Write-Host "`n=== Removing ===" -ForegroundColor Cyan
    & $python $remover --apply
    if ($LASTEXITCODE -eq 0) {
        Write-Host "`nDone. Refresh the Admin Dashboard." -ForegroundColor Green
    }
} finally {
    Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
}
