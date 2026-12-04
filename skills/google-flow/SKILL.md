---
name: google-flow
description: >-
  Operational playbook for Google Flow (Veo text-to-video, frame-to-video,
  ingredients-to-video, model selection, AI Credits checks, and output
  downloads) via silent background Chrome tabs or Antigravity's built-in browser
  fallback.
---

# Google Flow Playbook

Automate video generation in **Google Flow** (`https://flow.google.com/`, fallback `https://labs.google/fx/tools/flow`) using the user's signed-in Google AI Ultra session.

## 1. Session Bootstrap & Fast-Snapshot Rules (Turn 1)

1. **Mount monitor & check tabs in parallel:**
   Call `chrome_live_monitor` and `chrome_live_status` (`ServerName: "chrome-live-for-antigravity_chrome-live"`).
   - Never emit `sidecar://` URIs unless explicitly requested by the user.
2. **Reuse or open directly into studio home (avoid `/about`):**
   - If `chrome_live_status` lists an active Flow tab (`flow.google.com` or `labs.google/fx/tools/flow`), reuse its `tabId` (especially if `substate == "shared"`).
   - Otherwise, open **`https://flow.google.com/`** via `chrome_live_batch` (`open` with `label: "Google Flow"` -> `wait: 3000` -> `snapshot` with `maxItems: 30`). Do not linger on `/about`.
   - Click `New project` or reuse an existing `Open project` link (`wait: 3500`, `snapshot` with `selector: "main"`, `maxItems: 40`).
   - Only fall back to `https://labs.google/fx/tools/flow` if `https://flow.google.com/` fails to resolve or redirects to an unsupported splash page.
3. **Anti-Spillover Snapshot Rules (Halve Roundtrips):**
   - Always pass `selector: "main"` and `maxItems: 40` (or `maxItems: 30` during polling) on `snapshot` inside `chrome_live_batch` so the response stays inline and does not spill to a `.txt` file requiring an extra `read_file` turn.
   - Only omit `selector` when inspecting Angular overlay menus (such as the Settings popover or modal dialogs), and still keep `maxItems: 45`.
4. **Auth & First-Time Modal Guardrails:**
   - If a Google Sign-In screen, 2FA prompt, or CAPTCHA (`botChallenge: true`) appears, stop immediately and ask the user to sign in on a visible tab (`Alt+Shift+L`) or run `relay popout --tab <tabId>`. Never attempt to bypass verification.
   - **Welcome / Changelog overlay (`View all changelogs` + `Get started [disabled]`):** Background-throttled tabs can leave `Get started` disabled. Run `node "~/.gemini/antigravity/tools/chrome-live-for-antigravity/bin/chrome-live.mjs" relay popout --tab <tabId>` so the user can click `Get started` once, then `release --tab <tabId>` on the old tab and open a fresh background tab to `https://flow.google.com/`.
   - **First-upload rights dialog (`Rights to use this image`):** Click `I agree` when prompted after the first media upload.

## 2. Checking Remaining AI Credits

Before launching high-cost Veo renders (or when the user asks about quota):
1. Check the visible AI Credits counter (e.g., `48 credits` / `12,500 credits`) inside the Settings popover (`Settings trigger`) or workspace account menu.
2. **Never** click billing, upgrade, or payment management routes (`/billing`, `/checkout`, `/pay`).

## 3. Prompt Library Auto-Fill & Direct Video / Image Fast Path (New Flow UI)

### A. Auto-Fill Trending Prompts by Category (Video & Image)
Before writing a prompt from scratch, call `ultra_prompt_fill` (`ServerName: "google-ai-ultra-hub_google-ai-ultra-hub_mcp"`) with `mode` (`"video"` or `"image"`), `category` or `query` (Chinese or English, e.g. `travel_vlog` / `"旅游"`, `portrait_frames` / `"原图直出"`, `scenic_broll` / `"空镜"`, `portrait_editorial` / `"生图"`, `identity_swap_scene` / `"换背景"`, `product_hero` / `"商品图"`, `travel_poster` / `"海报"`, `social_cover` / `"封面"`), and optional `slots` overrides.
- It returns a battle-tested `filledPrompt` (Veo 3 cinematography/lighting/audio structure or Nano Banana natural-language/identity-lock structure) plus `recommendedSettings`.
- To add new trending prompts to the persistent library (`~/.google-ai-ultra-hub/prompts.json`), call `ultra_prompt_save`.

### B. Direct Video & Image Mode Fast Path
The new Flow project studio defaults to the **Flow Agent** sidebar (`Untitled session`) and image generation (**Nano Banana**). To generate directly without wasting turns in the agent chat:

1. **Exit Flow Agent & sidebar if present:**
   - If the `Close` button for `Untitled session` is visible, click it.
   - If the `Flow Agent` toggle button shows `checked: true`, click `Flow Agent` to switch back to direct generation controls.
2. **Configure Video (Veo) or Image (Nano Banana) in the Settings overlay:**
   - Click `Settings trigger` (or its snapshot index) -> `wait: 600` -> `snapshot` (`maxItems: 55`, no `selector`).
   - Prefer clicking by exact visible label (`"Video"` or `"Image"`, `"Frames"` or `"Ingredients"`, `"16:9"`, `"9:16"`, `"3:4"`, `"1:1"`, `"High"`, `"x1"` / `"x2"`) because Angular `#mat-button-toggle-N-button` IDs can shift across sessions.
   - **Click `Settings trigger` again to collapse the overlay** before typing or clicking Submit (an open Angular overlay intercepts `Start generation` clicks).

## 4. Text-to-Video & Ingredients / Frames Workflow

1. **Stage local images first (mandatory for `chrome-live`):**
   Copy the user's local start/end frame or ingredient image(s) into `~/.chrome-live-antigravity/uploads/<subdir>/` (e.g., via PowerShell `Copy-Item` or bash `cp`).
2. **Upload Ingredients / Frames:**
   - Click `Add ingredients to the prompt box`.
   - Call `chrome_live_upload` with `files: ["~/.chrome-live-antigravity/uploads/<subdir>/<file>", ...]` and `tabId` (if `paste_fallback` triggers, it attaches multiple images directly as `Ingredient` chips in the prompt box).
   - If the `Rights to use this image` dialog appears, click `I agree`; wait 3s and verify `Ingredient` chips are attached.
3. **Collapse overlays, enter prompt, and submit in one batch:**
   - **Mandatory check:** Ensure both `Add ingredients to the prompt box` and `Settings trigger` are collapsed (`expanded: false`) before submitting. If `Add ingredients to the prompt box` is still `expanded: true`, click it once to close its drawer.
   - In `chrome_live_batch`:
     - `type` into `div[aria-label="What do you want to create?"]` (`role="textbox"`).
     - `wait` (`ms: 500`).
     - `click` `button[aria-label="Start generation"]`.
     - `wait` (`ms: 4000`) and `snapshot` (`selector: "main"`, `maxItems: 30`) to confirm generation started (e.g., `0%` in `excerpt`) and no validation `Alerts:` appeared.

## 5. Responsible Polling & Delivery

- **Do NOT tight-loop snapshots or screenshots.** Video generation typically takes 30–180 seconds.
- Poll calmly using `chrome_live_batch` (`wait: 20000` -> `snapshot` with `selector: "main"`, `maxItems: 30`), watching `excerpt` for progress percentages (`0%` -> `33%` -> percentages disappear when finished).
- Cap screenshots at 2 per page; stop polling after 8 checks or 2 consecutive errors and report current status to the user.
- Once complete:
  - Click `Download` if a direct single-clip download is desired, **OR** when multiple versions (`x2`+) or 1080p upscale options are available for user selection, **keep the tab open** and run:
    `node "~/.gemini/antigravity/tools/chrome-live-for-antigravity/bin/chrome-live.mjs" release --tab <tabId>`
    so the user can preview, pick the best take, and export 1080p directly in Chrome.

## 6. v0.3.0 Batch Queue, Magic-Byte Download, Visual QA & Stitching

For multi-shot films (3–20 shots) where consistency and credit discipline matter:

1. **Stills First (Free Lock):** Generate character/scene keyframe stills with Nano Banana first (`0` video credits). Only move to Video after approving the still.
2. **Non-Idempotent Credit & Pacing Guard (`ultra_queue_guard`):**
   - Before each shot, call `ultra_queue_guard` (`action: "next_ready"`) to respect human-like 25–70s pacing cooldown.
   - Read live `Generating will use <N> credits`, then call `ultra_queue_guard` (`action: "mark_dispatched"`, `estimatedCredits`, `maxCredits`).
   - If polling times out after dispatch, call `ultra_queue_guard` (`action: "check_retry"`, `reason: "timeout"`) — **never blindly re-submit** a timed-out shot that already reached Flow (`INDETERMINATE_SENT_TO_FLOW`); inspect the project grid and download existing output instead.
3. **Magic-Byte Collection (`ultra_collect_download`):**
   - Snapshot `~/Downloads` before clicking `Download` (or `Library -> Collection -> Download collection` ZIP for 4+ shots), then call `ultra_collect_download` to detect real extensions from file magic bytes (prevents PNG stills saved as `.mp4`).
4. **VLM Visual QA & Lossless Stitching (`ultra_media_stitch` + `ultra_shot_eval`):**
   - Call `ultra_media_stitch` (`action: "extract_frames"`, `count: 3`), inspect frames visually, and log scores (`0-10`) via `ultra_shot_eval` (auto-flags `rework` below threshold `7`).
   - Once all shots pass, stitch ordered clips losslessly via `ultra_media_stitch` (`action: "concat_lossless"`).

## 7. Cleanup

- Use `chrome-live.mjs release --tab <tabId>` whenever the user needs to keep the generated project tab open for preview/download.
- Only call `chrome_live_done` when a temporary background tab can be closed immediately (e.g., read-only checks or after confirmed download).
- **Never close a tab with `substate == "shared"`.**

## 7. Fallback: Antigravity Built-In `browser` Subagent

If `chrome-live` MCP is unavailable or disconnected:
1. Delegate or switch to Antigravity's built-in `browser` skill (`connectBrowserSkill()` to attach to the user's signed-in Chrome, or `connectBuiltinBrowser()` inside OmO Desktop).
2. Navigate to `https://flow.google.com/` (or `https://labs.google/fx/tools/flow`).
3. Use `page.snapshot()` to locate mode/model controls, `page.locator(ref).setInputFiles(localPath)` for frame uploads (stage under `<Artifact Directory Path>/browser_sandbox/uploads/` for the built-in `browser` subagent), `.fill()` for prompts, and `.click()` to generate and download.
4. Prompt the user directly if sign-in is required.
