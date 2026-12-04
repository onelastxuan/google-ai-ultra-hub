import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { makeHttpError } from "./http-utils.mjs";
import {
  attachStdoutReader,
  mapToolError,
  removeDirWithRetry,
  terminateProc,
} from "./mcp-framing.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVER_ENTRY = path.resolve(__dirname, "../mcp-server/index.mjs");
const DEFAULT_RPC_TIMEOUT_MS = 15_000;
const MAX_RESTARTS_IN_WINDOW = 3;
const RESTART_WINDOW_MS = 60_000;
const MAX_RECENT_FRAMES = 30;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function createMcpBridge({
  stateDir = null,
  nodePath = process.execPath,
  serverEntry = DEFAULT_SERVER_ENTRY,
  rpcTimeoutMs = DEFAULT_RPC_TIMEOUT_MS,
} = {}) {
  const ownsStateDir = !stateDir;
  const resolvedStateDir = stateDir
    ? path.resolve(stateDir)
    : await fs.mkdtemp(path.join(os.tmpdir(), "ultra-hub-demo-"));
  const sandboxStagingDir = path.join(resolvedStateDir, "staging");

  await fs.mkdir(resolvedStateDir, { recursive: true });
  await fs.mkdir(sandboxStagingDir, { recursive: true });

  let child = null;
  let nextId = 1;
  let closed = false;
  let rpcCount = 0;
  let restartCount = 0;
  let circuitOpen = false;
  let lastError = null;
  let serverInfo = null;
  let protocolVersion = null;
  let restartingPromise = null;
  const startedAt = Date.now();
  const restartTimestamps = [];
  const pending = new Map();
  const recentFrames = [];

  function pushFrame(frame) {
    recentFrames.unshift(frame);
    if (recentFrames.length > MAX_RECENT_FRAMES) recentFrames.length = MAX_RECENT_FRAMES;
  }

  function rejectAllPending(err) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(err);
    }
  }

  function isChildAlive() {
    return Boolean(child && child.exitCode === null && !child.killed && child.stdin?.writable);
  }

  function spawnChildProcess() {
    const proc = spawn(nodePath, [serverEntry], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ULTRA_HUB_DATA_DIR: resolvedStateDir,
        ULTRA_HUB_STATE_DIR: resolvedStateDir,
        ULTRA_HUB_STAGING_DIR: sandboxStagingDir,
        ULTRA_HUB_ALLOWED_DIRS: resolvedStateDir,
      },
      windowsHide: true,
    });
    let stderrTail = "";

    proc.stdin.on("error", (err) => { lastError = err.message; });
    attachStdoutReader(proc, {
      pending,
      onFrame: pushFrame,
      onMalformed: (msg) => { lastError = msg; },
      onOverflow: () => {
        lastError = "MCP stdout exceeded 4MB safety limit";
        try { proc.kill("SIGKILL"); } catch { /* ignore */ }
      },
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => { stderrTail = (stderrTail + chunk).slice(-4000); });
    proc.on("error", (err) => {
      lastError = err.message;
      rejectAllPending(makeHttpError(503, err.message, { code: "MCP_TRANSPORT_ERROR", faultClass: "U3_TRANSPORT" }));
    });
    proc.on("exit", (code, signal) => {
      if (!closed && proc === child) {
        const msg = `MCP server exited unexpectedly (code=${code}, signal=${signal})${stderrTail ? `: ${stderrTail}` : ""}`;
        lastError = msg;
        rejectAllPending(makeHttpError(503, msg, { code: "MCP_EXITED", faultClass: "U3_TRANSPORT" }));
      }
    });
    child = proc;
    return proc;
  }

  function sendNotificationOn(proc, method, params = {}) {
    if (closed || !proc?.stdin?.writable) return;
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`, () => {});
  }

  function rawRequestOn(proc, method, params = {}, toolName = null) {
    if (closed) return Promise.reject(makeHttpError(503, "MCP bridge is closed", { code: "MCP_CLOSED", faultClass: "U3_TRANSPORT" }));
    if (!proc || proc.exitCode !== null || proc.killed || !proc.stdin?.writable) {
      return Promise.reject(makeHttpError(503, "MCP child process is not alive", { code: "MCP_DEAD", faultClass: "U3_TRANSPORT" }));
    }
    const id = nextId++;
    rpcCount += 1;
    const reqStartedAt = Date.now();
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        const err = makeHttpError(504, `MCP RPC timeout after ${rpcTimeoutMs}ms for ${method}`, {
          code: "RPC_TIMEOUT",
          faultClass: "U6_TIMEOUT",
        });
        lastError = err.message;
        pushFrame({ rpcId: id, method, toolName, durationMs: Date.now() - reqStartedAt, ok: false, errorCode: "TIMEOUT", timestamp: new Date().toISOString() });
        reject(err);
      }, rpcTimeoutMs);

      pending.set(id, { resolve, reject, timer, method, toolName, startedAt: reqStartedAt });
      try {
        proc.stdin.write(`${payload}\n`, (writeErr) => {
          if (writeErr) {
            clearTimeout(timer);
            pending.delete(id);
            reject(makeHttpError(503, writeErr.message, { code: writeErr.code || "EPIPE", faultClass: "U3_TRANSPORT" }));
          }
        });
      } catch (syncErr) {
        clearTimeout(timer);
        pending.delete(id);
        reject(makeHttpError(503, syncErr.message, { code: "EPIPE", faultClass: "U3_TRANSPORT" }));
      }
    });
  }

  async function initializeChild(proc) {
    const initResult = await rawRequestOn(proc, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "google-ai-ultra-hub-playground", version: "0.3.1" },
    });
    sendNotificationOn(proc, "notifications/initialized", {});
    serverInfo = initResult?.serverInfo || null;
    protocolVersion = initResult?.protocolVersion || null;
    return initResult;
  }

  async function ensureAlive() {
    if (closed) throw makeHttpError(503, "MCP bridge is closed", { code: "MCP_CLOSED", faultClass: "U3_TRANSPORT", retryable: false });
    if (circuitOpen) {
      throw makeHttpError(503, `MCP self-heal circuit open (${restartCount} restarts); manual reset required`, {
        code: "MCP_CIRCUIT_OPEN",
        faultClass: "U3_TRANSPORT",
        retryable: false,
      });
    }
    if (isChildAlive()) return child;
    if (restartingPromise) return restartingPromise;

    restartingPromise = (async () => {
      const now = Date.now();
      while (restartTimestamps.length > 0 && now - restartTimestamps[0] >= RESTART_WINDOW_MS) {
        restartTimestamps.shift();
      }
      if (restartTimestamps.length >= MAX_RESTARTS_IN_WINDOW) {
        circuitOpen = true;
        throw makeHttpError(503, `MCP self-heal circuit tripped (>${MAX_RESTARTS_IN_WINDOW} restarts in 60s)`, {
          code: "MCP_CIRCUIT_OPEN",
          faultClass: "U3_TRANSPORT",
          retryable: false,
        });
      }
      const backoffMs = Math.min(400, 40 * Math.pow(2, restartTimestamps.length));
      restartTimestamps.push(now);
      restartCount += 1;
      await sleep(backoffMs);
      if (closed) throw makeHttpError(503, "MCP bridge closed during restart", { code: "MCP_CLOSED", faultClass: "U3_TRANSPORT" });
      const proc = spawnChildProcess();
      await initializeChild(proc);
      return proc;
    })();

    try { return await restartingPromise; } finally { restartingPromise = null; }
  }

  const request = async (method, params = {}, toolName = null) => rawRequestOn(await ensureAlive(), method, params, toolName);

  try {
    await initializeChild(spawnChildProcess());
  } catch (err) {
    closed = true;
    await terminateProc(child);
    if (ownsStateDir) await removeDirWithRetry(resolvedStateDir);
    throw err;
  }

  async function callTool(name, args = {}) {
    const res = await request("tools/call", { name, arguments: args }, name);
    const text = res?.content?.[0]?.text;
    let parsed = null;
    if (typeof text === "string") {
      try { parsed = JSON.parse(text); } catch { parsed = { rawText: text }; }
    }
    if (res?.isError) {
      throw mapToolError(name, parsed?.error || text || `Tool ${name} failed`, parsed);
    }
    return { raw: res, data: parsed };
  }

  async function close() {
    if (closed) return;
    closed = true;
    rejectAllPending(makeHttpError(503, "MCP bridge closed", { code: "MCP_CLOSED", faultClass: "U3_TRANSPORT" }));
    await terminateProc(child);
    if (ownsStateDir) await removeDirWithRetry(resolvedStateDir);
  }

  return {
    stateDir: resolvedStateDir,
    sandboxStagingDir,
    get serverInfo() { return serverInfo; },
    get protocolVersion() { return protocolVersion; },
    ping: () => request("ping", {}),
    listTools: () => request("tools/list", {}),
    callTool,
    killChildForChaos: () => {
      if (child && child.exitCode === null) { const pid = child.pid; child.kill("SIGKILL"); return pid; }
      return null;
    },
    resetCircuit: () => { circuitOpen = false; restartTimestamps.length = 0; },
    getStats: () => ({
      pid: child?.pid ?? null, stateDir: resolvedStateDir, ownsStateDir,
      uptimeMs: Date.now() - startedAt, rpcCount, restartCount, circuitOpen,
      lastError, alive: !closed && isChildAlive() && !circuitOpen,
      recentFrames: [...recentFrames],
    }),
    close,
  };
}
