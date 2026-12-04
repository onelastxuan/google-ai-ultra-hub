import crypto from "node:crypto";
import { loadState, saveState, withStateLock } from "../mcp-server/lib/store.mjs";
import { resolveEffectiveFault, simulateFlowSubmit } from "./chaos-sim.mjs";
import {
  computePayloadHash,
  dryRunFlowSubmit,
  getActiveReservedTotal,
  getFlowControlState,
  getLedgerBalance,
  HIGH_BURN_CONFIRM_RATIO,
  validateSubmitInputs,
} from "./cost-preview.mjs";
import {
  appendAuditEntry,
  enqueuePendingDraft,
  ensureDemoControl,
  executeWithL0Retry,
} from "./degrade.mjs";
import { makeHttpError } from "./http-utils.mjs";

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_KEY_RETRIES = 2;
export const CIRCUIT_FAIL_THRESHOLD = 3;
export const CIRCUIT_OPEN_MS = 5 * 60 * 1000;

export { dryRunFlowSubmit, getFlowControlState };
const inFlightByKey = new Map();

function pruneExpiredIdempotency(dc, nowMs) {
  for (const [k, rec] of Object.entries(dc.idempotency || {})) {
    if (!rec || nowMs - (rec.createdAtMs || 0) > IDEMPOTENCY_TTL_MS) delete dc.idempotency[k];
  }
}

async function runFlowSubmitCore({ dataDir, idempotencyKey, payloadHash, pipelineId, shots, unitCredits, estCredits, prompt, confirmed, fault }) {
  const opts = { dataDir };
  const nowMs = Date.now();
  let resId = null;
  let effectiveFault = "none";

  const phase1 = await withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);
    pruneExpiredIdempotency(dc, nowMs);

    const existing = dc.idempotency[idempotencyKey];
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw makeHttpError(422, `Idempotency-Key "${idempotencyKey}" already used with a different payload`, {
          code: "IDEMPOTENCY_CONFLICT", faultClass: "U1_INPUT",
        });
      }
      if (existing.status === "completed") return { replay: true, response: { ...existing.response, idempotent_replay: true } };
      if ((existing.attempts || 0) >= 1 + MAX_KEY_RETRIES) {
        throw makeHttpError(409, `Retry budget exhausted for Idempotency-Key "${idempotencyKey}" (max ${MAX_KEY_RETRIES} retries)`, {
          code: "RETRY_BUDGET_EXCEEDED", faultClass: "U5_BUDGET",
        });
      }
    }

    const circuit = dc.circuits[pipelineId];
    if (circuit && circuit.openUntilMs > nowMs) {
      throw makeHttpError(409, `Circuit breaker OPEN for pipeline "${pipelineId}" (${circuit.failures} consecutive failures)`, {
        code: "PIPELINE_CIRCUIT_OPEN", faultClass: "U5_BUDGET",
      });
    }

    effectiveFault = resolveEffectiveFault(fault, dc.chaos);
    if (effectiveFault === "chrome_disconnect") return { chromeDisconnect: true };

    const ledgerBalance = getLedgerBalance(state);
    const available = effectiveFault === "quota" ? 0 : Math.max(0, ledgerBalance - getActiveReservedTotal(dc));
    if (estCredits > available) {
      appendAuditEntry(dc, { action: "L3_BUDGET_DENY", pipelineId, idempotencyKey, estCredits, available });
      await saveState(state, opts);
      throw makeHttpError(402, `Insufficient credits: need ${estCredits}, available ${available}`, {
        code: "INSUFFICIENT_CREDITS", faultClass: "U5_BUDGET",
      });
    }
    if (available > 0 && estCredits / available > HIGH_BURN_CONFIRM_RATIO && !confirmed) {
      throw makeHttpError(409, `Confirmation required: ${estCredits} credits exceeds 25% of available ${available}`, {
        code: "CONFIRMATION_REQUIRED", faultClass: "U5_BUDGET",
      });
    }

    resId = `res_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    dc.reservations[resId] = { resId, key: idempotencyKey, pipelineId, amount: estCredits, status: "reserved", createdAt: new Date(nowMs).toISOString() };
    dc.idempotency[idempotencyKey] = {
      key: idempotencyKey, payloadHash, status: "in_flight",
      attempts: (existing?.attempts || 0) + 1, resId,
      createdAtMs: existing?.createdAtMs || nowMs, updatedAt: new Date(nowMs).toISOString(),
    };
    appendAuditEntry(dc, { action: "TCC_RESERVE", pipelineId, idempotencyKey, resId, amount: estCredits });
    await saveState(state, opts);
    return { proceed: true };
  }, opts);

  if (phase1.replay) return phase1.response;
  if (phase1.chromeDisconnect) {
    const draftResp = await enqueuePendingDraft({ dataDir, idempotencyKey, pipelineId, shots, unitCredits, estCredits, prompt });
    await withStateLock(async () => {
      const state = await loadState(opts);
      const dc = ensureDemoControl(state);
      dc.idempotency[idempotencyKey] = {
        key: idempotencyKey, payloadHash, status: "completed", attempts: 1,
        createdAtMs: nowMs, updatedAt: new Date().toISOString(), response: draftResp,
      };
      await saveState(state, opts);
    }, opts);
    return { ...draftResp, idempotent_replay: false };
  }

  let simOut;
  try {
    simOut = await executeWithL0Retry(
      () => simulateFlowSubmit({ fault: effectiveFault, idempotencyKey, pipelineId, shots, estCredits }),
      { idempotent: true, maxRetries: effectiveFault === "flaky" ? 1 : 0, baseDelayMs: 25 }
    );
  } catch (err) {
    await withStateLock(async () => {
      const state = await loadState(opts);
      const dc = ensureDemoControl(state);
      if (dc.reservations[resId]) { dc.reservations[resId].status = "released"; dc.reservations[resId].releasedAt = new Date().toISOString(); }
      if (dc.idempotency[idempotencyKey]) { dc.idempotency[idempotencyKey].status = "failed"; dc.idempotency[idempotencyKey].updatedAt = new Date().toISOString(); }
      const prev = dc.circuits[pipelineId] || { failures: 0, openUntilMs: 0 };
      const failures = prev.failures + 1;
      dc.circuits[pipelineId] = { failures, openUntilMs: failures >= CIRCUIT_FAIL_THRESHOLD ? Date.now() + CIRCUIT_OPEN_MS : 0, lastError: err.message };
      appendAuditEntry(dc, { action: "TCC_RELEASE", pipelineId, idempotencyKey, resId, amount: estCredits, reason: err.message });
      await saveState(state, opts);
    }, opts);
    throw err;
  }

  return withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);
    const prevBal = getLedgerBalance(state);
    const newRemaining = Math.max(0, prevBal - estCredits);
    const nowIso = new Date().toISOString();
    if (state.quota.flow_credits.length === 0) {
      state.quota.flow_credits.push({ timestamp: nowIso, remaining: prevBal, total: prevBal, note: "Sandbox initial balance", source: "cost-guard" });
    }
    state.quota.flow_credits.push({
      timestamp: nowIso, remaining: newRemaining, total: state.quota.flow_credits[0]?.total ?? prevBal,
      note: `Flow submit (${pipelineId}, key=${idempotencyKey})`, source: "cost-guard-tcc",
    });
    if (dc.reservations[resId]) { dc.reservations[resId].status = "committed"; dc.reservations[resId].committedAt = nowIso; }
    dc.circuits[pipelineId] = { failures: 0, openUntilMs: 0, lastError: null };

    const response = {
      ok: true, degraded: false, is_simulated: true, label: simOut.label,
      idempotencyKey, idempotent_replay: false, tccStatus: "committed", reservationId: resId,
      creditsCharged: estCredits, previousBalance: prevBal, remainingBalance: newRemaining, upstream: simOut,
    };
    dc.idempotency[idempotencyKey] = {
      key: idempotencyKey, payloadHash, status: "completed",
      attempts: dc.idempotency[idempotencyKey]?.attempts || 1,
      resId, createdAtMs: nowMs, updatedAt: nowIso, response,
    };
    appendAuditEntry(dc, { action: "TCC_COMMIT", pipelineId, idempotencyKey, resId, amount: estCredits, remainingBalance: newRemaining });
    await saveState(state, opts);
    return response;
  }, opts);
}

export async function submitWithCostGuard(params = {}) {
  const { dataDir, idempotencyKey, prompt = "", confirmed = false, fault = "none" } = params;
  if (!idempotencyKey || typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
    throw makeHttpError(400, "Idempotency-Key header or body.idempotencyKey is required", {
      code: "MISSING_IDEMPOTENCY_KEY", faultClass: "U1_INPUT",
    });
  }
  const key = idempotencyKey.trim();
  const validated = validateSubmitInputs(params);
  const payloadHash = computePayloadHash({ ...validated, prompt: String(prompt) });

  const existing = inFlightByKey.get(key);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      throw makeHttpError(422, `Idempotency-Key "${key}" already in-flight with a different payload`, {
        code: "IDEMPOTENCY_CONFLICT", faultClass: "U1_INPUT",
      });
    }
    const res = await existing.promise;
    return { ...res, idempotent_replay: true };
  }

  const promise = runFlowSubmitCore({
    dataDir, idempotencyKey: key, payloadHash, ...validated,
    prompt: String(prompt), confirmed: Boolean(confirmed), fault,
  });
  inFlightByKey.set(key, { promise, payloadHash });
  try { return await promise; } finally { inFlightByKey.delete(key); }
}
