import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { newRequestId } from "./fault-taxonomy.mjs";
import {
  makeHttpError,
  parseCliArgs,
  parseRequestUrl,
  sendError,
  validateHostHeader,
  validatePostSecurity,
} from "./http-utils.mjs";
import { createMcpBridge } from "./mcp-bridge.mjs";
import { handleCoreRoute } from "./routes-core.mjs";
import { handleFlowRoute } from "./routes-flow.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_FILES = Object.assign(Object.create(null), {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "application/javascript; charset=utf-8" },
  "/api.js": { file: "api.js", type: "application/javascript; charset=utf-8" },
  "/chaos-panel.js": { file: "chaos-panel.js", type: "application/javascript; charset=utf-8" },
});

export { parseCliArgs };

export async function createDemoServer({
  port = 8102,
  host = "127.0.0.1",
  stateDir = null,
  nodePath = process.execPath,
  unsafeDevTools = false,
} = {}) {
  const bridge = await createMcpBridge({ stateDir, nodePath });
  let actualPort = port;
  let server = null;
  let closed = false;

  try {
    const initialTools = await bridge.listTools();
    const initialToolsCount = initialTools.tools?.length ?? 0;

    server = http.createServer(async (req, res) => {
      const requestId = newRequestId();
      try {
        validateHostHeader(req, host, actualPort);
        const reqUrl = parseRequestUrl(req, host, actualPort);
        const pathname = reqUrl.pathname;

        if (req.method === "GET" && Object.hasOwn(STATIC_FILES, pathname)) {
          const asset = STATIC_FILES[pathname];
          const content = await fs.readFile(path.join(__dirname, asset.file), "utf8");
          res.writeHead(200, {
            "Content-Type": asset.type,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(content);
          return;
        }

        if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") {
          validatePostSecurity(req, host, actualPort);
        }

        const ctx = { req, res, pathname, reqUrl, bridge, initialToolsCount, unsafeDevTools, nodePath, requestId };
        if (await handleCoreRoute(ctx)) return;
        if (await handleFlowRoute(ctx)) return;

        throw makeHttpError(404, `Not found: ${req.method} ${pathname}`, {
          code: "ROUTE_NOT_FOUND",
          faultClass: "U1_INPUT",
        });
      } catch (err) {
        sendError(res, err, requestId);
      }
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.removeListener("error", reject);
        const addr = server.address();
        actualPort = typeof addr === "object" && addr ? addr.port : port;
        resolve();
      });
    });
  } catch (err) {
    if (server) {
      try { server.closeAllConnections?.(); } catch { /* ignore */ }
      await new Promise((resolve) => server.close(() => resolve())).catch(() => {});
    }
    await bridge.close();
    throw err;
  }

  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  const url = `http://${displayHost}:${actualPort}`;

  async function close() {
    if (closed) return;
    closed = true;
    try { server.closeAllConnections?.(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(() => resolve()));
    await bridge.close();
  }

  return { server, bridge, url, port: actualPort, host, stateDir: bridge.stateDir, close };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fsSync.realpathSync(fileURLToPath(import.meta.url)) === fsSync.realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  let instance = null;
  let shuttingDown = false;

  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (instance) await instance.close().catch(() => {});
    process.exit(exitCode);
  };

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
  process.on("uncaughtException", async (err) => {
    console.error("[google-ai-ultra-hub] Fatal uncaughtException:", err);
    await shutdown(1);
  });

  try {
    const { port, host, stateDir, unsafeDevTools } = parseCliArgs();
    instance = await createDemoServer({ port, host, stateDir, unsafeDevTools });
    console.log(`[google-ai-ultra-hub] MCP Playground running at ${instance.url}`);
    console.log(`[google-ai-ultra-hub] Isolated MCP sandbox: ${instance.stateDir}`);
  } catch (err) {
    if (err?.code === "EADDRINUSE") {
      console.error(`[google-ai-ultra-hub] Port already in use (${err.message}). Try --port 8103.`);
    } else {
      console.error("[google-ai-ultra-hub] Failed to start:", err?.message || err);
    }
    process.exit(1);
  }
}
