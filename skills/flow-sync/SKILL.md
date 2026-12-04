---
name: flow-sync
description: >-
  Manual zero-credit maintenance skill: read-only audit of https://flow.google.com
  changelogs, model pickers, download tiers, and UI labels to detect drift and
  patch google-ai-ultra-hub playbooks without spending any AI Credits.
disable-model-invocation: true
---

# Flow Sync (Zero-Credit Live UI Drift Audit)

Run this skill only when explicitly triggered (e.g. `/flow-sync`) to keep `google-ai-ultra-hub` aligned with live Google Flow UI changes.

## Hard Rules
1. **Zero Credits & Zero Mutations:** Strictly read-only. Never click `Start generation`, `Delete`, `Move to trash`, or paid `4K Upscaled` exports.
2. **Fast-Path Auth Check:** Confirm signed-in state via `Account details`, `+ New project`, and `flow.google.com` staying off `accounts.google.com`.

## 5-Surface Read-Only Audit Checklist
1. **Changelogs (`https://flow.google.com/changelogs`):** Record new launches and `Leaving <Date>` deprecation notices since the last sync.
2. **Project Workspace (`/project/<id>`):** Verify `Flow Agent` toggle vs Manual Mode composer button labels.
3. **Settings Overlay (`Settings trigger`):** Check exact Image models (`Nano Banana` variants) and Video models (`Veo 3.1`, `Omni 1.2 Flash`), aspect ratios, durations, and live credit quotes.
4. **Ingredients / Characters Picker:** Check `+` upload menu and `@` character/asset filter labels.
5. **Download Submenu:** Verify export tiers (`270p GIF`, `720p`, `1080p`, `4K · 50 credits`) and `Collections -> Download collection` ZIP availability.

## Output
Produce a concise drift diff grouped into **Added / Changed / Deprecated / Removed**, then patch `skills/google-flow/SKILL.md` and `skills/google-whisk/SKILL.md` accordingly.
