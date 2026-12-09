import { dayKey } from "./util.js";

const INFORMATIONAL = "informational";

function recallOf(planted, matched) {
  return planted ? matched / planted : null;
}

export function auditCase({ graph, A, patterns, groundTruth, records }) {
  const findings = (patterns && patterns.findings) || [];
  const byCode = new Map();
  for (const f of findings) {
    if (!byCode.has(f.code)) byCode.set(f.code, []);
    byCode.get(f.code).push(f);
  }
  const hits = (code) => byCode.get(code) || [];
  const nodesOf = (f) => new Set(f.nodes || []);

  const checks = [];
  const add = (o) => {
    o.basis = o.basis || "recall";
    o.recall = recallOf(o.planted, o.matched);
    checks.push(o);
    return o;
  };

  const cells = (groundTruth && groundTruth.cells) || [];
  const cellAudit = cells.map((cell) => {
    const cnt = new Map();
    for (const id of cell.members) {
      const n = graph.nodes.get(id);
      const c = n && n.community != null ? n.community : -1;
      cnt.set(c, (cnt.get(c) || 0) + 1);
    }
    let best = -1;
    let bestN = 0;
    for (const [c, n] of cnt) {
      if (n > bestN) {
        bestN = n;
        best = c;
      }
    }
    return { id: cell.id, name: cell.name || cell.id, size: cell.members.length, community: best, purity: cell.members.length ? bestN / cell.members.length : 0 };
  });
  const meanPurity = cellAudit.length ? cellAudit.reduce((s, c) => s + c.purity, 0) / cellAudit.length : 0;
  const separated = cellAudit.filter((c) => c.purity >= 0.8).length;
  const distinct = new Set(cellAudit.filter((c) => c.purity >= 0.8).map((c) => c.community)).size;
  add({
    code: "CELL_SEPARATION",
    name: "Syndicate cells separated by graph clustering",
    detector: "Louvain communities",
    planted: cells.length,
    matched: separated,
    note: `${(meanPurity * 100).toFixed(0)}% mean membership purity, modularity Q = ${A.modularity.toFixed(3)}`,
  });

  const crews = (groundTruth && groundTruth.crews) || [];
  let crewHit = 0;
  const crewMisses = [];
  for (const crew of crews) {
    const want = crew.members || [];
    const ok = want.length && hits("CO_ACCUSED_CLIQUE").some((f) => {
      const ns = nodesOf(f);
      let inter = 0;
      for (const m of want) if (ns.has(m)) inter++;
      return inter >= 2 && inter / want.length >= 0.6;
    });
    if (ok) crewHit++;
    else crewMisses.push(crew.id);
  }
  add({ code: "CO_ACCUSED_CLIQUE", name: "Planted repeat-offence crews", detector: "Co-accused clique detector", planted: crews.length, matched: crewHit, note: crewMisses.length ? `missed: ${crewMisses.join(", ")}` : "every cohort surfaced as a clique" });

  const bursts = (groundTruth && groundTruth.bursts) || [];
  let burstHit = 0;
  const burstMisses = [];
  for (const b of bursts) {
    const days = new Set([dayKey(b.t), dayKey(b.t + 6 * 3600e3)]);
    const members = new Set(b.members || []);
    const ok = hits("TEMPORAL_BURST").some((f) => {
      const ns = nodesOf(f);
      let touches = false;
      for (const m of ns) if (members.has(m)) touches = true;
      if (!touches) return false;
      const pk = f.metric && f.metric.peakDay;
      return pk ? days.has(pk) : false;
    });
    if (ok) burstHit++;
    else burstMisses.push(b.syndicate);
  }
  add({ code: "TEMPORAL_BURST", name: "Planted communication bursts", detector: "Temporal burst detector", planted: bursts.length, matched: burstHit, note: burstMisses.length ? `missed: ${burstMisses.join(", ")}` : "every planted surge was flagged on the correct day" });

  const travel = (groundTruth && groundTruth.travel) || [];
  let travelHit = 0;
  for (const t of travel) {
    if (hits("IMPOSSIBLE_TRAVEL").some((f) => nodesOf(f).has(t.person))) travelHit++;
  }
  add({ code: "IMPOSSIBLE_TRAVEL", name: "Planted impossible-travel pairs", detector: "Impossible travel detector", planted: travel.length, matched: travelHit, note: travel.length ? `${travel[0].km} km+ separations inside the sighting window` : "" });

  const cycles = (records && records.cycles) || [];
  let cycleHit = 0;
  const cycleMisses = [];
  cycles.forEach((c, i) => {
    const acc = new Set(c.accounts || []);
    if (!acc.size) return;
    const ok = hits("CIRCULAR_FLOW").some((f) => {
      const ns = nodesOf(f);
      let inter = 0;
      for (const a of acc) if (ns.has(a)) inter++;
      return inter === acc.size;
    });
    if (ok) cycleHit++;
    else cycleMisses.push(`ring ${i + 1}`);
  });
  add({ code: "CIRCULAR_FLOW", name: "Planted circular fund flows", detector: "Circular flow detector", planted: cycles.length, matched: cycleHit, note: cycleMisses.length ? `missed: ${cycleMisses.join(", ")}` : "all planted rings recovered" });

  const struct = (records && records.structuringFindings) || [];
  let structHit = 0;
  for (const s of struct) {
    if (!s.account) continue;
    if (hits("STRUCTURING").some((f) => f.entityId === s.account || nodesOf(f).has(s.account))) structHit++;
  }
  add({ code: "STRUCTURING", name: "Planted sub-threshold deposit runs", detector: "Structuring detector", planted: struct.length, matched: structHit, note: struct.length ? `deposits sized 34k-49.5k, threshold 50k, ${struct[0].count}-${struct[struct.length - 1].count} per run` : "" });

  const mules = (records && records.muleAccounts) || [];
  let muleHit = 0;
  for (const a of mules) {
    if (hits("MULE_ACCOUNT").some((f) => nodesOf(f).has(a))) muleHit++;
  }
  add({ code: "MULE_ACCOUNT", name: "Planted mule holder accounts", detector: "Mule account detector", planted: mules.length, matched: muleHit, note: "fan-in from many unrelated senders, rapid consolidation out" });

  const burner = records && records.burnerPhone;
  const burnerOk = burner ? hits("BURNER_PHONE").some((f) => nodesOf(f).has(burner)) : false;
  add({ code: "BURNER_PHONE", name: "Planted shared burner handset", detector: "Burner phone detector", planted: burner ? 1 : 0, matched: burnerOk ? 1 : 0, note: burnerOk ? "single handset rotated across 9 couriers recovered" : "not flagged" });

  const sharedShells = (records && records.sharedShellIds) || [];
  const shellOk = hits("SHELL_CLUSTER").some((f) => {
    const ns = nodesOf(f);
    let inter = 0;
    for (const s of sharedShells) if (ns.has(s)) inter++;
    return inter >= 3;
  });
  add({ code: "SHELL_CLUSTER", name: "Planted shell-company ring", detector: "Shell company detector", planted: sharedShells.length ? 1 : 0, matched: shellOk ? 1 : 0, note: shellOk ? `${sharedShells.length} shells registered to one address, common directors` : "not flagged" });

  const bridges = new Set();
  for (const p of (records && records.brokerPairs) || []) {
    if (p[0]) bridges.add(p[0].id || p[0]);
    if (p[1]) bridges.add(p[1].id || p[1]);
  }
  let bridgeHit = 0;
  for (const b of bridges) if (hits("KEY_BROKER").some((f) => f.entityId === b)) bridgeHit++;
  add({ code: "KEY_BROKER", name: "Planted cross-cell brokers", detector: "Broker / cut-vertex detector", planted: bridges.size, matched: bridgeHit, note: "intermediaries carrying calls between two syndicates" });

  const layer = (records && records.layeringAccounts) || [];
  let layerHit = 0;
  for (const a of layer) {
    const id = a.id || a;
    if (hits("LAYERING").some((f) => f.entityId === id || nodesOf(f).has(id))) layerHit++;
  }
  add({ code: "LAYERING", name: "Planted transit (layering) accounts", detector: "Layering detector", planted: layer.length, matched: layerHit, note: "pass-through within hours, near-zero retained balance" });

  const withPriors = [...graph.nodes.values()].filter((n) => n.type === "person" && n.props && n.props.priors > 0);
  const priorFindings = hits("REPEAT_OFFENDER");
  const priorHit = priorFindings.filter((f) => {
    const n = graph.nodes.get(f.entityId);
    return n && n.props && n.props.priors > 0;
  }).length;
  add({
    code: "REPEAT_OFFENDER",
    name: "Repeat offenders prioritisation",
    detector: "Repeat offender detector",
    planted: priorFindings.length,
    matched: priorHit,
    basis: "precision",
    note: `${withPriors.length} persons with conviction history exist; the detector ranks the top ${priorFindings.length} by centrality x history — ${Math.round((priorHit / Math.max(1, priorFindings.length)) * 100)}% precision`,
  });

  add({ code: "NIGHT_ACTIVITY", name: "Nocturnal activity clusters", detector: "Night activity detector", planted: null, matched: hits("NIGHT_ACTIVITY").length, informational: true, basis: "emergent", note: "emergent pattern, no planted ground truth" });

  const scored = checks.filter((c) => c.recall != null && !c.informational);
  const meanRecall = scored.length ? scored.reduce((s, c) => s + c.recall, 0) / scored.length : 0;
  const perClass = {};
  for (const f of findings) perClass[f.code] = (perClass[f.code] || 0) + 1;

  return {
    checks,
    cellAudit,
    meanPurity,
    separated,
    distinctCells: distinct,
    meanRecall,
    overallRecall: scored.length ? scored.reduce((s, c) => s + c.matched, 0) / Math.max(1, scored.reduce((s, c) => s + c.planted, 0)) : 0,
    scoredClasses: scored.length,
    informational: INFORMATIONAL,
    perClass,
    totalFindings: findings.length,
  };
}
