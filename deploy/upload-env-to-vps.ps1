<#
.SYNOPSIS
    Securely uploads local backend/.env and frontend/.env.local to your VPS over SSH (SCP),
    keeping all API keys and secrets out of Git history.

.EXAMPLE
    .\CashFlowSync\deploy\upload-env-to-vps.ps1 -VpsHost "root@103.x.x.x" -RemoteDir "/opt/cashflow-guard-ai"
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$VpsHost,

    [string]$RemoteDir = "/opt/cashflow-guard-ai",

    [int]$Port = 22
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$BackendEnv = Join-Path $RepoRoot "backend\.env"
$FrontendEnv = Join-Path $RepoRoot "frontend\.env.local"

if (-not (Test-Path $BackendEnv)) {
    throw "Khong tim thay file $BackendEnv"
}
if (-not (Test-Path $FrontendEnv)) {
    throw "Khong tim thay file $FrontendEnv"
}

Write-Host "[1/3] Tao thu muc dich tren VPS ($VpsHost`:$RemoteDir)..." -ForegroundColor Cyan
ssh -p $Port $VpsHost "mkdir -p '$RemoteDir/backend' '$RemoteDir/frontend'"

Write-Host "[2/3] Tai len backend/.env va frontend/.env.local qua kenh ma hoa SSH..." -ForegroundColor Cyan
scp -P $Port $BackendEnv "${VpsHost}:${RemoteDir}/backend/.env"
scp -P $Port $FrontendEnv "${VpsHost}:${RemoteDir}/frontend/.env.local"

Write-Host "[3/3] Khoa quyen file (chmod 600) tren VPS..." -ForegroundColor Cyan
ssh -p $Port $VpsHost "chmod 600 '$RemoteDir/backend/.env' '$RemoteDir/frontend/.env.local'"

Write-Host "Hoan tat! Bay gio ban co the chay lenh deploy tren VPS:" -ForegroundColor Green
Write-Host "  ssh -p $Port $VpsHost 'sudo bash $RemoteDir/deploy/vps-deploy.sh'" -ForegroundColor Yellow
