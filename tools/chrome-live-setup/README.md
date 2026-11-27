# ChromeLiveAutoSetup.exe — Windows 一键安装与连接向导

`ChromeLiveAutoSetup.exe` 是一个零外部依赖的原生 Windows WinForms 引导工具（基于 Windows 10/11 内置的 .NET Framework 4.x `csc.exe` 编译，无需安装 Visual Studio 或 NuGet 包），用于解决 Windows 用户配置 `chrome-live-for-antigravity` 时常见的三个卡点：

1. **前置依赖检查与安装**：自动检测 `Node.js >= 20` 与 `Git`，缺失时支持一键调用 `winget` 安装（`OpenJS.NodeJS.LTS` / `Git.Git`）。
2. **仓库与插件自动装载**：自动克隆 `CHANPAJN/chrome-live-for-antigravity` 到 `%USERPROFILE%\.gemini\antigravity\tools\chrome-live-for-antigravity`，并依次执行 `setup`、`install --with-plugin` 与 `start`，日志实时回显不卡界面。
3. **合规人工交接与实时状态监控**：绝不篡改 Chrome `Preferences` / `Secure Preferences` 或绕过安全边界；自动将隐藏目录 `.gemini` 下的 `extension` 路径复制到剪贴板、支持置顶窗口、一键打开 `chrome://extensions` / `edge://extensions` / 资源管理器文件夹，并每 1.5 秒轮询本机 `http://127.0.0.1:28196/api/health`（带 HMAC-SHA256 本地签名），连接成功后自动变绿提示。

---

## 直接运行

双击编译好的 `dist/ChromeLiveAutoSetup.exe`，或通过命令行进行非交互式健康检查：

```powershell
# 正常打开 GUI 向导
.\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe

# 非交互式自检（写出 JSON 并返回退出码：0=扩展已连接, 2=守护进程在线但扩展未连接, 3=守护进程未启动）
.\tools\chrome-live-setup\dist\ChromeLiveAutoSetup.exe --check .\health-check.json
```

---

## 本地从源码编译

任意 Windows 10 / 11 机器均可直接运行构建脚本（无需额外安装编译器）：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\chrome-live-setup\build.ps1
```

编译产物默认输出到 `tools/chrome-live-setup/dist/ChromeLiveAutoSetup.exe`（该目录已在 `.gitignore` 中忽略，建议作为 GitHub Release 附件分发）。
