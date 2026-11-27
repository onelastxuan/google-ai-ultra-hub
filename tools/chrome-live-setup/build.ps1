#Requires -Version 5.1
<#
.SYNOPSIS
    Build ChromeLiveAutoSetup.exe using the built-in .NET Framework 4.x C# compiler (csc.exe).
.DESCRIPTION
    Zero external NuGet or SDK dependencies required. Compiles ChromeLiveAutoSetup.cs into
    tools/chrome-live-setup/dist/ChromeLiveAutoSetup.exe with /target:winexe.
#>

[CmdletBinding()]
param(
    [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"

if (-not $OutDir) {
    $OutDir = Join-Path $PSScriptRoot "dist"
}

$SourceFile = Join-Path $PSScriptRoot "ChromeLiveAutoSetup.cs"
if (-not (Test-Path -LiteralPath $SourceFile -PathType Leaf)) {
    Write-Error "Source file not found: $SourceFile"
    exit 1
}

function Find-CscCompiler {
    $preferred = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if (Test-Path -LiteralPath $preferred -PathType Leaf) {
        return $preferred
    }

    $roots = @(
        (Join-Path $env:WINDIR "Microsoft.NET\Framework64"),
        (Join-Path $env:WINDIR "Microsoft.NET\Framework")
    )
    foreach ($root in $roots) {
        if (Test-Path -LiteralPath $root -PathType Container) {
            $candidates = Get-ChildItem -Path $root -Directory -Filter "v4*" |
                Sort-Object Name -Descending
            foreach ($dir in $candidates) {
                $csc = Join-Path $dir.FullName "csc.exe"
                if (Test-Path -LiteralPath $csc -PathType Leaf) {
                    return $csc
                }
            }
        }
    }
    return $null
}

$CscPath = Find-CscCompiler
if (-not $CscPath) {
    Write-Error "Could not locate .NET Framework 4.x csc.exe under $env:WINDIR\Microsoft.NET."
    exit 1
}

if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$ExePath = Join-Path $OutDir "ChromeLiveAutoSetup.exe"

Write-Host "[build] Compiler : $CscPath" -ForegroundColor Cyan
Write-Host "[build] Source   : $SourceFile" -ForegroundColor Cyan
Write-Host "[build] Output   : $ExePath" -ForegroundColor Cyan

$cscArgs = @(
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/utf8output",
    "/r:System.dll",
    "/r:System.Drawing.dll",
    "/r:System.Windows.Forms.dll",
    "/out:$ExePath",
    $SourceFile
)

& $CscPath @cscArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error "csc.exe failed with exit code $LASTEXITCODE"
    exit $LASTEXITCODE
}

$fileInfo = Get-Item -LiteralPath $ExePath
Write-Host ("[build] OK: {0} ({1:N0} bytes)" -f $fileInfo.FullName, $fileInfo.Length) -ForegroundColor Green

$ShaPath = "$ExePath.sha256"
$hashHex = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
$shaLine = "$hashHex  $($fileInfo.Name)`n"
[System.IO.File]::WriteAllText($ShaPath, $shaLine, [System.Text.UTF8Encoding]::new($false))
Write-Host ("[build] SHA-256: {0} -> {1}" -f $hashHex, $ShaPath) -ForegroundColor Green
