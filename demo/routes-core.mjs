import { buildErrorEnvelope, newRequestId } from "./fault-taxonomy.mjs";
import { makeHttpError, readJsonBody, sendJson } from "./http-utils.mjs";
import { runLockStressTest } from "./stress-lock.mjs";

export const SAFE_DEV_TOOLS = new Set([
  "ultra_prompt_fill",
  "ultra_prompt_save",
  "ultra_pipeline_create",
  "ultra_pipeline_update",
  "ultra_pipeline_status",
  "ultra_quota_log",
  "ultra_family_usage_log",
  "ultra_queue_guard",
  "ultra_shot_eval",
]);

function parseFiniteNonNegative(val, fieldName) {
  if (val === undefined || val === null || val === "") {
    throw makeHttpError(400, `${fieldName} is required and must be a finite non-negative number`, {
      code: "INVALID_NUMBER",
      faultClass: "U1_INPUT",
    });
  }
  if (typeof val === "boolean" || (typeof val !== "number" && typeof val !== "string")) {
    throw makeHttpError(400, `${fieldName} must be a finite non-negative number`, {
      code: "INVALID_NUMBER",
      faultClass: "U1_INPUT",
    });
  }
  const num = typeof val === "number" ? val : Number(val.trim());
  if (typeof val === "string" && val.trim() === "") {
    throw makeHttpError(400, `${fieldName} must not be empty`, {
      code: "INVALID_NUMBER",
      faultClass: "U1_INPUT",
    });
  }
  if (!Number.isFinite(num) || num < 0) {
    throw makeHttpError(400, `${fieldName} must be a finite non-negative number`, {
      code: "INVALID_NUMBER",
      faultClass: "U1_INPUT",
    });
  }
  return num;
}

export async function handleCoreRoute({ req, res, pathname, reqUrl, bridge, initialToolsCount, unsafeDevTools, nodePath, requestId }) {
  if (req.method === "GET" && pathname === "/api/health") {
    try {
      await bridge.ping();
      const stats = bridge.getStats();
      sendJson(res, 200, {
        ok: true,
        service: "google-ai-ultra-hub-demo",
        mcpReady: stats.alive,
        mcpPid: stats.pid,
        restartCount: stats.restartCount,
        circuitOpen: stats.circuitOpen,
        lastError: stats.lastError,
        serverInfo: bridge.serverInfo,
        protocolVersion: bridge.protocolVersion,
        stateDir: stats.stateDir,
        toolsCount: initialToolsCount,
        rpcCount: stats.rpcCount,
        uptimeMs: stats.uptimeMs,
        recentFrames: stats.recentFrames,
      });
    } catch (err) {
      const stats = bridge.getStats();
      const { body } = buildErrorEnvelope(err, requestId);
      sendJson(res, 503, {
        ...body,
        mcpReady: false,
        mcpPid: stats.pid,
        restartCount: stats.restartCount,
        circuitOpen: stats.circuitOpen,
        lastError: stats.lastError || body.error.message,
      });
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/api/tools") {
    const result = await bridge.listTools();
    sendJson(res, 200, {
      ok: true,
      transport: "stdio-jsonrpc-2.0",
      unsafeDevTools,
      allowlistedDevTools: Array.from(SAFE_DEV_TOOLS),
      count: result.tools?.length ?? 0,
      tools: result.tools ?? [],
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/prompts") {
    const mode = reqUrl.searchParams.get("mode") || undefined;
    const category = reqUrl.searchParams.get("category") || undefined;
    const out = await bridge.callTool("ultra_prompt_fill", { listOnly: true, mode, category });
    sendJson(res, 200, { ok: true, ...out.data });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/prompt-fill") {
    const body = await readJsonBody(req);
    if (body.slots !== undefined && (body.slots === null || typeof body.slots !== "object" || Array.isArray(body.slots))) {
      throw makeHttpError(400, "slots must be a JSON object when provided", { code: "INVALID_SLOTS", faultClass: "U1_INPUT" });
    }
    const out = await bridge.callTool("ultra_prompt_fill", {
      mode: body.mode || undefined,
      category: body.category || undefined,
      query: body.query || undefined,
      slots: body.slots,
      aspectRatio: body.aspectRatio || undefined,
    });
    sendJson(res, 200, { ok: true, ...out.data });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/pipeline") {
    const pipelineId = reqUrl.searchParams.get("pipelineId") || undefined;
    const status = reqUrl.searchParams.get("status") || undefined;
    const workflow = reqUrl.searchParams.get("workflow") || undefined;
    const limitRaw = reqUrl.searchParams.get("limit");
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 50;
    const out = await bridge.callTool("ultra_pipeline_status", { pipelineId, status, workflow, limit });
    sendJson(res, 200, { ok: true, ...out.data });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/pipeline") {
    const body = await readJsonBody(req);
    if (body.pipelineId !== undefined) {
      if (!body.pipelineId || typeof body.pipelineId !== "string") {
        throw makeHttpError(400, "pipelineId must be a non-empty string", { code: "INVALID_PIPELINE_ID", faultClass: "U1_INPUT" });
      }
      if (!body.status || typeof body.status !== "string") {
        throw makeHttpError(400, "status is required when updating a pipeline", { code: "MISSING_STATUS", faultClass: "U1_INPUT" });
      }
      const out = await bridge.callTool("ultra_pipeline_update", {
        pipelineId: body.pipelineId,
        stepName: body.stepName,
        stepIndex: body.stepIndex,
        status: body.status,
        artifact: body.artifact,
        error: body.error,
        incrementRetry: body.incrementRetry,
        pipelineStatus: body.pipelineStatus,
      });
      sendJson(res, 200, { ok: true, action: "updated", pipeline: out.data });
      return true;
    }
    const out = await bridge.callTool("ultra_pipeline_create", {
      id: body.id,
      workflow: body.workflow || "whisk_to_flow",
      title: body.title,
      steps: body.steps,
      metadata: body.metadata,
    });
    sendJson(res, 200, { ok: true, action: "created", pipeline: out.data });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/quota") {
    const kind = reqUrl.searchParams.get("kind") || undefined;
    const out = await bridge.callTool("ultra_quota_log", kind ? { kind } : {});
    sendJson(res, 200, { ok: true, ...out.data });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/quota") {
    const body = await readJsonBody(req);
    const remaining = parseFiniteNonNegative(body.remaining, "remaining");
    const args = {
      kind: body.kind || "flow_credits",
      remaining,
      note: body.note || undefined,
      source: body.source || "playground-ui",
    };
    if (body.total !== undefined && body.total !== null) {
      args.total = parseFiniteNonNegative(body.total, "total");
    }
    const out = await bridge.callTool("ultra_quota_log", args);
    sendJson(res, 200, { ok: true, ...out.data });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/stress-lock") {
    const body = await readJsonBody(req);
    const report = await runLockStressTest(bridge, body.count, nodePath);
    sendJson(res, 200, report);
    return true;
  }

  if (req.method === "POST" && pathname === "/api/tool") {
    const body = await readJsonBody(req);
    if (!unsafeDevTools) {
      throw makeHttpError(403, "Endpoint /api/tool is disabled by default (start with --unsafe-dev-tools for allowlisted tools)", {
        code: "TOOL_ENDPOINT_DISABLED",
        faultClass: "U2_POLICY",
      });
    }
    if (!body.name || typeof body.name !== "string") {
      throw makeHttpError(400, "Tool name is required", { code: "INVALID_TOOL_NAME", faultClass: "U1_INPUT" });
    }
    if (!SAFE_DEV_TOOLS.has(body.name)) {
      throw makeHttpError(403, `Tool "${body.name}" is blocked by sandbox allowlist policy`, {
        code: "TOOL_FORBIDDEN",
        faultClass: "U2_POLICY",
      });
    }
    const out = await bridge.callTool(body.name, body.arguments || {});
    sendJson(res, 200, { ok: true, tool: body.name, result: out.data });
    return true;
  }

  return false;
}

export { newRequestId };
