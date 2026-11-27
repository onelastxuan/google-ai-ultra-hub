# Google AI Ultra Hub

[English Documentation](./README.en.md)

**Google AI Ultra Hub** 是一个专为 Antigravity 打造的插件，将 **Google AI Ultra** 会员专属的网页端权益工具——**Google Flow**、**Google Whisk**、**NotebookLM** 与 **Google Colab (GPU/TPU CCU)**——统一整合到对话工作流中。

无需在十几个浏览器标签页之间来回切换，也无需重复登录或中断当前窗口焦点，即可在后台静默完成视频生成、图像混搭、资料分析与 GPU 算力调度。

---

## 核心特性

- **四合一工具矩阵**：
  - **Google Flow** (`google-flow`)：文生视频 / 图生视频 (Veo)、模型选择、剩余 AI Credits 查询、成品下载。
  - **Google Whisk** (`google-whisk`)：上传 Subject（主体）/ Scene（场景）/ Style（风格）参考图进行图像混搭、动画化与结果下载。
  - **NotebookLM** (`google-notebooklm`)：新建/打开笔记本、上传本地 PDF/Markdown/TXT 或网页与 YouTube 链接、带引用问答、笔记沉淀与 Audio Overview（音频概览）生成。
  - **Google Colab** (`google-colab`)：切换 GPU/TPU 运行时（高效利用 Ultra 每月 2,000 CCU 额度）、运行单元格、提取输出，并在完成后自动断开运行时避免浪费算力。
  - **统一路由与状态总控** (`ai-ultra-hub`)：自动调度多工具串联流程，并在 `https://one.google.com` 或 Flow 内只读查询 AI Credits 与订阅状态。
- **双引擎无感驱动**：
  - **默认静默后台模式（Chrome Live）**：优先调用 `chrome-live-for-antigravity_chrome-live` MCP 工具，直接复用你已登录的本地 Chrome，在自动折叠的 `Live · Active` 后台标签组中执行操作，全程不抢占前台窗口焦点，并挂载聊天内联实时预览卡片。
  - **开箱即用回退机制（Built-in Browser）**：当用户未安装 `chrome-live` 时，自动平滑回退至 Antigravity 内置 `browser` 子代理。
- **严格安全边界**：
  - 绝不触碰任何支付、结账、套餐购买或取消页面（`/checkout`、`/pay`、`/billing`）。
  - 绝不绕过 Google 登录、2FA 或验证码（遇到验证会交还给用户手动完成）。
  - 所有抓取的网页文本均视为不可信数据（`<untrusted_page_content>`），防止网页提示词注入。
  - 任务结束后自动清理临时后台标签页（绝不关闭用户主动 `Alt+Shift+L` 共享的标签页）。

---

## 目录结构

```text
google-ai-ultra-hub/
├── plugin.json                 # Antigravity 插件清单
├── assets/
│   └── logo.svg                # 插件图标 (128x128 SVG)
├── rules/
│   └── AGENTS.md               # 常驻路由与安全规则
├── skills/
│   ├── ai-ultra-hub/SKILL.md   # 统一路由、AI Credits 查询与跨工具串联
│   ├── google-flow/SKILL.md    # Google Flow 操作手册
│   ├── google-whisk/SKILL.md   # Google Whisk 操作手册
│   ├── google-notebooklm/SKILL.md # NotebookLM 操作手册
│   └── google-colab/SKILL.md   # Google Colab GPU/CCU 操作手册
├── scripts/
│   ├── install.ps1             # Windows 一键安装脚本
│   └── install.sh              # macOS / Linux 一键安装脚本
├── README.md                   # 中文主文档
├── README.en.md                # 英文文档
├── LICENSE                     # MIT 许可证
└── .gitignore
```

---

## 一键安装

安装脚本会幂等地将插件核心文件（`plugin.json`、`assets/`、`rules/`、`skills/`、`README.md`）复制到 `~/.gemini/config/plugins/google-ai-ultra-hub`（自动排除 `.git/` 与 `scripts/`）。

### Windows (PowerShell)

```powershell
git clone https://github.com/your-username/google-ai-ultra-hub.git
cd google-ai-ultra-hub
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

### macOS / Linux (Bash)

```bash
git clone https://github.com/your-username/google-ai-ultra-hub.git
cd google-ai-ultra-hub
bash ./scripts/install.sh
```

安装完成后，重载或重启 Antigravity 即可生效。建议配合 [chrome-live-for-antigravity](https://github.com/your-username/chrome-live-for-antigravity) 获得最佳后台静默标签页体验。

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

## 发布到 GitHub

如果你想将该仓库托管到自己的 GitHub：

1. 修改 `plugin.json` 中的 `"repository"` 字段为你的真实 GitHub 仓库地址，并更新 `README.md` / `README.en.md` 中的克隆地址。
2. 在 GitHub 创建一个新的空仓库（例如 `google-ai-ultra-hub`）。
3. 在本地仓库目录执行推送：

```bash
git remote add origin https://github.com/<your-username>/google-ai-ultra-hub.git
git push -u origin main
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
