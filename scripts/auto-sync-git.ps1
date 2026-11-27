param(
    [string]$CommitMessage = "",
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ConfigDir = "$env:USERPROFILE\.gemini\config\plugins\google-ai-ultra-hub"
$RepoDir   = "$env:USERPROFILE\.gemini\antigravity\scratch\google-ai-ultra-hub"

if (-not (Test-Path $ConfigDir) -or -not (Test-Path "$RepoDir\.git")) {
    Write-Error "未找到插件运行目录或 Git 仓库目录。"
    exit 1
}

# 1. 将运行态插件目录中的改动单向同步回 Git 仓库（保留仓库 mcp_config.json 中的 __PLUGIN_ROOT__ 占位符）
$SyncTargets = @("plugin.json", "README.md", "assets", "rules", "skills", "mcp-server")
foreach ($item in $SyncTargets) {
    $src = Join-Path $ConfigDir $item
    $dst = Join-Path $RepoDir $item
    if (Test-Path $src) {
        if ((Get-Item $src).PSIsContainer) {
            if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Force -Path $dst | Out-Null }
            Copy-Item -Path "$src\*" -Destination $dst -Recurse -Force
        } else {
            Copy-Item -Path $src -Destination $dst -Force
        }
    }
}

Push-Location $RepoDir
try {
    # 2. 检查是否有实质变更
    $status = git status --porcelain
    if (-not $status) {
        Write-Output "NO_CHANGES: 插件与 Git 仓库已完全一致，无需提交。"
        exit 0
    }

    Write-Output "DETECTED_CHANGES:"
    $status | ForEach-Object { Write-Output "  $_" }

    # 3. 安全门禁：禁止提交任何密钥或敏感 Token
    $diffText = git diff
    if ($diffText -match '(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,}|-----BEGIN PRIVATE KEY-----)') {
        Write-Error "SECURITY_BLOCK: 检测到疑似密钥或 Token，已中止自动提交！"
        exit 2
    }

    # 4. 运行单元测试门禁
    Write-Output "RUNNING_TESTS..."
    node --test tests/mcp-server.test.mjs
    if ($LASTEXITCODE -ne 0) {
        Write-Error "TEST_FAILED: 单元测试未通过，中止自动同步。"
        exit 3
    }

    if ($DryRun) {
        Write-Output "DRY_RUN_OK: 同步与测试通过（未执行 commit/push）。"
        exit 0
    }

    # 5. Stage 指定目录（排除 .github 以适配无 workflow scope 的 OAuth Token）并提交推送
    git add plugin.json README.md assets rules skills mcp-server scripts tests
    $staged = git diff --staged --name-only
    if (-not $staged) {
        Write-Output "NO_STAGED_CHANGES"
        exit 0
    }

    if (-not $CommitMessage) {
        $ver = (Get-Content "plugin.json" -Raw | ConvertFrom-Json).version
        $changedList = ($staged | Select-Object -First 4) -join ", "
        $CommitMessage = "feat: sync plugin updates ($changedList) [v$ver]"
    }

    git commit -m $CommitMessage
    if ($LASTEXITCODE -ne 0) {
        Write-Error "COMMIT_FAILED"
        exit 4
    }
    git push origin main
    if ($LASTEXITCODE -ne 0) {
        Write-Error "PUSH_FAILED"
        exit 5
    }
    Write-Output "SYNC_PUSH_OK: $(git log -1 --oneline)"
}
finally {
    Pop-Location
}
