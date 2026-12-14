<#
.SYNOPSIS
    Interactive local configurator for Google OAuth 2.0 credentials (CashFlow Guard AI).
    Prompts for GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET locally on your machine
    (password input is masked and never leaves your PC or enters Git), writes them to:
      1) backend/.env               (for http://localhost:3000)
      2) dist/vps-backend.env       (for https://cashflowguardai.click)

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\CashFlowSync\scripts\setup-google-oauth.ps1
#>
$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$LocalEnv = Join-Path $RepoRoot "backend\.env"
$VpsEnv = Join-Path $RepoRoot "dist\vps-backend.env"

Write-Host "================================================================" -ForegroundColor Red
Write-Host "  CASHFLOW GUARD AI — CAU HINH GOOGLE OAUTH 2.0 (PRODUCTION)" -ForegroundColor White
Write-Host "================================================================" -ForegroundColor Red
Write-Host ""
Write-Host "Thong tin can dan vao Google Cloud Console -> Credentials -> OAuth Client ID (Web):" -ForegroundColor Cyan
Write-Host "  Authorized JavaScript origins:" -ForegroundColor Yellow
Write-Host "    - https://cashflowguardai.click"
Write-Host "    - http://localhost:3000"
Write-Host "  Authorized redirect URIs:" -ForegroundColor Yellow
Write-Host "    - https://cashflowguardai.click/api/auth/google/callback"
Write-Host "    - http://localhost:3000/api/auth/google/callback"
Write-Host ""

$openConsole = Read-Host "Mo Google Cloud Console ngay tren trinh duyet? (Y/n)"
if ($openConsole -ne "n" -and $openConsole -ne "N") {
    Start-Process "https://console.cloud.google.com/apis/credentials"
}

Write-Host ""
$clientId = (Read-Host "Nhap GOOGLE_CLIENT_ID (vi du: 123456-xxx.apps.googleusercontent.com)").Trim()
if (-not $clientId -or $clientId -notlike "*.apps.googleusercontent.com") {
    Write-Warning "GOOGLE_CLIENT_ID thuong ket thuc bang '.apps.googleusercontent.com'. Kiem tra lai neu ban sao chep thieu."
    if (-not $clientId) { throw "GOOGLE_CLIENT_ID khong duoc de trong." }
}

$secSecret = Read-Host "Nhap GOOGLE_CLIENT_SECRET (se duoc an khi go)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secSecret)
try {
    $clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if (-not $clientSecret) {
    throw "GOOGLE_CLIENT_SECRET khong duoc de trong."
}

function Set-EnvKey {
    param([string]$FilePath, [string]$Key, [string]$Value)
    if (-not (Test-Path $FilePath)) { return }
    $lines = Get-Content -Path $FilePath -Encoding UTF8
    $found = $false
    $updated = foreach ($line in $lines) {
        if ($line -match "^$([regex]::Escape($Key))=") {
            $found = $true
            "$Key=$Value"
        } else {
            $line
        }
    }
    if (-not $found) {
        $updated += "$Key=$Value"
    }
    [System.IO.File]::WriteAllText($FilePath, ($updated -join "`n") + "`n", [System.Text.UTF8Encoding]::new($false))
}

Set-EnvKey -FilePath $LocalEnv -Key "GOOGLE_CLIENT_ID" -Value $clientId
Set-EnvKey -FilePath $LocalEnv -Key "GOOGLE_CLIENT_SECRET" -Value $clientSecret
Set-EnvKey -FilePath $LocalEnv -Key "GOOGLE_REDIRECT_URI" -Value "http://localhost:3000/api/auth/google/callback"
Write-Host "[OK] Da luu Google OAuth 2.0 vao backend/.env (local: http://localhost:3000)" -ForegroundColor Green

if (Test-Path $VpsEnv) {
    Set-EnvKey -FilePath $VpsEnv -Key "GOOGLE_CLIENT_ID" -Value $clientId
    Set-EnvKey -FilePath $VpsEnv -Key "GOOGLE_CLIENT_SECRET" -Value $clientSecret
    Set-EnvKey -FilePath $VpsEnv -Key "GOOGLE_REDIRECT_URI" -Value "https://cashflowguardai.click/api/auth/google/callback"
    Write-Host "[OK] Da cap nhat dist/vps-backend.env (VPS: https://cashflowguardai.click)" -ForegroundColor Green
}

Write-Host ""
Write-Host "Hoan tat! Khoi dong lai Backend (hoac tai dist/vps-backend.env len VPS) de bat nut 'Tiep tuc voi Google'." -ForegroundColor Cyan
