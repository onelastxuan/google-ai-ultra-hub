import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { createDemoServer, parseCliArgs } from "../demo/server.mjs";

const activeServers = [];
const tempDirs = [];

async function startTestServer() {
  const sandboxDir = await fs.mkdtemp(path.join(os.tmpdir(), "ultra-hub-e2e-"));
  tempDirs.push(sandboxDir);
  const instance = await createDemoServer({
    port: 0,
    host: "127.0.0.1",
    stateDir: sandboxDir,
  });
  activeServers.push(instance);
  return instance;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, body };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Demo Playground CLI & E2E HTTP -> stdio MCP integration", () => {
  it("parses default port 8102, --port flag, and PORT env var", () => {
    assert.equal(parseCliArgs([], {}).port, 8102);
    assert.equal(parseCliArgs(["--port", "8200"], {}).port, 8200);
    assert.equal(parseCliArgs(["--port=8300"], {}).port, 8300);
    assert.equal(parseCliArgs([], { PORT: "8400" }).port, 8400);
  });

  it("serves /, /api/health, and /api/tools via real stdio MCP server in isolated sandbox", async () => {
    const demo = await startTestServer();
    const homeStateDir = path.join(os.homedir(), ".google-ai-ultra-hub");
    assert.notEqual(path.resolve(demo.stateDir), path.resolve(homeStateDir));

    const rootRes = await fetch(`${demo.url}/`);
    assert.equal(rootRes.status, 200);
    const html = await rootRes.text();
    assert.match(html, /Google AI Ultra Hub/);
    assert.match(html, /MCP Playground/);

    const health = await fetchJson(`${demo.url}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.mcpReady, true);
    assert.ok(Number.isInteger(health.body.mcpPid));
    assert.equal(path.resolve(health.body.stateDir), path.resolve(demo.stateDir));

    const toolsRes = await fetchJson(`${demo.url}/api/tools`);
    assert.equal(toolsRes.status, 200);
    assert.equal(toolsRes.body.ok, true);
    assert.equal(toolsRes.body.transport, "stdio-jsonrpc-2.0");
    const names = toolsRes.body.tools.map((t) => t.name);
    for (const expected of [
      "ultra_prompt_fill",
      "ultra_pipeline_create",
      "ultra_pipeline_update",
      "ultra_pipeline_status",
      "ultra_quota_log",
    ]) {
      assert.ok(names.includes(expected), `Missing MCP tool ${expected}`);
    }
  });

  it("executes ultra_prompt_fill for video and image modes via /api/prompt-fill", async () => {
    const demo = await startTestServer();

    const videoRes = await fetchJson(`${demo.url}/api/prompt-fill`, {
      method: "POST",
      body: JSON.stringify({
        mode: "video",
        category: "cyberpunk_noir",
        aspectRatio: "16:9",
        slots: { subject: "a neon courier", location: "soaked Neo-Tokyo alley" },
      }),
    });
    assert.equal(videoRes.status, 200);
    assert.equal(videoRes.body.ok, true);
    assert.equal(videoRes.body.matched.mode, "video");
    assert.match(videoRes.body.filledPrompt, /a neon courier/);
    assert.match(videoRes.body.filledPrompt, /soaked Neo-Tokyo alley/);
    assert.equal(videoRes.body.recommendedSettings.aspectRatio, "16:9");

    const imageRes = await fetchJson(`${demo.url}/api/prompt-fill`, {
      method: "POST",
      body: JSON.stringify({
        mode: "image",
        category: "travel_poster",
        aspectRatio: "3:4",
        slots: { headlineText: "KYOTO AUTUMN" },
      }),
    });
    assert.equal(imageRes.status, 200);
    assert.equal(imageRes.body.matched.mode, "image");
    assert.match(imageRes.body.filledPrompt, /KYOTO AUTUMN/);
    assert.equal(imageRes.body.recommendedSettings.aspectRatio, "3:4");
  });

  it("creates, advances, retries, and queries pipelines via /api/pipeline", async () => {
    const demo = await startTestServer();

    const created = await fetchJson(`${demo.url}/api/pipeline`, {
      method: "POST",
      body: JSON.stringify({
        workflow: "whisk_to_flow",
        title: "E2E Cyber Scene",
      }),
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.action, "created");
    const pipelineId = created.body.pipeline.id;
    assert.equal(created.body.pipeline.status, "pending");

    await fetchJson(`${demo.url}/api/pipeline`, {
      method: "POST",
      body: JSON.stringify({ pipelineId, stepName: "whisk_remix", status: "running" }),
    });
    await fetchJson(`${demo.url}/api/pipeline`, {
      method: "POST",
      body: JSON.stringify({
        pipelineId,
        stepName: "whisk_remix",
        status: "failed",
        error: "transient error",
      }),
    });
    const retried = await fetchJson(`${demo.url}/api/pipeline`, {
      method: "POST",
      body: JSON.stringify({ pipelineId, stepName: "whisk_remix", status: "running" }),
    });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.pipeline.retries, 1);

    const statusRes = await fetchJson(
      `${demo.url}/api/pipeline?pipelineId=${encodeURIComponent(pipelineId)}`
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.found, true);
    assert.equal(statusRes.body.pipeline.status, "running");
    assert.equal(statusRes.body.pipeline.retries, 1);
  });

  it("logs quota snapshots via /api/quota and passes concurrent state.json.lock stress test via /api/stress-lock", async () => {
    const demo = await startTestServer();

    const q1 = await fetchJson(`${demo.url}/api/quota`, {
      method: "POST",
      body: JSON.stringify({ kind: "flow_credits", remaining: 1000, total: 1000, note: "start" }),
    });
    assert.equal(q1.status, 200);
    assert.equal(q1.body.summary.flow_credits.latestRemaining, 1000);

    const q2 = await fetchJson(`${demo.url}/api/quota`, {
      method: "POST",
      body: JSON.stringify({ kind: "flow_credits", remaining: 850, total: 1000, note: "veo clip" }),
    });
    assert.equal(q2.status, 200);
    assert.equal(q2.body.summary.flow_credits.deltaSincePrevious, -150);
    assert.equal(q2.body.summary.flow_credits.totalConsumed, 150);

    const stress = await fetchJson(`${demo.url}/api/stress-lock`, {
      method: "POST",
      body: JSON.stringify({ count: 12 }),
    });
    assert.equal(stress.status, 200);
    assert.equal(stress.body.ok, true);
    assert.equal(stress.body.count, 12);
    assert.equal(stress.body.succeeded, 12);
    assert.equal(stress.body.failed, 0);
    assert.equal(stress.body.verifiedPipelines, 12);
    assert.equal(stress.body.jsonValid, true);
    assert.equal(stress.body.lockCleaned, true);
  });
});
