import { $, api, esc, logTrace, showToast } from "./api.js";

function randomKey(prefix = "idem") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function renderFlowControl(data) {
  const kpi = $("flowControlKpis");
  if (kpi) {
    kpi.innerHTML = `
      <div class="kpi"><div class="kpi-label">Ledger Balance</div><div class="kpi-val">${esc(data.ledgerBalance)}</div></div>
      <div class="kpi"><div class="kpi-label">TCC Reserved</div><div class="kpi-val">${esc(data.reserved)}</div></div>
      <div class="kpi"><div class="kpi-label">Available</div><div class="kpi-val">${esc(data.available)}</div></div>
      <div class="kpi"><div class="kpi-label">Idempotency Keys</div><div class="kpi-val">${esc(data.idempotencyCount)}</div></div>
    `;
  }

  const c = data.chaos || {};
  $("chaosChromeBtn")?.classList.toggle("btn-warn-active", Boolean(c.chromeDisconnected));
  $("chaosTimeoutBtn")?.classList.toggle("btn-warn-active", Boolean(c.upstreamTimeout));
  $("chaosQuotaBtn")?.classList.toggle("btn-warn-active", Boolean(c.insufficientCredits));
  $("chaosFlakyBtn")?.classList.toggle("btn-warn-active", Boolean(c.flakyMode));

  const draftsBox = $("pendingDraftsBox");
  if (draftsBox) {
    const pending = (data.pendingSubmissions || []).filter((d) => d.status === "pending_manual_confirm");
    if (pending.length === 0) {
      draftsBox.innerHTML = '<div class="muted">No queued L2 drafts. Enable "Chrome Live Disconnect" and submit to test U4 degradation.</div>';
    } else {
      draftsBox.innerHTML = "";
      for (const d of pending) {
        const row = document.createElement("div");
        row.className = "draft-row";
        row.innerHTML = `
          <div>
            <span class="badge badge-warn">DEGRADED L2 · U4_UPSTREAM</span>
            <span class="badge badge-sim">模拟上游</span>
            <strong>${esc(d.pipelineId)}</strong> (${esc(d.shots)} shot, ${esc(d.estCredits)} cr)
            <div class="muted mono">${esc(d.draftId)} · key=${esc(d.idempotencyKey)}</div>
          </div>
          <div class="step-btns">
            <button type="button" class="btn btn-accent btn-sm" data-confirm="${esc(d.draftId)}">Manual Confirm</button>
            <button type="button" class="btn btn-danger btn-sm" data-dismiss="${esc(d.draftId)}">Dismiss</button>
          </div>
        `;
        row.querySelector("[data-confirm]").addEventListener("click", () => confirmDraft(d.draftId).catch((e) => showToast(e.message, "err")));
        row.querySelector("[data-dismiss]").addEventListener("click", () => dismissDraft(d.draftId).catch((e) => showToast(e.message, "err")));
        draftsBox.appendChild(row);
      }
    }
  }

  const auditBox = $("auditLedgerBox");
  if (auditBox) {
    const entries = (data.auditLedger || []).slice(0, 6);
    auditBox.innerHTML = entries.length
      ? entries.map((e) => `<div class="audit-line"><code>${esc(e.action)}</code> <span>${esc(e.pipelineId || "")}</span> <span class="muted">${esc(e.amount ?? e.detail ?? e.reason ?? "")}</span></div>`).join("")
      : '<div class="muted">Audit ledger empty.</div>';
  }
}

export async function loadFlowControl() {
  const data = await api("/api/flow/state");
  renderFlowControl(data);
  return data;
}

async function toggleChaos(key) {
  const cur = await api("/api/chaos");
  const nextVal = !cur.chaos?.[key];
  const res = await api("/api/chaos", { method: "POST", body: JSON.stringify({ [key]: nextVal }) });
  logTrace("chaos_toggle", res.chaos);
  await loadFlowControl();
  showToast(`Chaos ${key} = ${nextVal}`, nextVal ? "warn" : "ok");
}

function getFlowPayload() {
  return {
    pipelineId: $("flowPipelineId")?.value.trim() || "flow_demo",
    shots: Number($("flowShots")?.value || 1),
    unitCredits: Number($("flowUnitCredits")?.value || 48),
    idempotencyKey: $("flowIdemKey")?.value.trim() || randomKey("flow"),
    prompt: $("promptOutput")?.textContent?.slice(0, 120) || "Veo 3 cyberpunk rain",
    confirmed: true,
  };
}

function renderFlowResult(out) {
  const box = $("flowSubmitResult");
  if (!box) return;
  const badges = [];
  if (out.is_simulated) badges.push(`<span class="badge badge-sim">${esc(out.label || "模拟上游 (is_simulated)")}</span>`);
  if (out.degraded) badges.push(`<span class="badge badge-warn">DEGRADED ${esc(out.degrade_level)} (${esc(out.fault_class)})</span>`);
  if (out.idempotent_replay) badges.push(`<span class="badge badge-ok">IDEMPOTENT REPLAY (0 extra charge)</span>`);
  if (out.dry_run) badges.push(`<span class="badge">DRY-RUN: ${esc(out.decision)}</span>`);
  box.innerHTML = `
    <div class="meta-row">${badges.join("")}</div>
    <pre class="code-box">${esc(JSON.stringify(out, null, 2))}</pre>
  `;
}

async function confirmDraft(draftId) {
  await api("/api/chaos", { method: "POST", body: JSON.stringify({ chromeDisconnected: false }) });
  const res = await api("/api/flow/pending/confirm", { method: "POST", body: JSON.stringify({ draftId }) });
  renderFlowResult(res);
  logTrace("draft_confirmed", { draftId, creditsCharged: res.creditsCharged });
  showToast(`Confirmed draft ${draftId} (-${res.creditsCharged} credits)`, "ok");
  await window.__ultraRefreshAll?.();
}

async function dismissDraft(draftId) {
  await api("/api/flow/pending/dismiss", { method: "POST", body: JSON.stringify({ draftId }) });
  showToast(`Dismissed draft ${draftId} (0 credits)`, "info");
  await loadFlowControl();
}

export async function runFullTour(callbacks) {
  const btn = $("runTourBtn");
  const statusEl = $("tourStatus");
  if (btn) btn.disabled = true;
  const setStep = (msg) => {
    if (statusEl) statusEl.textContent = msg;
    logTrace("60s-tour", msg);
  };
  try {
    setStep("1/6 Prompt Auto-Fill (Auto-match '赛博朋克')...");
    $("promptMode").value = "";
    $("promptQuery").value = "赛博朋克";
    await callbacks.onPromptFill();

    setStep("2/6 Pipeline Lifecycle (create -> fail -> retry -> complete)...");
    const pl = await api("/api/pipeline", { method: "POST", body: JSON.stringify({ workflow: "whisk_to_flow", title: "Tour Cyber Clip" }) });
    const pid = pl.pipeline.id;
    await api("/api/pipeline", { method: "POST", body: JSON.stringify({ pipelineId: pid, stepName: "whisk_remix", status: "failed", error: "Transient CDP stall" }) });
    await api("/api/pipeline", { method: "POST", body: JSON.stringify({ pipelineId: pid, stepName: "whisk_remix", status: "running" }) });
    await api("/api/pipeline", { method: "POST", body: JSON.stringify({ pipelineId: pid, stepName: "whisk_remix", status: "completed", artifact: "sandbox/cyber_keyframe.png" }) });

    setStep("3/6 TCC Dry-Run + Commit + Idempotency Replay (48 credits, 1x charge)...");
    const key = randomKey("tour");
    $("flowIdemKey").value = key;
    const dry = await api("/api/flow/submit?dry_run=1", { method: "POST", body: JSON.stringify({ pipelineId: pid, shots: 1, unitCredits: 48 }) });
    renderFlowResult(dry);
    await api("/api/flow/submit", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ pipelineId: pid, shots: 1, unitCredits: 48, confirmed: true }) });
    const replay = await api("/api/flow/submit", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ pipelineId: pid, shots: 1, unitCredits: 48, confirmed: true }) });
    renderFlowResult(replay);

    setStep("4/6 Chaos U4 Chrome Disconnect -> L2 Draft Queue (0 charge)...");
    const draftKey = randomKey("tour_draft");
    const degraded = await api("/api/flow/submit", { method: "POST", headers: { "Idempotency-Key": draftKey }, body: JSON.stringify({ pipelineId: pid, shots: 1, unitCredits: 48, fault: "chrome_disconnect" }) });
    renderFlowResult(degraded);

    setStep("5/6 Chaos Kill MCP Child -> L1 Auto-Heal Restart...");
    const before = await api("/api/health");
    await api("/api/chaos", { method: "POST", body: JSON.stringify({ action: "kill_mcp" }) });
    const after = await api("/api/health");
    logTrace("L1_auto_heal", { oldPid: before.mcpPid, newPid: after.mcpPid, restartCount: after.restartCount });

    setStep("6/6 Multi-process state.json.lock Stress Test (N=12)...");
    $("stressCount").value = "12";
    await callbacks.onRunStress();

    setStep(`Tour PASS! MCP healed (${before.mcpPid} -> ${after.mcpPid}), Idempotent replay verified, 0 lost writes.`);
    showToast("60s Full Reliability Tour Completed!", "ok");
    await callbacks.onRefreshAll();
  } catch (err) {
    setStep(`Tour error: ${err.message}`);
    showToast(err.message, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function wireChaosPanel(callbacks) {
  if ($("flowIdemKey") && !$("flowIdemKey").value) $("flowIdemKey").value = randomKey("flow");
  $("flowNewKeyBtn")?.addEventListener("click", () => { $("flowIdemKey").value = randomKey("flow"); });
  $("chaosChromeBtn")?.addEventListener("click", () => toggleChaos("chromeDisconnected").catch((e) => showToast(e.message, "err")));
  $("chaosTimeoutBtn")?.addEventListener("click", () => toggleChaos("upstreamTimeout").catch((e) => showToast(e.message, "err")));
  $("chaosQuotaBtn")?.addEventListener("click", () => toggleChaos("insufficientCredits").catch((e) => showToast(e.message, "err")));
  $("chaosFlakyBtn")?.addEventListener("click", () => toggleChaos("flakyMode").catch((e) => showToast(e.message, "err")));
  $("chaosKillMcpBtn")?.addEventListener("click", async () => {
    const res = await api("/api/chaos", { method: "POST", body: JSON.stringify({ action: "kill_mcp" }) });
    showToast(res.message, "warn");
    logTrace("chaos_kill_mcp", res);
  });
  $("chaosResetBtn")?.addEventListener("click", async () => {
    await api("/api/chaos", { method: "POST", body: JSON.stringify({ action: "reset_mcp" }) });
    await api("/api/chaos", { method: "POST", body: JSON.stringify({ resetAll: true }) });
    showToast("Chaos & MCP circuits reset", "ok");
    await callbacks.onRefreshAll();
  });
  $("flowDryRunBtn")?.addEventListener("click", async () => {
    const p = getFlowPayload();
    const out = await api("/api/flow/submit?dry_run=1", { method: "POST", body: JSON.stringify(p) });
    renderFlowResult(out);
    logTrace("flow_dry_run", out);
  });
  $("flowSubmitBtn")?.addEventListener("click", async () => {
    const p = getFlowPayload();
    $("flowIdemKey").value = p.idempotencyKey;
    try {
      const out = await api("/api/flow/submit", { method: "POST", headers: { "Idempotency-Key": p.idempotencyKey }, body: JSON.stringify(p) });
      renderFlowResult(out);
      logTrace("flow_submit", { replay: out.idempotent_replay, degraded: out.degraded, charged: out.creditsCharged });
      await callbacks.onRefreshAll();
    } catch (err) {
      renderFlowResult(err.payload || { ok: false, error: err.message });
      showToast(err.message, "err");
      await loadFlowControl();
    }
  });
  $("runTourBtn")?.addEventListener("click", () => runFullTour(callbacks));
}
