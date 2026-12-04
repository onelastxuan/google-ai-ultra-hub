import { $, api, esc, logTrace, showToast } from "./api.js";
import { loadFlowControl, wireChaosPanel } from "./chaos-panel.js";

const state = { tools: [], prompts: [], activeTool: null, lastPrompt: "" };

async function loadHealth() {
  const pill = $("mcpStatusPill");
  try {
    const h = await api("/api/health");
    const healTag = h.restartCount > 0 ? ` · healed x${h.restartCount}` : "";
    pill.textContent = `MCP stdio Ready (PID ${h.mcpPid}${healTag})`;
    pill.className = "pill pill-ok";
    $("toolsCountPill").textContent = `Tools: ${h.toolsCount} | RPCs: ${h.rpcCount}`;
    $("sandboxPill").textContent = `Sandbox: ${h.stateDir}`;
    $("sandboxPill").title = h.stateDir;
    if (Array.isArray(h.recentFrames) && h.recentFrames.length > 0 && $("rpcFramesBox")) {
      $("rpcFramesBox").textContent = h.recentFrames
        .slice(0, 8)
        .map((f) => `#${f.rpcId} ${f.method}${f.toolName ? `(${f.toolName})` : ""} ${f.durationMs}ms ${f.ok ? "OK" : `ERR(${f.errorCode})`}`)
        .join(" | ");
    }
  } catch (err) {
    pill.textContent = `MCP 503: ${err.message}`;
    pill.className = "pill pill-err";
  }
}

function selectTool(tool) {
  state.activeTool = tool.name;
  $("selectedToolName").textContent = tool.name;
  $("selectedToolDesc").textContent = tool.description || "";
  $("toolSchemaBox").textContent = JSON.stringify(tool.inputSchema || {}, null, 2);
  for (const btn of $("toolList").querySelectorAll(".tool-item")) {
    btn.classList.toggle("active", btn.dataset.name === tool.name);
  }
}

async function loadTools() {
  const data = await api("/api/tools");
  state.tools = data.tools || [];
  const list = $("toolList");
  list.innerHTML = "";
  for (const tool of state.tools) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tool-item";
    btn.dataset.name = tool.name;
    btn.textContent = tool.name;
    btn.addEventListener("click", () => selectTool(tool));
    list.appendChild(btn);
  }
  if (state.tools.length > 0) {
    selectTool(state.tools.find((t) => t.name === state.activeTool) || state.tools[0]);
  }
  logTrace("tools/list", { count: state.tools.length, transport: data.transport });
}

function renderCategories() {
  const mode = $("promptMode").value;
  const sel = $("promptCategory");
  const filtered = mode ? state.prompts.filter((p) => p.mode === mode) : state.prompts;
  sel.innerHTML = '<option value="">Auto-match by Query (智能匹配)</option>';
  for (const item of filtered) {
    const opt = document.createElement("option");
    opt.value = item.category;
    opt.textContent = `[${item.mode}] ${item.category} — ${item.titleZh || item.title}`;
    sel.appendChild(opt);
  }
}

async function loadPrompts() {
  const data = await api("/api/prompts");
  state.prompts = data.prompts || [];
  renderCategories();
}

async function handlePromptFill(e) {
  if (e) e.preventDefault();
  let slots;
  const rawSlots = $("promptSlots").value.trim();
  if (rawSlots) {
    try {
      slots = JSON.parse(rawSlots);
    } catch {
      showToast("Invalid JSON in Slot Overrides", "err");
      return;
    }
  }
  const payload = {
    mode: $("promptMode").value || undefined,
    category: $("promptCategory").value || undefined,
    query: $("promptQuery").value.trim() || undefined,
    aspectRatio: $("promptAspect").value || undefined,
    slots,
  };
  const out = await api("/api/prompt-fill", { method: "POST", body: JSON.stringify(payload) });
  state.lastPrompt = out.filledPrompt || "";
  $("promptMeta").innerHTML = `
    <span class="badge">${esc(out.matched?.id)}</span>
    <span class="badge">${esc(out.recommendedSettings?.flowMode)} ${esc(out.recommendedSettings?.aspectRatio)}</span>
    <span class="badge">${esc(out.matched?.titleZh || out.matched?.title)}</span>
  `;
  $("promptOutput").textContent = out.filledPrompt || "";
  logTrace("ultra_prompt_fill", { matched: out.matched?.id, settings: out.recommendedSettings });
  await loadHealth();
}

async function updateStep(pipelineId, stepName, status) {
  const extra = status === "failed"
    ? { error: "Simulated timeout in Playground" }
    : status === "completed"
      ? { artifact: `sandbox/${pipelineId}_${stepName}.out` }
      : {};
  const res = await api("/api/pipeline", {
    method: "POST",
    body: JSON.stringify({ pipelineId, stepName, status, ...extra }),
  });
  logTrace("ultra_pipeline_update", { pipelineId, stepName, status, retries: res.pipeline?.retries });
  await loadPipelines();
  await loadHealth();
}

async function loadPipelines() {
  const data = await api("/api/pipeline?limit=30");
  const container = $("pipelineList");
  const showStress = Boolean($("showStressPipelines")?.checked);
  const items = (data.pipelines || []).filter((p) => showStress || !String(p.id).startsWith("stress_"));
  if (items.length === 0) {
    container.innerHTML = '<div class="muted">No pipelines yet. Create one above to test state transitions.</div>';
    return;
  }
  container.innerHTML = "";
  for (const pl of items) {
    const box = document.createElement("div");
    box.className = "pipeline-item";
    const head = document.createElement("div");
    head.className = "pipeline-head";
    head.innerHTML = `
      <div>
        <strong>${esc(pl.title || pl.workflow)}</strong>
        <span class="badge">${esc(pl.workflow)}</span>
        <span class="mono muted">${esc(pl.id)}</span>
      </div>
      <div>
        <span class="badge status-${esc(pl.status)}">${esc(pl.status).toUpperCase()}</span>
        <span class="badge">retries: ${esc(pl.retries ?? 0)}</span>
      </div>
    `;
    box.appendChild(head);

    for (const step of pl.steps || []) {
      const row = document.createElement("div");
      row.className = "step-row";
      const info = document.createElement("div");
      const errHtml = step.error ? `<div class="step-err">error: ${esc(step.error)}</div>` : "";
      const artHtml = step.artifacts?.length ? `<div class="step-art">artifacts: ${step.artifacts.map((a) => esc(a)).join(", ")}</div>` : "";
      info.innerHTML = `<code>${esc(step.name)}</code> &middot; <strong class="status-${esc(step.status)}">${esc(step.status)}</strong>${step.retries ? ` (retries:${esc(step.retries)})` : ""}${errHtml}${artHtml}`;
      const btns = document.createElement("div");
      btns.className = "step-btns";

      for (const [label, targetStatus, cls] of [["Run", "running", "btn"], ["Done", "completed", "btn btn-accent"], ["Fail", "failed", "btn btn-danger"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `${cls} btn-sm`;
        b.textContent = label === "Run" && step.status === "failed" ? "Retry" : label;
        b.addEventListener("click", () => updateStep(pl.id, step.name, targetStatus).catch((err) => showToast(err.message, "err")));
        btns.appendChild(b);
      }
      row.appendChild(info);
      row.appendChild(btns);
      box.appendChild(row);
    }
    container.appendChild(box);
  }
}

async function handleCreatePipeline(e) {
  e.preventDefault();
  const workflow = $("pipelineWorkflow").value;
  const title = $("pipelineTitle").value.trim() || `${workflow} demo`;
  const res = await api("/api/pipeline", { method: "POST", body: JSON.stringify({ workflow, title }) });
  logTrace("ultra_pipeline_create", { id: res.pipeline?.id, workflow });
  $("pipelineTitle").value = "";
  await loadPipelines();
  await loadHealth();
}

function renderQuota(summary) {
  const kind = $("quotaKind").value;
  const s = summary?.[kind] || {};
  const burnStr = s.burnRatePerHour !== null && s.burnRatePerHour !== undefined
    ? `${esc(s.burnRatePerHour)}/h (short window)`
    : "N/A";
  $("quotaKpis").innerHTML = `
    <div class="kpi"><div class="kpi-label">Snapshots</div><div class="kpi-val">${esc(s.count ?? 0)}</div></div>
    <div class="kpi"><div class="kpi-label">Latest Remaining</div><div class="kpi-val">${esc(s.latestRemaining ?? "N/A")}</div></div>
    <div class="kpi"><div class="kpi-label">Total Consumed</div><div class="kpi-val">${esc(s.totalConsumed ?? 0)}</div></div>
    <div class="kpi"><div class="kpi-label">Delta / Burn Rate</div><div class="kpi-val">${esc(s.deltaSincePrevious ?? "N/A")} / ${burnStr}</div></div>
  `;
}

async function loadQuota() {
  const data = await api("/api/quota");
  renderQuota(data.summary);
}

async function logQuotaPoint(remaining, note) {
  const kind = $("quotaKind").value;
  const total = $("quotaTotal").value !== "" ? Number($("quotaTotal").value) : undefined;
  const data = await api("/api/quota", { method: "POST", body: JSON.stringify({ kind, remaining: Number(remaining), total, note }) });
  renderQuota(data.summary);
  logTrace("ultra_quota_log", { kind, remaining, summary: data.summary?.[kind] });
  await Promise.all([loadHealth(), loadFlowControl()]);
}

async function runStressTest() {
  const btn = $("runStressBtn");
  btn.disabled = true;
  $("stressResult").textContent = "Running multi-process writers against isolated stress-sandbox state.json.lock...";
  try {
    const count = Number($("stressCount").value);
    const r = await api("/api/stress-lock", { method: "POST", body: JSON.stringify({ count }) });
    const errHtml = r.errors?.length ? `<div class="step-err">${r.errors.map((e) => esc(e)).join("; ")}</div>` : "";
    $("stressResult").innerHTML = `
      <div><strong class="${r.ok ? "status-completed" : "status-failed"}">${r.ok ? "PASS: Zero Lost Writes & Zero JSON Corruption" : "CHECK ERRORS"}</strong></div>
      <div class="stress-grid">
        <div class="kpi"><div class="kpi-label">Pipelines</div><div class="kpi-val">${esc(r.verifiedPipelines)}/${esc(r.count)}</div></div>
        <div class="kpi"><div class="kpi-label">Quota Writes</div><div class="kpi-val">${esc(r.verifiedQuotaWrites)}/${esc(r.expectedQuotaWrites)}</div></div>
        <div class="kpi"><div class="kpi-label">EEXIST Retries</div><div class="kpi-val">${esc(r.eexistLockRetries)}</div></div>
        <div class="kpi"><div class="kpi-label">OS Writers / Time</div><div class="kpi-val">${esc(r.writers?.processCount)} procs · ${esc(r.durationMs)}ms</div></div>
      </div>
      <div class="muted mono" style="margin-top:6px;">PIDs: parent=${esc(r.writers?.httpParentPid)}, mcp=${esc(r.writers?.mcpChildPid)}, workers=[${(r.writers?.workerPids || []).map((p) => esc(p)).join(",")}] · Lock=${r.lockCleaned ? "CLEAN" : "HELD"}</div>
      ${errHtml}
    `;
    logTrace("stress-lock", { batchId: r.batchId, writers: r.writers, eexistLockRetries: r.eexistLockRetries, durationMs: r.durationMs });
    await loadHealth();
  } catch (err) {
    $("stressResult").innerHTML = `<div class="step-err">${esc(err.message)}</div>`;
    showToast(err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

async function boot() {
  await Promise.all([loadHealth(), loadTools(), loadPrompts(), loadPipelines(), loadQuota(), loadFlowControl()]);
}
window.__ultraRefreshAll = boot;

$("promptMode").addEventListener("change", renderCategories);
$("promptQuery").addEventListener("input", () => { if ($("promptQuery").value.trim()) $("promptCategory").value = ""; });
$("promptForm").addEventListener("submit", (e) => handlePromptFill(e).catch((err) => showToast(err.message, "err")));
$("copyPromptBtn").addEventListener("click", async () => {
  if (!state.lastPrompt || !navigator.clipboard) return;
  await navigator.clipboard.writeText(state.lastPrompt);
  const btn = $("copyPromptBtn");
  btn.textContent = "Copied!";
  setTimeout(() => { btn.textContent = "Copy Prompt"; }, 1500);
});
$("pipelineForm").addEventListener("submit", (e) => handleCreatePipeline(e).catch((err) => showToast(err.message, "err")));
$("showStressPipelines")?.addEventListener("change", () => loadPipelines().catch((e) => showToast(e.message, "err")));
$("quotaKind").addEventListener("change", () => loadQuota().catch((e) => showToast(e.message, "err")));
$("quotaForm").addEventListener("submit", (e) => { e.preventDefault(); logQuotaPoint($("quotaRemaining").value, $("quotaNote").value).catch((err) => showToast(err.message, "err")); });
$("quotaSeedBtn").addEventListener("click", () => {
  const nextVal = Math.max(0, Number($("quotaRemaining").value || 1000) - 150);
  $("quotaRemaining").value = String(nextVal);
  logQuotaPoint(nextVal, "Simulated Veo 16:9 burn").catch((err) => showToast(err.message, "err"));
});
$("runStressBtn").addEventListener("click", () => runStressTest());
$("reloadToolsBtn").addEventListener("click", () => loadTools().catch((e) => showToast(e.message, "err")));
$("refreshAllBtn").addEventListener("click", () => boot().catch((e) => showToast(e.message, "err")));
$("clearTraceBtn").addEventListener("click", () => { $("traceLog").textContent = ""; });

wireChaosPanel({ onPromptFill: () => handlePromptFill(), onRunStress: () => runStressTest(), onRefreshAll: () => boot() });
boot().catch((err) => { logTrace("boot_error", err.message); showToast(err.message, "err"); });
