# Chrome Live 一键安装与连接向导 (v0.2.4)

本目录提供跨平台（Windows + macOS / Linux）的零依赖引导工具，用于解决接入 `chrome-live-for-antigravity` 时常见的三个卡点：

1. **前置依赖检查与安装**：自动检测 `Node.js >= 20` 与 `Git`（Windows 支持一键调用 `winget` 安装 `OpenJS.NodeJS.LTS` / `Git.Git`）。
2. **仓库与插件自动装载**：自动克隆 `CHANPAJN/chrome-live-for-antigravity` 到 `~/.gemini/antigravity/tools/chrome-live-for-antigravity`，并依次执行 `setup`、`install --with-plugin` 与 `start`。
3. **合规人工交接与实时状态监控**：绝不篡改 Chrome `Preferences` / `Secure Preferences` 或绕过安全边界；自动将隐藏目录 `.gemini` 下的 `extension` 路径复制到剪贴板、尝试打开 `chrome://extensions` 与 `extension/` 文件夹，并轮询本机 `http://127.0.0.1:28196/api/health`（带 HMAC-SHA256 本地签名，兼容旧版 `/health`），连接成功后自动提示就绪。

---

## Windows (`ChromeLiveAutoSetup.exe`)

基于 Windows 10/11 内置的 .NET Framework 4.x `csc.exe` 编译，无需安装 Visual Studio 或 NuGet 包。

### 直接运行

双击 `dist/ChromeLiveAutoSetup.exe`，或通过命令行执行非交互式健康检查：

```powershell
# 正常打开 GUI 向导
.\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe

# 非交互式自检（写出 JSON 并返回退出码：0=扩展已连接, 2=守护进程在线但扩展未连接, 3=守护进程未启动）
.\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe --check .\health-check.json
```

### SHA-256 校验与 SmartScreen 提示说明

> [!NOTE]
> **未签名个人开源程序提示**：`ChromeLiveAutoSetup.exe` 为个人开源项目构建，未购买商业 Authenticode 代码签名证书。首次下载运行时，Windows Defender SmartScreen 可能会弹出「Windows 已保护你的电脑」提示；点击「更多信息 -> 仍要运行」前，请先核对发布页附带的 `ChromeLiveAutoSetup.exe.sha256`，或直接参考下方步骤**从源码本地编译**以实现 100% 透明自检。

```powershell
# 校验下载产物的 SHA-256 指纹（应与 ChromeLiveAutoSetup.exe.sha256 完全一致）
Get-FileHash -LiteralPath .\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe -Algorithm SHA256
Get-Content .\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe.sha256
```

### 本地从源码编译

任意 Windows 10 / 11 机器均可直接运行构建脚本（无需额外安装编译器），同时生成 `.exe` 与 `.exe.sha256` 清单：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\chrome-live-setup\build.ps1
```

编译产物默认输出到 `tools/chrome-live-setup/dist/ChromeLiveAutoSetup.exe` 与 `tools/chrome-live-setup/dist/ChromeLiveAutoSetup.exe.sha256`（`dist/` 已在 `.gitignore` 中忽略，建议随 GitHub Release 一并分发）。

---

## macOS / Linux (`setup-chrome-live.sh` & `Setup-ChromeLive.command`)

为 macOS 与 Linux 用户提供同等能力的零依赖 Shell 向导（使用系统自带 `bash` 与 `node` 内联脚本完成 HMAC-SHA256 `/api/health` 探测，剪贴板支持 `pbcopy` / `wl-copy` / `xclip` / `xsel`，目录/浏览器打开支持 `open` / `xdg-open`）：

```bash
# macOS / Linux 命令行交互式向导
bash ./tools/chrome-live-setup/setup-chrome-live.sh

# 非交互式诊断（输出 JSON；退出码 0=已连接, 2=守护进程在线但扩展未连接, 3=守护进程未启动）
bash ./tools/chrome-live-setup/setup-chrome-live.sh --check
```

macOS 用户也可以在访达（Finder）中直接双击 `tools/chrome-live-setup/Setup-ChromeLive.command` 启动终端向导（首次运行前若无执行权限可执行 `chmod +x tools/chrome-live-setup/Setup-ChromeLive.command tools/chrome-live-setup/setup-chrome-live.sh`）。
