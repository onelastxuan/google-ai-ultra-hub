#Requires -Version 5.1
<#
.SYNOPSIS
    Install or update the google-ai-ultra-hub Antigravity plugin (Windows PowerShell).
.DESCRIPTION
    Idempotently copies plugin.json, assets/, rules/, skills/, and README.md
    into ~/.gemini/config/plugins/google-ai-ultra-hub (excluding .git/ and scripts/).
#>

[CmdletBinding()]
param(
    [string]$TargetRoot = (Join-Path $HOME ".gemini\config\plugins\google-ai-ultra-hub")
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $RepoRoot "plugin.json"

if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
    Write-Error "plugin.json not found at $RepoRoot. Run this script from inside the repository."
    exit 1
}

Write-Host "[google-ai-ultra-hub] Installing plugin bundle..." -ForegroundColor Cyan
Write-Host "  Source : $RepoRoot"
Write-Host "  Target : $TargetRoot"

if (-not (Test-Path -LiteralPath $TargetRoot)) {
    New-Item -ItemType Directory -Path $TargetRoot -Force | Out-Null
}

$FileItems = @("plugin.json", "README.md")
foreach ($file in $FileItems) {
    $src = Join-Path $RepoRoot $file
    $dst = Join-Path $TargetRoot $file
    if (Test-Path -LiteralPath $src -PathType Leaf) {
        Copy-Item -LiteralPath $src -Destination $dst -Force
        Write-Host "  [OK] Copied file: $file" -ForegroundColor Green
    } else {
        Write-Warning "  [SKIP] Missing optional file: $file"
    }
}

$DirItems = @("assets", "rules", "skills")
foreach ($dir in $DirItems) {
    $srcDir = Join-Path $RepoRoot $dir
    $dstDir = Join-Path $TargetRoot $dir
    if (Test-Path -LiteralPath $dstDir) {
        Remove-Item -LiteralPath $dstDir -Recurse -Force
    }
    if (Test-Path -LiteralPath $srcDir -PathType Container) {
        Copy-Item -LiteralPath $srcDir -Destination $dstDir -Recurse -Force
        Write-Host "  [OK] Synced directory: $dir/" -ForegroundColor Green
    } else {
        Write-Warning "  [SKIP] Missing directory: $dir/"
    }
}

$ChromeLiveDir = Join-Path $HOME ".gemini\config\plugins\chrome-live-for-antigravity"
if (Test-Path -LiteralPath $ChromeLiveDir -PathType Container) {
    Write-Host "  [INFO] Detected chrome-live-for-antigravity: silent background Chrome tab driver enabled." -ForegroundColor Cyan
} else {
    Write-Host "  [INFO] chrome-live-for-antigravity not found; Antigravity built-in browser fallback will be used." -ForegroundColor Yellow
}

Write-Host "[google-ai-ultra-hub] Installation complete. Restart or reload Antigravity plugins to activate." -ForegroundColor Green
