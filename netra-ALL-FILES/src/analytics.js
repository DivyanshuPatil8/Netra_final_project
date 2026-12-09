import { mulberry32, topN } from "./util.js";

function typeScales(graph, edgeTypes) {
  const byType = new Map();
  for (const e of graph.edgeList) {
    if (edgeTypes && !edgeTypes.has(e.type)) continue;
    const w = e.weight || 1;
    if (!(w > 0)) continue;
    let a = byType.get(e.type);
    if (!a) byType.set(e.type, (a = []));
    a.push(w);
  }
  const out = new Map();
  for (const [t, arr] of byType) {
    if (arr.length < 4) {
      out.set(t, 1);
      continue;
    }
    arr.sort((x, y) => x - y);
    const med = arr[arr.length >> 1] || 1;
    out.set(t, 1 / Math.max(1e-9, med));
  }
  return out;
}

export function project(graph, opts = {}) {
  const nt = opts.nodeTypes ? new Set(opts.nodeTypes) : null;
  const et = opts.edgeTypes ? new Set(opts.edgeTypes) : null;
  const minW = opts.minWeight || 0;
  const weightMode = opts.weightMode || "none";
  const scales = weightMode === "log-median" ? typeScales(graph, et) : null;
  const ids = [];
  const idx = new Map();
  for (const n of graph.nodes.values()) {
    if (nt && !nt.has(n.type)) continue;
    idx.set(n.id, ids.length);
    ids.push(n.id);
  }
  const adj = ids.map(() => []);
  const dirAdj = ids.map(() => []);
  let m = 0;
  for (const e of graph.edgeList) {
    if (et && !et.has(e.type)) continue;
    let w = e.weight || 1;
    if (scales) w = Math.max(1e-3, Math.log1p(w * (scales.get(e.type) || 1)));
    if (w < minW) continue;
    const a = idx.get(e.source);
    const b = idx.get(e.target);
    if (a == null || b == null) continue;
    adj[a].push({ j: b, w });
    adj[b].push({ j: a, w });
    dirAdj[a].push({ j: b, w });
    dirAdj[b].push({ j: a, w });
    m += w;
  }
  return { ids, idx, adj, dirAdj, m, scales };
}

export function connectedComponents(P) {
  const n = P.ids.length;
  const comp = new Array(n).fill(-1);
  let c = 0;
  const sizes = [];
  for (let s = 0; s < n; s++) {
    if (comp[s] !== -1) continue;
    let size = 0;
    const stack = [s];
    comp[s] = c;
    while (stack.length) {
      const u = stack.pop();
      size++;
      for (const { j } of P.adj[u]) if (comp[j] === -1) { comp[j] = c; stack.push(j); }
    }
    sizes.push(size);
    c++;
  }
  return { comp, count: c, sizes };
}

export function degreeMetrics(P) {
  const n = P.ids.length;
  const deg = new Array(n).fill(0);
  const wdeg = new Array(n).fill(0);
  const distinctNbrs = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const seen = new Set();
    for (const { j, w } of P.adj[i]) {
      seen.add(j);
      wdeg[i] += w;
    }
    deg[i] = P.adj[i].length;
    distinctNbrs[i] = seen.size;
  }
  return { deg, wdeg, distinctNbrs };
}

export function pageRank(P, opts = {}) {
  const d = opts.damping == null ? 0.85 : opts.damping;
  const iters = opts.iters || 100;
  const n = P.ids.length;
  if (!n) return new Float64Array(0);
  const outW = new Float64Array(n);
  for (let i = 0; i < n; i++) for (const { w } of P.dirAdj[i]) outW[i] += w;
  let r = new Float64Array(n).fill(1 / n);
  let next = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    const base = (1 - d) / n;
    next.fill(base);
    let dangling = 0;
    for (let i = 0; i < n; i++) if (outW[i] === 0) dangling += r[i];
    const dterm = (d * dangling) / n;
    for (let i = 0; i < n; i++) {
      if (!outW[i]) continue;
      const share = (d * r[i]) / outW[i];
      for (const { j, w } of P.dirAdj[i]) next[j] += share * w;
    }
    for (let i = 0; i < n; i++) next[i] += dterm;
    let diff = 0;
    for (let i = 0; i < n; i++) diff += Math.abs(next[i] - r[i]);
    const t = r;
    r = next;
    next = t;
    if (diff < 1e-9) break;
  }
  return r;
}

export function betweenness(P, opts = {}) {
  const n = P.ids.length;
  const cb = new Float64Array(n);
  if (!n) return cb;
  const sampleSize = opts.sample || (n > 260 ? 160 : n);
  const sources = [];
  if (sampleSize >= n) {
    for (let i = 0; i < n; i++) sources.push(i);
  } else {
    const rnd = mulberry32(opts.seed || 7);
    const set = new Set();
    while (set.size < sampleSize) set.add(Math.floor(rnd() * n));
    sources.push(...set);
  }
  const scale = sampleSize >= n ? 1 : n / sampleSize;
  const dist = new Float64Array(n);
  const sigma = new Float64Array(n);
  const delta = new Float64Array(n);
  const preds = new Array(n);
  const order = new Int32Array(n);
  const visited = new Uint8Array(n);
  const heap = new MinHeap();
  for (let s = 0; s < sources.length; s++) {
    const src = sources[s];
    for (let i = 0; i < n; i++) {
      preds[i] = null;
      dist[i] = Infinity;
      sigma[i] = 0;
      delta[i] = 0;
      visited[i] = 0;
    }
    dist[src] = 0;
    sigma[src] = 1;
    heap.clear();
    heap.push(src, 0);
    let cnt = 0;
    while (heap.size) {
      const { node: u, key: du } = heap.pop();
      if (visited[u]) continue;
      visited[u] = 1;
      order[cnt++] = u;
      for (const { j, w } of P.adj[u]) {
        const nd = du + (opts.weighted ? w : 1);
        if (nd < dist[j] - 1e-12) {
          dist[j] = nd;
          sigma[j] = sigma[u];
          preds[j] = [u];
          heap.push(j, nd);
        } else if (Math.abs(nd - dist[j]) < 1e-12) {
          sigma[j] += sigma[u];
          preds[j].push(u);
        }
      }
    }
    for (let i = cnt - 1; i > 0; i--) {
      const w = order[i];
      if (!preds[w]) continue;
      const coeff = (1 + delta[w]) / (sigma[w] || 1);
      for (const v of preds[w]) delta[v] += sigma[v] * coeff;
    }
    for (let i = 0; i < n; i++) if (i !== src) cb[i] += delta[i];
  }
  const norm = n > 2 ? 1 / ((n - 1) * (n - 2)) : 0;
  for (let i = 0; i < n; i++) cb[i] = cb[i] * scale * norm;
  return cb;
}

export function closeness(P, opts = {}) {
  const n = P.ids.length;
  const out = new Float64Array(n);
  if (!n) return out;
  const limit = opts.sample || (n > 400 ? 160 : n);
  const rnd = mulberry32(opts.seed || 11);
  const sources = [];
  if (limit >= n) {
    for (let i = 0; i < n; i++) sources.push(i);
  } else {
    const s = new Set();
    while (s.size < limit) s.add(Math.floor(rnd() * n));
    sources.push(...s);
  }
  const dist = new Float64Array(n);
  const heap = new MinHeap();
  const visited = new Uint8Array(n);
  for (const src of sources) {
    dist.fill(Infinity);
    visited.fill(0);
    dist[src] = 0;
    heap.clear();
    heap.push(src, 0);
    let reached = 0;
    let total = 0;
    let cnt = 0;
    while (heap.size) {
      const { node: u, key: du } = heap.pop();
      if (visited[u]) continue;
      visited[u] = 1;
      cnt++;
      if (u !== src) {
        reached++;
        total += du;
      }
      for (const { j, w } of P.adj[u]) {
        const nd = du + (opts.weighted ? w : 1);
        if (nd < dist[j] - 1e-12) {
          dist[j] = nd;
          heap.push(j, nd);
        }
      }
    }
    if (total > 0) out[src] = (reached * reached) / (total * Math.max(1, n - 1));
  }
  return out;
}

class MinHeap {
  constructor() {
    this.nodes = [];
    this.keys = [];
    this.size = 0;
  }
  clear() {
    this.nodes.length = 0;
    this.keys.length = 0;
    this.size = 0;
  }
  push(node, key) {
    let i = this.size++;
    this.nodes[i] = node;
    this.keys[i] = key;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this._swap(i, p);
      i = p;
    }
  }
  pop() {
    const top = { node: this.nodes[0], key: this.keys[0] };
    this.size--;
    if (this.size > 0) {
      this.nodes[0] = this.nodes[this.size];
      this.keys[0] = this.keys[this.size];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.size && this.keys[l] < this.keys[smallest]) smallest = l;
        if (r < this.size && this.keys[r] < this.keys[smallest]) smallest = r;
        if (smallest === i) break;
        this._swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  _swap(a, b) {
    const tn = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = tn;
    const tk = this.keys[a];
    this.keys[a] = this.keys[b];
    this.keys[b] = tk;
  }
}

export function kCore(P) {
  const n = P.ids.length;
  const deg = P.adj.map((a) => a.length);
  const core = new Array(n).fill(0);
  const removed = new Uint8Array(n);
  let maxCore = 0;
  const buckets = [];
  const maxDeg = Math.max(0, ...deg);
  for (let i = 0; i <= maxDeg; i++) buckets.push([]);
  for (let i = 0; i < n; i++) buckets[deg[i]].push(i);
  let remaining = n;
  let k = 0;
  while (remaining > 0) {
    let v = -1;
    for (let d = 0; d <= maxDeg; d++) {
      const b = buckets[d];
      while (b.length && removed[b[b.length - 1]]) b.pop();
      if (b.length) {
        v = b.pop();
        k = Math.max(k, d);
        break;
      }
    }
    if (v === -1) break;
    if (removed[v]) continue;
    removed[v] = 1;
    core[v] = k;
    maxCore = Math.max(maxCore, k);
    remaining--;
    for (const { j } of P.adj[v]) {
      if (removed[j]) continue;
      deg[j]--;
      if (deg[j] >= 0) buckets[deg[j]].push(j);
    }
  }
  return { core, maxCore };
}

export function articulationAndBridges(P) {
  const n = P.ids.length;
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const parent = new Int32Array(n).fill(-1);
  const isArt = new Uint8Array(n);
  const bridges = [];
  let timer = 0;
  const simple = P.adj.map((a) => [...new Set(a.map((x) => x.j))]);
  for (let s = 0; s < n; s++) {
    if (disc[s] !== -1) continue;
    const stack = [[s, 0, -1]];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const u = frame[0];
      if (frame[1] === 0) {
        disc[u] = low[u] = timer++;
        parent[u] = frame[2];
      }
      if (frame[1] < simple[u].length) {
        const v = simple[u][frame[1]++];
        if (v === frame[2]) continue;
        if (disc[v] === -1) {
          stack.push([v, 0, u]);
        } else {
          low[u] = Math.min(low[u], disc[v]);
        }
      } else {
        stack.pop();
        if (frame[2] !== -1) {
          low[frame[2]] = Math.min(low[frame[2]], low[u]);
          if (low[u] > disc[frame[2]]) bridges.push([frame[2], u]);
          if (low[u] >= disc[frame[2]] && parent[frame[2]] !== -1) isArt[frame[2]] = 1;
        }
      }
    }
    if (simple[s].length > 1) {
      let kids = 0;
      for (let v = 0; v < n; v++) if (parent[v] === s && simple[v].length) kids++;
      const direct = simple[s].length;
      if (direct > 1) {
        let children = 0;
        for (const v of simple[s]) if (parent[v] === s) children++;
        if (children > 1) isArt[s] = 1;
      }
    }
  }
  return { articulation: isArt, bridges };
}

export function dijkstraPath(P, srcIdx, dstIdx) {
  const n = P.ids.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  dist[srcIdx] = 0;
  const heap = new MinHeap();
  heap.push(srcIdx, 0);
  while (heap.size) {
    const { node: u, key: du } = heap.pop();
    if (visited[u]) continue;
    visited[u] = 1;
    if (u === dstIdx) break;
    for (const { j, w } of P.adj[u]) {
      const nd = du + 1 / Math.max(1e-3, w);
      if (nd < dist[j]) {
        dist[j] = nd;
        prev[j] = u;
        heap.push(j, nd);
      }
    }
  }
  if (!isFinite(dist[dstIdx])) return null;
  const path = [];
  let cur = dstIdx;
  while (cur !== -1) {
    path.push(P.ids[cur]);
    cur = prev[cur];
  }
  path.reverse();
  return { path, cost: dist[dstIdx] };
}

export function allShortestPathEdges(P, srcIdx) {
  const n = P.ids.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Array(n).fill(null);
  const visited = new Uint8Array(n);
  dist[srcIdx] = 0;
  const heap = new MinHeap();
  heap.push(srcIdx, 0);
  while (heap.size) {
    const { node: u, key: du } = heap.pop();
    if (visited[u]) continue;
    visited[u] = 1;
    for (const { j, w } of P.adj[u]) {
      const nd = du + w;
      if (nd < dist[j] - 1e-12) {
        dist[j] = nd;
        prev[j] = [[u, w]];
        heap.push(j, nd);
      } else if (Math.abs(nd - dist[j]) < 1e-12) {
        prev[j].push([u, w]);
      }
    }
  }
  return { dist, prev };
}

export function louvain(P, opts = {}) {
  const restarts = opts.restarts == null ? 4 : opts.restarts;
  let best = null;
  for (let r = 0; r < restarts; r++) {
    const res = louvainOnce(P, Object.assign({}, opts, { seed: (opts.seed || 3) + r * 7919 }));
    if (!best || res.modularity > best.modularity + 1e-12) best = res;
    else if (Math.abs(res.modularity - best.modularity) <= 1e-12 && res.count < best.count) best = res;
  }
  return best;
}

function louvainOnce(P, opts = {}) {
  const n = P.ids.length;
  if (!n) return { community: new Map(), count: 0, modularity: 0 };
  const resolution = opts.resolution == null ? 1 : opts.resolution;
  const rnd = mulberry32(opts.seed || 3);
  let curAdj = P.adj.map((a) => a.slice());
  let curN = n;
  let mapping = [];
  for (let i = 0; i < n; i++) mapping.push(i);
  let community = new Array(n);
  for (let i = 0; i < n; i++) community[i] = i;
  let level = 0;
  let lastMod = 0;
  while (level < 8) {
    const res = louvainLevel(curAdj, curN, resolution, rnd);
    const c = res.community;
    const newCommunity = new Array(n);
    for (let i = 0; i < n; i++) {
      const chain = mapping[i];
      newCommunity[i] = chain < c.length ? c[chain] : 0;
    }
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (newCommunity[i] !== community[i]) changed = true;
      community[i] = newCommunity[i];
    }
    lastMod = res.modularity;
    const { adj: nextAdj, n: nextN, map: nextMap } = contract(curAdj, curN, c);
    if (!changed || nextN === curN) break;
    mapping = mapping.map((m) => nextMap[m]);
    curAdj = nextAdj;
    curN = nextN;
    level++;
    if (nextN <= 2) break;
  }
  const compact = new Map();
  const out = new Map();
  for (let i = 0; i < n; i++) {
    let c = community[i];
    if (!compact.has(c)) compact.set(c, compact.size);
    out.set(P.ids[i], compact.get(c));
  }
  return { community: out, count: compact.size, modularity: lastMod };
}

function louvainLevel(adj, n, resolution, rnd) {
  const k = new Array(n).fill(0);
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const { w } of adj[i]) s += w;
    k[i] = s;
    m2 += s;
  }
  if (m2 === 0) return { community: new Array(n).fill(0).map((_, i) => i), modularity: 0 };
  const community = new Array(n);
  const cTot = new Array(n);
  const cSize = new Array(n);
  for (let i = 0; i < n; i++) {
    community[i] = i;
    cTot[i] = k[i];
    cSize[i] = 1;
  }
  const nbrWeights = new Array(n);
  const order = [];
  for (let i = 0; i < n; i++) order.push(i);
  let improved = true;
  let passes = 0;
  const invM2 = 1 / m2;
  while (improved && passes < 40) {
    improved = false;
    passes++;
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = order[i];
      order[i] = order[j];
      order[j] = t;
    }
    for (const node of order) {
      const c0 = community[node];
      const nw = nbrWeights[node] || (nbrWeights[node] = new Map());
      nw.clear();
      for (const { j, w } of adj[node]) {
        if (j === node) continue;
        const cj = community[j];
        nw.set(cj, (nw.get(cj) || 0) + w);
      }
      let baseTot = cTot[c0] - k[node];
      let best = c0;
      let bestGain = (nw.get(c0) || 0) - resolution * baseTot * k[node] * invM2;
      for (const [cand, wIn] of nw) {
        if (cand === c0) continue;
        const gain = wIn - resolution * (cTot[cand] || 0) * k[node] * invM2;
        if (gain > bestGain + 1e-12) {
          bestGain = gain;
          best = cand;
        }
      }
      if (best !== c0) {
        cTot[c0] -= k[node];
        cSize[c0] -= 1;
        cTot[best] = (cTot[best] || 0) + k[node];
        cSize[best] = (cSize[best] || 0) + 1;
        community[node] = best;
        improved = true;
      }
    }
  }
  let q = 0;
  for (let i = 0; i < n; i++) {
    for (const { j, w } of adj[i]) {
      if (community[i] === community[j]) q += w - (resolution * k[i] * k[j]) * invM2;
    }
  }
  return { community, modularity: q * invM2 };
}

function contract(adj, n, community) {
  const ids = new Map();
  for (let i = 0; i < n; i++) {
    if (!ids.has(community[i])) ids.set(community[i], ids.size);
  }
  const cn = ids.size;
  const out = new Array(cn);
  for (let i = 0; i < cn; i++) out[i] = [];
  const pend = new Map();
  const selfW = new Array(cn).fill(0);
  for (let i = 0; i < n; i++) {
    const a = ids.get(community[i]);
    for (const { j, w } of adj[i]) {
      const b = ids.get(community[j]);
      if (a === b) {
        selfW[a] += w;
        continue;
      }
      const key = a * cn + b;
      pend.set(key, (pend.get(key) || 0) + w);
      const key2 = b * cn + a;
      if (!pend.has(key2)) pend.set(key2, 0);
    }
  }
  const seenPair = new Map();
  for (const [key, w] of pend) {
    const a = Math.floor(key / cn);
    const b = key % cn;
    if (a > b) continue;
    if (w <= 0) continue;
    seenPair.set(a + "-" + b, w);
  }
  for (const [pair, w] of seenPair) {
    const [a, b] = pair.split("-").map(Number);
    out[a].push({ j: b, w });
    if (a !== b) out[b].push({ j: a, w });
  }
  for (let a = 0; a < cn; a++) if (selfW[a] > 0) out[a].push({ j: a, w: selfW[a] });
  const map = [];
  for (let i = 0; i < n; i++) map.push(ids.get(community[i]));
  return { adj: out, n: cn, map };
}

export function communityStats(P, commMap, graph) {
  const members = new Map();
  P.ids.forEach((id, i) => {
    const c = commMap.get(id);
    let a = members.get(c);
    if (!a) members.set(c, (a = []));
    a.push(id);
  });
  const out = [];
  for (const [c, ids] of members) {
    const set = new Set(ids);
    let internal = 0;
    let external = 0;
    let weight = 0;
    const types = {};
    for (const id of ids) {
      const n = graph.nodes.get(id);
      if (n) types[n.type] = (types[n.type] || 0) + 1;
    }
    for (const id of ids) {
      for (const l of graph.adj.get(id) || []) {
        if (set.has(l.to)) {
          internal++;
          weight += l.edge.weight || 1;
        } else external++;
      }
    }
    out.push({
      id: c,
      size: ids.length,
      ids,
      internal,
      external,
      weight,
      cohesion: internal / (internal + external || 1),
      types,
    });
  }
  out.sort((a, b) => b.size - a.size);
  return out;
}

export function suspiciousBridges(graph, commMap, limit = 40) {
  const out = [];
  for (const e of graph.edgeList) {
    const ca = commMap.get(e.source);
    const cb = commMap.get(e.target);
    if (ca == null || cb == null || ca === cb) continue;
    const na = graph.nodes.get(e.source);
    const nb = graph.nodes.get(e.target);
    if (!na || !nb) continue;
    const bothPeople = na.type === "person" && nb.type === "person";
    const score = (e.weight || 1) * (bothPeople ? 2 : 1);
    out.push({ edge: e, ca, cb, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}

export function temporalProfile(graph, id, bucketDays = 7) {
  const buckets = new Map();
  for (const l of graph.adj.get(id) || []) {
    const e = l.edge;
    for (const t of e.times || []) {
      const key = Math.floor(t / (bucketDays * 864e5));
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
  }
  const arr = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  return arr.map(([k, v]) => ({ t: k * bucketDays * 864e5, count: v }));
}

export function computeAll(graph, opts = {}) {
  const P = project(graph, Object.assign({ weightMode: "log-median" }, opts));
  const t0 = performance.now();
  const comp = connectedComponents(P);
  const deg = degreeMetrics(P);
  const pr = pageRank(P);
  const bc = betweenness(P, { seed: opts.seed || 7 });
  const cc = closeness(P, { seed: opts.seed || 11 });
  const kc = kCore(P);
  const art = articulationAndBridges(P);
  const lv = louvain(P, { resolution: opts.resolution || 1, seed: opts.seed || 3 });
  const elapsed = performance.now() - t0;

  const byNode = new Map();
  const bcMax = Math.max(1e-9, ...bc);
  const prMax = Math.max(1e-9, ...pr);
  const ccMax = Math.max(1e-9, ...cc);
  P.ids.forEach((id, i) => {
    byNode.set(id, {
      degree: deg.deg[i],
      wdegree: deg.wdeg[i],
      distinctNeighbors: deg.distinctNbrs[i],
      pageRank: pr[i],
      betweenness: bc[i],
      closeness: cc[i],
      core: kc.core[i],
      component: comp.comp[i],
      community: lv.community.get(id),
      isArticulation: !!art.articulation[i],
      prNorm: pr[i] / prMax,
      bcNorm: bc[i] / bcMax,
      ccNorm: cc[i] / ccMax,
    });
  });
  const communities = communityStats(P, lv.community, graph);
  const bridges = articulationAndBridges(P).bridges.length;
  return {
    byNode,
    communities,
    communityCount: lv.count,
    modularity: lv.modularity,
    components: comp.count,
    componentSizes: comp.sizes,
    maxCore: kc.maxCore,
    articulation: art.articulation,
    articulationCount: art.articulation.reduce((s, x) => s + x, 0),
    bridgeEdges: art.bridges,
    bridgeCount: art.bridges.length,
    elapsed,
    projected: P,
    commMap: lv.community,
  };
}
