import crypto from "node:crypto";

export const FAULT_POLICY_TABLE = Object.freeze({
  U1_INPUT: Object.freeze({
    fault_class: "U1_INPUT",
    httpStatus: 400,
    degrade_level: "NONE",
    retryable: false,
    description: "Invalid input, schema/validation error, or missing target resource",
  }),
  U2_POLICY: Object.freeze({
    fault_class: "U2_POLICY",
    httpStatus: 403,
    degrade_level: "NONE",
    retryable: false,
    description: "Security/policy violation (tool allowlist, Host/Origin/CSRF, or body limit)",
  }),
  U3_TRANSPORT: Object.freeze({
    fault_class: "U3_TRANSPORT",
    httpStatus: 503,
    degrade_level: "L1",
    retryable: true,
    description: "MCP stdio child transport broken or circuit open (L1 self-heal restart)",
  }),
  U4_UPSTREAM: Object.freeze({
    fault_class: "U4_UPSTREAM",
    httpStatus: 200,
    degrade_level: "L2",
    retryable: false,
    description: "Chrome Live / upstream disconnected (L2 draft queue; manual confirm required)",
  }),
  U5_BUDGET: Object.freeze({
    fault_class: "U5_BUDGET",
    httpStatus: 402,
    degrade_level: "L3",
    retryable: false,
    description: "Credits budget exceeded or pipeline circuit breaker open (L3 refuse)",
  }),
  U6_TIMEOUT: Object.freeze({
    fault_class: "U6_TIMEOUT",
    httpStatus: 504,
    degrade_level: "L0",
    retryable: true,
    description: "Upstream or RPC timeout (L0 jittered retry allowed ONLY for idempotent ops)",
  }),
});

/**
 * Deterministic rule-based fault classifier (table-driven, zero LLM guesswork).
 */
export function classifyFault(errOrSignal) {
  if (!errOrSignal) {
    return { ...FAULT_POLICY_TABLE.U3_TRANSPORT, code: "INTERNAL_ERROR" };
  }

  const explicit = errOrSignal.faultClass || errOrSignal.fault_class;
  if (explicit && Object.hasOwn(FAULT_POLICY_TABLE, explicit)) {
    const base = FAULT_POLICY_TABLE[explicit];
    return {
      ...base,
      httpStatus: errOrSignal.statusCode || base.httpStatus,
      retryable:
        typeof errOrSignal.retryable === "boolean"
          ? errOrSignal.retryable
          : base.retryable,
      code: errOrSignal.code || explicit,
    };
  }

  const status = errOrSignal.statusCode;
  const code = String(errOrSignal.code || "");
  const rpcCode = errOrSignal.rpcCode;
  const msg = String(errOrSignal.message || errOrSignal || "");

  if (status === 415 || status === 413 || status === 403 || code === "TOOL_FORBIDDEN" || code === "HOST_REJECTED" || code === "ORIGIN_REJECTED" || code === "UNSUPPORTED_MEDIA_TYPE" || code === "PAYLOAD_TOO_LARGE") {
    return { ...FAULT_POLICY_TABLE.U2_POLICY, httpStatus: status || 403, code: code || "POLICY_DENIED" };
  }

  if (code === "CHROME_DISCONNECTED" || code === "UPSTREAM_DISCONNECTED" || /chrome.?disconnect|cdp.?disconnect/i.test(msg)) {
    return { ...FAULT_POLICY_TABLE.U4_UPSTREAM, httpStatus: status || 503, code: code || "CHROME_DISCONNECTED" };
  }

  if (status === 402 || status === 409 || code === "INSUFFICIENT_CREDITS" || code === "CREDIT_CAP_EXCEEDED" || code === "PIPELINE_CIRCUIT_OPEN" || code === "DUPLICATE_PIPELINE") {
    return { ...FAULT_POLICY_TABLE.U5_BUDGET, httpStatus: status || (code === "PIPELINE_CIRCUIT_OPEN" ? 409 : 402), code: code || "BUDGET_OR_CONFLICT" };
  }

  if (status === 504 || code === "ETIMEDOUT" || code === "RPC_TIMEOUT" || code === "UPSTREAM_TIMEOUT" || /timeout/i.test(msg)) {
    const idempotent = Boolean(errOrSignal.idempotent);
    return {
      ...FAULT_POLICY_TABLE.U6_TIMEOUT,
      httpStatus: 504,
      retryable: idempotent,
      code: code || "UPSTREAM_TIMEOUT",
    };
  }

  if (
    status === 503 ||
    rpcCode === -32700 ||
    code === "EPIPE" ||
    code === "ERR_STREAM_DESTROYED" ||
    code === "MCP_CIRCUIT_OPEN" ||
    code === "MCP_UNAVAILABLE" ||
    /exited unexpectedly|stream was destroyed|circuit open|not ready/i.test(msg)
  ) {
    const isCircuitOpen = code === "MCP_CIRCUIT_OPEN";
    return {
      ...FAULT_POLICY_TABLE.U3_TRANSPORT,
      httpStatus: 503,
      retryable: !isCircuitOpen,
      code: code || "MCP_TRANSPORT_ERROR",
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422 ||
    rpcCode === -32602 ||
    rpcCode === -32600 ||
    code === "UNKNOWN_TOOL" ||
    code === "IDEMPOTENCY_CONFLICT" ||
    /Invalid|required|must be|not found|Unknown tool|Invalid JSON|Unsupported/i.test(msg)
  ) {
    return {
      ...FAULT_POLICY_TABLE.U1_INPUT,
      httpStatus: status || (code === "UNKNOWN_TOOL" ? 404 : 400),
      code: code || "INVALID_INPUT",
    };
  }

  return {
    ...FAULT_POLICY_TABLE.U3_TRANSPORT,
    httpStatus: status || 500,
    retryable: false,
    code: code || "INTERNAL_ERROR",
  };
}

export function newRequestId() {
  return `req_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

/**
 * Gate-0 G-1 unified error envelope:
 * { ok: false, error: { code, fault_class, degrade_level, retryable, message, request_id, audit_id? } }
 */
export function buildErrorEnvelope(err, requestId = newRequestId(), auditId = null) {
  const classified = classifyFault(err);
  const message = err instanceof Error ? err.message : String(err || "Unknown error");
  const errorObj = {
    code: classified.code,
    fault_class: classified.fault_class,
    degrade_level: classified.degrade_level,
    retryable: classified.retryable,
    message,
    request_id: requestId,
  };
  if (auditId || err?.auditId) {
    errorObj.audit_id = auditId || err.auditId;
  }
  return {
    httpStatus: classified.httpStatus,
    body: {
      ok: false,
      error: errorObj,
    },
  };
}
