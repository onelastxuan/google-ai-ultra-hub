#Requires -Version 5.1
<#
.SYNOPSIS
    One-click launcher for the Google AI Ultra Hub MCP Playground Web Demo.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\run_demo.ps1
    powershell -ExecutionPolicy Bypass -File .\run_demo.ps1 -Port 8102
#>

[CmdletBinding()]
param(
    [int]$Port = 8102,
    [string]$HostAddress = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$RepoRoot = $PSScriptRoot
$ServerScript = Join-Path $RepoRoot "demo\server.mjs"

if (-not (Test-Path -LiteralPath $ServerScript -PathType Leaf)) {
    Write-Error "Demo server not found at $ServerScript"
    exit 1
}

function Resolve-NodeBinary {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }
    $candidates = @(
        (Join-Path $env:USERPROFILE ".codex-cli\node.exe"),
        "C:\Program Files\nodejs\node.exe",
        (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }
    return $null
}

$NodeBin = Resolve-NodeBinary
if (-not $NodeBin) {
    Write-Error "Node.js (>=20) was not found in PATH or standard locations. Please install Node.js first."
    exit 1
}

$NodeVersion = (& $NodeBin -v 2>$null)
if ($NodeVersion -match '^v?(\d+)\.') {
    $MajorVersion = [int]$Matches[1]
    if ($MajorVersion -lt 20) {
        Write-Error "Node.js >= 20 is required, but found $NodeVersion at $NodeBin"
        exit 1
    }
} else {
    Write-Error "Unable to determine Node.js version from $NodeBin ($NodeVersion)"
    exit 1
}
$AccessUrl = "http://${HostAddress}:${Port}"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Google AI Ultra Hub · MCP Playground Web Demo" -ForegroundColor Cyan
Write-Host " Node.js : $NodeBin ($NodeVersion)" -ForegroundColor Gray
Write-Host " URL     : $AccessUrl" -ForegroundColor Green
Write-Host " Mode    : Real stdio JSON-RPC 2.0 (isolated temp sandbox)" -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Press Ctrl+C to stop the server." -ForegroundColor Yellow

& $NodeBin $ServerScript --port $Port --host $HostAddress
exit $LASTEXITCODE
