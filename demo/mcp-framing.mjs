import fs from "node:fs/promises";
import { makeHttpError } from "./http-utils.mjs";

export const MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function removeDirWithRetry(dirPath, attempts = 6) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      await fs.rm(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      if ((err?.code === "EBUSY" || err?.code === "EPERM" || err?.code === "ENOTEMPTY") && i < attempts - 1) {
        await sleep(40 * (i + 1));
        continue;
      }
      return;
    }
  }
}

export function mapToolError(name, msg, parsed) {
  if (/CREDIT_CAP_EXCEEDED/i.test(msg)) {
    return makeHttpError(402, msg, { code: "CREDIT_CAP_EXCEEDED", faultClass: "U5_BUDGET", payload: parsed });
  }
  if (/already exists/i.test(msg)) {
    return makeHttpError(409, msg, { code: "DUPLICATE_RESOURCE", faultClass: "U1_INPUT", payload: parsed });
  }
  if (/Unknown tool/i.test(msg)) {
    return makeHttpError(404, msg, { code: "UNKNOWN_TOOL", faultClass: "U1_INPUT", payload: parsed });
  }
  if (/not found/i.test(msg)) {
    return makeHttpError(404, msg, { code: "NOT_FOUND", faultClass: "U1_INPUT", payload: parsed });
  }
  return makeHttpError(400, msg || `Tool ${name} failed`, {
    code: "TOOL_VALIDATION_ERROR",
    faultClass: "U1_INPUT",
    payload: parsed,
  });
}

export async function terminateProc(proc) {
  if (!proc || proc.exitCode !== null) return;
  await new Promise((resolve) => {
    const done = () => {
      clearTimeout(termTimer);
      clearTimeout(killTimer);
      resolve();
    };
    proc.once("exit", done);
    try { proc.stdin.end(); } catch { /* ignore */ }
    const termTimer = setTimeout(() => {
      try { proc.kill("SIGTERM"); } catch { /* ignore */ }
    }, 150);
    const killTimer = setTimeout(() => {
      try { proc.kill("SIGKILL"); } catch { /* ignore */ }
      setTimeout(done, 150);
    }, 650);
  });
}

export function attachStdoutReader(proc, { pending, onFrame, onMalformed, onOverflow }) {
  let stdoutBuffer = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk;
    if (Buffer.byteLength(stdoutBuffer, "utf8") > MAX_STDOUT_BYTES) {
      stdoutBuffer = "";
      onOverflow();
      return;
    }
    while (true) {
      const nlIdx = stdoutBuffer.indexOf("\n");
      if (nlIdx === -1) break;
      const line = stdoutBuffer.slice(0, nlIdx).replace(/\r$/, "").trim();
      stdoutBuffer = stdoutBuffer.slice(nlIdx + 1);
      if (!line || !line.startsWith("{")) continue;

      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        onMalformed(`Malformed JSON-RPC stdout line: ${err.message}`);
        continue;
      }
      if (msg.id !== undefined && msg.id !== null && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        const durationMs = Date.now() - entry.startedAt;
        if (msg.error) {
          const rpcCode = msg.error.code;
          const status = rpcCode === -32602 || rpcCode === -32600
            ? (/Unknown tool/i.test(msg.error.message) ? 404 : 400)
            : rpcCode === -32700 ? 503 : 500;
          const rpcErr = makeHttpError(status, msg.error.message || "JSON-RPC Error", {
            rpcCode,
            data: msg.error.data,
          });
          onFrame({ rpcId: msg.id, method: entry.method, toolName: entry.toolName, durationMs, ok: false, errorCode: rpcCode, timestamp: new Date().toISOString() });
          entry.reject(rpcErr);
        } else {
          onFrame({ rpcId: msg.id, method: entry.method, toolName: entry.toolName, durationMs, ok: true, timestamp: new Date().toISOString() });
          entry.resolve(msg.result);
        }
      }
    }
  });
}
