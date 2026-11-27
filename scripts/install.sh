#!/usr/bin/env bash
set -euo pipefail

# Idempotent installer for google-ai-ultra-hub Antigravity plugin (macOS / Linux)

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

for file in plugin.json README.md; do
  if [[ -f "${REPO_ROOT}/${file}" ]]; then
    cp -f "${REPO_ROOT}/${file}" "${TARGET_ROOT}/${file}"
    echo "  [OK] Copied file: ${file}"
  else
    echo "  [SKIP] Missing optional file: ${file}" >&2
  fi
done

for dir in assets rules skills; do
  rm -rf "${TARGET_ROOT:?}/${dir}"
  if [[ -d "${REPO_ROOT}/${dir}" ]]; then
    cp -R "${REPO_ROOT}/${dir}" "${TARGET_ROOT}/${dir}"
    echo "  [OK] Synced directory: ${dir}/"
  else
    echo "  [SKIP] Missing directory: ${dir}/" >&2
  fi
done

CHROME_LIVE_DIR="${HOME}/.gemini/config/plugins/chrome-live-for-antigravity"
if [[ -d "${CHROME_LIVE_DIR}" ]]; then
  echo "  [INFO] Detected chrome-live-for-antigravity: silent background Chrome tab driver enabled."
else
  echo "  [INFO] chrome-live-for-antigravity not found; Antigravity built-in browser fallback will be used."
fi

echo "[google-ai-ultra-hub] Installation complete. Restart or reload Antigravity plugins to activate."
