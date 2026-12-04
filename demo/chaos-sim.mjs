import crypto from "node:crypto";
import { loadState, saveState, withStateLock } from "../mcp-server/lib/store.mjs";
import { appendAuditEntry, ensureDemoControl } from "./degrade.mjs";
import { makeHttpError } from "./http-utils.mjs";

const flakyAttemptsByKey = new Map();

export async function getChaosState(dataDir) {
  const state = await loadState({ dataDir });
  return ensureDemoControl(state).chaos;
}

export async function updateChaosState(dataDir, patch = {}) {
  const opts = { dataDir };
  return withStateLock(async () => {
    const state = await loadState(opts);
    const dc = ensureDemoControl(state);
    for (const key of ["chromeDisconnected", "upstreamTimeout", "insufficientCredits", "flakyMode"]) {
      if (typeof patch[key] === "boolean") dc.chaos[key] = patch[key];
    }
    if (patch.resetAll === true) {
      dc.chaos = {
        chromeDisconnected: false,
        upstreamTimeout: false,
        insufficientCredits: false,
        flakyMode: false,
      };
      dc.circuits = {};
    }
    appendAuditEntry(dc, { action: "CHAOS_UPDATED", chaos: { ...dc.chaos } });
    await saveState(state, opts);
    return dc.chaos;
  }, opts);
}

export function resolveEffectiveFault(explicitFault, chaos) {
  if (explicitFault && explicitFault !== "none") return explicitFault;
  if (chaos.insufficientCredits) return "quota";
  if (chaos.chromeDisconnected) return "chrome_disconnect";
  if (chaos.upstreamTimeout) return "timeout";
  if (chaos.flakyMode) return "flaky";
  return "none";
}

export function simulateFlowSubmit({ fault, idempotencyKey, pipelineId, shots, estCredits }) {
  if (fault === "chrome_disconnect") {
    return { status: "chrome_disconnect" };
  }
  if (fault === "timeout") {
    throw makeHttpError(504, "Simulated Flow upstream timeout (no response from Veo endpoint)", {
      code: "UPSTREAM_TIMEOUT",
      faultClass: "U6_TIMEOUT",
      idempotent: true,
    });
  }
  if (fault === "flaky") {
    const count = (flakyAttemptsByKey.get(idempotencyKey) || 0) + 1;
    flakyAttemptsByKey.set(idempotencyKey, count);
    if (count === 1) {
      throw makeHttpError(504, "Simulated transient upstream timeout on attempt #1", {
        code: "UPSTREAM_TIMEOUT",
        faultClass: "U6_TIMEOUT",
        idempotent: true,
      });
    }
  }
  return {
    status: "ok",
    jobId: `sim_flow_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
    is_simulated: true,
    label: "模拟上游 (ultra_flow_submit_sim)",
    pipelineId,
    shots,
    creditsCharged: estCredits,
    submittedAt: new Date().toISOString(),
  };
}
