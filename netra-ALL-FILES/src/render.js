import { clamp } from "./util.js";
import { pal, nodeColor, edgeColor, communityColor, riskColor, centralityColor } from "./theme.js";

export { communityColor };

function withAlpha(color, alpha) {
  const c = String(color || "").trim();
  const a = clamp(Number(alpha), 0, 1);
  if (c.startsWith("#")) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split("").map((ch) => ch + ch).join("");
    if (hex.length === 6) {
      const aa = Math.round(a * 255).toString(16).padStart(2, "0");
      return `#${hex}${aa}`;
    }
  }
  if (c.startsWith("hsl(") && c.endsWith(")")) {
    const inner = c.slice(4, -1).trim();
    return inner.includes(",") ? `hsla(${inner}, ${a})` : `hsl(${inner} / ${a})`;
  }
  if (c.startsWith("rgb(") && c.endsWith(")")) {
    const inner = c.slice(4, -1).trim();
    return inner.includes(",") ? `rgba(${inner}, ${a})` : `rgb(${inner} / ${a})`;
  }
  return c;
}

// ─────────────────────────────────────────────────────────────────────────────
// Barnes-Hut QuadTree for O(n log n) n-body force approximation
// ─────────────────────────────────────────────────────────────────────────────
class Quad {
  constructor(x, y, size) {
    this.x = x; this.y = y; this.size = size;
    this.mass = 0; this.cx = 0; this.cy = 0;
    this.body = null; this.children = null;
  }
  insert(node, depth) {
    this.mass += 1;
    if (!this.children && !this.body) { this.body = node; return; }
    if (depth > 24) return;
    if (!this.children) {
      if (this.body === node) return;
      this._subdivide();
      const old = this.body; this.body = null;
      this._place(old, depth);
    }
    this._place(node, depth);
  }
  _subdivide() {
    const h = this.size / 2, q = this.size / 4;
    this.children = [
      new Quad(this.x - q, this.y - q, h), new Quad(this.x + q, this.y - q, h),
      new Quad(this.x - q, this.y + q, h), new Quad(this.x + q, this.y + q, h),
    ];
  }
  _place(node, depth) {
    const idx = (node.x >= this.x ? 1 : 0) + (node.y >= this.y ? 2 : 0);
    this.children[idx].insert(node, depth + 1);
  }
  accumulate() {
    if (!this.children) { if (this.body) { this.cx = this.body.x; this.cy = this.body.y; } return; }
    let mx = 0, my = 0, m = 0;
    for (const c of this.children) {
      c.accumulate(); mx += c.cx * c.mass; my += c.cy * c.mass; m += c.mass;
    }
    this.cx = m ? mx / m : 0; this.cy = m ? my / m : 0; this.mass = m;
  }
  apply(node, theta, strength, out, interClusterMult = 1) {
    if (this.mass === 0) return;
    const dx = node.x - this.cx, dy = node.y - this.cy;
    const d2 = dx * dx + dy * dy + 0.01, d = Math.sqrt(d2);
    if (!this.children || this.size / d < theta) {
      if (this.body === node && !this.children) return;
      const isDiff = this.body && this.body._cluster !== node._cluster;
      const f = (strength * this.mass * (isDiff ? interClusterMult : 1)) / d2;
      out.x += (dx / d) * f; out.y += (dy / d) * f; return;
    }
    for (const c of this.children) c.apply(node, theta, strength, out, interClusterMult);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Convex Hull (Monotone Chain)
// ─────────────────────────────────────────────────────────────────────────────
function convexHull(points) {
  if (points.length <= 2) return points.slice();
  const sorted = points.slice().sort((a, b) => a.x === b.x ? a.y - b.y : a.x - b.x);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

function expandPolygon(pts, margin = 32) {
  if (pts.length < 3) return pts;
  const n = pts.length, expanded = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], curr = pts[i], next = pts[(i + 1) % n];
    const d1x = curr.x - prev.x, d1y = curr.y - prev.y, l1 = Math.hypot(d1x, d1y) || 1;
    const n1x = -d1y / l1, n1y = d1x / l1;
    const d2x = next.x - curr.x, d2y = next.y - curr.y, l2 = Math.hypot(d2x, d2y) || 1;
    const n2x = -d2y / l2, n2y = d2x / l2;
    const nx = (n1x + n2x) * 0.5, ny = (n1y + n2y) * 0.5;
    const nl = Math.hypot(nx, ny) || 1;
    expanded.push({ x: curr.x + (nx / nl) * margin, y: curr.y + (ny / nl) * margin });
  }
  return expanded;
}

// ─────────────────────────────────────────────────────────────────────────────
// PROFESSIONAL VECTOR ICONS  (crisp, geometry-based, inside circular nodes)
// ─────────────────────────────────────────────────────────────────────────────
function drawNodeIcon(ctx, type, cx, cy, r, iconColor) {
  ctx.save();
  ctx.fillStyle = iconColor;
  ctx.strokeStyle = iconColor;
  ctx.lineWidth = Math.max(1, r * 0.11);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const s = r * 0.52; // icon scale unit

  if (type === "person") {
    // Head
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.38, s * 0.33, 0, Math.PI * 2);
    ctx.fill();
    // Shoulders arc
    ctx.beginPath();
    ctx.arc(cx, cy + s * 0.72, s * 0.58, Math.PI * 1.18, Math.PI * 1.82);
    ctx.fill();

  } else if (type === "phone") {
    // Rounded phone outline
    const pw = s * 0.52, ph = s * 0.9, prx = pw * 0.3;
    ctx.beginPath();
    ctx.roundRect
      ? ctx.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, prx)
      : ctx.rect(cx - pw / 2, cy - ph / 2, pw, ph);
    ctx.lineWidth = Math.max(1.2, r * 0.12);
    ctx.stroke();
    // Home button dot
    ctx.beginPath();
    ctx.arc(cx, cy + ph / 2 - s * 0.18, s * 0.1, 0, Math.PI * 2);
    ctx.fill();
    // Speaker slit
    ctx.beginPath();
    ctx.roundRect
      ? ctx.roundRect(cx - s * 0.14, cy - ph / 2 + s * 0.1, s * 0.28, s * 0.07, 3)
      : ctx.rect(cx - s * 0.14, cy - ph / 2 + s * 0.1, s * 0.28, s * 0.07);
    ctx.fill();

  } else if (type === "account") {
    // Coin / bank note with ₹ symbol
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.6, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.2, r * 0.12);
    ctx.stroke();
    ctx.font = `bold ${Math.round(s * 0.78)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("₹", cx, cy + 1);

  } else if (type === "location") {
    // Map pin  drop shape
    const pinR = s * 0.38;
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.22, pinR, Math.PI * 0.88, Math.PI * 0.12, true);
    ctx.lineTo(cx, cy + s * 0.68);
    ctx.closePath();
    ctx.fill();
    // Inner dot
    ctx.fillStyle = "rgba(0,0,0,0.38)";
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.22, pinR * 0.38, 0, Math.PI * 2);
    ctx.fill();

  } else if (type === "org") {
    // Office tower silhouette
    const bw = s * 0.74, bh = s * 0.9;
    ctx.lineWidth = Math.max(1.2, r * 0.12);
    ctx.beginPath();
    ctx.rect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.stroke();
    // Grid of windows 2x2
    const wx = s * 0.14, dotR = s * 0.065;
    for (const dx of [-wx, wx]) {
      for (const dy of [-s * 0.22, s * 0.1]) {
        ctx.beginPath();
        ctx.rect(cx + dx - dotR, cy + dy - dotR, dotR * 2, dotR * 2);
        ctx.fill();
      }
    }

  } else if (type === "vehicle") {
    // Simple car profile
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.68, cy + s * 0.14);
    ctx.lineTo(cx - s * 0.46, cy - s * 0.12);
    ctx.lineTo(cx - s * 0.18, cy - s * 0.44);
    ctx.lineTo(cx + s * 0.22, cy - s * 0.44);
    ctx.lineTo(cx + s * 0.52, cy - s * 0.08);
    ctx.lineTo(cx + s * 0.72, cy + s * 0.14);
    ctx.closePath();
    ctx.fill();
    // Wheels
    ctx.fillStyle = "rgba(0,0,0,0.42)";
    for (const wx of [-s * 0.34, s * 0.36]) {
      ctx.beginPath();
      ctx.arc(cx + wx, cy + s * 0.26, s * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }

  } else if (type === "event") {
    // Police file / case badge  (folded document)
    const dw = s * 0.68, dh = s * 0.88, fold = dw * 0.3;
    ctx.beginPath();
    ctx.moveTo(cx - dw / 2, cy - dh / 2);
    ctx.lineTo(cx + dw / 2 - fold, cy - dh / 2);
    ctx.lineTo(cx + dw / 2, cy - dh / 2 + fold);
    ctx.lineTo(cx + dw / 2, cy + dh / 2);
    ctx.lineTo(cx - dw / 2, cy + dh / 2);
    ctx.closePath();
    ctx.fill();
    // Fold notch
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.moveTo(cx + dw / 2 - fold, cy - dh / 2);
    ctx.lineTo(cx + dw / 2 - fold, cy - dh / 2 + fold);
    ctx.lineTo(cx + dw / 2, cy - dh / 2 + fold);
    ctx.closePath();
    ctx.fill();

  } else if (type === "document") {
    // Lined document
    const dw = s * 0.6, dh = s * 0.78;
    ctx.lineWidth = Math.max(1.2, r * 0.11);
    ctx.beginPath();
    ctx.rect(cx - dw / 2, cy - dh / 2, dw, dh);
    ctx.stroke();
    for (const ly of [-0.18, 0.02, 0.22]) {
      ctx.beginPath();
      ctx.moveTo(cx - dw / 2 + s * 0.1, cy + s * ly);
      ctx.lineTo(cx + dw / 2 - s * 0.1, cy + s * ly);
      ctx.stroke();
    }

  } else if (type === "money") {
    // Coin stack
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.08, s * 0.52, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.2, r * 0.12);
    ctx.stroke();
    ctx.font = `bold ${Math.round(s * 0.68)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("₹", cx, cy - s * 0.08 + 1);

  } else {
    // Generic: entity glyph
    const letter = (type || "?")[0].toUpperCase();
    ctx.font = `bold ${Math.round(s * 1.1)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(letter, cx, cy + 1);
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// PROFESSIONAL GRAPH VIEW  — full drop-in replacement
// ─────────────────────────────────────────────────────────────────────────────
export class GraphView {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.nodes = [];
    this.edges = [];
    this.byId = new Map();
    this.adj = new Map();
    this.metrics = null;
    this.mode = "type";
    this.sizeMetric = "pagerank";
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.alpha = 1;
    this.speed = 1;
    this.selected = null;
    this.hovered = null;
    this.highlight = new Set();
    this.pathNodes = null;
    this.searchHits = new Set();
    this.dragging = null;
    this.panning = null;
    this.pinned = new Set();
    this.showLabels = true;
    this.showEdgeLabels = false;
    this.showHulls = false;
    this.showMinimap = true;
    this.layoutMode = "graph";
    this.radialRootId = opts.radialRootId || null;
    this.treeRootId = null;
    this.treeHierarchy = null;
    this.collapsedBranches = new Set();
    this.edgeTypesEnabled = null;
    this.nodeTypesEnabled = null;
    this.minEdgeWeight = 0;
    this.listeners = {};
    this.animating = false;
    this._raf = 0;
    this._lastFrame = 0;
    this.fps = 60;
    this._fpsAcc = [];
    this.repulsion = opts.repulsion || 10500;
    this.springLength = opts.springLength || 140;
    this.springStrength = opts.springStrength || 0.04;
    this.gravity = opts.gravity || 0.012;
    this.cohesion = opts.cohesion == null ? 0.045 : opts.cohesion;
    this.commRepulsion = opts.commRepulsion == null ? 3.2 : opts.commRepulsion;
    this.slotStrength = opts.slotStrength == null ? 0.035 : opts.slotStrength;
    this.layoutLocked = opts.layoutLocked !== undefined ? Boolean(opts.layoutLocked) : true;
    this.hoveredEdge = null;
    this.mouseWorld = null;
    this.slots = null;
    this._slotSig = "";
    this.adaptQuality = opts.adaptQuality !== false;
    this.theta = 0;
    this.autoFit = opts.autoFit !== false;
    this.userAdjusted = false;
    this._autoFitPending = false;
    this._minimapDragging = false;
    this._bindEvents();
    this._resize();
    this.onResize = this._resize.bind(this);
    window.addEventListener("resize", this.onResize);
  }

  on(evt, cb) { (this.listeners[evt] = this.listeners[evt] || []).push(cb); return this; }
  emit(evt, data) { for (const cb of this.listeners[evt] || []) cb(data); }

  setData(nodes, edges, opts = {}) {
    this.nodes = nodes;
    this.edges = edges;
    this.byId = new Map(nodes.map((n) => [n.id, n]));
    this.adj = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) {
      if (this.adj.has(e.source)) this.adj.get(e.source).push(e);
      if (this.adj.has(e.target)) this.adj.get(e.target).push(e);
    }
    const slots = this._assignSlots();
    const freshNodes = [];
    for (const [c, list] of this._groupedByCluster()) {
      const s = slots.get(c) || { x: 0, y: 0, r: 30 + Math.sqrt(list.length) * 12 };
      list.forEach((n, i) => {
        if (n.x == null || n.y == null || (n.x === 0 && n.y === 0)) {
          // If node has existing neighbors with positions, place near their centroid
          const nbrs = [];
          for (const e of this.adj.get(n.id) || []) {
            const o = this.byId.get(e.source === n.id ? e.target : e.source);
            if (o && o.x != null && o.y != null && (o.x !== 0 || o.y !== 0)) nbrs.push(o);
          }
          if (nbrs.length > 0) {
            const cx = nbrs.reduce((acc, o) => acc + o.x, 0) / nbrs.length;
            const cy = nbrs.reduce((acc, o) => acc + o.y, 0) / nbrs.length;
            const ang = (i * 2.399963) % (Math.PI * 2);
            n.x = cx + Math.cos(ang) * 42;
            n.y = cy + Math.sin(ang) * 42;
          } else {
            const a = i * 2.399963;
            const r = s.r * 0.82 * Math.sqrt((i + 0.5) / Math.max(1, list.length));
            n.x = s.x + Math.cos(a) * r;
            n.y = s.y + Math.sin(a) * r;
          }
          n.vx = 0; n.vy = 0;
          freshNodes.push(n);
        }
      });
    }
    const fresh = freshNodes.length;
    this._computeBounds();
    if (this.layoutMode === "tree") {
      this._computeTreeLayout(this.treeRootId);
      this.alpha = 0.6;
    } else if (fresh > nodes.length * 0.4 || opts.forceLayout) {
      // Initial or major load: compute clean radial hierarchical layout around central entity, then freeze
      this._computeRadialLayout(opts.rootId || this.selected || this.radialRootId);
      this.alpha = 0;
      for (const n of this.nodes) { n.vx = 0; n.vy = 0; }
      this.layoutLocked = opts.unlock ? false : true;
    } else if (fresh > 0) {
      // Incremental addition: relax only the newly added nodes without moving existing ones
      this._relaxNewNodes(freshNodes);
      this.alpha = 0;
      for (const n of this.nodes) { n.vx = 0; n.vy = 0; }
    } else {
      this.alpha = 0;
      for (const n of this.nodes) { n.vx = 0; n.vy = 0; }
    }
    this._computeBounds();
    if (this.autoFit && !this.userAdjusted) this._autoFitPending = true;
    this.start();
    return this;
  }

  _computeRadialLayout(preferredRootId = null) {
    if (!this.nodes || !this.nodes.length) return;
    let root = null;
    if (preferredRootId && this.byId.has(preferredRootId)) root = this.byId.get(preferredRootId);
    if (!root) {
      const degOf = (n) => (this.adj.get(n.id) || []).length;
      const people = this.nodes.filter((n) => n.type === "person");
      if (people.length) {
        people.sort((a, b) => degOf(b) - degOf(a) || this.nodeScore(b) - this.nodeScore(a));
        root = people[0];
      } else {
        const sorted = this.nodes.slice().sort((a, b) => degOf(b) - degOf(a) || this.nodeScore(b) - this.nodeScore(a));
        root = sorted[0];
      }
    }
    if (!root) return;
    this.radialRootId = root.id;

    // Build BFS spanning tree from root, prioritizing strong investigative relationships
    const relPriority = { DIRECTS: 1, OWNS: 2, CONTROLS: 3, CO_ACCUSED: 4, TRANSACTED: 5, USES: 6, MEMBER_OF: 7, CALLED: 8, ASSOCIATED: 9 };
    const visited = new Set([root.id]);
    const childrenMap = new Map(this.nodes.map((n) => [n.id, []]));
    const depthMap = new Map([[root.id, 0]]);
    const queue = [root.id];

    while (queue.length > 0) {
      const u = queue.shift();
      const du = depthMap.get(u);
      const edges = (this.adj.get(u) || []).slice().sort((a, b) => {
        const pa = relPriority[a.type] || 50, pb = relPriority[b.type] || 50;
        return pa !== pb ? pa - pb : (b.weight || 1) - (a.weight || 1);
      });
      for (const e of edges) {
        const v = e.source === u ? e.target : e.source;
        if (!visited.has(v) && this.byId.has(v)) {
          visited.add(v);
          depthMap.set(v, du + 1);
          childrenMap.get(u).push(v);
          queue.push(v);
        }
      }
    }

    // Compute subtree weights for balanced angular sector allocation
    const weightMap = new Map();
    const calcWeight = (id) => {
      const ch = childrenMap.get(id) || [];
      let w = 1;
      for (const cid of ch) w += Math.pow(calcWeight(cid), 0.78);
      weightMap.set(id, w);
      return w;
    };
    calcWeight(root.id);

    // Place root at center (0, 0)
    root.x = 0; root.y = 0; root.vx = 0; root.vy = 0;
    let maxDist = 180;

    // Place Ring 1 around root, and recursively fan out Ring 2+ around each parent
    const placeChildren = (parentId, startAng, endAng, parentRadius) => {
      const ch = childrenMap.get(parentId) || [];
      if (!ch.length) return;
      const totalW = ch.reduce((s, cid) => s + (weightMap.get(cid) || 1), 0) || 1;
      const isRoot = parentId === root.id;
      const span = endAng - startAng;
      // Ring 1 spreads full circle; deeper levels fan around parent's outward direction
      const stepDist = isRoot
        ? Math.max(300, ch.length * 42, Math.min(520, 260 + ch.length * 24))
        : Math.max(220, 175 + ch.length * 28);

      let acc = startAng;
      for (let i = 0; i < ch.length; i++) {
        const cid = ch[i];
        const w = weightMap.get(cid) || 1;
        const wedge = span * (w / totalW);
        const midAng = acc + wedge * 0.5;
        const pNode = this.byId.get(parentId);
        const cNode = this.byId.get(cid);
        if (pNode && cNode) {
          // Slight radial stagger for dense Ring 1 so adjacent labels have extra vertical room
          const stagger = isRoot && ch.length > 8 && i % 2 === 1 ? 48 : 0;
          const dist = stepDist + stagger;
          cNode.x = pNode.x + Math.cos(midAng) * dist;
          cNode.y = pNode.y + Math.sin(midAng) * dist;
          cNode.vx = 0; cNode.vy = 0;
          maxDist = Math.max(maxDist, Math.hypot(cNode.x, cNode.y));
          // Sub-fan for grandchildren: keep within a clean outward cone from parent
          const coneHalf = Math.min(Math.PI * 0.42, Math.max(0.32, wedge * 0.95));
          placeChildren(cid, midAng - coneHalf, midAng + coneHalf, dist);
        }
        acc += wedge;
      }
    };

    placeChildren(root.id, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2, 0);

    // Place any disconnected nodes in clean peripheral clusters outside the main radial network
    const unvisited = this.nodes.filter((n) => !visited.has(n.id));
    if (unvisited.length > 0) {
      const outerR = maxDist + 230;
      unvisited.forEach((n, i) => {
        const ang = -Math.PI / 2 + (i / unvisited.length) * Math.PI * 2;
        const ring = outerR + (i % 2) * 70;
        n.x = Math.cos(ang) * ring;
        n.y = Math.sin(ang) * ring;
        n.vx = 0; n.vy = 0;
      });
    }

    // Resolve any remaining node/label collisions deterministically
    this._resolveAllOverlaps(36);
  }

  _collisionRadius(n) {
    const r = this.nodeRadius(n);
    const labelLen = Math.min(22, (n.label || "").length);
    const labelHalfW = labelLen * 3.3;
    return Math.max(r + 48, r + 32 + labelHalfW * 0.5);
  }

  _relaxNewNodes(freshNodes) {
    if (!freshNodes.length) return;
    for (let iter = 0; iter < 20; iter++) {
      for (const a of freshNodes) {
        let fx = 0, fy = 0;
        const ca = this._collisionRadius(a);
        for (const b of this.nodes) {
          if (a === b) continue;
          const dx = a.x - b.x, dy = a.y - b.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const req = ca + this._collisionRadius(b);
          if (d < req) {
            const push = ((req - d) / d) * 0.5;
            fx += dx * push;
            fy += dy * push;
          }
        }
        a.x += fx;
        a.y += fy;
      }
    }
  }

  _groupedByCluster() {
    const groups = new Map();
    for (const n of this.nodes) {
      const c = this._clusterOf(n);
      let g = groups.get(c);
      if (!g) groups.set(c, (g = []));
      g.push(n);
    }
    return groups;
  }

  _warmup(maxSteps = 300, budgetMs = 140) {
    const t0 = performance.now(); let steps = 0;
    while (steps < maxSteps && performance.now() - t0 < budgetMs) { this._step(16); steps++; }
    this._computeBounds(); return steps;
  }

  setMetrics(metrics) {
    this.metrics = metrics;
    let sig = "";
    for (const n of this.nodes) sig += this._commOf(n) + ",";
    if (sig !== this._slotSig) {
      this._slotSig = sig;
      this._assignSlots();
      if (!this.layoutLocked) this.reheat(0.65);
    } else if (!this.slots) {
      this._assignSlots();
      if (!this.layoutLocked) this.reheat(0.4);
    }
    return this;
  }

  _clusterOf(n) { return n._cluster != null ? n._cluster : this._commOf(n); }

  _assignSlots() {
    const keyOf = new Map(), counts = new Map();
    for (const n of this.nodes) {
      const c = this._commOf(n);
      if (c >= 0) { keyOf.set(n.id, c); continue; }
      counts.clear(); let best = -1, bestW = 0;
      for (const e of this.adj.get(n.id) || []) {
        const o = e.source === n.id ? e.target : e.source;
        const on = this.byId.get(o), oc = on ? this._commOf(on) : -1;
        if (oc < 0) continue;
        const v = (counts.get(oc) || 0) + (e.weight || 1);
        counts.set(oc, v);
        if (v > bestW) { bestW = v; best = oc; }
      }
      keyOf.set(n.id, best);
    }
    const groups = new Map();
    for (const n of this.nodes) {
      const c = keyOf.get(n.id); let g = groups.get(c);
      if (!g) groups.set(c, (g = [])); g.push(n);
    }
    const spread = this.nodes.length < 250 ? 1.3 : 1.05;
    const entries = [...groups.entries()].map(([c, list]) => ({
      c, list, n: list.length, r: (28 + Math.sqrt(list.length) * 20) * spread,
    }));
    entries.sort((a, b) => b.n - a.n || (a.c < b.c ? -1 : 1));
    const zones = Math.max(1, Math.min(entries.length, Math.ceil(entries.length / 3)));
    const buckets = Array.from({ length: zones }, () => []);
    for (let i = zones; i < entries.length; i++) buckets[(i - zones) % zones].push(entries[i]);
    const order = [];
    for (let i = 0; i < zones; i++) { order.push(entries[i]); for (const e of buckets[i]) order.push(e); }
    const totalW = order.reduce((s, e) => s + e.r * 2.25, 0) || 1;
    const ringR = Math.max(220, (totalW * 1.1) / (Math.PI * 2));
    const slots = new Map(); let acc = 0;
    for (const e of order) {
      const ang = -Math.PI / 2 + ((acc + e.r * 1.12) / totalW) * Math.PI * 2;
      acc += e.r * 2.25;
      const dist = ringR + e.r * 0.4;
      slots.set(e.c, { x: Math.cos(ang) * dist, y: Math.sin(ang) * dist, r: e.r, c: e.c, n: e.n, str: 0.35 + 0.65 * Math.min(1, e.n / 14) });
    }
    for (const n of this.nodes) n._cluster = keyOf.get(n.id);
    this.slots = slots; this.ringR = ringR; return slots;
  }

  setMode(mode) { this.mode = mode; return this; }
  setSizeMetric(m) { this.sizeMetric = m; return this; }

  reheat(a, force = false) {
    if (this.layoutLocked && !force) return this;
    const amt = a == null ? 0.8 : a;
    this.alpha = Math.max(this.alpha, amt);
    if (amt >= 0.5 && this.autoFit && !this.userAdjusted) this._autoFitPending = true;
    this.start(); return this;
  }

  setLayoutLocked(locked) {
    this.layoutLocked = Boolean(locked);
    if (this.layoutLocked) {
      this.alpha = 0;
      for (const n of this.nodes) { n.vx = 0; n.vy = 0; }
    }
    return this;
  }

  resetLayout(rootId = null) {
    this.layoutMode = "graph";
    this._computeRadialLayout(rootId || this.selected || this.radialRootId);
    this.alpha = 0;
    for (const n of this.nodes) { n.vx = 0; n.vy = 0; }
    this.layoutLocked = true;
    this._computeBounds();
    this.userAdjusted = false;
    this.zoomToFit(70);
    this._draw();
    return this;
  }

  centerRadial(id) {
    if (!id || !this.byId.has(id)) return this;
    this.select(id);
    return this.resetLayout(id);
  }

  zoomIn(factor = 1.25) {
    this.userAdjusted = true;
    const cx = (this.canvas.clientWidth || 800) / 2;
    const cy = (this.canvas.clientHeight || 600) / 2;
    const wx = (cx - this.tx) / this.scale;
    const wy = (cy - this.ty) / this.scale;
    this.scale = clamp(this.scale * factor, 0.12, 4.5);
    this.tx = cx - wx * this.scale;
    this.ty = cy - wy * this.scale;
    this._draw();
    return this;
  }

  zoomOut(factor = 1.25) {
    return this.zoomIn(1 / factor);
  }

  setLayoutMode(mode, rootId = null) {
    if (mode === "tree") {
      this.layoutMode = "tree"; this._computeTreeLayout(rootId);
      this.userAdjusted = false; this.alpha = 1;
      this.zoomToFit(60); this.start();
    } else {
      this.layoutMode = "graph";
      for (const n of this.nodes) n.collapsed = false;
      this.userAdjusted = false;
      if (!this.layoutLocked) this.reheat(0.85);
      this.zoomToFit(60);
    }
    return this;
  }

  _computeTreeLayout(preferredRootId) {
    if (!this.nodes || this.nodes.length === 0) return;
    let root = null;
    if (preferredRootId && this.byId.has(preferredRootId)) root = this.byId.get(preferredRootId);
    if (!root) root = this.nodes.find((n) => n.type === "person" && /imran\s*sheikh/i.test(n.label));
    if (!root) {
      const people = this.nodes.filter((n) => n.type === "person");
      if (people.length > 0) { people.sort((a, b) => this.nodeScore(b) - this.nodeScore(a)); root = people[0]; }
    }
    if (!root) root = this.nodes.slice().sort((a, b) => this.nodeScore(b) - this.nodeScore(a))[0];
    if (!root) return;
    this.treeRootId = root.id;
    const relPriority = { DIRECTS: 1, OWNS: 2, CONTROLS: 3, USES: 4, MEMBER_OF: 5, CO_ACCUSED: 6, TRANSACTED: 7, CALLED: 8, SMS: 9, ASSOCIATED: 10 };
    const visited = new Set([root.id]), depthMap = new Map([[root.id, 0]]);
    const parentMap = new Map(), childrenMap = new Map();
    for (const n of this.nodes) childrenMap.set(n.id, []);
    const queue = [root.id];
    while (queue.length > 0) {
      const u = queue.shift(), uDepth = depthMap.get(u);
      const edges = (this.adj.get(u) || []).slice();
      edges.sort((e1, e2) => { const p1 = relPriority[e1.type] || 50, p2 = relPriority[e2.type] || 50; return p1 !== p2 ? p1 - p2 : (e2.weight || 1) - (e1.weight || 1); });
      for (const e of edges) {
        const v = e.source === u ? e.target : e.source;
        if (!visited.has(v) && this.byId.has(v)) {
          visited.add(v); depthMap.set(v, uDepth + 1);
          parentMap.set(v, u); childrenMap.get(u).push(v); queue.push(v);
        }
      }
    }
    for (const n of this.nodes) {
      if (!visited.has(n.id)) {
        visited.add(n.id); depthMap.set(n.id, 2);
        parentMap.set(n.id, root.id); childrenMap.get(root.id).push(n.id);
      }
    }
    for (const n of this.nodes) n.collapsed = false;
    const markDescendantsCollapsed = (pid) => {
      const ch = childrenMap.get(pid) || [];
      for (const cid of ch) { const cn = this.byId.get(cid); if (cn) cn.collapsed = true; markDescendantsCollapsed(cid); }
    };
    for (const pid of this.collapsedBranches) markDescendantsCollapsed(pid);
    const levels = new Map();
    for (const n of this.nodes) {
      const d = depthMap.get(n.id) || 0; let list = levels.get(d);
      if (!list) levels.set(d, (list = [])); list.push(n);
    }
    const depthY = (d) => -280 + d * 165;
    root.targetX = 0; root.targetY = depthY(0);
    const depthKeys = [...levels.keys()].sort((a, b) => a - b);
    for (const d of depthKeys) {
      if (d === 0) continue;
      const list = levels.get(d) || [];
      list.sort((a, b) => {
        const pa = parentMap.get(a.id), pb = parentMap.get(b.id);
        if (pa !== pb) {
          const paNode = this.byId.get(pa), pbNode = this.byId.get(pb);
          return (paNode ? (paNode.targetX || 0) : 0) - (pbNode ? (pbNode.targetX || 0) : 0);
        }
        return (this.nodeScore(b) || 0) - (this.nodeScore(a) || 0);
      });
      const visList = list.filter((n) => !n.collapsed), count = visList.length;
      if (count === 1) {
        const pnode = this.byId.get(parentMap.get(visList[0].id));
        visList[0].targetX = pnode ? pnode.targetX : 0; visList[0].targetY = depthY(d);
      } else if (count > 1) {
        const spacing = Math.max(85, Math.min(185, 1600 / count)), totalW = (count - 1) * spacing;
        visList.forEach((n, idx) => { n.targetX = -totalW / 2 + idx * spacing; n.targetY = depthY(d); });
      }
    }
    for (const n of this.nodes) {
      if (n.collapsed) {
        let p = this.byId.get(parentMap.get(n.id));
        while (p && p.collapsed) p = this.byId.get(parentMap.get(p.id));
        n.targetX = p ? p.targetX : 0; n.targetY = p ? p.targetY : 0;
      }
    }
    this.treeHierarchy = { rootId: root.id, depthMap, parentMap, childrenMap, levels };
  }

  _commOf(n) {
    if (n.community != null) return n.community;
    const m = this.metrics && this.metrics.get(n.id);
    return m && m.community != null ? m.community : -1;
  }

  nodeScore(n) {
    if (!this.metrics) return 0;
    const m = this.metrics.get(n.id); if (!m) return 0;
    if (this.sizeMetric === "degree") return m.degree / 20;
    if (this.sizeMetric === "betweenness") return m.bcNorm;
    if (this.sizeMetric === "core") return m.core / 8;
    return m.prNorm;
  }

  nodeColor(n) {
    if (this.mode === "community") return communityColor(this.metrics && this.metrics.get(n.id) ? this.metrics.get(n.id).community : null);
    if (this.mode === "risk") { const t = (n.props && n.props.riskTier) || "D"; return riskColor(t); }
    if (this.mode === "centrality") return centralityColor(clamp(this.nodeScore(n), 0, 1));
    if (this.mode === "verified") return n.confidence >= 0.95 ? pal().verified.ok : pal().verified.low;
    return nodeColor(n.type);
  }

  nodeRadius(n) {
    if (this.selected && n.id === this.selected) return n.type === "person" ? 35 : 30;
    if (this.radialRootId && n.id === this.radialRootId) return 33;
    const base = { person: 28, org: 22, account: 22, event: 22, money: 20, location: 19, phone: 19, vehicle: 19, document: 19 }[n.type] || 19;
    const bonus = n.type === "person" ? 4 : 3;
    return base + bonus * Math.sqrt(clamp(this.nodeScore(n), 0, 1));
  }

  visualRadius(n) {
    const r = this.nodeRadius(n);
    if (this.scale >= 1) return r;
    return r / Math.pow(Math.max(0.25, this.scale), 0.55);
  }

  focus(id, hops = 2) {
    const node = this.byId.get(id); if (!node) return;
    this.selected = id; this.highlight = new Set([id]);
    let frontier = [id];
    for (let d = 0; d < hops; d++) {
      const next = [];
      for (const cur of frontier) {
        for (const e of this.adj.get(cur) || []) {
          const o = e.source === cur ? e.target : e.source;
          if (!this.highlight.has(o)) { this.highlight.add(o); next.push(o); }
        }
      }
      frontier = next;
    }
    this.panTo(id); this.emit("select", { id, hops });
  }

  select(id, opts = {}) {
    this.selected = id; this.highlight = new Set();
    if (id) {
      this.highlight.add(id);
      for (const e of this.adj.get(id) || []) this.highlight.add(e.source === id ? e.target : e.source);
    }
    if (opts.center) this.panTo(id);
    this.emit("select", { id }); return this;
  }

  setSearch(q) {
    this.searchHits = new Set();
    if (!q || q.length < 2) return;
    const lq = q.toLowerCase();
    for (const n of this.nodes) {
      if (n.label.toLowerCase().includes(lq) || [...n.aliases].some((a) => a.toLowerCase().includes(lq))) this.searchHits.add(n.id);
    }
  }

  setPath(pathIds) { this.pathNodes = pathIds ? new Set(pathIds) : null; }

  panTo(id) {
    const n = this.byId.get(id); if (!n) return;
    this.tx = this.canvas.clientWidth / 2 - n.x * this.scale;
    this.ty = this.canvas.clientHeight / 2 - n.y * this.scale;
  }

  zoomToFit(padding = 60) {
    const isTree = this.layoutMode === "tree";
    const nodes = this.nodes.filter((n) => {
      if (isTree && n.collapsed) return false;
      const x = isTree && n.targetX != null ? n.targetX : n.x;
      const y = isTree && n.targetY != null ? n.targetY : n.y;
      return isFinite(x) && isFinite(y);
    });
    if (!nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      const x = isTree && n.targetX != null ? n.targetX : n.x;
      const y = isTree && n.targetY != null ? n.targetY : n.y;
      const r = this.nodeRadius(n) + 12;
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
      minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    }
    const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600;
    const s = Math.min((w - padding * 2) / Math.max(1, maxX - minX), (h - padding * 2) / Math.max(1, maxY - minY));
    this.scale = clamp(s, 0.38, 1.8);
    this.tx = w / 2 - ((minX + maxX) / 2) * this.scale;
    this.ty = h / 2 - ((minY + maxY) / 2) * this.scale;
  }

  _computeBounds() {
    let max = 100;
    for (const n of this.nodes) max = Math.max(max, Math.abs(n.x || 0), Math.abs(n.y || 0));
    this.bound = max * 1.45;
  }

  start() {
    if (this.animating) return;
    this.animating = true; this._lastFrame = performance.now();
    const loop = (t) => {
      if (!this.animating) return;
      this._raf = requestAnimationFrame(loop);
      const dt = Math.min(64, t - this._lastFrame); this._lastFrame = t;
      this._fpsAcc.push(dt);
      if (this._fpsAcc.length > 30) this._fpsAcc.shift();
      const avg = this._fpsAcc.reduce((a, b) => a + b, 0) / this._fpsAcc.length;
      this.fps = 1000 / Math.max(1, avg);
      if (this.adaptQuality && this.fps > 0) {
        if (this.fps < 40) this.theta = Math.min(2.6, (this.theta || 1.1) + 0.06);
        else if (this.fps > 56 && this.theta > 1.1) this.theta = Math.max(1.1, this.theta - 0.04);
      }
      const active = (!this.layoutLocked && this.alpha > 0.004) || (this.layoutMode === "tree" && this.alpha > 0.004);
      if (active) this._step(dt);
      else if (this._autoFitPending && !this.userAdjusted && this.canvas.clientWidth > 0) {
        this._autoFitPending = false; this._resize(); this.zoomToFit(60);
      }
      this._draw();
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() { this.animating = false; cancelAnimationFrame(this._raf); }

  _step(dt) {
    const n = this.nodes.length; if (!n) return;

    if (this.layoutMode === "tree") {
      let anyMoving = false;
      for (const node of this.nodes) {
        if (this.dragging === node.id) continue;
        if (!isFinite(node.x)) node.x = node.targetX || 0;
        if (!isFinite(node.y)) node.y = node.targetY || 0;
        if (node.targetX != null && node.targetY != null) {
          const dx = node.targetX - node.x, dy = node.targetY - node.y;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) { node.x += dx * 0.22; node.y += dy * 0.22; anyMoving = true; }
          else { node.x = node.targetX; node.y = node.targetY; }
          node.vx = 0; node.vy = 0;
        }
      }
      if (anyMoving) this.alpha = Math.max(this.alpha, 0.2);
      else { this.alpha *= 0.94; if (this.alpha < 0.002) this.alpha = 0; }
      return;
    }

    if (this.layoutLocked) {
      this.alpha = 0;
      return;
    }

    const root = new Quad(0, 0, Math.max(200, this.bound || 400) * 2.5);
    for (const node of this.nodes) {
      if (!isFinite(node.x) || !isFinite(node.y)) { node.x = 0; node.y = 0; }
      root.insert(node, 0);
    }
    root.accumulate();
    const theta = this.theta || (n > 600 ? 1.1 : 0.85);
    const out = { x: 0, y: 0 }, rep = this.repulsion * (0.55 + this.alpha);
    for (const node of this.nodes) {
      out.x = 0; out.y = 0;
      root.apply(node, theta, rep, out, this.commRepulsion);
      node.fx = out.x; node.fy = out.y;
    }
    const sl = this.springLength, ss = this.springStrength;
    for (const e of this.edges) {
      const a = this.byId.get(e.source), b = this.byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.001;
      const sameComm = a._cluster === b._cluster;
      const targetLen = sameComm ? sl : sl * 1.85;
      const stiffness = sameComm ? ss : ss * 0.45;
      const diff = d - targetLen, f = diff * stiffness * Math.min(1.5, Math.log1p(e.weight || 1));
      const ux = dx / d, uy = dy / d;
      a.fx += ux * f; a.fy += uy * f; b.fx -= ux * f; b.fy -= uy * f;
    }
    if (this.slots && this.slotStrength > 0) {
      const sstr = this.slotStrength * (0.45 + this.alpha);
      for (const node of this.nodes) {
        const s = this.slots.get(this._clusterOf(node)); if (!s) continue;
        const f = sstr * (s.str || 1);
        node.fx += (s.x - node.x) * f; node.fy += (s.y - node.y) * f;
      }
    }
    const grav = this.gravity * this.alpha;
    for (const node of this.nodes) {
      node.fx -= node.x * grav * 0.02; node.fy -= node.y * grav * 0.02;
      node.fx -= node.vx * 0.44; node.fy -= node.vy * 0.44;
      node.vx = (node.vx + node.fx * 0.0016) * 0.85;
      node.vy = (node.vy + node.fy * 0.0016) * 0.85;
      const sp = Math.hypot(node.vx, node.vy), maxSp = 12 + 30 * this.alpha;
      if (sp > maxSp) { node.vx = (node.vx / sp) * maxSp; node.vy = (node.vy / sp) * maxSp; }
      if (this.dragging === node.id) { node.vx = 0; node.vy = 0; continue; }
      node.x += node.vx; node.y += node.vy;
    }
    this._relaxOverlaps();
    this.alpha *= 0.985;
    if (this.alpha < 0.004) this.alpha = 0;
  }

  _relaxOverlaps(strength = 0.55) {
    const n = this.nodes.length; if (n > 750) return;
    const reach = 420;
    let moved = false;
    for (let i = 0; i < n; i++) {
      const a = this.nodes[i], ra = this._collisionRadius(a);
      for (let j = i + 1; j < n; j++) {
        const b = this.nodes[j];
        const dx = b.x - a.x; if (dx > reach || dx < -reach) continue;
        const dy = b.y - a.y; if (dy > reach || dy < -reach) continue;
        const min = ra + this._collisionRadius(b), d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.001, push = (min - d) * strength;
        const ux = (dx / d) * push, uy = (dy / d) * push;
        a.x -= ux; a.y -= uy; b.x += ux; b.y += uy;
        moved = true;
      }
    }
    return moved;
  }

  _resolveAllOverlaps(maxPasses = 28) {
    for (let p = 0; p < maxPasses; p++) {
      if (!this._relaxOverlaps(0.58)) break;
    }
  }

  _resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr; this.width = w; this.height = h;
  }

  // ─── MASTER DRAW LOOP ────────────────────────────────────────────────────
  _draw() {
    const ctx = this.ctx;
    const dpr = this.dpr || 1;
    const p = pal();
    const isLight = p.name === "light";
    const showArrows = this.scale > 0.42;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // ── Background: dark teal / deep navy radial gradient ───────────────────
    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5, this.height * 0.45, Math.min(this.width, this.height) * 0.05,
      this.width * 0.5, this.height * 0.5, Math.max(this.width, this.height) * 0.78
    );
    bgGrad.addColorStop(0, "#104552");
    bgGrad.addColorStop(0.55, "#082933");
    bgGrad.addColorStop(1, "#04151b");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.save();
    ctx.translate(this.tx, this.ty);
    ctx.scale(this.scale, this.scale);

    const sel = this.selected, hov = this.hovered, hl = this.highlight, pathN = this.pathNodes;
    const isInteractive = sel != null || hov != null;
    const activeTarget = hov || sel;

    const activeNeighbors = new Set();
    if (activeTarget) {
      activeNeighbors.add(activeTarget);
      for (const edge of this.adj.get(activeTarget) || []) {
        activeNeighbors.add(edge.source === activeTarget ? edge.target : edge.source);
      }
    }
    const dim = isInteractive && activeNeighbors.size > 1;

    // ─────────────────────────────────────────────────────────────────────────
    // 1. COMMUNITY CLUSTER HALOS
    // ─────────────────────────────────────────────────────────────────────────
    if (this.showHulls && this.layoutMode !== "tree" && this.nodes.length > 0) {
      this._drawClusterHalos(ctx, p, isLight, dim, activeNeighbors);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. EDGES
    // ─────────────────────────────────────────────────────────────────────────
    this._drawEdges(ctx, p, isLight, dim, activeTarget, activeNeighbors, pathN, showArrows);

    // ─────────────────────────────────────────────────────────────────────────
    // 3. NODES
    // ─────────────────────────────────────────────────────────────────────────
    this._drawNodes(ctx, p, isLight, dim, sel, hov, hl, activeNeighbors, pathN);

    // ─────────────────────────────────────────────────────────────────────────
    // 4. LABELS
    // ─────────────────────────────────────────────────────────────────────────
    if (this.showLabels && this.width > 120) {
      this._drawLabels(ctx, p, isLight, dim, sel, hov, hl, activeNeighbors, pathN);
    }

    ctx.restore();

    // ─────────────────────────────────────────────────────────────────────────
    // 5. MINIMAP
    // ─────────────────────────────────────────────────────────────────────────
    if (this.showMinimap && this.nodes.length > 0 && this.width > 360 && this.height > 240) {
      this._drawMinimap(ctx, p, isLight);
    }
  }

  // ── Subtle dotted world-map backdrop (matching IMAGE 2) ──────────────────
  _drawWorldMapDots(ctx) {
    // Simplified normalized continent boxes [xMin, yMin, xMax, yMax] for subtle dot-matrix texture
    const blobs = [
      [0.12, 0.22, 0.28, 0.46], // N. America
      [0.24, 0.50, 0.34, 0.78], // S. America
      [0.44, 0.20, 0.58, 0.38], // Europe
      [0.45, 0.40, 0.59, 0.74], // Africa
      [0.58, 0.20, 0.84, 0.54], // Asia
      [0.74, 0.60, 0.86, 0.76], // Oceania
    ];
    const step = 13;
    ctx.save();
    ctx.fillStyle = "rgba(96, 165, 250, 0.13)";
    for (const [x0, y0, x1, y1] of blobs) {
      const sx = Math.floor(x0 * this.width), ex = Math.floor(x1 * this.width);
      const sy = Math.floor(y0 * this.height), ey = Math.floor(y1 * this.height);
      const cx = (sx + ex) / 2, cy = (sy + ey) / 2;
      const rx = (ex - sx) / 2, ry = (ey - sy) / 2;
      for (let x = sx; x <= ex; x += step) {
        for (let y = sy; y <= ey; y += step) {
          const nx = (x - cx) / rx, ny = (y - cy) / ry;
          if (nx * nx + ny * ny <= 1.0) {
            ctx.fillRect(x, y, 2, 2);
          }
        }
      }
    }
    ctx.restore();
  }

  // ── Subtle dot grid for depth ───────────────────────────────────────────
  _drawGridDots(ctx) {
    const gridSz = 42 * this.scale;
    if (gridSz < 14) return;
    const offX = ((this.tx % gridSz) + gridSz) % gridSz;
    const offY = ((this.ty % gridSz) + gridSz) % gridSz;
    ctx.fillStyle = "rgba(90,148,207,0.055)";
    for (let x = offX; x < this.width; x += gridSz) {
      for (let y = offY; y < this.height; y += gridSz) {
        ctx.beginPath();
        ctx.arc(x, y, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // ── Community halos ──────────────────────────────────────────────────────
  _drawClusterHalos(ctx, p, isLight, dim, activeNeighbors) {
    const commMap = new Map();
    for (const n of this.nodes) {
      const c = this._clusterOf(n); if (c == null || c < 0) continue;
      let list = commMap.get(c); if (!list) commMap.set(c, (list = [])); list.push(n);
    }
    ctx.save();
    for (const [c, members] of commMap.entries()) {
      if (!members.length) continue;
      const color = communityColor(c);

      if (members.length === 1) {
        const m = members[0], r = this.nodeRadius(m) + 34;
        ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        ctx.globalAlpha = 0.06; ctx.fillStyle = color; ctx.fill();
        ctx.globalAlpha = 0.28; ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([4, 5]); ctx.stroke();
      } else if (members.length === 2) {
        const a = members[0], b = members[1];
        const r = Math.max(this.nodeRadius(a), this.nodeRadius(b)) + 34;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const nx = (-dy / d) * r, ny = (dx / d) * r;
        ctx.beginPath();
        ctx.moveTo(a.x + nx, a.y + ny);
        ctx.lineTo(b.x + nx, b.y + ny);
        ctx.arc(b.x, b.y, r, Math.atan2(ny, nx), Math.atan2(-ny, -nx));
        ctx.lineTo(a.x - nx, a.y - ny);
        ctx.arc(a.x, a.y, r, Math.atan2(-ny, -nx), Math.atan2(ny, nx));
        ctx.closePath();
        ctx.globalAlpha = 0.06; ctx.fillStyle = color; ctx.fill();
        ctx.globalAlpha = 0.28; ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([4, 5]); ctx.stroke();
      } else {
        const hull = convexHull(members), expanded = expandPolygon(hull, 38);
        ctx.beginPath();
        const en = expanded.length;
        for (let i = 0; i < en; i++) {
          const curr = expanded[i], next = expanded[(i + 1) % en];
          const mx = (curr.x + next.x) / 2, my = (curr.y + next.y) / 2;
          if (i === 0) ctx.moveTo(mx, my);
          else ctx.quadraticCurveTo(curr.x, curr.y, mx, my);
        }
        ctx.closePath();
        ctx.globalAlpha = 0.025; ctx.fillStyle = color; ctx.fill();
        ctx.globalAlpha = 0.2; ctx.strokeStyle = color; ctx.lineWidth = 1.0; ctx.setLineDash([4, 6]); ctx.stroke();

        // Cluster label pill
        if (this.scale > 0.4 && hull.length) {
          let topNode = hull[0];
          for (const pt of hull) if (pt.y < topNode.y) topNode = pt;
          const badgeText = `CLUSTER ${c}  ·  ${members.length}`;
          const bw = badgeText.length * 5.2 + 14, bx = topNode.x - bw / 2, by = topNode.y - 44;
          ctx.setLineDash([]);
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = "rgba(8,17,31,0.88)";
          ctx.strokeStyle = withAlpha(color, 0.55); ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(bx, by, bw, 16, 8) : ctx.rect(bx, by, bw, 16);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = "#cbd5e1";
          ctx.font = "600 7.5px ui-monospace, Menlo, Consolas, monospace";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(badgeText, topNode.x, by + 8);
        }
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // ── Edges ────────────────────────────────────────────────────────────────
  _drawEdges(ctx, p, isLight, dim, activeTarget, activeNeighbors, pathN, showArrows) {
    const isTree = this.layoutMode === "tree";

    // Tree parent-child connectors
    if (isTree && this.treeHierarchy) {
      const pmap = this.treeHierarchy.parentMap;
      ctx.save();
      for (const n of this.nodes) {
        if (n.collapsed) continue;
        const pid = pmap.get(n.id); if (!pid) continue;
        const parent = this.byId.get(pid); if (!parent || parent.collapsed) continue;
        const pr = this.nodeRadius(parent), cr = this.nodeRadius(n);
        const px = parent.x, py = parent.y + pr, cx = n.x, cy = n.y - cr;
        const incident = activeTarget != null && (n.id === activeTarget || pid === activeTarget);
        const alpha = dim ? (incident ? 0.95 : 0.1) : (incident ? 0.95 : 0.35);
        ctx.strokeStyle = incident
          ? (isLight ? "#2b5c8f" : "#74a8e0")
          : (isLight ? "rgba(43,92,143,0.28)" : "rgba(90,148,207,0.32)");
        ctx.lineWidth = incident ? 2.2 : 1.2;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(px, py);
        const midY = (py + cy) / 2;
        ctx.bezierCurveTo(px, midY, cx, midY, cx, cy);
        ctx.stroke();
        if (showArrows) {
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.moveTo(cx, cy); ctx.lineTo(cx - 3.6, cy - 5.5); ctx.lineTo(cx + 3.6, cy - 5.5);
          ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
    }

    ctx.lineCap = "round";
    const ebatch = new Map(), abatch = new Map(), badgesToDraw = [];
    const seenPairs = new Set();

    for (const e of this.edges) {
      const a = this.byId.get(e.source), b = this.byId.get(e.target);
      if (!a || !b) continue;
      const incidentToActive = activeTarget != null && (e.source === activeTarget || e.target === activeTarget);
      const isEdgeHov = this.hoveredEdge === e;
      const onPath = pathN && pathN.has(e.source) && pathN.has(e.target);
      if (isTree && !incidentToActive && !onPath) continue;

      // Visually deduplicate parallel edges between the same pair unless active/hovered/onPath
      const pairKey = e.source < e.target ? e.source + "|" + e.target : e.target + "|" + e.source;
      if (!incidentToActive && !isEdgeHov && !onPath) {
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
      }

      let alpha = 0.3;
      if (!incidentToActive && !onPath && !isEdgeHov && this._clusterOf(a) !== this._clusterOf(b)) alpha = 0.18;
      if (dim && !incidentToActive && !isEdgeHov) alpha = 0.08;
      if (incidentToActive || isEdgeHov) alpha = 0.94;
      if (onPath) alpha = 1.0;

      // Reference style: thin subtle white connecting lines behind nodes
      const color = onPath ? "#ffffff" : (incidentToActive || isEdgeHov) ? "#ffffff" : "rgba(255, 255, 255, 0.78)";
      const baseW = 0.85 / Math.max(0.85, Math.sqrt(this.scale));
      const lw = onPath ? 2.4 : (incidentToActive || isEdgeHov) ? 1.9 : baseW;

      const qa = Math.round(alpha * 20) / 20, qw = Math.round(lw * 2) / 2;
      const key = color + "|" + qa + "|" + qw;
      let bat = ebatch.get(key);
      if (!bat) ebatch.set(key, (bat = { color, alpha: qa, lw: qw, dashed: false, pts: [] }));

      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const cx = mx, cy = my;
      bat.pts.push(a.x, a.y, cx, cy, b.x, b.y);

      // Small subtle directional arrow ONLY on hovered edge or active path
      if (showArrows && (onPath || isEdgeHov) && (e.directed || e.type === "TRANSACTED" || e.type === "DIRECTS" || e.type === "CALLED")) {
        const t = 0.72;
        const px = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x;
        const py = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const acol = "#ffffff";
        let ab = abatch.get(acol);
        if (!ab) abatch.set(acol, (ab = { color: acol, alpha: 0.92, tris: [] }));
        ab.tris.push(px, py, ang);
      }

      // Show relationship label ONLY when hovering over an individual connecting line
      if (isEdgeHov && this.scale > 0.35) {
        const t = 0.5;
        const bx = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x;
        const by = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y;
        let label = e.type;
        if (e.type === "TRANSACTED" && e.weight) {
          const w = e.weight;
          label = `TRANSACTED ₹${w >= 1e7 ? (w / 1e7).toFixed(1) + "Cr" : w >= 1e5 ? (w / 1e5).toFixed(1) + "L" : w.toLocaleString("en-IN")}`;
        } else if (e.type === "CALLED" && e.count > 1) {
          label = `CALLED (×${e.count})`;
        }
        badgesToDraw.push({ x: bx, y: by, text: label, color: edgeColor(e.type), priority: 2 });
      }
    }

    // Draw edge batches
    for (const bat of ebatch.values()) {
      ctx.strokeStyle = bat.color; ctx.globalAlpha = bat.alpha; ctx.lineWidth = bat.lw;
      if (bat.dashed) ctx.setLineDash([5, 5]); else ctx.setLineDash([]);
      const pts = bat.pts; ctx.beginPath();
      for (let i = 0; i < pts.length; i += 6) {
        ctx.moveTo(pts[i], pts[i + 1]);
        ctx.quadraticCurveTo(pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Arrow heads
    for (const ab of abatch.values()) {
      ctx.fillStyle = ab.color; ctx.globalAlpha = ab.alpha;
      const t = ab.tris; ctx.beginPath();
      for (let i = 0; i < t.length; i += 3) {
        const px = t[i], py = t[i + 1], c = Math.cos(t[i + 2]), s = Math.sin(t[i + 2]);
        ctx.moveTo(px + 5.5 * c, py + 5.5 * s);
        ctx.lineTo(px - 3.8 * c - 3.4 * s, py - 3.8 * s + 3.4 * c);
        ctx.lineTo(px - 3.8 * c + 3.4 * s, py - 3.8 * s - 3.4 * c);
        ctx.closePath();
      }
      ctx.fill();
    }

    // Edge label badges (collision-checked, max 6 for selection, always show hovered edge)
    ctx.globalAlpha = 1;
    badgesToDraw.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    const placedBadges = [];
    let drawnBadges = 0;
    for (const b of badgesToDraw) {
      if (b.priority < 2 && drawnBadges >= 6) continue;
      const text = b.text, tw = text.length * 5.8 + 14, th = 17;
      const bx0 = b.x - tw / 2, by0 = b.y - th / 2;
      // Avoid overlapping other badges or nearby nodes
      let clash = false;
      for (const pb of placedBadges) {
        if (bx0 < pb[0] + pb[2] + 4 && bx0 + tw + 4 > pb[0] && by0 < pb[1] + pb[3] + 4 && by0 + th + 4 > pb[1]) {
          clash = true; break;
        }
      }
      if (!clash && b.priority < 2) {
        for (const n of this.nodes) {
          if (this.layoutMode === "tree" && n.collapsed) continue;
          const nr = this.nodeRadius(n) + 8;
          if (bx0 < n.x + nr && bx0 + tw > n.x - nr && by0 < n.y + nr && by0 + th > n.y - nr) {
            clash = true; break;
          }
        }
      }
      if (clash && b.priority < 2) continue;
      placedBadges.push([bx0, by0, tw, th]);
      drawnBadges++;
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = "rgba(255,255,255,0.96)";
      ctx.strokeStyle = b.color; ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx0, by0, tw, th, 8.5) : ctx.rect(bx0, by0, tw, th);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = b.color;
      ctx.font = "bold 8.5px ui-monospace, Menlo, Consolas, monospace";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(text, b.x, b.y); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // ── Nodes ────────────────────────────────────────────────────────────────
  _drawNodes(ctx, p, isLight, dim, sel, hov, hl, activeNeighbors, pathN) {
    const isTree = this.layoutMode === "tree";
    const sorted = this.nodes.slice().sort((a, b) => this.nodeRadius(a) - this.nodeRadius(b));
    const TAU = Math.PI * 2;

    for (const n of sorted) {
      if (isTree && n.collapsed) continue;
      const r = this.visualRadius(n);
      const inSel = sel === n.id;
      const inHov = hov === n.id;
      const inHl = hl.has(n.id);
      const isNeighbor = activeNeighbors.has(n.id);
      const isHit = this.searchHits.has(n.id);
      const isOnPath = pathN && pathN.has(n.id);
      const dimmed = dim && !isNeighbor;
      const MINIMAL_COLORS = {
        person: "#f97316",
        account: "#eab308",
        org: "#22c55e",
        event: "#a855f7",
        location: "#3b82f6",
        vehicle: "#06b6d4",
        phone: "#14b8a6",
        document: "#8b5cf6",
        money: "#f59e0b",
      };
      const color = this.mode === "type" ? (MINIMAL_COLORS[n.type] || this.nodeColor(n)) : this.nodeColor(n);
      const isRoot = this.radialRootId && n.id === this.radialRootId;
      const alpha = dimmed ? 0.16 : 1.0;

      ctx.save();
      ctx.globalAlpha = alpha;

      // ── Subtle selection / neighbor outer ring ───────────────────────────
      if (!dimmed && inSel) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 5.5, 0, TAU);
        ctx.stroke();
      } else if (!dimmed && inHl && !inSel && isNeighbor) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 4, 0, TAU);
        ctx.stroke();
      }

      // ── Reference style: vibrant colored circle + prominent white outer border ──
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, TAU);
      ctx.fill();

      ctx.strokeStyle = isHit ? "#fde047" : "#ffffff";
      ctx.lineWidth = 3 / Math.max(0.4, this.scale);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, TAU);
      ctx.stroke();

      // ── Path highlight ring ──────────────────────────────────────────────
      if (isOnPath) {
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 5, 0, TAU);
        ctx.stroke();
      }

      // ── Crisp white entity-type vector icon inside node ──────────────────
      if (r * this.scale >= 7.5) {
        const iconSize = r * 0.92;
        ctx.globalAlpha = dimmed ? 0.16 : 0.96;
        drawNodeIcon(ctx, n.type, n.x, n.y, iconSize, "#ffffff");
        ctx.globalAlpha = dimmed ? 0.16 : 1;
      }

      // ── Tree: root crown badge ───────────────────────────────────────────
      if (isTree && n.id === this.treeRootId) {
        const rx = n.x, ry = n.y - r - 20;
        const badgeText = `★ TARGET: ${n.label.toUpperCase()}`;
        const tw = badgeText.length * 6.2 + 16;
        ctx.save();
        ctx.fillStyle = isLight ? "rgba(43,92,143,0.94)" : "rgba(14,22,36,0.94)";
        ctx.strokeStyle = isLight ? "#2b5c8f" : "#74a8e0"; ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(rx - tw / 2, ry - 10, tw, 20, 10) : ctx.rect(rx - tw / 2, ry - 10, tw, 20);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px ui-monospace, Menlo, Consolas, monospace";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(badgeText, rx, ry); ctx.restore();
      }

      // ── Tree: expand/collapse badge ──────────────────────────────────────
      if (isTree && this.treeHierarchy) {
        const children = this.treeHierarchy.childrenMap.get(n.id);
        if (children && children.length > 0) {
          const isCollapsed = this.collapsedBranches.has(n.id);
          const indY = n.y + r + 7;
          ctx.save();
          ctx.fillStyle = isCollapsed ? "#c97a3e" : (isLight ? "#2b5c8f" : "#4a7ebb");
          ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(n.x, indY, 6.5, 0, TAU);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 9px sans-serif";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(isCollapsed ? "+" : "−", n.x, indY);
          ctx.restore();
        }
      }

      ctx.restore();
    }
    ctx.restore && ctx.restore();
  }

  // ── Labels ───────────────────────────────────────────────────────────────
  _drawLabels(ctx, p, isLight, dim, sel, hov, hl, activeNeighbors, pathN) {
    const zoom = this.scale;
    const isTree = this.layoutMode === "tree";
    const sorted = this.nodes.slice().sort((a, b) => this.nodeRadius(a) - this.nodeRadius(b));
    const maxLabels = zoom > 1.1 ? 220 : zoom > 0.55 ? 110 : 40;
    const labelThreshold = zoom > 1.1 ? 2.5 : zoom > 0.55 ? 4.5 : 7.0;
    const perCap = maxLabels <= 45 ? 3 : maxLabels <= 120 ? 12 : 999;
    const perCl = new Map(), candidates = [];

    // Collect screen-space bounding boxes of all visible nodes so labels never cover nodes
    const nodeBoxes = [];
    for (const n of this.nodes) {
      if (isTree && n.collapsed) continue;
      const nr = this.visualRadius(n) * zoom;
      const nx = n.x * zoom + this.tx, ny = n.y * zoom + this.ty;
      if (nx < -80 || nx > this.width + 80 || ny < -80 || ny > this.height + 80) continue;
      nodeBoxes.push([nx - nr - 4, ny - nr - 4, nr * 2 + 8, nr * 2 + 8, n.id]);
    }

    const priorityOf = (n) => {
      if (this.hovered === n.id || sel === n.id) return 4;
      if (this.searchHits.has(n.id) || (pathN && pathN.has(n.id))) return 3;
      if (hl.has(n.id)) return 2;
      return 1;
    };

    for (let i = sorted.length - 1; i >= 0; i--) {
      const n = sorted[i];
      if (isTree && n.collapsed) continue;
      const r = this.nodeRadius(n);
      const prio = priorityOf(n);
      const must = prio >= 2;
      if (!must) {
        if (r < labelThreshold || candidates.length >= maxLabels) continue;
        if (dim && !activeNeighbors.has(n.id)) continue;
        const c = this._clusterOf(n);
        if ((perCl.get(c) || 0) >= perCap) continue;
        perCl.set(c, (perCl.get(c) || 0) + 1);
      }
      candidates.push([n, r, prio]);
    }
    candidates.sort((a, b) => b[2] - a[2] || this.nodeRadius(b[0]) - this.nodeRadius(a[0]));

    ctx.font = "500 10.5px 'Inter', ui-monospace, Menlo, Consolas, monospace";
    const placed = [], lh = 13, gap = 5, padX = 5, padY = 3;
    let drawn = 0;

    const overlapsBox = (ax, ay, aw, ah, bx, by, bw, bh) =>
      ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;

    for (const [n, r, prio] of candidates) {
      if (prio === 1 && drawn >= maxLabels) continue;
      const fullLabel = n.label || "";
      const label = fullLabel.length > 22 ? fullLabel.slice(0, 20) + "…" : fullLabel;
      const w = ctx.measureText(label).width;
      const bw = w + padX * 2, bh = lh + padY * 2;
      const nx = n.x * zoom + this.tx, ny = n.y * zoom + this.ty, nr = this.visualRadius(n) * zoom;
      if (nx < -w - 20 || nx > this.width + w + 20 || ny < -30 || ny > this.height + 30) continue;

      // Try 4 placements around the node: Bottom, Top, Right, Left
      const positions = [
        { x0: nx - w / 2 - padX, y0: ny + nr + gap - padY, tx: nx, ty: ny + nr + gap, align: "center" },
        { x0: nx - w / 2 - padX, y0: ny - nr - gap - lh - padY, tx: nx, ty: ny - nr - gap - lh, align: "center" },
        { x0: nx + nr + gap - padX, y0: ny - lh / 2 - padY, tx: nx + nr + gap, ty: ny - lh / 2, align: "left" },
        { x0: nx - nr - gap - w - padX, y0: ny - lh / 2 - padY, tx: nx - nr - gap - w, ty: ny - lh / 2, align: "left" },
      ];

      let chosen = null;
      for (const pos of positions) {
        let clash = false;
        for (const pt of placed) {
          if (overlapsBox(pos.x0, pos.y0, bw, bh, pt[0], pt[1], pt[2], pt[3])) { clash = true; break; }
        }
        if (!clash) {
          for (const nb of nodeBoxes) {
            if (nb[4] === n.id) continue;
            if (overlapsBox(pos.x0, pos.y0, bw, bh, nb[0], nb[1], nb[2], nb[3])) { clash = true; break; }
          }
        }
        if (!clash) { chosen = pos; break; }
      }

      // Only force-draw the actively hovered/selected node's own label if all 4 sides collide
      if (!chosen && prio >= 4) chosen = positions[0];
      if (!chosen) continue;

      placed.push([chosen.x0, chosen.y0, bw, bh]);
      if (prio === 1) drawn++;

      const isFocused = sel === n.id || this.hovered === n.id || this.searchHits.has(n.id);
      ctx.textAlign = chosen.align;
      ctx.textBaseline = "top";
      ctx.globalAlpha = prio >= 2 ? 1 : 0.94;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "rgba(4,21,27,0.94)";
      ctx.strokeText(label, chosen.tx, chosen.ty);
      ctx.fillStyle = isFocused
        ? "#ffffff"
        : dim && !activeNeighbors.has(n.id)
          ? "rgba(148,163,184,0.4)"
          : "#f1f5f9";
      ctx.fillText(label, chosen.tx, chosen.ty);
    }
    ctx.globalAlpha = 1; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  }

  // ── Minimap ───────────────────────────────────────────────────────────────
  _drawMinimap(ctx, p, isLight) {
    const mw = 170, mh = 110;
    const mx = this.width - mw - 14, my = this.height - mh - 14;
    this._minimapBounds = { x: mx, y: my, w: mw, h: mh };

    ctx.save();
    // Glassmorphism panel
    ctx.fillStyle = "rgba(6,26,33,0.88)";
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.lineWidth = 1;
    ctx.shadowColor = "rgba(0,0,0,0.3)";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(mx, my, mw, mh, 10) : ctx.rect(mx, my, mw, mh);
    ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = isLight ? "#4a5c73" : "#5a94cf";
    ctx.font = "bold 7.5px ui-monospace, Menlo, Consolas, monospace";
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("RADAR", mx + 10, my + 8);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of this.nodes) {
      if (this.layoutMode === "tree" && n.collapsed) continue;
      if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
    }
    const pad = 55, innerX = mx + 8, innerY = my + 20, innerW = mw - 16, innerH = mh - 28;
    const rangeX = Math.max(1, maxX - minX + pad * 2), rangeY = Math.max(1, maxY - minY + pad * 2);
    const mmScale = Math.min(innerW / rangeX, innerH / rangeY);
    const offX = innerX + innerW / 2 - ((minX + maxX) / 2) * mmScale;
    const offY = innerY + innerH / 2 - ((minY + maxY) / 2) * mmScale;

    ctx.save();
    ctx.beginPath();
    ctx.rect(innerX, innerY, innerW, innerH); ctx.clip();

    for (const e of this.edges) {
      const a = this.byId.get(e.source), b = this.byId.get(e.target);
      if (!a || !b) continue;
      ctx.strokeStyle = isLight ? "rgba(43,92,143,0.18)" : "rgba(90,148,207,0.14)";
      ctx.lineWidth = 0.6; ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(a.x * mmScale + offX, a.y * mmScale + offY);
      ctx.lineTo(b.x * mmScale + offX, b.y * mmScale + offY);
      ctx.stroke();
    }
    for (const n of this.nodes) {
      if (this.layoutMode === "tree" && n.collapsed) continue;
      const nx = n.x * mmScale + offX, ny = n.y * mmScale + offY;
      const isSel = n.id === this.selected;
      ctx.fillStyle = isSel ? "#ffffff" : this.nodeColor(n);
      ctx.globalAlpha = isSel ? 1 : 0.8;
      ctx.beginPath();
      ctx.arc(nx, ny, isSel ? 2.5 : 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Viewport rect
    const vx1 = (-this.tx / this.scale) * mmScale + offX;
    const vy1 = (-this.ty / this.scale) * mmScale + offY;
    const vx2 = ((this.width - this.tx) / this.scale) * mmScale + offX;
    const vy2 = ((this.height - this.ty) / this.scale) * mmScale + offY;
    ctx.strokeStyle = isLight ? "rgba(43,92,143,0.6)" : "rgba(116,168,224,0.6)";
    ctx.fillStyle = isLight ? "rgba(43,92,143,0.06)" : "rgba(90,148,207,0.07)";
    ctx.lineWidth = 1.2; ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.rect(clamp(vx1, innerX, innerX + innerW), clamp(vy1, innerY, innerY + innerH),
      clamp(vx2 - vx1, 0, innerW), clamp(vy2 - vy1, 0, innerH));
    ctx.fill(); ctx.stroke();

    ctx.restore();
  }

  // ── Minimap hit test ─────────────────────────────────────────────────────
  _isMinimapHit(cx, cy) {
    if (!this._minimapBounds || !this.showMinimap) return false;
    const { x, y, w, h } = this._minimapBounds;
    return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
  }

  _minimapToWorld(cx, cy) {
    if (!this._minimapBounds) return null;
    const { x, y, w, h } = this._minimapBounds;
    const innerX = x + 8, innerY = y + 20, innerW = w - 16, innerH = h - 28;
    const pad = 55;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of this.nodes) {
      if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
    }
    const rangeX = Math.max(1, maxX - minX + pad * 2), rangeY = Math.max(1, maxY - minY + pad * 2);
    const mmScale = Math.min(innerW / rangeX, innerH / rangeY);
    const offX = innerX + innerW / 2 - ((minX + maxX) / 2) * mmScale;
    const offY = innerY + innerH / 2 - ((minY + maxY) / 2) * mmScale;
    return { wx: (cx - offX) / mmScale, wy: (cy - offY) / mmScale };
  }

  hitTest(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    const lx = (cx - rect.left - this.tx) / this.scale;
    const ly = (cy - rect.top - this.ty) / this.scale;
    let best = null, bestD = Infinity;
    for (const n of this.nodes) {
      if (this.layoutMode === "tree" && n.collapsed) continue;
      const dx = n.x - lx, dy = n.y - ly, d = Math.hypot(dx, dy);
      const r = this.visualRadius(n) + 4 / Math.max(0.4, this.scale);
      if (d <= r && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }

  hitTestEdge(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    const lx = (cx - rect.left - this.tx) / this.scale;
    const ly = (cy - rect.top - this.ty) / this.scale;
    const thresh = 7 / Math.max(0.5, this.scale);
    let best = null, bestD = thresh;
    for (const e of this.edges) {
      const a = this.byId.get(e.source), b = this.byId.get(e.target);
      if (!a || !b) continue;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const curve = clamp(d * 0.06, 0, 24);
      const cxp = mx - (dy / d) * curve, cyp = my + (dx / d) * curve;
      const qx = 0.25 * a.x + 0.5 * cxp + 0.25 * b.x;
      const qy = 0.25 * a.y + 0.5 * cyp + 0.25 * b.y;
      const dMid = Math.hypot(lx - qx, ly - qy);
      if (dMid < bestD) { bestD = dMid; best = e; }
    }
    return best;
  }

  _bindEvents() {
    const c = this.canvas;

    c.addEventListener("mousedown", (e) => {
      if (this._isMinimapHit(e.clientX, e.clientY)) {
        this._minimapDragging = true;
        const w = this._minimapToWorld(e.clientX, e.clientY);
        if (w) { this.tx = this.width / 2 - w.wx * this.scale; this.ty = this.height / 2 - w.wy * this.scale; this.userAdjusted = true; }
        return;
      }
      const n = this.hitTest(e.clientX, e.clientY);
      if (n) { this.dragging = n.id; this._dragStart = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y }; this._suppressClick = false; }
      else { this.panning = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty }; c.style.cursor = "grabbing"; }
    });

    window.addEventListener("mousemove", (e) => {
      if (this._minimapDragging) {
        const w = this._minimapToWorld(e.clientX, e.clientY);
        if (w) { this.tx = this.width / 2 - w.wx * this.scale; this.ty = this.height / 2 - w.wy * this.scale; this.userAdjusted = true; }
        return;
      }
      if (this.dragging) {
        const dist = Math.hypot(e.clientX - this._dragStart.x, e.clientY - this._dragStart.y);
        if (dist > 4) { this._suppressClick = true; this.userAdjusted = true; }
        const n = this.byId.get(this.dragging);
        if (n) { n.x = this._dragStart.nx + (e.clientX - this._dragStart.x) / this.scale; n.y = this._dragStart.ny + (e.clientY - this._dragStart.y) / this.scale; }
        return;
      }
      if (this.panning) { this.tx = this.panning.tx + (e.clientX - this.panning.x); this.ty = this.panning.ty + (e.clientY - this.panning.y); return; }

      const rect = c.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        if (this.hovered) { this.hovered = null; this.emit("hover", null); } return;
      }
      if (this._isMinimapHit(e.clientX, e.clientY)) { c.style.cursor = "crosshair"; return; }

      const n = this.hitTest(e.clientX, e.clientY);
      const id = n ? n.id : null;
      this.hoveredEdge = id ? null : this.hitTestEdge(e.clientX, e.clientY);
      if (id !== this.hovered) {
        this.hovered = id; c.style.cursor = id ? "pointer" : (this.hoveredEdge ? "help" : "grab");
        this.emit("hover", n ? { id, clientX: e.clientX, clientY: e.clientY, node: n } : null);
      } else if (n) {
        this.emit("hover", { id, clientX: e.clientX, clientY: e.clientY, node: n });
      } else if (this.hoveredEdge) {
        c.style.cursor = "help";
      } else {
        c.style.cursor = "grab";
      }
    });

    window.addEventListener("mouseup", () => {
      this._minimapDragging = false;
      if (this.dragging) { this.dragging = null; }
      this.panning = null; c.style.cursor = "grab";
    });

    c.addEventListener("click", (e) => {
      if (this._isMinimapHit(e.clientX, e.clientY)) return;
      if (this._suppressClick) { this._suppressClick = false; return; }
      const n = this.hitTest(e.clientX, e.clientY);
      if (n && this.layoutMode === "tree") {
        const children = this.treeHierarchy?.childrenMap.get(n.id);
        if (children && children.length > 0) {
          if (this.collapsedBranches.has(n.id)) this.collapsedBranches.delete(n.id);
          else this.collapsedBranches.add(n.id);
          this._computeTreeLayout(this.treeRootId); this.alpha = 0.5;
        }
      }
      this.select(n ? n.id : null);
    });

    c.addEventListener("dblclick", (e) => {
      if (this._isMinimapHit(e.clientX, e.clientY)) return;
      const n = this.hitTest(e.clientX, e.clientY);
      if (n) { this._suppressClick = true; this.focus(n.id, 2); this.emit("dblselect", { id: n.id }); }
    });

    c.addEventListener("wheel", (e) => {
      e.preventDefault(); this.userAdjusted = true;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const before = { x: (mx - this.tx) / this.scale, y: (my - this.ty) / this.scale };
      const factor = Math.exp(-e.deltaY * 0.0016);
      this.scale = clamp(this.scale * factor, 0.06, 6);
      this.tx = mx - before.x * this.scale; this.ty = my - before.y * this.scale;
    }, { passive: false });

    let pinch = null;
    c.addEventListener("touchstart", (e) => {
      this.userAdjusted = true;
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale: this.scale, cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2 };
      } else if (e.touches.length === 1) {
        this.panning = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx: this.tx, ty: this.ty };
      }
    }, { passive: true });

    c.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && pinch) {
        e.preventDefault();
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const rect = c.getBoundingClientRect();
        const mx = pinch.cx - rect.left, my = pinch.cy - rect.top;
        const before = { x: (mx - this.tx) / this.scale, y: (my - this.ty) / this.scale };
        this.scale = clamp((pinch.scale * d) / (pinch.d || 1), 0.06, 6);
        this.tx = mx - before.x * this.scale; this.ty = my - before.y * this.scale;
      } else if (e.touches.length === 1 && this.panning) {
        this.tx = this.panning.tx + (e.touches[0].clientX - this.panning.x);
        this.ty = this.panning.ty + (e.touches[0].clientY - this.panning.y);
      }
    }, { passive: false });

    c.addEventListener("touchend", () => { pinch = null; this.panning = null; });
    c.addEventListener("mouseleave", () => { this.hovered = null; this.emit("hover", null); });
  }

  destroy() { this.stop(); window.removeEventListener("resize", this.onResize); }
}
