import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { classifyFault } from "../demo/fault-taxonomy.mjs";
import { createDemoServer } from "../demo/server.mjs";
import { withStateLock } from "../mcp-server/lib/store.mjs";

const activeServers = [];
const tempDirs = [];

async function startServer() {
  const sandboxDir = await fs.mkdtemp(path.join(os.tmpdir(), "ultra-detoy-"));
  tempDirs.push(sandboxDir);
  const srv = await createDemoServer({ port: 0, host: "127.0.0.1", stateDir: sandboxDir });
  activeServers.push(srv);
  return srv;
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

afterEach(async () => {
  while (activeServers.length) await activeServers.pop().close();
  while (tempDirs.length) await fs.rm(tempDirs.pop(), { recursive: true, force: true }).catch(() => {});
});

describe("Wave 2 De-Toy Reliability, TCC Cost Guard & Multi-Process Lock", () => {
  it("G-2: deterministic fault classifier covers U1..U6 with >=2 samples each", () => {
    const samples = [
      [{ rpcCode: -32602, message: "Invalid params" }, "U1_INPUT"],
      [{ statusCode: 422, code: "IDEMPOTENCY_CONFLICT" }, "U1_INPUT"],
      [{ statusCode: 403, code: "TOOL_FORBIDDEN" }, "U2_POLICY"],
      [{ statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE" }, "U2_POLICY"],
      [{ code: "EPIPE", message: "write EPIPE" }, "U3_TRANSPORT"],
      [{ code: "MCP_CIRCUIT_OPEN", statusCode: 503 }, "U3_TRANSPORT"],
      [{ code: "CHROME_DISCONNECTED", message: "Chrome disconnected" }, "U4_UPSTREAM"],
      [{ faultClass: "U4_UPSTREAM" }, "U4_UPSTREAM"],
      [{ statusCode: 402, code: "INSUFFICIENT_CREDITS" }, "U5_BUDGET"],
      [{ statusCode: 409, code: "PIPELINE_CIRCUIT_OPEN" }, "U5_BUDGET"],
      [{ statusCode: 504, code: "UPSTREAM_TIMEOUT", idempotent: true }, "U6_TIMEOUT"],
      [{ code: "RPC_TIMEOUT", idempotent: false }, "U6_TIMEOUT"],
    ];
    for (const [input, expected] of samples) {
      assert.equal(classifyFault(input).fault_class, expected);
    }
    assert.equal(classifyFault({ statusCode: 504, idempotent: false }).retryable, false);
    assert.equal(classifyFault({ statusCode: 504, idempotent: true }).retryable, true);
  });

  it("DT-UH-1: U4 Chrome disconnect degrades to L2 draft queue with 0 charge and manual confirm", async () => {
    const srv = await startServer();
    const res = await postJson(
      `${srv.url}/api/flow/submit`,
      { pipelineId: "pl_u4", shots: 1, unitCredits: 48, fault: "chrome_disconnect" },
      { "Idempotency-Key": "k_u4_draft" }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.degraded, true);
    assert.equal(res.body.degrade_level, "L2");
    assert.equal(res.body.fault_class, "U4_UPSTREAM");
    assert.equal(res.body.is_simulated, true);
    assert.equal(res.body.creditsCharged, 0);

    const flowState1 = await (await fetch(`${srv.url}/api/flow/state`)).json();
    assert.equal(flowState1.ledgerBalance, 1000);
    assert.equal(flowState1.pendingSubmissions.length, 1);

    const confirmed = await postJson(`${srv.url}/api/flow/pending/confirm`, {
      draftId: res.body.draft.draftId,
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.creditsCharged, 48);
    assert.equal(confirmed.body.remainingBalance, 952);
  });

  it("DT-UH-2: TCC Dry-Run, persistent Idempotency-Key across MCP restart, 20-way concurrency, and release/circuit", async () => {
    const srv = await startServer();
    const dry = await postJson(`${srv.url}/api/flow/submit?dry_run=1`, {
      pipelineId: "pl_tcc", shots: 1, unitCredits: 48,
    });
    assert.equal(dry.status, 200);
    assert.equal(dry.body.est_credits, 48);
    assert.equal(dry.body.decision, "allow");
    assert.equal(dry.body.is_simulated, true);

    const first = await postJson(
      `${srv.url}/api/flow/submit`,
      { pipelineId: "pl_tcc", shots: 1, unitCredits: 48 },
      { "Idempotency-Key": "k_persist_48" }
    );
    assert.equal(first.status, 200);
    assert.equal(first.body.idempotent_replay, false);
    assert.equal(first.body.remainingBalance, 952);

    // Kill MCP child and verify L1 self-heal + Idempotency-Key persistence in state.json
    const oldPid = (await (await fetch(`${srv.url}/api/health`)).json()).mcpPid;
    srv.bridge.killChildForChaos();
    await new Promise((r) => setTimeout(r, 60));
    const healed = await (await fetch(`${srv.url}/api/health`)).json();
    assert.notEqual(healed.mcpPid, oldPid);

    const replayAfterHeal = await postJson(
      `${srv.url}/api/flow/submit`,
      { pipelineId: "pl_tcc", shots: 1, unitCredits: 48 },
      { "Idempotency-Key": "k_persist_48" }
    );
    assert.equal(replayAfterHeal.status, 200);
    assert.equal(replayAfterHeal.body.idempotent_replay, true);
    assert.equal((await (await fetch(`${srv.url}/api/flow/state`)).json()).ledgerBalance, 952);

    const conflict = await postJson(
      `${srv.url}/api/flow/submit`,
      { pipelineId: "pl_tcc", shots: 2, unitCredits: 48 },
      { "Idempotency-Key": "k_persist_48" }
    );
    assert.equal(conflict.status, 422);

    // 20 concurrent requests with same Idempotency-Key -> exactly 1 deduction (952 -> 904)
    const burst = await Promise.all(
      Array.from({ length: 20 }, () =>
        postJson(
          `${srv.url}/api/flow/submit`,
          { pipelineId: "pl_tcc", shots: 1, unitCredits: 48 },
          { "Idempotency-Key": "k_burst_20" }
        )
      )
    );
    assert.equal(burst.filter((r) => r.status === 200).length, 20);
    assert.equal(burst.filter((r) => r.body.idempotent_replay === false).length, 1);
    assert.equal((await (await fetch(`${srv.url}/api/flow/state`)).json()).ledgerBalance, 904);

    // 3 consecutive timeouts -> TCC released each time, then circuit breaker opens
    for (let i = 1; i <= 3; i += 1) {
      const rFail = await postJson(
        `${srv.url}/api/flow/submit`,
        { pipelineId: "pl_cb", shots: 1, unitCredits: 48, fault: "timeout" },
        { "Idempotency-Key": `k_cb_${i}` }
      );
      assert.equal(rFail.status, 504);
    }
    assert.equal((await (await fetch(`${srv.url}/api/flow/state`)).json()).ledgerBalance, 904);
    const cbOpen = await postJson(
      `${srv.url}/api/flow/submit`,
      { pipelineId: "pl_cb", shots: 1, unitCredits: 48 },
      { "Idempotency-Key": "k_cb_4" }
    );
    assert.equal(cbOpen.status, 409);
    assert.equal(cbOpen.body.error.code, "PIPELINE_CIRCUIT_OPEN");
  });

  it("P1-4 & P1-5 & P2-3: multi-process stress lock isolates from flow_credits and respects lock tokens", async () => {
    const srv = await startServer();
    await postJson(`${srv.url}/api/quota`, { kind: "flow_credits", remaining: 888, total: 1000, note: "user" });

    const stress = await postJson(`${srv.url}/api/stress-lock`, { count: 12 });
    assert.equal(stress.status, 200);
    assert.equal(stress.body.ok, true);
    assert.equal(stress.body.verifiedPipelines, 12);
    assert.equal(stress.body.verifiedQuotaWrites, stress.body.expectedQuotaWrites);
    assert.ok(stress.body.writers.processCount >= 4);
    assert.ok(stress.body.writers.workerPids.length >= 2);
    assert.equal(stress.body.lockCleaned, true);

    const quotaAfter = await (await fetch(`${srv.url}/api/quota`)).json();
    assert.equal(quotaAfter.summary.flow_credits.latestRemaining, 888);

    const lockDir = await fs.mkdtemp(path.join(os.tmpdir(), "ultra-tok-"));
    tempDirs.push(lockDir);
    const lockPath = path.join(lockDir, "state.json.lock");
    await withStateLock(async () => {
      await fs.writeFile(lockPath, JSON.stringify({ pid: 99999, token: "new-owner-token" }));
    }, { dataDir: lockDir });
    const remainingLock = JSON.parse(await fs.readFile(lockPath, "utf8"));
    assert.equal(remainingLock.token, "new-owner-token");
  });
});
