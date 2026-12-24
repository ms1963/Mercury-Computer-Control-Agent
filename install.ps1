# ==============================================================================
# Mercury Computer Control Agent (MCCA) — Windows One-Line PowerShell Installer
# Repository: https://github.com/ms1963/Mercury-Computer-Control-Agent
# ==============================================================================
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "  Mercury Computer Control Agent (MCCA)" -ForegroundColor Cyan
Write-Host "  Sovereign, Multi-Seat Autonomous Computer Use Agent" -ForegroundColor White
Write-Host "  https://github.com/ms1963/Mercury-Computer-Control-Agent" -ForegroundColor Gray
Write-Host "=================================================================" -ForegroundColor Cyan

# 1. Check Node.js runtime >= 22.13.0 (node:sqlite without a flag; 23.x needs 23.4+)
Write-Host "➜ Checking Node.js runtime..." -ForegroundColor Cyan
try {
    $nodeVersionRaw = node -v
    $nodeVersion = $nodeVersionRaw.TrimStart('v')
    $majorVersion = [int]($nodeVersion.Split('.')[0])
    $minorVersion = [int]($nodeVersion.Split('.')[1])
    if ($majorVersion -lt 22 -or ($majorVersion -eq 22 -and $minorVersion -lt 13) -or ($majorVersion -eq 23 -and $minorVersion -lt 4)) {
        Write-Warning "Detected Node.js v$nodeVersion. MCCA requires Node.js >= 22.13.0."
        Write-Host "Please download Node.js 22.13+ (LTS) from https://nodejs.org/" -ForegroundColor Yellow
        exit 1
    }
    Write-Host "✔ Node.js $nodeVersionRaw detected and verified." -ForegroundColor Green
} catch {
    Write-Error "Node.js is not installed or not found in PATH. Please install Node.js >= 22.13.0 from https://nodejs.org/"
    exit 1
}

# 2. Setup install directories
$InstallDir = Join-Path $HOME ".mcca\repo"
$BinDir = Join-Path $HOME "AppData\Local\Microsoft\WindowsApps"
if (-not (Test-Path $BinDir)) {
    $BinDir = Join-Path $HOME ".mcca\bin"
    New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
    $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($UserPath -notlike "*$BinDir*") {
        [Environment]::SetEnvironmentVariable("Path", "$UserPath;$BinDir", "User")
    }
}

# 3. Clone or Update Repository
if (Test-Path (Join-Path $InstallDir ".git")) {
    Write-Host "➜ Updating existing MCCA repository..." -ForegroundColor Cyan
    Push-Location $InstallDir
    git pull --quiet --ff-only origin main
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Could not update $InstallDir (network error or local changes). The existing version stays installed; run git -C $InstallDir status to see why."
    }
    Pop-Location
} else {
    Write-Host "➜ Cloning MCCA repository into $InstallDir..." -ForegroundColor Cyan
    if (Test-Path $InstallDir) { Remove-Item -Recurse -Force $InstallDir }
    git clone --depth 1 https://github.com/ms1963/Mercury-Computer-Control-Agent.git $InstallDir --quiet
    if ($LASTEXITCODE -ne 0) {
        Write-Error "git clone failed; MCCA was not installed. Check your network connection and that git is installed."
        exit 1
    }
}

# 4. Generate mcca.cmd executable wrapper
$CmdPath = Join-Path $BinDir "mcca.cmd"
$ScriptContent = "@echo off`r`nnode --experimental-strip-types --disable-warning=ExperimentalWarning `"$InstallDir\bin\mcca.ts`" %*"
Set-Content -Path $CmdPath -Value $ScriptContent -Force

Write-Host "`n🎉 MCCA successfully installed for Windows!" -ForegroundColor Green
Write-Host "To configure your perception engine (OpenRouter, Ollama, LMStudio, etc.):" -ForegroundColor White
Write-Host "  mcca setup" -ForegroundColor Yellow
Write-Host "To start the interactive shell:" -ForegroundColor White
Write-Host "  mcca shell`n" -ForegroundColor Yellow
