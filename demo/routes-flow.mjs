import { getChaosState, updateChaosState } from "./chaos-sim.mjs";
import { dryRunFlowSubmit, getFlowControlState, submitWithCostGuard } from "./cost-guard.mjs";
import { dismissPendingDraft, listPendingDrafts, markDraftConfirmed } from "./degrade.mjs";
import { makeHttpError, readJsonBody, sendJson } from "./http-utils.mjs";

export async function handleFlowRoute({ req, res, pathname, reqUrl, bridge }) {
  const dataDir = bridge.stateDir;

  if (req.method === "GET" && pathname === "/api/flow/state") {
    const state = await getFlowControlState(dataDir);
    sendJson(res, 200, state);
    return true;
  }

  if (req.method === "GET" && pathname === "/api/chaos") {
    const chaos = await getChaosState(dataDir);
    const stats = bridge.getStats();
    sendJson(res, 200, {
      ok: true,
      chaos,
      mcp: {
        alive: stats.alive,
        pid: stats.pid,
        restartCount: stats.restartCount,
        circuitOpen: stats.circuitOpen,
        lastError: stats.lastError,
      },
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/chaos") {
    const body = await readJsonBody(req);
    if (body.action === "kill_mcp") {
      const killedPid = bridge.killChildForChaos();
      sendJson(res, 200, {
        ok: true,
        action: "kill_mcp",
        killedPid,
        message: killedPid
          ? `Killed MCP child PID ${killedPid}; next RPC call will trigger L1 self-heal`
          : "MCP child is already stopped",
      });
      return true;
    }
    if (body.action === "reset_mcp") {
      bridge.resetCircuit();
      await bridge.ping();
      const stats = bridge.getStats();
      sendJson(res, 200, {
        ok: true,
        action: "reset_mcp",
        mcpReady: stats.alive,
        mcpPid: stats.pid,
        restartCount: stats.restartCount,
      });
      return true;
    }
    const chaos = await updateChaosState(dataDir, body);
    sendJson(res, 200, { ok: true, chaos });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/flow/submit") {
    const body = await readJsonBody(req);
    const isDryRun = reqUrl.searchParams.get("dry_run") === "1" || body.dryRun === true;
    if (isDryRun) {
      const preview = await dryRunFlowSubmit(dataDir, body);
      sendJson(res, 200, preview);
      return true;
    }
    const headerKey = req.headers["idempotency-key"];
    const idempotencyKey =
      typeof headerKey === "string" && headerKey.trim() ? headerKey.trim() : body.idempotencyKey;
    const result = await submitWithCostGuard({
      dataDir,
      idempotencyKey,
      pipelineId: body.pipelineId,
      shots: body.shots,
      unitCredits: body.unitCredits,
      prompt: body.prompt,
      confirmed: body.confirmed,
      fault: body.fault,
    });
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === "POST" && pathname === "/api/flow/pending/confirm") {
    const body = await readJsonBody(req);
    const draftId = typeof body.draftId === "string" ? body.draftId.trim() : "";
    if (!draftId) {
      throw makeHttpError(400, "draftId is required", { code: "MISSING_DRAFT_ID", faultClass: "U1_INPUT" });
    }
    const drafts = await listPendingDrafts(dataDir);
    const target = drafts.find((d) => d.draftId === draftId);
    if (!target) {
      throw makeHttpError(404, `Draft not found: ${draftId}`, { code: "DRAFT_NOT_FOUND", faultClass: "U1_INPUT" });
    }
    if (target.status !== "pending_manual_confirm") {
      throw makeHttpError(409, `Draft ${draftId} is already ${target.status}`, { code: "DRAFT_ALREADY_RESOLVED", faultClass: "U1_INPUT" });
    }
    const confirmKey = body.idempotencyKey || `${target.idempotencyKey}_confirm`;
    const submitted = await submitWithCostGuard({
      dataDir,
      idempotencyKey: confirmKey,
      pipelineId: target.pipelineId,
      shots: target.shots,
      unitCredits: target.unitCredits,
      prompt: target.prompt,
      confirmed: true,
      fault: "none",
    });
    await markDraftConfirmed(dataDir, draftId);
    sendJson(res, 200, { ...submitted, confirmedFromDraftId: draftId });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/flow/pending/dismiss") {
    const body = await readJsonBody(req);
    const draftId = typeof body.draftId === "string" ? body.draftId.trim() : "";
    if (!draftId) {
      throw makeHttpError(400, "draftId is required", { code: "MISSING_DRAFT_ID", faultClass: "U1_INPUT" });
    }
    const updated = await dismissPendingDraft(dataDir, draftId);
    if (!updated) {
      throw makeHttpError(404, `Draft not found: ${draftId}`, { code: "DRAFT_NOT_FOUND", faultClass: "U1_INPUT" });
    }
    sendJson(res, 200, { ok: true, dismissed: updated });
    return true;
  }

  return false;
}
