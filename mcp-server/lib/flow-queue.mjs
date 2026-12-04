import { loadState, saveState, withStateLock } from "./store.mjs";

export const DEFAULT_COOLDOWN_MIN_MS = 25_000;
export const DEFAULT_COOLDOWN_MAX_MS = 70_000;

function resolveTargetStep(pipeline, { stepName, stepIndex }) {
  if (typeof stepName === "string" && stepName.trim()) {
    const target = stepName.trim();
    const found = pipeline.steps.find((s) => s.name === target);
    if (!found) {
      throw new Error(`Step "${target}" not found in pipeline "${pipeline.id}"`);
    }
    return found;
  }
  if (Number.isInteger(stepIndex) && stepIndex >= 0 && stepIndex < pipeline.steps.length) {
    return pipeline.steps[stepIndex];
  }
  throw new Error("Either a valid stepName or stepIndex is required");
}

function pickCooldownMs(minMs, maxMs, randomFn = Math.random) {
  const safeMin = Math.max(0, Number.isFinite(minMs) ? minMs : DEFAULT_COOLDOWN_MIN_MS);
  const safeMax = Math.max(safeMin, Number.isFinite(maxMs) ? maxMs : DEFAULT_COOLDOWN_MAX_MS);
  if (safeMax === safeMin) return safeMin;
  return Math.round(safeMin + randomFn() * (safeMax - safeMin));
}

/**
 * Mark a step as dispatched to Google Flow with a hard credit cap check.
 * Writes `sentToFlow: true` BEFORE waiting for completion so timeouts never
 * trigger blind double-billed retries.
 */
export async function markStepDispatched(
  {
    pipelineId,
    stepName,
    stepIndex,
    estimatedCredits = null,
    maxCredits = null,
    nowMs = Date.now(),
  } = {},
  options = {}
) {
  if (!pipelineId || typeof pipelineId !== "string") {
    throw new Error("pipelineId is required");
  }
  if (
    typeof estimatedCredits === "number" &&
    typeof maxCredits === "number" &&
    estimatedCredits > maxCredits
  ) {
    const err = new Error(
      `CREDIT_CAP_EXCEEDED: estimated ${estimatedCredits} credits exceeds maxCredits ${maxCredits}`
    );
    err.code = "CREDIT_CAP_EXCEEDED";
    throw err;
  }

  return withStateLock(async () => {
    const state = await loadState(options);
    const pipeline = state.pipelines[pipelineId.trim()];
    if (!pipeline) {
      throw new Error(`Pipeline not found: ${pipelineId}`);
    }

    const step = resolveTargetStep(pipeline, { stepName, stepIndex });
    const nowIso = new Date(nowMs).toISOString();

    step.status = "running";
    step.sentToFlow = true;
    step.dispatchedAt = nowIso;
    if (typeof estimatedCredits === "number") {
      step.estimatedCredits = estimatedCredits;
    }
    step.updatedAt = nowIso;

    pipeline.metadata = pipeline.metadata || {};
    pipeline.metadata.lastDispatchedAtMs = nowMs;
    pipeline.metadata.lastDispatchedAt = nowIso;
    pipeline.status = "running";
    pipeline.updatedAt = nowIso;

    await saveState(state, options);
    return {
      pipelineId: pipeline.id,
      step,
      lastDispatchedAt: nowIso,
    };
  }, options);
}

/**
 * Non-idempotent retry gate: blocks automatic retries on `timeout` once a step
 * has already been sent to Flow (`sentToFlow: true`), preventing double Veo billing.
 */
export async function guardStepRetry(
  {
    pipelineId,
    stepName,
    stepIndex,
    reason = "timeout",
    allowForce = false,
  } = {},
  options = {}
) {
  if (!pipelineId || typeof pipelineId !== "string") {
    throw new Error("pipelineId is required");
  }
  const state = await loadState(options);
  const pipeline = state.pipelines[pipelineId.trim()];
  if (!pipeline) {
    throw new Error(`Pipeline not found: ${pipelineId}`);
  }
  const step = resolveTargetStep(pipeline, { stepName, stepIndex });

  if (step.sentToFlow && reason === "timeout" && !allowForce) {
    return {
      allowed: false,
      code: "INDETERMINATE_SENT_TO_FLOW",
      stepName: step.name,
      advice:
        "Request already reached Flow before timing out; inspect the Flow project grid and download existing output instead of re-generating to avoid double credit billing.",
    };
  }

  if (reason === "unusual_activity" && (step.retries || 0) >= 1 && !allowForce) {
    return {
      allowed: false,
      code: "WAF_RETRY_LIMIT_REACHED",
      stepName: step.name,
      advice:
        "Flow refused twice for unusual activity. Pause automation and inspect in a visible Chrome tab.",
    };
  }

  return {
    allowed: true,
    code: "RETRY_SAFE",
    stepName: step.name,
    reason,
    currentRetries: step.retries || 0,
  };
}

/**
 * Return the next pending step in a pipeline if human-like pacing cooldown has elapsed.
 */
export async function getNextReadyStep(
  {
    pipelineId,
    nowMs = Date.now(),
    cooldownMinMs = DEFAULT_COOLDOWN_MIN_MS,
    cooldownMaxMs = DEFAULT_COOLDOWN_MAX_MS,
  } = {},
  options = {}
) {
  if (!pipelineId || typeof pipelineId !== "string") {
    throw new Error("pipelineId is required");
  }
  const state = await loadState(options);
  const pipeline = state.pipelines[pipelineId.trim()];
  if (!pipeline) {
    throw new Error(`Pipeline not found: ${pipelineId}`);
  }

  const nextStep = pipeline.steps.find((s) => s.status === "pending") || null;
  if (!nextStep) {
    return { ready: false, waitMs: 0, step: null, reason: "no_pending_steps" };
  }

  const lastMs = pipeline.metadata?.lastDispatchedAtMs;
  if (typeof lastMs === "number" && Number.isFinite(lastMs)) {
    const requiredGap = pickCooldownMs(cooldownMinMs, cooldownMaxMs);
    const elapsed = nowMs - lastMs;
    const waitMs = Math.max(0, requiredGap - elapsed);
    if (waitMs > 0) {
      return {
        ready: false,
        waitMs,
        step: nextStep,
        reason: `pacing_cooldown_${Math.ceil(waitMs / 1000)}s`,
      };
    }
  }

  return { ready: true, waitMs: 0, step: nextStep, reason: "ready" };
}
