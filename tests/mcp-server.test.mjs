import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, it } from "node:test";

import { stageAsset } from "../mcp-server/lib/assets.mjs";
import { checkDrivers } from "../mcp-server/lib/drivers.mjs";
import {
  createPipeline,
  getPipeline,
  getQuotaSummary,
  listPipelines,
  logQuota,
  updatePipelineStep,
} from "../mcp-server/lib/store.mjs";
import {
  createServer,
  handleRpcMessage,
  startStdioServer,
} from "../mcp-server/index.mjs";

const tempDirs = [];

async function makeTempDir(prefix = "ultra-hub-test-") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("assets.mjs - stageAsset", () => {
  it("stages a valid image with SHA-256 and collision-safe filename", async () => {
    const workDir = await makeTempDir();
    const stagingDir = path.join(workDir, "staging");
    const srcFile = path.join(workDir, "Hero Keyframe!.PNG");
    const content = Buffer.from("fake-png-payload-12345");
    await fs.writeFile(srcFile, content);

    const expectedSha = crypto.createHash("sha256").update(content).digest("hex");
    const result = await stageAsset({
      sourcePath: srcFile,
      target: "flow",
      allowedKind: "image",
      stagingDir,
      allowedDirs: [workDir],
    });

    assert.equal(result.sha256, expectedSha);
    assert.equal(result.bytes, content.length);
    assert.equal(result.fileName, `Hero_Keyframe-${expectedSha.slice(0, 8)}.png`);
    assert.equal(result.stagedPath, path.join(stagingDir, result.fileName));
    assert.equal(result.target, "flow");

    const copied = await fs.readFile(result.stagedPath);
    assert.deepEqual(copied, content);
  });

  it("rejects missing files, disallowed extensions, and oversized files", async () => {
    const workDir = await makeTempDir();
    const stagingDir = path.join(workDir, "staging");

    await assert.rejects(
      () =>
        stageAsset({
          sourcePath: path.join(workDir, "nonexistent.png"),
          stagingDir,
          allowedDirs: [workDir],
        }),
      /does not exist/i
    );

    const exeFile = path.join(workDir, "bad.exe");
    await fs.writeFile(exeFile, "MZ");
    await assert.rejects(
      () =>
        stageAsset({
          sourcePath: exeFile,
          allowedKind: "any",
          stagingDir,
          allowedDirs: [workDir],
        }),
      /Disallowed file extension/i
    );

    const pdfFile = path.join(workDir, "paper.pdf");
    await fs.writeFile(pdfFile, "%PDF-1.4");
    await assert.rejects(
      () =>
        stageAsset({
          sourcePath: pdfFile,
          allowedKind: "image",
          stagingDir,
          allowedDirs: [workDir],
        }),
      /Disallowed file extension/i
    );

    const bigTxt = path.join(workDir, "notes.txt");
    await fs.writeFile(bigTxt, "0123456789abcdef");
    await assert.rejects(
      () =>
        stageAsset({
          sourcePath: bigTxt,
          allowedKind: "document",
          maxBytes: 8,
          stagingDir,
          allowedDirs: [workDir],
        }),
      /exceeds maximum allowed limit/i
    );
  });

  it("enforces source directory allowlist, blocks '..' traversal / sibling dirs, and respects ULTRA_HUB_ALLOWED_DIRS", async () => {
    const allowedDir = await makeTempDir("ultra-hub-allowed-");
    const siblingDir = await makeTempDir("ultra-hub-outside-");
    const stagingDir = path.join(allowedDir, "staging");

    const allowedFile = path.join(allowedDir, "inside.png");
    await fs.writeFile(allowedFile, "inside-png");

    const outsideFile = path.join(siblingDir, "secret.png");
    await fs.writeFile(outsideFile, "outside-png");

    // 1. Default allowlist (no allowedDirs, no ULTRA_HUB_ALLOWED_DIRS) rejects temp dir
    const prevAllowedEnv = process.env.ULTRA_HUB_ALLOWED_DIRS;
    delete process.env.ULTRA_HUB_ALLOWED_DIRS;
    try {
      await assert.rejects(
        () =>
          stageAsset({
            sourcePath: outsideFile,
            allowedKind: "image",
            stagingDir,
          }),
        /Source path is outside allowed staging directories/i
      );

      // 2. ULTRA_HUB_ALLOWED_DIRS permits staging from configured directory
      process.env.ULTRA_HUB_ALLOWED_DIRS = allowedDir;
      const stagedViaEnv = await stageAsset({
        sourcePath: allowedFile,
        allowedKind: "image",
        stagingDir,
      });
      assert.match(stagedViaEnv.fileName, /^inside-[0-9a-f]{8}\.png$/);

      // 3. Rejects sibling directory and '..' path traversal outside allowlist
      await assert.rejects(
        () =>
          stageAsset({
            sourcePath: outsideFile,
            allowedKind: "image",
            stagingDir,
            allowedDirs: [allowedDir],
          }),
        /Source path is outside allowed staging directories/i
      );

      const traversalPath = path.join(
        allowedDir,
        "..",
        path.basename(siblingDir),
        "secret.png"
      );
      await assert.rejects(
        () =>
          stageAsset({
            sourcePath: traversalPath,
            allowedKind: "image",
            stagingDir,
            allowedDirs: [allowedDir],
          }),
        /Source path is outside allowed staging directories/i
      );

      // 4. Rejects symlink pointing outside allowlist (when OS permits symlink creation)
      const symlinkPath = path.join(allowedDir, "escape-link.png");
      let symlinkCreated = false;
      try {
        await fs.symlink(outsideFile, symlinkPath);
        symlinkCreated = true;
      } catch {
        // Unprivileged Windows environments may disallow symlinks (EPERM)
      }
      if (symlinkCreated) {
        await assert.rejects(
          () =>
            stageAsset({
              sourcePath: symlinkPath,
              allowedKind: "image",
              stagingDir,
              allowedDirs: [allowedDir],
            }),
          /Source path is outside allowed staging directories/i
        );
      }
    } finally {
      if (prevAllowedEnv === undefined) {
        delete process.env.ULTRA_HUB_ALLOWED_DIRS;
      } else {
        process.env.ULTRA_HUB_ALLOWED_DIRS = prevAllowedEnv;
      }
    }
  });
});

describe("store.mjs - pipeline state machine & persistence", () => {
  it("persists create -> running -> failed -> retry -> completed lifecycle across reloads", async () => {
    const dataDir = await makeTempDir("ultra-hub-data-");
    const prevEnv = process.env.ULTRA_HUB_DATA_DIR;
    process.env.ULTRA_HUB_DATA_DIR = dataDir;

    try {
      const created = await createPipeline({
        id: "pl_whisk_flow_1",
        workflow: "whisk_to_flow",
        title: "Cyberpunk Rain Scene",
      });

      assert.equal(created.id, "pl_whisk_flow_1");
      assert.equal(created.status, "pending");
      assert.equal(created.retries, 0);
      assert.equal(created.steps.length, 4);

      const running = await updatePipelineStep({
        pipelineId: created.id,
        stepName: "whisk_remix",
        status: "running",
      });
      assert.equal(running.status, "running");

      const failed = await updatePipelineStep({
        pipelineId: created.id,
        stepName: "whisk_remix",
        status: "failed",
        error: "Temporary network timeout",
      });
      assert.equal(failed.status, "failed");
      assert.equal(failed.retries, 0);

      // Retry transition: failed -> running increments retry counter
      const retried = await updatePipelineStep({
        pipelineId: created.id,
        stepName: "whisk_remix",
        status: "running",
      });
      assert.equal(retried.status, "running");
      assert.equal(retried.retries, 1);
      assert.equal(retried.steps[0].retries, 1);

      await updatePipelineStep({
        pipelineId: created.id,
        stepName: "whisk_remix",
        status: "completed",
        artifact: "/tmp/keyframe.png",
      });
      await updatePipelineStep({
        pipelineId: created.id,
        stepName: "stage_keyframe",
        status: "completed",
      });
      await updatePipelineStep({
        pipelineId: created.id,
        stepName: "flow_animate",
        status: "completed",
      });
      const completed = await updatePipelineStep({
        pipelineId: created.id,
        stepName: "download_clip",
        status: "completed",
        artifact: "/tmp/final-clip.mp4",
      });

      assert.equal(completed.status, "completed");
      assert.deepEqual(completed.artifacts, ["/tmp/keyframe.png", "/tmp/final-clip.mp4"]);

      // Reload from disk via getPipeline and listPipelines
      const reloaded = await getPipeline(created.id);
      assert.ok(reloaded);
      assert.equal(reloaded.status, "completed");
      assert.equal(reloaded.retries, 1);
      assert.equal(reloaded.steps[0].error, null);

      const listed = await listPipelines({ workflow: "whisk_to_flow" });
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, created.id);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.ULTRA_HUB_DATA_DIR;
      } else {
        process.env.ULTRA_HUB_DATA_DIR = prevEnv;
      }
    }
  });
});

describe("store.mjs - quota ledger", () => {
  it("logs snapshots and computes delta, netDelta, and burnRatePerHour", async () => {
    const dataDir = await makeTempDir("ultra-hub-quota-");

    await logQuota(
      {
        kind: "flow_credits",
        remaining: 1000,
        total: 1000,
        timestamp: "2026-11-27T10:00:00.000Z",
        source: "flow.google",
      },
      { dataDir }
    );
    await logQuota(
      {
        kind: "flow_credits",
        remaining: 850,
        total: 1000,
        timestamp: "2026-11-27T11:00:00.000Z",
        note: "Veo clip 1",
      },
      { dataDir }
    );
    const summary = await logQuota(
      {
        kind: "flow_credits",
        remaining: 700,
        total: 1000,
        timestamp: "2026-11-27T12:00:00.000Z",
        note: "Veo clip 2",
      },
      { dataDir }
    );

    const fc = summary.flow_credits;
    assert.equal(fc.count, 3);
    assert.equal(fc.latestRemaining, 700);
    assert.equal(fc.deltaSincePrevious, -150);
    assert.equal(fc.netDelta, -300);
    assert.equal(fc.totalConsumed, 300);
    assert.equal(fc.burnRatePerHour, 150);

    const allSummary = await getQuotaSummary({}, { dataDir });
    assert.equal(allSummary.flow_credits.latestRemaining, 700);
    assert.equal(allSummary.colab_ccu.count, 0);
    assert.equal(allSummary.colab_ccu.latestRemaining, null);
  });

  it("serializes 10 concurrent createPipeline + logQuota calls without losing updates", async () => {
    const dataDir = await makeTempDir("ultra-hub-concurrent-");

    const pipelinePromises = Array.from({ length: 10 }, (_, idx) =>
      createPipeline(
        {
          id: `pl_concurrent_${idx}`,
          workflow: "flow_batch",
          title: `Batch ${idx}`,
        },
        { dataDir }
      )
    );
    const quotaPromises = Array.from({ length: 10 }, (_, idx) =>
      logQuota(
        {
          kind: "flow_credits",
          remaining: 1000 - idx * 10,
          total: 1000,
          note: `entry-${idx}`,
        },
        { dataDir }
      )
    );

    await Promise.all([...pipelinePromises, ...quotaPromises]);

    const pipelines = await listPipelines({ limit: 50 }, { dataDir });
    assert.equal(pipelines.length, 10);
    for (let i = 0; i < 10; i += 1) {
      const found = await getPipeline(`pl_concurrent_${i}`, { dataDir });
      assert.ok(found, `Missing pipeline pl_concurrent_${i}`);
    }

    const summary = await getQuotaSummary({ kind: "flow_credits" }, { dataDir });
    assert.equal(summary.flow_credits.count, 10);

    // Lockfile must be cleaned up after completion
    await assert.rejects(
      () => fs.stat(path.join(dataDir, "state.json.lock")),
      /ENOENT/
    );
  });

  it("recovers automatically when a stale state.json.lock file is present", async () => {
    const dataDir = await makeTempDir("ultra-hub-stale-lock-");
    const lockPath = path.join(dataDir, "state.json.lock");
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: 999999,
        createdAt: new Date(Date.now() - 60_000).toISOString(),
      }),
      "utf8"
    );

    const created = await createPipeline(
      {
        id: "pl_after_stale_lock",
        workflow: "whisk_to_flow",
      },
      { dataDir, staleLockMs: 15_000, lockTimeoutMs: 2_000 }
    );
    assert.equal(created.id, "pl_after_stale_lock");

    const reloaded = await getPipeline("pl_after_stale_lock", { dataDir });
    assert.ok(reloaded);
    assert.equal(reloaded.workflow, "whisk_to_flow");

    await assert.rejects(() => fs.stat(lockPath), /ENOENT/);
  });
});

describe("drivers.mjs - checkDrivers", () => {
  it("detects chrome-live-ready, chrome-live-extension-disconnected, and fallback-builtin-browser", async () => {
    let mode = "connected";
    const server = http.createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            extensionConnected: mode === "connected",
            tabs: mode === "connected" ? 2 : 0,
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const healthUrl = `http://127.0.0.1:${address.port}/health`;

    try {
      const ready = await checkDrivers({ chromeLiveUrl: healthUrl, timeoutMs: 1000 });
      assert.equal(ready.status, "chrome-live-ready");
      assert.equal(ready.chromeLiveReachable, true);
      assert.equal(ready.extensionConnected, true);

      mode = "disconnected";
      const disconnected = await checkDrivers({ chromeLiveUrl: healthUrl, timeoutMs: 1000 });
      assert.equal(disconnected.status, "chrome-live-extension-disconnected");
      assert.equal(disconnected.chromeLiveReachable, true);
      assert.equal(disconnected.extensionConnected, false);
      assert.match(disconnected.remediation, /extension is disconnected/i);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // Closed port -> unreachable -> fallback
    const unreachable = await checkDrivers({ chromeLiveUrl: healthUrl, timeoutMs: 500 });
    assert.equal(unreachable.status, "fallback-builtin-browser");
    assert.equal(unreachable.chromeLiveReachable, false);
    assert.equal(unreachable.fallbackAvailable, true);
  });

  it("signs /api/health requests with valid HMAC-SHA256 headers and bypasses proxy env vars", async () => {
    const tempDir = await makeTempDir("ultra-hub-hmac-");
    const tokenPath = path.join(tempDir, "auth.token");
    const secretToken = "test-chrome-live-secret-token-0123456789abcdef";
    await fs.writeFile(tokenPath, `${secretToken}\n`, "utf8");

    const emptySha256 = crypto
      .createHash("sha256")
      .update(Buffer.alloc(0))
      .digest("hex");

    let verifiedHeaders = false;
    const server = http.createServer((req, res) => {
      if (req.url === "/api/health") {
        const ts = req.headers["x-chrome-live-ts"];
        const nonce = req.headers["x-chrome-live-nonce"];
        const hdrSig = req.headers["x-chrome-live-hdr-sig"];
        const reqSig = req.headers["x-chrome-live-sig"];

        if (
          typeof ts !== "string" ||
          typeof nonce !== "string" ||
          typeof hdrSig !== "string" ||
          typeof reqSig !== "string"
        ) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "missing auth headers" }));
          return;
        }

        const expectedHdrCanonical = JSON.stringify([
          "chrome-live:http-hdr:v2",
          "GET",
          "/api/health",
          ts,
          nonce,
          0,
        ]);
        const expectedReqCanonical = JSON.stringify([
          "chrome-live:http-req:v2",
          "GET",
          "/api/health",
          ts,
          nonce,
          emptySha256,
        ]);

        const expectedHdrSig = crypto
          .createHmac("sha256", secretToken)
          .update(expectedHdrCanonical, "utf8")
          .digest("hex");
        const expectedReqSig = crypto
          .createHmac("sha256", secretToken)
          .update(expectedReqCanonical, "utf8")
          .digest("hex");

        if (hdrSig !== expectedHdrSig || reqSig !== expectedReqSig) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "invalid signature" }));
          return;
        }

        verifiedHeaders = true;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            extensionConnected: true,
            daemonPid: 4242,
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const apiHealthUrl = `http://127.0.0.1:${address.port}/api/health`;

    const prevHttpProxy = process.env.HTTP_PROXY;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    process.env.HTTP_PROXY = "http://127.0.0.1:9";
    process.env.HTTPS_PROXY = "http://127.0.0.1:9";

    try {
      const result = await checkDrivers({
        chromeLiveUrl: apiHealthUrl,
        authTokenPath: tokenPath,
        timeoutMs: 1000,
      });
      assert.equal(verifiedHeaders, true);
      assert.equal(result.status, "chrome-live-ready");
      assert.equal(result.chromeLiveReachable, true);
      assert.equal(result.extensionConnected, true);
      assert.equal(result.details.daemonPid, 4242);
    } finally {
      if (prevHttpProxy === undefined) {
        delete process.env.HTTP_PROXY;
      } else {
        process.env.HTTP_PROXY = prevHttpProxy;
      }
      if (prevHttpsProxy === undefined) {
        delete process.env.HTTPS_PROXY;
      } else {
        process.env.HTTPS_PROXY = prevHttpsProxy;
      }
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("index.mjs - MCP JSON-RPC 2.0 dispatch & dual stdio framing", () => {
  it("handles initialize, notifications/initialized, ping, tools/list, and tools/call end-to-end", async () => {
    const tempRoot = await makeTempDir("ultra-hub-mcp-");
    const dataDir = path.join(tempRoot, "data");
    const stagingDir = path.join(tempRoot, "staging");
    const srcImage = path.join(tempRoot, "scene.webp");
    await fs.writeFile(srcImage, "webp-bytes");

    const server = createServer({
      dataDir,
      stagingDir,
      allowedDirs: [tempRoot],
      chromeLiveUrl: "http://127.0.0.1:1/health",
      timeoutMs: 300,
    });

    const initRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", clientInfo: { name: "test", version: "1.0" } },
    });
    assert.equal(initRes.id, 1);
    assert.equal(initRes.result.serverInfo.name, "google-ai-ultra-hub");
    assert.equal(initRes.result.serverInfo.version, "0.3.0");

    const notifRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    assert.equal(notifRes, null);

    const pingRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "ping",
    });
    assert.deepEqual(pingRes.result, {});

    const listRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
    });
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      "ultra_check_drivers",
      "ultra_stage_asset",
      "ultra_pipeline_create",
      "ultra_pipeline_update",
      "ultra_pipeline_status",
      "ultra_quota_log",
      "ultra_family_usage_log",
      "ultra_prompt_fill",
      "ultra_prompt_save",
      "ultra_queue_guard",
      "ultra_collect_download",
      "ultra_media_stitch",
      "ultra_shot_eval",
    ]);

    // 1. ultra_check_drivers
    const driverCall = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "ultra_check_drivers", arguments: {} },
    });
    const driverPayload = JSON.parse(driverCall.result.content[0].text);
    assert.equal(driverPayload.status, "fallback-builtin-browser");

    // 2. ultra_stage_asset
    const stageCall = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "ultra_stage_asset",
        arguments: { sourcePath: srcImage, target: "whisk", allowedKind: "image" },
      },
    });
    const stagePayload = JSON.parse(stageCall.result.content[0].text);
    assert.equal(stagePayload.target, "whisk");
    assert.match(stagePayload.fileName, /^scene-[0-9a-f]{8}\.webp$/);

    // 3. ultra_pipeline_create + update + status
    const createCall = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "ultra_pipeline_create",
        arguments: { workflow: "notebooklm_to_colab", title: "Paper Eval" },
      },
    });
    const createdPipeline = JSON.parse(createCall.result.content[0].text);
    assert.equal(createdPipeline.status, "pending");

    const updateCall = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "ultra_pipeline_update",
        arguments: {
          pipelineId: createdPipeline.id,
          stepName: "notebooklm_ingest",
          status: "completed",
          artifact: "nb_123",
        },
      },
    });
    const updatedPipeline = JSON.parse(updateCall.result.content[0].text);
    assert.equal(updatedPipeline.status, "running");

    const statusCall = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "ultra_pipeline_status",
        arguments: { pipelineId: createdPipeline.id },
      },
    });
    const statusPayload = JSON.parse(statusCall.result.content[0].text);
    assert.equal(statusPayload.found, true);
    assert.equal(statusPayload.pipeline.artifacts[0], "nb_123");

    // 4. ultra_quota_log (write + read)
    const quotaWrite = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "ultra_quota_log",
        arguments: { kind: "colab_ccu", remaining: 1920, total: 2000, source: "colab" },
      },
    });
    const quotaWritePayload = JSON.parse(quotaWrite.result.content[0].text);
    assert.equal(quotaWritePayload.logged, true);
    assert.equal(quotaWritePayload.summary.colab_ccu.latestRemaining, 1920);

    const quotaRead = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "ultra_quota_log", arguments: {} },
    });
    const quotaReadPayload = JSON.parse(quotaRead.result.content[0].text);
    assert.equal(quotaReadPayload.logged, false);
    assert.equal(quotaReadPayload.summary.colab_ccu.latestRemaining, 1920);

    // Unknown tool returns JSON-RPC -32602
    const unknownTool = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "does_not_exist", arguments: {} },
      },
      { dataDir, stagingDir }
    );
    assert.equal(unknownTool.error.code, -32602);
  });

  it("supports both Content-Length and newline-delimited JSON-RPC over stdio", async () => {
    const tempRoot = await makeTempDir("ultra-hub-stdio-");
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks = [];
    output.on("data", (c) => chunks.push(c));

    const stdio = startStdioServer({
      input,
      output,
      dataDir: path.join(tempRoot, "data"),
      stagingDir: path.join(tempRoot, "staging"),
    });

    // Send Content-Length framed ping
    const msg1 = JSON.stringify({ jsonrpc: "2.0", id: "cl-1", method: "ping" });
    input.write(`Content-Length: ${Buffer.byteLength(msg1, "utf8")}\r\n\r\n${msg1}`);

    // Send newline-delimited tools/list
    const msg2 = JSON.stringify({ jsonrpc: "2.0", id: "jl-2", method: "tools/list" });
    input.write(`${msg2}\n`);
    input.end();

    await stdio.flush();
    const combined = Buffer.concat(chunks).toString("utf8");

    assert.match(combined, /Content-Length:\s*\d+\r\n\r\n\{"jsonrpc":"2\.0","id":"cl-1","result":\{\}\}/);
    assert.match(combined, /\{"jsonrpc":"2\.0","id":"jl-2","result":\{"tools":\[/);
  });
});

describe("prompts.mjs - Flow video & image prompt library", () => {
  it("auto-fills video and image prompt categories via ultra_prompt_fill and persists custom templates via ultra_prompt_save", async () => {
    const tempRoot = await makeTempDir("ultra-hub-prompts-");
    const dataDir = path.join(tempRoot, "data");
    const stagingDir = path.join(tempRoot, "staging");
    const server = createServer({ dataDir, stagingDir });

    // 1. Auto-fill video travel vlog prompt by Chinese category keyword + slot override
    const videoRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 101,
      method: "tools/call",
      params: {
        name: "ultra_prompt_fill",
        arguments: {
          mode: "video",
          category: "旅游",
          slots: {
            location: "a sunlit metasequoia lakeside boardwalk",
          },
        },
      },
    });
    const videoPayload = JSON.parse(videoRes.result.content[0].text);
    assert.equal(videoPayload.matched.category, "travel_vlog");
    assert.equal(videoPayload.recommendedSettings.flowMode, "Video");
    assert.match(videoPayload.filledPrompt, /sunlit metasequoia lakeside boardwalk/);
    assert.doesNotMatch(videoPayload.filledPrompt, /\{\{/);

    // 2. Auto-fill Nano Banana image prompt by category
    const imageRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 102,
      method: "tools/call",
      params: {
        name: "ultra_prompt_fill",
        arguments: {
          mode: "image",
          category: "换背景",
          aspectRatio: "9:16",
          slots: {
            newScene: "Kyoto autumn temple garden at sunset",
          },
        },
      },
    });
    const imagePayload = JSON.parse(imageRes.result.content[0].text);
    assert.equal(imagePayload.matched.category, "identity_swap_scene");
    assert.equal(imagePayload.recommendedSettings.flowMode, "Image");
    assert.equal(imagePayload.recommendedSettings.aspectRatio, "9:16");
    assert.match(imagePayload.filledPrompt, /Kyoto autumn temple garden at sunset/);

    // 3. Save a custom template and verify a fresh server instance reads it
    const saveRes = await server.handleRpcMessage({
      jsonrpc: "2.0",
      id: 103,
      method: "tools/call",
      params: {
        name: "ultra_prompt_save",
        arguments: {
          id: "image_custom_autumn_film",
          mode: "image",
          category: "custom_film",
          title: "Custom Autumn Film Portrait",
          tags: ["autumn_film", "胶片定制"],
          defaultSlots: { subject: "a smiling traveler" },
          template: "35mm Kodak Portra film portrait of {{subject}} in warm autumn light.",
        },
      },
    });
    const savePayload = JSON.parse(saveRes.result.content[0].text);
    assert.equal(savePayload.saved, true);

    const server2 = createServer({ dataDir, stagingDir });
    const reloadedRes = await server2.handleRpcMessage({
      jsonrpc: "2.0",
      id: 104,
      method: "tools/call",
      params: {
        name: "ultra_prompt_fill",
        arguments: { mode: "image", category: "custom_film" },
      },
    });
    const reloadedPayload = JSON.parse(reloadedRes.result.content[0].text);
    assert.equal(reloadedPayload.matched.id, "image_custom_autumn_film");
    assert.equal(reloadedPayload.matched.source, "custom");
    assert.match(reloadedPayload.filledPrompt, /a smiling traveler/);
  });
});
