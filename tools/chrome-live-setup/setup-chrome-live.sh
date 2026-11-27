#!/usr/bin/env bash
set -euo pipefail

# Cross-platform macOS / Linux Chrome Live setup wizard (zero Chrome config tampering)
# Mirrors ChromeLiveAutoSetup.cs behavior for POSIX environments.

REPO_URL="https://github.com/CHANPAJN/chrome-live-for-antigravity.git"
REPO_DIR="${HOME}/.gemini/antigravity/tools/chrome-live-for-antigravity"
EXTENSION_DIR="${REPO_DIR}/extension"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/chrome-live-for-antigravity"
STATE_DIR="${CHROME_LIVE_HOME:-${HOME}/.chrome-live-antigravity}"
AUTH_TOKEN_PATH="${CHROME_LIVE_AUTH_TOKEN_PATH:-${STATE_DIR}/auth.token}"
PORT="${CHROME_LIVE_PORT:-28196}"

if ! [[ "${PORT}" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  PORT=28196
fi

IS_CHECK_MODE=0
CHECK_OUT_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      IS_CHECK_MODE=1
      if [[ $# -gt 1 && "${2}" != --* ]]; then
        CHECK_OUT_FILE="$2"
        shift
      fi
      ;;
    --check=*)
      IS_CHECK_MODE=1
      CHECK_OUT_FILE="${1#--check=}"
      ;;
    -h|--help)
      cat <<'EOF'
Usage: setup-chrome-live.sh [--check [output.json]]

Interactive mode (default):
  1. Verifies Node.js >= 20 and git
  2. Clones chrome-live-for-antigravity (if missing)
  3. Runs setup, install --with-plugin, and start
  4. Copies extension/ path to clipboard and opens chrome://extensions + extension/ folder
  5. Polls http://127.0.0.1:28196/api/health with HMAC-SHA256 auth until connected

Diagnostic mode (--check):
  Prints JSON diagnostics and exits with:
    0 = extensionConnected is true
    2 = daemon is reachable, extensionConnected is false
    3 = daemon is unreachable
EOF
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
  shift
done

probe_health_with_node() {
  local node_bin="$1"
  CHROME_LIVE_PORT_ARG="${PORT}" \
  CHROME_LIVE_AUTH_TOKEN_PATH_ARG="${AUTH_TOKEN_PATH}" \
  "${node_bin}" - <<'NODE'
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");

const port = Number.parseInt(process.env.CHROME_LIVE_PORT_ARG || "28196", 10) || 28196;
const tokenPath = process.env.CHROME_LIVE_AUTH_TOKEN_PATH_ARG || "";

function readToken() {
  const envTok = (process.env.CHROME_LIVE_TOKEN || "").trim();
  if (envTok.length >= 16) return envTok;
  if (tokenPath && fs.existsSync(tokenPath)) {
    try {
      const raw = fs.readFileSync(tokenPath, "utf8").trim();
      if (raw.length >= 16) return raw;
    } catch {}
  }
  return "";
}

function buildHeaders(token, routePath) {
  const headers = { Accept: "application/json" };
  if (!token) return headers;
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString("hex");
  const emptySha = crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex");
  const hdrCanonical = JSON.stringify(["chrome-live:http-hdr:v2", "GET", routePath, ts, nonce, 0]);
  const reqCanonical = JSON.stringify(["chrome-live:http-req:v2", "GET", routePath, ts, nonce, emptySha]);
  headers["X-Chrome-Live-Ts"] = ts;
  headers["X-Chrome-Live-Nonce"] = nonce;
  headers["X-Chrome-Live-Hdr-Sig"] = crypto.createHmac("sha256", token).update(hdrCanonical, "utf8").digest("hex");
  headers["X-Chrome-Live-Sig"] = crypto.createHmac("sha256", token).update(reqCanonical, "utf8").digest("hex");
  return headers;
}

function requestRoute(routePath, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: routePath,
        method: "GET",
        headers: buildHeaders(token, routePath),
        timeout: 1500,
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Timed out after 1500ms")));
    req.on("error", reject);
    req.end();
  });
}

(async () => {
  const result = {
    daemonReachable: false,
    httpStatusCode: 0,
    extensionConnected: false,
    daemonPid: 0,
    extensionVersion: "",
    error: "",
  };
  const token = readToken();
  try {
    let resp = await requestRoute("/api/health", token);
    if (resp.statusCode === 404) {
      resp = await requestRoute("/health", token);
    }
    result.daemonReachable = true;
    result.httpStatusCode = resp.statusCode;
    if (resp.statusCode >= 200 && resp.statusCode < 300) {
      const payload = JSON.parse(resp.bodyText || "{}");
      result.extensionConnected = payload.extensionConnected === true;
      if (Number.isInteger(payload.daemonPid)) result.daemonPid = payload.daemonPid;
      if (typeof payload.extensionVersion === "string") result.extensionVersion = payload.extensionVersion;
    } else {
      result.error = `HTTP ${resp.statusCode}`;
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  process.stdout.write(JSON.stringify(result));
})();
NODE
}

run_check_mode() {
  local node_path=""
  local node_version=""
  local node_major=0
  local node_ok="false"

  if command -v node >/dev/null 2>&1; then
    node_path="$(command -v node)"
    node_version="$(node -v 2>/dev/null || true)"
    node_major="$(node -p "Number.parseInt(process.versions.node.split('.')[0], 10) || 0" 2>/dev/null || echo 0)"
    if (( node_major >= 20 )); then
      node_ok="true"
    fi
  fi

  local git_path=""
  local git_version=""
  local git_ok="false"
  if command -v git >/dev/null 2>&1; then
    git_path="$(command -v git)"
    git_version="$(git --version 2>/dev/null || true)"
    if [[ -n "${git_version}" ]]; then
      git_ok="true"
    fi
  fi

  local repo_exists="false"
  local ext_exists="false"
  local plugin_exists="false"
  local token_exists="false"
  [[ -f "${REPO_DIR}/bin/chrome-live.mjs" ]] && repo_exists="true"
  [[ -f "${EXTENSION_DIR}/manifest.json" ]] && ext_exists="true"
  [[ -d "${PLUGIN_DIR}" ]] && plugin_exists="true"
  [[ -f "${AUTH_TOKEN_PATH}" ]] && token_exists="true"

  local health_json='{"daemonReachable":false,"httpStatusCode":0,"extensionConnected":false,"daemonPid":0,"extensionVersion":"","error":"Node.js not found"}'
  if [[ -n "${node_path}" ]]; then
    health_json="$(probe_health_with_node "${node_path}")"
  fi

  local full_json=""
  if [[ -n "${node_path}" ]]; then
    full_json="$("${node_path}" -e '
      const health = JSON.parse(process.argv[1]);
      const out = {
        port: Number(process.argv[2]),
        nodeOk: process.argv[3] === "true",
        nodeVersion: process.argv[4],
        nodePath: process.argv[5],
        gitOk: process.argv[6] === "true",
        gitVersion: process.argv[7],
        gitPath: process.argv[8],
        repoDir: process.argv[9],
        repoExists: process.argv[10] === "true",
        extensionDir: process.argv[11],
        extensionDirExists: process.argv[12] === "true",
        pluginDir: process.argv[13],
        pluginExists: process.argv[14] === "true",
        authTokenExists: process.argv[15] === "true",
        daemonReachable: Boolean(health.daemonReachable),
        httpStatusCode: Number(health.httpStatusCode || 0),
        daemonPid: Number(health.daemonPid || 0),
        extensionConnected: Boolean(health.extensionConnected),
        extensionVersion: String(health.extensionVersion || ""),
        error: String(health.error || ""),
      };
      console.log(JSON.stringify(out, null, 2));
    ' "${health_json}" "${PORT}" "${node_ok}" "${node_version}" "${node_path}" "${git_ok}" "${git_version}" "${git_path}" "${REPO_DIR}" "${repo_exists}" "${EXTENSION_DIR}" "${ext_exists}" "${PLUGIN_DIR}" "${plugin_exists}" "${token_exists}")"
  else
    full_json="$(cat <<EOF
{
  "port": ${PORT},
  "nodeOk": false,
  "nodeVersion": "",
  "nodePath": "",
  "gitOk": ${git_ok},
  "gitVersion": "${git_version}",
  "gitPath": "${git_path}",
  "repoDir": "${REPO_DIR}",
  "repoExists": ${repo_exists},
  "extensionDir": "${EXTENSION_DIR}",
  "extensionDirExists": ${ext_exists},
  "pluginDir": "${PLUGIN_DIR}",
  "pluginExists": ${plugin_exists},
  "authTokenExists": ${token_exists},
  "daemonReachable": false,
  "httpStatusCode": 0,
  "daemonPid": 0,
  "extensionConnected": false,
  "extensionVersion": "",
  "error": "Node.js not found"
}
EOF
)"
  fi

  if [[ -n "${CHECK_OUT_FILE}" ]]; then
    mkdir -p "$(dirname "${CHECK_OUT_FILE}")"
    printf '%s\n' "${full_json}" > "${CHECK_OUT_FILE}"
  fi

  printf '%s\n' "${full_json}"

  if [[ "${health_json}" == *'"extensionConnected":true'* ]]; then
    exit 0
  elif [[ "${health_json}" == *'"daemonReachable":true'* ]]; then
    exit 2
  else
    exit 3
  fi
}

if (( IS_CHECK_MODE == 1 )); then
  run_check_mode
fi

OS_NAME="$(uname -s)"

echo "============================================================"
echo "  Chrome Live Setup Wizard (macOS / Linux)"
echo "============================================================"
echo ""

# 1. Verify Node.js >= 20 and git
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js (>= 20) is not installed." >&2
  if [[ "${OS_NAME}" == "Darwin" ]]; then
    echo "  Install via Homebrew: brew install node@22" >&2
  else
    echo "  Install via nvm or your package manager (e.g. Node.js 20/22 LTS)." >&2
  fi
  exit 1
fi

NODE_BIN="$(command -v node)"
NODE_VER="$("${NODE_BIN}" -v)"
NODE_MAJOR="$("${NODE_BIN}" -p "Number.parseInt(process.versions.node.split('.')[0], 10) || 0")"
if (( NODE_MAJOR < 20 )); then
  echo "[ERROR] Node.js >= 20 is required (found ${NODE_VER} at ${NODE_BIN})." >&2
  exit 1
fi
echo "[OK] Node.js ${NODE_VER} (${NODE_BIN})"

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] git is not installed." >&2
  if [[ "${OS_NAME}" == "Darwin" ]]; then
    echo "  Install via: xcode-select --install   (or: brew install git)" >&2
  else
    echo "  Install via your package manager (e.g. sudo apt-get install -y git)." >&2
  fi
  exit 1
fi
echo "[OK] $(git --version)"

# 2. Clone chrome-live-for-antigravity if missing
if [[ ! -f "${REPO_DIR}/bin/chrome-live.mjs" ]]; then
  echo ""
  echo "[STEP] Cloning chrome-live-for-antigravity -> ${REPO_DIR}"
  mkdir -p "$(dirname "${REPO_DIR}")"
  if [[ -d "${REPO_DIR}" && ! -d "${REPO_DIR}/.git" ]]; then
    rmdir "${REPO_DIR}" 2>/dev/null || true
  fi
  git clone "${REPO_URL}" "${REPO_DIR}"
else
  echo "[OK] Repository present at ${REPO_DIR}"
fi

# 3. Run setup, install --with-plugin, and start
echo ""
echo "[STEP] Running chrome-live setup..."
(cd "${REPO_DIR}" && "${NODE_BIN}" ./bin/chrome-live.mjs setup)

echo ""
echo "[STEP] Running chrome-live install --with-plugin..."
(cd "${REPO_DIR}" && "${NODE_BIN}" ./bin/chrome-live.mjs install --with-plugin)

echo ""
echo "[STEP] Starting Chrome Live daemon..."
(cd "${REPO_DIR}" && "${NODE_BIN}" ./bin/chrome-live.mjs start)

# 4. Copy extension/ path to clipboard (never modifies Chrome Preferences/config)
copy_to_clipboard() {
  local text="$1"
  if [[ "${OS_NAME}" == "Darwin" ]] && command -v pbcopy >/dev/null 2>&1; then
    printf '%s' "${text}" | pbcopy
    return 0
  fi
  if command -v wl-copy >/dev/null 2>&1; then
    printf '%s' "${text}" | wl-copy
    return 0
  fi
  if command -v xclip >/dev/null 2>&1; then
    printf '%s' "${text}" | xclip -selection clipboard
    return 0
  fi
  if command -v xsel >/dev/null 2>&1; then
    printf '%s' "${text}" | xsel --clipboard --input
    return 0
  fi
  return 1
}

CLIP_STATUS="Clipboard tool unavailable (copy path below manually)"
if copy_to_clipboard "${EXTENSION_DIR}"; then
  CLIP_STATUS="Copied to clipboard!"
fi

# 5. Best-effort open chrome://extensions and extension/ folder
if [[ "${OS_NAME}" == "Darwin" ]]; then
  open "${EXTENSION_DIR}" >/dev/null 2>&1 || true
  open -a "Google Chrome" "chrome://extensions" >/dev/null 2>&1 \
    || open "chrome://extensions" >/dev/null 2>&1 \
    || true
else
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${EXTENSION_DIR}" >/dev/null 2>&1 || true
  fi
  for browser_cmd in google-chrome google-chrome-stable chromium chromium-browser; do
    if command -v "${browser_cmd}" >/dev/null 2>&1; then
      nohup "${browser_cmd}" "chrome://extensions" >/dev/null 2>&1 &
      break
    fi
  done
fi

echo ""
echo "------------------------------------------------------------"
echo "  Manual Extension Load (Zero Chrome Config Tampering)"
echo "------------------------------------------------------------"
echo "  Extension Path (${CLIP_STATUS}):"
echo "    ${EXTENSION_DIR}"
echo ""
echo "  In Google Chrome:"
echo "    1. Open chrome://extensions"
echo "    2. Enable 'Developer mode' (top-right toggle)"
echo "    3. Click 'Load unpacked' and select/paste the path above"
echo "------------------------------------------------------------"
echo ""

# 6. Poll /api/health with HMAC-SHA256 until extensionConnected === true
MAX_POLLS=200
POLL_COUNT=0
echo "[WAIT] Polling http://127.0.0.1:${PORT}/api/health for extension connection (Ctrl+C to cancel)..."

while (( POLL_COUNT < MAX_POLLS )); do
  HEALTH_JSON="$(probe_health_with_node "${NODE_BIN}")"
  if [[ "${HEALTH_JSON}" == *'"extensionConnected":true'* ]]; then
    echo ""
    echo "[READY] Chrome Live extension is connected! (${HEALTH_JSON})"
    exit 0
  fi
  POLL_COUNT=$((POLL_COUNT + 1))
  if (( POLL_COUNT % 10 == 1 )); then
    echo "  ...waiting for Chrome extension (${POLL_COUNT}/${MAX_POLLS})"
  fi
  sleep 1.5
done

echo ""
echo "[WARN] Timed out waiting for extension connection. Run './setup-chrome-live.sh --check' after loading the extension." >&2
exit 2
