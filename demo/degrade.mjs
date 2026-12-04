import crypto from "node:crypto";
import { loadState, saveState, withStateLock } from "../mcp-server/lib/store.mjs";
import { classifyFault } from "./fault-taxonomy.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function ensureDemoControl(state) {
  if (!state.demoControl || typeof state.demoControl !== "object" || Array.isArray(state.demoControl)) {
    state.demoControl = {};
  }
  const dc = state.demoControl;
  if (!dc.idempotency || typeof dc.idempotency !== "object") dc.idempotency = {};
  if (!dc.reservations || typeof dc.reservations !== "object") dc.reservations = {};
  if (!Array.isArray(dc.pendingSubmissions)) dc.pendingSubmissions = [];
  if (!dc.circuits || typeof dc.circuits !== "object") dc.circuits = {};
  if (!Array.isArray(dc.auditLedger)) dc.auditLedger = [];
  if (!dc.chaos || typeof dc.chaos !== "object") {
    dc.chaos = {
      chromeDisconnected: false,
      upstreamTimeout: false,
      insufficientCredits: false,
      flakyMode: false,
    };
  }
  return dc;
}

export function appendAuditEntry(dc, entry) {
  dc.auditLedger.unshift({
    audit_id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (dc.auditLedger.length > 100) dc.auditLedger.length = 100;
}

export async function enqueuePendingDraft({
  dataDir,
  idempotencyKey,
  pipelineId,
  shots,
  unitCredits,
  estCredits,
  prompt,
  reason = "Chrome Live disconnected",
}) {
  const opts = { dataDir };
  return withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);

    let draft = dc.pendingSubmissions.find(
      (d) => d.idempotencyKey === idempotencyKey && d.status === "pending_manual_confirm"
    );
    if (!draft) {
      draft = {
        draftId: `draft_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
        idempotencyKey,
        pipelineId,
        shots,
        unitCredits,
        estCredits,
        prompt: String(prompt || "").slice(0, 400),
        reason,
        status: "pending_manual_confirm",
        createdAt: new Date().toISOString(),
      };
      dc.pendingSubmissions.unshift(draft);
      if (dc.pendingSubmissions.length > 50) dc.pendingSubmissions.length = 50;
      appendAuditEntry(dc, {
        action: "L2_DRAFT_QUEUED",
        pipelineId,
        idempotencyKey,
        estCredits,
        detail: reason,
      });
      await saveState(state, opts);
    }

    return {
      ok: true,
      degraded: true,
      degrade_level: "L2",
      fault_class: "U4_UPSTREAM",
      is_simulated: true,
      label: "模拟上游 (Chrome Live 断连降级·草稿暂存)",
      mode: "draft_queued",
      autoRetryBlocked: true,
      creditsCharged: 0,
      draft,
      message: "Chrome Live disconnected: submission saved to pending_submissions draft queue without deducting credits. Manual confirmation required after reconnect.",
    };
  }, opts);
}

export async function listPendingDrafts(dataDir) {
  const state = await loadState({ dataDir });
  const dc = ensureDemoControl(state);
  return dc.pendingSubmissions;
}

export async function dismissPendingDraft(dataDir, draftId) {
  const opts = { dataDir };
  return withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);
    const draft = dc.pendingSubmissions.find((d) => d.draftId === draftId);
    if (!draft) return null;
    draft.status = "dismissed";
    draft.dismissedAt = new Date().toISOString();
    appendAuditEntry(dc, {
      action: "L2_DRAFT_DISMISSED",
      pipelineId: draft.pipelineId,
      draftId,
    });
    await saveState(state, opts);
    return draft;
  }, opts);
}

export async function markDraftConfirmed(dataDir, draftId) {
  const opts = { dataDir };
  return withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);
    const draft = dc.pendingSubmissions.find((d) => d.draftId === draftId);
    if (!draft) return null;
    draft.status = "confirmed";
    draft.confirmedAt = new Date().toISOString();
    await saveState(state, opts);
    return draft;
  }, opts);
}

/**
 * L0 jittered retry — strictly allowed ONLY for idempotent operations on U6_TIMEOUT.
 */
export async function executeWithL0Retry(fn, { idempotent = false, maxRetries = 2, baseDelayMs = 25 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      const classified = classifyFault({ ...err, idempotent });
      const canRetry = idempotent && classified.fault_class === "U6_TIMEOUT" && attempt < maxRetries;
      if (!canRetry) throw err;
      attempt += 1;
      const jitter = Math.floor(Math.random() * 15);
      await sleep(baseDelayMs * attempt + jitter);
    }
  }
}
