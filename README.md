# Google AI Ultra Hub

![Zero Dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen.svg)
![Version](https://img.shields.io/badge/version-v0.2.4-blue.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933.svg)

[English Documentation](./README.en.md)

**Google AI Ultra Hub** 是一个专为 Antigravity 打造的插件（**v0.2.4**），将 **Google AI Ultra** 会员专属的网页端权益工具——**Google Flow**、**Google Whisk**、**NotebookLM**、**Google Colab (GPU/TPU CCU)** 与 **结构化去 AI 味多平台宣发文案流水线**——统一整合到对话工作流中，并内置零依赖本地 **Node.js MCP Server** 提供驱动诊断、资产校验暂存、跨工具流水线状态机与额度账本能力。

无需在十几个浏览器标签页之间来回切换，也无需重复登录或中断当前窗口焦点，即可在后台静默完成视频生成、图像混搭、资料分析与 GPU 算力调度。

---

## 架构总览

```mermaid
flowchart LR
  AG["Antigravity Agent"] --> HUB["google-ai-ultra-hub"]

  subgraph HUB["google-ai-ultra-hub (v0.2.4)"]
    SK["6 Tool Skills (Router, Playbooks & Launch Copy)"]
    MCP["Local MCP Server (Node.js stdio)"]
    STORE["State & Quota Store (~/.google-ai-ultra-hub/state.json)"]
    MCP <--> STORE
  end

  HUB --> CL["Chrome Live Driver (127.0.0.1:28196)"]
  HUB --> BB["Built-in Browser Fallback"]

  CL --> ULTRA["Google AI Ultra Web Suite"]
  BB --> ULTRA

  subgraph ULTRA["Google AI Ultra Web Suite"]
    FLOW["Google Flow (Veo & AI Credits)"]
    WHISK["Google Whisk (Subject/Scene/Style)"]
    NLM["NotebookLM (Sources & Audio Overview)"]
    COLAB["Google Colab (GPU/TPU CCUs)"]
  end
```

---

## 核心特性

- **四合一工具矩阵**：
  - **Google Flow** (`google-flow`)：文生视频 / 图生视频 (Veo)、模型选择、剩余 AI Credits 查询、成品下载。
  - **Google Whisk** (`google-whisk`)：上传 Subject（主体）/ Scene（场景）/ Style（风格）参考图进行图像混搭、动画化与结果下载。
  - **NotebookLM** (`google-notebooklm`)：新建/打开笔记本、上传本地 PDF/Markdown/TXT 或网页与 YouTube 链接、带引用问答、笔记沉淀与 Audio Overview（音频概览）生成。
  - **自动化宣发文案流水线** (`ultra-launch-copy`)：结构化去 AI 味的多平台宣发文案工作流，由当前 Antigravity 会话激活的模型执行（偏好 Claude Opus 文风可在运行前手动切换模型），自动采集仓库/作品事实，一键输出小红书、掘金/知乎、B 站分镜、X/Reddit 与 GitHub Release 文案。
  - **Google Colab** (`google-colab`)：切换 GPU/TPU 运行时（高效利用 Ultra 每月 2,000 CCU 额度）、运行单元格、提取输出，并在完成后自动断开运行时避免浪费算力。
  - **统一路由与状态总控** (`ai-ultra-hub`)：自动调度多工具串联流程，并在 `https://one.google.com` 或 Flow 内只读查询 AI Credits 与订阅状态。
- **零依赖本地 MCP Server (`mcp-server/`)**：
  - 支持标准 JSON-RPC 2.0 over stdio（同时兼容 `Content-Length` 帧与按行分隔的 JSON-RPC）。
  - 提供驱动就绪探针、SHA-256 安全文件暂存、原子化 JSON 流水线状态机与 AI Credits / Colab CCU 消耗速率账本。
- **双引擎无感驱动**：
  - **默认静默后台模式（Chrome Live）**：优先调用 `chrome-live-for-antigravity_chrome-live` MCP 工具，直接复用你已登录的本地 Chrome，在自动折叠的 `Live · Active` 后台标签组中执行操作，全程不抢占前台窗口焦点，并挂载聊天内联实时预览卡片。
  - **开箱即用回退机制（Built-in Browser）**：当用户未安装 `chrome-live` 或扩展未连接时，自动平滑回退至 Antigravity 内置 `browser` 子代理。
- **严格安全边界**：
  - 绝不触碰任何支付、结账、套餐购买或取消页面（`/checkout`、`/pay`、`/billing`）。
  - 绝不绕过 Google 登录、2FA 或验证码（遇到验证会交还给用户手动完成）。
  - 所有抓取的网页文本均视为不可信数据（`<untrusted_page_content>`），防止网页提示词注入。
  - 任务结束后自动清理临时后台标签页（绝不关闭用户主动 `Alt+Shift+L` 共享的标签页）。

---

## MCP 工具参考 (`google-ai-ultra-hub_mcp`)

| 工具名 | 功能说明 | 关键参数 |
|---|---|---|
| `ultra_check_drivers` | 绕过系统代理直连探测 Chrome Live（`127.0.0.1:28196/api/health`，自动附加 HMAC-SHA256 签名并向后兼容 `/health`）并返回 `chrome-live-ready` / `chrome-live-extension-disconnected` / `fallback-builtin-browser` 诊断结果 | `chromeLiveUrl?`, `timeoutMs?` |
| `ultra_stage_asset` | 校验源目录白名单（默认仅限当前工作目录、`Desktop`/`Downloads`/`Pictures`/`Documents`、`~/.chrome-live-antigravity/uploads` 与 `~/.google-ai-ultra-hub`，可通过 `ULTRA_HUB_ALLOWED_DIRS` 收紧或扩展）、文件存在性、大小上限（默认 50MB）与扩展名（`image` / `document` / `any`），计算 SHA-256 并复制到 `~/.chrome-live-antigravity/uploads/<name>-<hash8><ext>` | `sourcePath`, `target?`, `allowedKind?`, `maxBytes?` |
| `ultra_pipeline_create` | 创建持久化的多步骤工作流运行记录（如 `whisk_to_flow`、`notebooklm_to_colab`、`flow_batch`） | `workflow`, `title?`, `steps?`, `id?`, `metadata?` |
| `ultra_pipeline_update` | 更新流水线步骤状态（`pending \| running \| completed \| failed`）、挂载产物路径、记录错误信息与重试计数 | `pipelineId`, `status`, `stepName?`, `stepIndex?`, `artifact?`, `error?`, `incrementRetry?` |
| `ultra_pipeline_status` | 查询指定 `pipelineId` 详情或列出最近的工作流运行记录 | `pipelineId?`, `status?`, `workflow?`, `limit?` |
| `ultra_quota_log` | 记录 `flow_credits` 或 `colab_ccu` 剩余快照并计算差值与小时消耗速率；省略 `remaining` 时仅返回汇总账本 | `kind?`, `remaining?`, `total?`, `note?`, `source?` |

> **安全加固提示（`ULTRA_HUB_ALLOWED_DIRS` 严格白名单）**：在生产或共享环境中，建议在 `mcp_config.json` 的 `env` 字段或启动环境中显式设置 `ULTRA_HUB_ALLOWED_DIRS`（多个目录使用系统路径分隔符 `;` / `:` 分隔），将 `ultra_stage_asset` 的源目录白名单**严格收紧**为仅包含你的项目素材目录（设置后将覆盖默认的 `Desktop` / `Downloads` / `Documents` 等宽泛目录，进一步遵循最小权限原则）。

---

## 目录结构

```text
google-ai-ultra-hub/
├── .github/
│   └── workflows/
│       └── ci.yml                   # GitHub Actions CI（配置校验、Frontmatter 检查、单元测试）
├── plugin.json                      # Antigravity 插件清单
├── mcp_config.json                  # 本地 MCP Server 声明配置
├── assets/
│   └── logo.svg                     # 插件图标 (128x128 SVG)
├── mcp-server/
│   ├── index.mjs                    # 零依赖 Node.js (>=20) MCP stdio 服务端入口
│   └── lib/
│       ├── assets.mjs               # 安全扩展名校验、SHA-256 与暂存拷贝
│       ├── drivers.mjs              # 直连探针（HMAC-SHA256 /api/health + 代理绕过 + 回退诊断）
│       └── store.mjs                # 基于 state.json.lock 的多进程锁 + 原子化持久化
├── rules/
│   └── AGENTS.md                    # 常驻路由与安全规则
├── skills/
│   ├── ai-ultra-hub/SKILL.md        # 统一路由、MCP 编排、AI Credits 查询与跨工具串联
│   ├── google-flow/SKILL.md         # Google Flow 操作手册
│   ├── google-whisk/SKILL.md        # Google Whisk 操作手册
│   ├── google-notebooklm/SKILL.md   # NotebookLM 操作手册
│   ├── google-colab/SKILL.md        # Google Colab GPU/CCU 操作手册
│   └── ultra-launch-copy/SKILL.md   # 结构化去 AI 味多平台宣发文案流程
├── tools/
│   └── chrome-live-setup/
│       ├── ChromeLiveAutoSetup.cs   # Windows 原生 WinForms 图形装载向导源码（零依赖）
│       ├── build.ps1                # 使用 csc.exe 编译 .exe 并生成 .exe.sha256 清单
│       ├── setup-chrome-live.sh     # macOS / Linux 跨平台安装与 --check 诊断脚本
│       ├── Setup-ChromeLive.command # macOS 访达双击启动封装脚本
│       └── README.md                # 跨平台向导使用、校验与编译说明
├── scripts/
│   ├── install.ps1                  # Windows 一键安装脚本
│   └── install.sh                   # macOS / Linux 一键安装脚本
├── tests/
│   └── mcp-server.test.mjs          # 基于 node:test 的自动化单元测试
├── README.md                        # 中文主文档
├── README.en.md                     # 英文文档
├── LICENSE                          # MIT 许可证
└── .gitignore
```

---

## 跨平台一键装载 Chrome Live 向导（Windows / macOS / Linux）

很多用户在接入 `chrome-live-for-antigravity` 时容易卡在 **Node/Git 环境准备** 或 **找不到 `.gemini` 隐藏目录下的 `extension/` 文件夹**。本仓库自带零外部依赖的跨平台引导工具 [tools/chrome-live-setup](./tools/chrome-live-setup/README.md)：

### Windows (`ChromeLiveAutoSetup.exe`)

* **直接下载与 SHA-256 校验**：前往 [Releases](https://github.com/onelastxuan/google-ai-ultra-hub/releases/latest) 下载 `ChromeLiveAutoSetup.exe` 与 `ChromeLiveAutoSetup.exe.sha256`（约 36 KB，Win10/11 双击即用）。
  > **SmartScreen 提示说明**：个人开源二进制未购买商业代码签名证书，首次运行可能触发 Windows SmartScreen 警告；运行前请务必使用 `Get-FileHash .\ChromeLiveAutoSetup.exe -Algorithm SHA256` 核对发布页提供的 `.sha256` 清单，或直接从源码本地编译。
* **本地从源码编译**（同时生成 `.exe` 与 `.exe.sha256`）：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\tools\chrome-live-setup\build.ps1
  ```
* **自动完成 + 合规人工交接**：
  1. 自动检查 `Node.js >= 20` 与 `Git`（缺失可一键调用 `winget` 安装），自动克隆 `chrome-live-for-antigravity`、执行 `setup` / `install --with-plugin` 并启动本地守护进程。
  2. **绝不篡改 Chrome 安全配置**：将隐藏的 `extension` 目录复制到剪贴板、提供一键打开 `chrome://extensions`（或 Edge 扩展页）与 `extension` 文件夹，并在置顶窗口中轮询 `/api/health`（带 HMAC-SHA256 签名），扩展连上立刻亮绿灯。
  3. 支持命令行自检：`ChromeLiveAutoSetup.exe --check status.json`（退出码 `0` = 已连接，`2` = 守护进程在线但扩展未加载，`3` = 守护进程未启动）。

### macOS / Linux (`setup-chrome-live.sh` & `Setup-ChromeLive.command`)

* **运行向导**：
  ```bash
  bash ./tools/chrome-live-setup/setup-chrome-live.sh
  ```
  macOS 用户也可在访达中双击 `tools/chrome-live-setup/Setup-ChromeLive.command`。向导会自动校验 `Node.js >= 20` 与 `git`，克隆仓库并依次运行 `setup`、`install --with-plugin` 与 `start`，通过 `pbcopy` / `wl-copy` / `xclip` / `xsel` 复制 `extension/` 路径、尝试打开 `chrome://extensions` 与 `extension/` 目录，并使用内联 Node HMAC-SHA256 签名轮询 `http://127.0.0.1:28196/api/health` 直至扩展连接成功。
* **非交互式诊断**：`bash ./tools/chrome-live-setup/setup-chrome-live.sh --check`（输出 JSON，退出码同为 `0` / `2` / `3`）。

---

## 一键安装

> **前置要求**：本地需安装 **Node.js >= 20** 以运行 `google-ai-ultra-hub` 内置 MCP Server。

安装脚本会幂等地将插件核心文件（`plugin.json`、`mcp_config.json`、`README.md`、`README.en.md`、`assets/`、`rules/`、`skills/`、`mcp-server/`）复制到 `~/.gemini/config/plugins/google-ai-ultra-hub`（自动排除 `.git/`、`scripts/`、`tests/` 与 `.github/`），并自动将已安装副本中的路径占位符替换为实际安装绝对路径。

### Windows (PowerShell)

```powershell
git clone https://github.com/onelastxuan/google-ai-ultra-hub.git
cd google-ai-ultra-hub
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

### macOS / Linux (Bash)

```bash
git clone https://github.com/onelastxuan/google-ai-ultra-hub.git
cd google-ai-ultra-hub
bash ./scripts/install.sh
```

安装完成后，重载或重启 Antigravity 即可生效。建议配合 `chrome-live-for-antigravity` 插件获得最佳后台静默标签页体验。

---

## 使用示例

1. **Google Flow 视频生成**：
   > “用 Google Flow 生成一段 16:9 的赛博朋克雨夜航拍视频，先帮我看一下还剩多少 AI Credits。”
2. **Google Whisk 图像混搭**：
   > “用 Google Whisk 把 `D:\assets\cat.png` 作为主体、`D:\assets\forest.jpg` 作为场景、`D:\assets\watercolor.png` 作为风格进行混搭并下载结果。”
3. **NotebookLM 资料梳理与音频概览**：
   > “在 NotebookLM 新建名为 `AI Agent 论文精读` 的笔记本，上传本地 `paper.pdf` 并生成中文结构化摘要和 Audio Overview。”
4. **Google Colab GPU 运行与释放**：
   > “打开 Colab 切换 T4/A100 GPU 运行时，执行我的训练脚本并返回日志，结束后记得断开运行时节省 CCU。”

---

## 本地开发与测试 (`node --test`)

本项目保持**零外部 npm 依赖**，可直接使用 Node.js 内置测试运行器执行全部单元测试与端到端测试：

```bash
node --test tests/*.test.mjs
```

---

## 一键体验 MCP Playground Web Demo（零账号、零外部依赖）

无需安装 Chrome Live 或登录 Google 账号，即可一键启动可视化 **MCP Playground Web Demo**（默认 `http://127.0.0.1:8102`）。服务端通过 `child_process.spawn` 拉起独立沙箱 `mcp-server/index.mjs`（强制隔离 `ULTRA_HUB_STATE_DIR` / `ULTRA_HUB_STAGING_DIR` / `ULTRA_HUB_ALLOWED_DIRS`），并新增顶栏 **One-Click 60s Tour** 一键演示全链路：

1. **60 秒一键演示流程**：Prompt 智能匹配（`赛博朋克`） → Pipeline 状态机（`fail → retry → complete`） → TCC Dry-Run 预检与 `Idempotency-Key` 提交/重放（0 重复扣费） → `U4` Chrome 断连 L2 草稿降级 → `kill_mcp` L1 自愈重启（`newPid !== oldPid` 且账本不丢） → 4 进程真并发 `state.json.lock` 压测（输出父进程/MCP/Worker PID 与 `EEXIST` 重试次数）。
2. **启动方式**：`powershell -ExecutionPolicy Bypass -File .\run_demo.ps1` 或 `node demo/server.mjs --port 8102`（`/api/tool` 默认关闭，仅调试模式 `--unsafe-dev-tools` 开放沙箱白名单）。

---

## 生产级可靠性设计（故障分类 U1–U6 与 TCC 止损）

```mermaid
flowchart LR
  REQ["请求预检 (Host/Origin/JSON/Dry-Run)"] --> TCC["TCC Phase 1: state.json 原子预留 + Idempotency-Key 落盘"]
  TCC --> SIM["模拟上游 ultra_flow_submit_sim (is_simulated=true)"]
  SIM -->|成功| COMMIT["TCC Phase 2: Commit 扣减 flow_credits + 审计"]
  SIM -->|U4 Chrome 断连| DRAFT["L2 降级: 入队 pending_submissions (0 扣费/人工确认)"]
  SIM -->|U6 超时/失败| REL["TCC Release 释放额度 + 连续3次失败触发熔断"]
  MCP["MCP stdio 子进程"] -->|U3 崩溃| HEAL["L1 自愈重启 (60s 内最多3次, 超限 503 熔断)"]
```

| 故障类 | 触发信号 | HTTP | 降级与止损策略 |
|---|---|---|---|
| `U1_INPUT` | `-32602` / 非法参数 / 幂等载荷冲突 | `400` / `422` | 不重试，统一错误信封返回 |
| `U2_POLICY` | 非白名单工具 / `Host` DNS Rebinding / `Origin` / `415` / `413` | `403` / `415` / `413` | 严禁重试（`413` 带 `Connection: close`） |
| `U3_TRANSPORT` | MCP 子进程死亡 / `EPIPE` | `503` | `L1` 自愈重启（60s ≤3 次，超限熔断） |
| `U4_UPSTREAM` | Chrome Live 断连 (`chrome_disconnect`) | `200 + degraded` | `L2` 草稿暂存队列，绝不自动盲目补发扣积分 |
| `U5_BUDGET` | 积分不足 / 连续失败熔断器开启 | `402` / `409` | `L3` 拒绝执行并附带预算/熔断报告 |
| `U6_TIMEOUT` | 上游 / RPC 超时 | `504` | 仅携带幂等键的请求允许 `L0` 抖动重试 + TCC 释放 |

> **30 秒面试讲稿**：Ultra Hub 的核心痛点是“AI 视频生成功耗积分不可逆”。我们在执行前做 Host/Origin 隔离与 Dry-Run 预算评估；执行中通过 TCC 两阶段预留（`state.json.lock` 内先 Reserve、成功 Commit、失败 Release）并将 `Idempotency-Key` 持久化到 `state.json`，实测即使 MCP 子进程被强杀触发 L1 自愈重启，重放同一 Key 依然 0 重复扣费；遇到 Chrome Live 断连则走 L2 草稿暂存，彻底杜绝无人值守误扣。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
