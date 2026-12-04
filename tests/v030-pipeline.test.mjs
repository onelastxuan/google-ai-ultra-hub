import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  getNextReadyStep,
  guardStepRetry,
  markStepDispatched,
} from "../mcp-server/lib/flow-queue.mjs";
import {
  collectDownloadedMedia,
  detectMagicExtension,
} from "../mcp-server/lib/downloads.mjs";
import {
  buildConcatManifest,
  recordShotEval,
} from "../mcp-server/lib/media-qa.mjs";
import { createPipeline } from "../mcp-server/lib/store.mjs";
import { createServer } from "../mcp-server/index.mjs";

const tempDirs = [];

async function makeTempDir(prefix = "ultra-v030-test-") {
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

describe("flow-queue.mjs - non-idempotent credit guard & cooldown", () => {
  it("blocks dispatch when estimatedCredits exceeds maxCredits", async () => {
    const dataDir = await makeTempDir();
    const pl = await createPipeline(
      { workflow: "flow_batch", steps: ["shot_01", "shot_02"] },
      { dataDir }
    );

    await assert.rejects(
      () =>
        markStepDispatched(
          {
            pipelineId: pl.id,
            stepName: "shot_01",
            estimatedCredits: 50,
            maxCredits: 20,
          },
          { dataDir }
        ),
      /CREDIT_CAP_EXCEEDED/
    );
  });

  it("refuses blind auto-retry on timeout after sentToFlow=true, but allows no_output retry", async () => {
    const dataDir = await makeTempDir();
    const pl = await createPipeline(
      { workflow: "flow_batch", steps: ["shot_01", "shot_02"] },
      { dataDir }
    );

    await markStepDispatched(
      {
        pipelineId: pl.id,
        stepName: "shot_01",
        estimatedCredits: 15,
        maxCredits: 20,
      },
      { dataDir }
    );

    const timeoutCheck = await guardStepRetry(
      { pipelineId: pl.id, stepName: "shot_01", reason: "timeout" },
      { dataDir }
    );
    assert.equal(timeoutCheck.allowed, false);
    assert.equal(timeoutCheck.code, "INDETERMINATE_SENT_TO_FLOW");

    const noOutputCheck = await guardStepRetry(
      { pipelineId: pl.id, stepName: "shot_01", reason: "no_output" },
      { dataDir }
    );
    assert.equal(noOutputCheck.allowed, true);
  });

  it("enforces human-like pacing cooldown before returning next pending step", async () => {
    const dataDir = await makeTempDir();
    const pl = await createPipeline(
      { workflow: "flow_batch", steps: ["shot_01", "shot_02"] },
      { dataDir }
    );

    const now = Date.now();
    await markStepDispatched(
      {
        pipelineId: pl.id,
        stepName: "shot_01",
        nowMs: now,
      },
      { dataDir }
    );

    const tooEarly = await getNextReadyStep(
      {
        pipelineId: pl.id,
        nowMs: now + 5000,
        cooldownMinMs: 25000,
        cooldownMaxMs: 25000,
      },
      { dataDir }
    );
    assert.equal(tooEarly.ready, false);
    assert.ok(tooEarly.waitMs >= 19000);

    const readyNow = await getNextReadyStep(
      {
        pipelineId: pl.id,
        nowMs: now + 30000,
        cooldownMinMs: 25000,
        cooldownMaxMs: 25000,
      },
      { dataDir }
    );
    assert.equal(readyNow.ready, true);
    assert.equal(readyNow.step.name, "shot_02");
  });
});

describe("downloads.mjs - magic bytes & delta collector", () => {
  it("detects real extensions from magic bytes even without filename suffix", () => {
    assert.equal(
      detectMagicExtension(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      ".png"
    );
    assert.equal(
      detectMagicExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])),
      ".jpg"
    );
    assert.equal(
      detectMagicExtension(Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])),
      ".mp4"
    );
    assert.equal(
      detectMagicExtension(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])),
      ".zip"
    );
    assert.equal(detectMagicExtension(Buffer.from("plain text")), null);
  });

  it("ignores .crdownload and knownFiles, fixes extensionless PNG via magic bytes", async () => {
    const workDir = await makeTempDir();
    const watchDir = path.join(workDir, "downloads");
    const outDir = path.join(workDir, "collected");
    await fs.mkdir(watchDir, { recursive: true });

    const oldFile = path.join(watchDir, "old.mp4");
    const partial = path.join(watchDir, "clip.crdownload");
    const rawPngNoExt = path.join(watchDir, "8f2a9c01");
    await fs.writeFile(oldFile, Buffer.from("old"));
    await fs.writeFile(partial, Buffer.from("partial"));
    await fs.writeFile(
      rawPngNoExt,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
    );

    const res = await collectDownloadedMedia({
      watchDirs: [watchDir],
      outputDir: outDir,
      targetStem: "shot-01",
      knownFiles: [oldFile],
    });

    assert.equal(res.collected.length, 1);
    assert.equal(res.collected[0].detectedExt, ".png");
    assert.ok(res.collected[0].destPath.endsWith("shot-01.png"));
    assert.equal(res.skipped.some((s) => s.reason === "in_progress"), true);
  });
});

describe("media-qa.mjs - eval ledger & concat manifest", () => {
  it("records VLM shot scores, flags rework below threshold, and computes pass rate", async () => {
    const dataDir = await makeTempDir();
    const pl = await createPipeline(
      { workflow: "flow_batch", steps: ["shot_01", "shot_02"] },
      { dataDir }
    );

    const r1 = await recordShotEval(
      { pipelineId: pl.id, stepName: "shot_01", score: 8.5, threshold: 7, creditsSpent: 15 },
      { dataDir }
    );
    assert.equal(r1.verdict, "pass");

    const r2 = await recordShotEval(
      {
        pipelineId: pl.id,
        stepName: "shot_02",
        score: 4.5,
        threshold: 7,
        issues: ["extra fingers", "face drift"],
        creditsSpent: 15,
      },
      { dataDir }
    );
    assert.equal(r2.verdict, "rework");
    assert.equal(r2.summary.totalEvaluated, 2);
    assert.equal(r2.summary.passCount, 1);
    assert.equal(r2.summary.reworkCount, 1);
    assert.equal(r2.summary.totalCreditsSpent, 30);
  });

  it("escapes single quotes in ffmpeg concat manifest safely", () => {
    const manifest = buildConcatManifest([
      "C:\\clips\\shot'01.mp4",
      "C:\\clips\\shot_02.mp4",
    ]);
    assert.match(manifest, /file 'C:\/clips\/shot'\\''01\.mp4'/);
    assert.match(manifest, /file 'C:\/clips\/shot_02\.mp4'/);
  });

  it("exposes v0.3.0 tools via MCP server dispatch", async () => {
    const dataDir = await makeTempDir();
    const server = createServer({ dataDir });
    const names = server.listTools().map((t) => t.name);
    assert.ok(names.includes("ultra_queue_guard"));
    assert.ok(names.includes("ultra_collect_download"));
    assert.ok(names.includes("ultra_media_stitch"));
    assert.ok(names.includes("ultra_shot_eval"));
  });
});
