import { buildErrorEnvelope, newRequestId } from "./fault-taxonomy.mjs";

export const DEFAULT_MAX_BODY_BYTES = 256 * 1024;

export function makeHttpError(statusCode, message, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

export function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

export function sendError(res, err, requestId = newRequestId(), extraHeaders = {}) {
  const { httpStatus, body } = buildErrorEnvelope(err, requestId);
  const headers = { ...extraHeaders };
  if (httpStatus === 413 || err?.closeConnection) {
    headers.Connection = "close";
  }
  sendJson(res, httpStatus, body, headers);
  if (headers.Connection === "close" && res.socket && !res.socket.destroyed) {
    res.once("finish", () => {
      try {
        res.socket.destroy();
      } catch {
        // ignore
      }
    });
  }
}

function parseStrictPort(rawPort) {
  if (typeof rawPort !== "string" || !/^\d+$/.test(rawPort)) {
    throw new Error(`Invalid port: ${rawPort}`);
  }
  const num = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(num) || num < 0 || num > 65535) {
    throw new Error(`Invalid port: ${rawPort}`);
  }
  return num;
}

export function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  let port = env.PORT !== undefined && env.PORT !== "" ? parseStrictPort(String(env.PORT)) : 8102;
  let host = env.HOST || "127.0.0.1";
  let stateDir = env.ULTRA_HUB_STATE_DIR || env.ULTRA_HUB_DATA_DIR || null;
  let unsafeDevTools = env.ULTRA_HUB_UNSAFE_DEV_TOOLS === "1";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --port");
      port = parseStrictPort(argv[++i]);
    } else if (arg.startsWith("--port=")) {
      port = parseStrictPort(arg.slice("--port=".length));
    } else if (arg === "--host") {
      if (i + 1 >= argv.length || !argv[i + 1]) throw new Error("Missing value for --host");
      host = argv[++i];
    } else if (arg.startsWith("--host=")) {
      const v = arg.slice("--host=".length);
      if (!v) throw new Error("Missing value for --host");
      host = v;
    } else if (arg === "--state-dir") {
      if (i + 1 >= argv.length || !argv[i + 1]) throw new Error("Missing value for --state-dir");
      stateDir = argv[++i];
    } else if (arg.startsWith("--state-dir=")) {
      const v = arg.slice("--state-dir=".length);
      if (!v) throw new Error("Missing value for --state-dir");
      stateDir = v;
    } else if (arg === "--unsafe-dev-tools") {
      unsafeDevTools = true;
    }
  }
  return { port, host, stateDir, unsafeDevTools };
}

function splitHostHeader(rawHost) {
  if (typeof rawHost !== "string" || !rawHost.trim()) return null;
  const trimmed = rawHost.trim();
  if (/[\s/\\@]/.test(trimmed)) return null;
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx === -1) return null;
    const hostname = trimmed.slice(0, closeIdx + 1).toLowerCase();
    const rest = trimmed.slice(closeIdx + 1);
    if (!rest) return { hostname, port: null };
    if (!rest.startsWith(":")) return null;
    const portStr = rest.slice(1);
    if (!/^\d+$/.test(portStr)) return null;
    const portNum = Number.parseInt(portStr, 10);
    if (portNum < 1 || portNum > 65535) return null;
    return { hostname, port: portNum };
  }
  const firstColon = trimmed.indexOf(":");
  const lastColon = trimmed.lastIndexOf(":");
  if (firstColon !== lastColon) {
    return null;
  }
  if (firstColon === -1) {
    return { hostname: trimmed.toLowerCase(), port: null };
  }
  const hostname = trimmed.slice(0, firstColon).toLowerCase();
  const portStr = trimmed.slice(firstColon + 1);
  if (!hostname || !/^\d+$/.test(portStr)) return null;
  const portNum = Number.parseInt(portStr, 10);
  if (portNum < 1 || portNum > 65535) return null;
  return { hostname, port: portNum };
}

export function validateHostHeader(req, configuredHost, actualPort) {
  const rawHost = req.headers.host;
  if (rawHost === undefined) {
    return;
  }
  const parsed = splitHostHeader(rawHost);
  if (!parsed) {
    throw makeHttpError(400, `Malformed Host header: ${rawHost}`, {
      code: "MALFORMED_HOST",
      faultClass: "U1_INPUT",
    });
  }
  const allowedHostnames = new Set(["127.0.0.1", "localhost", "[::1]"]);
  if (configuredHost && configuredHost !== "0.0.0.0" && configuredHost !== "::") {
    allowedHostnames.add(configuredHost.toLowerCase());
  }
  if (!allowedHostnames.has(parsed.hostname)) {
    throw makeHttpError(403, `Forbidden Host header (DNS Rebinding blocked): ${parsed.hostname}`, {
      code: "HOST_REJECTED",
      faultClass: "U2_POLICY",
    });
  }
  if (parsed.port !== null && parsed.port !== actualPort) {
    throw makeHttpError(403, `Forbidden Host port mismatch: ${parsed.port}`, {
      code: "HOST_REJECTED",
      faultClass: "U2_POLICY",
    });
  }
}

export function parseRequestUrl(req, configuredHost, actualPort) {
  const safeHost = configuredHost === "0.0.0.0" || configuredHost === "::" ? "127.0.0.1" : configuredHost;
  try {
    return new URL(req.url || "/", `http://${safeHost}:${actualPort}`);
  } catch {
    throw makeHttpError(400, `Invalid request URL: ${req.url}`, {
      code: "INVALID_URL",
      faultClass: "U1_INPUT",
    });
  }
}

export function validatePostSecurity(req, configuredHost, actualPort) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw makeHttpError(415, "Content-Type must be application/json", {
      code: "UNSUPPORTED_MEDIA_TYPE",
      faultClass: "U2_POLICY",
    });
  }

  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite && secFetchSite === "cross-site") {
    throw makeHttpError(403, "Cross-site POST request rejected", {
      code: "ORIGIN_REJECTED",
      faultClass: "U2_POLICY",
    });
  }

  const origin = req.headers.origin;
  if (origin !== undefined) {
    let originUrl;
    try {
      originUrl = new URL(String(origin));
    } catch {
      throw makeHttpError(403, "Invalid Origin header", {
        code: "ORIGIN_REJECTED",
        faultClass: "U2_POLICY",
      });
    }
    const allowedOrigins = new Set([
      `http://127.0.0.1:${actualPort}`,
      `http://localhost:${actualPort}`,
      `http://[::1]:${actualPort}`,
      `http://${configuredHost}:${actualPort}`,
    ]);
    if (!allowedOrigins.has(originUrl.origin)) {
      throw makeHttpError(403, `Forbidden cross-origin request from ${originUrl.origin}`, {
        code: "ORIGIN_REJECTED",
        faultClass: "U2_POLICY",
      });
    }
  }
}

export async function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const contentLengthRaw = req.headers["content-length"];
  if (contentLengthRaw !== undefined) {
    if (!/^\d+$/.test(String(contentLengthRaw).trim())) {
      throw makeHttpError(400, "Invalid Content-Length header", {
        code: "INVALID_CONTENT_LENGTH",
        faultClass: "U1_INPUT",
      });
    }
    const declaredLen = Number.parseInt(String(contentLengthRaw).trim(), 10);
    if (declaredLen > maxBytes) {
      req.resume();
      throw makeHttpError(413, `Request body exceeds ${maxBytes} bytes limit`, {
        code: "PAYLOAD_TOO_LARGE",
        faultClass: "U2_POLICY",
        closeConnection: true,
      });
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw makeHttpError(413, `Request body exceeds ${maxBytes} bytes limit`, {
        code: "PAYLOAD_TOO_LARGE",
        faultClass: "U2_POLICY",
        closeConnection: true,
      });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw makeHttpError(400, "Invalid JSON body", {
      code: "INVALID_JSON",
      faultClass: "U1_INPUT",
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw makeHttpError(400, "Request JSON body must be a plain object", {
      code: "INVALID_JSON_OBJECT",
      faultClass: "U1_INPUT",
    });
  }
  return parsed;
}
