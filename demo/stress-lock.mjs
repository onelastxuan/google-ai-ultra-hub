import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createPipeline, logQuota } from "../mcp-server/lib/store.mjs";
import { makeHttpError } from "./http-utils.mjs";
import { createMcpBridge } from "./mcp-bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = path.join(__dirname, "stress-worker.mjs");

function parseStrictStressCount(countRaw) {
  if (countRaw === undefined || countRaw === null) return 12;
  const num = typeof countRaw === "number" ? countRaw : Number(countRaw);
  if (!Number.isInteger(num) || num < 2 || num > 30) {
    throw makeHttpError(400, "count must be an integer between 2 and 30", {
      code: "INVALID_STRESS_COUNT",
      faultClass: "U1_INPUT",
    });
  }
  return num;
}

function runWorkerProcess(nodePath, payload) {
  return new Promise((resolve, reject) => {
    const proc = spawn(nodePath, [WORKER_ENTRY, JSON.stringify(payload)], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (c) => { stdout += c; });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (c) => { stderr += c; });
    proc.on("error", reject);
    proc.on("exit", (code) => {
      if (code !== 0) {
        reject(new Error(`Stress worker exited ${code}: ${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (err) {
        reject(new Error(`Invalid worker output: ${err.message}`));
      }
    });
  });
}

/**
 * Execute N concurrent writes across HTTP parent, a dedicated stress MCP stdio child,
 * and 2 independent OS worker processes against an isolated sub-sandbox `state.json.lock`.
 * Never pollutes user's main `flow_credits` ledger or demo pipelines.
 */
export async function runLockStressTest(bridge, countRaw, nodePath = process.execPath) {
  const count = parseStrictStressCount(countRaw);
  const batchId = `stress_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const startedAt = Date.now();
  const stressDir = path.join(bridge.stateDir, "stress-sandbox");
  await fs.mkdir(stressDir, { recursive: true });

  const stressBridge = await createMcpBridge({ stateDir: stressDir, nodePath });
  const mcpChildPid = stressBridge.getStats().pid;
  const parentMetrics = { eexistRetries: 0 };

  try {
    const mcpIndices = [];
    const parentIndices = [];
    const worker1Indices = [];
    const worker2Indices = [];
    let expectedQuotaWrites = 0;

    for (let idx = 0; idx < count; idx += 1) {
      if (idx % 2 === 0) expectedQuotaWrites += 1;
      if (idx % 4 === 0) mcpIndices.push(idx);
      else if (idx % 4 === 1) parentIndices.push(idx);
      else if (idx % 4 === 2) worker1Indices.push(idx);
      else worker2Indices.push(idx);
    }

    const mcpTasks = mcpIndices.map(async (idx) => {
      const id = `${batchId}_${idx}`;
      await stressBridge.callTool("ultra_pipeline_create", {
        id,
        workflow: "flow_batch",
        title: `Stress MCP #${idx}`,
        metadata: { batchId, idx, writer: "mcp-stdio" },
      });
      if (idx % 2 === 0) {
        await stressBridge.callTool("ultra_quota_log", {
          kind: "flow_credits",
          remaining: Math.max(0, 2000 - idx * 5),
          total: 2000,
          note: `${batchId}:quota:${idx}`,
          source: "stress-mcp",
        });
      }
    });

    const parentTasks = parentIndices.map(async (idx) => {
      const id = `${batchId}_${idx}`;
      await createPipeline(
        { id, workflow: "whisk_to_flow", title: `Stress Parent #${idx}`, metadata: { batchId, idx } },
        { dataDir: stressDir, metrics: parentMetrics }
      );
      if (idx % 2 === 0) {
        await logQuota(
          {
            kind: "flow_credits",
            remaining: Math.max(0, 2000 - idx * 5),
            total: 2000,
            note: `${batchId}:quota:${idx}`,
            source: "stress-parent",
          },
          { dataDir: stressDir, metrics: parentMetrics }
        );
      }
    });

    const workerPromises = [worker1Indices, worker2Indices]
      .filter((arr) => arr.length > 0)
      .map((indices) => runWorkerProcess(nodePath, { stateDir: stressDir, batchId, indices }));

    const [mcpSettled, parentSettled, workersSettled] = await Promise.all([
      Promise.allSettled(mcpTasks),
      Promise.allSettled(parentTasks),
      Promise.allSettled(workerPromises),
    ]);

    const errors = [];
    let succeeded = 0;
    for (const r of [...mcpSettled, ...parentSettled]) {
      if (r.status === "fulfilled") succeeded += 1;
      else errors.push(r.reason?.message || String(r.reason));
    }
    const workerPids = [];
    let workerRetries = 0;
    for (const wr of workersSettled) {
      if (wr.status === "fulfilled") {
        workerPids.push(wr.value.pid);
        succeeded += wr.value.succeeded;
        workerRetries += wr.value.eexistRetries;
        errors.push(...wr.value.errors);
      } else {
        errors.push(wr.reason?.message || String(wr.reason));
      }
    }

    const stateFile = path.join(stressDir, "state.json");
    const lockFile = path.join(stressDir, "state.json.lock");
    let jsonValid = false;
    let verifiedPipelines = 0;
    let verifiedQuotaWrites = 0;
    let totalPipelinesInSandbox = 0;

    try {
      const parsedState = JSON.parse(await fs.readFile(stateFile, "utf8"));
      if (parsedState && typeof parsedState.pipelines === "object") {
        jsonValid = true;
        const allPipelines = Object.values(parsedState.pipelines);
        totalPipelinesInSandbox = allPipelines.length;
        verifiedPipelines = allPipelines.filter((p) => p.id.startsWith(`${batchId}_`)).length;
        const qList = parsedState.quota?.flow_credits || [];
        verifiedQuotaWrites = qList.filter((q) => String(q.note || "").startsWith(`${batchId}:quota:`)).length;
      }
    } catch {
      jsonValid = false;
    }

    let lockCleaned = false;
    try {
      await fs.stat(lockFile);
    } catch (err) {
      if (err?.code === "ENOENT") lockCleaned = true;
    }

    return {
      ok:
        errors.length === 0 &&
        jsonValid &&
        lockCleaned &&
        verifiedPipelines === count &&
        verifiedQuotaWrites === expectedQuotaWrites,
      batchId,
      count,
      succeeded,
      failed: errors.length,
      errors,
      durationMs: Date.now() - startedAt,
      verifiedPipelines,
      expectedQuotaWrites,
      verifiedQuotaWrites,
      totalPipelinesInSandbox,
      eexistLockRetries: parentMetrics.eexistRetries + workerRetries,
      writers: {
        httpParentPid: process.pid,
        mcpChildPid,
        workerPids,
        processCount: 2 + workerPids.length,
      },
      jsonValid,
      lockCleaned,
      isolatedSubSandbox: stressDir,
      stateFile,
    };
  } finally {
    await stressBridge.close();
  }
}
