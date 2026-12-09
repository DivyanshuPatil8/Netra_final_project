const LS_KEY = "netra.backend";
const DEFAULT_TIMEOUT = 20000;

export class BackendError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "BackendError";
    this.code = code;
    this.status = status;
  }
}

function store() {
  try {
    return window.localStorage;
  } catch (e) {
    return null;
  }
}

function stored() {
  const s = store();
  if (!s) return {};
  try {
    return JSON.parse(s.getItem(LS_KEY) || "{}") || {};
  } catch (e) {
    return {};
  }
}

export function config() {
  const base = (typeof window !== "undefined" && window.NETRA_BACKEND) || {};
  const s = stored();
  const url = String(base.url || s.url || "").trim().replace(/\/+$/, "");
  return {
    url,
    anonKey: String(base.anonKey || s.anonKey || "").trim(),
    jwt: String(base.jwt || s.jwt || "").trim(),
    getToken: base.getToken || null,
    userId: s.userId || base.userId || "",
    savedAt: s.savedAt || 0,
  };
}

export function setConfig(patch = {}) {
  const s = store();
  if (!s) return config();
  const next = Object.assign(stored(), patch, { savedAt: Date.now() });
  if (next.url) next.url = String(next.url).trim().replace(/\/+$/, "");
  s.setItem(LS_KEY, JSON.stringify(next));
  return config();
}

export function clearConfig() {
  const s = store();
  if (s) s.removeItem(LS_KEY);
  return config();
}

export function isConfigured() {
  return /^https?:\/\/.+/.test(config().url);
}

export function status() {
  const c = config();
  return {
    configured: /^https?:\/\/.+/.test(c.url),
    url: c.url || null,
    hasAnonKey: !!c.anonKey,
    hasToken: !!c.jwt,
    userId: c.userId || null,
    savedAt: c.savedAt || null,
  };
}

async function token() {
  const c = config();
  if (c.getToken) {
    const t = await c.getToken();
    if (t) return String(t);
  }
  return c.jwt;
}

export async function callFunction(name, opts = {}) {
  const c = config();
  if (!/^https?:\/\/.+/.test(c.url)) {
    throw new BackendError("BACKEND_NOT_CONFIGURED", "No backend URL configured — run NETRA_API.setConfig({url, anonKey, jwt}).");
  }
  const headers = { apikey: c.anonKey, "x-client-info": "netra-generator" };
  const bearer = await token();
  if (bearer) headers.Authorization = "Bearer " + bearer;
  const method = (opts.method || (opts.body ? "POST" : "GET")).toUpperCase();
  let url = c.url + "/functions/v1/" + name;
  if (opts.query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    if ([...qs].length) url += "?" + qs.toString();
  }
  const init = { method, headers };
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timer = 0;
  if (controller) {
    init.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), opts.timeoutMs || DEFAULT_TIMEOUT);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (timer) clearTimeout(timer);
    const aborted = e && e.name === "AbortError";
    throw new BackendError(aborted ? "TIMEOUT" : "NETWORK", aborted ? "The backend did not respond in time." : "Could not reach the backend (" + (e && e.message ? e.message : "network error") + ").");
  }
  if (timer) clearTimeout(timer);
  let payload = null;
  try {
    payload = await res.json();
  } catch (e) {
    throw new BackendError("BAD_RESPONSE", "The backend returned a non-JSON response (HTTP " + res.status + ").", res.status);
  }
  if (!payload || typeof payload.success !== "boolean") {
    throw new BackendError("BAD_RESPONSE", "The backend response is missing the success envelope.", res.status);
  }
  if (!payload.success) {
    const err = payload.error || {};
    throw new BackendError(err.code || "BACKEND_ERROR", err.message || "The backend rejected the request.", res.status);
  }
  return { data: payload.data, metadata: payload.metadata || {}, status: res.status };
}

export const dashboard = () => callFunction("dashboard");
export const globalSearch = (q, filters = {}) => callFunction("global-search", { query: Object.assign({ q }, filters) });
export const caseSearch = (filters = {}) => callFunction("case-search", { query: filters });
export const entityNetwork = (entityType, entityId, depth = 1) => callFunction("entity-network", { body: { entity_type: entityType, entity_id: entityId, depth } });
export const entityProfile = (entityType, entityId) => callFunction("entity-profile", { body: { entity_type: entityType, entity_id: entityId } });
export const resolveEntities = (entityA, entityB) => callFunction("entity-resolution", { body: { entity_a: entityA, entity_b: entityB } });
export const analyzeNetwork = () => callFunction("analyze-network", { body: {} });
export const detectPatterns = () => callFunction("detect-patterns", { body: {} });
export const generateReport = (investigationId) => callFunction("generate-report", { body: { investigation_id: investigationId } });
export const aiAnalysis = (evidence) => callFunction("ai-analysis", { body: { evidence } });
export const createImportJob = ({ sourceId, filename, dataClass }) => callFunction("import-dataset", { body: { source_id: sourceId, filename, data_class: dataClass } });

export async function probe() {
  const started = Date.now();
  try {
    const out = await dashboard();
    return { ok: true, ms: Date.now() - started, data: out.data, metadata: out.metadata };
  } catch (e) {
    return { ok: false, ms: Date.now() - started, code: e.code || "ERROR", message: e.message, status: e.status || 0 };
  }
}

if (typeof window !== "undefined") {
  window.NETRA_API = {
    config, setConfig, clearConfig, isConfigured, status, probe,
    dashboard, globalSearch, caseSearch, entityNetwork, entityProfile, resolveEntities,
    analyzeNetwork, detectPatterns, generateReport, aiAnalysis, createImportJob, callFunction, BackendError,
  };
}
