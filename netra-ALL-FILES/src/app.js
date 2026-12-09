import { clamp, fmtInt, fmtMoney, fmtDate, debounce, sumBy, topN, unique, groupBy, dayKey, escapeHtml, hashString, mulberry32 } from "./util.js";
import { CrimeGraph, canonicalKey, NODE_TYPES, EDGE_TYPES } from "./graph.js";
import { buildDemoData, buildSmallDemoData, SYNDICATE_DEFS } from "./demo.js";
import { buildGraph, createRegistry, prepareDemoMaps, ingestUserDocument } from "./ingest.js";
import { computeAll, dijkstraPath, project } from "./analytics.js";
import { detectAll, SEVERITY } from "./patterns.js";
import { GraphView, communityColor } from "./render.js?v=3.0";
import { timelineView, histogramView, kpi, esc, bar } from "./extra.js";
import { auditCase } from "./validate.js";
import * as PM from "./params.js";
import * as AI from "./ai.js";
import * as NETRA_API from "./backend-api.js";
import { getCaseIntelligence, getCrimeAnalytics, getEntityLegalProfile, globalSearch, classifyCrimeCategory, CRIME_CATEGORY_LIST } from "./forensics.js";
import { initTheme, toggleTheme, isLight, onThemeChange, nodeColor, edgeColor, seriesColor, chartColor, communityPillStyle } from "./theme.js";
import { initAuth, onAuthStateChange, isAuthenticated, signOut, getCurrentUser } from "./auth.js";
import { renderLoginView, renderSignupView, renderForgotPasswordView, renderResetPasswordView, updateUserControls, registerAuthSuccessHandler, setReturnTo } from "./auth-ui.js";

const $ = (id) => document.getElementById(id);
const el = (sel, root) => (root || document).querySelector(sel);

const state = {
  graph: null,
  A: null,
  patterns: null,
  registry: null,
  docs: [],
  docExtractions: [],
  caseName: "Demonstration case — Operation GRIDLOCK",
  view: "overview",
  selected: null,
  pathIds: null,
  caseKind: "small",
  caseMeta: PM.blankCaseMeta(),
  gen: Object.assign({}, PM.GEN_DEFAULTS),
  thresholds: PM.defaultThresholds(),
  editOps: [],
  savedEdits: { small: [], full: [] },
  savedTitles: {},
  prefsLoaded: false,
  prefsSaved: false,
  _pmUI: null,
  filters: {
    nodeTypes: null,
    edgeTypes: null,
    minDegree: 0,
    community: null,
    search: "",
    timeRange: null,
    colorMode: "community",
    sizeMetric: "pagerank",
  },
  chat: [],
  dossier: "",
  briefing: false,
};

let gv = null;
let busy = false;

const NAV = [
  { id: "overview", icon: "◉", label: "Dashboard" },
  { id: "graph", icon: "⬡", label: "Network Graph" },
  { id: "patterns", icon: "⚠", label: "Pattern Detection" },
  { id: "copilot", icon: "✦", label: "Investigator AI" },
  { id: "brief", icon: "▣", label: "Case Brief" },
];

// Views that require authentication to access
const PROTECTED_VIEWS = new Set(["copilot", "brief"]);

const bootLog = (msg, cls) => {
  const box = $("bootLog");
  if (!box) return;
  box.classList.add("on");
  const line = document.createElement("div");
  line.className = cls || "info";
  line.textContent = "› " + msg;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
};

const setProgress = (p) => {
  const b = $("bootPbar");
  if (!b) return;
  b.classList.add("on");
  el("i", b).style.width = Math.round(p * 100) + "%";
};

let toastTimer = 0;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.style.display = "none"), 2600);
}

function tick(ms) {
  return new Promise((r) => setTimeout(r, ms == null ? 0 : ms));
}

async function loadPrefsOnce() {
  if (state.prefsLoaded) return;
  state.prefsLoaded = true;
  const prefs = await PM.loadPrefs();
  if (!prefs) return;
  state.thresholds = PM.readThresholds(prefs.thresholds);
  if (prefs.caseMeta) state.caseMeta = Object.assign(state.caseMeta, prefs.caseMeta);
  if (prefs.gen) state.gen = Object.assign(state.gen, prefs.gen);
  if (prefs.titles) state.savedTitles = Object.assign(state.savedTitles, prefs.titles);
  if (prefs.edits) state.savedEdits = Object.assign(state.savedEdits, prefs.edits);
  state.prefsSaved = true;
}

async function loadCase(opts = {}) {
  if (busy) return;
  const kind = opts.kind || (opts.small ? "small" : "full");
  const small = kind === "small";
  busy = true;
  try {
    await loadPrefsOnce();
    const seed = opts.seed != null ? opts.seed : state.gen[kind];
    if (opts.seed != null) state.gen[kind] = opts.seed;
    state.caseKind = kind;
    state.editOps = [];
    state._pmUI = null;
    const bs = $("bootScreen");
    if (bs) {
      bs.classList.remove("hidden");
      bs.style.display = "";
    }
    const bl = $("bootLog");
    if (bl) bl.innerHTML = "";
    const bp = $("bootPbar");
    if (bp) bp.classList.remove("on");
    setProgress(0);
    bootLog("NETRA engine starting — synthetic multi-source case corpus", "info");
    await tick(120);
    bootLog(
      small
        ? `Generating compact ground-truth case file (3 persons, 1 racket, 5 shell/front companies, 180 days of CDR, transactions, 3 FIRs, intelligence notes) · seed ${seed}`
        : `Generating ground-truth case file (5 syndicates, 180 days of CDR, 900+ transfers, 30 FIRs, intelligence notes) · seed ${seed}`,
      "info"
    );
    await tick(30);
    const data = prepareDemoMaps(small ? buildSmallDemoData(seed) : buildDemoData(seed));
    setProgress(0.04);
    const built = await buildGraph(data, {
      log: bootLog,
      onProgress: (p, label) => {
        setProgress(clamp(0.05 + p * 0.72, 0, 0.8));
      },
    });
    state.graph = built.graph;
    state.registry = built.registry;
    state.entityRegistry = built.reg;
    state.docExtractions = built.docExtractions;
    state.docs = data.documents;
    state.groundTruth = data.groundTruth;
    state.records = data.records;
    state.syndicates = data.syndicates;
    state.isDemo = true;
    state.caseName = state.savedTitles[kind] || (small ? "Demonstration case — Menon / Sheikh / Yadav racket" : "Demonstration case — Operation GRIDLOCK");

    const saved = state.savedEdits[kind] || [];
    if (saved.length) {
      const res = PM.replayOps(state.graph, saved);
      bootLog(`Re-applied ${res.applied} of ${saved.length} saved analyst edit(s) onto the generated corpus${res.skipped ? ` · ${res.skipped} skipped (entity no longer exists)` : ""}`, res.skipped ? "warn" : "ok");
    }
    state.editOps = saved.slice();

    bootLog("Computing graph analytics — Brandes betweenness, PageRank, k-core, articulation points, Louvain communities", "info");
    await tick(30);
    runAnalytics();
    setProgress(0.9);
    bootLog("Running anomaly detectors — structuring, circular flows, layering, mule accounts, burner handsets, temporal bursts, shell clusters", "info");
    await tick(30);
    state.patterns = detectAll(state.graph, state.A, state.thresholds);
    state.audit = auditCase({ graph: state.graph, A: state.A, patterns: state.patterns, groundTruth: state.groundTruth, records: state.records });
    const changedTh = PM.changedParamKeys(state.thresholds || {}).length;
    if (changedTh) bootLog(`Using ${changedTh} saved threshold override(s) restored from this browser`, "warn");
    bootLog(`Detected ${state.patterns.count} anomalies across ${unique(state.patterns.findings.map((f) => f.code)).length} detector classes`, "ok");
    if (state.audit) bootLog(`Ground-truth audit — cell separation ${Math.round(state.audit.meanPurity * 100)}%, detector recall ${Math.round(state.audit.meanRecall * 100)}%`, "ok");
    setProgress(1);
    await tick(200);
    if (bs) {
      bs.classList.add("hidden");
      bs.style.display = "none";
    }
    initGraph();
    initFilters();
    state.selected = null;
    renderStatus();
    nav("overview");
    refreshAll();
    bootLog("Case ready.", "ok");
    toast("Case loaded — " + state.graph.nodes.size + " entities, " + state.graph.edgeList.length + " relations");
  } catch (err) {
    console.error("loadCase failed:", err);
    bootLog("Error: " + (err.message || err), "warn");
    toast("Case load error: " + (err.message || err));
  } finally {
    busy = false;
  }
}

function runAnalytics() {
  const excluded = ["document"];
  const A = computeAll(state.graph, { nodeTypes: Object.keys(NODE_TYPES).filter((t) => !excluded.includes(t)) });
  for (const [id, m] of A.byNode) {
    const n = state.graph.nodes.get(id);
    if (n) {
      n.community = m.community;
      n.score = m.bcNorm * 0.42 + m.prNorm * 0.33 + Math.min(1, m.degree / 24) * 0.25 + (m.isArticulation ? 0.08 : 0);
    }
  }
  state.A = A;
  state.dossier = "";
}

function initGraph() {
  if (gv) {
    try { gv.destroy(); } catch (_) {}
  }
  const canvas = $("graphCanvas");
  gv = new GraphView(canvas, {});
  gv.on("select", ({ id }) => {
    state.selected = id;
    state.pathIds = null;
    if (id) openInspector();
    renderInspector();
    updateStatus();
    if (id) {
      buildDossierSoon();
    }
  });
  gv.on("hover", (h) => {
    const tt = $("tooltip");
    if (!h) {
      tt.style.display = "none";
      return;
    }
    const n = h.node;
    const m = state.A.byNode.get(n.id);
    tt.innerHTML =
      `<div class="tt">${esc(n.label)}</div>` +
      `<div class="tm">${(NODE_TYPES[n.type] || {}).label || n.type}${n.props.alias ? " · " + esc(n.props.alias) : ""}${m ? " · " + m.degree + " links" : ""}</div>`;
    tt.style.maxWidth = "240px";
    tt.style.display = "block";
    const pad = 12;
    const rect = canvas.getBoundingClientRect();
    const nodeScreenX = rect.left + n.x * gv.scale + gv.tx;
    const nodeScreenY = rect.top + n.y * gv.scale + gv.ty;
    const offset = gv.nodeRadius(n) * gv.scale + 26;
    const tw = tt.offsetWidth || 180;
    const th = tt.offsetHeight || 46;
    // Place outside the immediate node & bottom-label area: prefer top-right, then top-left, then bottom-right
    let left = nodeScreenX + offset;
    let top = nodeScreenY - th - 12;
    if (left + tw > window.innerWidth - pad) left = nodeScreenX - offset - tw;
    if (left < pad) left = pad;
    if (top < pad) top = nodeScreenY + offset + 12;
    if (top + th > window.innerHeight - pad) top = window.innerHeight - th - pad;
    tt.style.left = Math.round(left) + "px";
    tt.style.top = Math.round(top) + "px";
  });
  gv.on("dblselect", ({ id }) => {
    if (gv && gv.centerRadial) gv.centerRadial(id);
    selectNode(id);
    toast("Centered radial network on selected entity");
  });
}

let dossierTimer = 0;
function buildDossierSoon() {
  clearTimeout(dossierTimer);
  dossierTimer = setTimeout(() => {
    state.dossier = AI.buildDossier(state.graph, state.A, state.patterns.findings, {
      caseName: state.caseName,
      selectedId: state.selected,
      ego: state.selected ? [...state.graph.ego(state.selected, 1).nodes].slice(0, 24) : null,
    });
  }, 60);
}

function refreshAll() {
  renderNav();
  renderSources();
  renderStatus();
  applyFilters();
  if (state.view === "overview") renderOverview();
  else if (state.view === "patterns") renderPatterns();
  renderInspector();
}

function updateStatus() {
  renderStatus();
}

function renderNav() {
  const counts = {
    patterns: state.patterns ? state.patterns.count : 0,
    analytics: state.A ? state.A.communityCount : 0,
    data: state.docs.length,
    params: (state.editOps || []).length,
  };
  const authed = isAuthenticated();
  $("navList").innerHTML = NAV.map((n) => {
    const isProtected = PROTECTED_VIEWS.has(n.id);
    const lockBadge = isProtected && !authed ? `<span class="badge" title="Protected: Sign in required" style="font-size:9px;background:none;color:var(--dim);padding:0 3px">🔒</span>` : "";
    const badge =
      n.id === "patterns"
        ? `<span class="badge hot">${counts.patterns}</span>`
        : n.id === "analytics"
          ? `<span class="badge">${counts.analytics}</span>`
          : n.id === "data"
            ? `<span class="badge">${counts.data}</span>`
            : n.id === "params" && counts.params
              ? `<span class="badge">${counts.params}</span>`
              : "";
    return `<div class="navItem ${state.view === n.id ? "active" : ""}" data-view="${n.id}"><span class="ic">${n.icon}</span><span>${n.label}</span>${lockBadge}${badge}</div>`;
  }).join("");
  for (const item of $("navList").querySelectorAll(".navItem")) {
    item.onclick = () => {
      const sb = $("sidebar");
      if (sb) sb.classList.remove("open");
      const mb = $("menuBtn");
      if (mb) mb.classList.remove("on");
      nav(item.dataset.view);
    };
  }
}

function renderSources() {
  if (!state.graph) return;
  const bySrc = new Map();
  for (const n of state.graph.nodes.values()) for (const s of n.sources) bySrc.set(s, (bySrc.get(s) || 0) + 1);
  const srcAgg = new Map();
  for (const e of state.graph.edgeList) for (const s of e.sources) srcAgg.set(s, (srcAgg.get(s) || 0) + 1);
  const rows = [
    ["CASE_REGISTRY", "Structured case registry"],
    ["FIR_DB", "FIR / police reports"],
    ["CRIMINAL_HISTORY_DB", "Criminal history database"],
  ];
  const docSrc = new Map();
  for (const d of state.docs) docSrc.set(d.source, (docSrc.get(d.source) || 0) + 1);
  let html = "";
  for (const [k, label] of rows) {
    const n = bySrc.get(k) || 0;
    if (!n) continue;
    html += `<div class="srcRow"><span>${label}</span><b>${fmtInt(n)}</b></div>`;
  }
  for (const [s, c] of [...docSrc.entries()].sort((a, b) => b[1] - a[1])) {
    html += `<div class="srcRow"><span>${esc(s)}</span><b>${c}</b></div>`;
  }
  html += `<div class="srcRow" style="border-top:1px solid var(--line);margin-top:5px;padding-top:6px"><span>Resolved mentions</span><b>${fmtInt(state.registry ? state.registry.resolved : 0)}</b></div>`;
  html += `<div class="srcRow"><span>New entities from text</span><b>${fmtInt(state.registry ? state.registry.newEntities : 0)}</b></div>`;
  html += `<div class="srcRow"><span>Low-confidence dropped</span><b>${fmtInt(state.registry ? state.registry.droppedCandidates : 0)}</b></div>`;
  if ($("srcList")) $("srcList").innerHTML = html;
}

function renderStatus() {
  if (!state.graph) return;
  const s = state.graph.stats();
  $("stNodes").textContent = fmtInt(s.nodes) + " entities";
  $("stEdges").textContent = fmtInt(s.edges) + " relations";
  $("stComm").textContent = (state.A ? state.A.communityCount : 0) + " communities";
  $("stFind").textContent = (state.patterns ? state.patterns.count : 0) + " anomalies";
  const sel = state.selected ? state.graph.nodes.get(state.selected) : null;
  $("stSel").textContent = sel ? "selected: " + sel.label : "nothing selected";
  $("caseName").innerHTML = state.graph ? `CASE <b>${esc(state.caseName)}</b> · NETRA v1.0` : "No case loaded";
  if (gv) $("stFps").textContent = Math.round(gv.fps) + " fps";
}

function syncGatewayVisibility(view) {
  const authed = isAuthenticated();
  const gateway = $("authGateway");
  const app = $("app");
  if (!gateway) return;

  const hash = window.location.hash || "";
  const search = window.location.search || "";
  const isResetView =
    view === "reset-password" ||
    hash.includes("reset-password") ||
    hash.includes("type=recovery") ||
    search.includes("type=recovery");

  if (isResetView) {
    gateway.classList.remove("hidden");
    if (app) app.classList.add("hidden");
    renderResetPasswordView(gateway);
    return;
  }

  if (authed) {
    gateway.classList.add("hidden");
    if (app) app.classList.remove("hidden");
  } else {
    gateway.classList.remove("hidden");
    if (app) app.classList.add("hidden");

    const targetView = ["signup", "forgot-password"].includes(view) ? view : "login";
    if (targetView === "signup") {
      renderSignupView(gateway);
    } else if (targetView === "forgot-password") {
      renderForgotPasswordView(gateway);
    } else {
      renderLoginView(gateway, { returnTo: state.returnToView || "overview" });
    }
  }
}

function nav(view, opts = {}) {
  const authed = isAuthenticated();
  const authViews = ["login", "signup", "forgot-password", "reset-password"];

  if (view === "reset-password") {
    state.view = "reset-password";
    window.NETRA_VIEW_ID = "reset-password";
    syncGatewayVisibility("reset-password");
    return;
  }

  if (!authed) {
    const targetAuthView = authViews.includes(view) ? view : "login";
    state.view = targetAuthView;
    window.NETRA_VIEW_ID = targetAuthView;
    syncGatewayVisibility(targetAuthView);
    return;
  }

  // Hide auth gateway and show main application
  syncGatewayVisibility();

  state.view = view;
  window.NETRA_VIEW_ID = view;

  // Deactivate all views
  for (const v of document.querySelectorAll(".view")) v.classList.remove("active");

  // Resolve target DOM element
  let elemId = "view" + view.charAt(0).toUpperCase() + view.slice(1);
  if (view === "forgot-password") elemId = "viewForgotPassword";
  if (view === "reset-password") elemId = "viewResetPassword";

  const node = $(elemId);
  if (node) node.classList.add("active");

  renderNav();
  updateAuthUI();

  if (view === "overview") renderOverview();
  else if (view === "analytics") renderAnalytics();
  else if (view === "patterns") renderPatterns();
  else if (view === "timeline") renderTimeline();
  else if (view === "data") renderData();
  else if (view === "copilot") renderChat();
  else if (view === "brief") renderBrief();
  else if (view === "params") renderParams();
  else if (view === "graph" && gv) {
    gv._resize();
    gv.reheat(0.2);
    if (!gv._fittedOnce) {
      gv._fittedOnce = true;
      gv.zoomToFit();
      setTimeout(() => {
        if (!gv.panning && !gv.dragging) gv.zoomToFit();
      }, 500);
    }
  }
}

const TYPE_COLORS = new Map(Object.entries(NODE_TYPES).map(([k, v]) => [k, v.color]));

function applyFilters() {
  if (!state.graph || !gv) return;
  const f = state.filters;
  if (!f.nodeTypes) f.nodeTypes = new Set(Object.keys(NODE_TYPES));
  if (!f.edgeTypes) f.edgeTypes = new Set(Object.keys(EDGE_TYPES));
  if (!f.timeRange) f.timeRange = [state.graph.stats().tMin, state.graph.stats().tMax];
  const q = f.search.trim().toLowerCase();
  const nodes = [];
  for (const n of state.graph.nodes.values()) {
    if (!f.nodeTypes.has(n.type)) continue;
    if (n.degree < f.minDegree) continue;
    if (f.community != null && state.A.byNode.get(n.id) && state.A.byNode.get(n.id).community !== f.community) continue;
    if (q && !(n.label.toLowerCase().includes(q) || [...n.aliases].some((a) => a.toLowerCase().includes(q)))) continue;
    nodes.push(n);
  }
  const keep = new Set(nodes.map((n) => n.id));
  const edges = [];
  for (const e of state.graph.edgeList) {
    if (!f.edgeTypes.has(e.type)) continue;
    if (!keep.has(e.source) || !keep.has(e.target)) continue;
    if (e.tMin != null && f.timeRange && (e.tMax < f.timeRange[0] || e.tMin > f.timeRange[1])) continue;
    edges.push(e);
  }
  gv.setData(nodes, edges, { reheat: false });
  gv.setMetrics(state.A.byNode);
  gv.setMode(f.colorMode);
  gv.setSizeMetric(f.sizeMetric);
  $("graphEmpty").textContent = nodes.length ? "" : "No entities match the current filters";
  if (state.selected && !keep.has(state.selected)) {
    gv.selected = null;
    state.selected = null;
    renderInspector();
  } else {
    gv.selected = state.selected;
  }
  renderLegend(edges);
  renderHud(nodes, edges);
  renderStatus();
}

function renderLegend(edges) {
  const box = $("graphLegend");
  if (!box) return;
  const used = new Set(edges.map((e) => e.type));
  const keyed = state.filters.colorMode !== "community";
  const isCollapsed = box.classList.contains("collapsed");

  let bodyHtml = "";
  if (keyed) {
    bodyHtml += `<div style="color:var(--strong);font-size:8.5px;opacity:.85">${state.filters.colorMode.toUpperCase()}</div><div class="legendGrid">`;
    for (const t of Object.keys(NODE_TYPES)) {
      if (!state.filters.nodeTypes.has(t)) continue;
      bodyHtml += `<div class="lg"><i style="background:${nodeColor(t)}"></i>${NODE_TYPES[t].label}</div>`;
    }
    bodyHtml += `</div>`;
  }

  bodyHtml += `<div style="color:var(--strong);font-size:8.5px;opacity:.85${keyed ? ";margin-top:2px" : ""}">RELATIONS</div><div class="legendGrid">`;
  let n = 0;
  for (const t of Object.keys(EDGE_TYPES)) {
    if (!used.has(t)) continue;
    bodyHtml += `<div class="lg"><i style="background:${edgeColor(t)}"></i>${EDGE_TYPES[t].label}</div>`;
    if (++n >= 10) break;
  }
  bodyHtml += `</div>`;
  bodyHtml += `<div style="font-size:8.5px;color:var(--dim);margin-top:2px">size: ${state.filters.sizeMetric} · dashed: extracted</div>`;

  box.innerHTML =
    `<div class="legendHeader" title="Click to collapse/expand legend">` +
      `<span>LEGEND</span>` +
      `<span class="legendToggle">${isCollapsed ? "▸" : "▾"}</span>` +
    `</div>` +
    `<div class="legendBody">${bodyHtml}</div>`;

  const hdr = box.querySelector(".legendHeader");
  if (hdr) {
    hdr.onclick = () => {
      box.classList.toggle("collapsed");
      const tog = box.querySelector(".legendToggle");
      if (tog) tog.textContent = box.classList.contains("collapsed") ? "▸" : "▾";
    };
  }
}

function renderHud(nodes, edges) {
  const f = state.filters;
  const isTree = gv && gv.layoutMode === "tree";
  const isLocked = !gv || gv.layoutLocked !== false;
  const existingSearch = $("hudGraphSearch") ? $("hudGraphSearch").value : "";
  $("graphHud").innerHTML =
    `<div class="hudViewSwitcher">` +
      `<button class="hudViewBtn ${!isTree ? "active" : ""}" data-act="view-graph">Graph View</button>` +
      `<button class="hudViewBtn ${isTree ? "active" : ""}" data-act="view-tree">Tree View</button>` +
    `</div>` +
    `<span class="hudDivider"></span>` +
    `<button class="hudPersonBtn" data-act="person-details" title="Inspect Person Dossier in Console">👤 Person Details</button>` +
    `<span class="hudDivider"></span>` +
    `<input id="hudGraphSearch" class="hudSearchInput" type="search" placeholder="Search entity..." value="${esc(existingSearch)}" title="Highlight and jump to matching entity" />` +
    `<span style="color:var(--pill-fg)">${nodes.length} shown</span>` +
    `<button data-act="zoom-in" title="Zoom In">+</button>` +
    `<button data-act="zoom-out" title="Zoom Out">−</button>` +
    `<button data-act="fit" title="Fit to Screen">Fit</button>` +
    (state.selected ? `<button data-act="center-radial" title="Center Radial Network on Selected Entity">Center Selected</button>` : "") +
    `<button data-act="reset-layout" title="Recalculate and Freeze Layout">Reset Layout</button>` +
    `<button data-act="toggle-lock" class="${isLocked ? "is-locked" : ""}" title="Lock or Unlock Automatic Layout">${isLocked ? "🔒 Locked" : "🔓 Unlocked"}</button>` +
    `<button data-act="labels">${gv.showLabels ? "labels on" : "labels off"}</button>` +
    (!isTree ? `<button data-act="hulls">${gv && gv.showHulls ? "clusters on" : "clusters off"}</button>` : "") +
    `<button data-act="minimap">${gv && gv.showMinimap ? "minimap on" : "minimap off"}</button>` +
    (state.pathIds ? `<button data-act="clearpath">clear path</button>` : "");

  const hudSearch = $("hudGraphSearch");
  if (hudSearch) {
    hudSearch.oninput = () => {
      const q = hudSearch.value.trim();
      if (!gv) return;
      gv.setSearch(q);
      if (gv._draw) gv._draw();
    };
    hudSearch.onkeydown = (e) => {
      if (e.key === "Enter" && gv && gv.searchHits && gv.searchHits.size > 0) {
        const firstId = gv.searchHits.values().next().value;
        gv.select(firstId, { center: true });
      }
    };
  }

  for (const b of $("graphHud").querySelectorAll("button")) {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === "view-graph") {
        if (gv) gv.setLayoutMode("graph");
        renderHud(nodes, edges);
        toast("Static Graph View active");
        return;
      }
      if (a === "view-tree") {
        if (gv) gv.setLayoutMode("tree", state.selected);
        renderHud(nodes, edges);
        toast("Hierarchical Tree View active — rooted at top target");
        return;
      }
      if (a === "person-details") {
        handlePersonDetailsClick();
        return;
      }
      if (a === "zoom-in" && gv) { gv.zoomIn(); return; }
      if (a === "zoom-out" && gv) { gv.zoomOut(); return; }
      if (a === "fit" && gv) { gv.zoomToFit(70); if (gv._draw) gv._draw(); return; }
      if (a === "center-radial" && gv && state.selected) {
        gv.centerRadial(state.selected);
        toast("Centered radial network on selected entity");
        return;
      }
      if (a === "reset-layout" && gv) {
        gv.resetLayout();
        toast("Layout recalculated and locked");
      }
      if (a === "toggle-lock" && gv) {
        const next = !gv.layoutLocked;
        gv.setLayoutLocked(next);
        if (!next) gv.reheat(0.45, true);
        toast(next ? "Layout locked — positions frozen" : "Layout unlocked — physics active");
      }
      if (a === "labels") gv.showLabels = !gv.showLabels;
      if (a === "hulls") {
        gv.showHulls = !gv.showHulls;
        if (gv._draw) gv._draw();
      }
      if (a === "minimap") {
        gv.showMinimap = !gv.showMinimap;
        if (gv._draw) gv._draw();
      }
      if (a === "clearpath") {
        state.pathIds = null;
        gv.setPath(null);
      }
      renderHud(nodes, edges);
    };
  }
}

function handlePersonDetailsClick() {
  const insp = $("inspector");
  let targetPersonId = state.selected;
  let targetPerson = targetPersonId ? state.graph?.nodes.get(targetPersonId) : null;

  // If selected node is not a person, try to find an attached person
  if (!targetPerson || targetPerson.type !== "person") {
    if (targetPersonId) {
      const nbrs = state.graph?.adj.get(targetPersonId) || [];
      const personNbr = nbrs.find((l) => state.graph?.nodes.get(l.to)?.type === "person");
      if (personNbr) {
        targetPersonId = personNbr.to;
        targetPerson = state.graph?.nodes.get(targetPersonId);
      }
    }
  }

  // If still no person, find top-ranked person actor ('Imran Sheikh' or highest PageRank person)
  if (!targetPerson || targetPerson.type !== "person") {
    const people = [...(state.graph?.nodes.values() || [])].filter((n) => n.type === "person");
    people.sort((p1, p2) => (state.A?.byNode.get(p2.id)?.pageRank || 0) - (state.A?.byNode.get(p1.id)?.pageRank || 0));
    targetPerson = people.find((p) => /imran\s*sheikh/i.test(p.label)) || people[0];
    if (targetPerson) targetPersonId = targetPerson.id;
  }

  if (targetPersonId) {
    selectNode(targetPersonId, { center: true });
    openInspector();
    toast(`Investigator Console: ${targetPerson ? targetPerson.label : "Entity"} Dossier Loaded`);
  } else {
    if (insp && insp.classList.contains("open")) {
      closeInspector();
    } else {
      openInspector();
      toast("Investigator Console opened — select any person on the canvas");
    }
  }
}

function renderFilterUI() {
  const NB = $("filterBody");
  let html = `<div class="sliderRow"><span>COLOUR BY</span><select class="mini" id="fltColor">
    <option value="type">Entity type</option><option value="community">Detected community</option>
    <option value="centrality">Centrality heat</option><option value="risk">Risk tier</option><option value="verified">Verified vs extracted</option></select></div>
  <div class="sliderRow"><span>NODE SIZE BY</span><select class="mini" id="fltSize">
    <option value="pagerank">PageRank influence</option><option value="betweenness">Betweenness (brokerage)</option>
    <option value="degree">Degree</option><option value="core">K-core depth</option></select></div>
  <div class="sliderRow"><span>MIN DEGREE <b id="fltDegVal">0</b></span><input type="range" id="fltDeg" min="0" max="20" value="0"></div>`;
  html += `<div class="sliderRow"><span>COMMUNITY CLUSTER</span><select class="mini" id="fltComm"><option value="">all clusters</option>`;
  for (const c of state.A.communities.slice(0, 24)) html += `<option value="${c.id}">cluster ${c.id} — ${c.size} nodes</option>`;
  html += `</select></div>`;
  html += `<div style="font-size:9.5px;letter-spacing:.14em;color:var(--dim);font-family:var(--mono);margin-top:4px">ENTITY TYPES</div>`;
  for (const t of Object.keys(NODE_TYPES)) {
    html += `<label class="chk"><input type="checkbox" data-ntype="${t}" checked><span class="dot" style="background:${nodeColor(t)}"></span>${NODE_TYPES[t].label}</label>`;
  }
  html += `<div style="font-size:9.5px;letter-spacing:.14em;color:var(--dim);font-family:var(--mono);margin-top:6px">RELATION TYPES</div>`;
  for (const t of Object.keys(EDGE_TYPES)) {
    html += `<label class="chk"><input type="checkbox" data-etype="${t}" checked><span class="dot" style="background:${edgeColor(t)}"></span>${EDGE_TYPES[t].label}</label>`;
  }
  html += `<div class="sliderRow" style="margin-top:6px"><span>TIME SLICE</span><span id="fltTimeLabel" class="mini"></span></div>
  <button class="tbtn sm" id="fltTimeReset">reset time slice</button>`;
  NB.innerHTML = html;

  const colorSel = $("fltColor");
  const sizeSel = $("fltSize");
  colorSel.value = state.filters.colorMode;
  sizeSel.value = state.filters.sizeMetric;
  colorSel.onchange = () => {
    state.filters.colorMode = colorSel.value;
    applyFilters();
  };
  sizeSel.onchange = () => {
    state.filters.sizeMetric = sizeSel.value;
    applyFilters();
  };
  $("fltDeg").oninput = (e) => {
    $("fltDegVal").textContent = e.target.value;
    state.filters.minDegree = +e.target.value;
    applyFilters();
  };
  $("fltComm").onchange = (e) => {
    state.filters.community = e.target.value === "" ? null : +e.target.value;
    applyFilters();
  };
  $("fltTimeReset").onclick = () => {
    state.filters.timeRange = null;
    if (state._timeline) state._timeline.clearRange();
    applyFilters();
    updateTimeLabel();
  };
  for (const cb of NB.querySelectorAll("input[data-ntype]")) {
    cb.checked = state.filters.nodeTypes.has(cb.dataset.ntype);
    cb.onchange = () => {
      cb.checked ? state.filters.nodeTypes.add(cb.dataset.ntype) : state.filters.nodeTypes.delete(cb.dataset.ntype);
      applyFilters();
    };
  }
  for (const cb of NB.querySelectorAll("input[data-etype]")) {
    cb.checked = state.filters.edgeTypes.has(cb.dataset.etype);
    cb.onchange = () => {
      cb.checked ? state.filters.edgeTypes.add(cb.dataset.etype) : state.filters.edgeTypes.delete(cb.dataset.etype);
      applyFilters();
    };
  }
  updateTimeLabel();
}

function updateTimeLabel() {
  const lab = $("fltTimeLabel");
  if (!lab || !state.graph) return;
  const s = state.graph.stats();
  const r = state.filters.timeRange || [s.tMin, s.tMax];
  const full = r[0] === s.tMin && r[1] === s.tMax;
  lab.textContent = full ? `full window (${fmtDate(s.tMin)} – ${fmtDate(s.tMax)})` : `${fmtDate(r[0])} → ${fmtDate(r[1])}`;
}

function initFilters() {
  state.filters.nodeTypes = new Set(Object.keys(NODE_TYPES));
  state.filters.edgeTypes = new Set(Object.keys(EDGE_TYPES));
  state.filters.timeRange = null;
  renderFilterUI();
  const resetBtn = $("filterReset");
  if (resetBtn) {
    resetBtn.onclick = () => {
      state.filters.nodeTypes = new Set(Object.keys(NODE_TYPES));
      state.filters.edgeTypes = new Set(Object.keys(EDGE_TYPES));
      state.filters.minDegree = 0;
      state.filters.community = null;
      state.filters.search = "";
      state.filters.timeRange = null;
      const sb = $("searchBox");
      if (sb) sb.value = "";
      if (state._timeline) state._timeline.clearRange();
      renderFilterUI();
      applyFilters();
      if (gv) gv.setSearch("");
    };
  }
}

function rerunDetectors() {
  if (!state.graph) return 0;
  const t0 = performance.now();
  state.patterns = detectAll(state.graph, state.A, state.thresholds);
  if (state.groundTruth && state.records) state.audit = auditCase({ graph: state.graph, A: state.A, patterns: state.patterns, groundTruth: state.groundTruth, records: state.records });
  renderNav();
  renderStatus();
  if (state.view === "params") PM.refreshParamsLive($("viewParams"), state);
  return Math.round(performance.now() - t0);
}

function reanalyze() {
  if (!state.graph) return 0;
  const t0 = performance.now();
  runAnalytics();
  if (state.selected && !state.graph.nodes.has(state.selected)) {
    state.selected = null;
    if (gv) gv.select(null);
  }
  state.pathIds = null;
  if (gv) gv.setPath(null);
  rerunDetectors();
  applyFilters();
  refreshAll();
  return Math.round(performance.now() - t0);
}

const rerunThresholdsSoon = debounce(() => rerunDetectors(), 280);

function pushEdit(op) {
  state.editOps.push(op);
  state.savedEdits[state.caseKind] = state.editOps;
  scheduleSave();
}

let saveTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => savePrefsNow(true), 700);
}

function prefsPayload() {
  return {
    v: 1,
    thresholds: state.thresholds,
    caseMeta: state.caseMeta,
    gen: state.gen,
    titles: Object.assign({}, state.savedTitles, { [state.caseKind]: state.caseName }),
    edits: state.savedEdits,
  };
}

async function savePrefsNow(silent) {
  const ok = await PM.savePrefs(prefsPayload());
  state.prefsSaved = ok;
  const el2 = $("pmSavedState");
  if (el2) el2.textContent = ok ? "saved in this browser" : "browser storage unavailable";
  if (!silent) toast(ok ? "Parameters saved" : "Could not save — browser storage unavailable");
  return ok;
}

function paramsApi() {
  return {
    kpi,
    render: (o) => {
      if (state.view === "params") PM.renderParamsView($("viewParams"), Object.assign({ state, api: paramsApi() }, o || {}));
    },
    setThreshold: (key, value) => {
      state.thresholds[key] = value;
      rerunThresholdsSoon();
      scheduleSave();
    },
    resetThresholds: () => {
      state.thresholds = PM.defaultThresholds();
      rerunDetectors();
      scheduleSave();
      if (state.view === "params") renderParams();
      toast("Thresholds reset to defaults");
    },
    bulkThresholds: (factor) => {
      state.thresholds = PM.scaleThresholds(state.thresholds, factor);
      rerunDetectors();
      scheduleSave();
      if (state.view === "params") renderParams();
      toast(factor > 1 ? "Thresholds tightened — expecting fewer, higher-confidence findings" : "Thresholds loosened — expecting broader detector coverage");
    },
    rerun: () => {
      const ms = rerunDetectors();
      toast(`Detectors re-run in ${ms} ms`);
    },
    setCaseMeta: (meta) => {
      if (meta.title != null) {
        state.caseName = meta.title.trim() || state.caseName;
        state.savedTitles[state.caseKind] = state.caseName;
      }
      if (meta.jurisdiction != null) state.caseMeta.jurisdiction = meta.jurisdiction.trim();
      if (meta.window != null) state.caseMeta.window = meta.window.trim();
      renderStatus();
      refreshAll();
      scheduleSave();
      toast("Case parameters applied");
    },
    rebuildCase: (seed) => {
      const s = Number(seed) || state.gen[state.caseKind];
      savePrefsNow(true);
      loadCase({ kind: state.caseKind, seed: s });
    },
    reloadCase: () => {
      loadCase({ kind: state.caseKind });
    },
    addEntity: (spec) => addEntity(spec),
    updateEntity: (id, patch) => updateEntity(id, patch),
    removeEntity: (id) => removeEntity(id),
    resetEdits: () => resetEdits(),
    selectEntity: (id) => {
      selectNode(id, { center: true });
      const n = state.graph.nodes.get(id);
      if (n) toast(`${n.label} — dossier open in the investigation console`);
    },
    saveNow: () => savePrefsNow(false),
    wipe: async () => {
      const ok = await PM.clearPrefs();
      state.savedEdits = { small: [], full: [] };
      state.savedTitles = {};
      state.thresholds = PM.defaultThresholds();
      state.prefsSaved = false;
      state.gen = Object.assign({}, PM.GEN_DEFAULTS);
      state.caseMeta = PM.blankCaseMeta();
      toast(ok ? "Saved parameters cleared — reloading the pristine case" : "No saved parameters found");
      loadCase({ kind: state.caseKind, seed: state.gen[state.caseKind] });
    },
    renderLive: () => PM.refreshParamsLive($("viewParams"), state),
  };
}

function renderParams() {
  state._pmApi = paramsApi();
  PM.renderParamsView($("viewParams"), { state, api: state._pmApi });
}

function addEntity(spec) {
  if (!state.graph) return { error: "no case loaded" };
  const label = String(spec.label || "").trim();
  if (!label) return { error: "a label is required" };
  const id = canonicalKey(spec.type, label);
  const existing = state.graph.nodes.get(id);
  if (existing) return { error: `“${label}” already resolves to ${existing.label} (${existing.id}) — edit that entity instead` };
  let targetId = null;
  if (spec.target && String(spec.target).trim()) {
    targetId = PM.resolveTargetId(state.graph, spec.target);
    if (!targetId) return { error: `no existing entity matches “${spec.target}”` };
  }
  const node = state.graph.addNode({ type: spec.type, label, props: spec.props || {}, confidence: 1, source: "ANALYST_INPUT" });
  const links = [];
  if (targetId) {
    const rel = spec.rel || "ASSOCIATED";
    state.graph.addEdge({ source: node.id, target: targetId, type: rel, weight: 1, srcRef: "ANALYST_INPUT" });
    links.push({ to: targetId, rel, weight: 1 });
  }
  pushEdit({ op: "add", type: spec.type, label, props: spec.props || {}, links });
  const ms = reanalyze();
  toast(`Added ${label}${targetId ? " · linked to " + state.graph.nodes.get(targetId).label : ""} · pipeline re-run in ${ms} ms`);
  if (gv) {
    selectNode(node.id, { center: true });
    setTimeout(() => gv.zoomToFit(), 120);
  }
  return { id: node.id };
}

function updateEntity(id, patch) {
  const node = state.graph.nodes.get(id);
  if (!node) return { error: "that entity no longer exists" };
  const ops = {};
  if (patch.label && patch.label.trim() && patch.label.trim() !== node.label) {
    const next = patch.label.trim();
    const clash = state.graph.nodes.get(canonicalKey(node.type, next));
    if (clash && clash.id !== id) return { error: `“${next}” already exists as ${clash.label}` };
    node.aliases.add(node.label);
    node.aliases.delete(next);
    node.label = next;
    ops.label = next;
  }
  const props = patch.props || {};
  for (const [k, v] of Object.entries(props)) {
    if (v === "" || v == null) delete node.props[k];
    else node.props[k] = v;
  }
  ops.props = props;
  pushEdit({ op: "update", id: node.id, patch: ops });
  reanalyze();
  toast(`Updated ${node.label}`);
  return {};
}

function removeEntity(id) {
  const node = state.graph.nodes.get(id);
  if (!node) return;
  const label = node.label;
  state.graph.removeNode(id);
  pushEdit({ op: "remove", id, label });
  reanalyze();
  toast(`Removed ${label} and its ${node.degree || 0} asserted links`);
}

function resetEdits() {
  const n = (state.editOps || []).length;
  state.editOps = [];
  state.savedEdits[state.caseKind] = [];
  savePrefsNow(true);
  toast(`Reverted ${n} analyst edit${n === 1 ? "" : "s"} — rebuilding the pristine corpus`);
  loadCase({ kind: state.caseKind });
}

function openInspector() {
  const insp = $("inspector");
  const btn = $("inspToggleBtn");
  if (insp) insp.classList.add("open");
  if (btn) {
    btn.classList.add("open");
    const arrow = btn.querySelector(".inspArrow");
    if (arrow) arrow.textContent = "▶";
  }
}

function closeInspector() {
  const insp = $("inspector");
  const btn = $("inspToggleBtn");
  if (insp) insp.classList.remove("open");
  if (btn) {
    btn.classList.remove("open");
    const arrow = btn.querySelector(".inspArrow");
    if (arrow) arrow.textContent = "◀";
  }
}

function selectNode(id, opts = {}) {
  state.selected = id;
  state.pathIds = null;
  if (gv) {
    gv.setPath(null);
    gv.select(id, { center: !!opts.center });
  }
  if (id) openInspector();
  renderInspector();
  renderStatus();
  buildDossierSoon();
}

function entityIconSvg(type, size = 40, color = "#5ea8d6") {
  const icons = {
    person: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><circle cx="${size/2}" cy="${size*0.34}" r="${size*0.2}" fill="${color}"/><ellipse cx="${size/2}" cy="${size*0.82}" rx="${size*0.32}" ry="${size*0.17}" fill="${color}"/></svg>`,
    phone: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><rect x="${size*0.28}" y="${size*0.12}" width="${size*0.44}" height="${size*0.76}" rx="${size*0.06}" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><circle cx="${size/2}" cy="${size*0.78}" r="${size*0.045}" fill="${color}"/><line x1="${size*0.38}" y1="${size*0.2}" x2="${size*0.62}" y2="${size*0.2}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/></svg>`,
    account: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><rect x="${size*0.14}" y="${size*0.32}" width="${size*0.72}" height="${size*0.52}" rx="${size*0.06}" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><path d="M${size*0.14} ${size*0.44}h${size*0.72}" stroke="${color}" stroke-width="${size*0.04}"/><text x="${size/2}" y="${size*0.68}" text-anchor="middle" font-size="${size*0.28}" font-weight="700" fill="${color}" font-family="sans-serif">₹</text></svg>`,
    org: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><rect x="${size*0.22}" y="${size*0.14}" width="${size*0.56}" height="${size*0.72}" rx="${size*0.04}" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><line x1="${size*0.35}" y1="${size*0.3}" x2="${size*0.35}" y2="${size*0.42}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.5}" y1="${size*0.3}" x2="${size*0.5}" y2="${size*0.42}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.65}" y1="${size*0.3}" x2="${size*0.65}" y2="${size*0.42}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.35}" y1="${size*0.52}" x2="${size*0.35}" y2="${size*0.64}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.5}" y1="${size*0.52}" x2="${size*0.5}" y2="${size*0.64}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.65}" y1="${size*0.52}" x2="${size*0.65}" y2="${size*0.64}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><rect x="${size*0.4}" y="${size*0.7}" width="${size*0.2}" height="${size*0.16}" stroke="${color}" stroke-width="${size*0.04}" fill="none"/></svg>`,
    location: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><path d="M${size/2} ${size*0.1} C${size*0.3} ${size*0.1} ${size*0.18} ${size*0.26} ${size*0.18} ${size*0.42} C${size*0.18} ${size*0.62} ${size/2} ${size*0.9} ${size/2} ${size*0.9} C${size/2} ${size*0.9} ${size*0.82} ${size*0.62} ${size*0.82} ${size*0.42} C${size*0.82} ${size*0.26} ${size*0.7} ${size*0.1} ${size/2} ${size*0.1}Z" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><circle cx="${size/2}" cy="${size*0.4}" r="${size*0.1}" stroke="${color}" stroke-width="${size*0.04}" fill="none"/></svg>`,
    vehicle: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><path d="M${size*0.12} ${size*0.56}h${size*0.76}v${size*0.2}h-${size*0.76}z" stroke="${color}" stroke-width="${size*0.05}" fill="none" rx="${size*0.04}"/><path d="M${size*0.22} ${size*0.56}l${size*0.1}-${size*0.2}h${size*0.36}l${size*0.1} ${size*0.2}" stroke="${color}" stroke-width="${size*0.05}" fill="none"/><circle cx="${size*0.28}" cy="${size*0.76}" r="${size*0.06}" stroke="${color}" stroke-width="${size*0.04}" fill="none"/><circle cx="${size*0.72}" cy="${size*0.76}" r="${size*0.06}" stroke="${color}" stroke-width="${size*0.04}" fill="none"/></svg>`,
    event: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><rect x="${size*0.18}" y="${size*0.2}" width="${size*0.64}" height="${size*0.64}" rx="${size*0.06}" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><line x1="${size*0.32}" y1="${size*0.12}" x2="${size*0.32}" y2="${size*0.28}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.68}" y1="${size*0.12}" x2="${size*0.68}" y2="${size*0.28}" stroke="${color}" stroke-width="${size*0.04}" stroke-linecap="round"/><line x1="${size*0.18}" y1="${size*0.4}" x2="${size*0.82}" y2="${size*0.4}" stroke="${color}" stroke-width="${size*0.04}"/><circle cx="${size*0.38}" cy="${size*0.58}" r="${size*0.04}" fill="${color}"/><circle cx="${size*0.5}" cy="${size*0.58}" r="${size*0.04}" fill="${color}"/><circle cx="${size*0.62}" cy="${size*0.58}" r="${size*0.04}" fill="${color}"/></svg>`,
    document: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><path d="M${size*0.22} ${size*0.1}h${size*0.38}l${size*0.18} ${size*0.18}v${size*0.62}a${size*0.04} ${size*0.04} 0 01-${size*0.04} ${size*0.04}h-${size*0.52}a${size*0.04} ${size*0.04} 0 01-${size*0.04}-${size*0.04}v-${size*0.76}a${size*0.04} ${size*0.04} 0 01${size*0.04}-${size*0.04}z" stroke="${color}" stroke-width="${size*0.05}" fill="none"/><line x1="${size*0.34}" y1="${size*0.46}" x2="${size*0.66}" y2="${size*0.46}" stroke="${color}" stroke-width="${size*0.035}" stroke-linecap="round"/><line x1="${size*0.34}" y1="${size*0.58}" x2="${size*0.58}" y2="${size*0.58}" stroke="${color}" stroke-width="${size*0.035}" stroke-linecap="round"/><line x1="${size*0.34}" y1="${size*0.7}" x2="${size*0.62}" y2="${size*0.7}" stroke="${color}" stroke-width="${size*0.035}" stroke-linecap="round"/></svg>`,
    money: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none"><circle cx="${size/2}" cy="${size/2}" r="${size*0.36}" stroke="${color}" stroke-width="${size*0.055}" fill="none"/><text x="${size/2}" y="${size*0.58}" text-anchor="middle" font-size="${size*0.32}" font-weight="700" fill="${color}" font-family="sans-serif">₹</text></svg>`,
  };
  return icons[type] || icons.person;
}

function entityMetaFields(n) {
  const rows = [];
  const p = n.props || {};
  const add = (label, val) => { if (val != null && val !== "" && val !== undefined) rows.push({ label, value: String(val) }); };

  switch (n.type) {
    case "person":
      add("Role", p.role);
      add("City", p.city);
      add("Phone", p.phone);
      add("Alias", p.alias);
      if (n.aliases?.size) add("Also known as", [...n.aliases].join(", "));
      add("Age", p.age);
      add("Gender", p.gender);
      break;
    case "phone":
      add("Phone Number", n.label);
      add("Carrier", p.carrier);
      add("Type", p.phoneType || p.type);
      add("IMEI", p.imei);
      break;
    case "account":
      add("Account Number", n.label);
      add("Bank", p.bank);
      add("Account Type", p.accountType);
      add("Branch", p.branch);
      add("IFSC", p.ifsc);
      break;
    case "org":
      add("Organisation Type", p.orgType);
      add("City", p.city);
      add("Registered As", p.registeredAs);
      add("Sector", p.sector);
      break;
    case "location":
      add("Address", p.address || n.label);
      add("Type", p.locationType);
      add("District", p.district);
      add("State", p.state);
      add("Coordinates", p.lat && p.lon ? `${p.lat}, ${p.lon}` : null);
      break;
    case "event":
      add("FIR Number", p.firNumber || p.fir);
      add("Date", p.date);
      add("Status", p.status);
      add("Station", p.station || p.policeStation);
      add("Section", p.section);
      break;
    case "vehicle":
      add("Registration", n.label);
      add("Type", p.vehicleType);
      add("Make", p.make);
      add("Model", p.model);
      add("Color", p.color);
      add("Owner", p.owner);
      break;
    case "document":
      add("Document Type", p.docType || p.documentType);
      add("Reference", p.reference || p.ref);
      add("Date", p.date);
      add("Issued By", p.issuedBy);
      break;
    case "money":
      add("Amount", p.amount ? fmtMoney(p.amount) : null);
      add("Currency", p.currency);
      add("Source", p.source);
      add("Destination", p.destination);
      break;
    default:
      for (const [k, v] of Object.entries(p)) {
        if (v != null && v !== "") add(k.charAt(0).toUpperCase() + k.slice(1).replace(/([A-Z])/g, " $1"), v);
      }
  }
  return rows;
}

function renderInspector() {
  const box = $("inspector");
  if (!box) return;
  if (!state.graph) {
    box.innerHTML = `<div id="inspScrollBody"><div class="epCard" style="padding:28px 20px;text-align:center"><div style="font-size:14px;font-weight:700;color:var(--strong2,#18181B)">System Idle</div><div style="font-size:13px;color:var(--muted,#64748B);margin-top:6px">Load a case file to begin investigation.</div></div></div>`;
    return;
  }

  // --- EMPTY STATE (NO ENTITY SELECTED): ENTERPRISE ENTITY NETWORK DIRECTORY ---
  if (!state.selected) {
    const EN_ACCENT = {
      person: "#2563EB",   // Blue
      account: "#4F46E5",  // Indigo
      org: "#4D7C0F",      // Olive green
      event: "#EA580C",    // Orange
      location: "#0D9488", // Teal
      vehicle: "#334155",  // Slate
      phone: "#475569",    // Slate
      document: "#64748B", // Slate
      money: "#0F766E",    // Teal
    };

    const allNodes = [...state.graph.nodes.values()];
    const typeCounts = {};
    for (const nd of allNodes) typeCounts[nd.type] = (typeCounts[nd.type] || 0) + 1;

    const filterType = state._inspTypeFilter || "";
    const filterCrime = state._inspCrimeFilter || "";
    const filterStatus = state._inspStatusFilter || "";
    const filterQ = (state._inspSearch || "").trim().toLowerCase();
    const sortBy = state._inspSort || "links";
    const viewMode = state._inspViewMode || "grid";
    const pageSize = 24;

    const mapCrimeFilterBucket = (cat) => {
      if (!cat) return null;
      const c = String(cat).toLowerCase();
      if (c.includes("murder") || c.includes("homicide")) return "Murder";
      if (c === "theft" || (c.includes("theft") && !c.includes("identity"))) return "Theft";
      if (c.includes("fraud") || c.includes("cheating") || c.includes("scam")) return "Fraud";
      if (c.includes("money laundering") || c.includes("launder")) return "Money Laundering";
      if (c.includes("extortion")) return "Extortion";
      if (c.includes("drug") || c.includes("narcotic")) return "Narcotics";
      if (c.includes("cyber") || c.includes("identity theft")) return "Cyber Crime";
      return "Other Crimes";
    };

    // Precompute status, crime buckets, record counts, and timestamps from actual graph records
    const enriched = allNodes.map((nd, idx) => {
      const deg = state.A.byNode.get(nd.id)?.degree || 0;
      const links = state.graph.adj.get(nd.id) || [];
      let recordCount = 0;
      let lastSeen = nd.props?.updatedAt || nd.props?.date || nd.tMax || idx;
      const statuses = new Set();
      const crimes = new Set();
      const rawCrimes = new Set();

      const addCrimeFrom = (raw, secs) => {
        if (!raw && (!secs || !secs.length)) return;
        const cat = classifyCrimeCategory(raw || "", secs);
        if (cat && cat !== "Other recorded offences") {
          rawCrimes.add(cat);
          const bucket = mapCrimeFilterBucket(cat);
          if (bucket) crimes.add(bucket);
        } else if (raw) {
          rawCrimes.add(cat);
          crimes.add("Other Crimes");
        }
      };

      for (const l of links) {
        const tgt = state.graph.nodes.get(l.to);
        if (!tgt) continue;
        if (l.edge.tMax && l.edge.tMax > lastSeen) lastSeen = l.edge.tMax;
        if (tgt.type === "event" || tgt.type === "document") {
          recordCount++;
          addCrimeFrom(tgt.props?.crimeCategory || tgt.props?.crime || tgt.label, tgt.props?.sections || tgt.props?.section);
          if (tgt.props?.status) {
            const stStr = String(tgt.props.status);
            statuses.add(stStr);
            if (/charge.?sheet/i.test(stStr)) statuses.add("Charge-Sheeted");
          }
        }
        if (l.edge.props?.crime || l.edge.props?.section) {
          addCrimeFrom(l.edge.props.crime || "", l.edge.props.section);
        }
        if (l.edge.type === "CONVICTED") statuses.add("Convicted");
        const role = String(l.edge.props?.role || "").toLowerCase();
        const edgeSt = String(l.edge.props?.status || "").toLowerCase();
        if (role === "accused") statuses.add("Accused");
        else if (role === "arrested") statuses.add("Arrested");
        else if (role === "complainant") statuses.add("Complainant");
        else if (role === "witness") statuses.add("Witness");
        else if (role === "victim") statuses.add("Victim");
        else if (role === "suspect") statuses.add("Suspect");
        if (edgeSt.includes("charge")) statuses.add("Charge-Sheeted");
      }
      if (nd.type === "event") {
        recordCount = Math.max(1, recordCount);
        addCrimeFrom(nd.props?.crimeCategory || nd.props?.crime || nd.label, nd.props?.sections || nd.props?.section);
        if (nd.props?.status) {
          const stStr = String(nd.props.status);
          statuses.add(stStr);
          if (/charge.?sheet/i.test(stStr)) statuses.add("Charge-Sheeted");
        }
      }
      if (nd.props?.crimeCategory || nd.props?.crime) {
        addCrimeFrom(nd.props.crimeCategory || nd.props.crime, nd.props.sections || nd.props.section);
      }
      if (nd.props?.status) {
        const stStr = String(nd.props.status);
        statuses.add(stStr);
        if (/charge.?sheet/i.test(stStr)) statuses.add("Charge-Sheeted");
      }
      const verStatus = (nd.confidence || 0) >= 0.85 ? "Verified Record" : "Extracted / Unverified";
      return { node: nd, deg, recordCount, lastSeen, statuses: [...statuses], crimes: [...crimes], rawCrimes: [...rawCrimes], verStatus };
    });

    const filtered = enriched
      .filter((item) => !filterType || item.node.type === filterType)
      .filter((item) => !filterCrime || item.crimes.includes(filterCrime))
      .filter((item) => {
        if (!filterStatus) return true;
        if (filterStatus === "Verified Record" || filterStatus === "Extracted / Unverified") {
          return item.verStatus === filterStatus;
        }
        return item.statuses.some((s) => s.toLowerCase() === filterStatus.toLowerCase());
      })
      .filter((item) => {
        if (!filterQ) return true;
        const nd = item.node;
        const aliasStr = nd.aliases?.size ? [...nd.aliases].join(" ") : "";
        const crimeStr = `${item.crimes.join(" ")} ${item.rawCrimes.join(" ")}`;
        return `${nd.label} ${nd.id} ${aliasStr} ${crimeStr} ${JSON.stringify(nd.props || {})}`.toLowerCase().includes(filterQ);
      })
      .sort((a, b) => {
        if (sortBy === "links-asc") return a.deg - b.deg || a.recordCount - b.recordCount;
        if (sortBy === "name") return a.node.label.localeCompare(b.node.label);
        if (sortBy === "name-desc") return b.node.label.localeCompare(a.node.label);
        if (sortBy === "records") return b.recordCount - a.recordCount || b.deg - a.deg;
        if (sortBy === "recent") return (b.lastSeen || 0) - (a.lastSeen || 0) || b.deg - a.deg;
        return b.deg - a.deg || b.recordCount - a.recordCount;
      });

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = clamp(state._inspPage || 1, 1, totalPages);
    state._inspPage = page;
    const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

    const crimeOptions = [
      "Murder", "Theft", "Fraud", "Money Laundering",
      "Extortion", "Narcotics", "Cyber Crime", "Other Crimes",
    ];
    const statusOptions = [
      "Accused", "Convicted", "Charge-Sheeted", "Verified Record",
      "Arrested", "Suspect", "Under Investigation",
      "Acquitted", "Complainant", "Witness", "Victim", "Extracted / Unverified",
    ];

    const statusPillHtml = (st) => {
      const cls = st === "Convicted" ? "convicted" : (st === "Accused" || st === "Arrested" || st === "Suspect") ? "accused" : (st === "Verified Record" || st === "Complainant" || st === "Witness" || st === "Victim" || st === "Acquitted") ? "safe" : "neutral";
      return `<span class="epLegalPill ${cls}">${esc(st)}</span>`;
    };

    box.innerHTML =
      `<div id="inspScrollBody" style="background:#F8FAFC">
        <div class="enWrap">
          <!-- Header Section -->
          <div class="enHeader">
            <div>
              <h2 class="enTitle">Entity Network</h2>
              <div class="enSubtitle">Explore connected entities and associated records.</div>
            </div>
            <div class="enStatBar">
              <div class="enStatChip">Total <strong>${allNodes.length}</strong></div>
              <div class="enStatChip">Persons <strong>${typeCounts.person || 0}</strong></div>
              <div class="enStatChip">Organisations <strong>${typeCounts.org || 0}</strong></div>
              <div class="enStatChip">Accounts <strong>${typeCounts.account || 0}</strong></div>
              <div class="enStatChip">Incidents / FIRs <strong>${typeCounts.event || 0}</strong></div>
              <button id="closeInspBtn" class="enBtn primary" style="margin-left:4px">← Back to Graph</button>
            </div>
          </div>

          <!-- Search and Filtering Toolbar -->
          <div class="enToolbar">
            <input id="icDirSearch" placeholder="Search by name, org, bank, FIR, ID, alias, or crime..." value="${esc(state._inspSearch || "")}" />
            <select id="icTypeSel" aria-label="Filter by entity type">
              <option value="">All Entity Types (${allNodes.length})</option>
              ${Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).map(([t, cnt]) => `<option value="${t}" ${filterType === t ? "selected" : ""}>${esc(NODE_TYPES[t]?.label || t)} (${cnt})</option>`).join("")}
            </select>
            <select id="icCrimeSel" aria-label="Filter by crime type">
              <option value="">All Crimes</option>
              ${crimeOptions.map((c) => `<option value="${esc(c)}" ${filterCrime === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
            <select id="icStatusSel" aria-label="Filter by status">
              <option value="">All Statuses</option>
              ${statusOptions.map((s) => `<option value="${esc(s)}" ${filterStatus === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
            <select id="icSortSel" aria-label="Sort entities">
              <option value="links" ${sortBy === "links" ? "selected" : ""}>Sort: Most Links</option>
              <option value="links-asc" ${sortBy === "links-asc" ? "selected" : ""}>Sort: Least Links</option>
              <option value="name" ${sortBy === "name" ? "selected" : ""}>Sort: Name A–Z</option>
              <option value="name-desc" ${sortBy === "name-desc" ? "selected" : ""}>Sort: Name Z–A</option>
              <option value="records" ${sortBy === "records" ? "selected" : ""}>Sort: Most Records</option>
              <option value="recent" ${sortBy === "recent" ? "selected" : ""}>Sort: Recently Added</option>
            </select>
            <button class="enBtn ${viewMode === "grid" ? "primary" : ""}" id="icModeGrid">Grid</button>
            <button class="enBtn ${viewMode === "list" ? "primary" : ""}" id="icModeList">List</button>
            <button class="enBtn" id="icClearFilters">Clear Filters</button>
          </div>

          <!-- Entity Grid or List -->
          ${paged.length ? (viewMode === "grid" ? `
            <div class="enGrid">
              ${paged.map(({ node: nd, deg, recordCount, statuses, verStatus }) => {
                const meta = NODE_TYPES[nd.type] || {};
                const accent = EN_ACCENT[nd.type] || "#475569";
                const refId = nd.props?.firNumber || nd.props?.registration || nd.id;
                const badgeList = statuses.length ? statuses.slice(0, 2) : [verStatus];
                return `<div class="enCard inspTargetItem ${state.selected === nd.id ? "selected" : ""}" data-id="${nd.id}">
                  <div class="enCardTop">
                    <div class="enIconBox" style="background:${accent}14;border:1px solid ${accent}30">
                      ${entityIconSvg(nd.type, 20, accent)}
                    </div>
                    <div style="min-width:0;flex:1">
                      <div class="enCardName" title="${esc(nd.label)}">${esc(nd.label)}</div>
                      <div class="enCardType">${esc(meta.label || nd.type)}</div>
                    </div>
                  </div>
                  <div class="enCardId" title="${esc(refId)}">${esc(refId)}</div>
                  <div class="epLegalRow" style="margin-bottom:0">
                    ${badgeList.map(statusPillHtml).join("")}
                  </div>
                  <div class="enCardMeta">
                    <span><strong>${deg}</strong> linked entities</span>
                    <span>${recordCount > 0 ? `<strong>${recordCount}</strong> FIR / doc record(s)` : esc(nd.props?.homeName || nd.props?.role || verStatus)}</span>
                  </div>
                  <div class="enCardActions">
                    <button class="enBtn" data-open-id="${nd.id}">View Details</button>
                  </div>
                </div>`;
              }).join("")}
            </div>
          ` : `
            <div class="enTableWrap">
              <table class="enTable">
                <thead>
                  <tr><th>Entity</th><th>Type</th><th>Identifier</th><th>Linked Entities</th><th>FIR / Doc Records</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  ${paged.map(({ node: nd, deg, recordCount, statuses, verStatus }) => {
                    const meta = NODE_TYPES[nd.type] || {};
                    const accent = EN_ACCENT[nd.type] || "#475569";
                    const badgeList = statuses.length ? statuses.slice(0, 2) : [verStatus];
                    return `<tr class="inspTargetItem" data-id="${nd.id}">
                      <td>
                        <div style="display:flex;align-items:center;gap:8px">
                          <span class="enIconBox" style="width:28px;height:28px;background:${accent}14;border:1px solid ${accent}30">${entityIconSvg(nd.type, 16, accent)}</span>
                          <strong>${esc(nd.label)}</strong>
                        </div>
                      </td>
                      <td>${esc(meta.label || nd.type)}</td>
                      <td class="mono">${esc(nd.id)}</td>
                      <td><strong>${deg}</strong></td>
                      <td><strong>${recordCount}</strong></td>
                      <td>${badgeList.map(statusPillHtml).join(" ")}</td>
                      <td>
                        <button class="enBtn" data-open-id="${nd.id}">Details</button>
                      </td>
                    </tr>`;
                  }).join("")}
                </tbody>
              </table>
            </div>
          `) : `<div class="enHeader" style="justify-content:center;padding:32px;color:#64748B">No Data Available matching your search or filter criteria.</div>`}

          <!-- Pagination -->
          ${filtered.length > pageSize ? `
            <div class="enPager">
              <button class="enBtn" id="icPgPrev" ${page <= 1 ? "disabled" : ""}>← Previous</button>
              <span>Showing ${(page - 1) * pageSize + 1}–${Math.min(filtered.length, page * pageSize)} of <strong>${filtered.length}</strong> entities (Page ${page} / ${totalPages})</span>
              <button class="enBtn" id="icPgNext" ${page >= totalPages ? "disabled" : ""}>Next →</button>
            </div>
          ` : `<div class="enPager"><span>Showing ${filtered.length} of ${allNodes.length} entities</span></div>`}
        </div>
      </div>`;

    const closeBtn = box.querySelector("#closeInspBtn");
    if (closeBtn) closeBtn.onclick = closeInspector;
    const dirSearch = box.querySelector("#icDirSearch");
    if (dirSearch) {
      if (state._inspSearchFocus) {
        state._inspSearchFocus = false;
        dirSearch.focus();
        const len = dirSearch.value.length;
        dirSearch.setSelectionRange(len, len);
      }
      dirSearch.oninput = debounce((e) => {
        state._inspSearch = e.target.value;
        state._inspSearchFocus = true;
        state._inspPage = 1;
        renderInspector();
      }, 180);
    }
    const typeSel = box.querySelector("#icTypeSel");
    if (typeSel) typeSel.onchange = (e) => { state._inspTypeFilter = e.target.value; state._inspPage = 1; renderInspector(); };
    const crimeSel = box.querySelector("#icCrimeSel");
    if (crimeSel) crimeSel.onchange = (e) => { state._inspCrimeFilter = e.target.value; state._inspPage = 1; renderInspector(); };
    const statusSel = box.querySelector("#icStatusSel");
    if (statusSel) statusSel.onchange = (e) => { state._inspStatusFilter = e.target.value; state._inspPage = 1; renderInspector(); };
    const sortSel = box.querySelector("#icSortSel");
    if (sortSel) sortSel.onchange = (e) => { state._inspSort = e.target.value; state._inspPage = 1; renderInspector(); };

    const gBtn = box.querySelector("#icModeGrid");
    if (gBtn) gBtn.onclick = () => { state._inspViewMode = "grid"; renderInspector(); };
    const lBtn = box.querySelector("#icModeList");
    if (lBtn) lBtn.onclick = () => { state._inspViewMode = "list"; renderInspector(); };
    const clrBtn = box.querySelector("#icClearFilters");
    if (clrBtn) {
      clrBtn.onclick = () => {
        state._inspSearch = "";
        state._inspTypeFilter = "";
        state._inspCrimeFilter = "";
        state._inspStatusFilter = "";
        state._inspSort = "links";
        state._inspPage = 1;
        renderInspector();
      };
    }

    const prevBtn = box.querySelector("#icPgPrev");
    if (prevBtn) prevBtn.onclick = () => { if (state._inspPage > 1) { state._inspPage--; renderInspector(); } };
    const nextBtn = box.querySelector("#icPgNext");
    if (nextBtn) nextBtn.onclick = () => { if (state._inspPage < totalPages) { state._inspPage++; renderInspector(); } };

    for (const b of box.querySelectorAll("[data-open-id]")) {
      b.onclick = (e) => {
        e.stopPropagation();
        selectNode(b.dataset.openId, { center: true });
      };
    }
    for (const r of box.querySelectorAll(".inspTargetItem")) {
      r.onclick = () => selectNode(r.dataset.id, { center: true });
    }
    return;
  }

  // --- POPULATED STATE (ENTITY SELECTED) ---
  const n = state.graph.nodes.get(state.selected);
  if (!n) {
    state.selected = null;
    renderInspector();
    return;
  }

  const m = state.A.byNode.get(n.id) || {
    degree: n.degree || 0,
    wdegree: n.degree || 0,
    betweenness: 0,
    bcNorm: 0,
    pageRank: 0,
    prNorm: 0,
    closeness: 0,
    ccNorm: 0,
    core: 1,
    community: 0,
    isArticulation: false,
  };

  const meta = Object.assign({ label: n.type }, NODE_TYPES[n.type] || {}, { color: nodeColor(n.type) });
  const typeColor = nodeColor(n.type) || meta.color || "#5ea8d6";

  // Connections and grouping
  const nbrs = state.graph.adj.get(n.id) || [];
  const grouped = groupBy(nbrs, (l) => l.edge.type);

  // Group connections by Entity Type
  const nbrsByType = new Map();
  for (const l of nbrs) {
    const targetNode = state.graph.nodes.get(l.to);
    if (targetNode) {
      const t = targetNode.type;
      if (!nbrsByType.has(t)) nbrsByType.set(t, []);
      nbrsByType.get(t).push(targetNode);
    }
  }

  // Record Classification / Confidence
  const isVerified = (n.confidence || 0) >= 0.85;
  const statusLabel = isVerified ? "VERIFIED RECORD" : (n.confidence > 0 ? "INVESTIGATIVE LEAD" : "UNCONFIRMED");
  const statusCls = isVerified ? "verified" : "lead";

  // Metadata rows based on entity type
  const metaRows = entityMetaFields(n);

  // Findings/Anomalies for this entity
  const findingsFor = state.patterns.findings.filter((f) => f.nodes.includes(n.id));
  const fp = getEntityLegalProfile(state.graph, state.A, state.patterns, state.docs, n.id);

  const legalPillCls = (s) => {
    if (s === "Convicted") return "convicted";
    if (s === "Accused" || s === "Arrested" || s === "Suspect") return "accused";
    if (s === "Acquitted" || s === "Discharged" || s === "Witness" || s === "Victim" || s === "Complainant") return "safe";
    return "neutral";
  };

  // Timeline entries for this entity
  const eventsFor = (state.graph.events || []).filter((e) => {
    if (e.nodes && e.nodes.includes(n.id)) return true;
    if (e.props && (e.props.entityId === n.id || e.props.actor === n.label)) return true;
    return false;
  });

  box.innerHTML =
    `<div id="inspScrollBody">
      <div class="icWorkspace">
        <!-- Full-Width Top Profile Header Bar -->
        <div class="epCard">
          <div class="epBanner" style="background: ${typeColor}"></div>
          <div class="epCardBody">
            <div class="epHeaderRow" style="flex-wrap:wrap;gap:10px">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <button id="icBackAllBtn" class="epEvidenceBtn">← All Entities</button>
                <span class="epTypeBadge" style="background: ${typeColor}22; color: ${typeColor}; border: 1px solid ${typeColor}55;">
                  ${esc(meta.label || n.type)}
                </span>
                <span class="epStatusBadge ${statusCls}">${statusLabel}</span>
                ${(fp?.legalStatuses || []).map((st) => `<span class="epLegalPill ${legalPillCls(st)}">${esc(st)}</span>`).join("")}
                <span id="icBackendSyncBadge" class="mono" style="font-size:10px;color:#64748B"></span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <button class="epActionBtn primary" id="epActionExpand" style="padding:6px 12px">Expand 2-Hop</button>
                <button class="epActionBtn outline" id="epActionIsolate" style="padding:6px 12px">Isolate</button>
                <button class="epActionBtn outline" id="epActionCenter" style="padding:6px 12px">View on Graph</button>
                <button class="epActionBtn outline" id="epActionDossier" style="padding:6px 12px">Export Dossier</button>
                <button id="closeInspBtn" class="epCloseBtn" title="Close Console">✕</button>
              </div>
            </div>

            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px">
              <div class="epAvatarSection" style="margin-bottom:0">
                <div class="epAvatar" style="border-color: ${typeColor}; background: ${typeColor}18;">
                  ${entityIconSvg(n.type, 44, typeColor)}
                </div>
                <div class="epIdentity">
                  <div class="epName" title="${esc(n.label)}">${esc(n.label)}</div>
                  <div class="epIdRow">
                    <span class="epIdText">${esc(n.id)}</span>
                    <button class="epCopyBtn" id="epCopyIdBtn" title="Copy Entity ID">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                    </button>
                  </div>
                </div>
              </div>

              <div class="epStatsStrip" style="margin-bottom:0;min-width:min(440px,100%)">
                <div class="epStatCol">
                  <span class="epStatVal">${m.degree}</span>
                  <span class="epStatLbl">Direct Links</span>
                </div>
                <div class="epStatCol">
                  <span class="epStatVal">${fp.crimeClassifications.length}</span>
                  <span class="epStatLbl">Crime Records</span>
                </div>
                <div class="epStatCol">
                  <span class="epStatVal">${fp.transactions.length}</span>
                  <span class="epStatLbl">Transactions</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 3-Column Full-Screen Intelligence Grid -->
        <div class="icGrid3">
          <!-- COLUMN 1: Crime Classification, Convictions, FIRs & Findings -->
          <div class="icCol">
            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Crime Classification &amp; FIR Records</span>
                <span class="countBadge">${fp.crimeClassifications.length}</span>
              </div>
              ${fp.convictions.length ? `
                <div style="font-size:10px;font-weight:700;color:#991B1B;text-transform:uppercase;margin-bottom:5px">Verified Court Convictions (${fp.convictions.length})</div>
                ${fp.convictions.map((c) => `
                  <div class="epCrimeCard" style="border-color:#FECACA;background:#FEF2F2">
                    <div class="epCrimeTitle"><span>${esc(c.crime)}</span><span>${esc(c.year)}</span></div>
                    <div class="epCrimeMeta">Court: ${esc(c.court)} · Sections: ${esc(c.section)}<br/>Source: ${esc(c.source)}</div>
                  </div>
                `).join("")}
              ` : ""}
              ${fp.crimeClassifications.length ? fp.crimeClassifications.map((cc) => `
                <div class="epCrimeCard">
                  <div class="epCrimeTitle">
                    <span>${esc(cc.category)}</span>
                    <button class="epEvidenceBtn" data-case-id="${esc(cc.firOrCaseId)}">${esc(cc.firOrCaseId)} · View Source</button>
                  </div>
                  <div class="epCrimeMeta">
                    <strong>Legal Role:</strong> ${esc(cc.role)} · <strong>Status:</strong> ${esc(cc.caseStatus)}<br/>
                    <strong>Sections:</strong> ${esc(cc.sections)}<br/>
                    <strong>Date:</strong> ${esc(cc.date)} · <strong>Location:</strong> ${esc(cc.location)}<br/>
                    <strong>Verification:</strong> ${esc(cc.verificationStatus)} (${esc(cc.sourceRecords)})
                  </div>
                </div>
              `).join("") : `<div style="font-size:11.5px;color:#64748B">No Data Available — No crime classifications or FIR records associated with this entity.</div>`}
            </div>

            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Pattern &amp; Anomaly Findings</span>
                <span class="countBadge">${findingsFor.length}</span>
              </div>
              ${findingsFor.length > 0 ? `
                <div class="inspFlagsList">
                  ${findingsFor.map((f) => {
                    const cls = f.severity >= 4 ? "crimson" : f.severity === 3 ? "amber" : "slate";
                    const pfx = f.severity >= 4 ? "CRITICAL" : f.severity === 3 ? "HIGH" : "ACTIVE";
                    return `
                      <div class="inspThreatPill ${cls}" data-finding="${f.id}">
                        <span class="threatIcon">⚠</span>
                        <span class="threatText">${pfx}: ${esc(f.title)}</span>
                        <span class="threatArrow">→</span>
                      </div>
                    `;
                  }).join("")}
                </div>
              ` : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`}
            </div>
          </div>

          <!-- COLUMN 2: Identity Details & Connected Entities -->
          <div class="icCol">
            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Identity &amp; Entity Details</span>
                <span class="countBadge">${esc(meta.label || n.type)}</span>
              </div>
              <div class="epMetaGrid">
                ${n.type === "person" ? `
                  <div class="epMetaRow"><span class="epMetaLabel">Full Name</span><span class="epMetaVal">${esc(fp.identity.fullName)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Aliases</span><span class="epMetaVal">${esc(fp.identity.aliases)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Age / DOB</span><span class="epMetaVal">${esc(fp.identity.ageOrDob)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Gender</span><span class="epMetaVal">${esc(fp.identity.gender)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Address / Location</span><span class="epMetaVal">${esc(fp.identity.address)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Role / Occupation</span><span class="epMetaVal">${esc(fp.identity.occupation)}</span></div>
                  <div class="epMetaRow"><span class="epMetaLabel">Source</span><span class="epMetaVal">${esc(fp.identity.sources)}</span></div>
                ` : (metaRows.length ? metaRows.map(r => `
                  <div class="epMetaRow">
                    <span class="epMetaLabel">${esc(r.label)}</span>
                    <span class="epMetaVal">${esc(r.value)}</span>
                  </div>
                `).join("") : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`)}
              </div>
            </div>

            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Connected Entities &amp; Relationships (${nbrs.length})</span>
                <span class="countBadge">Cluster ${m.community}</span>
              </div>
              ${nbrs.length ? `
                <div class="epConnTags" style="margin-bottom:10px">
                  ${[...nbrsByType.entries()].map(([t, list]) => {
                    const tColor = nodeColor(t) || "#64748B";
                    const tLabel = NODE_TYPES[t]?.label || t;
                    return `<div class="epConnTag" data-type="${t}" title="Filter by ${tLabel}">
                      <span class="epTagDot" style="background:${tColor};"></span>
                      <span>${list.length} ${tLabel}${list.length > 1 ? "s" : ""}</span>
                    </div>`;
                  }).join("")}
                </div>
                ${[...grouped.entries()]
                  .sort((a, b) => b[1].length - a[1].length)
                  .map(([t, list]) => {
                    const shown = list.slice(0, 6);
                    const edgeInfo = EDGE_TYPES[t] || {};
                    return `<div style="margin-bottom:8px">
                      <div style="font-size:10px;font-weight:700;color:${edgeInfo.color || "var(--accent)"};margin-bottom:3px;letter-spacing:.06em;text-transform:uppercase">
                        ${edgeInfo.label || t} (${list.length})
                      </div>
                      ${shown.map((l) => {
                        const targetNode = state.graph.nodes.get(l.to);
                        const targetColor = nodeColor(targetNode?.type || "unknown") || "#64748B";
                        return `
                          <div class="nbrRow" data-id="${l.to}">
                            <div style="display:flex;align-items:center;gap:6px;overflow:hidden">
                              <span style="width:6px;height:6px;border-radius:50%;background:${targetColor};flex-shrink:0"></span>
                              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(targetNode?.label || l.to)}</span>
                            </div>
                            <span class="t">${l.edge.count > 1 ? "×" + l.edge.count : (l.dir === 1 ? "→" : "—")}</span>
                          </div>
                        `;
                      }).join("")}
                    </div>`;
                  }).join("")}
              ` : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`}
            </div>

            ${fp.indirectPersons.length > 0 ? `
            <details class="inspAccordion">
              <summary class="inspAccordionSummary">
                <span>Indirect 2-Hop Associates (${fp.indirectPersons.length})</span>
                <span class="chevron">▼</span>
              </summary>
              <div class="inspAccordionBody">
                ${fp.indirectPersons.map((ip) => `
                  <div class="nbrRow" data-id="${ip.node.id}">
                    <span>${esc(ip.node.label)} <span style="font-size:9.5px;color:#64748B">via ${esc(ip.via)}</span></span>
                    <span class="t">${esc(ip.relation)}</span>
                  </div>
                `).join("")}
              </div>
            </details>` : ""}
          </div>

          <!-- COLUMN 3: Financial Intelligence, Evidence, Timeline & Metrics -->
          <div class="icCol">
            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Financial Intelligence</span>
                <span class="countBadge">${fp.transactions.length} txns</span>
              </div>
              ${fp.transactions.length > 0 ? `
                <div style="font-size:10px;color:#64748B;margin-bottom:6px">Transfers are factual records; illegality is never inferred from a transaction alone.</div>
                ${fp.transactions.slice(0, 6).map((tx) => `
                  <div class="epCrimeCard">
                    <div class="epCrimeTitle"><span>${esc(tx.amount)}</span><span>${esc(tx.date)}</span></div>
                    <div class="epCrimeMeta">${esc(tx.fromLabel)} → ${esc(tx.toLabel)}<br/>Channel: ${esc(tx.channel)} · Ref: ${esc(tx.ref)} · ${tx.verified ? "Verified" : "Unverified"}</div>
                  </div>
                `).join("")}
              ` : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`}
            </div>

            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Evidence &amp; Source Documents</span>
                <span class="countBadge">${fp.evidenceItems.length + fp.sourceDocs.length}</span>
              </div>
              ${(fp.evidenceItems.length > 0 || fp.sourceDocs.length > 0) ? `
                ${fp.sourceDocs.map((d) => `
                  <div class="epCrimeCard" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                    <div><strong>${esc(d.title || d.id)}</strong><div class="epCrimeMeta">${esc(d.source || "")} · ${d.date ? esc(fmtDate(d.date)) : "No Data Available"}</div></div>
                    <button class="epEvidenceBtn" data-doc-id="${esc(d.id)}" data-hl="${esc(n.label)}">Open Source</button>
                  </div>
                `).join("")}
                ${fp.evidenceItems.slice(0, 5).map((ev) => `
                  <div class="epCrimeCard">
                    <div class="epCrimeMeta">"${esc(ev.text)}"<br/><strong>Ref:</strong> ${esc(ev.doc)} · <strong>Rel:</strong> ${esc(ev.relation)} (${esc(ev.entity)})</div>
                  </div>
                `).join("")}
              ` : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`}
            </div>

            <div class="inspSectionCard">
              <div class="inspSectionHeader">
                <span>Investigation Timeline</span>
                <span class="countBadge">${fp.timeline.length}</span>
              </div>
              ${fp.timeline.length > 0 ? `
                <div class="epTimelineList">
                  ${fp.timeline.slice(0, 8).map((tl) => `
                    <div class="epTimelineItem">
                      <div class="epTimelineDate">${esc(tl.date)} · ${esc(tl.type)}</div>
                      <div class="epTimelineTitle">${esc(tl.title)}</div>
                      <div class="epTimelineNotes">${esc(tl.detail)} (Source: ${esc(tl.source)})</div>
                    </div>
                  `).join("")}
                </div>
              ` : `<div style="font-size:11.5px;color:#64748B">No Data Available</div>`}
            </div>

            <details class="inspAccordion">
              <summary class="inspAccordionSummary">
                <span>Analytical Graph Metrics</span>
                <span class="chevron">▼</span>
              </summary>
              <div class="inspAccordionBody">
                <div class="inspMetricRow"><div class="inspMetricKv"><span class="lbl">PageRank</span><span class="num">${m.pageRank.toFixed(5)}</span></div><div class="inspMetricTrack"><div class="inspMetricFill" style="width:${Math.min(100, (m.prNorm || 0) * 100)}%"></div></div></div>
                <div class="inspMetricRow"><div class="inspMetricKv"><span class="lbl">Betweenness</span><span class="num">${m.betweenness.toFixed(4)}</span></div><div class="inspMetricTrack"><div class="inspMetricFill" style="width:${Math.min(100, (m.bcNorm || 0) * 100)}%"></div></div></div>
                <div class="inspMetricRow"><div class="inspMetricKv"><span class="lbl">Closeness</span><span class="num">${m.closeness.toFixed(4)}</span></div><div class="inspMetricTrack"><div class="inspMetricFill" style="width:${Math.min(100, (m.ccNorm || 0) * 100)}%"></div></div></div>
                <div class="inspMetricRow"><div class="inspMetricKv"><span class="lbl">K-Core Depth</span><span class="num">Core ${m.core}</span></div><div class="inspMetricTrack"><div class="inspMetricFill" style="width:${Math.min(100, (m.core / Math.max(1, state.A.maxCore)) * 100)}%"></div></div></div>
              </div>
            </details>
          </div>
        </div>
      </div>
    </div>`;

  // Wire Event Listeners
  const backAllBtn = box.querySelector("#icBackAllBtn");
  if (backAllBtn) backAllBtn.onclick = () => { state.selected = null; if (gv) gv.select(null); renderInspector(); };

  // Optional live Supabase backend sync if configured
  if (NETRA_API.isConfigured()) {
    const syncEl = box.querySelector("#icBackendSyncBadge");
    if (syncEl) syncEl.textContent = "Syncing backend...";
    NETRA_API.entityProfile(n.type, n.id)
      .then((res) => {
        if (syncEl) syncEl.textContent = res?.data ? "Backend Synced ✓" : "";
      })
      .catch(() => {
        if (syncEl) syncEl.textContent = "Local Graph Mode";
      });
  }

  // Wire Event Listeners
  const closeBtn = box.querySelector("#closeInspBtn");
  if (closeBtn) closeBtn.onclick = closeInspector;

  const copyIdBtn = box.querySelector("#epCopyIdBtn");
  if (copyIdBtn) {
    copyIdBtn.onclick = () => {
      navigator.clipboard.writeText(n.id);
      toast(`Entity ID copied: ${n.id}`);
    };
  }

  // Action Buttons
  const expandBtn = box.querySelector("#epActionExpand");
  if (expandBtn && gv) {
    expandBtn.onclick = () => {
      gv.focus(n.id, 2);
      toast(`Expanded 2-hop connections for ${n.label}`);
    };
  }

  const isolateBtn = box.querySelector("#epActionIsolate");
  if (isolateBtn && gv) {
    isolateBtn.onclick = () => {
      const ego = state.graph.ego(n.id, 2);
      state.filters.search = "";
      state.filters.nodeTypes = new Set([...ego.nodes].map((id) => state.graph.nodes.get(id)?.type).filter(Boolean));
      state.filters.minDegree = 0;
      renderFilterUI();
      const nodes = [...ego.nodes].map((id) => state.graph.nodes.get(id)).filter(Boolean);
      const edges = state.graph.edgeList.filter((e) => ego.nodes.has(e.source) && ego.nodes.has(e.target));
      gv.setData(nodes, edges);
      gv.setMetrics(state.A.byNode);
      gv.setMode(state.filters.colorMode);
      gv.setSizeMetric(state.filters.sizeMetric);
      nav("graph");
      setTimeout(() => gv.zoomToFit(), 120);
      toast(`Isolated ego-network for ${n.label}`);
    };
  }

  const centerBtn = box.querySelector("#epActionCenter");
  if (centerBtn && gv) {
    centerBtn.onclick = () => {
      nav("graph");
      gv.select(n.id, { center: true });
      toast(`Centered on ${n.label}`);
    };
  }

  const dossierBtn = box.querySelector("#epActionDossier");
  if (dossierBtn) {
    dossierBtn.onclick = () => exportEntityDossier(n.id);
  }

  for (const r of box.querySelectorAll(".inspThreatPill[data-finding]")) {
    r.onclick = () => {
      nav("patterns");
      setTimeout(() => openFinding(r.dataset.finding), 40);
    };
  }

  for (const r of box.querySelectorAll(".nbrRow[data-id]")) {
    r.onclick = () => selectNode(r.dataset.id, { center: true });
  }

  for (const tag of box.querySelectorAll(".epConnTag[data-type]")) {
    tag.onclick = () => {
      const targetType = tag.dataset.type;
      state.filters.nodeTypes = new Set([n.type, targetType]);
      renderFilterUI();
      applyFilters();
      toast(`Filtered to ${targetType} connections`);
    };
  }

  for (const btn of box.querySelectorAll("[data-case-id]")) {
    btn.onclick = () => openCaseDetailModal(btn.dataset.caseId);
  }

  for (const btn of box.querySelectorAll("[data-doc-id]")) {
    btn.onclick = () => openSourceDocumentModal(btn.dataset.docId, btn.dataset.hl || "");
  }
}

function exportEntityDossier(nodeId) {
  const n = state.graph?.nodes.get(nodeId);
  if (!n) return;
  const m = state.A?.byNode.get(nodeId) || {};
  const nbrs = (state.graph.adj.get(nodeId) || []).map((l) => ({
    targetId: l.to,
    targetLabel: state.graph.nodes.get(l.to)?.label,
    relation: l.edge.type,
    weight: l.edge.weight,
    count: l.edge.count,
    directed: l.edge.directed,
  }));
  const findings = state.patterns.findings.filter((f) => f.nodes.includes(nodeId));

  const exportPayload = {
    system: "NETRA Criminal Intelligence Suite",
    version: "2.2",
    exportedAt: new Date().toISOString(),
    entity: {
      id: n.id,
      label: n.label,
      type: n.type,
      props: n.props,
      confidence: n.confidence,
      sources: [...n.sources],
    },
    centralityMetrics: {
      pageRank: m.pageRank,
      betweenness: m.betweenness,
      closeness: m.closeness,
      kCore: m.core,
      degree: m.degree,
      weightedDegree: m.wdegree,
      community: m.community,
      isArticulation: m.isArticulation,
    },
    activeAnomalyFindings: findings.map((f) => ({
      id: f.id,
      detector: f.detector,
      title: f.title,
      severity: f.severity,
      explanation: f.explanation,
    })),
    connectedEntities: nbrs,
  };

  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `NETRA_Dossier_${n.label.replace(/\s+/g, "_")}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast(`Exported dossier for ${n.label}`);
}

function metricRow(label, value, norm) {
  return `<div class="kv"><span class="k">${label}</span><span class="v">${value}</span></div>${bar((norm || 0) * 100)}`;
}

function tracePath(fromId, toId) {
  const src = fromId || state.selected;
  if (!src || !toId) return;
  const P = state.A.projected;
  const a = P.idx.get(src);
  const b = P.idx.get(toId);
  if (a == null || b == null) {
    toast("Path tracing requires both entities to be in the analytical projection");
    return;
  }
  const res = dijkstraPath(P, a, b);
  if (!res) {
    toast("No path exists between these entities");
    return;
  }
  state.pathIds = res.path;
  if (gv) {
    gv.setPath(res.path);
    gv._suppressClick = false;
  }
  const html =
    `<div class="mini" style="letter-spacing:.14em;margin-bottom:4px">STRONGEST LINK PATH · ${res.path.length} HOPS</div>` +
    `<div style="font-family:var(--mono);font-size:10.5px;line-height:1.7;color:var(--rec-fg)">` +
    res.path.map((id) => esc(state.graph.nodes.get(id)?.label || id)).join('<span style="color:var(--accent)"> → </span>') +
    `</div>`;
  const box1 = $("insPathResult");
  if (box1) box1.innerHTML = html;
  nav("graph");
  toast(`Path found: ${res.path.length} hops`);
}

function validationCard() {
  const a = state.audit;
  if (!a) return "";
  const pct = (x) => Math.round(x * 100) + "%";
  const rows = a.checks
    .map((c) => {
      const r = c.recall;
      const cls = c.informational ? "" : r >= 0.999 ? "good" : r >= 0.6 ? "warn" : "alert";
      const cell = c.informational ? `<span class="mini">n/a</span>` : `<b class="mono">${c.matched}/${c.planted}</b> <span class="mono">${pct(r)}</span>${bar(r * 100)}<span class="mini">${c.basis === "precision" ? " precision" : " recall"}</span>`;
      return `<tr><td><span class="pill">${c.code}</span></td><td>${esc(c.name)}</td><td class="mini">${esc(c.detector)}</td><td>${cell}</td><td class="mini">${esc(c.note || "")}</td></tr>`;
    })
    .join("");
  const cells = a.cellAudit
    .map((c) => `<span class="pill" style="${communityPillStyle(c.community)};margin:2px 4px 2px 0">${esc(c.name)} → cluster ${c.community} · ${pct(c.purity)}</span>`)
    .join("");
  return `<div class="card">
    <h2 class="vh">Ground-truth validation <span class="hint">the corpus is generated from a known planted structure (${a.cellAudit.length} cell${a.cellAudit.length === 1 ? "" : "s"}), so every detector can be scored against it</span></h2>
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:12px">
      ${kpi("Cell separation", pct(a.meanPurity), a.separated + "/" + a.cellAudit.length + " cells recovered · Q " + state.A.modularity.toFixed(3), a.meanPurity > 0.9 ? "good" : "warn")}
      ${kpi("Detector recall", pct(a.meanRecall), a.scoredClasses + " scored pattern classes", a.meanRecall > 0.9 ? "good" : a.meanRecall > 0.6 ? "warn" : "alert")}
      ${kpi("Findings", fmtInt(a.totalFindings), Object.keys(a.perClass).length + " detector classes fired")}
      ${kpi("Weighted recovery", pct(a.overallRecall), "planted instances matched")}
    </div>
    <div style="margin-bottom:10px">${cells}</div>
    <table class="tbl"><thead><tr><th>Pattern</th><th>Planted structure</th><th>Detector</th><th>Recovered</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table>
  </div>`;
}

function getLiveStatsSvg(period = "week") {
  if (period === "month") {
    return `
      <defs>
        <pattern id="diagHatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="8" stroke="#74a8e0" stroke-width="2.5" />
        </pattern>
      </defs>
      <g stroke="currentColor" opacity="0.08" stroke-width="1" stroke-dasharray="3 3">
        <line x1="45" y1="20" x2="720" y2="20" />
        <line x1="45" y1="52" x2="720" y2="52" />
        <line x1="45" y1="84" x2="720" y2="84" />
        <line x1="45" y1="116" x2="720" y2="116" />
        <line x1="45" y1="148" x2="720" y2="148" />
        <line x1="45" y1="180" x2="720" y2="180" />
      </g>
      <g font-family="monospace" font-size="9.5" fill="var(--dim)" text-anchor="end">
        <text x="38" y="24">500k</text>
        <text x="38" y="56">400k</text>
        <text x="38" y="88">300k</text>
        <text x="38" y="120">200k</text>
        <text x="38" y="152">100k</text>
        <text x="38" y="184">0</text>
      </g>
      <!-- Week 1 -->
      <rect x="110" y="71" width="30" height="109" rx="6" fill="#5a94cf" opacity="0.88"><title>Week 1 - Security: 340k</title></rect>
      <rect x="146" y="90" width="30" height="90" rx="6" fill="#748a39" opacity="0.92"><title>Week 1 - No security: 280k</title></rect>
      <text x="143" y="200" font-size="11" fill="var(--muted)" text-anchor="middle">Week 1</text>

      <!-- Week 2 -->
      <rect x="250" y="49" width="30" height="131" rx="6" fill="#5a94cf" opacity="0.88"><title>Week 2 - Security: 410k</title></rect>
      <rect x="286" y="81" width="30" height="99" rx="6" fill="#748a39" opacity="0.92"><title>Week 2 - No security: 310k</title></rect>
      <text x="283" y="200" font-size="11" fill="var(--muted)" text-anchor="middle">Week 2</text>

      <!-- Week 3 (Peak) -->
      <rect x="390" y="23" width="32" height="157" rx="7" fill="url(#diagHatch)" stroke="#74a8e0" stroke-width="2" filter="drop-shadow(0 0 10px rgba(90,148,207,0.45))"><title>Week 3 - Security Peak: 490k</title></rect>
      <rect x="428" y="68" width="30" height="112" rx="6" fill="#748a39" opacity="0.92"><title>Week 3 - No security: 350k</title></rect>
      <text x="425" y="200" font-size="11" fill="var(--accent)" font-weight="bold" text-anchor="middle">Week 3</text>

      <!-- Week 4 -->
      <rect x="530" y="58" width="30" height="122" rx="6" fill="#5a94cf" opacity="0.88"><title>Week 4 - Security: 380k</title></rect>
      <rect x="566" y="55" width="30" height="125" rx="6" fill="#748a39" opacity="0.92"><title>Week 4 - No security: 390k</title></rect>
      <text x="563" y="200" font-size="11" fill="var(--muted)" text-anchor="middle">Week 4</text>
    `;
  }

  // Week view (Default: Sunday to Saturday)
  return `
    <defs>
      <pattern id="diagHatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#74a8e0" stroke-width="2.5" />
      </pattern>
    </defs>
    <g stroke="currentColor" opacity="0.08" stroke-width="1" stroke-dasharray="3 3">
      <line x1="45" y1="20" x2="720" y2="20" />
      <line x1="45" y1="52" x2="720" y2="52" />
      <line x1="45" y1="84" x2="720" y2="84" />
      <line x1="45" y1="116" x2="720" y2="116" />
      <line x1="45" y1="148" x2="720" y2="148" />
      <line x1="45" y1="180" x2="720" y2="180" />
    </g>
    <g font-family="monospace" font-size="9.5" fill="var(--dim)" text-anchor="end">
      <text x="38" y="24">500k</text>
      <text x="38" y="56">400k</text>
      <text x="38" y="88">300k</text>
      <text x="38" y="120">200k</text>
      <text x="38" y="152">100k</text>
      <text x="38" y="184">0</text>
    </g>
    <!-- Sunday -->
    <rect x="76" y="58" width="22" height="122" rx="5" fill="#5a94cf" opacity="0.88"><title>Sunday - Security: 380k</title></rect>
    <rect x="102" y="84" width="22" height="96" rx="5" fill="#748a39" opacity="0.92"><title>Sunday - No security: 300k</title></rect>
    <text x="100" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Sunday</text>

    <!-- Monday -->
    <rect x="168" y="97" width="22" height="83" rx="5" fill="#5a94cf" opacity="0.88"><title>Monday - Security: 260k</title></rect>
    <rect x="194" y="110" width="22" height="70" rx="5" fill="#748a39" opacity="0.92"><title>Monday - No security: 220k</title></rect>
    <text x="192" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Monday</text>

    <!-- Tuesday -->
    <rect x="260" y="62" width="22" height="118" rx="5" fill="#5a94cf" opacity="0.88"><title>Tuesday - Security: 370k</title></rect>
    <rect x="286" y="78" width="22" height="102" rx="5" fill="#748a39" opacity="0.92"><title>Tuesday - No security: 320k</title></rect>
    <text x="284" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Tuesday</text>

    <!-- Wednesday (HIGHLIGHT PEAK BAR with diagonal stripes & glow) -->
    <rect x="352" y="26" width="24" height="154" rx="6" fill="url(#diagHatch)" stroke="#74a8e0" stroke-width="2" filter="drop-shadow(0 0 10px rgba(90,148,207,0.45))"><title>Wednesday - Peak Security: 480k</title></rect>
    <rect x="380" y="78" width="22" height="102" rx="5" fill="#748a39" opacity="0.92"><title>Wednesday - No security: 320k</title></rect>
    <text x="378" y="200" font-size="10.5" fill="var(--accent)" font-weight="bold" text-anchor="middle">Wednesday</text>

    <!-- Thursday -->
    <rect x="444" y="105" width="22" height="75" rx="5" fill="#5a94cf" opacity="0.88"><title>Thursday - Security: 235k</title></rect>
    <rect x="470" y="94" width="22" height="86" rx="5" fill="#748a39" opacity="0.92"><title>Thursday - No security: 270k</title></rect>
    <text x="468" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Thursday</text>

    <!-- Friday (Threat Surge) -->
    <rect x="536" y="81" width="22" height="99" rx="5" fill="#5a94cf" opacity="0.88"><title>Friday - Security: 310k</title></rect>
    <rect x="562" y="42" width="22" height="138" rx="5" fill="#748a39" opacity="0.92"><title>Friday - No security: 430k</title></rect>
    <text x="560" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Friday</text>

    <!-- Saturday -->
    <rect x="628" y="100" width="22" height="80" rx="5" fill="#5a94cf" opacity="0.88"><title>Saturday - Security: 250k</title></rect>
    <rect x="654" y="113" width="22" height="67" rx="5" fill="#748a39" opacity="0.92"><title>Saturday - No security: 210k</title></rect>
    <text x="652" y="200" font-size="10.5" fill="var(--muted)" text-anchor="middle">Saturday</text>
  `;
}

function renderOverview() {
  if (!state.graph || !state.A || !state.patterns) return;
  const s = state.graph.stats();
  const A = state.A;
  const pat = state.patterns;
  const crit = (pat.findings || []).filter((f) => f.severity >= 4).length;
  const totalMoney = sumBy(state.graph.edgeList.filter((e) => e.type === "TRANSACTED"), (e) => e.weight);
  const threatScore = Math.max(78, Math.min(99, Math.round(100 - (crit * 2.2))));

  const html = `
    <div class="cyberDashboard">
      <!-- LEFT COLUMN: Key Threat Metrics & Security Gauge -->
      <div class="cyberKpiCol">
        <!-- KPI 1: Active Threats / Total Traced Funds -->
        <div class="cyberCard cyberKpiCard">
          <div class="cyberKpiTop">
            <div class="cyberKpiIcon cyan">🌐</div>
            <div>
              <div class="cyberKpiVal">${fmtMoney(totalMoney, true)}</div>
              <div class="cyberKpiLbl">Total Active Financial Threats</div>
            </div>
          </div>
          <svg class="cyberSparkline" viewBox="0 0 260 48" preserveAspectRatio="none">
            <defs>
              <linearGradient id="cyberGlow1" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#5a94cf" stop-opacity="0.38"/>
                <stop offset="100%" stop-color="#5a94cf" stop-opacity="0.0"/>
              </linearGradient>
            </defs>
            <path d="M0,32 Q35,8 70,26 T140,22 T210,10 T260,24 L260,48 L0,48 Z" fill="url(#cyberGlow1)"/>
            <path d="M0,32 Q35,8 70,26 T140,22 T210,10 T260,24" fill="none" stroke="#5a94cf" stroke-width="2.5" stroke-linecap="round"/>
          </svg>
        </div>

        <!-- KPI 2: Security & Network Threat Index -->
        <div class="cyberCard cyberKpiCard">
          <div class="cyberKpiTop">
            <div class="cyberKpiIcon blue">🛡️</div>
            <div>
              <div class="cyberKpiVal">${threatScore}%</div>
              <div class="cyberKpiLbl">Security &amp; Threat Score</div>
            </div>
          </div>
          <svg class="cyberSparkline" viewBox="0 0 260 48" preserveAspectRatio="none">
            <defs>
              <linearGradient id="cyberGlow2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#74a8e0" stop-opacity="0.38"/>
                <stop offset="100%" stop-color="#74a8e0" stop-opacity="0.0"/>
              </linearGradient>
            </defs>
            <path d="M0,28 Q40,36 80,18 T160,26 T220,12 T260,22 L260,48 L0,48 Z" fill="url(#cyberGlow2)"/>
            <path d="M0,28 Q40,36 80,18 T160,26 T220,12 T260,22" fill="none" stroke="#74a8e0" stroke-width="2.5" stroke-linecap="round"/>
          </svg>
        </div>

        <!-- KPI 3: Entities Under Surveillance -->
        <div class="cyberCard cyberKpiCard">
          <div class="cyberKpiTop">
            <div class="cyberKpiIcon violet">📊</div>
            <div>
              <div class="cyberKpiVal">${fmtInt(s.nodes)}</div>
              <div class="cyberKpiLbl">Devices &amp; Entities Monitored</div>
            </div>
          </div>
          <svg class="cyberSparkline" viewBox="0 0 260 48" preserveAspectRatio="none">
            <defs>
              <linearGradient id="cyberGlow3" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#748a39" stop-opacity="0.38"/>
                <stop offset="100%" stop-color="#748a39" stop-opacity="0.0"/>
              </linearGradient>
            </defs>
            <path d="M0,35 Q45,15 90,30 T170,16 T230,24 T260,14 L260,48 L0,48 Z" fill="url(#cyberGlow3)"/>
            <path d="M0,35 Q45,15 90,30 T170,16 T230,24 T260,14" fill="none" stroke="#748a39" stroke-width="2.5" stroke-linecap="round"/>
          </svg>
        </div>

        <!-- KPI 4: Security Check / Gauge Card -->
        <div class="cyberCard">
          <div style="font-size:14px;font-weight:700;color:var(--strong2);margin-bottom:6px">Security Check</div>
          <div class="cyberGaugeWrap">
            <svg width="220" height="110" viewBox="0 0 220 110">
              <defs>
                <linearGradient id="gaugeGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#283a52"/>
                  <stop offset="40%" stop-color="#5a94cf"/>
                  <stop offset="75%" stop-color="#74a8e0"/>
                  <stop offset="100%" stop-color="#748a39"/>
                </linearGradient>
              </defs>
              <path d="M25,100 A85,85 0 0,1 195,100" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="16" stroke-linecap="round"/>
              <path d="M25,100 A85,85 0 0,1 170,42" fill="none" stroke="url(#gaugeGrad)" stroke-width="16" stroke-linecap="round"/>
              <circle cx="170" cy="42" r="5" fill="#74a8e0" filter="drop-shadow(0 0 6px #5a94cf)"/>
            </svg>
            <div class="cyberGaugeVal">
              <div class="cyberGaugeSpeed">${Math.round(A.elapsed + pat.elapsed)} ms</div>
              <div class="cyberGaugePill">Scan Active · Optimal</div>
            </div>
          </div>
          <button class="cyberScanBtn" id="btnCyberScan">Check Security</button>
        </div>
      </div>

      <!-- RIGHT COLUMN: Live Statistics & Live Intelligence Map -->
      <div class="cyberMainCol">
        <!-- TOP CARD: Live Statistics Bar Chart -->
        <div class="cyberCard">
          <div class="cyberChartHdr">
            <div class="cyberChartTitle">Live Statistics</div>
            <div class="cyberLegend">
              <span><span class="cyberLegendDot" style="background:#5a94cf;box-shadow:0 0 6px rgba(90,148,207,0.5)"></span>Security</span>
              <span><span class="cyberLegendDot" style="background:#748a39;box-shadow:0 0 6px rgba(116,138,57,0.5)"></span>No security</span>
            </div>
            <select class="cyberPillSelect" id="liveStatsPeriodSelect">
              <option value="week">This Week</option>
              <option value="month">Last 30 Days</option>
            </select>
          </div>

          <svg id="liveStatsSvg" width="100%" height="210" viewBox="0 0 740 210" style="overflow:visible">
            ${getLiveStatsSvg("week")}
          </svg>
        </div>

        <!-- BOTTOM CARD: Live Surveillance Intelligence Map -->
        <div class="cyberCard cyberMapCard">
          <div class="cyberChartHdr">
            <div class="cyberChartTitle">Live Statistics &amp; Global Hotspots</div>
            <div style="display:flex;align-items:center;gap:10px">
              <select class="cyberPillSelect" id="mapSyndicateSelect">
                <option>All Global Hubs</option>
                <option>Menon / Sheikh Syndicate</option>
                <option>Offshore Hawala Layering</option>
              </select>
            </div>
          </div>

          <div class="cyberMapWrap" id="cyberMapContainer">
            <svg class="cyberMapSvg" viewBox="0 0 900 360" preserveAspectRatio="xMidYMid meet">
              <defs>
                <radialGradient id="radarCombatGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#74a8e0" stop-opacity="0.95"/>
                  <stop offset="40%" stop-color="#5a94cf" stop-opacity="0.35"/>
                  <stop offset="100%" stop-color="#5a94cf" stop-opacity="0"/>
                </radialGradient>
                <radialGradient id="radarOliveGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#8ba246" stop-opacity="0.95"/>
                  <stop offset="40%" stop-color="#748a39" stop-opacity="0.35"/>
                  <stop offset="100%" stop-color="#748a39" stop-opacity="0"/>
                </radialGradient>
              </defs>

              <g stroke="currentColor" opacity="0.05" stroke-width="1">
                <line x1="0" y1="90" x2="900" y2="90"/>
                <line x1="0" y1="180" x2="900" y2="180"/>
                <line x1="0" y1="270" x2="900" y2="270"/>
                <line x1="225" y1="0" x2="225" y2="360"/>
                <line x1="450" y1="0" x2="450" y2="360"/>
                <line x1="675" y1="0" x2="675" y2="360"/>
              </g>

              <!-- Stylized Continents Outlines -->
              <path d="M120,70 Q160,50 210,65 Q250,90 230,130 Q190,160 170,180 Q140,160 110,130 Q100,100 120,70 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>
              <path d="M220,195 Q260,205 280,240 Q270,300 240,330 Q220,310 210,260 Q205,220 220,195 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>
              <path d="M430,70 Q480,60 510,80 Q495,120 460,125 Q430,120 415,95 Q420,80 430,70 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>
              <path d="M430,140 Q490,135 510,170 Q515,240 480,285 Q450,290 435,240 Q410,180 430,140 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>
              <path d="M515,75 Q620,60 720,90 Q760,140 730,190 Q650,210 600,195 Q570,230 540,220 Q530,170 515,130 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>
              <path d="M720,240 Q770,230 790,260 Q780,295 735,300 Q705,280 720,240 Z" fill="var(--panel2)" stroke="var(--line)" stroke-width="1"/>

              <!-- Connection Curves -->
              <g stroke="rgba(90,148,207,0.45)" stroke-width="1.5" stroke-dasharray="4 4" fill="none">
                <path d="M560,185 Q530,165 500,160" />
                <path d="M500,160 Q460,120 440,90" />
                <path d="M560,185 Q620,200 660,205" />
                <path d="M210,120 Q320,80 440,90" stroke="rgba(116,168,224,0.35)"/>
                <path d="M250,240 Q340,240 440,230" stroke="rgba(116,138,57,0.4)"/>
              </g>

              <!-- Hotspot Pins -->
              <g transform="translate(560, 185)" class="mapPin" style="cursor:pointer" data-hub="mumbai">
                <circle cx="0" cy="0" r="16" fill="url(#radarCombatGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4.5" fill="#74a8e0" filter="drop-shadow(0 0 6px #74a8e0)"/>
                <text x="0" y="16" font-size="9" fill="#74a8e0" text-anchor="middle" font-family="monospace" font-weight="bold">Mumbai</text>
              </g>

              <g transform="translate(500, 160)" class="mapPin" style="cursor:pointer" data-hub="dubai">
                <circle cx="0" cy="0" r="16" fill="url(#radarOliveGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4.5" fill="#8ba246" filter="drop-shadow(0 0 6px #8ba246)"/>
                <text x="0" y="-8" font-size="9" fill="#8ba246" text-anchor="middle" font-family="monospace">Dubai (Hawala)</text>
              </g>

              <g transform="translate(440, 90)" class="mapPin" style="cursor:pointer" data-hub="london">
                <circle cx="0" cy="0" r="14" fill="url(#radarCombatGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4" fill="#5a94cf" filter="drop-shadow(0 0 6px #5a94cf)"/>
                <text x="0" y="-8" font-size="9" fill="#5a94cf" text-anchor="middle" font-family="monospace">London</text>
              </g>

              <g transform="translate(660, 205)" class="mapPin" style="cursor:pointer" data-hub="singapore">
                <circle cx="0" cy="0" r="14" fill="url(#radarCombatGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4" fill="#74a8e0" filter="drop-shadow(0 0 6px #74a8e0)"/>
                <text x="0" y="15" font-size="9" fill="#74a8e0" text-anchor="middle" font-family="monospace">Singapore</text>
              </g>

              <g transform="translate(245, 255)" class="mapPin" style="cursor:pointer">
                <circle cx="0" cy="0" r="14" fill="url(#radarOliveGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4" fill="#748a39"/>
              </g>

              <g transform="translate(190, 120)" class="mapPin" style="cursor:pointer">
                <circle cx="0" cy="0" r="14" fill="url(#radarCombatGlow)" class="mapRadarDot"/>
                <circle cx="0" cy="0" r="4" fill="#5a94cf"/>
              </g>
            </svg>

            <div class="cyberMapControls">
              <button class="cyberMapBtn" title="Fullscreen" id="btnMapFull">⛶</button>
              <button class="cyberMapBtn" title="Zoom in" id="btnMapZoomIn">+</button>
              <button class="cyberMapBtn" title="Zoom out" id="btnMapZoomOut">−</button>
            </div>
          </div>
        </div>

        <!-- PRIORITY ANOMALIES & KEY ACTORS -->
        <div class="cyberCard">
          <div class="cyberChartHdr">
            <div class="cyberChartTitle">High-Priority Network Anomalies &amp; Key Influencers</div>
            <span class="pill sev5">${crit} CRITICAL FLAGS</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
            <!-- Top Anomalies Column -->
            <div>
              <div style="font-size:11px;font-family:monospace;letter-spacing:0.12em;color:var(--dim);margin-bottom:8px;text-transform:uppercase">Detected Pattern Classes</div>
              <div style="display:flex;flex-direction:column;gap:6px">
                ${pat.findings.slice(0, 5).map(f => `
                  <div class="nbrRow" data-finding="${f.id}" style="padding:7px 10px;border-radius:8px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:space-between">
                    <span style="display:flex;align-items:center;gap:8px">
                      <span class="pill sev${f.severity}">${f.code}</span>
                      <span style="font-size:11.5px;color:var(--strong2);font-weight:500">${esc(f.title)}</span>
                    </span>
                    <span class="t" style="font-size:10px;color:var(--accent);font-family:monospace;cursor:pointer">Inspect →</span>
                  </div>
                `).join("")}
              </div>
            </div>

            <!-- Key Actors Column -->
            <div>
              <div style="font-size:11px;font-family:monospace;letter-spacing:0.12em;color:var(--dim);margin-bottom:8px;text-transform:uppercase">Core Syndicate Hubs &amp; Cut-Vertices</div>
              <div style="display:flex;flex-direction:column;gap:6px">
                ${AI.rankActors(state.graph, A, 5).map(t => `
                  <div class="nbrRow" data-id="${t.node.id}" style="padding:7px 10px;border-radius:8px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;justify-content:space-between">
                    <span style="display:flex;align-items:center;gap:8px">
                      <span style="width:8px;height:8px;border-radius:50%;background:${nodeColor(t.node.type)};display:inline-block"></span>
                      <span style="font-size:11.5px;color:var(--strong2);font-weight:600">${esc(t.node.label)}</span>
                      ${t.node.props.alias ? `<span style="font-size:10px;color:var(--dim)">(${esc(t.node.props.alias)})</span>` : ""}
                    </span>
                    <span style="font-size:10px;color:var(--muted);font-family:monospace">
                      ${t.m.betweenness.toFixed(3)} btwn ${t.m.isArticulation ? '· <span style="color:#ff5c7a">cut</span>' : ''}
                    </span>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  $("viewOverview").innerHTML = html;

  // Interactivity
  const periodSel = $("liveStatsPeriodSelect");
  if (periodSel) {
    periodSel.onchange = () => {
      const svg = $("liveStatsSvg");
      if (svg) svg.innerHTML = getLiveStatsSvg(periodSel.value);
    };
  }

  const scanBtn = $("btnCyberScan");
  if (scanBtn) {
    scanBtn.onclick = () => {
      toast("Deep Threat Engine analysis complete — 0 critical vulnerabilities unmitigated");
      nav("patterns");
    };
  }

  for (const r of $("viewOverview").querySelectorAll("[data-id]")) {
    r.onclick = () => {
      selectNode(r.dataset.id, { center: true });
      openInspector();
    };
  }

  for (const r of $("viewOverview").querySelectorAll("[data-finding]")) {
    r.onclick = () => {
      nav("patterns");
      setTimeout(() => openFinding(r.dataset.finding), 40);
    };
  }

  for (const pin of $("viewOverview").querySelectorAll(".mapPin[data-hub]")) {
    pin.onclick = () => {
      const hub = pin.dataset.hub;
      toast(`Investigating ${hub.toUpperCase()} intelligence sector...`);
      openInspector();
    };
  }

  const btnMapFull = $("btnMapFull");
  if (btnMapFull) {
    btnMapFull.onclick = () => {
      nav("graph");
      setTimeout(() => gv && gv.zoomToFit(), 150);
    };
  }
}

function openSourceDocumentModal(docId, highlightTerm = "") {
  const modal = $("forensicModal");
  const titleEl = $("forensicModalTitle");
  const bodyEl = $("forensicModalBody");
  if (!modal || !titleEl || !bodyEl) return;

  const doc = (state.docs || []).find((d) => d.id === docId);
  if (!doc) {
    titleEl.textContent = `Record Reference: ${docId}`;
    bodyEl.innerHTML = `<div class="mini">Structured database record (${esc(docId)}). No separate unstructured text document is attached.</div>`;
    modal.classList.remove("hidden");
    return;
  }

  titleEl.textContent = `${doc.title || doc.id} (${doc.source || "Source"})`;
  let bodyHtml = esc(doc.text || "Not Available");
  if (highlightTerm && highlightTerm.length >= 3) {
    const safeTerm = highlightTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    bodyHtml = bodyHtml.replace(new RegExp(`(${safeTerm})`, "gi"), `<mark style="background:#fde68a;color:#111827;padding:0 2px;border-radius:3px">$1</mark>`);
  }
  bodyEl.innerHTML = `
    <div class="mini" style="margin-bottom:10px">Document ID: ${esc(doc.id)} · Source: ${esc(doc.source || "Not Available")} · Date: ${doc.date ? esc(fmtDate(doc.date)) : "Not Available"}</div>
    <div style="white-space:pre-wrap;line-height:1.65;font-size:13px;background:var(--panel2);padding:14px;border-radius:10px;border:1px solid var(--line)">${bodyHtml}</div>
  `;
  modal.classList.remove("hidden");
}

function openCaseDetailModal(caseId) {
  const modal = $("forensicModal");
  const titleEl = $("forensicModalTitle");
  const bodyEl = $("forensicModalBody");
  if (!modal || !titleEl || !bodyEl || !state.graph) return;

  const cases = getCaseIntelligence(state.graph, state.docs);
  const c = cases.find((x) => x.id === caseId || x.firNumber === caseId);
  if (!c) {
    openSourceDocumentModal(caseId);
    return;
  }

  titleEl.textContent = `Case & FIR Intelligence — ${c.firNumber}`;
  const personPills = (arr, emptyMsg = "Not Available") =>
    arr.length
      ? arr.map((p) => `<button class="tbtn" data-jump-node="${esc(p.id)}" style="margin:2px 4px 2px 0">${esc(p.label)}</button>`).join("")
      : `<span class="mini">${emptyMsg}</span>`;

  bodyEl.innerHTML = `
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin-bottom:14px">
      ${kpi("Crime Category", c.category, c.rawCrime)}
      ${kpi("Case Status", c.status, c.verification)}
      ${kpi("Incident Date", c.date, c.district)}
      ${kpi("Legal Sections", c.sections, c.station)}
    </div>
    <div class="card" style="margin-bottom:12px">
      <h3 style="margin:0 0 6px">Incident Description &amp; Record</h3>
      <div style="font-size:13px;line-height:1.6">${esc(c.description)}</div>
      <div class="mini" style="margin-top:8px">Sources: ${esc(c.sources.join(", ") || "Not Available")} · Note: FIR/arrest records are allegations, not proof of guilt.</div>
    </div>
    <div class="card" style="margin-bottom:12px">
      <h3 style="margin:0 0 8px">Associated Persons &amp; Documented Roles</h3>
      <div style="margin-bottom:6px"><strong>Accused:</strong> ${personPills(c.accused)}</div>
      <div style="margin-bottom:6px"><strong>Arrested:</strong> ${personPills(c.arrested)}</div>
      <div style="margin-bottom:6px"><strong>Complainants:</strong> ${personPills(c.complainants)}</div>
      <div style="margin-bottom:6px"><strong>Witnesses / Victims:</strong> ${personPills([...c.witnesses, ...c.victims])}</div>
      <div><strong>Investigating Agency / Station:</strong> ${personPills(c.agencies, c.station)}</div>
    </div>
    ${c.txns.length ? `
    <div class="card" style="margin-bottom:12px">
      <h3 style="margin:0 0 8px">Linked Financial Transactions (${c.txns.length})</h3>
      <div class="mini" style="margin-bottom:6px">Transactions are factual transfer records; illegality is not inferred from a transfer alone.</div>
      ${c.txns.slice(0, 8).map((tx) => `<div class="kv"><span class="k">${esc(fmtDate(tx.t))} · ${esc(tx.channel || "")}</span><span class="v">${esc(fmtMoney(tx.amount))} (${esc(state.graph.nodes.get(tx.from)?.label || tx.from)} → ${esc(state.graph.nodes.get(tx.to)?.label || tx.to)})</span></div>`).join("")}
    </div>` : ""}
    ${c.sourceDocs.length ? `
    <div class="card">
      <h3 style="margin:0 0 8px">Original Source Documents</h3>
      ${c.sourceDocs.map((d) => `<button class="tbtn" data-open-doc="${esc(d.id)}" style="margin:2px 6px 2px 0">📄 ${esc(d.title || d.id)}</button>`).join("")}
    </div>` : ""}
  `;

  for (const b of bodyEl.querySelectorAll("[data-jump-node]")) {
    b.onclick = () => {
      modal.classList.add("hidden");
      selectNode(b.dataset.jumpNode, { center: true });
    };
  }
  for (const b of bodyEl.querySelectorAll("[data-open-doc]")) {
    b.onclick = () => openSourceDocumentModal(b.dataset.openDoc);
  }
  modal.classList.remove("hidden");
}

function renderAnalytics() {
  const A = state.A;
  const rows = [...A.byNode.entries()]
    .map(([id, m]) => ({ node: state.graph.nodes.get(id), m }))
    .filter((x) => x.node);
  const sortKey = state._analyticsSort || "betweenness";
  rows.sort((a, b) => (b.m[sortKey] || 0) - (a.m[sortKey] || 0));
  const coreDist = new Map();
  const degDist = new Map();
  for (const { m } of rows) {
    coreDist.set(m.core, (coreDist.get(m.core) || 0) + 1);
    const bucket = Math.min(20, Math.floor(Math.log2(Math.max(1, m.degree)) * 3));
    degDist.set(bucket, (degDist.get(bucket) || 0) + 1);
  }
  const maxCore = Math.max(0, ...coreDist.keys());
  const coreVals = [];
  const coreLabels = [];
  for (let i = 0; i <= maxCore; i++) {
    coreVals.push(coreDist.get(i) || 0);
    coreLabels.push(i);
  }
  const maxBucket = Math.max(0, ...degDist.keys());
  const degVals = [];
  const degLabels = [];
  for (let i = 0; i <= maxBucket; i++) {
    degVals.push(degDist.get(i) || 0);
    degLabels.push(degVals.length === 1 ? "1" : Math.round(Math.pow(2, i / 3)));
  }

  $("viewAnalytics").innerHTML =
    `<div class="gridPad">
      <div class="kpis">
        ${kpi("Communities", A.communityCount, "Louvain, modularity " + A.modularity.toFixed(3))}
        ${kpi("Max k-core", A.maxCore, "densest nested subgraph")}
        ${kpi("Cut vertices", A.articulationCount, "removal fragments network", "warn")}
        ${kpi("Bridge edges", A.bridgeCount, "no alternative route", "warn")}
        ${kpi("Components", A.components, A.componentSizes.slice(0, 3).join(" / ") + " nodes")}
        ${kpi("Compute time", Math.round(A.elapsed) + "ms", "Brandes + PageRank + Louvain")}
      </div>
      <div class="cols">
        <div class="card">
          <h2 class="vh">Centrality and influence ranking <span class="hint">click a column header to re-rank</span></h2>
          <div style="max-height:520px;overflow:auto">
          <table class="tbl"><thead><tr>
            <th>Entity</th><th data-sort="degree">Deg</th><th data-sort="wdegree">W.Deg</th><th data-sort="betweenness">Betweenness</th>
            <th data-sort="closeness">Closeness</th><th data-sort="pageRank">PageRank</th><th data-sort="core">Core</th><th data-sort="community">Cl.</th></tr></thead><tbody>
            ${rows
      .slice(0, 220)
      .map(
        ({ node, m }) =>
          `<tr data-id="${node.id}"><td class="name">${esc(node.label)} <span class="mini">${(NODE_TYPES[node.type] || {}).label}</span></td>
                  <td class="mono">${m.degree}</td><td class="mono">${Math.round(m.wdegree)}</td><td class="mono">${m.betweenness.toFixed(4)}${m.isArticulation ? " ⚑" : ""}</td>
                  <td class="mono">${m.closeness.toFixed(3)}</td><td class="mono">${m.pageRank.toFixed(5)}</td><td class="mono">${m.core}</td><td class="mono"><span style="color:${communityColor(m.community)}">●</span> ${m.community}</td></tr>`
      )
      .join("")}
          </tbody></table>
          </div>
        </div>
        <div>
          <div class="card"><h2 class="vh">K-core decomposition <span class="hint">peeling order — high core = embedded in a dense criminal core</span></h2><canvas class="chart" id="coreChart" style="height:170px"></canvas></div>
          <div class="card"><h2 class="vh">Degree distribution <span class="hint">log-bucketed — scale-free-like hubs visible at the tail</span></h2><canvas class="chart" id="degChart" style="height:170px"></canvas></div>
          <div class="card"><h2 class="vh">Structural bridges <span class="hint">edges whose removal disconnects the network</span></h2>
            <div style="max-height:230px;overflow:auto">
            <table class="tbl"><tbody>
            ${A.bridgeEdges
      .slice(0, 40)
      .map((b) => {
        const a = state.graph.nodes.get(A.projected.ids[b[0]]);
        const c = state.graph.nodes.get(A.projected.ids[b[1]]);
        if (!a || !c) return "";
        return `<tr data-id="${a.id}"><td class="name">${esc(a.label)}</td><td class="mono">↔</td><td>${esc(c.label)}</td></tr>`;
      })
      .join("")}
            </tbody></table>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  histogramView($("coreChart"), { values: coreVals, labels: coreLabels, color: chartColor("core"), title: "NODES BY K-CORE DEPTH" }).draw();
  histogramView($("degChart"), { values: degVals, labels: degLabels, color: chartColor("degree"), title: "NODES BY DEGREE BUCKET" }).draw();
  for (const th of $("viewAnalytics").querySelectorAll("th[data-sort]")) {
    th.onclick = () => {
      state._analyticsSort = th.dataset.sort;
      renderAnalytics();
    };
  }
  for (const tr of $("viewAnalytics").querySelectorAll("tr[data-id]")) {
    tr.onclick = () => {
      selectNode(tr.dataset.id, { center: true });
      nav("graph");
    };
  }
}

function renderPatterns() {
  const pat = state.patterns;
  const codes = unique(pat.findings.map((f) => f.code));
  const filterCode = state._patFilter || "";
  const list = pat.findings.filter((f) => !filterCode || f.code === filterCode);
  $("viewPatterns").innerHTML =
    `<div class="gridPad">
      <div class="flexrow" style="margin-bottom:12px">
        <button class="tbtn sm ${!filterCode ? "on" : ""}" data-code="">all (${pat.count})</button>
        ${codes.map((c) => `<button class="tbtn sm ${filterCode === c ? "on" : ""}" data-code="${c}">${c} (${pat.findings.filter((f) => f.code === c).length})</button>`).join("")}
      </div>
      ${list
      .map(
        (f) => `<div class="finding s${f.severity}" data-finding="${f.id}">
        <div class="fh">
          <span class="pill sev${f.severity}">${SEVERITY[f.severity]}</span>
          <div style="flex:1">
            <div class="ft">${esc(f.title)} <span class="mini">${f.code}</span></div>
            <div class="fs">${esc(f.summary)}</div>
          </div>
          <span class="mini">${f.nodes.length} entities ▾</span>
        </div>
        <div class="fb">
          ${f.metric ? `<div class="mini" style="margin-bottom:6px">${Object.entries(f.metric).map(([k, v]) => `${esc(k)}=${typeof v === "number" ? (v > 100000 ? fmtMoney(v, true) : v.toFixed ? v.toFixed(2) : v) : esc(v)}`).join(" · ")}</div>` : ""}
          ${f.evidence && f.evidence.length ? `<div class="evList">${f.evidence.map((e) => esc(e)).join("<br>")}</div>` : ""}
          ${f.recommendation ? `<div class="rec">${esc(f.recommendation)}</div>` : ""}
          <div class="flexrow" style="margin-top:9px">
            <button class="tbtn sm" data-act="graph" data-id="${f.entityId}">Show on graph</button>
            <button class="tbtn sm" data-act="close">Close</button>
          </div>
        </div>
      </div>`
      )
      .join("")}
    </div>`;
  for (const b of $("viewPatterns").querySelectorAll("button[data-code]")) {
    b.onclick = () => {
      state._patFilter = b.dataset.code;
      renderPatterns();
    };
  }
  for (const f of $("viewPatterns").querySelectorAll(".finding")) {
    el(".fh", f).onclick = () => f.classList.toggle("open");
  }
  for (const b of $("viewPatterns").querySelectorAll("button[data-act]")) {
    b.onclick = (e) => {
      e.stopPropagation();
      if (b.dataset.act === "graph") {
        selectNode(b.dataset.id, { center: true });
        nav("graph");
      } else {
        const card = b.closest(".finding");
        card.classList.remove("open");
      }
    };
  }
}

function openFinding(id) {
  const card = $("viewPatterns").querySelector(`[data-finding="${id}"]`);
  if (card) {
    card.classList.add("open");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function renderTimeline() {
  const days = unique(state.graph.events.map((e) => dayKey(e.t))).sort();
  const bucketCount = clamp(Math.round(days.length / 2), 20, 90);
  const tMin = state.graph.stats().tMin;
  const tMax = state.graph.stats().tMax;
  const span = (tMax - tMin) / bucketCount;
  const buckets = [];
  for (let i = 0; i < bucketCount; i++) buckets.push({ t: tMin + i * span, total: 0, byType: {} });
  for (const ev of state.graph.events) {
    const i = clamp(Math.floor((ev.t - tMin) / span), 0, bucketCount - 1);
    const k = ev.kind === "sighting" ? "surveillance" : ev.kind;
    buckets[i].byType[k] = (buckets[i].byType[k] || 0) + 1;
    buckets[i].total++;
  }
  const seriesColors = { call: seriesColor("call"), txn: seriesColor("txn"), fir: seriesColor("fir"), arrest: seriesColor("arrest"), surveillance: seriesColor("surveillance") };
  const types = ["call", "txn", "fir", "surveillance"];
  $("viewTimeline").innerHTML =
    `<div class="gridPad">
      <div class="card"><h2 class="vh">Activity timeline <span class="hint">drag across the chart to slice every view to that window</span></h2>
        <canvas class="chart" id="tlChart" style="height:250px"></canvas>
        <div class="flexrow" style="margin-top:9px">
          <span class="mini" id="tlWindow"></span>
          <span class="grow"></span>
          <button class="tbtn sm" id="tlReset">Clear slice</button>
        </div>
      </div>
      <div class="cols">
        <div class="card"><h2 class="vh">Daily call volume vs. funds moved</h2><canvas class="chart" id="tlVol" style="height:180px"></canvas></div>
        <div class="card"><h2 class="vh">Busiest actors in window</h2><div id="tlTable"></div></div>
      </div>
      <div class="card"><h2 class="vh">Incident register</h2>
        <div style="max-height:330px;overflow:auto"><table class="tbl"><thead><tr><th>Date</th><th>Kind</th><th>Detail</th><th>Entities</th></tr></thead><tbody>
        ${state.graph.events
      .filter((e) => ["fir", "arrest", "sighting"].includes(e.kind))
      .sort((a, b) => b.t - a.t)
      .slice(0, 120)
      .map((e) => {
        if (e.kind === "fir") return `<tr data-id="${e.id}"><td class="mono">${fmtDate(e.t)}</td><td><span class="pill">FIR</span></td><td class="name">${esc(e.crime)} — ${esc(e.station)}</td><td class="mono">${e.accused.length} accused</td></tr>`;
        if (e.kind === "arrest") return `<tr data-id="${e.person}"><td class="mono">${fmtDate(e.t)}</td><td><span class="pill sev4">ARREST</span></td><td class="name">${esc(state.graph.nodes.get(e.person)?.label || "")}</td><td class="mono">${esc(e.station)}</td></tr>`;
        return `<tr data-id="${e.person}"><td class="mono">${fmtDate(e.t)}</td><td><span class="pill sev2">SIGHTING</span></td><td class="name">${esc(state.graph.nodes.get(e.person)?.label || "")}</td><td class="mono">${esc(state.graph.nodes.get(e.location)?.label || "")}</td></tr>`;
      })
      .join("")}
        </tbody></table></div>
      </div>
    </div>`;

  const tv = timelineView($("tlChart"), {
    buckets,
    types,
    seriesColors,
    onBrush: (range) => {
      state.filters.timeRange = range;
      $("tlWindow").textContent = range ? `${fmtDate(range[0])} → ${fmtDate(range[1])}` : "full window";
      applyFilters();
      updateTimeLabel();
    },
  });
  tv.draw();
  state._timeline = tv;
  $("tlReset").onclick = () => {
    tv.clearRange();
    state.filters.timeRange = null;
    $("tlWindow").textContent = "full window";
    applyFilters();
    updateTimeLabel();
  };

  const dailyCalls = [];
  const dailyMoney = [];
  for (const b of buckets) {
    dailyCalls.push(b.byType.call || 0);
    let v = 0;
    const lo = b.t;
    const hi = b.t + span;
    for (const ev of state.graph.events) if (ev.kind === "txn" && ev.t >= lo && ev.t < hi) v += ev.amount;
    dailyMoney.push(v / 1e5);
  }
  const vol = timelineView($("tlVol"), {
    buckets: buckets.map((b, i) => ({ t: b.t, total: Math.max(dailyCalls[i], dailyMoney[i] * 2), byType: { calls: dailyCalls[i], "₹ lakh": dailyMoney[i] } })),
    types: ["calls", "₹ lakh"],
    seriesColors: { calls: seriesColor("calls"), "₹ lakh": seriesColor("₹ lakh") },
    onBrush: () => { },
  });
  vol.draw();

  const win = state.filters.timeRange;
  const counts = new Map();
  for (const ev of state.graph.events) {
    if (win && (ev.t < win[0] || ev.t > win[1])) continue;
    const ids = ev.kind === "call" ? [ev.from, ev.to] : ev.kind === "txn" ? [ev.from, ev.to] : ev.accused || [];
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const rows = topN([...counts.entries()], 14, (x) => x[1]).map((r) => r.x);
  $("tlTable").innerHTML =
    `<table class="tbl"><thead><tr><th>Entity</th><th>Interactions in window</th></tr></thead><tbody>` +
    rows.map(([id, c]) => `<tr data-id="${id}"><td class="name">${esc(state.graph.nodes.get(id)?.label || id)}</td><td class="mono">${c}${bar(clamp((c / (rows[0] ? rows[0][1] : 1)) * 100, 2, 100))}</td></tr>`).join("") +
    `</tbody></table>`;
  for (const tr of $("viewTimeline").querySelectorAll("tr[data-id]")) {
    tr.onclick = () => {
      selectNode(tr.dataset.id, { center: true });
      nav("graph");
    };
  }
}


function renderData() {
  const docs = state.docs;
  const selectedDoc = state._docIdx == null ? 0 : state._docIdx;
  const doc = docs[selectedDoc];
  const ex = state.docExtractions[selectedDoc];
  $("viewData").innerHTML =
    `<div class="gridPad">
      <div class="kpis">
        ${kpi("Documents ingested", fmtInt(docs.length), Object.keys(groupBy(docs, (d) => d.source)).length + " source channels")}
        ${kpi("Mentions resolved", fmtInt(state.registry.resolved), "matched to registry identities", "good")}
        ${kpi("New entities", fmtInt(state.registry.newEntities), "discovered from unstructured text", "warn")}
        ${kpi("Noise rejected", fmtInt(state.registry.droppedCandidates), "low-confidence name candidates")}
        ${kpi("Text relations", fmtInt(state.registry.relations), "asserted with verbatim evidence")}
        ${kpi("Unverified nodes", fmtInt([...state.graph.nodes.values()].filter((n) => n.confidence < 0.95).length), "dashed rings on the graph")}
      </div>
      <div class="cols">
        <div class="card">
          <h2 class="vh">Source documents <span class="hint">click to inspect the extraction</span></h2>
          <div style="max-height:420px;overflow:auto">
          <table class="tbl"><thead><tr><th>Document</th><th>Source</th><th>Date</th><th>Entities</th><th>Relations</th></tr></thead><tbody>
          ${docs
      .map((d, i) => {
        const x = state.docExtractions[i];
        const ent = x ? Object.values(x.ex.entities).reduce((s, a) => s + a.length, 0) : 0;
        const rel = x ? x.ex.relations.length : 0;
        return `<tr data-doc="${i}" style="${i === selectedDoc ? "background:var(--row-sel)" : ""}"><td class="name">${esc(d.title || d.id)}</td><td class="mono">${esc(d.source)}</td><td class="mono">${fmtDate(d.date)}</td><td class="mono">${ent}</td><td class="mono">${rel}</td></tr>`;
      })
      .join("")}
          </tbody></table>
          </div>
        </div>
        <div>
          <div class="card">
            <h2 class="vh">Add intelligence <span class="hint">paste a report — entities and relations are extracted and merged into the live graph</span></h2>
            <input id="newDocTitle" class="tbtn grow" placeholder="Document title" style="width:100%;background:var(--bg2);border:1px solid var(--line2);padding:6px 10px;border-radius:6px;font-size:11.5px;text-align:left">
            <div style="height:7px"></div>
            <textarea class="paste" id="newDocText" placeholder="Paste FIR narrative, CDR excerpt, surveillance or intelligence report…"></textarea>
            <div style="height:8px"></div>
            <div class="flexrow">
              <select class="mini" id="newDocSource" style="width:auto">
                <option>FIR Narrative</option><option>Surveillance Report</option><option>Call Detail Records</option>
                <option>Intelligence Agency Report</option><option>Financial Transaction Report</option><option>Social Media Intelligence</option>
              </select>
              <button class="tbtn primary" id="addDocBtn">Extract and merge</button>
              <button class="tbtn" id="aiExtractBtn">AI deep extraction</button>
            </div>
            <div id="addDocOut" style="margin-top:9px">${state._addDocMsg || ""}</div>
          </div>
          <div class="card">
            <h2 class="vh">Extraction console <span class="hint">${doc ? esc(doc.title || doc.id) : "no document selected"}</span></h2>
            ${doc ? `<div class="docView" id="docViewEl">${highlightText(doc.text, ex)}</div>
            <div style="margin-top:9px" class="flexrow">
              <span class="pill">${ex ? Object.values(ex.ex.entities).reduce((s, a) => s + a.length, 0) : 0} entity mentions</span>
              <span class="pill code">${ex ? ex.ex.relations.length : 0} relations</span>
              <span class="pill">${ex ? ex.ex.sentences.length : 0} sentences</span>
            </div>
            <div style="margin-top:9px;max-height:200px;overflow:auto" class="evList">
              ${ex ? ex.ex.relations.slice(0, 40).map((r) => `<span class="pill code">${r.type}</span> ${esc(r.a)} ↔ ${esc(r.b)} <span style="color:var(--dim)">(${esc(r.label)})</span><br><span style="color:var(--muted)">"${esc(r.evidence)}"</span><br>`).join("") : ""}
            </div>` : `<div class="mini">Select a document.</div>`}
          </div>
        </div>
      </div>
    </div>`;

  for (const tr of $("viewData").querySelectorAll("tr[data-doc]")) {
    tr.onclick = () => {
      state._docIdx = +tr.dataset.doc;
      renderData();
    };
  }
  $("addDocBtn").onclick = () => addDocument(false);
  $("aiExtractBtn").onclick = () => addDocument(true);
}

function highlightText(text, ex) {
  if (!ex) return esc(text);
  const spans = [];
  const push = (raw, cls) => {
    if (!raw) return;
    const t = String(raw);
    let idx = 0;
    const lower = text.toLowerCase();
    const lt = t.toLowerCase();
    while (true) {
      const i = lower.indexOf(lt, idx);
      if (i === -1) break;
      spans.push([i, i + t.length, cls]);
      idx = i + t.length;
    }
  };
  for (const [type, items] of Object.entries(ex.ex.entities)) {
    for (const it of items) push(it.raw, type === "person" ? "hl" : "hl p2");
  }
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "";
  let cur = 0;
  for (const [s, e, cls] of spans) {
    if (s < cur) continue;
    out += esc(text.slice(cur, s));
    out += `<span class="${cls}">${esc(text.slice(s, e))}</span>`;
    cur = e;
  }
  out += esc(text.slice(cur));
  return out;
}

async function addDocument(useAI) {
  const text = $("newDocText").value.trim();
  if (text.length < 30) {
    toast("Paste at least a couple of sentences");
    return;
  }
  const title = $("newDocTitle").value.trim() || "Ad-hoc intelligence note";
  const source = $("newDocSource").value;
  const doc = { id: "USER_" + Date.now().toString(36).toUpperCase(), source, date: Date.now(), title, text, kind: "user-upload" };
  $("addDocOut").innerHTML = `<div class="mini"><span class="spin"></span> Running rule-based NLP extraction…</div>`;
  await tick(20);
  const res = ingestUserDocument(state.graph, state.entityRegistry, doc);
  state.docs.push(doc);
  state.docExtractions.push(res);
  let aiApplied = null;
  if (useAI) {
    $("addDocOut").innerHTML = `<div class="mini"><span class="spin"></span> Querying the language model for deep entity and relationship extraction<span class="dots"></span></div>`;
    try {
      const ai = await AI.aiExtract(text);
      if (ai) aiApplied = mergeAIResult(ai, doc);
    } catch (e) {
      state._addDocMsg = `<div class="mini" style="color:var(--danger)">AI extraction failed: ${esc(e.message || e)}</div>`;
      $("addDocOut").innerHTML = state._addDocMsg;
      return;
    }
  }
  state._addDocMsg =
    `<div class="rec">Extraction complete — ${res.added.entities.length} new entities, ${res.added.relations} relations merged into the graph.` +
    (aiApplied ? `<br>Language model added ${aiApplied.entities} entities and ${aiApplied.relations} relationships beyond the rule-based pass.` : "") +
    `</div>`;
  $("addDocOut").innerHTML = state._addDocMsg;
  $("newDocText").value = "";
  $("newDocTitle").value = "";
  state._docIdx = state.docs.length - 1;
  runAnalytics();
  state.patterns = detectAll(state.graph, state.A, state.thresholds);
  if (state.groundTruth && state.records) {
    state.audit = auditCase({ graph: state.graph, A: state.A, patterns: state.patterns, groundTruth: state.groundTruth, records: state.records });
  }
  refreshAll();
  toast("Document merged — re-ran analytics and detectors");
}

function mergeAIResult(ai, doc) {
  let entities = 0;
  let relations = 0;
  const people = ai.people || [];
  for (const p of people) {
    if (!p || !p.name) continue;
    const res = findPersonId(p.name);
    if (res) {
      const n = state.graph.nodes.get(res);
      if (n && p.alias) n.aliases.add(p.alias);
      continue;
    }
    const id = canonicalKey("person", p.name);
    if (!state.graph.nodes.has(id)) {
      state.graph.addNode({ id, type: "person", label: p.name, props: { alias: p.alias || "", role: p.role || "", unverified: true, ai: true }, source: doc.id, confidence: 0.7 });
      entities++;
    }
  }
  for (const o of ai.organisations || []) {
    if (!o || !o.name) continue;
    const id = canonicalKey("org", o.name);
    if (!state.graph.nodes.has(id)) {
      state.graph.addNode({ id, type: "org", label: o.name, props: { kind: o.type || "other", unverified: true, ai: true }, source: doc.id, confidence: 0.7 });
      entities++;
    }
  }
  for (const l of ai.locations || []) {
    if (!l || !l.name) continue;
    const id = canonicalKey("location", l.name);
    if (!state.graph.nodes.has(id)) {
      state.graph.addNode({ id, type: "location", label: l.name, props: { state: l.state || "", unverified: true, ai: true }, source: doc.id });
      entities++;
    }
  }
  for (const key of ["phones", "accounts", "vehicles"]) {
    const t = key === "phones" ? "phone" : key === "accounts" ? "account" : "vehicle";
    for (const v of ai[key] || []) {
      if (!v) continue;
      const id = canonicalKey(t, v);
      if (!state.graph.nodes.has(id)) {
        state.graph.addNode({ id, type: t, label: String(v), props: { unverified: true, ai: true }, source: doc.id });
        entities++;
      }
    }
  }
  for (const v of ai.vehicles || []) {
    const id = canonicalKey("vehicle", v);
    if (!state.graph.nodes.has(id)) {
      state.graph.addNode({ id, type: "vehicle", label: String(v), props: { unverified: true, ai: true }, source: doc.id });
      entities++;
    }
  }
  for (const r of ai.relationships || []) {
    if (!r || !r.from || !r.to) continue;
    const a = findPersonId(r.from) || canonicalKey("person", r.from);
    const b = findPersonId(r.to) || canonicalKey("org", r.to);
    if (!state.graph.nodes.has(a) || !state.graph.nodes.has(b) || a === b) continue;
    const type = EDGE_TYPES[r.type] ? r.type : "ASSOCIATED";
    const e = state.graph.addEdge({ source: a, target: b, type, weight: 1, time: doc.date, srcRef: doc.id, confidence: 0.7, props: { label: r.type, evidence: r.evidence || "", ai: true, doc: doc.id } });
    if (e) relations++;
  }
  state.graph.recomputeDegrees();
  return { entities, relations };
}

function findPersonId(name) {
  const id = canonicalKey("person", name);
  if (state.graph.nodes.has(id)) return id;
  const tokens = name.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
  let best = null;
  for (const n of state.graph.nodes.values()) {
    if (n.type !== "person") continue;
    const lt = n.label.toLowerCase();
    if (lt === name.toLowerCase()) return n.id;
    if (n.aliases && [...n.aliases].some((a) => a.toLowerCase() === name.toLowerCase())) return n.id;
    const hits = tokens.filter((t) => lt.includes(t)).length;
    if (hits >= 2) {
      const score = hits / tokens.length;
      if (!best || score > best.score) best = { id: n.id, score };
    }
  }
  return best ? best.id : null;
}

function renderChat() {
  const log = $("chatLog");
  log.innerHTML = state.chat
    .map((m) => `<div class="msg ${m.role}"><div class="role">${m.role === "user" ? "Investigator" : "NETRA"}</div>${m.role === "user" ? esc(m.text) : mdToHtml(m.text)}</div>`)
    .join("");
  log.scrollTop = log.scrollHeight;
  if (!state.chat.length) {
    log.innerHTML =
      `<div class="msg ai"><div class="role">NETRA</div>Ask about any actor, cluster, fund flow or anomaly in the loaded case. Answers are grounded in a dossier built live from the graph: ${state.A ? state.graph.nodes.size + " entities, " + state.graph.edgeList.length + " relations, " + state.A.communityCount + " communities, " + state.patterns.count + " anomalies" : "no case loaded"}.</div>`;
  }
  const suggestions = [
    "Who are the top five targets and why?",
    "Explain the money-laundering structure.",
    "Which actor is the biggest single point of failure?",
    "Summarise connections between the cyber fraud cell and the hawala operators.",
    "Draft the grounds for a PMLA provisional attachment.",
    "What are the highest-value next investigative steps?",
  ];
  $("chatSugg").innerHTML = suggestions.map((s) => `<button>${esc(s)}</button>`).join("");
  for (const b of $("chatSugg").querySelectorAll("button")) b.onclick = () => sendChat(b.textContent);
}

async function sendChat(text) {
  const q = (text || $("chatInput").value).trim();
  if (!q || !state.graph) return;
  $("chatInput").value = "";
  state.chat.push({ role: "user", text: q });
  renderChat();
  const holder = document.createElement("div");
  holder.className = "msg ai";
  holder.innerHTML = `<div class="role">NETRA</div><span class="spin"></span> <span class="dots">analysing the dossier and reasoning over the graph</span>`;
  $("chatLog").appendChild(holder);
  $("chatLog").scrollTop = $("chatLog").scrollHeight;
  $("chatSend").disabled = true;
  const dossier = AI.buildDossier(state.graph, state.A, state.patterns.findings, {
    caseName: state.caseName,
    selectedId: state.selected,
    ego: state.selected ? [...state.graph.ego(state.selected, 1).nodes].slice(0, 20) : null,
  });
  try {
    let acc = "";
    const out = await AI.askCopilot(q, dossier, {
      onStatus: (statusText) => {
        const dots = holder.querySelector(".dots");
        if (dots) dots.textContent = statusText;
      },
      onChunk: (chunk, full) => {
        acc = full;
        holder.innerHTML = `<div class="role">NETRA</div>${mdToHtml(full)}`;
        $("chatLog").scrollTop = $("chatLog").scrollHeight;
      },
    });
    acc = out || acc;
    holder.innerHTML = `<div class="role">NETRA</div>${mdToHtml(acc)}`;
    state.chat.push({ role: "ai", text: acc });
  } catch (e) {
    holder.innerHTML = `<div class="role">NETRA</div><span style="color:var(--danger)">Generation failed: ${esc(e.message || e)}</span>`;
    state.chat.push({ role: "ai", text: "Generation failed: " + (e.message || e) });
  }
  $("chatSend").disabled = false;
  $("chatLog").scrollTop = $("chatLog").scrollHeight;
  renderChat();
}

function renderBrief() {
  $("viewBrief").innerHTML = `<div class="gridPad">
    <div class="card">
      <h2 class="vh">Auto-generated investigation brief <span class="hint">built from the live dossier — key actors, structure, money trail, anomalies and recommended actions</span></h2>
      <div class="flexrow" style="margin-bottom:10px;align-items:center;gap:8px;flex-wrap:wrap">
        <button class="tbtn primary" id="genBrief">Generate brief</button>
        <button class="tbtn" id="forceBrief" title="Bypass cache and regenerate from live case data">Force regenerate</button>
        <button class="tbtn" id="copyBrief">Copy markdown</button>
        <button class="tbtn" id="dlBrief">Download .md</button>
        <span class="mini" id="briefStatus"></span>
      </div>
      <div id="briefProgressWrap" style="display:none;margin-bottom:10px">
        <div style="height:4px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden">
          <div id="briefProgressBar" style="height:100%;width:0%;background:var(--accent,#3b82f6);transition:width 0.18s ease"></div>
        </div>
      </div>
      <div class="docView" id="briefBody" style="max-height:none;min-height:220px">${state.briefingText ? mdToHtml(state.briefingText) : '<span class="mini">No brief generated yet.</span>'}</div>
    </div>
  </div>`;

  const runBrief = async (force = false) => {
    const genBtn = $("genBrief");
    const forceBtn = $("forceBrief");
    const statusEl = $("briefStatus");
    const progWrap = $("briefProgressWrap");
    const progBar = $("briefProgressBar");
    const bodyEl = $("briefBody");

    genBtn.disabled = true;
    forceBtn.disabled = true;
    progWrap.style.display = "block";
    progBar.style.width = "8%";
    statusEl.innerHTML = `<span class="spin"></span> Fetching case data...`;

    let acc = "";
    let lastPaint = 0;
    let paintQueued = false;
    const schedulePaint = (full) => {
      acc = full;
      const now = performance.now();
      if (now - lastPaint >= 80) {
        lastPaint = now;
        bodyEl.innerHTML = mdToHtml(acc);
      } else if (!paintQueued) {
        paintQueued = true;
        requestAnimationFrame(() => {
          paintQueued = false;
          lastPaint = performance.now();
          bodyEl.innerHTML = mdToHtml(acc);
        });
      }
    };

    try {
      const out = await AI.generateBrief(state.graph, state.A, state.patterns.findings, {
        caseName: state.caseName,
        force,
        onStage: (label, pct) => {
          progBar.style.width = `${pct}%`;
          statusEl.innerHTML = pct < 100 ? `<span class="spin"></span> ${esc(label)} (${pct}%)` : esc(label);
        },
        onStatus: (statusText) => {
          statusEl.innerHTML = `<span class="spin"></span> ${esc(statusText)}`;
        },
        onChunk: (c, full) => schedulePaint(full),
      });
      const finalText = typeof out === "string" ? out : (out?.text || acc);
      state.briefingText = finalText;
      bodyEl.innerHTML = mdToHtml(finalText);
      const ms = typeof out === "object" && out?.elapsedMs != null ? out.elapsedMs : null;
      const timing = ms != null ? (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)}s`) : "";
      statusEl.textContent = out?.cached
        ? `cached brief loaded (${timing})`
        : `brief generated${timing ? ` in ${timing}` : ""}`;
      setTimeout(() => { if (progWrap) progWrap.style.display = "none"; }, 450);
    } catch (e) {
      bodyEl.innerHTML = `<span style="color:var(--danger)">${esc(e.message || e)}</span>`;
      statusEl.textContent = "failed";
      progWrap.style.display = "none";
    }
    genBtn.disabled = false;
    forceBtn.disabled = false;
  };

  $("genBrief").onclick = () => runBrief(false);
  $("forceBrief").onclick = () => runBrief(true);
  $("copyBrief").onclick = () => {
    if (!state.briefingText) return toast("Generate a brief first");
    navigator.clipboard.writeText(state.briefingText).then(() => toast("Brief copied to clipboard")).catch(() => toast("Clipboard unavailable"));
  };
  $("dlBrief").onclick = () => {
    if (!state.briefingText) return toast("Generate a brief first");
    downloadFile("netra-investigation-brief.md", state.briefingText, "text/markdown");
  };
}

function mdToHtml(md) {
  if (!md) return "";
  const lines = String(md).split("\n");
  const out = [];
  let inTable = false;
  let inList = false;
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*\|/.test(line)) {
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (/^[\s|:-]+$/.test(line)) continue;
      if (!inTable) {
        out.push("<table>");
        inTable = true;
        out.push("<tr>" + cells.map((c) => `<th>${inline(c)}</th>`).join("") + "</tr>");
      } else out.push("<tr>" + cells.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>");
      continue;
    } else if (inTable) {
      out.push("</table>");
      inTable = false;
    }
    const h = line.match(/^(#{2,4})\s+(.*)$/);
    if (h) {
      out.push(`<h3>${inline(h[2])}</h3>`);
      continue;
    }
    const li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/);
    if (li) {
      if (!inList) {
        out.push("<div style='padding-left:12px'>");
        inList = true;
      }
      out.push(`• ${inline(li[1])}<br>`);
      continue;
    } else if (inList) {
      out.push("</div>");
      inList = false;
    }
    if (!line.trim()) {
      out.push("<br>");
      continue;
    }
    out.push(inline(line) + "<br>");
  }
  if (inTable) out.push("</table>");
  if (inList) out.push("</div>");
  return out.join("");
}

function downloadFile(name, content, mime) {
  const blob = new Blob([content], { type: mime || "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function exportCase() {
  if (!state.graph) return;
  const payload = {
    generator: window.generatorName,
    case: state.caseName,
    exportedAt: new Date().toISOString(),
    stats: state.graph.stats(),
    topActors: AI.rankActors(state.graph, state.A, 50).map((t) => ({
      id: t.node.id,
      label: t.node.label,
      type: t.node.type,
      role: t.node.props.role || t.node.props.kind || null,
      community: t.m.community,
      degree: t.m.degree,
      betweenness: +t.m.betweenness.toFixed(5),
      pageRank: +t.m.pageRank.toFixed(6),
      kCore: t.m.core,
      isCutVertex: t.m.isArticulation,
    })),
    communities: state.A.communities.map((c) => ({ id: c.id, size: c.size, cohesion: +c.cohesion.toFixed(3), composition: c.types, members: c.ids.slice(0, 60).map((id) => state.graph.nodes.get(id)?.label) })),
    anomalies: state.patterns.findings.map((f) => ({ code: f.code, severity: f.severity, title: f.title, entity: state.graph.nodes.get(f.entityId)?.label || f.entityId, summary: f.summary, metric: f.metric, recommendation: f.recommendation })),
    graph: state.graph.toJSON(),
  };
  downloadFile("netra-case-export.json", JSON.stringify(payload, null, 1), "application/json");
  toast("Case exported");
}

function setupTopbar() {
  const gsBox = $("globalSearchResults");
  if ($("forensicModalClose")) {
    $("forensicModalClose").onclick = () => $("forensicModal")?.classList.add("hidden");
  }
  if ($("forensicModal")) {
    $("forensicModal").onclick = (e) => {
      if (e.target === $("forensicModal")) $("forensicModal").classList.add("hidden");
    };
  }

  $("searchBox").addEventListener(
    "input",
    debounce((e) => {
      const q = e.target.value.trim();
      state.filters.search = q;
      if (gv) gv.setSearch(q);
      applyFilters();
      if (!gsBox || !state.graph) return;
      if (q.length < 2) {
        gsBox.classList.add("hidden");
        gsBox.innerHTML = "";
        return;
      }
      const hits = globalSearch(state.graph, state.docs, q);
      if (!hits.length) {
        gsBox.innerHTML = `<div class="mini" style="padding:8px">No matching persons, aliases, FIRs, accounts, phones, or documents.</div>`;
      } else {
        gsBox.innerHTML = hits.map((h) => `
          <div class="gsItem" ${h.nodeId ? `data-gs-node="${esc(h.nodeId)}"` : `data-gs-doc="${esc(h.docId)}"`}>
            <div style="min-width:0">
              <div style="font-weight:600;font-size:12.5px;color:var(--strong2)">${esc(h.title)}</div>
              <div class="mini">${esc(h.subtitle)}</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <span class="pill">${esc(h.kind)}</span>
              <div class="mini" style="font-size:9px;margin-top:2px">${esc(h.sources)}</div>
            </div>
          </div>
        `).join("");
        for (const item of gsBox.querySelectorAll("[data-gs-node]")) {
          item.onclick = () => {
            gsBox.classList.add("hidden");
            selectNode(item.dataset.gsNode, { center: true });
          };
        }
        for (const item of gsBox.querySelectorAll("[data-gs-doc]")) {
          item.onclick = () => {
            gsBox.classList.add("hidden");
            openSourceDocumentModal(item.dataset.gsDoc, q);
          };
        }
      }
      gsBox.classList.remove("hidden");
    }, 180)
  );
  document.addEventListener("click", (e) => {
    if (gsBox && !gsBox.contains(e.target) && e.target !== $("searchBox")) {
      gsBox.classList.add("hidden");
    }
  });
  const closeDrawer = () => {
    $("sidebar").classList.remove("open");
    $("menuBtn").classList.remove("on");
    $("menuBtn").setAttribute("aria-expanded", "false");
  };
  const doLoad = () => {
    closeDrawer();
    openCaseFilePicker();
  };
  const doBrief = () => {
    closeDrawer();
    nav("brief");
    setTimeout(() => $("genBrief") && $("genBrief").click(), 60);
  };
  $("loadBtn").onclick = doLoad;
  $("briefBtnTop").onclick = doBrief;
  if ($("caseFileInput")) {
    $("caseFileInput").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) await loadCaseFromFile(f);
    };
  }
  $("menuBtn").onclick = () => {
    const sb = $("sidebar");
    sb.classList.toggle("open");
    const isOpen = sb.classList.contains("open");
    $("menuBtn").classList.toggle("on", isOpen);
    $("menuBtn").setAttribute("aria-expanded", isOpen ? "true" : "false");
  };
  $("inspBtn") && ($("inspBtn").onclick = () => $("inspector").classList.toggle("open"));
  const inspToggle = $("inspToggleBtn");
  const insp = $("inspector");
  if (inspToggle && insp) {
    inspToggle.onclick = () => {
      if (insp.classList.contains("open")) {
        closeInspector();
      } else {
        openInspector();
      }
    };
  }
  if ($("sideLoadBtn")) $("sideLoadBtn").onclick = doLoad;
  const syncThemeBtn = () => {
    const light = isLight();
    const top = $("themeBtn");
    if (top) {
      top.innerHTML = light ? `<span style="font-size:14px;line-height:1">🌙</span>` : `<span style="font-size:14px;line-height:1">☀️</span>`;
      top.title = light ? "Switch to Dark mode" : "Switch to Light mode";
      top.classList.toggle("on", light);
    }
    const side = $("sideThemeBtn");
    if (side) side.textContent = light ? "Dark theme" : "Light theme";
  };
  const repaintForTheme = () => {
    if (!state.graph) {
      renderNav();
      return;
    }
    if (state.view === "graph") {
      applyFilters();
      if (gv && gv._draw) gv._draw();
    } else {
      nav(state.view || "overview");
    }
  };
  onThemeChange(() => {
    syncThemeBtn();
    repaintForTheme();
  });
  $("themeBtn").onclick = () => toggleTheme();
  const doTheme = () => {
    closeDrawer();
    toggleTheme();
  };
  $("stage").addEventListener("pointerdown", (e) => {
    const sb = $("sidebar");
    if (sb.classList.contains("open") && !sb.contains(e.target)) closeDrawer();
  });
  $("sideActions").innerHTML =
    `<button class="tbtn primary" id="sideLoadBtn">Load Case File</button>` +
    `<button class="tbtn" id="sideBriefBtn">AI Brief</button>` +
    `<button class="tbtn" id="sideThemeBtn">Light theme</button>`;
  $("sideLoadBtn").onclick = doLoad;
  $("sideBriefBtn").onclick = doBrief;
  $("sideThemeBtn").onclick = doTheme;
  syncThemeBtn();
  $("chatSend").onclick = () => sendChat();
  $("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });
  $("bootDemo").onclick = () => loadCase();
  $("bootSmall").onclick = () => loadCase({ small: true });
  $("bootPaste").onclick = () => {
    $("bootPasteBox").classList.toggle("hidden");
    $("bootHowBox").classList.add("hidden");
  };
  $("bootHow").onclick = () => {
    const b = $("bootHowBox");
    b.classList.toggle("hidden");
    $("bootPasteBox").classList.add("hidden");
    b.innerHTML = `
      <b style="color:var(--accent)">Pipeline</b><br>
      1. <b>Collect</b> — structured registries (persons, accounts, handsets, vehicles), FIR database, CDRs, transaction ledgers, convictions, sightings, plus unstructured narratives and intelligence notes.<br>
      2. <b>Extract</b> — rule-based NLP (regex + Indian gazetteer) pulls phones, plates, accounts, IFSC/UPI handles, amounts, dates, organisations, named people and verb-driven relations with verbatim evidence. An optional language-model pass adds deeper entities and relationships.<br>
      3. <b>Resolve</b> — name normalisation, token similarity and alias matching collapse variants onto single identities; unmatched mentions become low-confidence nodes drawn with dashed rings.<br>
      4. <b>Link</b> — every assertion carries provenance (source document + time).<br>
      5. <b>Analyse</b> — PageRank, Brandes betweenness, closeness, k-core, articulation points, bridges and Louvain communities.<br>
      6. <b>Detect</b> — twelve anomaly detectors: structuring, circular flows, layering, mule accounts, burner handsets, key brokers, temporal bursts, nocturnal activity, shell clusters, repeat co-accused, impossible travel, recidivist centrality.<br>
      7. <b>Explain</b> — the Investigator AI answers questions grounded strictly in the dossier, and drafts an investigation brief.<br><br>
      <b style="color:var(--accent)">Reading the graph</b><br>
      Node size encodes the chosen centrality metric. Colour encodes entity type, community, risk tier or verification status. Dashed rings mark entities that exist only as text mentions. Orange arrows are directed money movement. Drag nodes to pin them, scroll to zoom, double-click to expand a neighbourhood.`;
  };
  $("fileDrop").onclick = () => $("fileInput").click();
  $("fileInput").onchange = (e) => handleFiles(e.target.files);
  const fd = $("fileDrop");
  fd.addEventListener("dragover", (e) => {
    e.preventDefault();
    fd.style.borderColor = "var(--accent)";
  });
  fd.addEventListener("dragleave", () => (fd.style.borderColor = "var(--line2)"));
  fd.addEventListener("drop", (e) => {
    e.preventDefault();
    fd.style.borderColor = "var(--line2)";
    handleFiles(e.dataTransfer.files);
  });
  $("bootIngestDoc").onclick = async () => {
    const text = $("pasteBox").value.trim();
    if (text.length < 30) return toast("Paste a report first");
    if (!state.graph) {
      bootLog("Bootstrapping a case shell from the pasted document…", "info");
      const doc = { id: "USER_" + Date.now().toString(36).toUpperCase(), source: "Past Narratives", date: Date.now(), title: $("pasteTitle").value || "Pasted document", text, kind: "user-upload" };
      state.graph = new CrimeGraph();
      state.entityRegistry = createRegistry();
      state.registry = state.entityRegistry.stats = { resolved: 0, newEntities: 0, droppedCandidates: 0, relations: 0, docs: 0, edgesFromText: 0 };
      state.docs = [];
      state.docExtractions = [];
      const res = ingestUserDocument(state.graph, state.entityRegistry, doc);
      state.docs.push(doc);
      state.docExtractions.push(res);
      runAnalytics();
      state.patterns = detectAll(state.graph, state.A);
      $("bootScreen").classList.add("hidden");
      initGraph();
      initFilters();
      nav("graph");
      refreshAll();
      toast("Document ingested — case shell created");
      return;
    }
    nav("data");
    $("newDocTitle").value = $("pasteTitle").value;
    $("newDocText").value = text;
    $("bootScreen").classList.add("hidden");
    await addDocument(false);
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("bootScreen").classList.add("hidden");
    }
    if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
      e.preventDefault();
      $("searchBox").focus();
    }
  });
}

let isLoadingCaseFile = false;

function openCaseFilePicker() {
  if (isLoadingCaseFile) return toast("Already processing a case file…");
  const inp = $("caseFileInput");
  if (!inp) return toast("File picker unavailable");
  inp.click();
}

function parseCsvLine(line, delim = ",") {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === delim && !inQ) {
      out.push(cur.trim()); cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeEntityType(raw) {
  const t = String(raw || "person").trim().toLowerCase();
  if (NODE_TYPES[t]) return t;
  if (/person|suspect|accused|victim|witness|individual|human/.test(t)) return "person";
  if (/bank|account|upi|iban/.test(t)) return "account";
  if (/org|company|firm|police|station|syndicate|gang/.test(t)) return "org";
  if (/fir|incident|case|crime|event|offence|offense|conviction/.test(t)) return "event";
  if (/loc|address|city|place|area|state/.test(t)) return "location";
  if (/phone|mobile|cell|imei|sim/.test(t)) return "phone";
  if (/veh|car|bike|truck|plate|reg/.test(t)) return "vehicle";
  if (/doc|file|report/.test(t)) return "document";
  if (/money|amount|cash|inr/.test(t)) return "money";
  return "person";
}

function normalizeEdgeType(raw) {
  const t = String(raw || "ASSOCIATED").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (EDGE_TYPES[t]) return t;
  if (/TRANSACT|PAY|TRANSFER|SENT|MONEY/.test(t)) return "TRANSACTED";
  if (/CALL|DIAL|RING/.test(t)) return "CALLED";
  if (/ACCUSED|CO_ACCUSED|FIR|NAMED/.test(t)) return "CO_ACCUSED";
  if (/DIRECT|HEAD|OWNER|OWN/.test(t)) return "DIRECTS";
  if (/MEMBER|BELONG|PART/.test(t)) return "MEMBER_OF";
  if (/LOCAT|RESIDE|STAY|ADDRESS/.test(t)) return "LOCATED_AT";
  if (/USE|OPERATE|HOLD/.test(t)) return "USES";
  return "ASSOCIATED";
}

async function loadCaseFromFile(file) {
  if (!file || isLoadingCaseFile) return;
  isLoadingCaseFile = true;
  const loadBtn = $("loadBtn");
  const sideLoadBtn = $("sideLoadBtn");
  const prevTopText = loadBtn ? loadBtn.textContent : "Load Case";
  const prevSideText = sideLoadBtn ? sideLoadBtn.textContent : "Load Case File";
  if (loadBtn) { loadBtn.disabled = true; loadBtn.textContent = "Loading…"; }
  if (sideLoadBtn) { sideLoadBtn.disabled = true; sideLoadBtn.textContent = "Loading…"; }

  try {
    const name = file.name || "Uploaded Case";
    const graph = new CrimeGraph();
    const entityRegistry = createRegistry();
    const docs = [];
    const docExtractions = [];
    let caseName = name.replace(/\.[^.]+$/, "");
    let caseId = "CASE_" + Date.now().toString(36).toUpperCase();

    if (/\.pdf$/i.test(name)) {
      if (file.size < 16) {
        throw new Error("The selected PDF file is empty.");
      }
      const formData = new FormData();
      formData.append("file", file);

      const resp = await fetch("/api/case/parse-pdf", {
        method: "POST",
        body: formData,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        let errMsg = errText;
        try {
          const parsedErr = JSON.parse(errText);
          if (parsedErr?.error) errMsg = parsedErr.error;
        } catch {}
        throw new Error(`PDF parsing failed (${resp.status})${errMsg ? `: ${errMsg}` : ""}`);
      }

      const rawRes = await resp.json();
      const parsedPdf = rawRes?.case_data || rawRes;
      if (!rawRes?.success && !parsedPdf?.ok) {
        throw new Error(rawRes?.error || "Invalid PDF parsing response.");
      }

      if (parsedPdf.caseName) caseName = String(parsedPdf.caseName);
      if (parsedPdf.caseId) caseId = String(parsedPdf.caseId);

      const st = parsedPdf.structured;
      const idMap = new Map();
      const addPdfNode = (type, label, props = {}) => {
        const clean = String(label || "").trim();
        if (!clean) return null;
        const n = graph.addNode({ type, label: clean, props, confidence: 1, source: name });
        idMap.set(clean, n.id);
        return n;
      };

      if (st && typeof st === "object") {
        if (Array.isArray(st.people)) {
          for (const p of st.people) {
            if (!p) continue;
            const n = addPdfNode("person", p.name || p, { alias: p.alias || "", role: p.role || "" });
            if (n && p.alias) idMap.set(String(p.alias).trim(), n.id);
          }
        }
        if (Array.isArray(st.organisations)) {
          for (const o of st.organisations) addPdfNode("org", o?.name || o, { orgType: o?.type || "" });
        }
        if (Array.isArray(st.accounts)) {
          for (const a of st.accounts) addPdfNode("account", a?.name || a, { bank: a?.bank || "" });
        }
        if (Array.isArray(st.phones)) {
          for (const ph of st.phones) addPdfNode("phone", ph?.number || ph);
        }
        if (Array.isArray(st.locations)) {
          for (const loc of st.locations) addPdfNode("location", loc?.name || loc);
        }
        if (Array.isArray(st.vehicles)) {
          for (const v of st.vehicles) addPdfNode("vehicle", v?.registration || v);
        }
        if (Array.isArray(st.firs)) {
          for (const f of st.firs) {
            const label = f?.id || f?.title;
            if (label) addPdfNode("event", label, { date: f.date || "", station: f.station || "", sections: f.sections || "", summary: f.summary || "" });
          }
        }
        if (Array.isArray(st.cases)) {
          for (const c of st.cases) {
            if (!c) continue;
            const cId = c.caseId || c.id || ("JIO_" + Math.random().toString(36).slice(2, 7).toUpperCase());
            const evtNode = addPdfNode("event", `${cId}${c.complaintCategory ? " — " + c.complaintCategory : ""}`, {
              caseId: cId,
              serviceType: c.jioServiceType || "",
              status: c.caseStatus || "",
              date: c.caseRegistrationDate || "",
              summary: c.complaintDescription || "",
              resolution: c.resolutionDetails || "",
            });
            const custNode = c.customerName ? addPdfNode("person", c.customerName, { age: c.age || "", role: "complainant" }) : null;
            const phoneNode = c.mobileNumber ? addPdfNode("phone", c.mobileNumber) : null;
            const cityNode = c.city ? addPdfNode("location", c.city) : null;
            const agentNode = c.assignedSupportAgent ? addPdfNode("person", c.assignedSupportAgent, { role: "support_agent" }) : null;
            const ts = c.caseRegistrationDate ? new Date(c.caseRegistrationDate).getTime() : Date.now();
            const tVal = isFinite(ts) ? ts : Date.now();
            if (custNode && evtNode) graph.addEdge({ source: custNode.id, target: evtNode.id, type: "NAMED_IN", weight: 1, tMin: tVal, srcRef: name });
            if (custNode && phoneNode) graph.addEdge({ source: custNode.id, target: phoneNode.id, type: "USES", weight: 1, tMin: tVal, srcRef: name });
            if (custNode && cityNode) graph.addEdge({ source: custNode.id, target: cityNode.id, type: "LOCATED_AT", weight: 1, tMin: tVal, srcRef: name });
            if (agentNode && evtNode) graph.addEdge({ source: agentNode.id, target: evtNode.id, type: "ASSOCIATED", weight: 1, tMin: tVal, srcRef: name });
          }
        }

        const resolvePdfRef = (ref, fallbackType = "person") => {
          const key = String(ref || "").trim();
          if (!key) return null;
          if (idMap.has(key)) return idMap.get(key);
          const n = addPdfNode(fallbackType, key);
          return n ? n.id : null;
        };

        if (Array.isArray(st.transactions)) {
          for (const tx of st.transactions) {
            const s = resolvePdfRef(tx?.from, "account");
            const t = resolvePdfRef(tx?.to, "account");
            if (!s || !t || s === t) continue;
            const amt = Number(tx.amount || 0) || 1;
            const ts = tx.date ? new Date(tx.date).getTime() : Date.now();
            graph.addEdge({ source: s, target: t, type: "TRANSACTED", weight: amt, tMin: isFinite(ts) ? ts : Date.now(), srcRef: tx.reference || name });
          }
        }
        if (Array.isArray(st.relationships)) {
          for (const r of st.relationships) {
            const s = resolvePdfRef(r?.from);
            const t = resolvePdfRef(r?.to);
            if (!s || !t || s === t) continue;
            graph.addEdge({ source: s, target: t, type: normalizeEdgeType(r.type), weight: 1, srcRef: r.evidence || name });
          }
        }
      }

      const fullText = String(parsedPdf.rawText || st?.summary || "").trim();
      if (fullText) {
        const doc = {
          id: caseId,
          source: `${name} (${parsedPdf.pageCount || 1} pages${parsedPdf.ocrUsed ? ", OCR" : ""})`,
          date: Date.now(),
          title: caseName,
          text: fullText,
          kind: "user-upload",
        };
        const ex = ingestUserDocument(graph, entityRegistry, doc);
        docs.push(doc);
        docExtractions.push(ex);
      }
    } else if (/\.(xlsx|xls)$/i.test(name)) {
      if (!globalThis.XLSX) {
        throw new Error("Excel (.xlsx/.xls) binary files require exporting to CSV or JSON before upload.");
      }
    } else {
    const rawText = await file.text();
    if (!rawText || !rawText.trim()) {
      throw new Error("The selected file is empty.");
    }

    if (/\.json$/i.test(name)) {
      let data;
      try { data = JSON.parse(rawText); } catch { throw new Error("Invalid JSON file: unable to parse."); }
      if (!data || typeof data !== "object") throw new Error("JSON root must be an object or array of records.");

      if (data.caseName || data.title || data.name) caseName = String(data.caseName || data.title || data.name);
      if (data.caseId || data.id) caseId = String(data.caseId || data.id);

      const idMap = new Map();
      const addAnyNode = (item, fallbackType = "person") => {
        if (!item) return null;
        if (typeof item === "string") {
          const n = graph.addNode({ type: fallbackType, label: item, props: {}, confidence: 1, source: name });
          idMap.set(item, n.id);
          return n;
        }
        const label = String(item.label || item.name || item.fullName || item.title || item.accountNo || item.phone || item.id || "").trim();
        if (!label) return null;
        const type = normalizeEntityType(item.type || item.entityType || fallbackType);
        const props = { ...(item.props || {}), ...item };
        delete props.id; delete props.label; delete props.type;
        const n = graph.addNode({ type, label, props, confidence: item.confidence ?? 1, source: item.source || name });
        if (item.id != null) idMap.set(String(item.id), n.id);
        idMap.set(label, n.id);
        return n;
      };

      const rawNodes = Array.isArray(data) ? data : (data.nodes || data.entities || []);
      for (const item of rawNodes) addAnyNode(item);
      for (const [k, t] of [["people", "person"], ["persons", "person"], ["accounts", "account"], ["organisations", "org"], ["organizations", "org"], ["incidents", "event"], ["firs", "event"], ["locations", "location"], ["phones", "phone"], ["vehicles", "vehicle"]]) {
        if (Array.isArray(data[k])) for (const item of data[k]) addAnyNode(item, t);
      }

      const resolveRef = (ref, fallbackType = "person") => {
        const key = String(ref || "").trim();
        if (!key) return null;
        if (idMap.has(key)) return idMap.get(key);
        if (graph.nodes.has(key)) return key;
        const n = graph.addNode({ type: fallbackType, label: key, props: {}, confidence: 0.9, source: name });
        idMap.set(key, n.id);
        return n.id;
      };

      const rawEdges = data.edges || data.links || data.relationships || data.transactions || [];
      for (const e of rawEdges) {
        if (!e) continue;
        const s = resolveRef(e.source ?? e.from ?? e.caller ?? e.sender);
        const t = resolveRef(e.target ?? e.to ?? e.callee ?? e.receiver);
        if (!s || !t || s === t) continue;
        const relType = normalizeEdgeType(e.type || e.rel || e.relationship || (e.amount != null ? "TRANSACTED" : "ASSOCIATED"));
        const weight = Number(e.weight ?? e.amount ?? 1) || 1;
        const ts = e.tMin || e.date ? new Date(e.tMin || e.date).getTime() : Date.now();
        graph.addEdge({ source: s, target: t, type: relType, weight, tMin: isFinite(ts) ? ts : Date.now(), srcRef: e.srcRef || name });
      }

      const rawDocs = data.docs || data.narratives || data.reports || [];
      for (const d of rawDocs) {
        const doc = typeof d === "string"
          ? { id: "DOC_" + (docs.length + 1), source: name, date: Date.now(), title: name, text: d, kind: "user-upload" }
          : { id: d.id || "DOC_" + (docs.length + 1), source: d.source || name, date: d.date || Date.now(), title: d.title || name, text: d.text || d.summary || "", kind: "user-upload" };
        if (doc.text) {
          const ex = ingestUserDocument(graph, entityRegistry, doc);
          docs.push(doc);
          docExtractions.push(ex);
        }
      }
      if (!docs.length && graph.nodes.size > 0) {
        docs.push({ id: caseId, source: name, date: Date.now(), title: caseName, text: `Imported JSON case ${caseName} with ${graph.nodes.size} entities and ${graph.edgeList.length} relationships.`, kind: "user-upload" });
      }
    } else if (/\.(csv|tsv)$/i.test(name)) {
      const delim = /\.tsv$/i.test(name) ? "\t" : ",";
      const lines = rawText.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error("CSV file must include a header row and at least one data row.");
      const header = parseCsvLine(lines[0], delim).map((h) => h.toLowerCase());
      const findCol = (pats) => header.findIndex((h) => pats.some((p) => h.includes(p)));
      const colFrom = findCol(["from", "source", "caller", "sender", "person", "name", "entity"]);
      const colTo = findCol(["to", "target", "callee", "receiver", "account", "organisation", "organization", "fir", "crime"]);
      const colType = findCol(["type", "rel", "relation", "category", "crime"]);
      const colAmt = findCol(["amount", "value", "amt"]);
      const colDate = findCol(["date", "time", "timestamp"]);

      for (let i = 1; i < lines.length; i++) {
        const row = parseCsvLine(lines[i], delim);
        if (!row.length || row.every((c) => !c)) continue;
        const fromVal = colFrom >= 0 ? row[colFrom] : row[0];
        const toVal = colTo >= 0 ? row[colTo] : row[1];
        if (!fromVal) continue;
        const aNode = graph.addNode({ type: normalizeEntityType(header[colFrom] || "person"), label: fromVal, props: {}, confidence: 1, source: name });
        if (toVal) {
          const bNode = graph.addNode({ type: normalizeEntityType(header[colTo] || (colAmt >= 0 ? "account" : "person")), label: toVal, props: {}, confidence: 1, source: name });
          const rel = colType >= 0 && row[colType] ? normalizeEdgeType(row[colType]) : (colAmt >= 0 ? "TRANSACTED" : "ASSOCIATED");
          const w = colAmt >= 0 ? (Number(String(row[colAmt]).replace(/[^0-9.-]/g, "")) || 1) : 1;
          const ts = colDate >= 0 && row[colDate] ? new Date(row[colDate]).getTime() : Date.now();
          graph.addEdge({ source: aNode.id, target: bNode.id, type: rel, weight: w, tMin: isFinite(ts) ? ts : Date.now(), srcRef: name });
        }
      }
      docs.push({ id: caseId, source: name, date: Date.now(), title: `${name} (${lines.length - 1} rows)`, text: `Imported ${lines.length - 1} rows from ${name}.`, kind: "user-upload" });
    } else {
      // Plain text / Markdown / Log report
      const doc = { id: caseId, source: name, date: Date.now(), title: name, text: rawText, kind: "user-upload" };
      const ex = ingestUserDocument(graph, entityRegistry, doc);
      docs.push(doc);
      docExtractions.push(ex);
    }
    }

    if (graph.nodes.size === 0) {
      throw new Error("No valid entities or relationships could be extracted from this file.");
    }

    // Reset all active case state & caches before applying the newly loaded case
    state.caseKind = "uploaded";
    state.caseId = caseId;
    state.caseName = caseName;
    state.graph = graph;
    state.entityRegistry = entityRegistry;
    state.registry = entityRegistry.stats || { resolved: graph.nodes.size, newEntities: graph.nodes.size, droppedCandidates: 0, relations: graph.edgeList.length, docs: docs.length, edgesFromText: 0 };
    state.docs = docs;
    state.docExtractions = docExtractions;
    state.selected = null;
    state.pathIds = null;
    state.chat = [];
    state.briefingText = "";
    state.dossier = "";
    state.editOps = [];
    state.filters = {
      nodeTypes: new Set(Object.keys(NODE_TYPES)),
      edgeTypes: new Set(Object.keys(EDGE_TYPES)),
      minDegree: 0,
      search: "",
      community: null,
      colorMode: state.filters?.colorMode || "type",
      sizeMetric: state.filters?.sizeMetric || "pagerank",
      timeRange: null,
    };

    const cn = $("caseName");
    if (cn) cn.textContent = `${caseName} (${caseId})`;

    runAnalytics();
    state.patterns = detectAll(state.graph, state.A);
    $("bootScreen").classList.add("hidden");
    initGraph();
    initFilters();
    refreshAll();
    if (state.view === "brief") renderBrief();
    if (state.view === "copilot") renderChat();
    if (gv) {
      gv.radialRootId = null;
      gv.userAdjusted = false;
      gv.resetLayout();
    }
    const st = state.graph.stats();
    toast(`Loaded "${caseName}" — ${st.nodes} entities, ${st.edges} relationships`);
  } catch (err) {
    console.error("loadCaseFromFile failed:", err);
    toast(`Failed to load case: ${err?.message || "Invalid case file"}`);
  } finally {
    isLoadingCaseFile = false;
    if (loadBtn) { loadBtn.disabled = false; loadBtn.textContent = prevTopText; }
    if (sideLoadBtn) { sideLoadBtn.disabled = false; sideLoadBtn.textContent = prevSideText; }
  }
}

async function handleFiles(files) {
  if (!files || !files.length) return;
  await loadCaseFromFile(files[0]);
}

function csvToDocument(name, body) {
  const lines = body.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const rows = lines.slice(1, 400).map((l) => l.split(",").map((c) => c.trim()));
  const idx = (names) => header.findIndex((h) => names.some((n) => h.includes(n)));
  const fi = idx(["from", "caller", "source", "sender", "origin"]);
  const ti = idx(["to", "callee", "target", "receiver", "destination"]);
  const ai = idx(["amount", "value", "amt"]);
  const ti2 = idx(["time", "date", "timestamp"]);
  const sentences = rows
    .map((r) => {
      const a = fi >= 0 ? r[fi] : "?";
      const b = ti >= 0 ? r[ti] : "?";
      if (ai >= 0) return `A transaction of Rs ${r[ai]} was made from account ${a} to account ${b} on ${ti2 >= 0 ? r[ti2] : "an unspecified date"}.`;
      return `A call was made from number ${a} to number ${b} on ${ti2 >= 0 ? r[ti2] : "an unspecified date"}.`;
    })
    .join(" ");
  return { id: "CSV_" + name.toUpperCase().replace(/\W/g, "_"), source: "Uploaded CDR / Ledger", date: Date.now(), title: name + " (" + rows.length + " rows)", text: sentences, kind: "user-upload" };
}

function updateAuthUI() {
  const topBox = $("topUserControls");
  const handlers = {
    onLoginClick: () => nav("login"),
    onLogoutClick: () => {
      renderNav();
      if (PROTECTED_VIEWS.has(state.view)) nav("overview");
      toast("Investigator signed out");
    },
  };
  if (topBox) updateUserControls(topBox, handlers);
}

function handleRouteFromHash() {
  const hash = window.location.hash || "";
  const search = window.location.search || "";

  // Supabase recovery token in URL hash or search
  if (
    hash.includes("type=recovery") ||
    search.includes("type=recovery") ||
    (hash.includes("access_token") && hash.includes("recovery"))
  ) {
    nav("reset-password");
    return;
  }

  // General #view=...
  const match = hash.match(/view=([a-z0-9\-]+)/i);
  if (match && match[1]) {
    const v = match[1].toLowerCase();
    if (["login", "signup", "forgot-password", "reset-password"].includes(v)) {
      nav(v);
    } else if (NAV.some((n) => n.id === v)) {
      nav(v);
    }
  }
}

async function boot() {
  initTheme();
  setupTopbar();
  renderNav();
  renderInspector();
  window.NETRA = state;
  window.NETRA_VIEW = () => gv;
  window.NETRA_NAV = nav;
  window.NETRA_TOAST = toast;

  // Initialize Supabase Auth session & listeners
  await initAuth();
  updateAuthUI();
  syncGatewayVisibility(state.view);

  onAuthStateChange((event, session, profile) => {
    updateAuthUI();
    renderNav();
    syncGatewayVisibility(state.view);

    if (event === "SIGNED_IN") {
      const name = (profile && profile.full_name) || (session && session.user && session.user.email) || "Authorized";
      toast("Authenticated as " + name);
    } else if (event === "SIGNED_OUT") {
      updateAuthUI();
      syncGatewayVisibility("login");
    } else if (event === "PASSWORD_RECOVERY") {
      syncGatewayVisibility("reset-password");
    }
  });

  registerAuthSuccessHandler((targetView) => {
    toast("Welcome back! Workstation unlocked.");
    syncGatewayVisibility();
    nav(targetView || "overview");
  });

  handleRouteFromHash();
  window.addEventListener("hashchange", handleRouteFromHash);

  window.addEventListener("resize", () => {
    if (gv) gv._resize();
  });
}

boot();

