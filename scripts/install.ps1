#Requires -Version 5.1
<#
.SYNOPSIS
    Install or update the google-ai-ultra-hub Antigravity plugin (Windows PowerShell).
.DESCRIPTION
    Idempotently copies plugin.json, mcp_config.json, README.md, README.en.md,
    assets/, rules/, skills/, and mcp-server/ into
    ~/.gemini/config/plugins/google-ai-ultra-hub (excluding .git/, scripts/, tests/, .github/).
    Rewrites __PLUGIN_ROOT__ and ${PLUGIN_DIR} in the installed mcp_config.json
    with the JSON-safe forward-slashed installation path.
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

$ResolvedTarget = (Resolve-Path -LiteralPath $TargetRoot).Path
$JsonSafeRoot = $ResolvedTarget.Replace('\', '/').TrimEnd('/')

$FileItems = @("plugin.json", "mcp_config.json", "README.md", "README.en.md")
foreach ($file in $FileItems) {
    $src = Join-Path $RepoRoot $file
    $dst = Join-Path $ResolvedTarget $file
    if (Test-Path -LiteralPath $src -PathType Leaf) {
        Copy-Item -LiteralPath $src -Destination $dst -Force
        Write-Host "  [OK] Copied file: $file" -ForegroundColor Green
    } else {
        Write-Warning "  [SKIP] Missing optional file: $file"
    }
}

$InstalledMcpConfig = Join-Path $ResolvedTarget "mcp_config.json"
if (Test-Path -LiteralPath $InstalledMcpConfig -PathType Leaf) {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $mcpContent = [System.IO.File]::ReadAllText($InstalledMcpConfig, $utf8NoBom)
    $updatedContent = $mcpContent.Replace("__PLUGIN_ROOT__", $JsonSafeRoot).Replace('${PLUGIN_DIR}', $JsonSafeRoot)
    if ($updatedContent -ne $mcpContent) {
        [System.IO.File]::WriteAllText($InstalledMcpConfig, $updatedContent, $utf8NoBom)
        Write-Host "  [OK] Configured mcp_config.json root -> $JsonSafeRoot" -ForegroundColor Green
    }
}

$DirItems = @("assets", "rules", "skills", "mcp-server")
foreach ($dir in $DirItems) {
    $srcDir = Join-Path $RepoRoot $dir
    $dstDir = Join-Path $ResolvedTarget $dir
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

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd) {
    $NodeVersionRaw = (& node -v 2>$null)
    Write-Host "  [INFO] Detected Node.js $NodeVersionRaw for local MCP server." -ForegroundColor Cyan
} else {
    Write-Warning "  [WARN] Node.js (>=20) not found on PATH; google-ai-ultra-hub MCP server requires Node.js >=20."
}

$ChromeLiveDir = Join-Path $HOME ".gemini\config\plugins\chrome-live-for-antigravity"
if (Test-Path -LiteralPath $ChromeLiveDir -PathType Container) {
    Write-Host "  [INFO] Detected chrome-live-for-antigravity: silent background Chrome tab driver enabled." -ForegroundColor Cyan
} else {
    Write-Host "  [INFO] chrome-live-for-antigravity not found; Antigravity built-in browser fallback will be used." -ForegroundColor Yellow
}

Write-Host "[google-ai-ultra-hub] Installation complete. Restart or reload Antigravity plugins to activate." -ForegroundColor Green
