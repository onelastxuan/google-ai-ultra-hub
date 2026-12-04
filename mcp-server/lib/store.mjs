import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const VALID_PIPELINE_STATES = new Set([
  "pending",
  "running",
  "completed",
  "failed",
]);

export const VALID_QUOTA_KINDS = new Set(["flow_credits", "colab_ccu"]);

const DEFAULT_WORKFLOW_STEPS = {
  whisk_to_flow: ["whisk_remix", "stage_keyframe", "flow_animate", "download_clip"],
  notebooklm_to_colab: ["notebooklm_ingest", "notebooklm_synthesize", "colab_execute", "colab_disconnect"],
  flow_batch: ["check_credits", "generate_clips", "collect_outputs"],
};

export const DEFAULT_LOCK_TIMEOUT_MS = 5000;
export const DEFAULT_STALE_LOCK_MS = 15000;

/**
 * Resolve the persistence directory and state file path.
 * Reads ULTRA_HUB_DATA_DIR (or ULTRA_HUB_STATE_DIR) dynamically so tests and demos can isolate state cleanly.
 */
export function resolveStatePath(options = {}) {
  const dataDir =
    options.dataDir ||
    process.env.ULTRA_HUB_DATA_DIR ||
    process.env.ULTRA_HUB_STATE_DIR ||
    path.join(os.homedir(), ".google-ai-ultra-hub");
  const resolvedDir = path.resolve(dataDir);
  return {
    dataDir: resolvedDir,
    stateFile: path.join(resolvedDir, "state.json"),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Acquire an exclusive multi-process lockfile at `<dataDir>/state.json.lock`,
 * run `fn`, and always release the lockfile in `finally`.
 * Recovers stale locks older than `staleLockMs` (default 15000ms) and retries
 * with bounded backoff until `lockTimeoutMs` (default 5000ms).
 */
export async function withStateLock(fn, options = {}) {
  if (typeof fn !== "function") {
    throw new TypeError("withStateLock requires a callback function");
  }

  const { dataDir } = resolveStatePath(options);
  const lockPath = path.join(dataDir, "state.json.lock");
  const staleLockMs =
    typeof options.staleLockMs === "number" &&
    Number.isFinite(options.staleLockMs) &&
    options.staleLockMs >= 0
      ? options.staleLockMs
      : DEFAULT_STALE_LOCK_MS;
  const lockTimeoutMs =
    typeof options.lockTimeoutMs === "number" &&
    Number.isFinite(options.lockTimeoutMs) &&
    options.lockTimeoutMs >= 0
      ? options.lockTimeoutMs
      : DEFAULT_LOCK_TIMEOUT_MS;

  await fs.mkdir(dataDir, { recursive: true });
  const deadline = Date.now() + lockTimeoutMs;
  let attempt = 0;

  while (true) {
    let handle;
    try {
      handle = await fs.open(lockPath, "wx");
    } catch (err) {
      if (!err || (err.code !== "EEXIST" && err.code !== "EPERM")) {
        throw err;
      }
      if (options.metrics) {
        options.metrics.eexistRetries = (options.metrics.eexistRetries || 0) + 1;
      }

      let isStale = false;
      try {
        const stat = await fs.stat(lockPath);
        let ageMs = Date.now() - stat.mtimeMs;
        try {
          const raw = await fs.readFile(lockPath, "utf8");
          if (raw.trim()) {
            const parsed = JSON.parse(raw);
            const createdMs = Date.parse(parsed?.createdAt);
            if (Number.isFinite(createdMs)) {
              ageMs = Date.now() - createdMs;
            }
          }
        } catch {
          // Lockfile may be mid-write or corrupted; fall back to stat.mtimeMs.
        }
        if (ageMs > staleLockMs) {
          isStale = true;
        }
      } catch (statErr) {
        if (statErr && statErr.code === "ENOENT") {
          continue;
        }
      }

      if (isStale) {
        await fs.rm(lockPath, { force: true }).catch(() => {});
        continue;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `Timed out after ${lockTimeoutMs}ms waiting for state lock at ${lockPath}`
        );
      }

      const backoff = Math.min(50, 10 + attempt * 5) + Math.floor(Math.random() * 10);
      attempt += 1;
      await sleep(Math.min(remaining, Math.max(1, backoff)));
      continue;
    }

    const lockToken = crypto.randomBytes(8).toString("hex");
    try {
      try {
        const payload = JSON.stringify({
          pid: process.pid,
          token: lockToken,
          createdAt: new Date().toISOString(),
        });
        await handle.writeFile(`${payload}\n`, "utf8");
      } finally {
        await handle.close().catch(() => {});
      }
      return await fn();
    } finally {
      try {
        const currentRaw = await fs.readFile(lockPath, "utf8");
        const trimmed = currentRaw.trim();
        if (!trimmed) {
          await fs.rm(lockPath, { force: true }).catch(() => {});
        } else {
          const parsedLock = JSON.parse(trimmed);
          if (parsedLock?.token === lockToken) {
            await fs.rm(lockPath, { force: true }).catch(() => {});
          }
        }
      } catch {
        // Ignore ENOENT or another process's concurrent replacement.
      }
    }
  }
}

function createEmptyState() {
  return {
    version: 1,
    pipelines: {},
    quota: {
      flow_credits: [],
      colab_ccu: [],
    },
    familyUsage: [],
  };
}

function normalizeState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== "object") {
    return base;
  }
  if (raw.pipelines && typeof raw.pipelines === "object" && !Array.isArray(raw.pipelines)) {
    base.pipelines = raw.pipelines;
  }
  if (raw.quota && typeof raw.quota === "object") {
    for (const kind of VALID_QUOTA_KINDS) {
      if (Array.isArray(raw.quota[kind])) {
        base.quota[kind] = raw.quota[kind];
      }
    }
  }
  if (Array.isArray(raw.familyUsage)) {
    base.familyUsage = raw.familyUsage;
  }
  if (raw.demoControl && typeof raw.demoControl === "object" && !Array.isArray(raw.demoControl)) {
    base.demoControl = raw.demoControl;
  }
  return base;
}

export async function loadState(options = {}) {
  const { stateFile } = resolveStatePath(options);
  try {
    const content = await fs.readFile(stateFile, "utf8");
    return normalizeState(JSON.parse(content));
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return createEmptyState();
    }
    throw err;
  }
}

/**
 * Atomically persist state.json via temp file + rename in the same directory.
 */
export async function saveState(state, options = {}) {
  const { dataDir, stateFile } = resolveStatePath(options);
  await fs.mkdir(dataDir, { recursive: true });
  const tempFile = path.join(
    dataDir,
    `state.json.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`
  );
  const payload = JSON.stringify(normalizeState(state), null, 2) + "\n";
  await fs.writeFile(tempFile, payload, "utf8");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fs.rename(tempFile, stateFile);
      return stateFile;
    } catch (err) {
      if ((err?.code === "EPERM" || err?.code === "EBUSY") && attempt < 3) {
        await sleep(15 * (attempt + 1));
        continue;
      }
      await fs.rm(tempFile, { force: true }).catch(() => {});
      throw err;
    }
  }
  return stateFile;
}

function normalizeSteps(steps, workflow, now) {
  const sourceSteps =
    Array.isArray(steps) && steps.length > 0
      ? steps
      : DEFAULT_WORKFLOW_STEPS[workflow] || [];

  return sourceSteps.map((item, idx) => {
    if (typeof item === "string") {
      return {
        name: item,
        status: "pending",
        retries: 0,
        artifacts: [],
        error: null,
        updatedAt: now,
      };
    }
    if (item && typeof item === "object" && typeof item.name === "string") {
      const status = VALID_PIPELINE_STATES.has(item.status) ? item.status : "pending";
      return {
        name: item.name,
        status,
        retries: Number.isInteger(item.retries) && item.retries >= 0 ? item.retries : 0,
        artifacts: Array.isArray(item.artifacts) ? [...item.artifacts] : [],
        error: item.error ?? null,
        updatedAt: item.updatedAt || now,
      };
    }
    throw new Error(`Invalid step definition at index ${idx}`);
  });
}

function derivePipelineStatus(steps, fallbackStatus = "pending") {
  if (!steps || steps.length === 0) {
    return fallbackStatus;
  }
  if (steps.some((s) => s.status === "failed")) {
    return "failed";
  }
  if (steps.some((s) => s.status === "running")) {
    return "running";
  }
  if (steps.every((s) => s.status === "completed")) {
    return "completed";
  }
  if (steps.some((s) => s.status === "completed")) {
    return "running";
  }
  return "pending";
}

function appendUniqueArtifact(list, artifact) {
  if (!artifact) return;
  const serialized = typeof artifact === "string" ? artifact : JSON.stringify(artifact);
  const exists = list.some((item) =>
    (typeof item === "string" ? item : JSON.stringify(item)) === serialized
  );
  if (!exists) {
    list.push(artifact);
  }
}

export async function createPipeline(
  { id, workflow, title, steps, metadata } = {},
  options = {}
) {
  if (!workflow || typeof workflow !== "string" || !workflow.trim()) {
    throw new Error("workflow is required and must be a non-empty string");
  }

  return withStateLock(async () => {
    const state = await loadState(options);
    const now = new Date().toISOString();
    const pipelineId =
      id && typeof id === "string" && id.trim()
        ? id.trim()
        : `pl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;

    if (state.pipelines[pipelineId]) {
      throw new Error(`Pipeline already exists: ${pipelineId}`);
    }

    const normalizedSteps = normalizeSteps(steps, workflow.trim(), now);
    const pipeline = {
      id: pipelineId,
      workflow: workflow.trim(),
      title: title && typeof title === "string" ? title.trim() : workflow.trim(),
      status: derivePipelineStatus(normalizedSteps, "pending"),
      retries: 0,
      steps: normalizedSteps,
      artifacts: [],
      metadata: metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {},
      createdAt: now,
      updatedAt: now,
    };

    state.pipelines[pipelineId] = pipeline;
    await saveState(state, options);
    return pipeline;
  }, options);
}

export async function updatePipelineStep(
  {
    pipelineId,
    stepName,
    stepIndex,
    status,
    artifact,
    error,
    incrementRetry,
    pipelineStatus,
  } = {},
  options = {}
) {
  if (!pipelineId || typeof pipelineId !== "string") {
    throw new Error("pipelineId is required");
  }
  if (!VALID_PIPELINE_STATES.has(status)) {
    throw new Error(
      `Invalid status "${status}". Expected one of: ${Array.from(VALID_PIPELINE_STATES).join(", ")}`
    );
  }
  if (pipelineStatus !== undefined && !VALID_PIPELINE_STATES.has(pipelineStatus)) {
    throw new Error(
      `Invalid pipelineStatus "${pipelineStatus}". Expected one of: ${Array.from(VALID_PIPELINE_STATES).join(", ")}`
    );
  }

  return withStateLock(async () => {
    const state = await loadState(options);
    const pipeline = state.pipelines[pipelineId];
    if (!pipeline) {
      throw new Error(`Pipeline not found: ${pipelineId}`);
    }

    const now = new Date().toISOString();
    let step = null;

    if (Number.isInteger(stepIndex) && stepIndex >= 0 && stepIndex < pipeline.steps.length) {
      step = pipeline.steps[stepIndex];
    } else if (typeof stepName === "string" && stepName.trim()) {
      const targetName = stepName.trim();
      step = pipeline.steps.find((s) => s.name === targetName) || null;
      if (!step) {
        step = {
          name: targetName,
          status: "pending",
          retries: 0,
          artifacts: [],
          error: null,
          updatedAt: now,
        };
        pipeline.steps.push(step);
      }
    } else if (pipelineStatus === undefined) {
      throw new Error("Either stepName or valid stepIndex is required when updating a step");
    }

    if (step) {
      const previousStatus = step.status;
      step.status = status;
      step.updatedAt = now;

      if (error !== undefined && error !== null) {
        step.error = String(error);
      } else if (status === "completed") {
        step.error = null;
      }

      if (artifact !== undefined && artifact !== null) {
        appendUniqueArtifact(step.artifacts, artifact);
        appendUniqueArtifact(pipeline.artifacts, artifact);
      }

      const shouldIncrementRetry =
        typeof incrementRetry === "boolean"
          ? incrementRetry
          : previousStatus === "failed" && status === "running";

      if (shouldIncrementRetry) {
        step.retries = (step.retries || 0) + 1;
        pipeline.retries = (pipeline.retries || 0) + 1;
      }
    } else if (incrementRetry === true) {
      pipeline.retries = (pipeline.retries || 0) + 1;
    }

    pipeline.status = pipelineStatus || derivePipelineStatus(pipeline.steps, status);
    pipeline.updatedAt = now;

    await saveState(state, options);
    return pipeline;
  }, options);
}

export async function getPipeline(pipelineId, options = {}) {
  if (!pipelineId || typeof pipelineId !== "string") {
    throw new Error("pipelineId is required");
  }
  const state = await loadState(options);
  return state.pipelines[pipelineId] || null;
}

export async function listPipelines(
  { status, workflow, limit = 20 } = {},
  options = {}
) {
  const state = await loadState(options);
  let items = Object.values(state.pipelines);

  if (status) {
    if (!VALID_PIPELINE_STATES.has(status)) {
      throw new Error(`Invalid status filter: ${status}`);
    }
    items = items.filter((p) => p.status === status);
  }
  if (workflow) {
    items = items.filter((p) => p.workflow === workflow);
  }

  items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 20;
  return items.slice(0, safeLimit);
}

function summarizeSeries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      count: 0,
      latestRemaining: null,
      latest: null,
      previous: null,
      deltaSincePrevious: null,
      netDelta: null,
      totalConsumed: 0,
      burnRatePerHour: null,
    };
  }

  const latest = entries[entries.length - 1];
  const previous = entries.length >= 2 ? entries[entries.length - 2] : null;
  const first = entries[0];

  const deltaSincePrevious = previous
    ? Number((latest.remaining - previous.remaining).toFixed(4))
    : null;
  const netDelta =
    entries.length >= 2
      ? Number((latest.remaining - first.remaining).toFixed(4))
      : null;

  let totalConsumed = 0;
  for (let i = 1; i < entries.length; i += 1) {
    const diff = entries[i - 1].remaining - entries[i].remaining;
    if (diff > 0) {
      totalConsumed += diff;
    }
  }
  totalConsumed = Number(totalConsumed.toFixed(4));

  let burnRatePerHour = null;
  if (entries.length >= 2) {
    const firstMs = Date.parse(first.timestamp);
    const latestMs = Date.parse(latest.timestamp);
    const elapsedHours = (latestMs - firstMs) / 3600000;
    if (Number.isFinite(elapsedHours) && elapsedHours > 0) {
      burnRatePerHour = Number((totalConsumed / elapsedHours).toFixed(4));
    } else {
      burnRatePerHour = 0;
    }
  }

  return {
    count: entries.length,
    latestRemaining: latest.remaining,
    latest,
    previous,
    deltaSincePrevious,
    netDelta,
    totalConsumed,
    burnRatePerHour,
  };
}

export async function logQuota(
  { kind, remaining, total, note, source, timestamp } = {},
  options = {}
) {
  if (!VALID_QUOTA_KINDS.has(kind)) {
    throw new Error(
      `Invalid quota kind "${kind}". Expected one of: ${Array.from(VALID_QUOTA_KINDS).join(", ")}`
    );
  }
  if (typeof remaining !== "number" || !Number.isFinite(remaining) || remaining < 0) {
    throw new Error("remaining must be a finite non-negative number");
  }
  if (
    total !== undefined &&
    total !== null &&
    (typeof total !== "number" || !Number.isFinite(total) || total < 0)
  ) {
    throw new Error("total must be a finite non-negative number when provided");
  }

  const ts =
    timestamp && Number.isFinite(Date.parse(timestamp))
      ? new Date(timestamp).toISOString()
      : new Date().toISOString();

  return withStateLock(async () => {
    const state = await loadState(options);
    const entry = {
      timestamp: ts,
      remaining,
      total: total ?? null,
      note: note ? String(note) : null,
      source: source ? String(source) : null,
    };

    state.quota[kind].push(entry);
    if (state.quota[kind].length > 500) {
      state.quota[kind] = state.quota[kind].slice(-500);
    }

    await saveState(state, options);
    return {
      [kind]: summarizeSeries(state.quota[kind]),
    };
  }, options);
}

export async function getQuotaSummary({ kind } = {}, options = {}) {
  if (kind !== undefined && kind !== null && !VALID_QUOTA_KINDS.has(kind)) {
    throw new Error(
      `Invalid quota kind "${kind}". Expected one of: ${Array.from(VALID_QUOTA_KINDS).join(", ")}`
    );
  }

  const state = await loadState(options);
  if (kind) {
    return {
      [kind]: summarizeSeries(state.quota[kind]),
    };
  }
  return {
    flow_credits: summarizeSeries(state.quota.flow_credits),
    colab_ccu: summarizeSeries(state.quota.colab_ccu),
  };
}

const MAX_FAMILY_USAGE_SNAPSHOTS = 200;

function validateOptionalNonNegativeNumber(value, fieldName) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${fieldName} must be a finite non-negative number when provided`);
  }
  return value;
}

function normalizeFamilyMember(member, idx) {
  if (!member || typeof member !== "object" || Array.isArray(member)) {
    throw new Error(`members[${idx}] must be an object`);
  }
  const name = typeof member.name === "string" ? member.name.trim() : "";
  if (!name) {
    throw new Error(`members[${idx}].name must be a non-empty string`);
  }
  const email =
    typeof member.email === "string" && member.email.trim() ? member.email.trim() : null;
  const role =
    typeof member.role === "string" && member.role.trim() ? member.role.trim() : null;
  const aiCreditsUsed = validateOptionalNonNegativeNumber(
    member.aiCreditsUsed,
    `members[${idx}].aiCreditsUsed`
  );
  const storageUsedGb = validateOptionalNonNegativeNumber(
    member.storageUsedGb,
    `members[${idx}].storageUsedGb`
  );

  return {
    name,
    email,
    role,
    aiCreditsUsed,
    storageUsedGb,
  };
}

export function summarizeFamilyUsage(snapshots) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    return {
      snapshotCount: 0,
      latestTimestamp: null,
      previousTimestamp: null,
      totals: {
        totalAiCreditsUsed: null,
        totalAiCreditsLimit: null,
        totalStorageUsedGb: null,
        totalStorageLimitGb: null,
      },
      leaderboard: [],
    };
  }

  const latest = snapshots[snapshots.length - 1];
  const previous = snapshots.length >= 2 ? snapshots[snapshots.length - 2] : null;
  const latestMembers = Array.isArray(latest.members) ? latest.members : [];
  const previousMembers = previous && Array.isArray(previous.members) ? previous.members : [];

  const prevByEmail = new Map();
  const prevByName = new Map();
  for (const pm of previousMembers) {
    if (!pm || typeof pm !== "object") continue;
    if (typeof pm.email === "string" && pm.email.trim()) {
      prevByEmail.set(pm.email.trim().toLowerCase(), pm);
    }
    if (typeof pm.name === "string" && pm.name.trim()) {
      prevByName.set(pm.name.trim().toLowerCase(), pm);
    }
  }

  let hasMemberAiCredits = false;
  let sumMemberAiCredits = 0;
  let hasMemberStorage = false;
  let sumMemberStorage = 0;

  for (const m of latestMembers) {
    if (typeof m.aiCreditsUsed === "number" && Number.isFinite(m.aiCreditsUsed)) {
      hasMemberAiCredits = true;
      sumMemberAiCredits += m.aiCreditsUsed;
    }
    if (typeof m.storageUsedGb === "number" && Number.isFinite(m.storageUsedGb)) {
      hasMemberStorage = true;
      sumMemberStorage += m.storageUsedGb;
    }
  }

  const totalAiCreditsUsed =
    typeof latest.totalAiCreditsUsed === "number" && Number.isFinite(latest.totalAiCreditsUsed)
      ? latest.totalAiCreditsUsed
      : hasMemberAiCredits
        ? Number(sumMemberAiCredits.toFixed(4))
        : null;

  const totalStorageUsedGb =
    typeof latest.totalStorageUsedGb === "number" && Number.isFinite(latest.totalStorageUsedGb)
      ? latest.totalStorageUsedGb
      : hasMemberStorage
        ? Number(sumMemberStorage.toFixed(4))
        : null;

  const totalAiCreditsLimit =
    typeof latest.totalAiCreditsLimit === "number" && Number.isFinite(latest.totalAiCreditsLimit)
      ? latest.totalAiCreditsLimit
      : null;

  const totalStorageLimitGb =
    typeof latest.totalStorageLimitGb === "number" && Number.isFinite(latest.totalStorageLimitGb)
      ? latest.totalStorageLimitGb
      : null;

  const aiDenominator =
    typeof totalAiCreditsUsed === "number" && totalAiCreditsUsed > 0
      ? totalAiCreditsUsed
      : sumMemberAiCredits > 0
        ? sumMemberAiCredits
        : null;

  const storageDenominator =
    typeof totalStorageUsedGb === "number" && totalStorageUsedGb > 0
      ? totalStorageUsedGb
      : sumMemberStorage > 0
        ? sumMemberStorage
        : null;

  const leaderboard = latestMembers.map((m) => {
    const emailKey = typeof m.email === "string" && m.email.trim() ? m.email.trim().toLowerCase() : null;
    const nameKey = typeof m.name === "string" && m.name.trim() ? m.name.trim().toLowerCase() : null;
    const prevMember =
      (emailKey ? prevByEmail.get(emailKey) : null) ||
      (nameKey ? prevByName.get(nameKey) : null) ||
      null;

    const aiCreditsUsed =
      typeof m.aiCreditsUsed === "number" && Number.isFinite(m.aiCreditsUsed)
        ? m.aiCreditsUsed
        : null;
    const storageUsedGb =
      typeof m.storageUsedGb === "number" && Number.isFinite(m.storageUsedGb)
        ? m.storageUsedGb
        : null;

    const aiCreditsSharePct =
      aiCreditsUsed !== null
        ? aiDenominator
          ? Number(((aiCreditsUsed / aiDenominator) * 100).toFixed(2))
          : 0
        : null;

    const storageSharePct =
      storageUsedGb !== null
        ? storageDenominator
          ? Number(((storageUsedGb / storageDenominator) * 100).toFixed(2))
          : 0
        : null;

    const aiCreditsDeltaSincePrevious =
      prevMember &&
      aiCreditsUsed !== null &&
      typeof prevMember.aiCreditsUsed === "number" &&
      Number.isFinite(prevMember.aiCreditsUsed)
        ? Number((aiCreditsUsed - prevMember.aiCreditsUsed).toFixed(4))
        : null;

    const storageDeltaSincePrevious =
      prevMember &&
      storageUsedGb !== null &&
      typeof prevMember.storageUsedGb === "number" &&
      Number.isFinite(prevMember.storageUsedGb)
        ? Number((storageUsedGb - prevMember.storageUsedGb).toFixed(4))
        : null;

    return {
      name: m.name,
      email: m.email ?? null,
      role: m.role ?? null,
      aiCreditsUsed,
      aiCreditsSharePct,
      aiCreditsDeltaSincePrevious,
      storageUsedGb,
      storageSharePct,
      storageDeltaSincePrevious,
    };
  });

  leaderboard.sort((a, b) => {
    const aCredits = a.aiCreditsUsed !== null ? a.aiCreditsUsed : -1;
    const bCredits = b.aiCreditsUsed !== null ? b.aiCreditsUsed : -1;
    if (bCredits !== aCredits) {
      return bCredits - aCredits;
    }
    const aStorage = a.storageUsedGb !== null ? a.storageUsedGb : -1;
    const bStorage = b.storageUsedGb !== null ? b.storageUsedGb : -1;
    if (bStorage !== aStorage) {
      return bStorage - aStorage;
    }
    return String(a.name).localeCompare(String(b.name));
  });

  return {
    snapshotCount: snapshots.length,
    latestTimestamp: latest.timestamp ?? null,
    previousTimestamp: previous ? previous.timestamp ?? null : null,
    totals: {
      totalAiCreditsUsed,
      totalAiCreditsLimit,
      totalStorageUsedGb,
      totalStorageLimitGb,
    },
    leaderboard,
  };
}

export async function logFamilyUsage(
  {
    members,
    totalAiCreditsUsed,
    totalAiCreditsLimit,
    totalStorageUsedGb,
    totalStorageLimitGb,
    source,
    note,
    timestamp,
  } = {},
  options = {}
) {
  if (!Array.isArray(members) || members.length === 0) {
    throw new Error("members must be a non-empty array");
  }

  const normalizedMembers = members.map((member, idx) => normalizeFamilyMember(member, idx));
  const validatedTotals = {
    totalAiCreditsUsed: validateOptionalNonNegativeNumber(
      totalAiCreditsUsed,
      "totalAiCreditsUsed"
    ),
    totalAiCreditsLimit: validateOptionalNonNegativeNumber(
      totalAiCreditsLimit,
      "totalAiCreditsLimit"
    ),
    totalStorageUsedGb: validateOptionalNonNegativeNumber(
      totalStorageUsedGb,
      "totalStorageUsedGb"
    ),
    totalStorageLimitGb: validateOptionalNonNegativeNumber(
      totalStorageLimitGb,
      "totalStorageLimitGb"
    ),
  };

  const ts =
    timestamp && Number.isFinite(Date.parse(timestamp))
      ? new Date(timestamp).toISOString()
      : new Date().toISOString();

  return withStateLock(async () => {
    const state = await loadState(options);
    const entry = {
      timestamp: ts,
      members: normalizedMembers,
      ...validatedTotals,
      note: note ? String(note) : null,
      source: source ? String(source) : null,
    };

    state.familyUsage.push(entry);
    if (state.familyUsage.length > MAX_FAMILY_USAGE_SNAPSHOTS) {
      state.familyUsage = state.familyUsage.slice(-MAX_FAMILY_USAGE_SNAPSHOTS);
    }

    await saveState(state, options);
    return summarizeFamilyUsage(state.familyUsage);
  }, options);
}

export async function getFamilyUsageSummary(options = {}) {
  const state = await loadState(options);
  return summarizeFamilyUsage(state.familyUsage);
}
