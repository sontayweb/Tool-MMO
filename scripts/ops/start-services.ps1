# ARMS Enterprise V2.5 — Infrastructure & Stack Startup Script (Windows Native)
$ErrorActionPreference = "Continue"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "     ARMS ENTERPRISE V2.5 - UNIFIED ECOSYSTEM LAUNCHER    " -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Verify Native Windows Services (MongoDB + Redis)
Write-Host "`n[1/4] Checking Windows Services (MongoDB & Redis)..." -ForegroundColor Yellow
foreach ($svcName in @("MongoDB", "Redis", "Memurai")) {
    $svc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
    if ($svc) {
        if ($svc.Status -eq "Running") {
            Write-Host "  [OK] Service $svcName is RUNNING" -ForegroundColor Green
        } else {
            Write-Host "  [WARN] Service $svcName is $($svc.Status). Attempting start..." -ForegroundColor Yellow
            try {
                Start-Service -Name $svcName -ErrorAction Stop
                Write-Host "  [OK] Started $svcName" -ForegroundColor Green
            } catch {
                Write-Host "  [ERR] Cannot start $svcName (run PowerShell as Administrator: net start $svcName)" -ForegroundColor Red
            }
        }
    }
}

# 2. Run Ecosystem Health Pre-flight Check (Read-Only)
Write-Host "`n[2/4] Running Ecosystem Health Check..." -ForegroundColor Yellow
if (Test-Path (Join-Path $RootDir "scripts\ops\ecosystem_health_check.py")) {
    python (Join-Path $RootDir "scripts\ops\ecosystem_health_check.py") --quick
}

# 3. Ensure production builds exist if starting via PM2
Write-Host "`n[3/4] Launching ARMS Enterprise Stack..." -ForegroundColor Yellow
if (Get-Command pm2 -ErrorAction SilentlyContinue) {
    if (-not (Test-Path (Join-Path $RootDir "apps\api\dist\main.js"))) {
        Write-Host "  Building workspaces first..." -ForegroundColor Cyan
        npm run build
    }
    pm2 startOrReload ecosystem.config.js
    pm2 save
    Write-Host "  [OK] PM2 ecosystem started." -ForegroundColor Green
} else {
    Write-Host "  [INFO] PM2 not installed globally. Starting via npm run dev..." -ForegroundColor Yellow
    Write-Host "  (Install PM2 for background daemon mode: npm install -g pm2)" -ForegroundColor Gray
    npm run dev
}

# 4. Status Summary
Write-Host "`n[4/4] Service Summary:" -ForegroundColor Yellow
if (Get-Command pm2 -ErrorAction SilentlyContinue) {
    pm2 status
}
Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host " Dashboard Web : http://localhost:3000" -ForegroundColor Green
Write-Host " REST API      : http://localhost:4000/api (Swagger: /api/docs)" -ForegroundColor Green
Write-Host " CLI Tools     : python apps/shopee-checker/arms_cli.py --help" -ForegroundColor Green
Write-Host " Ngrok Tunnel  : .\scripts\ops\start-tunnel.ps1" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan
