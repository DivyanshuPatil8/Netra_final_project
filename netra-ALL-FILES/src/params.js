import { fmtInt, fmtMoney, escapeHtml as esc } from "./util.js";
import { NODE_TYPES, EDGE_TYPES } from "./graph.js";
import { nodeColor } from "./theme.js";

const DEF = {
  structuringThreshold: 50000,
  structuringWindowDays: 7,
  structuringMinCount: 8,
  cycleMinAmount: 100000,
  cycleMaxLen: 6,
  layeringWindowHours: 72,
  muleMinSenders: 5,
  muleMaxIn: 50000,
  muleMaxOut: 4,
  burnerMinCalls: 15,
  burnerMaxDays: 45,
  burnerMinUsers: 4,
  burstZ: 3.2,
  nightFrac: 0.22,
  shellMin: 3,
  cliqueMinShared: 2,
  cliqueMinDensity: 0.5,
};

export const PARAM_GROUPS = [
  {
    id: "structuring",
    title: "Structuring / smurfing",
    detector: "STRUCTURING",
    note: "Many credits just under a reporting threshold, from many sources, into one account inside a rolling window.",
    params: [
      { key: "structuringThreshold", label: "Reporting threshold", unit: "₹", min: 1000, max: 2000000, step: 1000, dir: -1 },
      { key: "structuringWindowDays", label: "Rolling window", unit: "days", min: 1, max: 90, step: 1, dir: -1 },
      { key: "structuringMinCount", label: "Min deposits in window", unit: "txns", min: 2, max: 80, step: 1, dir: 1 },
    ],
  },
  {
    id: "circular",
    title: "Circular flow / round-tripping",
    detector: "CIRCULAR_FLOW",
    note: "Funds that leave an account and return to it through a ring of intermediaries.",
    params: [
      { key: "cycleMinAmount", label: "Minimum leg value", unit: "₹", min: 1000, max: 20000000, step: 1000, dir: 1 },
      { key: "cycleMaxLen", label: "Longest ring accepted", unit: "hops", min: 2, max: 10, step: 1, dir: -1 },
    ],
  },
  {
    id: "layering",
    title: "Layering / transit accounts",
    detector: "LAYERING",
    note: "Accounts that receive and push out almost the whole balance, fast, with little legitimate purpose.",
    params: [{ key: "layeringWindowHours", label: "Inbound-to-outbound window", unit: "hrs", min: 1, max: 720, step: 1, dir: -1 }],
  },
  {
    id: "mules",
    title: "Money-mule accounts",
    detector: "MULE_ACCOUNT",
    note: "Accounts collecting many small credits and consolidating them into few destinations.",
    params: [
      { key: "muleMinSenders", label: "Min distinct senders", unit: "send", min: 2, max: 40, step: 1, dir: 1 },
      { key: "muleMaxIn", label: "Max credit counted as small", unit: "₹", min: 1000, max: 500000, step: 1000, dir: -1 },
      { key: "muleMaxOut", label: "Max consolidation targets", unit: "acct", min: 1, max: 25, step: 1, dir: -1 },
    ],
  },
  {
    id: "burner",
    title: "Burner handsets",
    detector: "BURNER_PHONE",
    note: "Short-lived numbers touched by many handsets and many people, then discarded.",
    params: [
      { key: "burnerMinCalls", label: "Min calls on the handset", unit: "calls", min: 2, max: 400, step: 1, dir: 1 },
      { key: "burnerMaxDays", label: "Max lifespan to count as burner", unit: "days", min: 1, max: 400, step: 1, dir: -1 },
      { key: "burnerMinUsers", label: "Min distinct counterparties", unit: "usr", min: 2, max: 40, step: 1, dir: 1 },
    ],
  },
  {
    id: "burst",
    title: "Temporal bursts",
    detector: "TEMPORAL_BURST",
    note: "A statistically abnormal spike of activity inside an otherwise quiet period.",
    params: [{ key: "burstZ", label: "Z-score to flag a burst", unit: "σ", min: 1, max: 8, step: 0.1, dir: 1 }],
  },
  {
    id: "night",
    title: "Night-time activity",
    detector: "NIGHT_ACTIVITY",
    note: "Communication concentrated in the small hours relative to the entity's own baseline.",
    params: [{ key: "nightFrac", label: "Share of night activity", unit: "0-1", min: 0.01, max: 1, step: 0.01, dir: 1 }],
  },
  {
    id: "shells",
    title: "Shell / front companies",
    detector: "SHELL_CLUSTER",
    note: "Registered entities sharing a company address, directors or registration agent.",
    params: [{ key: "shellMin", label: "Min companies on one address", unit: "org", min: 2, max: 12, step: 1, dir: 1 }],
  },
  {
    id: "clique",
    title: "Co-accused cliques",
    detector: "CO_ACCUSED_CLIQUE",
    note: "Dense groups of people repeatedly named together in the same FIRs.",
    params: [
      { key: "cliqueMinShared", label: "Min shared FIRs", unit: "firs", min: 1, max: 12, step: 1, dir: 1 },
      { key: "cliqueMinDensity", label: "Min clique density", unit: "0-1", min: 0.1, max: 1, step: 0.05, dir: 1 },
    ],
  },
  {
    id: "rest",
    title: "Impossible travel & recidivism",
    detector: "IMPOSSIBLE_TRAVEL / REPEAT_OFFENDER",
    note: "Physical sightings that beat the clock, and prior convictions weighted into risk. These detectors are structural — they compare distance against elapsed time and count convictions, so they have no numeric dial.",
    params: [],
  },
];

export function defaultThresholds() {
  return Object.assign({}, DEF);
}

export function isDefault(key, value) {
  return DEF[key] != null && Number(value) === Number(DEF[key]);
}

export function readThresholds(raw) {
  const out = {};
  for (const g of PARAM_GROUPS) {
    for (const p of g.params) {
      const v = raw ? raw[p.key] : undefined;
      if (v === "" || v == null) continue;
      const num = Number(v);
      if (!isFinite(num)) continue;
      out[p.key] = num;
    }
  }
  return out;
}

export function changedParamKeys(th) {
  const keys = [];
  for (const g of PARAM_GROUPS) {
    for (const p of g.params) if (th && th[p.key] != null && !isDefault(p.key, th[p.key])) keys.push(p.key);
  }
  return keys;
}

export function scaleThresholds(th, factor) {
  const out = {};
  for (const g of PARAM_GROUPS) {
    for (const p of g.params) {
      const cur = th && th[p.key] != null ? Number(th[p.key]) : DEF[p.key];
      const dir = p.dir || 1;
      const mult = dir > 0 ? factor : 1 / factor;
      let v = cur * mult;
      if (p.step < 1) v = Math.round(v / p.step) * p.step;
      else v = Math.round(v);
      v = Math.min(p.max, Math.max(p.min, v));
      if (p.step < 1) v = Number(v.toFixed(2));
      out[p.key] = v;
    }
  }
  return out;
}

export function resolveTargetId(graph, value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (graph.nodes.has(raw)) return raw;
  const low = raw.toLowerCase();
  let hit = null;
  for (const n of graph.nodes.values()) {
    if (n.label.toLowerCase() === low) return n.id;
    if (!hit && [...n.aliases].some((a) => a.toLowerCase() === low)) hit = n.id;
  }
  return hit;
}

export function replayOps(graph, ops) {
  let applied = 0;
  let skipped = 0;
  for (const op of ops || []) {
    if (!op) continue;
    if (op.op === "add") {
      const node = graph.addNode({ type: op.type, label: op.label, props: op.props, confidence: 1, source: "ANALYST_INPUT" });
      for (const l of op.links || []) {
        const to = graph.nodes.has(l.to) ? l.to : resolveTargetId(graph, l.to);
        if (to && to !== node.id) graph.addEdge({ source: node.id, target: to, type: l.rel, weight: l.weight || 1, srcRef: "ANALYST_INPUT" });
      }
      applied++;
    } else if (op.op === "update") {
      const node = graph.nodes.get(op.id);
      if (!node) {
        skipped++;
        continue;
      }
      if (op.patch && op.patch.label && op.patch.label !== node.label) {
        node.aliases.add(node.label);
        node.aliases.delete(op.patch.label);
        node.label = op.patch.label;
      }
      for (const [k, v] of Object.entries((op.patch && op.patch.props) || {})) {
        if (v === "" || v == null) delete node.props[k];
        else node.props[k] = v;
      }
      applied++;
    } else if (op.op === "remove") {
      if (graph.removeNode(op.id)) applied++;
      else skipped++;
    }
  }
  return { applied, skipped };
}

function kvStore() {
  try {
    const r = window.root || (typeof root !== "undefined" ? root : null);
    return r && r.kv ? r.kv.netra : null;
  } catch (e) {
    return null;
  }
}

export async function loadPrefs() {
  try {
    const store = kvStore();
    if (!store) return null;
    const prefs = await store.get("prefs");
    return prefs && typeof prefs === "object" ? prefs : null;
  } catch (e) {
    return null;
  }
}

export async function savePrefs(prefs) {
  try {
    const store = kvStore();
    if (!store) return false;
    await store.set("prefs", prefs);
    return true;
  } catch (e) {
    return false;
  }
}

export async function clearPrefs() {
  try {
    const store = kvStore();
    if (!store) return false;
    await store.delete("prefs");
    return true;
  } catch (e) {
    return false;
  }
}

export function blankUI() {
  return { q: "", type: "", adding: false, editing: null, pendingDelete: null, limit: 200, link: "", rel: "ASSOCIATED" };
}

export function paramSpec(key) {
  for (const g of PARAM_GROUPS) for (const p of g.params) if (p.key === key) return p;
  return null;
}

export function thresholdSummary(state) {
  const changed = changedParamKeys(state.thresholds || {});
  const classes = state.patterns ? new Set(state.patterns.findings.map((f) => f.code)).size : 0;
  return {
    changed: changed.length,
    count: state.patterns ? state.patterns.count : 0,
    classes,
    elapsed: state.patterns ? Math.round(state.patterns.elapsed) : 0,
    hint: changed.length ? changed.length + " of 17 changed from default" : "all 17 at default",
  };
}

export const CASE_DEFAULTS = { jurisdiction: "National Crime Records Bureau", window: "180 days" };
export const GEN_DEFAULTS = { small: 778822, full: 20260630 };

export function blankCaseMeta() {
  return Object.assign({}, CASE_DEFAULTS);
}

const TYPE_KEYS = Object.keys(NODE_TYPES);

function moneyUnit(key, value) {
  const spec = paramSpec(key);
  if (!spec || spec.unit !== "₹") return spec ? spec.unit : "";
  return fmtMoney(Number(value), true);
}

export function renderParamsView(box, ctx) {
  const { state, api } = ctx;
  if (!state.graph) {
    box.innerHTML = `<div class="gridPad"><div class="card"><div class="mini">Load a case first — parameters act on the loaded knowledge graph.</div></div></div>`;
    return;
  }
  const ui = state._pmUI || (state._pmUI = blankUI());
  const th = state.thresholds || (state.thresholds = {});
  const sum = thresholdSummary(state);
  const edits = state.editOps || [];
  const g = state.graph;
  const stats = g.stats();
  const gen = state.gen || {};
  const meta = state.caseMeta || (state.caseMeta = { jurisdiction: "", window: "" });

  const caseCard = `<div class="card">
    <h2 class="vh">Case parameters <span class="hint">the case identity shown across the workstation</span></h2>
    <div class="pmGrid">
      <label class="pmField">CASE TITLE<input id="pmTitle" value="${esc(state.caseName || "")}"></label>
      <label class="pmField">JURISDICTION<input id="pmJuris" value="${esc(meta.jurisdiction || "")}"></label>
      <label class="pmField">ANALYSIS WINDOW<input id="pmWindow" value="${esc(meta.window || "")}" placeholder="180 days"></label>
      <label class="pmField">CORPUS SEED<input id="pmSeed" type="number" value="${Number(gen[state.caseKind]) || 0}"></label>
    </div>
    <div class="pmActions" style="margin-top:10px">
      <button class="tbtn sm" id="pmApplyMeta">Apply</button>
      <button class="tbtn sm warn" id="pmRebuild">Rebuild corpus from seed</button>
      <button class="tbtn sm" id="pmReload">Reload this case</button>
    </div>
    <div class="legendNote" style="margin-top:8px">Rebuilding regenerates the synthetic corpus with a fresh PRNG seed — different names, accounts, handset numbers and timings, same planted structure. Your entity edits are replayed onto the rebuilt graph afterwards.</div>
  </div>`;

  const groups = PARAM_GROUPS.map((gp) => {
    const body = gp.params.length
      ? gp.params
          .map((p) => {
            const val = th[p.key] != null ? th[p.key] : DEF[p.key];
            const cls = isDefault(p.key, val) ? "pmRow" : "pmRow changed";
            return `<div class="${cls}"><span class="lbl">${esc(p.label)}</span><span class="unit" data-unit="${p.key}">${esc(moneyUnit(p.key, val))}</span><input type="number" data-pm="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${val}"></div>`;
          })
          .join("")
      : `<div class="mini">No numeric dial — structural detector.</div>`;
    return `<div class="pmGroup"><h3>${esc(gp.title)} <span class="mono" style="color:var(--dim);font-weight:400">${esc(gp.detector)}</span></h3><div class="note">${esc(gp.note)}</div>${body}</div>`;
  }).join("");

  const paramCard = `<div class="card">
    <h2 class="vh">Detection thresholds <span class="hint" id="pmThHint">${esc(sum.hint)} · detectors re-run live on every change</span></h2>
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin-bottom:12px">
      <div id="pmKpiFind">${api.kpi("Anomalies", fmtInt(sum.count), sum.classes + " detector classes fired", sum.count > 40 ? "warn" : "")}</div>
      <div id="pmKpiTh">${api.kpi("Thresholds", fmtInt(17 - sum.changed), sum.changed ? sum.changed + " changed from default" : "pristine baseline")}</div>
      <div id="pmKpiScope">${api.kpi("Scanned", fmtInt(stats.nodes) + " + " + fmtInt(stats.edges), "entities + relations in scope")}</div>
      <div id="pmKpiRun">${api.kpi("Detector sweep", sum.elapsed + " ms", "12 detectors, current thresholds")}</div>
    </div>
    <div class="pmActions" style="margin-bottom:12px">
      <button class="tbtn sm" id="pmRerun">Re-run detectors</button>
      <button class="tbtn sm" id="pmResetTh" ${sum.changed ? "" : "disabled"}>Reset to defaults</button>
      <button class="tbtn sm" id="pmStrict">Tighten (precision)</button>
      <button class="tbtn sm" id="pmLoose">Loosen (recall)</button>
    </div>
    <div class="pmGrid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">${groups}</div>
  </div>`;

  const rows = entityRows(state, ui);
  const editCount = edits.length;
  const entityCard = `<div class="card">
    <h2 class="vh">Entity editor <span class="hint">${fmtInt(rows.total)} matching · ${fmtInt(stats.nodes)} entities · ${editCount} analyst edit${editCount === 1 ? "" : "s"}</span></h2>
    <div class="flexrow" style="margin-bottom:10px">
      <input id="pmQ" placeholder="search name, alias, id…" value="${esc(ui.q)}" style="background:var(--bg2);border:1px solid var(--line2);border-radius:6px;padding:6px 9px;font-size:11.5px;font-family:var(--mono);min-width:170px">
      <select id="pmType" class="mini" style="width:auto">
        <option value="">all entity types</option>
        ${TYPE_KEYS.map((t) => `<option value="${t}" ${ui.type === t ? "selected" : ""}>${NODE_TYPES[t].label}</option>`).join("")}
      </select>
      <button class="tbtn sm primary" id="pmAdd">+ Add entity</button>
      <button class="tbtn sm" id="pmResetEdits" ${editCount ? "" : "disabled"}>Revert ${editCount ? editCount + " " : ""}edit${editCount === 1 ? "" : "s"}</button>
    </div>
    ${ui.adding || ui.editing ? entityForm(state, ui, api) : ""}
    <div class="pmTableWrap">
      <table class="tbl"><thead><tr><th>Type</th><th>Entity</th><th>Deg</th><th>PageRank</th><th>Cluster</th><th>Risk</th><th></th></tr></thead><tbody>
      ${rows.shown.map((n) => entityRow(state, n, ui)).join("") || `<tr><td colspan="7" class="mini" style="padding:14px">No entities match.</td></tr>`}
      </tbody></table>
    </div>
    ${rows.total > rows.shown.length ? `<div class="mini" style="margin-top:6px">showing the ${rows.shown.length} most-connected of ${fmtInt(rows.total)} — narrow the search to reach the rest</div>` : ""}
  </div>`;

  const savedCard = `<div class="card tight">
    <div class="flexrow">
      <span class="mini" style="letter-spacing:.14em">PERSISTENCE</span>
      <span class="mini" id="pmSavedState">${state.prefsSaved ? "saved in this browser" : "not saved"}</span>
      <span style="flex:1"></span>
      <button class="tbtn sm" id="pmSaveNow">Save now</button>
      <button class="tbtn sm" id="pmWipe">Clear saved parameters</button>
    </div>
    <div class="legendNote" style="margin-top:6px">Thresholds, case parameters and your entity additions/edits are stored per-browser in the platform key-value store, so they survive a reload and are restored the next time the case is loaded.</div>
  </div>`;

  box.innerHTML = `<div class="gridPad">
    <h2 class="vh">Parameters &amp; Entities <span class="hint">tune detection thresholds and curate the knowledge graph, then re-run the analytics</span></h2>
    ${caseCard}
    ${paramCard}
    ${entityCard}
    ${savedCard}
  </div>`;

  wire(box, ctx, ui);
  if (ctx.keepFocus) {
    const f = box.querySelector(ctx.keepFocus);
    if (f) {
      f.focus();
      try {
        f.setSelectionRange(f.value.length, f.value.length);
      } catch (e) {}
    }
  }
}

export function refreshParamsLive(box, state) {
  if (!box || !state.patterns) return;
  const sum = thresholdSummary(state);
  const hint = box.querySelector("#pmThHint");
  if (hint) hint.innerHTML = esc(sum.hint) + " · detectors re-run live on every change";
  const kf = box.querySelector("#pmKpiFind");
  const kt = box.querySelector("#pmKpiTh");
  const kr = box.querySelector("#pmKpiRun");
  const ctx = state._pmApi;
  if (ctx) {
    if (kf) kf.innerHTML = ctx.kpi("Anomalies", fmtInt(sum.count), sum.classes + " detector classes fired", sum.count > 40 ? "warn" : "");
    if (kt) kt.innerHTML = ctx.kpi("Thresholds", fmtInt(17 - sum.changed), sum.changed ? sum.changed + " changed from default" : "pristine baseline");
    if (kr) kr.innerHTML = ctx.kpi("Detector sweep", sum.elapsed + " ms", "12 detectors, current thresholds");
  }
  for (const inp of box.querySelectorAll("input[data-pm]")) {
    const key = inp.dataset.pm;
    const row = inp.closest(".pmRow");
    if (row) row.classList.toggle("changed", !isDefault(key, inp.value === "" ? DEF[key] : inp.value));
    const unit = box.querySelector(`[data-unit="${key}"]`);
    if (unit) unit.textContent = moneyUnit(key, inp.value === "" ? DEF[key] : inp.value);
  }
  const rb = box.querySelector("#pmResetTh");
  if (rb) rb.disabled = sum.changed === 0;
  const extra = box.querySelector("#pmKpiFind .kpi");
  if (extra) extra.classList.toggle("warn", sum.count > 40);
}

function entityRows(state, ui) {
  let arr = [...state.graph.nodes.values()];
  if (ui.type) arr = arr.filter((n) => n.type === ui.type);
  const q = (ui.q || "").trim().toLowerCase();
  if (q) arr = arr.filter((n) => n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || [...n.aliases].some((a) => a.toLowerCase().includes(q)));
  arr.sort((a, b) => (b.degree || 0) - (a.degree || 0) || a.label.localeCompare(b.label));
  const total = arr.length;
  return { total, shown: arr.slice(0, ui.limit || 200) };
}

function entityRow(state, n, ui) {
  const m = state.A && state.A.byNode.get(n.id);
  const meta = Object.assign({ label: n.type }, NODE_TYPES[n.type] || {}, { color: nodeColor(n.type) });
  const pending = ui.pendingDelete === n.id;
  const alias = n.props.alias ? `<span class="mini"> aka ${esc(n.props.alias)}</span>` : "";
  const mine = n.sources.has("ANALYST_INPUT") ? `<span class="pill" style="background:var(--accent-soft);color:var(--accent)">analyst</span>` : "";
  return `<tr data-id="${esc(n.id)}">
    <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${meta.color};margin-right:5px"></span><span class="mini">${esc(meta.label)}</span></td>
    <td class="name">${esc(n.label)}${alias}${mine ? " " + mine : ""}${n.props.note ? ` <span class="mini">${esc(n.props.note)}</span>` : ""}</td>
    <td class="mono">${m ? m.degree : n.degree || 0}</td>
    <td class="mono">${m ? m.pageRank.toFixed(4) : "—"}</td>
    <td class="mono">${m ? m.community : "—"}</td>
    <td>${n.props.riskTier ? `<span class="pill sev${n.props.riskTier === "A" ? 5 : n.props.riskTier === "B" ? 4 : 2}">${esc(n.props.riskTier)}</span>` : "—"}</td>
    <td style="white-space:nowrap">
      <button class="iconBtn" data-act="edit" title="edit entity">✎</button>
      <button class="iconBtn ${pending ? "danger" : ""}" data-act="del" title="delete entity">${pending ? "confirm?" : "✕"}</button>
    </td>
  </tr>`;
}

function entityForm(state, ui, api) {
  const n = ui.editing ? state.graph.nodes.get(ui.editing) : null;
  const type = n ? n.type : ui.addType || "person";
  const label = n ? n.label : ui.addLabel || "";
  const props = (n && n.props) || {};
  const candidates = [...state.graph.nodes.values()]
    .filter((c) => !n || c.id !== n.id)
    .sort((a, b) => (b.degree || 0) - (a.degree || 0))
    .slice(0, 400);
  const datalist = `<datalist id="pmTargets">${candidates
    .map((c) => `<option value="${esc(c.id)}" label="${esc(c.label)} (${esc((NODE_TYPES[c.type] || {}).label || c.type)})"></option>`)
    .join("")}</datalist>`;
  return `<div class="card tight" style="border-color:var(--accent);background:var(--panel2)">
    <h2 class="vh" style="margin-bottom:8px">${n ? "Edit entity" : "New entity"} <span class="hint">${n ? esc(n.id) : "recorded with analyst provenance · confidence 1.0"}</span></h2>
    <div class="pmGrid">
      <label class="pmField">TYPE<select id="pmfType" ${n ? "disabled" : ""}>${TYPE_KEYS.map((t) => `<option value="${t}" ${type === t ? "selected" : ""}>${NODE_TYPES[t].label}</option>`).join("")}</select></label>
      <label class="pmField">LABEL<input id="pmfLabel" value="${esc(label)}" placeholder="${esc(typePlaceholder(type))}"></label>
      <label class="pmField">ALIAS / AKA<input id="pmfAlias" value="${esc(props.alias || "")}" placeholder="nickname, registered name, IMEI…"></label>
      <label class="pmField">RISK TIER<select id="pmfRisk">
        <option value="">unassessed</option>
        ${["A", "B", "C", "D", "E"]
          .map((r) => `<option value="${r}" ${props.riskTier === r ? "selected" : ""}>${r}${r === "A" ? " — critical" : r === "B" ? " — high" : r === "C" ? " — elevated" : r === "D" ? " — low" : " — cleared"}</option>`)
          .join("")}
      </select></label>
      <label class="pmField">ROLE / NOTE<input id="pmfNote" value="${esc(props.note || "")}" placeholder="mastermind, financier, courier, front company…"></label>
      <label class="pmField">EXTRA ATTRIBUTES<input id="pmfExtra" value="${esc(extraString(props))}" placeholder="key=value, key=value"></label>
    </div>
    ${
      n
        ? ""
        : `<div class="pmGrid" style="margin-top:8px;grid-template-columns:2fr 1fr">
      <label class="pmField">LINK TO EXISTING ENTITY (optional)<input id="pmfTarget" list="pmTargets" placeholder="start typing a name, phone, account…" value="${esc(ui.link || "")}"></label>
      <label class="pmField">RELATION<select id="pmfRel">${Object.keys(EDGE_TYPES)
        .map((t) => `<option value="${t}" ${t === (ui.rel || "ASSOCIATED") ? "selected" : ""}>${EDGE_TYPES[t].label}</option>`)
        .join("")}</select></label>
    </div>`
    }
    ${datalist}
    <div class="pmActions" style="margin-top:10px">
      <button class="tbtn sm primary" id="pmfSave">${n ? "Save changes" : "Add entity"}</button>
      <button class="tbtn sm" id="pmfCancel">Cancel</button>
      <span class="mini" id="pmfErr" style="color:var(--danger)"></span>
    </div>
  </div>`;
}

function extraString(props) {
  return Object.entries(props)
    .filter(([k]) => !["alias", "riskTier", "note"].includes(k))
    .map(([k, v]) => k + "=" + (Array.isArray(v) ? v.join("|") : v))
    .join(", ");
}

function typePlaceholder(type) {
  return (
    {
      person: "Ravi Shankar Menon",
      org: "Ganesh Exports Pvt Ltd",
      location: "Nehru Place, Delhi",
      phone: "+91 98100 12345",
      account: "HDFC 501002345678",
      vehicle: "DL 3C AB 4471",
      event: "FIR 0442/2026",
      document: "INTEL NOTE — 14 Mar",
      money: "cash seizure 12,00,000",
    }[type] || "label"
  );
}

function wire(box, ctx, ui) {
  const { state, api } = ctx;
  const th = state.thresholds || (state.thresholds = {});

  const applyMeta = () => {
    api.setCaseMeta({
      title: box.querySelector("#pmTitle").value,
      jurisdiction: box.querySelector("#pmJuris").value,
      window: box.querySelector("#pmWindow").value,
    });
  };
  box.querySelector("#pmApplyMeta").onclick = applyMeta;
  for (const id of ["#pmTitle", "#pmJuris", "#pmWindow"]) box.querySelector(id).onchange = applyMeta;
  box.querySelector("#pmRebuild").onclick = () => api.rebuildCase(+box.querySelector("#pmSeed").value);
  box.querySelector("#pmReload").onclick = () => api.reloadCase();

  for (const inp of box.querySelectorAll("input[data-pm]")) {
    inp.oninput = () => {
      const key = inp.dataset.pm;
      const raw = inp.value;
      if (raw === "") delete th[key];
      else {
        const spec = paramSpec(key);
        let v = Number(raw);
        if (!isFinite(v)) return;
        if (spec) v = Math.min(spec.max, Math.max(spec.min, v));
        th[key] = v;
      }
      api.setThreshold(key, th[key]);
    };
    inp.onblur = () => {
      if (inp.value === "") api.render();
    };
  }

  box.querySelector("#pmRerun").onclick = () => api.rerun();
  box.querySelector("#pmResetTh").onclick = () => api.resetThresholds();
  box.querySelector("#pmStrict").onclick = () => api.bulkThresholds(1.5);
  box.querySelector("#pmLoose").onclick = () => api.bulkThresholds(0.66);

  const q = box.querySelector("#pmQ");
  q.oninput = () => {
    ui.q = q.value;
    api.render({ keepFocus: "#pmQ" });
  };
  box.querySelector("#pmType").onchange = (e) => {
    ui.type = e.target.value;
    api.render();
  };
  box.querySelector("#pmAdd").onclick = () => {
    ui.adding = !ui.adding;
    ui.editing = null;
    api.render();
  };
  box.querySelector("#pmResetEdits").onclick = () => api.resetEdits();
  box.querySelector("#pmSaveNow").onclick = () => api.saveNow();
  box.querySelector("#pmWipe").onclick = () => api.wipe();

  for (const tr of box.querySelectorAll("tbody tr[data-id]")) {
    tr.onclick = (e) => {
      const btn = e.target.closest(".iconBtn");
      if (!btn) {
        api.selectEntity(tr.dataset.id);
        return;
      }
      if (btn.dataset.act === "edit") {
        ui.editing = tr.dataset.id;
        ui.adding = false;
        ui.pendingDelete = null;
        api.render();
      } else if (btn.dataset.act === "del") {
        if (ui.pendingDelete === tr.dataset.id) {
          ui.pendingDelete = null;
          api.removeEntity(tr.dataset.id);
        } else {
          ui.pendingDelete = tr.dataset.id;
          api.render();
        }
      }
    };
  }

  const save = box.querySelector("#pmfSave");
  if (save) {
    save.onclick = () => {
      const err = box.querySelector("#pmfErr");
      const label = box.querySelector("#pmfLabel").value.trim();
      if (!label) {
        err.textContent = "a label is required";
        return;
      }
      const props = {};
      const alias = box.querySelector("#pmfAlias").value.trim();
      const risk = box.querySelector("#pmfRisk").value;
      const note = box.querySelector("#pmfNote").value.trim();
      if (alias) props.alias = alias;
      if (risk) props.riskTier = risk;
      if (note) props.note = note;
      for (const part of box.querySelector("#pmfExtra").value.split(",")) {
        const i = part.indexOf("=");
        if (i < 0) continue;
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k && v) props[k] = v;
      }
      const target = box.querySelector("#pmfTarget");
      const rel = box.querySelector("#pmfRel");
      const res = ui.editing
        ? api.updateEntity(ui.editing, { label, props })
        : api.addEntity({ type: box.querySelector("#pmfType").value, label, props, target: target ? target.value : "", rel: rel ? rel.value : "ASSOCIATED" });
      if (res && res.error) {
        err.textContent = res.error;
        return;
      }
      ui.adding = false;
      ui.editing = null;
      ui.link = "";
      api.render();
    };
  }
  const cancel = box.querySelector("#pmfCancel");
  if (cancel)
    cancel.onclick = () => {
      ui.adding = false;
      ui.editing = null;
      api.render();
    };
}
