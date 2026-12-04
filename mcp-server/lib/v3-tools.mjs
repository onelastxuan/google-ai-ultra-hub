import { collectDownloadedMedia } from "./downloads.mjs";
import {
  getNextReadyStep,
  guardStepRetry,
  markStepDispatched,
} from "./flow-queue.mjs";
import {
  concatClipsLossless,
  extractReviewFrames,
  recordShotEval,
} from "./media-qa.mjs";

export const V3_TOOLS = [
  {
    name: "ultra_queue_guard",
    description:
      "Manage non-idempotent Flow batch queues: check pacing cooldown (next_ready), lock credit cap & sentToFlow before submit (mark_dispatched), or guard against double-billed timeout retries (check_retry).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["next_ready", "mark_dispatched", "check_retry"],
        },
        pipelineId: { type: "string" },
        stepName: { type: "string" },
        stepIndex: { type: "integer" },
        estimatedCredits: { type: "number" },
        maxCredits: { type: "number" },
        cooldownMinMs: { type: "number" },
        cooldownMaxMs: { type: "number" },
        reason: {
          type: "string",
          enum: ["timeout", "unusual_activity", "no_output", "manual"],
        },
        allowForce: { type: "boolean" },
      },
      required: ["action", "pipelineId"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_collect_download",
    description:
      "Scan download folder(s) for newly arrived Flow/Whisk files, skip .crdownload partials, detect real extension via file magic bytes, and copy cleanly to outputDir.",
    inputSchema: {
      type: "object",
      properties: {
        watchDirs: { type: "array", items: { type: "string" } },
        outputDir: { type: "string" },
        targetStem: { type: "string" },
        knownFiles: { type: "array", items: { type: "string" } },
      },
      required: ["outputDir"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_media_stitch",
    description:
      "Run local FFmpeg post-processing: extract JPEG review frames for VLM visual QA (extract_frames) or losslessly concatenate ordered MP4 clips with -c copy (concat_lossless).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["extract_frames", "concat_lossless"] },
        videoPath: { type: "string" },
        outputDir: { type: "string" },
        count: { type: "integer" },
        clipPaths: { type: "array", items: { type: "string" } },
        outputPath: { type: "string" },
        ffmpegBin: { type: "string" },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_shot_eval",
    description:
      "Record a VLM visual-QA score (0-10) and credits spent for a generated shot, returning pass/rework verdict and cumulative pipeline eval ledger metrics.",
    inputSchema: {
      type: "object",
      properties: {
        pipelineId: { type: "string" },
        stepName: { type: "string" },
        score: { type: "number" },
        threshold: { type: "number" },
        issues: { type: "array", items: { type: "string" } },
        creditsSpent: { type: "number" },
        note: { type: "string" },
      },
      required: ["pipelineId", "stepName", "score"],
      additionalProperties: false,
    },
  },
];

export async function dispatchV3Tool(name, safeArgs, storeOpts) {
  switch (name) {
    case "ultra_queue_guard": {
      if (safeArgs.action === "next_ready") {
        return getNextReadyStep(safeArgs, storeOpts);
      }
      if (safeArgs.action === "mark_dispatched") {
        return markStepDispatched(safeArgs, storeOpts);
      }
      if (safeArgs.action === "check_retry") {
        return guardStepRetry(safeArgs, storeOpts);
      }
      throw new Error(`Unsupported ultra_queue_guard action: ${safeArgs.action}`);
    }
    case "ultra_collect_download":
      return collectDownloadedMedia(safeArgs);
    case "ultra_media_stitch": {
      if (safeArgs.action === "extract_frames") {
        return extractReviewFrames(safeArgs);
      }
      if (safeArgs.action === "concat_lossless") {
        return concatClipsLossless(safeArgs);
      }
      throw new Error(`Unsupported ultra_media_stitch action: ${safeArgs.action}`);
    }
    case "ultra_shot_eval":
      return recordShotEval(safeArgs, storeOpts);
    default:
      return undefined;
  }
}
