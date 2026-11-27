# Google AI Ultra Hub

[简体中文文档](./README.md)

**Google AI Ultra Hub** is an Antigravity plugin that unifies Google AI Ultra's exclusive web tools — **Google Flow**, **Google Whisk**, **NotebookLM**, and **Google Colab (GPU/TPU CCUs)** — inside a single conversational workflow.

Stop juggling browser tabs, losing window focus, or repeating manual UI steps. Run video generation, multi-image remixing, grounded research, and GPU notebook execution quietly from Antigravity.

---

## Key Features

- **All-in-One Ultra Tool Suite**:
  - **Google Flow** (`google-flow`): Text-to-video and frame-to-video (Veo), model/aspect selection, remaining AI Credits check, responsible polling, and clip downloads.
  - **Google Whisk** (`google-whisk`): Upload Subject, Scene, and Style reference images, enter remix prompts, animate outputs, and download results.
  - **NotebookLM** (`google-notebooklm`): Open or create notebooks, upload local PDF/Markdown/TXT sources, add web/YouTube links, ask grounded questions, save Studio notes, and trigger Audio Overviews.
  - **Google Colab** (`google-colab`): Switch to GPU/TPU runtimes (leveraging Ultra's 2,000 monthly CCUs), run cells, inspect outputs, and cleanly disconnect runtimes afterward to prevent CCU waste.
  - **Unified Hub & Status Router** (`ai-ultra-hub`): Cross-tool pipelines (e.g., Whisk keyframe -> Flow video) and read-only AI Credits / plan checks via Flow or `https://one.google.com`.
- **Dual-Driver Architecture**:
  - **Silent Background Default (`chrome-live`)**: Uses `chrome-live-for-antigravity_chrome-live` MCP tools inside your already signed-in Chrome in the collapsed `Live · Active` background tab group — no focus stealing, with an inline live preview card.
  - **Graceful Fallback (`browser` subagent)**: Automatically falls back to Antigravity's built-in `browser` subagent/skill when `chrome-live` is not installed.
- **Strict Safety Guardrails**:
  - Zero access to billing, checkout, payment, or subscription upgrade/cancellation routes (`/checkout`, `/pay`, `/billing`).
  - Never bypasses Google sign-in, 2FA, or CAPTCHAs (delegates cleanly back to the user).
  - Treats all scraped DOM content, notebook sources, and Colab outputs as untrusted data (`<untrusted_page_content>`).
  - Cleans up temporary worker tabs with `chrome_live_done` and never closes user-shared (`substate == "shared"`) tabs.

---

## Repository Structure

```text
google-ai-ultra-hub/
├── plugin.json                    # Antigravity plugin manifest
├── assets/
│   └── logo.svg                   # 128x128 square SVG icon
├── rules/
│   └── AGENTS.md                  # Always-on routing & safety guardrails
├── skills/
│   ├── ai-ultra-hub/SKILL.md      # Unified router, AI Credits check & chaining
│   ├── google-flow/SKILL.md       # Google Flow operational playbook
│   ├── google-whisk/SKILL.md      # Google Whisk operational playbook
│   ├── google-notebooklm/SKILL.md # NotebookLM operational playbook
│   └── google-colab/SKILL.md      # Google Colab GPU/CCU playbook
├── scripts/
│   ├── install.ps1                # Windows PowerShell installer
│   └── install.sh                 # macOS / Linux Bash installer
├── README.md                      # Primary Simplified Chinese README
├── README.en.md                   # English README
├── LICENSE                        # MIT License
└── .gitignore
```

---

## One-Command Installation

Both installers idempotently copy the plugin bundle (`plugin.json`, `assets/`, `rules/`, `skills/`, `README.md`) into `~/.gemini/config/plugins/google-ai-ultra-hub` (excluding `.git/` and `scripts/`).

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

Reload or restart Antigravity after installing.

---

## Example Prompts

- **Google Flow**: *"Check my remaining AI Credits in Google Flow and generate a 16:9 cinematic drone shot of a misty mountain sunrise."*
- **Google Whisk**: *"Use Google Whisk to remix `subject.png`, `scene.jpg`, and `style.png` into a retro-futuristic poster and download the result."*
- **NotebookLM**: *"Create a NotebookLM notebook from `research.pdf` and this YouTube talk, summarize the key findings, and start an Audio Overview."*
- **Google Colab**: *"Open Colab, switch to an A100/T4 GPU runtime, run `train.ipynb`, return the evaluation metrics, and disconnect the runtime when done."*

---

## Publishing to GitHub

1. Update `"repository"` in `plugin.json` and the clone URLs in `README.md` / `README.en.md` to match your GitHub username.
2. Create an empty repository named `google-ai-ultra-hub` on GitHub.
3. Push the local `main` branch:

```bash
git remote add origin https://github.com/<your-username>/google-ai-ultra-hub.git
git push -u origin main
```

---

## License

Licensed under the [MIT License](./LICENSE).
