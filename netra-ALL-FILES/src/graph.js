import { normalizeName, nameTokens, hashString } from "./util.js";

export const NODE_TYPES = {
  person: { label: "Person", color: "#5ea8d6", glyph: "P", rank: 0 },
  org: { label: "Organisation", color: "#a782b8", glyph: "O", rank: 1 },
  location: { label: "Location", color: "#5ec294", glyph: "L", rank: 2 },
  phone: { label: "Phone", color: "#b896c2", glyph: "T", rank: 3 },
  account: { label: "Bank Account", color: "#7ecbf2", glyph: "A", rank: 4 },
  vehicle: { label: "Vehicle", color: "#e05260", glyph: "V", rank: 5 },
  event: { label: "Incident / FIR", color: "#e0a054", glyph: "F", rank: 6 },
  document: { label: "Document", color: "#8fa2b8", glyph: "D", rank: 7 },
  money: { label: "Cash / Asset", color: "#88c878", glyph: "M", rank: 8 },
};

export const EDGE_TYPES = {
  CALLED: { label: "Called", color: "#5c7cfa", rank: 0 },
  TRANSACTED: { label: "Transacted", color: "#4db6ac", rank: 1 },
  ASSOCIATED: { label: "Associated", color: "#9e9e9e", rank: 2 },
  RELATIVE: { label: "Relative", color: "#e57373", rank: 3 },
  MEMBER_OF: { label: "Member of", color: "#ffb74d", rank: 4 },
  USES: { label: "Uses device", color: "#ba68c8", rank: 5 },
  OWNS: { label: "Owns", color: "#81c784", rank: 6 },
  LOCATED_AT: { label: "Located at", color: "#81c784", rank: 7 },
  NAMED_IN: { label: "Named in", color: "#ffd54f", rank: 8 },
  MET_AT: { label: "Met at", color: "#b0bec5", rank: 9 },
  DIRECTS: { label: "Directs", color: "#ffb74d", rank: 10 },
  CONVICTED: { label: "Prior conviction", color: "#ef5350", rank: 11 },
  INTERMEDIARY: { label: "Intermediary", color: "#f06292", rank: 12 },
  CO_ACCUSED: { label: "Co-accused", color: "#ff8a65", rank: 13 },
};

export function canonicalKey(type, label) {
  const raw = String(label || "").trim();
  if (type === "phone") return "T:" + raw.replace(/\D/g, "").slice(-10);
  if (type === "account") return "A:" + raw.replace(/\D/g, "");
  if (type === "vehicle") return "V:" + raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (type === "person") {
    const t = nameTokens(raw);
    if (!t.length) return "P:" + hashString(raw).toString(36);
    return "P:" + t.join("-");
  }
  if (type === "org") {
    const n = raw
      .toLowerCase()
      .replace(/\b(pvt|private|ltd|limited|llp|inc|&|and|co|company)\b/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return "O:" + (n || raw.toLowerCase().replace(/\s+/g, "-"));
  }
  if (type === "location") return "L:" + raw.toLowerCase().replace(/\s+/g, "-");
  if (type === "event") return "F:" + raw;
  if (type === "document") return "D:" + raw;
  return type[0].toUpperCase() + ":" + hashString(type + "|" + raw).toString(36);
}

export class CrimeGraph {
  constructor() {
    this.nodes = new Map();
    this.edges = new Map();
    this.edgeList = [];
    this.adj = new Map();
    this.events = [];
    this.analytics = null;
  }

  addEvent(ev) {
    ev._id = this.events.length;
    this.events.push(ev);
    return ev;
  }

  eventsOfKind(kind) {
    return this.events.filter((e) => e.kind === kind);
  }

  addNode({ id, type, label, props, source, confidence, alias }) {
    const key = id || canonicalKey(type, label);
    let n = this.nodes.get(key);
    if (!n) {
      n = {
        id: key,
        type,
        label: label || key,
        aliases: new Set(),
        props: Object.assign({}, props),
        sources: new Set(),
        confidence: confidence == null ? 1 : confidence,
        degree: 0,
        wdegree: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
      };
      this.nodes.set(key, n);
      this.adj.set(key, []);
    } else {
      for (const k in props || {}) {
        if (n.props[k] == null || n.props[k] === "") n.props[k] = props[k];
      }
      if (confidence != null) n.confidence = Math.max(n.confidence, confidence);
    }
    if (alias) n.aliases.add(alias);
    if (label && n.label !== label) n.aliases.add(label);
    n.aliases.delete(n.label);
    if (source) n.sources.add(source);
    return n;
  }

  addEdge({ source, target, type, weight, time, props, srcRef, confidence, directed }) {
    if (!this.nodes.has(source) || !this.nodes.has(target)) return null;
    if (source === target) return null;
    const key = type + "|" + source + "|" + target;
    let e = this.edges.get(key);
    if (e) {
      e.weight = (e.weight || 1) + (weight == null ? 1 : weight);
      e.count = (e.count || 1) + 1;
      if (time != null) {
        if (e.tMin == null || time < e.tMin) e.tMin = time;
        if (e.tMax == null || time > e.tMax) e.tMax = time;
        e.times.push(time);
      }
      if (srcRef) e.sources.add(srcRef);
      return e;
    }
    e = {
      id: key,
      source,
      target,
      type,
      weight: weight == null ? 1 : weight,
      count: 1,
      directed: directed !== false,
      tMin: time == null ? null : time,
      tMax: time == null ? null : time,
      times: time == null ? [] : [time],
      props: props || {},
      sources: new Set(srcRef ? [srcRef] : []),
      confidence: confidence == null ? 1 : confidence,
    };
    this.edges.set(key, e);
    this.edgeList.push(e);
    this.adj.get(source).push({ to: target, edge: e, dir: 1 });
    if (e.directed) this.adj.get(target).push({ to: source, edge: e, dir: -1 });
    else this.adj.get(target).push({ to: source, edge: e, dir: 1 });
    return e;
  }

  removeNode(id) {
    if (!this.nodes.has(id)) return false;
    this.nodes.delete(id);
    this.adj.delete(id);
    const keep = [];
    for (const e of this.edgeList) {
      if (e.source === id || e.target === id) this.edges.delete(e.id);
      else keep.push(e);
    }
    this.edgeList = keep;
    for (const [k, list] of this.adj) {
      const next = list.filter((l) => l.to !== id);
      if (next.length !== list.length) this.adj.set(k, next);
    }
    return true;
  }

  getNode(id) {
    return this.nodes.get(id);
  }

  neighbors(id, opts) {
    const list = this.adj.get(id) || [];
    if (!opts) return list;
    let out = list;
    if (opts.types) {
      const t = new Set(opts.types);
      out = out.filter((l) => t.has(l.edge.type));
    }
    if (opts.nodeTypes) {
      const t = new Set(opts.nodeTypes);
      out = out.filter((l) => {
        const n = this.nodes.get(l.to);
        return n && t.has(n.type);
      });
    }
    return out;
  }

  degreeIn(id, types) {
    return (this.adj.get(id) || []).filter((l) => l.dir === -1 && (!types || types.includes(l.edge.type))).length;
  }

  degreeOut(id, types) {
    return (this.adj.get(id) || []).filter((l) => l.dir === 1 && (!types || types.includes(l.edge.type))).length;
  }

  recomputeDegrees() {
    for (const n of this.nodes.values()) {
      n.degree = 0;
      n.wdegree = 0;
      n.typeCounts = {};
    }
    for (const e of this.edgeList) {
      const a = this.nodes.get(e.source);
      const b = this.nodes.get(e.target);
      const w = e.weight || 1;
      if (a) {
        a.degree++;
        a.wdegree += w;
        a.typeCounts[e.type] = (a.typeCounts[e.type] || 0) + 1;
      }
      if (b) {
        b.degree++;
        b.wdegree += w;
        b.typeCounts[e.type] = (b.typeCounts[e.type] || 0) + 1;
      }
    }
  }

  ego(id, hops, opts) {
    const seen = new Set([id]);
    let frontier = [id];
    const dist = new Map([[id, 0]]);
    for (let d = 0; d < hops; d++) {
      const next = [];
      for (const cur of frontier) {
        for (const l of this.neighbors(cur, opts)) {
          if (!seen.has(l.to)) {
            seen.add(l.to);
            dist.set(l.to, d + 1);
            next.push(l.to);
          }
        }
      }
      frontier = next;
      if (!frontier.length) break;
    }
    return { nodes: seen, dist };
  }

  subgraphNodes(nodeSet) {
    const nodes = [...nodeSet].filter((id) => this.nodes.has(id));
    const ids = new Set(nodes);
    const edges = this.edgeList.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes, edges };
  }

  filtered(opts) {
    const nt = opts.nodeTypes ? new Set(opts.nodeTypes) : null;
    const et = opts.edgeTypes ? new Set(opts.edgeTypes) : null;
    const minW = opts.minWeight || 0;
    const tRange = opts.timeRange;
    const keep = new Set();
    for (const n of this.nodes.values()) {
      if (nt && !nt.has(n.type)) continue;
      if (opts.communities && n.community != null && !opts.communities.has(n.community)) continue;
      if (opts.search) {
        const q = opts.search.toLowerCase();
        const hay = (n.label + " " + [...n.aliases].join(" ")).toLowerCase();
        if (!hay.includes(q)) continue;
      }
      keep.add(n.id);
    }
    const nodes = new Set(keep);
    const edges = [];
    for (const e of this.edgeList) {
      if (et && !et.has(e.type)) continue;
      if ((e.weight || 1) < minW) continue;
      if (tRange && e.tMin != null && (e.tMax < tRange[0] || e.tMin > tRange[1])) continue;
      if (opts.requireBothEnds === false) {
        if (nodes.has(e.source) || nodes.has(e.target)) edges.push(e);
      } else if (nodes.has(e.source) && nodes.has(e.target)) {
        edges.push(e);
      }
    }
    const used = new Set();
    if (opts.requireBothEnds === false) {
      for (const e of edges) {
        used.add(e.source);
        used.add(e.target);
      }
    }
    return { nodes: opts.requireBothEnds === false ? used : nodes, edges };
  }

  stats() {
    const byType = {};
    for (const n of this.nodes.values()) byType[n.type] = (byType[n.type] || 0) + 1;
    const byEdge = {};
    for (const e of this.edgeList) byEdge[e.type] = (byEdge[e.type] || 0) + 1;
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const e of this.edgeList) {
      if (e.tMin != null && e.tMin < tMin) tMin = e.tMin;
      if (e.tMax != null && e.tMax > tMax) tMax = e.tMax;
    }
    return {
      nodes: this.nodes.size,
      edges: this.edgeList.length,
      byType,
      byEdge,
      tMin: isFinite(tMin) ? tMin : null,
      tMax: isFinite(tMax) ? tMax : null,
      density: this.nodes.size > 1 ? (2 * this.edgeList.length) / (this.nodes.size * (this.nodes.size - 1)) : 0,
    };
  }

  toJSON() {
    return {
      nodes: [...this.nodes.values()].map((n) => ({
        id: n.id,
        type: n.type,
        label: n.label,
        aliases: [...n.aliases],
        props: n.props,
        x: Math.round(n.x || 0),
        y: Math.round(n.y || 0),
      })),
      edges: this.edgeList.map((e) => ({
        source: e.source,
        target: e.target,
        type: e.type,
        weight: e.weight,
        count: e.count,
        tMin: e.tMin,
        tMax: e.tMax,
      })),
    };
  }
}

export function resolvePersonCandidates(graph, newLabel, opts) {
  const tokens = nameTokens(newLabel);
  if (!tokens.length) return null;
  const out = [];
  for (const n of graph.nodes.values()) {
    if (n.type !== "person") continue;
    const t = nameTokens(n.label);
    if (t.join(" ") === tokens.join(" ")) return n.id;
    const a = tokens.filter((x) => t.includes(x)).length;
    const b = t.filter((x) => tokens.includes(x)).length;
    if (a >= 2 || (a >= 1 && tokens.length === 1)) {
      out.push({ id: n.id, score: (a + b) / (tokens.length + t.length) });
    }
  }
  if (!out.length) return null;
  out.sort((x, y) => y.score - x.score);
  if (out.length === 1 || out[0].score - (out[1]?.score || 0) > 0.25) return out[0].id;
  return null;
}
