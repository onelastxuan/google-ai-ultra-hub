import crypto from "node:crypto";
import { loadState } from "../mcp-server/lib/store.mjs";
import { ensureDemoControl } from "./degrade.mjs";
import { makeHttpError } from "./http-utils.mjs";

export const DEFAULT_SANDBOX_CREDITS = 1000;
export const DEFAULT_UNIT_CREDITS = 48;
export const HIGH_BURN_CONFIRM_RATIO = 0.25;

export function getLedgerBalance(state) {
  const series = state.quota?.flow_credits || [];
  if (series.length === 0) return DEFAULT_SANDBOX_CREDITS;
  return series[series.length - 1].remaining;
}

export function getActiveReservedTotal(dc) {
  let total = 0;
  for (const res of Object.values(dc.reservations || {})) {
    if (res && res.status === "reserved") total += Number(res.amount || 0);
  }
  return total;
}

export function computePayloadHash({ pipelineId, shots, unitCredits, prompt }) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ pipelineId, shots, unitCredits, prompt }))
    .digest("hex");
}

export function validateSubmitInputs({ pipelineId, shots, unitCredits }) {
  const safePipelineId = typeof pipelineId === "string" && pipelineId.trim() ? pipelineId.trim() : "flow_default";
  const safeShots = shots === undefined ? 1 : Number(shots);
  const safeUnit = unitCredits === undefined ? DEFAULT_UNIT_CREDITS : Number(unitCredits);
  if (!Number.isInteger(safeShots) || safeShots < 1 || safeShots > 20) {
    throw makeHttpError(400, "shots must be an integer between 1 and 20", { code: "INVALID_SHOTS", faultClass: "U1_INPUT" });
  }
  if (!Number.isFinite(safeUnit) || safeUnit <= 0 || safeUnit > 500) {
    throw makeHttpError(400, "unitCredits must be a positive number <= 500", { code: "INVALID_UNIT_CREDITS", faultClass: "U1_INPUT" });
  }
  return { pipelineId: safePipelineId, shots: safeShots, unitCredits: safeUnit, estCredits: safeShots * safeUnit };
}

export async function getFlowControlState(dataDir) {
  const state = await loadState({ dataDir });
  const dc = ensureDemoControl(state);
  const ledgerBalance = getLedgerBalance(state);
  const reserved = getActiveReservedTotal(dc);
  return {
    ok: true,
    is_simulated: true,
    label: "模拟上游控制面 (TCC + 幂等账本)",
    ledgerBalance,
    reserved,
    available: Math.max(0, ledgerBalance - reserved),
    chaos: dc.chaos,
    circuits: dc.circuits,
    idempotencyCount: Object.keys(dc.idempotency).length,
    pendingSubmissions: dc.pendingSubmissions,
    recentReservations: Object.values(dc.reservations).slice(-12).reverse(),
    auditLedger: dc.auditLedger.slice(0, 20),
  };
}

export async function dryRunFlowSubmit(dataDir, rawParams = {}) {
  const { pipelineId, shots, unitCredits, estCredits } = validateSubmitInputs(rawParams);
  const state = await loadState({ dataDir });
  const dc = ensureDemoControl(state);
  const ledgerBalance = getLedgerBalance(state);
  const reserved = getActiveReservedTotal(dc);
  const available = Math.max(0, ledgerBalance - reserved);
  const circuit = dc.circuits[pipelineId];
  const circuitOpen = Boolean(circuit && circuit.openUntilMs > Date.now());
  const effectiveAvailable = dc.chaos.insufficientCredits ? 0 : available;

  let decision = "allow";
  let reason = "Within credit budget and circuit closed";
  if (circuitOpen) {
    decision = "deny";
    reason = `Circuit open for ${pipelineId} until ${new Date(circuit.openUntilMs).toISOString()}`;
  } else if (estCredits > effectiveAvailable) {
    decision = "deny";
    reason = `Estimated ${estCredits} credits exceeds available ${effectiveAvailable}`;
  } else if (effectiveAvailable > 0 && estCredits / effectiveAvailable > HIGH_BURN_CONFIRM_RATIO) {
    decision = "needs_confirm";
    reason = `Consumes ${Math.round((estCredits / effectiveAvailable) * 100)}% of available balance (>25% threshold)`;
  }

  return {
    ok: true,
    dry_run: true,
    is_simulated: true,
    label: "模拟上游 (Dry-Run 预检)",
    pipelineId,
    shots,
    unitCredits,
    est_credits: estCredits,
    remaining: ledgerBalance,
    reserved,
    available: effectiveAvailable,
    post_balance: Math.max(0, effectiveAvailable - estCredits),
    decision,
    reason,
    circuitOpen,
  };
}
