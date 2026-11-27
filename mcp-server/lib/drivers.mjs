export const DEFAULT_CHROME_LIVE_URL = "http://127.0.0.1:28196/health";
export const DEFAULT_DRIVER_TIMEOUT_MS = 1500;

function normalizeHealthUrl(inputUrl) {
  const raw = inputUrl || process.env.CHROME_LIVE_URL || DEFAULT_CHROME_LIVE_URL;
  const parsed = new URL(raw);
  if (parsed.pathname === "/" || parsed.pathname === "") {
    parsed.pathname = "/health";
  }
  return parsed.toString();
}

/**
 * Probe Chrome Live health endpoint and return structured driver diagnostics.
 */
export async function checkDrivers({
  chromeLiveUrl,
  timeoutMs = DEFAULT_DRIVER_TIMEOUT_MS,
} = {}) {
  const endpoint = normalizeHealthUrl(chromeLiveUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const startedAt = Date.now();
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      return {
        status: "fallback-builtin-browser",
        recommendedDriver: "builtin-browser",
        chromeLiveReachable: false,
        extensionConnected: false,
        fallbackAvailable: true,
        endpoint,
        latencyMs,
        httpStatus: response.status,
        remediation:
          `Chrome Live health endpoint returned HTTP ${response.status}. ` +
          "Verify the Chrome Live daemon is running or fall back to Antigravity's built-in browser subagent.",
      };
    }

    const payload = await response.json();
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
      err && err.name === "AbortError"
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
  } finally {
    clearTimeout(timer);
  }
}
