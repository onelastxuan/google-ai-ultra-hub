#!/usr/bin/env bash
set -euo pipefail

# Idempotent installer for google-ai-ultra-hub Antigravity plugin (macOS / Linux)
# Copies plugin.json, mcp_config.json, README.md, README.en.md, assets/, rules/,
# skills/, and mcp-server/ (excluding .git/, scripts/, tests/, .github/).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TARGET_ROOT="${1:-${HOME}/.gemini/config/plugins/google-ai-ultra-hub}"

if [[ ! -f "${REPO_ROOT}/plugin.json" ]]; then
  echo "[ERROR] plugin.json not found in ${REPO_ROOT}. Run this script from inside the repository." >&2
  exit 1
fi

echo "[google-ai-ultra-hub] Installing plugin bundle..."
echo "  Source : ${REPO_ROOT}"
echo "  Target : ${TARGET_ROOT}"

mkdir -p "${TARGET_ROOT}"
ABS_TARGET_ROOT="$(cd "${TARGET_ROOT}" && pwd)"
ABS_TARGET_ROOT="${ABS_TARGET_ROOT%/}"

for file in plugin.json mcp_config.json README.md README.en.md; do
  if [[ -f "${REPO_ROOT}/${file}" ]]; then
    cp -f "${REPO_ROOT}/${file}" "${ABS_TARGET_ROOT}/${file}"
    echo "  [OK] Copied file: ${file}"
  else
    echo "  [SKIP] Missing optional file: ${file}" >&2
  fi
done

if [[ -f "${ABS_TARGET_ROOT}/mcp_config.json" ]]; then
  MCP_CONTENT="$(cat "${ABS_TARGET_ROOT}/mcp_config.json")"
  UPDATED_CONTENT="${MCP_CONTENT//__PLUGIN_ROOT__/${ABS_TARGET_ROOT}}"
  UPDATED_CONTENT="${UPDATED_CONTENT//\$\{PLUGIN_DIR\}/${ABS_TARGET_ROOT}}"
  if [[ "${UPDATED_CONTENT}" != "${MCP_CONTENT}" ]]; then
    printf '%s\n' "${UPDATED_CONTENT}" > "${ABS_TARGET_ROOT}/mcp_config.json"
    echo "  [OK] Configured mcp_config.json root -> ${ABS_TARGET_ROOT}"
  fi
fi

for dir in assets rules skills mcp-server; do
  rm -rf "${ABS_TARGET_ROOT:?}/${dir}"
  if [[ -d "${REPO_ROOT}/${dir}" ]]; then
    cp -R "${REPO_ROOT}/${dir}" "${ABS_TARGET_ROOT}/${dir}"
    echo "  [OK] Synced directory: ${dir}/"
  else
    echo "  [SKIP] Missing directory: ${dir}/" >&2
  fi
done

if command -v node >/dev/null 2>&1; then
  echo "  [INFO] Detected Node.js $(node -v) for local MCP server."
else
  echo "  [WARN] Node.js (>=20) not found on PATH; google-ai-ultra-hub MCP server requires Node.js >=20." >&2
fi

CHROME_LIVE_DIR="${HOME}/.gemini/config/plugins/chrome-live-for-antigravity"
if [[ -d "${CHROME_LIVE_DIR}" ]]; then
  echo "  [INFO] Detected chrome-live-for-antigravity: silent background Chrome tab driver enabled."
else
  echo "  [INFO] chrome-live-for-antigravity not found; Antigravity built-in browser fallback will be used."
fi

echo "[google-ai-ultra-hub] Installation complete. Restart or reload Antigravity plugins to activate."
