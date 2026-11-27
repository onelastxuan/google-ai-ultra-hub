---
name: ultra-launch-copy
description: >-
  Structured, anti-AI-slop multi-platform launch copy workflow inside Google AI
  Ultra Hub. Executed by whichever model is active in the current Antigravity
  session (users who prefer Claude Opus's writing style can manually select Opus
  in Antigravity before running it). Automatically gathers repo/project context
  or Flow/Whisk media outputs, optionally chains Whisk/Flow for cover visuals,
  and generates platform-native launch copy for Xiaohongshu, Juejin/Zhihu,
  Bilibili/Douyin scripts, X/Reddit, and GitHub Releases in one pass.
---

# Ultra Launch Copy — 自动化推广文案与发布流水线

将「项目/作品素材整理 →（可选）Whisk/Flow 视觉配图 → **结构化去 AI 味多平台文案生成** → GitHub Release 打包」串成一条自动化流水线，由当前 Antigravity 会话中激活的模型直接执行（若偏好 Claude Opus 文风，可在运行前于 Antigravity 中手动选择 Opus），减少从零构思和跨平台改写的重复劳动。

## 1. 触发场景

当用户提出以下任一需求时激活本 Skill：
- “帮我给这个项目 / 视频 / 插件写一套推广文案”
- “帮我自动跑一套去 AI 味的小红书 + 掘金 + X 宣发文案”
- “把刚才 Flow/Whisk 做好的成品配一套发布文案和 GitHub Release 说明”

## 2. 自动化流水线步骤

### Step 1: 自动收集上下文（零废话，拿真实事实）
在动笔前先抓取真实信息，严禁凭空编造功能或数据：
- **若是代码/插件项目**：读取 `README.md`、`plugin.json`（或 `package.json`）、最近 5 条 `git log --oneline`、测试结果与仓库 URL。
- **若是内容/视频/研究作品**：读取用户指定的 NotebookLM 笔记、Whisk 关键帧或 Flow 成品描述。
- 如有多步联动需求，先调用 `ultra_pipeline_create`（`workflow: "launch_copy_pipeline"`）记录任务状态，便于中断续跑。

### Step 2: 可选视觉素材串联
如果用户同时需要封面图或 20 秒演示视频：
1. 调用 `google-whisk` 生成高对比封面概念图并下载。
2. 需要动态演示时，经 `ultra_stage_asset` 暂存关键帧，再交由 `google-flow` 生成 15–30 秒展示镜头。
3. 将产物路径通过 `ultra_pipeline_update` 写入流水线状态。

### Step 3: 结构化去 AI 味写作规范（Anti-AI-Slop Rubric）
本工作流不会自动调用或切换模型，而是由当前 Antigravity 会话激活的模型执行（如果你更偏好 Claude Opus 的写作风格，可在运行前先在 Antigravity 中手动选择 Opus）；无论使用哪个模型，均须严格遵守以下编辑规范：
1. **去 AI 味**：禁用“赋能、颠覆、重磅来袭、划时代、不可或缺的利器”等空洞套话；用具体痛点、数字、架构细节和真实使用场景说话。
2. **钩子先行**：每个平台首句必须在 3 秒内点出目标人群最痛的问题（如“花了 \$100 买 Ultra 却懒得切一堆网页”）。
3. **证据锚定**：每条卖点对应一个真实可验证的事实（如“零外部依赖 Node 22 MCP Server / 7 项单元测试通过 / 270ms 跑完”）。
4. **平台原生化**：绝不把同一段文案直接复制粘贴到所有平台，必须按平台语境重构结构与篇幅。

### Step 4: 一键输出全平台文案包
按用户指定的平台（未指定则默认输出前 4 项）一次生成可直接复制的成品：

1. **小红书 / 即刻（痛点 + 清单风）**
   - 3 个备选高点击标题（≤20 字，直击痛点）
   - 正文（短段落 + 清单式亮点 + 真实使用场景 + 仓库名/获取方式）
   - 5–7 个精准搜索标签 + 1 条封面构图建议
2. **掘金 / 知乎（技术深度 + 长尾 SEO）**
   - 技术向标题（包含核心关键词，利于搜索收录）
   - 结构：真实痛点 → 系统架构（附 Mermaid 图）→ 核心技术难点与取舍 → 实测效果 → 一键安装与开源地址
3. **B 站 / 抖音（30 秒演示短视频）**
   - 分镜表（0–5s 痛点钩子 / 5–20s 实机录屏展示 / 20–30s 架构亮点与获取引导）
   - 口语化逐字稿 + 置顶评论模板
4. **X (Twitter) / Reddit（英文克制极客风）**
   - 1 条精炼主推（≤280 字符版 + 长文版）
   - 客观、硬核、无夸张营销词，附 GitHub 链接与核心标签
5. **GitHub Release Notes（按需）**
   - 结构化 `Highlights` / `Install` / `Verification`，确认后可直接通过 `gh release create` 发布。

### Step 5: 落盘与收尾
- 如用户需要留档，将文案包写入项目的 `docs/launch-copy.md`（或指定路径）。
- 仅在用户明确要求发布 Release 或推送到 GitHub 时执行外部写操作。
