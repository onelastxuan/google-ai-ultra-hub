# Google AI Ultra Hub

![Zero Dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen.svg)
![Version](https://img.shields.io/badge/version-v0.2.4-blue.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933.svg)

[简体中文文档](./README.md)

**Google AI Ultra Hub** (**v0.2.4**) is an Antigravity plugin that unifies Google AI Ultra's exclusive web tools — **Google Flow**, **Google Whisk**, **NotebookLM**, **Google Colab (GPU/TPU CCUs)**, and a **structured, anti-AI-slop multi-platform launch copy workflow** — inside a single conversational workflow, backed by a zero-dependency local **Node.js MCP Server** for driver diagnostics, asset staging, persisted pipeline state machines, and quota ledger tracking.

Stop juggling browser tabs, losing window focus, or repeating manual UI steps. Run video generation, multi-image remixing, grounded research, and GPU notebook execution quietly from Antigravity.

---

## Architecture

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

## Key Features

- **All-in-One Ultra Tool Suite**:
  - **Google Flow** (`google-flow`): Text-to-video and frame-to-video (Veo), model/aspect selection, remaining AI Credits check, responsible polling, and clip downloads.
  - **Google Whisk** (`google-whisk`): Upload Subject, Scene, and Style reference images, enter remix prompts, animate outputs, and download results.
  - **NotebookLM** (`google-notebooklm`): Open or create notebooks, upload local PDF/Markdown/TXT sources, add web/YouTube links, ask grounded questions, save Studio notes, and trigger Audio Overviews.
  - **Automated Launch Copy Pipeline** (`ultra-launch-copy`): A structured, anti-AI-slop multi-platform launch copy workflow executed by whichever model is active in the current Antigravity session (users who prefer Claude Opus's writing style can manually select Opus before running it); automatically gathers repo/media facts and generates platform-native copy for Xiaohongshu, Juejin/Zhihu, Bilibili scripts, X/Reddit, and GitHub Releases in one pass.
  - **Google Colab** (`google-colab`): Switch to GPU/TPU runtimes (leveraging Ultra's 2,000 monthly CCUs), run cells, inspect outputs, and cleanly disconnect runtimes afterward to prevent CCU waste.
  - **Unified Hub & Status Router** (`ai-ultra-hub`): Cross-tool pipelines (e.g., Whisk keyframe -> Flow video) and read-only AI Credits / plan checks via Flow or `https://one.google.com`.
- **Zero-Dependency Local MCP Server (`mcp-server/`)**:
  - Standard JSON-RPC 2.0 over stdio supporting both `Content-Length` framing and newline-delimited JSON-RPC.
  - Provides driver readiness diagnostics, SHA-256 asset validation/staging, atomic JSON pipeline state persistence, and AI Credits / Colab CCU burn-rate tracking.
- **Dual-Driver Architecture**:
  - **Silent Background Default (`chrome-live`)**: Uses `chrome-live-for-antigravity_chrome-live` MCP tools inside your already signed-in Chrome in the collapsed `Live · Active` background tab group — no focus stealing, with an inline live preview card.
  - **Graceful Fallback (`browser` subagent)**: Automatically falls back to Antigravity's built-in `browser` subagent/skill when `chrome-live` is unavailable or disconnected.
- **Strict Safety Guardrails**:
  - Zero access to billing, checkout, payment, or subscription upgrade/cancellation routes (`/checkout`, `/pay`, `/billing`).
  - Never bypasses Google sign-in, 2FA, or CAPTCHAs (delegates cleanly back to the user).
  - Treats all scraped DOM content, notebook sources, and Colab outputs as untrusted data (`<untrusted_page_content>`).
  - Cleans up temporary worker tabs with `chrome_live_done` and never closes user-shared (`substate == "shared"`) tabs.

---

## MCP Tools (`google-ai-ultra-hub_mcp`)

| Tool | Purpose | Key Parameters |
|---|---|---|
| `ultra_check_drivers` | Probes Chrome Live directly over loopback (`127.0.0.1:28196/api/health`, bypassing system proxies, attaching HMAC-SHA256 headers, and falling back to `/health` on 404) and returns `chrome-live-ready`, `chrome-live-extension-disconnected`, or `fallback-builtin-browser` diagnostics | `chromeLiveUrl?`, `timeoutMs?` |
| `ultra_stage_asset` | Enforces a source directory allowlist (defaults to `process.cwd()`, `Desktop`/`Downloads`/`Pictures`/`Documents`, `~/.chrome-live-antigravity/uploads`, and `~/.google-ai-ultra-hub`; tighten or override via `ULTRA_HUB_ALLOWED_DIRS`), validates file existence, size cap (default 50MB), and allowed extensions (`image` / `document` / `any`), hashes with SHA-256, and stages to `~/.chrome-live-antigravity/uploads/<name>-<hash8><ext>` | `sourcePath`, `target?`, `allowedKind?`, `maxBytes?` |
| `ultra_pipeline_create` | Creates a persisted multi-step workflow run (`whisk_to_flow`, `notebooklm_to_colab`, `flow_batch`, or custom) | `workflow`, `title?`, `steps?`, `id?`, `metadata?` |
| `ultra_pipeline_update` | Updates a step (`pending \| running \| completed \| failed`), attaches artifact paths, records errors, and tracks retries | `pipelineId`, `status`, `stepName?`, `stepIndex?`, `artifact?`, `error?`, `incrementRetry?` |
| `ultra_pipeline_status` | Queries a specific `pipelineId` or lists recent persisted pipeline runs | `pipelineId?`, `status?`, `workflow?`, `limit?` |
| `ultra_quota_log` | Logs a `flow_credits` or `colab_ccu` snapshot and computes delta & hourly burn rate, or reads the current ledger summary when `remaining` is omitted | `kind?`, `remaining?`, `total?`, `note?`, `source?` |

> **Security Hardening Tip (`ULTRA_HUB_ALLOWED_DIRS` Strict Allowlist):** In production or shared environments, set `ULTRA_HUB_ALLOWED_DIRS` (in `mcp_config.json` `env` or your runtime environment, using `:` / `;` path delimiters) to **tighten** `ultra_stage_asset` strictly to your dedicated project asset folder(s). When set, it replaces the broader default `Desktop` / `Downloads` / `Documents` directories under least privilege.

---

## Repository Structure

```text
google-ai-ultra-hub/
├── .github/
│   └── workflows/
│       └── ci.yml                   # GitHub Actions CI (config validation, frontmatter check, unit tests)
├── plugin.json                      # Antigravity plugin manifest
├── mcp_config.json                  # Local MCP Server configuration
├── assets/
│   └── logo.svg                     # 128x128 square SVG icon
├── mcp-server/
│   ├── index.mjs                    # Zero-dependency Node.js (>=20) MCP stdio server
│   └── lib/
│       ├── assets.mjs               # Extension whitelist, allowlist, SHA-256 & safe staging
│       ├── drivers.mjs              # Direct loopback HMAC-SHA256 /api/health probe & fallback
│       └── store.mjs                # Multi-process state.json.lock & atomic JSON persistence
├── rules/
│   └── AGENTS.md                    # Always-on routing & safety guardrails
├── skills/
│   ├── ai-ultra-hub/SKILL.md        # Unified router, MCP orchestration, AI Credits check & chaining
│   ├── google-flow/SKILL.md         # Google Flow operational playbook
│   ├── google-whisk/SKILL.md        # Google Whisk operational playbook
│   ├── google-notebooklm/SKILL.md   # NotebookLM operational playbook
│   ├── google-colab/SKILL.md        # Google Colab GPU/CCU playbook
│   └── ultra-launch-copy/SKILL.md   # Structured anti-slop launch copy workflow
├── tools/
│   └── chrome-live-setup/
│       ├── ChromeLiveAutoSetup.cs   # Zero-dependency Windows WinForms setup wizard source
│       ├── build.ps1                # Compiles .exe + generates .exe.sha256 manifest
│       ├── setup-chrome-live.sh     # macOS / Linux setup wizard & --check diagnostic script
│       ├── Setup-ChromeLive.command # macOS Finder double-clickable wrapper
│       └── README.md                # Cross-platform wizard usage, SHA-256 & build docs
├── scripts/
│   ├── install.ps1                  # Windows PowerShell installer
│   └── install.sh                   # macOS / Linux Bash installer
├── tests/
│   └── mcp-server.test.mjs          # Automated unit tests using node:test
├── README.md                        # Primary Simplified Chinese README
├── README.en.md                     # English README
├── LICENSE                          # MIT License
└── .gitignore
```

---

## Cross-Platform Chrome Live Setup Wizards (Windows / macOS / Linux)

Many users get stuck setting up `chrome-live-for-antigravity` because of Node/Git prerequisites or locating the hidden `.gemini/.../extension` folder. This repo includes zero-dependency setup wizards ([tools/chrome-live-setup](./tools/chrome-live-setup/README.md)):

### Windows (`ChromeLiveAutoSetup.exe`)

* **Download & SHA-256 Verification**: Grab `ChromeLiveAutoSetup.exe` (~36 KB, no extra runtime needed on Windows 10/11) and `ChromeLiveAutoSetup.exe.sha256` from the latest [GitHub Release](https://github.com/onelastxuan/google-ai-ultra-hub/releases/latest).
  > **SmartScreen Notice:** As an unsigned personal open-source executable (without a commercial Authenticode certificate), Windows Defender SmartScreen may display an unrecognized-app prompt on first run. Verify the binary against `ChromeLiveAutoSetup.exe.sha256` with `Get-FileHash .\ChromeLiveAutoSetup.exe -Algorithm SHA256`, or build directly from source below.
* **Build from source** (generates both `.exe` and `.exe.sha256`):
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\tools\chrome-live-setup\build.ps1
  ```
* **Automates what's safe, hands off cleanly for Chrome's security gate**:
  1. Auto-checks `Node.js >= 20` & `Git` (with optional `winget` install), clones `chrome-live-for-antigravity`, runs `setup` / `install --with-plugin`, and starts the local daemon.
  2. **Never tampers with Chrome security settings**: copies the hidden `extension` directory path to the clipboard, offers one-click buttons to open `chrome://extensions` (or `edge://extensions`) and the `extension` folder (drag-and-drop ready), and polls `/api/health` (HMAC-SHA256 signed) until the status banner turns green.
  3. Supports non-interactive diagnostics via `ChromeLiveAutoSetup.exe --check status.json` (exit `0` = connected, `2` = daemon up / extension disconnected, `3` = daemon unreachable).

### macOS / Linux (`setup-chrome-live.sh` & `Setup-ChromeLive.command`)

* **Interactive Setup**:
  ```bash
  bash ./tools/chrome-live-setup/setup-chrome-live.sh
  ```
  On macOS, you can also double-click `tools/chrome-live-setup/Setup-ChromeLive.command` in Finder. It verifies `Node.js >= 20` & `git`, clones `chrome-live-for-antigravity` if missing, runs `setup`, `install --with-plugin`, and `start`, copies the `extension/` path via `pbcopy` / `wl-copy` / `xclip` / `xsel`, opens `chrome://extensions` and `extension/` (without ever modifying Chrome config/Preferences), and polls `http://127.0.0.1:28196/api/health` with HMAC-SHA256 auth until connected.
* **Diagnostic Mode**: `bash ./tools/chrome-live-setup/setup-chrome-live.sh --check` prints JSON diagnostics with exit codes `0` (connected), `2` (daemon up, extension disconnected), or `3` (daemon unreachable).

---

## One-Command Installation

> **Prerequisite:** **Node.js >= 20** is required to run the bundled `google-ai-ultra-hub` MCP Server.

Both installers idempotently copy the plugin bundle (`plugin.json`, `mcp_config.json`, `README.md`, `README.en.md`, `assets/`, `rules/`, `skills/`, `mcp-server/`) into `~/.gemini/config/plugins/google-ai-ultra-hub` (excluding `.git/`, `scripts/`, `tests/`, and `.github/`) and rewrite any path placeholders inside the installed `mcp_config.json` to the resolved installation path.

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

Reload or restart Antigravity after installing.

---

## Example Prompts

- **Google Flow**: *"Check my remaining AI Credits in Google Flow and generate a 16:9 cinematic drone shot of a misty mountain sunrise."*
- **Google Whisk**: *"Use Google Whisk to remix `subject.png`, `scene.jpg`, and `style.png` into a retro-futuristic poster and download the result."*
- **NotebookLM**: *"Create a NotebookLM notebook from `research.pdf` and this YouTube talk, summarize the key findings, and start an Audio Overview."*
- **Google Colab**: *"Open Colab, switch to an A100/T4 GPU runtime, run `train.ipynb`, return the evaluation metrics, and disconnect the runtime when done."*

---

## Development & Testing (`node --test`)

This repository has **zero external npm dependencies**. Run the full test suite directly with Node's built-in test runner:

```bash
node --test tests/mcp-server.test.mjs
```

The test suite verifies:
- `stageAsset` validation, allowlist enforcement (`ULTRA_HUB_ALLOWED_DIRS`, path traversal & symlink blocking), SHA-256 hashing, and rejection of missing/disallowed/oversized files
- Pipeline state machine lifecycle (`pending -> running -> failed -> retry -> completed`), multi-process `state.json.lock` serialization across concurrent writes, and automatic stale lock recovery
- Quota ledger snapshots, delta calculation, and hourly burn-rate metrics
- `checkDrivers` against local mock HTTP servers (`connected`, `disconnected`, `unreachable`), HMAC-SHA256 `/api/health` signature headers, and proxy bypass behavior
- End-to-end MCP JSON-RPC 2.0 dispatch (`initialize`, `ping`, `tools/list`, `tools/call`) and dual stdio framing (`Content-Length` & newline-delimited JSON-RPC)

---

## Publishing to GitHub

1. Update `"repository"` in `plugin.json` and the clone/release URLs in `README.md` and `README.en.md` to match your GitHub username.
2. Create an empty repository named `google-ai-ultra-hub` on GitHub.
3. Push the local `main` branch:

```bash
git remote add origin https://github.com/onelastxuan/google-ai-ultra-hub.git
git push -u origin main
```

---

## License

Licensed under the [MIT License](./LICENSE).
