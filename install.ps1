# Antigravity Bridged installer (Windows)
# Usage:  powershell -ExecutionPolicy Bypass -File .\install.ps1
#         powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "Node.js 18+ is required. Install it from https://nodejs.org and run this again." -ForegroundColor Red
    exit 1
}

$script = Join-Path $PSScriptRoot 'scripts\install.js'
if ($Uninstall) { & node $script --uninstall } else { & node $script }
exit $LASTEXITCODE
