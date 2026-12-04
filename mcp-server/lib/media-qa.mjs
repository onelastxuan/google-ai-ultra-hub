import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { loadState, saveState, withStateLock } from "./store.mjs";

const execFileAsync = promisify(execFile);

const WINDOWS_FFMPEG_CANDIDATES = [
  "C:\\Program Files\\AMD\\AI_Bundle\\Amuse\\ffmpeg.exe",
  "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
];

/**
 * Locate ffmpeg binary from explicit path, env var, PATH, or common Windows paths.
 */
export async function findFfmpegBinary(explicitPath = null) {
  const candidates = [
    explicitPath,
    process.env.ULTRA_HUB_FFMPEG_BIN,
    "ffmpeg",
    ...(process.platform === "win32" ? WINDOWS_FFMPEG_CANDIDATES : []),
  ].filter(Boolean);

  for (const bin of candidates) {
    if (bin !== "ffmpeg" && !fs.existsSync(bin)) continue;
    try {
      await execFileAsync(bin, ["-version"], { timeout: 5000 });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Build an ffmpeg concat demuxer manifest with safe single-quote escaping.
 */
export function buildConcatManifest(clipPaths) {
  if (!Array.isArray(clipPaths) || clipPaths.length === 0) {
    throw new Error("clipPaths must be a non-empty array");
  }
  return (
    clipPaths
      .map((p) => {
        const normalized = path.resolve(p).replace(/\\/g, "/");
        const escaped = normalized.replace(/'/g, "'\\''");
        return `file '${escaped}'`;
      })
      .join("\n") + "\n"
  );
}

/**
 * Extract N evenly-spaced JPEG review frames from a clip for VLM visual QA.
 */
export async function extractReviewFrames({
  videoPath,
  outputDir,
  count = 3,
  ffmpegBin = null,
} = {}) {
  if (!videoPath || !outputDir) {
    throw new Error("videoPath and outputDir are required");
  }
  const bin = await findFfmpegBinary(ffmpegBin);
  if (!bin) {
    throw new Error(
      "FFMPEG_NOT_FOUND: Install ffmpeg (e.g. winget install Gyan.FFmpeg) or set ULTRA_HUB_FFMPEG_BIN."
    );
  }
  const resolvedVideo = path.resolve(videoPath);
  const resolvedOut = path.resolve(outputDir);
  await fsp.mkdir(resolvedOut, { recursive: true });

  const safeCount = Math.max(1, Math.min(8, Number.isInteger(count) ? count : 3));
  const stem = path.basename(resolvedVideo, path.extname(resolvedVideo));
  const pattern = path.join(resolvedOut, `${stem}_frame_%02d.jpg`);

  await execFileAsync(
    bin,
    [
      "-y",
      "-i",
      resolvedVideo,
      "-vf",
      `fps=1/2,scale=640:-1`,
      "-frames:v",
      String(safeCount),
      "-q:v",
      "3",
      pattern,
    ],
    { timeout: 30_000 }
  );

  const files = (await fsp.readdir(resolvedOut))
    .filter((f) => f.startsWith(`${stem}_frame_`) && f.endsWith(".jpg"))
    .sort()
    .map((f) => path.join(resolvedOut, f));

  return { ffmpegBin: bin, videoPath: resolvedVideo, frames: files };
}

/**
 * Losslessly stitch ordered MP4 clips via ffmpeg concat demuxer (`-c copy`).
 */
export async function concatClipsLossless({
  clipPaths,
  outputPath,
  ffmpegBin = null,
} = {}) {
  if (!Array.isArray(clipPaths) || clipPaths.length === 0 || !outputPath) {
    throw new Error("clipPaths (non-empty) and outputPath are required");
  }
  const bin = await findFfmpegBinary(ffmpegBin);
  if (!bin) {
    throw new Error(
      "FFMPEG_NOT_FOUND: Install ffmpeg (e.g. winget install Gyan.FFmpeg) or set ULTRA_HUB_FFMPEG_BIN."
    );
  }

  const resolvedOut = path.resolve(outputPath);
  await fsp.mkdir(path.dirname(resolvedOut), { recursive: true });
  const listPath = path.join(
    path.dirname(resolvedOut),
    `.concat-${Date.now()}.txt`
  );
  await fsp.writeFile(listPath, buildConcatManifest(clipPaths), "utf8");

  try {
    await execFileAsync(
      bin,
      ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", resolvedOut],
      { timeout: 60_000 }
    );
  } finally {
    await fsp.rm(listPath, { force: true }).catch(() => {});
  }

  const stat = await fsp.stat(resolvedOut);
  return {
    ffmpegBin: bin,
    clipCount: clipPaths.length,
    outputPath: resolvedOut,
    bytes: stat.size,
  };
}

/**
 * Persist a VLM visual-QA score for a shot into pipeline.metadata.evalLedger.
 */
export async function recordShotEval(
  {
    pipelineId,
    stepName,
    score,
    threshold = 7,
    issues = [],
    creditsSpent = 0,
    note = null,
  } = {},
  options = {}
) {
  if (!pipelineId || !stepName) {
    throw new Error("pipelineId and stepName are required");
  }
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) {
    throw new Error("score must be a finite number between 0 and 10");
  }

  return withStateLock(async () => {
    const state = await loadState(options);
    const pipeline = state.pipelines[pipelineId.trim()];
    if (!pipeline) {
      throw new Error(`Pipeline not found: ${pipelineId}`);
    }

    const now = new Date().toISOString();
    const verdict = score >= threshold ? "pass" : "rework";
    const entry = {
      stepName: stepName.trim(),
      score,
      threshold,
      verdict,
      issues: Array.isArray(issues) ? issues.map(String) : [],
      creditsSpent: Number.isFinite(creditsSpent) ? creditsSpent : 0,
      note,
      evaluatedAt: now,
    };

    pipeline.metadata = pipeline.metadata || {};
    if (!Array.isArray(pipeline.metadata.evalLedger)) {
      pipeline.metadata.evalLedger = [];
    }
    pipeline.metadata.evalLedger.push(entry);
    pipeline.updatedAt = now;
    await saveState(state, options);

    const ledger = pipeline.metadata.evalLedger;
    const passCount = ledger.filter((e) => e.verdict === "pass").length;
    const totalCreditsSpent = ledger.reduce((sum, e) => sum + (e.creditsSpent || 0), 0);

    return {
      pipelineId: pipeline.id,
      verdict,
      entry,
      summary: {
        totalEvaluated: ledger.length,
        passCount,
        reworkCount: ledger.length - passCount,
        passRate: Number((passCount / ledger.length).toFixed(3)),
        totalCreditsSpent,
      },
    };
  }, options);
}
