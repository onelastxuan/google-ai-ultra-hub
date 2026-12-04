# GitHub 开源 Google Flow / Whisk 与自动生图生视频 AIGC 工作流全景调研与整合选型

> **调研基准日**：2026-12-02（所有仓库 Star 数、最近推送日期 `pushedAt`、License 及源码机制均于当日通过 `gh` CLI 与 GitHub API 实时核验）  
> **对照基线**：本机 `google-ai-ultra-hub`（磁盘实测 `plugin.json` 与 `mcp-server/index.mjs` 版本为 **`v0.2.5`**）

---

## 一、执行摘要（TL;DR）

遵循 `github-extend-first`「反重复造轮子」原则，围绕 **Google Flow / Whisk 浏览器自动化（路线 A）**、**n8n / ComfyUI / Agent API 编排（路线 B）**、**端到端 AIGC 短视频/漫剧流水线（路线 C）** 三条线完成全景摸底后，核心结论如下：

1. **2026 年下半年生态分水岭（为什么老轮子大面积报 401）**：从 [crisng95/flowkit](https://github.com/crisng95/flowkit) 与 [ffroliva/gflow-cli](https://github.com/ffroliva/gflow-cli) 的实测变更日志可知，Google Flow 于 **2026 年 9 月**从 `labs.google/fx/tools/flow` 迁移至 **`flow.google.com`**（Whisk 也重定向至 `flow.google.com/?from=whisk`），并停止向旧 `aisandbox-pa.googleapis.com` REST 接口签发 `Bearer ya29.…` 令牌，改为同源 **`batchexecute` RPC + 页面内现签单次 reCAPTCHA Enterprise Token（~2 分钟过期）**。这意味着纯靠抓静态 Cookie 的无浏览器封装已高度脆弱，**唯有「已登录同源标签页签发 + 异步队列/混合路由」才具备工程可用性**。
2. **「直接拿来用」首选**：若要马上在命令行/MCP 批量跑通 Veo 3.1 / Omni / Nano Banana，直接装 **`ffroliva/gflow-cli`**（MIT，1,386★，`uv tool install gflow-cli`）或将 **`WeZZard/antigravity-flow`**（241★，Antigravity 原生插件）与本机 `google-ai-ultra-hub` 参照互补，无需重造一套 Playwright 底层点击器。
3. **「抄作业整合进 `google-ai-ultra-hub`」最优解**：`google-ai-ultra-hub` 的独特护城河是 **Chrome Live 静默后台标签页 + 家庭组/Ultra 积分台账 + NotebookLM/Colab/Whisk/Flow 跨产品管道**。目前最缺的 3 块拼图——**异步限频队列防重扣、高可靠文件下载与批量 ZIP 打包、零积分 UI 漂移巡检与定时选题触发**——只需分别借鉴 **`GTAI-1/flow-mcp`**（思路重写，注意其无显式 License）、**`crisng95/flowkit`**（MIT）、**`WeZZard/antigravity-flow`** 与 **`0xsline/StoryGen-Atelier`**（Apache-2.0），即可在 **不引入外部 Playwright 进程、不推翻现有 MCP 架构** 的前提下完成 `v0.3.0` 演进。

---

## 二、本机基线盘点：`google-ai-ultra-hub`（v0.2.5）现状与缺口

通过读取本地 [plugin.json](../plugin.json)、[mcp-server/index.mjs](../mcp-server/index.mjs) 与 [mcp-server/lib/store.mjs](../mcp-server/lib/store.mjs)，当前架构盘点如下：

- **已有优势**：
  1. **驱动自适应**：`ultra_check_drivers` 优先探测 Chrome Live 守护进程（`127.0.0.1:28196`），复用用户已登录的真实 Chrome（静默折叠标签组，不抢前台），不可用时优雅降级至 Antigravity 内置 `browser` 子代理。
  2. **本地状态机与文件安全**：`ultra_stage_asset` 强制目录白名单、50MB/扩展名校验与 SHA-256 去重；`ultra_pipeline_create / update / status` 基于锁文件 `state.json.lock` + 临时文件原子 `rename` 持久化步骤状态；`ultra_quota_log` 与 `ultra_family_usage_log` 记录 Ultra 积分燃烧速率与 Google One 家庭组排行。
  3. **跨工具协同**：天然打通 Whisk → Flow（`whisk_to_flow`）、NotebookLM → Colab（`notebooklm_to_colab`）与发布文案（`ultra-launch-copy`）。
- **核心短板（对照开源 Top 项目）**：
  1. **缺异步节流队列与防重扣门禁**：`flow_batch` 仅是步骤字典，没有内置「人类随机冷却间隔（25–70s）」「超时不自动重试（防二次扣积分）」「MCP 45s 异步 `task_id` 避免调用超时」机制。
  2. **缺自动下载兜底与批量收集**：目前靠单卡点击 `Download`，遇到虚拟滚动列表卸载 DOM 节点、Chrome 无扩展名临时文件（图片误存 `.mp4`）或大批量导出时缺乏自动校验，也未利用 Flow 的 `Collections → Download collection` 一键 ZIP 能力。
  3. **缺定时选题 / 首尾帧连拍与 UI 漂移自检**：尚无定时选题触发器、相邻镜头首尾帧串联（`0xsline/StoryGen-Atelier` 模式），以及定期只读巡检 `flow.google.com/changelogs` 修复按钮文案漂移的机制。

---

## 三、三条路线全景对比表（2026-12-02 实时核验）

### 路线 A：Google Flow / Whisk / Labs FX 浏览器自动化与非官方封装

| 仓库名（含真实 URL） | Star | 最近推送 | 技术路线 & 语言 | 复用 Ultra Web 积分 | 最大踩坑点 | 与 `google-ai-ultra-hub` 互补点 |
|---|---|---|---|---|---|---|
| [ffroliva/gflow-cli](https://github.com/ffroliva/gflow-cli) | **1,386** | 2026-12-02 | Python · MIT<br>Hybrid（直接 HTTP + Playwright 现签 reCAPTCHA / UI 降级） | **✅ 完全复用** | 独立管理 Playwright 浏览器进程；部分未测请求形态仍需切换有头窗口；不管 NotebookLM/Colab/家庭账本 | **最强执行器参考**：可借鉴其 `submit_policy`（WAF 拒绝仅重试 1 次、发送后不盲目重跑防双倍扣分）与 `gflow run` JSON 批处理清单 |
| [crisng95/flowkit](https://github.com/crisng95/flowkit) | **1,209** | 2026-11-27 | Python · MIT<br>Chrome MV3 扩展桥 + FastAPI + SQLite + 36 个 Agent Skill | **✅ 完全复用** | 需额外安装专用 MV3 扩展并跑本地 FastAPI/SQLite；2026-09 迁移 `batchexecute` 后，Veo 视频放大/R2V/首尾帧仍标为 `UNSUPPORTED_ON_BATCH_API` | **最强全流程参照**：MIT 可直接参考其频率冷却环境变量、SQLite 角色库 Schema（`voice_description` 声线锁定）及 Contact Sheet 视觉质检 |
| [GTAI-1/flow-mcp](https://github.com/GTAI-1/flow-mcp) | **919** | 2026-11-21 | TypeScript · **无显式 License**<br>Node.js + Playwright-core + CDP 独立 Chrome + FFmpeg/Whisper | **✅ 完全复用** | 无 License（**严禁直接复制代码**）；需独立 Chrome Profile 且屏幕不能休眠；Windows 未充分实测 | **Node.js 同栈工程细节天花板**：`JobQueue` 节奏控速、`Browser.setDownloadBehavior` 双目录探测、文件头魔数识别、Collections ZIP 批下载 |
| [crisng95/flowboard](https://github.com/crisng95/flowboard) | **511** | 2026-10-02 | Python · 无显式 License<br>无限画布节点 UI + Google Flow + Claude CLI | **✅ 完全复用** | 偏可视化节点画布产品，与 Antigravity 对话式/Chrome Live 编排定位重叠 | 适合作为电商产品视频的多节点提示词自动生成交互参考 |
| [ZHO-ZHO-ZHO/BananaFlow-ZHO](https://github.com/ZHO-ZHO-ZHO/BananaFlow-ZHO) | **372** | 2025-09-11 | TypeScript · 无显式 License<br>基于 Nano Banana + Veo3 流程自动化 | **⚠️ 部分受限** | 已超过 1 年未更新（2025-09），早于 2026-09 `flow.google.com` 大改版，界面与 API 极大概率失效 | 仅可参考早期提示词模板组织方式，不建议作为运行底座 |
| [kodelyx/flow-agent](https://github.com/kodelyx/flow-agent) | **287** | 2026-09-25 | JavaScript · 无显式 License<br>CLI + Chrome 扩展 + OpenAI 兼容封装 | **✅ 可复用** | 需绑定作者扩展；近两月未见跟进 2026-11 新 UI（`Flow Agent` 改名等） | 可参考其把 Flow 包装为标准 OpenAI 协议接口的思路 |
| [WeZZard/antigravity-flow](https://github.com/WeZZard/antigravity-flow) | **241** | 2026-11-21 | Antigravity Plugin · 无显式 License<br>零外部守护进程，纯调内置 `browser` (flash) | **✅ 完全复用** | 纯驱动内置 `browser` 沙盒，没有 Chrome Live 静默后台折叠标签组、本地 MCP 状态库及 NotebookLM/Colab/家庭组账本 | **同生态血缘最近**：直接借鉴其 **Fast-Path 鉴权**（`batchexecute` HTTP 200）、**Checkpoint 实时积分门禁** 与 **`flow-sync` 零积分巡检** |
| [duckmartians/G-Labs-Automation](https://github.com/duckmartians/G-Labs-Automation) / [Auto-Whisk](https://github.com/duckmartians/Auto-Whisk) | **202** / **39** | 2026-11-14 / 2025-11-12 | 闭源桌面端 / Chrome 扩展<br>仓库仅放 README 与部分 Prompt | **✅ 可复用** | 闭源二进制分发，无法审计网络安全性与二次开发，存在账号风控黑盒风险 | 仅作竞品功能对标（如角色三视图提示词 `System-Prompt_CHARACTER-SHEET-GENERATOR.md`），不可吸收源码 |
| [TMSSS05/google-flow-browser-mcp](https://github.com/TMSSS05/google-flow-browser-mcp) | **136** | 2026-05-31 | JavaScript · 无显式 License<br>Playwright + CDP + `selectors.map.json` | **✅ 可复用** | 停更于 2026-05（早于 2026-09 Flow 迁移），选择器映射大概率过期 | `selectors.map.json` + `discover-ui.js` 的选择器外置配置模式值得借鉴 |
| [useapi/google-flow-api](https://github.com/useapi/google-flow-api) | **116** | 2026-11-27 | Python/Node 示例 · MIT<br>第三方商业代理 API 示例与 n8n 模板 | **⚠️ 需付费中转** | 虽号称复用 Google 账号，但底层强制依赖 `useapi.net` 付费商业中转服务器，且需托管账号 Cookie | 可看它的 n8n 模板写法，但不符合零第三方中转的本地安全原则 |
| [rohitaryal/whisk-api](https://github.com/rohitaryal/whisk-api) | **102** | 2026-02-26 | TypeScript · MIT<br>逆向 `labs.google` Whisk Cookie HTTP 客户端 | **⚠️ 脆弱** | 需人工拷贝 `COOKIE`；2026 年 Whisk 已跳转 `flow.google.com/?from=whisk`，老端点随时返回 401/403 | 证明了纯静态 Cookie HTTP 封装在 Google 频繁切域名下的脆弱性 |
| [roshanarnav25-sloth/google-flow-mcp](https://github.com/roshanarnav25-sloth/google-flow-mcp) | **18** | 2026-10-24 | TypeScript · MIT<br>tRPC + `http/page-fetch/dom` 传输阶梯 + 费用门禁 | **✅ 可复用** | 仓库明确标注 `v0.1, uncalibrated`（未在真实环境校准完毕） | **极佳设计思路**：MIT 协议下的三层传输阶梯降级与「未审批前拒绝触发扣费」契约 |

---

### 路线 B：Veo / Gemini / 生图→生视频 API 编排与可视化工作流（n8n / ComfyUI / Agent）

| 仓库名（含真实 URL） | Star | 最近推送 | 技术路线 & 语言 | 复用 Ultra Web 积分 | 最大踩坑点 | 与 `google-ai-ultra-hub` 互补点 |
|---|---|---|---|---|---|---|
| [Kosinkadink/ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) | **1,946** | 2026-11-24 | Python · GPL-3.0<br>ComfyUI 视频加载、帧率对齐与 FFmpeg 合成节点 | **❌ 本地渲染** | 仅负责本地图像序列 ↔ 视频编解码，本身不含 AI 生成模型与 Web 调度 | 若把 Flow 生成的帧序列送入本地 ComfyUI 做补帧/超分/后处理，它是事实标准节点 |
| [GoogleCloudPlatform/genmedia-creative-studio](https://github.com/GoogleCloudPlatform/genmedia-creative-studio) | **1,244** | 2026-11-28 | Python/Jupyter · Apache-2.0<br>GCP 官方 Vertex AI Veo / Imagen / Chirp 3 应用 | **❌ 走 GCP 计费** | 强制绑定 Google Cloud Billing 与 Vertex AI 配额，无法白嫖 AI Ultra 订阅网页积分 | 适合学习 Google 官方 Veo 提示词结构、参数规范与多媒体拼接流程 |
| [gokayfem/ComfyUI-fal-API](https://github.com/gokayfem/ComfyUI-fal-API) | **230** | 2026-12-01 | Python · Apache-2.0<br>ComfyUI 接入 fal.ai 1,400+ 模型（含 Veo 3） | **❌ 走 fal.ai 计费** | 按 fal.ai API 秒数高价计费，与 Ultra Web 积分完全隔离 | ComfyUI 玩家做「混合节点流」时的备用云端算力出口 |
| [ainewsto/comfyui-labs-google](https://github.com/ainewsto/comfyui-labs-google) | **92** | 2025-06-18 | Python · Apache-2.0<br>ComfyUI 自定义节点调 `labs.google` Whisk | **⚠️ 极易失效** | 需手工从浏览器扣取 `google.json` 4 个 Cookie/Token 字段，极易 401 报错且需美区代理 | 验证了 ComfyUI 直连 `labs.google` 的维护痛点，不推荐接回本地流水线 |
| [Natan-Asrat/n8n_ai_video_generator](https://github.com/Natan-Asrat/n8n_ai_video_generator) | **47** | 2025-08-01 | n8n Workflow JSON<br>`Schedule Trigger` → Agent 选题 → Gemini `predictLongRunning` → Drive/Sheets | **❌ 走 AI Studio API** | 依赖付费 Gemini API Key 与 GCP Billing；n8n 自托管运维成本偏高 | **定时选题标准模板**：`Schedule → Idea Agent → Prompt Agent → 异步轮询 → 网盘归档` 闭环清晰 |
| [dineshbarri/AI-Video-Factory-Veo3-Automation-Pipeline](https://github.com/dineshbarri/AI-Video-Factory-Veo3-Automation-Pipeline) | **26** | 2026-07-31 | n8n Workflow JSON · MIT<br>定时选题 → Gemini → Vertex Veo3 → Drive/Sheets/YouTube/Gmail | **❌ 走 Vertex API** | 同上，按 Vertex API 扣美元；不含浏览器自动降级 | **MIT 可抄架构**：比前者多了智能重试等待、YouTube 自动发布与成片邮件通知节点 |
| [nabobery/veo3-workflow-agents](https://github.com/nabobery/veo3-workflow-agents) | **16** | 2025-09-07 | Python · MIT<br>LangGraph + Pydantic AI 提示词增强 + Veo3 Fast API | **❌ 走 Gemini API** | 仅覆写提示词后调单次官方 API，缺少批量排队与长视频剪辑 | LangGraph 分层提示词改写（Pydantic 结构化输出）可直接补强 `ultra_prompt_fill` |

---

### 路线 C：端到端自动 AIGC 短视频 / 漫剧 / 解说流水线

| 仓库名（含真实 URL） | Star | 最近推送 | 技术路线 & 语言 | 复用 Ultra Web 积分 | 最大踩坑点 | 与 `google-ai-ultra-hub` 互补点 |
|---|---|---|---|---|---|---|
| [harry0703/MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo) | **147,231** | 2026-12-01 | Python · MIT<br>主题→脚本→素材→TTS→字幕→BGM→FFmpeg 成片 | **❌ 默认素材库/API** | 原版偏 Pexels/Pixabay 实拍素材拼接（“念 PPT 感”），需靠分支如 `q1uki/MoneyPrinterAICreate`（340★）才接 AI 图生视频 | 最适合把 Flow 批量生成的 `.mp4` 丢给它的后端音频/字幕/混剪服务做最后成品包装 |
| [HBAI-Ltd/Toonflow-app](https://github.com/HBAI-Ltd/Toonflow-app) | **23,504** | 2026-11-27 | TypeScript (Bun + Vue3) · MIT<br>无限画布 + 3D 白模预演 + 插件市场 + ComfyUI/多模型 API | **⚠️ 需写节点插件** | 定位重型独立短剧工作室（自带任务系统与插件市场），默认接 Seedance/MiniMax/Wan/ComfyUI | **MIT 插件市场生态**：若要做长篇漫剧，可写一个插件节点调用本地 `gflow` / `google-ai-ultra-hub` 出图出视频 |
| [chatfire-AI/huobao-drama](https://github.com/chatfire-AI/huobao-drama) | **18,173** | 2026-12-02 | TypeScript (Nuxt3 + Hono + Mastra + SQLite) · **CC BY-NC-SA 4.0** | **❌ 商用受限 & 接国内 API** | **协议为非商用 CC BY-NC-SA 4.0**；内置视频通道仅接火山 Seedance / MiniMax H3 / 百炼 Wan | 4 个 Mastra Agent（改写/提取/拆分镜/写提示词）+ SQLite 结构极干净，适合参考分镜拆解提示词 |
| [linyqh/NarratoAI](https://github.com/linyqh/NarratoAI) | **12,002** | 2026-10-24 | Python · MIT<br>长视频抽帧分析 + 自动解说文案 + TTS + 自动剪辑 | **❌ 非文/图生视频** | 主战场是“已有影视剧解说二创”，而非从零生图→生视频 | 当用户需要给 Flow 合成的长片段自动加配音与解说字幕时可直接拿来用 |
| [RayVentura/ShortGPT](https://github.com/RayVentura/ShortGPT) | **8,235** | 2025-02-10 | Python · MIT<br>早期 YouTube Shorts / TikTok 自动化框架 | **❌ 停更老旧** | 最近推送停留在 **2025-02-10**（已停更超 1.5 年），依赖旧版接口与 Pexels 素材 | **淘汰警示**：不再建议新项目基于其二次开发 |
| [Forget-C/Jellyfish](https://github.com/Forget-C/Jellyfish) | **7,521** | 2026-11-28 | Python · Apache-2.0<br>剧本拆解 + 角色一致性 + 分镜视频工作台 | **❌ 走 API 通道** | 偏传统分镜工作台，无 Flow Web 浏览器驱动层 | 角色一致性资产管理思路可与 Whisk/Flow Character 对照 |
| [0xsline/StoryGen-Atelier](https://github.com/0xsline/StoryGen-Atelier) | **1,032** | 2026-09-17 | JavaScript (React + Express + SQLite + FFmpeg) · Apache-2.0 | **❌ 走 Vertex Veo API** | 默认按每次调用 Vertex AI Veo 计费，没有免费网页版入口 | **核心算法极度值得抄**：**「滑动窗口首尾帧插值链」**（`Shot A → Shot B` 由 Gemini 分析过渡运镜 + 送 Veo 首尾帧模式 + FFmpeg `-c copy` 无损拼接） |
| [ChrisChen667788/wind-comic](https://github.com/ChrisChen667788/wind-comic) | **756** | 2026-12-01 | TypeScript (Next.js 16) · MIT<br>多 Agent 漫剧流水线 + 12+ Provider + J-cut/L-cut 剪辑 | **❌ 走 API Provider** | 重型全栈 Web 应用，接 12+ 商业 API，未原生接入 Flow 网页端 | 12+ 可插拔 Provider 抽象接口与 J-cut/L-cut 音频剪辑管线非常适合作为下游合成标准 |

---

## 四、Top 3 重点项目深度拆解与「抄作业整合」最小路径

综合活跃度（2026-11/12 仍在高频更新）、技术栈亲和度、协议合规性（MIT / Apache-2.0 vs 无 License）及 Google AI Ultra 网页积分复用能力，**最值得直接拿来用或抄作业的 Top 3 项目**如下：

### Top 1：`ffroliva/gflow-cli`（★ 1,386 · MIT · 直接拿来用首选执行引擎）
- **为什么强**：它是目前 GitHub 上维护最严密、测试与文档最完整的 Google Flow 开源引擎。
  - **混合路由（Hybrid Transport）**：对已测请求形状（如 `nano2` 生图、`omni-1.2-flash` / `veo-lite` 基础视频），仅在无头浏览器里自动提取 `script[src*="recaptcha/enterprise.js"]` 的 `siteKey` 并执行 `grecaptcha.enterprise.execute()` 签发一次性 Token，随后走直接 HTTP 发包，速度极快；遇到字符创建、场景编辑、复杂参考图等未测形态才自动切换 Playwright UI。
  - **两段式防重扣重试策略（`src/gflow_cli/api/_flow_retry.py`）**：WAF 拒绝（`RetryDirect`）且未发送成功时，自动重启浏览器重发 **最多 1 次**；若请求已过发送门禁出现超时（`Indeterminate`），**绝不自动重试**，防止扣两份 Veo 积分！
  - **自带 `gflow run` / `gflow movie run`**：支持 JSON 清单批处理，且支持后一行引用前一行的输出产物。
- **拿来即用方式**：直接安装 `uv tool install gflow-cli` 作为外部批量出片 CLI，或在 `google-ai-ultra-hub` 需要无头大批量生成 `t2i / i2v` 时由脚本直接调用 `gflow run --json`。

### Top 2：`crisng95/flowkit`（★ 1,209 · MIT） + `GTAI-1/flow-mcp`（★ 919 · 无显式 License，仅借思路）
- **各自解决的核心痛点**：
  - **`GTAI-1/flow-mcp`（与 `google-ai-ultra-hub` 同为 Node.js 技术栈）的 3 个硬核工程机制**：
    1. **异步反风控队列（`src/queue.ts`）**：单并发串行执行 + **随机人类节奏冷却（25–70s 区间）**；45 秒以上任务立刻返回短 `task_id`，前端靠 `flow_wait` 轮询，彻底解决 MCP 客户端 60 秒调用超时；失败重试仅限「Agent 未产出任何卡片」，超时绝不重跑。
    2. **防丢防错下载引擎（`src/flow.ts`）**：每次下载前重申 CDP `Browser.setDownloadBehavior`（防其他客户端重置路径）；同时快照自建下载目录与系统 `~/Downloads` 对比新文件；**读取文件头魔数（Magic Bytes）定扩展名**（防止 Chrome 无后缀下载把静态图存成 `.mp4`）；利用 Flow 虚拟滚动网格特性，在刚完成时立刻锁定 `aria-label` 标题并**连续两次读取标题一致后才认领卡片**，避免下载成占位符或上传中的旧图。
    3. **Collections 一键 ZIP 批下载**：利用 Flow 左侧 `Library → Create collection`，多选生成卡片拖入合集后点击 `Download collection`，一次性打包下载全套原片 ZIP（1 张图实测约 1.2s）。
  - **`crisng95/flowkit`（MIT 可直接借鉴源码与 Schema）**：
    1. **2026-09 `batchexecute` 同源迁移方案**：保留了最小请求间隔（`FLOW_GENERATION_MIN_INTERVAL_S`）、最大并发（`FLOW_GENERATION_MAX_CONCURRENT`）与异常活动冷却（`FLOW_UNUSUAL_ACTIVITY_COOLDOWN_S`）。
    2. **SQLite 角色资产库 + 接触帧（Contact Sheet）视觉质检**：角色表显式包含 `voice_description`（30 词声线锁定）与 `media_id`（跨项目复用），成片生成后抽取接触帧供 Agent 视觉自检打分，不达标再单镜重跑。
- **⚠️ 开源合规铁律**：`GTAI-1/flow-mcp` 未声明开源协议，**严禁直接复制其 `.ts` 源码**，必须只吸收上述队列状态机与魔数检测等工程思想，在 `google-ai-ultra-hub` 内按 MIT 独立重写。

### Top 3：`WeZZard/antigravity-flow`（★ 241 · 同生态插件互补） + 定时/插值拼装模式（`dineshbarri/AI-Video-Factory...` MIT & `0xsline/StoryGen-Atelier` Apache-2.0）
- **`WeZZard/antigravity-flow` 的 3 项无缝互补**：
  1. **Fast-Path 鉴权捷径**：同时观察首屏 DOM（`Account details`、`+ New project`）与网络信号（`batchexecute` HTTP 200），已登录直接跳过繁琐引导，不浪费任何一轮快照。
  2. **Checkpoint 实时报价门禁**：点击生成或导出 `4K Upscaled · 50 credits` 前读取界面实时 `Generating will use <N> credits`，默认确认、显式说 `auto mode` 时全自动跑通。
  3. **`flow-sync` 零积分巡检**：只读巡检 `flow.google.com/changelogs` 与 7 大功能面板（Settings / Characters / Scenes / Download Tiers / Tools），自动更新按钮名称与下线模型标记（`Leaving <Date>`），**零积分彻底根治 UI 漂移**。
- **定时选题 + 首尾帧连拍拼装**：
  - 定时选题无需部署沉重的 n8n 容器：直接借鉴 `dineshbarri/...`（MIT）的 `Schedule Trigger → Idea/Prompt Agent → 轮询 → 网盘归档` 状态流，利用 Antigravity 原生 `/schedule` Cron 定时唤醒并写入 `ultra_pipeline_create` 即可；
  - 多镜连拍则借鉴 `0xsline/StoryGen-Atelier`（Apache-2.0）的**滑动窗口首尾帧插值链**，用 Whisk/Nano Banana 生成分镜关键帧 `(Shot 1, Shot 2, ..., Shot N)`，再用 Flow `Frames` 模式生成相邻过渡片段，最后本地 `ffmpeg -f concat -c copy` 无损成片。

---

## 五、将核心机制整合进 `google-ai-ultra-hub` 的最小改动路径（v0.2.5 → v0.3.0）

为保持 `google-ai-ultra-hub`「轻量 Node.js MCP + Chrome Live 静默驱动 + 100% 1× 费率兼容」的优势，**不做重型 Docker/FastAPI 改造**，只需对现有目录做 **4 处精准增量升级**：

```mermaid
flowchart LR
    T["定时/手动选题 (/schedule 或用户指令)"] -- "生成分镜清单 + 校验积分预算" --> P["mcp-server/lib/store.mjs (队列锁与冷却节流)"]
    P -- "返回短 taskId 防 60s 超时" --> D["Chrome Live / 内置 browser (Fast-Path batchexecute 200 鉴权)"]
    D -- "按 25-70s 节奏出图/视频 + 超时禁止自动重跑" --> DL["自动下载器 (魔数定后缀 + 双目录扫描 / Collection ZIP)"]
    DL -- "首尾帧相邻视频片段" --> FF["本地 FFmpeg concat -c copy + 归档目录"]
    S["flow-sync 零积分巡检 Skill"] -. "只读巡检 changelogs 修正 UI 漂移" .-> D
```

### 具体文件级最小改动清单（4 步闭环）

1. **升级异步队列与防重扣冷却（改 `mcp-server/lib/store.mjs` + `mcp-server/index.mjs`）**
   - 在 `store.mjs` 现有 `createPipeline` / `updatePipelineStep` 之上，为 `metadata` 增加 `cooldownMinMs`（默认 `25000`）、`cooldownMaxMs`（默认 `70000`）、`maxCreditsPerShot`、`lastDispatchedAt` 与 `sentToFlow` 布尔标记。
   - **硬规则**：一旦步骤进入 `sentToFlow: true` 后发生轮询超时，`updatePipelineStep` 禁止自动将状态重置为 `pending` 重试，必须标为 `failed` 并提示人工去 Flow 网格核对（防止双倍扣 Veo 积分）；在 `index.mjs` 暴露 `ultra_pipeline_next_ready`（计算冷却剩余毫秒并给出下一条可安全触发的镜头）。
2. **新增本地下载守护与魔数定后缀（改 `mcp-server/lib/assets.mjs` + `index.mjs`）**
   - 新增工具 `ultra_collect_download`（仅读取本地 `~/Downloads` 与指定输出目录的快照差集）：等待 `.crdownload` 消失且文件大小连续两次稳定后，**读取文件头前 12 字节魔数**（`ftyp` → `.mp4`、`\x89PNG` → `.png`、`\xFF\xD8\xFF` → `.jpg`、`RIFF...WEBP` → `.webp`、`PK\x03\x04` → `.zip`），自动重命名并移动到目标项目目录；若为批处理结果（`> 3` 镜），指导 `google-flow` 技能走 `Collections → Download collection` 一次下载 `.zip` 并自动解压归档。
3. **升级 `skills/google-flow/SKILL.md`（吸收 `antigravity-flow` + `flow-mcp` + `StoryGen-Atelier` 实战经验）**
   - 第 1 节增加 **Fast-Path 鉴权检查**：直接观察 `Account details`、`+ New project` 及 `batchexecute` HTTP 200 信号；
   - 第 2 节增加 **单镜硬积分上限（`max_credits`）**：读取 `Generating will use <N> credits`，超额立即中止；
   - 第 4 节增加 **滑动窗口首尾帧连拍规范** 与 **标题双稳态认领防误判**（过滤 `fm-` 上传中和占位卡片，连续两次读到相同标题再下载）+ 收尾可选调 `ffmpeg -f concat -safe 0 -i list.txt -c copy`。
4. **新增 `skills/flow-sync/SKILL.md` 与定时选题模板（参考 `WeZZard/antigravity-flow` 与 `n8n` 模式）**
   - 新增只读维护技能 `skills/flow-sync/SKILL.md`（设置 `disable-model-invocation: true`），仅在手动 `/flow-sync` 时巡检 `https://flow.google.com/changelogs` 与 Settings/Download 菜单，及时同步新模型和退场模型；
   - 在 `skills/ai-ultra-hub/SKILL.md` 补充 `/schedule` 定时选题触发范式：定时跑 `idea → ultra_prompt_fill → ultra_pipeline_create(workflow: "flow_batch")` 入队，等用户桌面空闲时唤醒执行或自动批跑。

---

## 六、🌐 横向认知拓展与 🎯 闭卷 5 秒自测

### 🌐 横向认知拓展（跨界结构同构：分布式支付幂等与浏览器脆弱自动化）

- **① 共同底层机制**：面对「不可靠/高延迟的外部有状态网关 + 不可逆的真实成本扣减」，核心矛盾是**「状态不可观（网络超时不知对方是否已执行）与非幂等副作用（重试一次多扣一笔钱/积分）的冲突」**——必须依靠**调用前预检报价、发包前本地落盘日志（WAL）、超时后宁可人工对账也不盲目自动重试**来保证资金/积分安全。
- **② 对偶锚点**：
  - `ffroliva/gflow-cli` `submit_policy`（`submit_attempted` 本地落盘、超时报 `Indeterminate` 停机对账） ↔ **金融支付/清算系统的本地事务日志 + 主动查单对账（禁用无幂等键的盲目 Retry）**；
  - `GTAI-1/flow-mcp` 随机冷却 25–70s 串行队列 ↔ **跨机构清算窗口的速率限制器（Rate Limiter）与防挤兑削峰队列**。
- **③ ⚠️ 失效边界**：当外部网关本身原生支持**强幂等键（Idempotency-Key，如 Stripe / 现代支付网关，同 Key 重试绝对只扣一次款）**，或者工作在**零成本幂等读取（如 GET 查余额）**场景下，禁止重试的保守策略就会失效并沦为不必要的吞吐瓶颈；此时应放开退避重试并发。
- **④ ⚖️ 本质差异**：金融支付协议拥有明确的**契约级接口、状态查询终态凭证与法律追索权**，而 `flow.google.com` 的非官方 UI/RPC 自动化面对的是**随时静默变更的前端 DOM、黑盒风控（Unusual Activity）与动态反爬挑战（reCAPTCHA）**——前者只要守住幂等规范就能长期稳定，后者必须额外配备 **`flow-sync` 零成本漂移巡检与人类接管降级（HITL）** 才能长期存活。

<details>
<summary>🎯 闭卷 5 秒自测 1：为什么 2026 年 9 月之后，像 `rohitaryal/whisk-api` 或 `ainewsto/comfyui-labs-google` 这类依赖提取静态 Cookie 的纯 HTTP 封装极易失效，而 `gflow-cli` 和 `flowkit` 依然能跑通？</summary>

**参考答法**：2026 年 9 月 Google Flow 迁移至 `flow.google.com` 后，停用了旧 `aisandbox-pa.googleapis.com` 的 `Bearer ya29.…` 长期令牌，改为同源 `batchexecute` RPC，且每次生成请求都强制携带单次有效、约 2 分钟过期的 **reCAPTCHA Enterprise Token**。只有像 `gflow-cli`（无头浏览器执行 `grecaptcha.enterprise.execute()` 现签 Token）或 `flowkit`（已登录标签页内嵌扩展桥代发请求）那样保持「同源浏览器执行环境」的混合架构才能持续签发有效请求。

</details>

<details>
<summary>🎯 闭卷 5 秒自测 2：在把批量队列整合进 `google-ai-ultra-hub` 时，为什么“请求发出后超时”绝对不能自动重新入队重试，而应该怎么处理？</summary>

**参考答法**：Google Flow 的网页生成按钮/RPC 没有客户端传参的强幂等键（Idempotency-Key）；请求超时只说明“没收到回包”，极可能服务端已经开始渲染并扣除了数十个 Veo 积分。如果自动重试就会造成**双倍扣分**。正确做法是借鉴 `gflow-cli`（`Indeterminate` 状态）与 `flow-mcp`（只对“Agent 未创建任何卡片”重试）：先在 `state.json` 落盘 `sentToFlow: true`，超时后标记为 `failed` 停机，提示去 Flow 项目网格按标题/ID 核对或直接补下载，而不重新触发生成。

</details>
