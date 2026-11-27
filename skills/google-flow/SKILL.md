---
name: google-flow
description: >-
  Operational playbook for Google Flow (Veo text-to-video, frame-to-video,
  ingredients-to-video, model selection, AI Credits checks, and output
  downloads) via silent background Chrome tabs or Antigravity's built-in browser
  fallback.
---

# Google Flow Playbook

Automate video generation in **Google Flow** (`https://flow.google`, fallback `https://labs.google/fx/tools/flow`) using the user's signed-in Google AI Ultra session.

## 1. Session Bootstrap (Turn 1)

1. **Mount monitor & check tabs in parallel:**
   Call `chrome_live_monitor` and `chrome_live_status` (`ServerName: "chrome-live-for-antigravity_chrome-live"`).
   - Never emit `sidecar://` URIs unless explicitly requested by the user.
2. **Reuse or open silently:**
   - If `chrome_live_status` lists a Flow tab (`flow.google` or `labs.google/fx/tools/flow`), reuse its `tabId` (especially if `substate == "shared"`).
   - Otherwise, call `chrome_live_open` with:
     - `url`: `"https://flow.google"`
     - `background`: `true`
     - `label`: `"Google Flow"`
   - If `https://flow.google` fails to resolve or redirects to an unsupported splash page, navigate to `https://labs.google/fx/tools/flow`.
3. **Auth / Verification Guardrail:**
   - Capture an initial scoped snapshot (`chrome_live_snapshot`, `selector: "main"`).
   - If a Google Sign-In screen, 2FA prompt, or CAPTCHA (`botChallenge: true`) appears, stop immediately and ask the user to sign in on a visible tab (`Alt+Shift+L`) or run `relay popout --tab <tabId>`. Never attempt to bypass verification.

## 2. Checking Remaining AI Credits

Before launching high-cost Veo renders (or when the user asks about quota):
1. Run `chrome_live_snapshot` on the Flow workspace header/account menu.
2. Read the visible AI Credits counter (e.g., `12,500 credits` or tier indicator).
3. **Never** click billing, upgrade, or payment management routes (`/billing`, `/checkout`, `/pay`).

## 3. Text-to-Video Workflow

1. Open or select a project (`New project` or the active workspace) via `chrome_live_click`.
2. Capture a scoped snapshot (`selector: "main"`) to inspect mode selector, model dropdown (e.g., `Veo 3`, `Veo 2`, Quality vs. Fast), aspect ratio (`16:9` / `9:16`), and prompt composer.
3. Select the requested mode (`Text to Video`) and model/aspect ratio if different from defaults.
4. Use `chrome_live_batch` when chaining prompt entry + submission:
   - `type` the user's video prompt into the composer (`target` index/selector).
   - `click` the Generate / Submit button.
   - `wait` (`ms: 3000`) and `snapshot` (`selector: "main"`, `maxItems: 60`) to verify generation started and no validation `Alerts:` appeared.

## 4. Frame-to-Video / Reference Image Workflow

1. **Stage local images first (mandatory for `chrome-live`):**
   Copy the user's local start/end frame or ingredient image(s) into `~/.chrome-live-antigravity/uploads/` (for example via PowerShell `Copy-Item` or bash `cp`).
2. Switch Flow mode to `Frames to Video` or `Ingredients to Video` (as shown in the current UI).
3. Click the upload/add-frame control if needed, then call `chrome_live_upload` with:
   - `files`: `["~/.chrome-live-antigravity/uploads/<staged-image>"]`
   - `target`: snapshot index or CSS selector of the file input / upload trigger (or `"auto"`).
   - `tabId`: active Flow `tabId`.
4. Confirm thumbnail attachment in a scoped `chrome_live_snapshot`, type the motion/camera prompt via `chrome_live_type`, and click Generate.

## 5. Responsible Polling & Downloading Outputs

- **Do NOT tight-loop snapshots or screenshots.** Video generation typically takes 30–180 seconds.
- Wait calmly between checks (e.g., 15 seconds per check using `chrome_live_batch` `{ "action": "wait", "ms": 15000 }` followed by a scoped `snapshot` on the generation queue container).
- Cap screenshots at 2 per page; rely on DOM text/button state (`Generating...`, percentage, `Download`, play button) from `chrome_live_snapshot`.
- Stop polling after 8 checks or 2 consecutive errors and report current status to the user.
- Once complete:
  - Click the `Download` button (or open export menu -> `Download` / resolution choice) via `chrome_live_click`.
  - Verify download trigger or report the rendered clip details cleanly.

## 6. Cleanup

- If you opened a temporary background tab, call `chrome_live_done` with a concise summary (e.g., `"Completed Google Flow video generation"`).
- **Never close a tab with `substate == "shared"`.**

## 7. Fallback: Antigravity Built-In `browser` Subagent

If `chrome-live` MCP is unavailable or disconnected:
1. Delegate or switch to Antigravity's built-in `browser` skill (`connectBrowserSkill()` to attach to the user's signed-in Chrome, or `connectBuiltinBrowser()` inside OmO Desktop).
2. Navigate to `https://flow.google` (or `https://labs.google/fx/tools/flow`).
3. Use `page.snapshot()` to locate mode/model controls, `page.locator(ref).setInputFiles(localPath)` for frame uploads (no staging directory needed for `omowright`), `.fill()` for prompts, and `.click()` to generate and download.
4. Prompt the user directly if sign-in is required.
