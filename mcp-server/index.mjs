#!/usr/bin/env node

import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { stageAsset } from "./lib/assets.mjs";
import { checkDrivers } from "./lib/drivers.mjs";
import {
  listPrompts,
  recommendAndFillPrompt,
  saveCustomPrompt,
} from "./lib/prompts.mjs";
import {
  createPipeline,
  getFamilyUsageSummary,
  getPipeline,
  getQuotaSummary,
  listPipelines,
  logFamilyUsage,
  logQuota,
  updatePipelineStep,
} from "./lib/store.mjs";
import { dispatchV3Tool, V3_TOOLS } from "./lib/v3-tools.mjs";

export const SERVER_INFO = {
  name: "google-ai-ultra-hub",
  version: "0.3.0",
};

export const PROTOCOL_VERSION = "2024-11-05";

export const TOOLS = [
  {
    name: "ultra_check_drivers",
    description:
      "Diagnose Chrome Live daemon & extension readiness vs Antigravity built-in browser driver fallback.",
    inputSchema: {
      type: "object",
      properties: {
        chromeLiveUrl: {
          type: "string",
          description:
            "Optional Chrome Live health endpoint URL (defaults to http://127.0.0.1:28196/api/health).",
        },
        timeoutMs: {
          type: "number",
          description: "Probe timeout in milliseconds (default: 1500).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ultra_stage_asset",
    description:
      "Validate (enforcing a source directory allowlist, extension policy, and size limit), compute SHA-256 checksum, and copy a local image or document into the Chrome Live upload staging directory with a collision-safe filename.",
    inputSchema: {
      type: "object",
      properties: {
        sourcePath: {
          type: "string",
          description: "Local path to the source file to stage.",
        },
        target: {
          type: "string",
          enum: ["flow", "whisk", "notebooklm", "colab"],
          description: "Intended Google AI Ultra destination tool.",
        },
        allowedKind: {
          type: "string",
          enum: ["image", "document", "any"],
          description:
            "Extension policy: image (png/jpg/jpeg/webp/gif), document (pdf/md/txt/csv), or any (default).",
        },
        maxBytes: {
          type: "number",
          description: "Maximum allowed file size in bytes (default: 52428800 / 50MB).",
        },
      },
      required: ["sourcePath"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_pipeline_create",
    description:
      "Create a persisted multi-step Google AI Ultra workflow run (e.g., whisk_to_flow, notebooklm_to_colab, flow_batch).",
    inputSchema: {
      type: "object",
      properties: {
        workflow: {
          type: "string",
          description:
            "Workflow identifier (e.g., whisk_to_flow, notebooklm_to_colab, flow_batch).",
        },
        title: {
          type: "string",
          description: "Optional human-readable title for the pipeline run.",
        },
        id: {
          type: "string",
          description: "Optional custom pipeline ID (auto-generated if omitted).",
        },
        steps: {
          type: "array",
          items: {
            oneOf: [
              { type: "string" },
              {
                type: "object",
                properties: { name: { type: "string" } },
                required: ["name"],
              },
            ],
          },
          description:
            "Optional list of step names. Known workflows get default steps when omitted.",
        },
        metadata: {
          type: "object",
          description: "Optional structured metadata attached to the pipeline run.",
        },
      },
      required: ["workflow"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_pipeline_update",
    description:
      "Update a pipeline step status (pending | running | completed | failed), attach an output artifact, record an error, or increment retry count.",
    inputSchema: {
      type: "object",
      properties: {
        pipelineId: {
          type: "string",
          description: "Pipeline run ID returned by ultra_pipeline_create.",
        },
        stepName: {
          type: "string",
          description: "Target step name (creates step if not present yet).",
        },
        stepIndex: {
          type: "integer",
          description: "Optional zero-based step index alternative to stepName.",
        },
        status: {
          type: "string",
          enum: ["pending", "running", "completed", "failed"],
          description: "New status for the target step.",
        },
        artifact: {
          oneOf: [{ type: "string" }, { type: "object" }],
          description: "Optional output artifact path or descriptor produced by this step.",
        },
        error: {
          type: "string",
          description: "Optional error message when status is failed.",
        },
        incrementRetry: {
          type: "boolean",
          description:
            "Explicitly increment retry counter (auto-increments on failed -> running transitions).",
        },
        pipelineStatus: {
          type: "string",
          enum: ["pending", "running", "completed", "failed"],
          description: "Optional explicit override for overall pipeline status.",
        },
      },
      required: ["pipelineId", "status"],
      additionalProperties: false,
    },
  },
  {
    name: "ultra_pipeline_status",
    description:
      "Query a specific persisted pipeline run by pipelineId or list recent pipeline runs.",
    inputSchema: {
      type: "object",
      properties: {
        pipelineId: {
          type: "string",
          description: "Specific pipeline ID to retrieve. Omit to list recent runs.",
        },
        status: {
          type: "string",
          enum: ["pending", "running", "completed", "failed"],
          description: "Filter listed pipelines by status.",
        },
        workflow: {
          type: "string",
          description: "Filter listed pipelines by workflow name.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of pipeline runs to return when listing (default: 20).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ultra_quota_log",
    description:
      "Record a Flow AI Credits or Google Colab CCU snapshot and return ledger summary (delta & burn rate), or read summary when remaining is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["flow_credits", "colab_ccu"],
          description:
            "Quota metric to log or query (required when remaining is provided).",
        },
        remaining: {
          type: "number",
          description:
            "Observed remaining balance. Omit to query current ledger summary without writing.",
        },
      total: {
          type: "number",
          description: "Optional monthly quota cap (e.g., 2000 for Colab CCUs).",
        },
        note: {
          type: "string",
          description: "Optional context note (e.g., 'After Veo 16:9 clip').",
        },
        source: {
          type: "string",
          description: "Observation source (e.g., 'flow.google', 'one.google.com', 'colab').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ultra_family_usage_log",
    description:
      "Record a Google One / Google AI Ultra family group per-member usage snapshot (AI Credits and cloud storage GB) and return a ranked leaderboard with share % and deltas, or query the latest recorded summary when members is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        members: {
          type: "array",
          description:
            "Per-member usage list observed from Google One. Omit to read the latest recorded family leaderboard without writing.",
          items: {
            type: "object",
            properties: {
              name: {
                type: "string",
                description: "Family member display name.",
              },
              email: {
                type: "string",
                description: "Optional family member email address.",
              },
              role: {
                type: "string",
                description: "Optional role (e.g., 'Family manager', 'Member').",
              },
              aiCreditsUsed: {
                type: "number",
                description: "Observed AI Credits used by this member.",
              },
              storageUsedGb: {
                type: "number",
                description: "Observed Google One cloud storage used by this member in GB.",
              },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
        totalAiCreditsUsed: {
          type: "number",
          description: "Optional total family AI Credits used.",
        },
        totalAiCreditsLimit: {
          type: "number",
          description: "Optional total monthly family AI Credits limit.",
        },
        totalStorageUsedGb: {
          type: "number",
          description: "Optional total family storage used in GB.",
        },
        totalStorageLimitGb: {
          type: "number",
          description: "Optional total family storage limit in GB (e.g., 30720 for 30 TB).",
        },
        source: {
          type: "string",
          description: "Observation source (e.g., 'one.google.com/storage').",
        },
        note: {
          type: "string",
          description: "Optional context note.",
        },
        timestamp: {
          type: "string",
          description: "Optional ISO-8601 timestamp override for the snapshot.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ultra_prompt_fill",
    description:
      "Recommend and auto-fill a curated Google Flow Video (Veo 3 / Omni) or Flow Image (Nano Banana 2.1) prompt template by category or natural-language query, returning the ready-to-paste prompt and recommended UI settings.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["video", "image"],
          description: "Optional filter for Google Flow Video (Veo) or Image (Nano Banana).",
        },
        category: {
          type: "string",
          description:
            "Category ID or keyword (e.g., 'travel_vlog', 'portrait_frames', 'scenic_broll', 'portrait_editorial', 'identity_swap_scene', 'product_hero', 'travel_poster', 'social_cover', or Chinese keywords like '旅游', '人像', '空镜', '生图', '换背景', '海报').",
        },
        query: {
          type: "string",
          description: "Natural-language description or tags to match the best template.",
        },
        slots: {
          type: "object",
          description:
            "Optional key-value overrides for template placeholders (e.g., { subject, location, lighting, headlineText }). Unspecified slots auto-fill with curated defaults.",
        },
        aspectRatio: {
          type: "string",
          description: "Optional aspect ratio override (e.g., '16:9', '9:16', '3:4', '1:1').",
        },
        listOnly: {
          type: "boolean",
          description: "When true, return all available templates instead of filling one.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ultra_prompt_save",
    description:
      "Save or update a custom Google Flow Video or Image prompt template in the persistent prompt library (prompts.json) so future category auto-fills include it.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Unique template identifier (e.g., 'video_autumn_vlog_custom').",
        },
        mode: {
          type: "string",
          enum: ["video", "image"],
          description: "Target Flow mode ('video' for Veo, 'image' for Nano Banana).",
        },
        category: {
          type: "string",
          description: "Category identifier (e.g., 'travel_vlog', 'portrait_editorial').",
        },
        title: {
          type: "string",
          description: "Short template title.",
        },
        titleZh: {
          type: "string",
          description: "Optional Chinese display title.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Search keywords/aliases for auto-matching.",
        },
        recommendedSettings: {
          type: "object",
          description: "Recommended Flow UI settings (flowMode, submode, aspectRatio, etc.).",
        },
        defaultSlots: {
          type: "object",
          description: "Default values for {{placeholder}} variables in the template.",
        },
        template: {
          type: "string",
          description: "Prompt template string with optional {{placeholder}} slots.",
        },
      },
      required: ["id", "mode", "category", "template"],
      additionalProperties: false,
    },
  },
  ...V3_TOOLS,
];

function jsonRpcSuccess(id, result) {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

function jsonRpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) {
    err.data = data;
  }
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: err,
  };
}

function asToolTextResult(payload, isError = false) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

export function createServer(serverOptions = {}) {
  async function callTool(name, args = {}) {
    const storeOpts = { dataDir: serverOptions.dataDir };
    const safeArgs = args && typeof args === "object" ? args : {};

    switch (name) {
      case "ultra_check_drivers": {
        return checkDrivers({
          chromeLiveUrl: safeArgs.chromeLiveUrl ?? serverOptions.chromeLiveUrl,
          timeoutMs: safeArgs.timeoutMs ?? serverOptions.timeoutMs,
          authTokenPath: serverOptions.authTokenPath,
        });
      }
      case "ultra_stage_asset": {
        return stageAsset({
          sourcePath: safeArgs.sourcePath,
          target: safeArgs.target ?? null,
          allowedKind: safeArgs.allowedKind ?? "any",
          maxBytes: safeArgs.maxBytes,
          stagingDir: serverOptions.stagingDir,
          allowedDirs: serverOptions.allowedDirs,
        });
      }
      case "ultra_pipeline_create": {
        return createPipeline(
          {
            id: safeArgs.id,
            workflow: safeArgs.workflow,
            title: safeArgs.title,
            steps: safeArgs.steps,
            metadata: safeArgs.metadata,
          },
          storeOpts
        );
      }
      case "ultra_pipeline_update": {
        return updatePipelineStep(
          {
            pipelineId: safeArgs.pipelineId,
            stepName: safeArgs.stepName,
            stepIndex: safeArgs.stepIndex,
            status: safeArgs.status,
            artifact: safeArgs.artifact,
            error: safeArgs.error,
            incrementRetry: safeArgs.incrementRetry,
            pipelineStatus: safeArgs.pipelineStatus,
          },
          storeOpts
        );
      }
      case "ultra_pipeline_status": {
        if (safeArgs.pipelineId) {
          const pipeline = await getPipeline(safeArgs.pipelineId, storeOpts);
          return {
            found: Boolean(pipeline),
            pipeline,
          };
        }
        const pipelines = await listPipelines(
          {
            status: safeArgs.status,
            workflow: safeArgs.workflow,
            limit: safeArgs.limit,
          },
          storeOpts
        );
        return {
          count: pipelines.length,
          pipelines,
        };
      }
      case "ultra_quota_log": {
        if (safeArgs.remaining !== undefined && safeArgs.remaining !== null) {
          const summary = await logQuota(
            {
              kind: safeArgs.kind,
              remaining: safeArgs.remaining,
              total: safeArgs.total,
              note: safeArgs.note,
              source: safeArgs.source,
            },
            storeOpts
          );
          return {
            logged: true,
            summary,
          };
        }
        const summary = await getQuotaSummary(
          { kind: safeArgs.kind },
          storeOpts
        );
        return {
          logged: false,
          summary,
        };
      }
      case "ultra_family_usage_log": {
        if (safeArgs.members !== undefined && safeArgs.members !== null) {
          const summary = await logFamilyUsage(
            {
              members: safeArgs.members,
              totalAiCreditsUsed: safeArgs.totalAiCreditsUsed,
              totalAiCreditsLimit: safeArgs.totalAiCreditsLimit,
              totalStorageUsedGb: safeArgs.totalStorageUsedGb,
              totalStorageLimitGb: safeArgs.totalStorageLimitGb,
              source: safeArgs.source,
              note: safeArgs.note,
              timestamp: safeArgs.timestamp,
            },
            storeOpts
          );
          return {
            logged: true,
            summary,
          };
        }
        const summary = await getFamilyUsageSummary(storeOpts);
        return {
          logged: false,
          summary,
        };
      }
      case "ultra_prompt_fill": {
        if (safeArgs.listOnly) {
          const prompts = await listPrompts(
            {
              mode: safeArgs.mode,
              category: safeArgs.category,
            },
            storeOpts
          );
          return {
            count: prompts.length,
            prompts,
          };
        }
        return recommendAndFillPrompt(
          {
            mode: safeArgs.mode,
            category: safeArgs.category,
            query: safeArgs.query,
            slots: safeArgs.slots,
            aspectRatio: safeArgs.aspectRatio,
          },
          storeOpts
        );
      }
      case "ultra_prompt_save": {
        return saveCustomPrompt(
          {
            id: safeArgs.id,
            mode: safeArgs.mode,
            category: safeArgs.category,
            title: safeArgs.title,
            titleZh: safeArgs.titleZh,
            tags: safeArgs.tags,
            recommendedSettings: safeArgs.recommendedSettings,
            defaultSlots: safeArgs.defaultSlots,
            template: safeArgs.template,
          },
          storeOpts
        );
      }
      default: {
        const v3Result = await dispatchV3Tool(name, safeArgs, storeOpts);
        if (v3Result !== undefined) {
          return v3Result;
        }
        const err = new Error(`Unknown tool: ${name}`);
        err.code = "UNKNOWN_TOOL";
        throw err;
      }
    }
  }

  async function handleRpcMessage(message) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return jsonRpcError(null, -32600, "Invalid Request");
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, "id");
    const id = message.id;

    if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return hasId ? jsonRpcError(id, -32600, "Invalid Request") : null;
    }

    const { method, params = {} } = message;

    // Notifications do not receive JSON-RPC responses
    if (!hasId || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      return jsonRpcSuccess(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
        },
        serverInfo: SERVER_INFO,
      });
    }

    if (method === "ping") {
      return jsonRpcSuccess(id, {});
    }

    if (method === "tools/list") {
      return jsonRpcSuccess(id, {
        tools: TOOLS,
      });
    }

    if (method === "tools/call") {
      const toolName = params && typeof params.name === "string" ? params.name : "";
      if (!toolName) {
        return jsonRpcError(id, -32602, "Invalid params: tools/call requires params.name");
      }

      const knownTool = TOOLS.some((t) => t.name === toolName);
      if (!knownTool) {
        return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
      }

      try {
        const result = await callTool(toolName, params.arguments);
        return jsonRpcSuccess(id, asToolTextResult(result, false));
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        return jsonRpcSuccess(
          id,
          asToolTextResult({ error: errorMessage }, true)
        );
      }
    }

    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }

  return {
    tools: TOOLS,
    listTools: () => TOOLS,
    callTool,
    handleRpcMessage,
  };
}

export async function handleRpcMessage(message, options = {}) {
  const server = createServer(options);
  return server.handleRpcMessage(message);
}

function encodeFrame(payload, framing) {
  const json = JSON.stringify(payload);
  if (framing === "content-length") {
    const byteLength = Buffer.byteLength(json, "utf8");
    return `Content-Length: ${byteLength}\r\n\r\n${json}`;
  }
  return `${json}\n`;
}

/**
 * Start JSON-RPC 2.0 stdio transport supporting both Content-Length framing
 * and newline-delimited JSON-RPC messages.
 */
export function startStdioServer({
  input = process.stdin,
  output = process.stdout,
  ...serverOptions
} = {}) {
  const server = createServer(serverOptions);
  let buffer = Buffer.alloc(0);
  let activeFraming = "jsonl";
  let processing = Promise.resolve();

  function enqueue(fn) {
    processing = processing.then(fn, fn);
    return processing;
  }

  function processParsedJson(rawText, framing) {
    activeFraming = framing;
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      const response = jsonRpcError(null, -32700, "Parse error", {
        detail: err instanceof Error ? err.message : String(err),
      });
      output.write(encodeFrame(response, activeFraming));
      return;
    }

    enqueue(async () => {
      const response = await server.handleRpcMessage(parsed);
      if (response !== null && response !== undefined) {
        output.write(encodeFrame(response, framing));
      }
    });
  }

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading CR/LF whitespace between messages
      let leading = 0;
      while (
        leading < buffer.length &&
        (buffer[leading] === 0x0d || buffer[leading] === 0x0a || buffer[leading] === 0x20 || buffer[leading] === 0x09)
      ) {
        leading += 1;
      }
      if (leading > 0) {
        buffer = buffer.subarray(leading);
      }
      if (buffer.length === 0) break;

      const firstByte = buffer[0];
      // Newline-delimited JSON-RPC starts with '{' (0x7b) or '[' (0x5b)
      if (firstByte === 0x7b || firstByte === 0x5b) {
        const nlIndex = buffer.indexOf(0x0a);
        if (nlIndex === -1) {
          break;
        }
        const line = buffer.subarray(0, nlIndex).toString("utf8").replace(/\r$/, "").trim();
        buffer = buffer.subarray(nlIndex + 1);
        if (line.length > 0) {
          processParsedJson(line, "jsonl");
        }
        continue;
      }

      // Otherwise treat as Content-Length framed message
      let sepIndex = buffer.indexOf("\r\n\r\n");
      let sepLen = 4;
      if (sepIndex === -1) {
        sepIndex = buffer.indexOf("\n\n");
        sepLen = 2;
      }
      if (sepIndex === -1) {
        break;
      }

      const headerBlock = buffer.subarray(0, sepIndex).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(headerBlock);
      if (!match) {
        // Malformed header; discard up to separator and return Parse error
        buffer = buffer.subarray(sepIndex + sepLen);
        const response = jsonRpcError(null, -32700, "Missing Content-Length header");
        output.write(encodeFrame(response, "content-length"));
        continue;
      }

      const contentLength = Number.parseInt(match[1], 10);
      const bodyStart = sepIndex + sepLen;
      if (buffer.length < bodyStart + contentLength) {
        break;
      }

      const body = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
      buffer = buffer.subarray(bodyStart + contentLength);
      processParsedJson(body, "content-length");
    }
  }

  input.on("data", (chunk) => {
    const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    buffer = Buffer.concat([buffer, bufChunk]);
    drainBuffer();
  });

  input.on("end", () => {
    const remaining = buffer.toString("utf8").trim();
    if (remaining.startsWith("{") || remaining.startsWith("[")) {
      buffer = Buffer.alloc(0);
      processParsedJson(remaining, "jsonl");
    }
  });

  return {
    server,
    flush: () => processing,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const argPath = fs.realpathSync(process.argv[1]);
    return selfPath === argPath;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  startStdioServer();
}
