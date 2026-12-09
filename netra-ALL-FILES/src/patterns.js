import { fmtMoney, fmtDate, sumBy, groupBy, topN, unique, dayKey } from "./util.js";
import { canonicalKey } from "./graph.js";

export const SEVERITY = { 1: "Low", 2: "Moderate", 3: "Elevated", 4: "High", 5: "Critical" };

export function haversine(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function nodeLabel(graph, id) {
  const n = graph.nodes.get(id);
  return n ? n.label : id;
}

export function detectAll(graph, A, cfg = {}) {
  const t0 = performance.now();
  const findings = [];
  const collect = (arr) => {
    if (!arr) return;
    for (const f of arr) {
      if (!f) continue;
      f.severity = f.severity || 2;
      findings.push(f);
    }
  };
  collect(detectStructuring(graph, cfg));
  collect(detectCircularFlow(graph, cfg));
  collect(detectLayering(graph, cfg));
  collect(detectMules(graph, cfg));
  collect(detectBurnerPhones(graph, cfg));
  collect(detectBrokers(graph, A, cfg));
  collect(detectTemporalBursts(graph, cfg));
  collect(detectNightActivity(graph, cfg));
  collect(detectShellCompanies(graph, cfg));
  collect(detectCoAccusedCliques(graph, cfg));
  collect(detectImpossibleTravel(graph, cfg));
  collect(detectRepeatOffenders(graph, A, cfg));
  const order = { 5: 0, 4: 1, 3: 2, 2: 3, 1: 4 };
  findings.sort((a, b) => order[b.severity] - order[a.severity] || (b.score || 0) - (a.score || 0));
  const elapsed = performance.now() - t0;
  const bySeverity = {};
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
  return { findings, bySeverity, elapsed, count: findings.length };
}

function mk(code, title, entityId, summary, sev, score, extra) {
  return Object.assign(
    {
      id: code + ":" + entityId,
      code,
      title,
      entityId,
      summary,
      severity: sev,
      score,
      evidence: [],
      nodes: entityId ? [entityId] : [],
      edges: [],
      recommendation: "",
    },
    extra || {}
  );
}

export function detectStructuring(graph, cfg = {}) {
  const threshold = cfg.structuringThreshold ?? 50000;
  const windowDays = cfg.structuringWindowDays ?? 7;
  const minCount = cfg.structuringMinCount ?? 8;
  const inByAccount = new Map();
  for (const ev of graph.events) {
    if (ev.kind !== "txn") continue;
    if (ev.amount > threshold || ev.amount <= 0) continue;
    let a = inByAccount.get(ev.to);
    if (!a) inByAccount.set(ev.to, (a = []));
    a.push(ev);
  }
  const out = [];
  for (const [accId, evs] of inByAccount) {
    evs.sort((a, b) => a.t - b.t);
    const W = windowDays * 864e5;
    let best = null;
    for (let i = 0; i < evs.length; i++) {
      let j = i;
      while (j + 1 < evs.length && evs[j + 1].t - evs[i].t <= W) j++;
      const count = j - i + 1;
      if (count >= minCount && (!best || count > best.count)) best = { i, j, count };
    }
    if (!best) continue;
    const slice = evs.slice(best.i, best.j + 1);
    const total = sumBy(slice, (e) => e.amount);
    const senders = unique(slice.map((e) => e.from));
    const span = slice[slice.length - 1].t - slice[0].t;
    const sev = total > 5e6 ? 5 : total > 2e6 ? 4 : total > 1e6 ? 4 : 3;
    const f = mk(
      "STRUCTURING",
      "Structuring / smurfing pattern",
      accId,
      `${slice.length} deposits of ${fmtMoney(threshold * 0.5, true)}–${fmtMoney(threshold, true)} from ${senders.length} distinct source accounts into ${nodeLabel(graph, accId)} within ${windowDays} days, totalling ${fmtMoney(total, true)}.`,
      sev,
      total,
      {
        metric: { count: slice.length, total, senders: senders.length, windowDays, spanMs: span },
        nodes: [accId, ...senders],
        recommendation: "Issue account-level transaction reports (STR) and trace source accounts for common beneficial ownership.",
      }
    );
    f.evidence = slice.slice(0, 12).map((e) => `${fmtDate(e.t, true)} — ${nodeLabel(graph, e.from)} → ${fmtMoney(e.amount)} (${e.channel})`);
    if (slice.length > 12) f.evidence.push(`…and ${slice.length - 12} more transactions`);
    out.push(f);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 25);
}

export function detectCircularFlow(graph, cfg = {}) {
  const adjOut = new Map();
  const txnByPair = new Map();
  for (const ev of graph.events) {
    if (ev.kind !== "txn") continue;
    if (ev.amount < (cfg.cycleMinAmount ?? 100000)) continue;
    let a = adjOut.get(ev.from);
    if (!a) adjOut.set(ev.from, (a = new Set()));
    a.add(ev.to);
    const key = ev.from + ">" + ev.to;
    let arr = txnByPair.get(key);
    if (!arr) txnByPair.set(key, (arr = []));
    arr.push(ev);
  }
  const found = [];
  const seenSig = new Set();
  const maxLen = cfg.cycleMaxLen ?? 6;
  const nodes = [...adjOut.keys()];
  for (const start of nodes) {
    const path = [start];
    const onPath = new Set([start]);
    const dfs = (u) => {
      if (path.length > maxLen) return;
      for (const v of adjOut.get(u) || []) {
        if (v === start && path.length >= 3) {
          const sig = [...path].sort().join("|");
          if (!seenSig.has(sig)) {
            seenSig.add(sig);
            found.push(path.slice());
          }
          continue;
        }
        if (onPath.has(v) || found.length > 2000) continue;
        onPath.add(v);
        path.push(v);
        dfs(v);
        path.pop();
        onPath.delete(v);
      }
    };
    dfs(start);
    if (found.length > 2000) break;
  }
  found.sort((a, b) => a.length - b.length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const raw = [];
  for (const cyc of found.slice(0, 900)) {
    let vol = Infinity;
    const evs = [];
    for (let i = 0; i < cyc.length; i++) {
      const a = cyc[i];
      const b = cyc[(i + 1) % cyc.length];
      const arr = txnByPair.get(a + ">" + b) || [];
      if (!arr.length) { vol = 0; break; }
      const best = arr.reduce((m, e) => Math.max(m, e.amount), 0);
      vol = Math.min(vol, best);
      evs.push(arr[0]);
    }
    if (!isFinite(vol) || vol <= 0) continue;
    raw.push({ cyc, vol, evs });
  }
  raw.sort((a, b) => a.cyc.length - b.cyc.length || b.vol - a.vol);
  const out = [];
  for (const { cyc, vol, evs } of raw.slice(0, 80)) {
    const f = mk(
      "CIRCULAR_FLOW",
      `Circular fund flow (${cyc.length}-hop cycle)`,
      cyc[0],
      `${nodeLabel(graph, cyc[0])} → ${cyc.slice(1).map((id) => nodeLabel(graph, id)).join(" → ")} → ${nodeLabel(graph, cyc[0])}. Minimum chained value across the loop: ${fmtMoney(vol, true)}.`,
      vol > 2e6 ? 5 : 4,
      vol,
      {
        metric: { hops: cyc.length, value: vol },
        nodes: cyc,
        recommendation: "Likely round-tripping / layering. Freeze the accounts in the loop and pull KYC for common control.",
      }
    );
    f.evidence = evs.map((e, i) => `${fmtDate(e.t)} — ${nodeLabel(graph, cyc[i])} → ${nodeLabel(graph, cyc[(i + 1) % cyc.length])} ${fmtMoney(e.amount)} (${e.ref || e.channel})`);
    out.push(f);
  }
  out.sort((a, b) => a.nodes.length - b.nodes.length || b.score - a.score);
  const accepted = [];
  for (const f of out) {
    const set = new Set(f.nodes);
    let host = null;
    for (const g of accepted) {
      let inter = 0;
      for (const id of set) if (g.all.has(id)) inter++;
      if (inter / set.size >= 0.6) {
        host = g;
        break;
      }
    }
    if (host) {
      host.variants++;
      host.maxValue = Math.max(host.maxValue, f.score);
      for (const id of set) host.all.add(id);
      continue;
    }
    accepted.push({ finding: f, all: set, variants: 1, maxValue: f.score });
  }
  for (const g of accepted) {
    if (g.variants <= 1) continue;
    g.finding.metric.variants = g.variants;
    g.finding.metric.value = g.maxValue;
    g.finding.summary += ` ${g.variants - 1} longer overlapping reversal route(s) through the same accounts were collapsed into this ring (peak chained value ${fmtMoney(g.maxValue, true)}).`;
  }
  return accepted.map((g) => g.finding).slice(0, 20);
}

export function detectLayering(graph, cfg = {}) {
  const byAcc = groupBy(graph.events.filter((e) => e.kind === "txn"), (e) => e.to);
  const byAccOut = groupBy(graph.events.filter((e) => e.kind === "txn"), (e) => e.from);
  const out = [];
  for (const [acc, ins] of byAcc) {
    const outs = byAccOut.get(acc) || [];
    if (!ins.length || !outs.length) continue;
    const totalIn = sumBy(ins, (e) => e.amount);
    const totalOut = sumBy(outs, (e) => e.amount);
    if (totalIn < 500000) continue;
    const passThrough = Math.min(1, totalOut / totalIn);
    if (passThrough < 0.75) continue;
    let fast = 0;
    let fastVol = 0;
    for (const o of outs) {
      for (const i of ins) {
        if (o.t >= i.t && o.t - i.t <= (cfg.layeringWindowHours ?? 72) * 3600e3) {
          fast++;
          fastVol += Math.min(o.amount, i.amount);
          break;
        }
      }
    }
    const ratio = fast / outs.length;
    if (ratio < 0.6) continue;
    const sev = totalIn > 1e7 ? 5 : totalIn > 3e6 ? 4 : 3;
    const f = mk(
      "LAYERING",
      "Rapid pass-through / layering account",
      acc,
      `${nodeLabel(graph, acc)} received ${fmtMoney(totalIn, true)} and pushed out ${fmtMoney(totalOut, true)} (${Math.round(passThrough * 100)}% pass-through); ${fast} outbound transfers executed within ${cfg.layeringWindowHours ?? 72}h of an inbound credit.`,
      sev,
      totalIn * passThrough,
      {
        metric: { totalIn, totalOut, passThrough, fast, fastVol },
        nodes: [acc, ...unique(ins.map((e) => e.from)), ...unique(outs.map((e) => e.to))],
        recommendation: "Treat as transit account. Identify the controller (device/IP/UPI handle) rather than the account holder on record.",
      }
    );
    out.push(f);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 20);
}

export function detectMules(graph, cfg = {}) {
  const inBy = groupBy(graph.events.filter((e) => e.kind === "txn"), (e) => e.to);
  const outBy = groupBy(graph.events.filter((e) => e.kind === "txn"), (e) => e.from);
  const out = [];
  for (const [acc, ins] of inBy) {
    const senders = unique(ins.map((e) => e.from));
    if (senders.length < (cfg.muleMinSenders ?? 5)) continue;
    const outs = outBy.get(acc) || [];
    const outTargets = unique(outs.map((e) => e.to));
    const totalIn = sumBy(ins, (e) => e.amount);
    const totalOut = sumBy(outs, (e) => e.amount);
    const smallShare = sumBy(ins.filter((e) => e.amount < (cfg.muleMaxIn ?? 50000)), (e) => e.amount) / (totalIn || 1);
    if (totalOut / (totalIn || 1) < 0.5) continue;
    if (outTargets.length > (cfg.muleMaxOut ?? 4)) continue;
    const n = graph.nodes.get(acc);
    const holder = n && n.props && n.props.holder ? n.props.holder : null;
    const f = mk(
      "MULE_ACCOUNT",
      "Probable money-mule account",
      acc,
      `${nodeLabel(graph, acc)} collected ${fmtMoney(totalIn, true)} from ${senders.length} distinct senders (${Math.round(smallShare * 100)}% below ${fmtMoney(cfg.muleMaxIn ?? 50000, true)}) and consolidated to ${outTargets.length} destination account(s).`,
      senders.length > 12 ? 5 : 4,
      senders.length * totalIn,
      {
        metric: { senders: senders.length, totalIn, totalOut, smallShare },
        nodes: [acc, ...senders, ...outTargets],
        recommendation: holder ? `Pull KYC and device binding for ${holder}; the account shows student/low-income mule characteristics.` : "Pull KYC and device binding for this account.",
      }
    );
    out.push(f);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 20);
}

export function detectBurnerPhones(graph, cfg = {}) {
  const out = [];
  const phoneUsers = new Map();
  const phoneTimes = new Map();
  const holderOf = new Map();
  for (const e of graph.edgeList) {
    if (e.type !== "USES") continue;
    const a = graph.nodes.get(e.source);
    const b = graph.nodes.get(e.target);
    if (!a || !b) continue;
    if (a.type === "person" && b.type === "phone") holderOf.set(b.id, a.id);
    else if (b.type === "person" && a.type === "phone") holderOf.set(a.id, b.id);
  }
  const phoneId = (num) => {
    const id = canonicalKey("phone", num);
    const n = graph.nodes.get(id);
    return n && n.type === "phone" ? id : null;
  };
  for (const ev of graph.events) {
    if (ev.kind !== "call") continue;
    for (const p of [ev.phoneFrom, ev.phoneTo]) {
      if (!p) continue;
      let s = phoneUsers.get(p);
      if (!s) phoneUsers.set(p, (s = new Set()));
      const other = p === ev.phoneFrom ? ev.phoneTo : ev.phoneFrom;
      if (other) s.add(other);
      let t = phoneTimes.get(p);
      if (!t) phoneTimes.set(p, (t = []));
      t.push(ev.t);
    }
  }
  for (const [phone, users] of phoneUsers) {
    const times = phoneTimes.get(phone) || [];
    if (times.length < (cfg.burnerMinCalls ?? 15)) continue;
    const selfId = phoneId(phone);
    if (!selfId) continue;
    const span = Math.max(...times) - Math.min(...times);
    const spanDays = span / 864e5;
    const counterparts = unique([...users].map(phoneId).filter(Boolean));
    const personHolders = unique(counterparts.map((c) => holderOf.get(c)).filter(Boolean));
    const churn = counterparts.length / Math.max(1, spanDays);
    const isBurner = spanDays <= (cfg.burnerMaxDays ?? 45) && counterparts.length >= (cfg.burnerMinUsers ?? 4);
    if (!isBurner) continue;
    const f = mk(
      "BURNER_PHONE",
      "Burner / shared handset pattern",
      selfId,
      `${nodeLabel(graph, selfId)} was active for only ${Math.round(spanDays)} days across ${times.length} calls while touching ${counterparts.length} distinct handsets${personHolders.length ? ` held by ${personHolders.length} different people` : ""} — handset churn of ${churn.toFixed(1)} counterparties/day.`,
      counterparts.length > 8 ? 5 : 4,
      counterparts.length * 100 + times.length,
      {
        metric: { spanDays, calls: times.length, counterparts: counterparts.length, holders: personHolders.length, churn },
        nodes: [selfId, ...counterparts, ...personHolders],
        recommendation: "Request IMEI/tower dump for this MSISDN and map the handset to physical custodians.",
      }
    );
    f.evidence = [
      `First seen: ${fmtDate(Math.min(...times), true)}`,
      `Last seen: ${fmtDate(Math.max(...times), true)}`,
      `Distinct counterparts: ${counterparts.map((p) => nodeLabel(graph, p) + (holderOf.get(p) ? ` (${nodeLabel(graph, holderOf.get(p))})` : "")).join(", ")}`,
    ];
    out.push(f);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 20);
}

export function detectBrokers(graph, A, cfg = {}) {
  const out = [];
  if (!A || !A.byNode) return out;
  const rows = [];
  for (const [id, m] of A.byNode) {
    const n = graph.nodes.get(id);
    if (!n || n.type !== "person") continue;
    if (m.degree < 6) continue;
    const commSpread = new Set();
    for (const l of graph.adj.get(id) || []) {
      const c = A.commMap.get(l.to);
      if (c != null) commSpread.add(c);
    }
    const span = Math.max(0, commSpread.size - 1);
    if (span < 1 && !m.isArticulation) continue;
    const brokerScore = m.bcNorm * 0.5 + (m.isArticulation ? 0.2 : 0) + Math.min(1, span / 3) * 0.45 + m.prNorm * 0.15;
    rows.push({ id, m, commSpread: commSpread.size, brokerScore, n });
  }
  rows.sort((a, b) => b.brokerScore - a.brokerScore);
  const isCritical = (r) => r.m.isArticulation && r.commSpread >= 2;
  const critical = rows.filter(isCritical);
  const rest = rows.filter((r) => !isCritical(r) && r.brokerScore >= 0.25).slice(0, 10);
  const picked = [...critical, ...rest].sort((a, b) => b.brokerScore - a.brokerScore).slice(0, 28);
  for (const r of picked) {
    const sev = r.brokerScore > 0.75 ? 5 : r.brokerScore > 0.5 ? 4 : 3;
    const f = mk(
      "KEY_BROKER",
      r.m.isArticulation ? "Structural broker (cut vertex)" : "Network broker / high-betweenness node",
      r.id,
      `${r.n.label} sits on shortest paths between other actors (betweenness ${(r.m.betweenness).toFixed(3)}, ${r.m.isArticulation ? "is a cut vertex — removing them fragments the network — " : ""}spans ${r.commSpread} detected communities, degree ${r.m.degree}, k-core ${r.m.core}).`,
      sev,
      r.brokerScore,
      {
        metric: { betweenness: r.m.betweenness, degree: r.m.degree, core: r.m.core, communities: r.commSpread, pageRank: r.m.pageRank },
        nodes: [r.id],
        recommendation: "Prioritise for surveillance/interrogation: this actor provides the connective capacity between otherwise separate clusters.",
      }
    );
    out.push(f);
  }
  return out;
}

export function detectTemporalBursts(graph, cfg = {}) {
  const byNode = new Map();
  for (const ev of graph.events) {
    if (ev.kind !== "call") continue;
    for (const p of [ev.from, ev.to]) {
      if (!p) continue;
      let m = byNode.get(p);
      if (!m) byNode.set(p, (m = new Map()));
      const k = dayKey(ev.t);
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  const out = [];
  const zMin = cfg.burstZ ?? 3.2;
  for (const [id, m] of byNode) {
    const counts = [...m.values()];
    if (counts.length < 8) continue;
    const mean = sumBy(counts) / counts.length;
    const sd = Math.sqrt(sumBy(counts.map((c) => (c - mean) ** 2)) / counts.length) || 1;
    const max = Math.max(...counts);
    const z = (max - mean) / sd;
    if (z < zMin || max < 8) continue;
    const peakDay = [...m.entries()].find(([, c]) => c === max)[0];
    out.push(
      mk(
        "TEMPORAL_BURST",
        "Activity burst / spike",
        id,
        `${nodeLabel(graph, id)} recorded ${max} contacts on ${peakDay} against a baseline of ${mean.toFixed(1)}/day (z = ${z.toFixed(1)}).`,
        z > 6 ? 4 : 3,
        z * max,
        {
          metric: { max, mean, z, peakDay, days: counts.length },
          nodes: [id],
          recommendation: "Correlate the spike window with a known incident; bursts often precede or follow an operation.",
        }
      )
    );
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 15);
}

export function detectNightActivity(graph, cfg = {}) {
  const byNode = new Map();
  for (const ev of graph.events) {
    if (ev.kind !== "call") continue;
    const h = new Date(ev.t).getHours();
    for (const p of [ev.from, ev.to]) {
      if (!p) continue;
      let r = byNode.get(p);
      if (!r) byNode.set(p, (r = { night: 0, total: 0 }));
      r.total++;
      if (h >= 0 && h < 5) r.night++;
    }
  }
  const out = [];
  for (const [id, r] of byNode) {
    if (r.total < 25) continue;
    const frac = r.night / r.total;
    if (frac < (cfg.nightFrac ?? 0.22)) continue;
    out.push(
      mk(
        "NIGHT_ACTIVITY",
        "Abnormal nocturnal communication",
        id,
        `${Math.round(frac * 100)}% of ${nodeLabel(graph, id)}'s ${r.total} calls occur between 00:00–05:00 (≈${(frac / (5 / 24) * 100).toFixed(0)}% of what uniform activity would predict).`,
        frac > 0.35 ? 4 : 3,
        frac * r.night,
        {
          metric: { fraction: frac, nightCalls: r.night, total: r.total },
          nodes: [id],
          recommendation: "Late-night contact patterns correlate with logistics coordination; align with tower data.",
        }
      )
    );
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 12);
}

export function detectShellCompanies(graph, cfg = {}) {
  const orgs = [...graph.nodes.values()].filter((n) => n.type === "org" && !(n.props && n.props.kind === "police"));
  const byAddr = groupBy(orgs.filter((o) => o.props && o.props.address), (o) => String(o.props.address).toLowerCase());
  const out = [];
  for (const [addr, group] of byAddr) {
    if (group.length < (cfg.shellMin ?? 3)) continue;
    const ids = group.map((o) => o.id);
    const dirSets = group.map((o) => new Set((o.props.directors || [])));
    let shared = 0;
    for (let i = 0; i < dirSets.length; i++)
      for (let j = i + 1; j < dirSets.length; j++)
        for (const d of dirSets[i]) if (dirSets[j].has(d)) shared++;
    const incorp = group.map((o) => o.props.incorporated).filter(Boolean).sort();
    const sameWindow = incorp.length >= 3 && incorp[incorp.length - 1] - incorp[0] < 120 * 864e5;
    const f = mk(
      "SHELL_CLUSTER",
      "Shell-company cluster (shared registered address)",
      ids[0],
      `${group.length} companies share the registered address "${addr}" with ${shared} shared director relationship(s)${sameWindow ? ` and were incorporated within a short window (${fmtDate(incorp[0])} – ${fmtDate(incorp[incorp.length - 1])})` : ""}.`,
      group.length >= 5 ? 5 : 4,
      group.length * 100 + shared,
      {
        metric: { companies: group.length, sharedDirectors: shared, sameWindow },
        nodes: ids,
        recommendation: "Run MCA director disqualified-list checks; a shared address + shared directors is the standard layering vehicle.",
      }
    );
    f.evidence = group.map((o) => `${o.label} — incorporated ${fmtDate(o.props.incorporated)} — directors: ${(o.props.directors || []).join(", ")}`);
    out.push(f);
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 12);
}

export function detectCoAccusedCliques(graph, cfg = {}) {
  const minShared = cfg.cliqueMinShared ?? 2;
  const firs = graph.events.filter((e) => e.kind === "fir" && (e.accused || []).length >= 2);
  const pairCount = new Map();
  const firsFor = new Map();
  for (const fir of firs) {
    const accused = unique(fir.accused.filter((id) => (graph.nodes.get(id) || {}).type === "person"));
    for (let i = 0; i < accused.length; i++) {
      for (let j = i + 1; j < accused.length; j++) {
        const a = accused[i];
        const b = accused[j];
        const key = a < b ? a + "~" + b : b + "~" + a;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
        let arr = firsFor.get(key);
        if (!arr) firsFor.set(key, (arr = []));
        arr.push(fir);
      }
    }
  }
  const strong = new Map();
  for (const [key, n] of pairCount) {
    if (n < minShared) continue;
    for (const id of key.split("~")) {
      let s = strong.get(id);
      if (!s) strong.set(id, (s = new Set()));
      s.add(key);
    }
  }
  const seen = new Set();
  const out = [];
  for (const seed of strong.keys()) {
    if (seen.has(seed)) continue;
    const members = [];
    const stack = [seed];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      members.push(id);
      for (const key of strong.get(id) || []) {
        for (const other of key.split("~")) if (!seen.has(other)) stack.push(other);
      }
    }
    if (members.length < 3) continue;
    const set = new Set(members);
    const pairKeys = [];
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i];
        const b = members[j];
        pairKeys.push(a < b ? a + "~" + b : b + "~" + a);
      }
    }
    const internal = pairKeys.filter((k) => (pairCount.get(k) || 0) >= minShared).length;
    const density = internal / (pairKeys.length || 1);
    const firSet = new Set();
    let maxShared = 0;
    for (const k of pairKeys) {
      maxShared = Math.max(maxShared, pairCount.get(k) || 0);
      for (const f of firsFor.get(k) || []) firSet.add(f);
    }
    if (density < (cfg.cliqueMinDensity ?? 0.5)) continue;
    const crimes = unique([...firSet].map((f) => f.crime));
    const nFirs = firSet.size;
    out.push(
      mk(
        "CO_ACCUSED_CLIQUE",
        "Repeat co-accused cluster",
        members[0],
        `${members.length} persons are repeatedly named together as accused across ${nFirs} FIRs (${crimes.join(", ")}); ${internal}/${pairKeys.length} within-cluster pairs co-occur in ${minShared}+ separate cases (sub-graph density ${(density * 100).toFixed(0)}%).`,
        maxShared >= 3 || members.length >= 5 ? 5 : 4,
        nFirs * 100 + members.length * 10 + internal,
        {
          metric: { firs: nFirs, persons: members.length, density, maxShared, crimes },
          nodes: members,
          recommendation: "Charge-sheet as an organised crime syndicate; the repeated co-naming across districts defeats 'mere association' defences.",
        }
      )
    );
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 12);
}

export function detectImpossibleTravel(graph, cfg = {}) {
  const locs = new Map();
  for (const n of graph.nodes.values()) {
    if (n.type === "location" && n.props && n.props.lat) locs.set(n.id, n.props);
  }
  const sightings = new Map();
  for (const ev of graph.events) {
    if (ev.kind === "sighting") {
      let a = sightings.get(ev.person);
      if (!a) sightings.set(ev.person, (a = []));
      a.push(ev);
    }
  }
  const out = [];
  for (const [person, list] of sightings) {
    list.sort((a, b) => a.t - b.t);
    for (let i = 1; i < list.length; i++) {
      if (list[i - 1].location === list[i].location) continue;
      const a = locs.get(list[i - 1].location);
      const b = locs.get(list[i].location);
      if (!a || !b || a === b) continue;
      const km = haversine(a, b);
      const hrs = (list[i].t - list[i - 1].t) / 3600e3;
      const speed = km / Math.max(0.001, hrs);
      if (km > 400 && speed > 120) {
        out.push(
          mk(
            "IMPOSSIBLE_TRAVEL",
            "Impossible travel between sightings",
            person,
            `${nodeLabel(graph, person)} was seen in ${a.name} on ${fmtDate(list[i - 1].t, true)} and in ${b.name} (${Math.round(km)} km away) only ${hrs.toFixed(1)}h later — implied speed ${Math.round(speed)} km/h.`,
            speed > 400 ? 4 : 3,
            speed,
            {
              metric: { km, hrs, speedKmh: Math.round(speed) },
              nodes: [person, list[i - 1].location, list[i].location],
              recommendation: "Either a monitored device moved hands, or one sighting/attribution is wrong. Verify with ANPR and tower records.",
            }
          )
        );
        break;
      }
    }
  }
  return out;
}

export function detectRepeatOffenders(graph, A, cfg = {}) {
  const out = [];
  for (const n of graph.nodes.values()) {
    if (n.type !== "person") continue;
    const priors = (graph.adj.get(n.id) || []).filter((l) => l.edge.type === "CONVICTED");
    if (!priors.length) continue;
    const m = A && A.byNode.get(n.id);
    const central = m ? m.bcNorm * 0.5 + m.prNorm * 0.5 : 0;
    if (central < 0.25) continue;
    out.push(
      mk(
        "REPEAT_OFFENDER",
        "Prior convict in central position",
        n.id,
        `${n.label} has ${priors.length} recorded prior conviction(s) and currently occupies a highly central position in the active network (betweenness ${m ? m.betweenness.toFixed(3) : "n/a"}, degree ${m ? m.degree : "?"}).`,
        central > 0.6 ? 4 : 3,
        central * 100 + priors.length,
        {
          metric: { priors: priors.length, centrality: central },
          nodes: [n.id],
          recommendation: "Check bail conditions and monitoring-call compliance; prior convicts returning to centrality is a strong recidivism signal.",
        }
      )
    );
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 12);
}
