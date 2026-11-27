import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

export const DEFAULT_CHROME_LIVE_URL = "http://127.0.0.1:28196/api/health";
export const DEFAULT_DRIVER_TIMEOUT_MS = 1500;

const EMPTY_SHA256 = crypto
  .createHash("sha256")
  .update(Buffer.alloc(0))
  .digest("hex");

function normalizeHealthUrl(inputUrl) {
  const raw = inputUrl || process.env.CHROME_LIVE_URL || DEFAULT_CHROME_LIVE_URL;
  const parsed = new URL(raw);
  if (parsed.pathname === "/" || parsed.pathname === "") {
    parsed.pathname = "/api/health";
  }
  return parsed.toString();
}

export function resolveDefaultAuthTokenPath() {
  const explicit = process.env.CHROME_LIVE_AUTH_TOKEN_PATH;
  if (explicit && explicit.trim()) {
    return path.resolve(explicit.trim());
  }
  const stateDir = process.env.CHROME_LIVE_HOME?.trim()
    ? path.resolve(process.env.CHROME_LIVE_HOME.trim())
    : path.join(os.homedir(), ".chrome-live-antigravity");
  return path.join(stateDir, "auth.token");
}

async function readAuthToken(authTokenPath) {
  if (typeof authTokenPath === "string" && authTokenPath.trim()) {
    try {
      return (await fs.readFile(path.resolve(authTokenPath.trim()), "utf8")).trim();
    } catch {
      return "";
    }
  }

  const envToken = process.env.CHROME_LIVE_TOKEN;
  if (envToken && envToken.trim()) {
    return envToken.trim();
  }

  try {
    return (await fs.readFile(resolveDefaultAuthTokenPath(), "utf8")).trim();
  } catch {
    return "";
  }
}

export function buildHmacAuthHeaders(token, routePath) {
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString("hex");
  const hdrCanonical = JSON.stringify([
    "chrome-live:http-hdr:v2",
    "GET",
    routePath,
    ts,
    nonce,
    0,
  ]);
  const reqCanonical = JSON.stringify([
    "chrome-live:http-req:v2",
    "GET",
    routePath,
    ts,
    nonce,
    EMPTY_SHA256,
  ]);

  return {
    "X-Chrome-Live-Ts": ts,
    "X-Chrome-Live-Nonce": nonce,
    "X-Chrome-Live-Hdr-Sig": crypto
      .createHmac("sha256", token)
      .update(hdrCanonical, "utf8")
      .digest("hex"),
    "X-Chrome-Live-Sig": crypto
      .createHmac("sha256", token)
      .update(reqCanonical, "utf8")
      .digest("hex"),
  };
}

/**
 * Direct node:http / node:https GET request bypassing any system HTTP proxy.
 */
function requestDirect(urlString, { headers, timeoutMs }) {
  const parsed = new URL(urlString);
  const transport = parsed.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        headers,
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          finish(resolve, {
            statusCode: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", (err) => finish(reject, err));
      }
    );

    const timer = setTimeout(() => {
      const err = new Error(`Timed out after ${timeoutMs}ms`);
      err.name = "TimeoutError";
      req.destroy(err);
      finish(reject, err);
    }, timeoutMs);

    req.on("error", (err) => finish(reject, err));
    req.end();
  });
}

function buildProbeHeaders(token, parsedUrl) {
  const headers = { Accept: "application/json" };
  if (token) {
    const routePath = `${parsedUrl.pathname}${parsedUrl.search}`;
    Object.assign(headers, buildHmacAuthHeaders(token, routePath));
  }
  return headers;
}

/**
 * Probe Chrome Live health endpoint and return structured driver diagnostics.
 */
export async function checkDrivers({
  chromeLiveUrl,
  timeoutMs = DEFAULT_DRIVER_TIMEOUT_MS,
  authTokenPath,
} = {}) {
  let endpoint = normalizeHealthUrl(chromeLiveUrl);
  const token = await readAuthToken(authTokenPath);
  const startedAt = Date.now();

  try {
    let parsed = new URL(endpoint);
    let response = await requestDirect(endpoint, {
      headers: buildProbeHeaders(token, parsed),
      timeoutMs,
    });

    // Backwards-compatible fallback to legacy /health when /api/health returns 404.
    if (response.statusCode === 404 && parsed.pathname === "/api/health") {
      parsed.pathname = "/health";
      endpoint = parsed.toString();
      const remainingMs = Math.max(250, timeoutMs - (Date.now() - startedAt));
      response = await requestDirect(endpoint, {
        headers: buildProbeHeaders(token, parsed),
        timeoutMs: remainingMs,
      });
    }

    const latencyMs = Date.now() - startedAt;

    if (response.statusCode < 200 || response.statusCode >= 300) {
      return {
        status: "fallback-builtin-browser",
        recommendedDriver: "builtin-browser",
        chromeLiveReachable: false,
        extensionConnected: false,
        fallbackAvailable: true,
        endpoint,
        latencyMs,
        httpStatus: response.statusCode,
        remediation:
          `Chrome Live health endpoint returned HTTP ${response.statusCode}. ` +
          "Verify the Chrome Live daemon is running or fall back to Antigravity's built-in browser subagent.",
      };
    }

    const payload = JSON.parse(response.bodyText);
    const extensionConnected = Boolean(payload && payload.extensionConnected === true);

    if (extensionConnected) {
      return {
        status: "chrome-live-ready",
        recommendedDriver: "chrome-live",
        chromeLiveReachable: true,
        extensionConnected: true,
        fallbackAvailable: true,
        endpoint,
        latencyMs,
        details: payload,
        remediation: null,
      };
    }

    return {
      status: "chrome-live-extension-disconnected",
      recommendedDriver: "builtin-browser",
      chromeLiveReachable: true,
      extensionConnected: false,
      fallbackAvailable: true,
      endpoint,
      latencyMs,
      details: payload,
      remediation:
        "Chrome Live daemon is running, but the Chrome extension is disconnected (extensionConnected=false). " +
        "Open Google Chrome, ensure the Chrome Live extension is active, or press Alt+Shift+L on a tab to reconnect; " +
        "otherwise use Antigravity's built-in browser fallback.",
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const reason =
      err && (err.name === "AbortError" || err.name === "TimeoutError")
        ? `Timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : String(err);

    return {
      status: "fallback-builtin-browser",
      recommendedDriver: "builtin-browser",
      chromeLiveReachable: false,
      extensionConnected: false,
      fallbackAvailable: true,
      endpoint,
      latencyMs,
      error: reason,
      remediation:
        `Chrome Live daemon is unreachable at ${endpoint} (${reason}). ` +
        "Start Chrome Live or fall back to Antigravity's built-in browser subagent.",
    };
  }
}
