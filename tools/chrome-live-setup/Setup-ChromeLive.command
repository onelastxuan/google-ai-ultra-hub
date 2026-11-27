#!/usr/bin/env bash
set -euo pipefail

# macOS double-clickable wrapper for setup-chrome-live.sh
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
bash "${SCRIPT_DIR}/setup-chrome-live.sh" "$@"
STATUS=$?

echo ""
read -r -p "Press Enter to close this window..." _ || true
exit "${STATUS}"
