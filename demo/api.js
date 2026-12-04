export const $ = (id) => document.getElementById(id);

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

export function showToast(message, variant = "info") {
  const container = $("toastContainer");
  if (!container) return;
  const item = document.createElement("div");
  item.className = `toast toast-${variant}`;
  item.textContent = String(message || "");
  container.prepend(item);
  setTimeout(() => {
    item.remove();
  }, 4500);
}

export function formatApiError(json, status) {
  if (json && typeof json.error === "object" && json.error !== null) {
    const code = json.error.fault_class || json.error.code || `HTTP ${status}`;
    return `[${code}] ${json.error.message || `HTTP ${status}`}`;
  }
  if (json && typeof json.error === "string") {
    return json.error;
  }
  return `HTTP ${status}`;
}

export function logTrace(label, data) {
  const box = $("traceLog");
  if (!box) return;
  const stamp = new Date().toLocaleTimeString("en-GB", { hour12: false });
  const text = typeof data === "string" ? data : JSON.stringify(data);
  const line = `[${stamp}] ${label}: ${text}\n`;
  box.textContent = (line + box.textContent).slice(0, 12000);
}

export async function api(url, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  const res = await fetch(url, { ...opts, headers });
  let json = null;
  try {
    json = await res.json();
  } catch {
    throw new Error(`HTTP ${res.status} (non-JSON response)`);
  }
  if (!res.ok || json.ok === false) {
    const msg = formatApiError(json, res.status);
    const err = new Error(msg);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}
