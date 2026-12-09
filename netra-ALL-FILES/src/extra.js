import { clamp, fmtDate, fmtInt } from "./util.js";
import { pal, chartColor } from "./theme.js";

function setupCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 600;
  const h = canvas.clientHeight || 260;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export function matrixView(canvas, opts = {}) {
  let nodes = opts.nodes || [];
  let edges = opts.edges || [];
  let order = null;
  let hover = null;
  const state = { onCell: opts.onCell, colorOf: opts.colorOf || (() => chartColor("matrix")) };
  const pad = 34;

  function buildOrder() {
    const groups = new Map();
    for (const n of nodes) {
      const c = n.community == null ? -1 : n.community;
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(n);
    }
    const keys = [...groups.keys()].sort((a, b) => a - b);
    order = [];
    for (const k of keys) {
      const g = groups.get(k).slice().sort((a, b) => (b.score || 0) - (a.score || 0));
      order.push(...g);
    }
  }

  function draw() {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!nodes.length) return;
    buildOrder();
    const size = Math.min(w - pad - 6, h - pad - 6);
    const cell = size / order.length;
    const index = new Map(order.map((n, i) => [n.id, i]));
    const mat = new Map();
    for (const e of edges) {
      const a = index.get(e.source);
      const b = index.get(e.target);
      if (a == null || b == null) continue;
      const w2 = Math.log1p(e.weight || 1);
      mat.set(a + "," + b, (mat.get(a + "," + b) || 0) + w2);
      mat.set(b + "," + a, (mat.get(b + "," + a) || 0) + w2);
    }
    let maxW = 0;
    for (const v of mat.values()) maxW = Math.max(maxW, v);
    maxW = maxW || 1;

    ctx.save();
    ctx.translate(pad, pad);
    for (let i = 0; i < order.length; i++) {
      for (let j = 0; j < order.length; j++) {
        const v = mat.get(i + "," + j);
        if (!v) continue;
        const t = Math.pow(v / maxW, 0.45);
        ctx.globalAlpha = 0.22 + 0.78 * t;
        ctx.fillStyle = state.colorOf(order[j]);
        ctx.fillRect(j * cell, i * cell, Math.max(1, cell - 0.5), Math.max(1, cell - 0.5));
      }
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < order.length; i++) {
      const c = state.colorOf(order[i]);
      ctx.fillStyle = c;
      ctx.fillRect(-4, i * cell, 3, Math.max(1, cell - 0.5));
      ctx.fillRect(i * cell, -4, Math.max(1, cell - 0.5), 3);
    }
    if (hover != null) {
      ctx.strokeStyle = pal().ringSelect;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, hover * cell + cell / 2);
      ctx.lineTo(size, hover * cell + cell / 2);
      ctx.moveTo(hover * cell + cell / 2, 0);
      ctx.lineTo(hover * cell + cell / 2, size);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.fillStyle = pal().chartLabel;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`ADJACENCY MATRIX — ${order.length} entities, community-ordered`, pad, 14);
  }

  canvas.addEventListener("mousemove", (e) => {
    if (!order || !order.length) return;
    const r = canvas.getBoundingClientRect();
    const size = Math.min(r.width - pad - 6, r.height - pad - 6);
    const cell = size / order.length;
    const j = Math.floor((e.clientX - r.left - pad) / cell);
    const i = Math.floor((e.clientY - r.top - pad) / cell);
    if (i >= 0 && j >= 0 && i < order.length && j < order.length) {
      hover = i;
      canvas.title = `${order[i].label}  ↔  ${order[j].label}`;
    } else hover = null;
    draw();
  });
  canvas.addEventListener("click", (e) => {
    if (!order || !order.length) return;
    const r = canvas.getBoundingClientRect();
    const size = Math.min(r.width - pad - 6, r.height - pad - 6);
    const cell = size / order.length;
    const j = Math.floor((e.clientX - r.left - pad) / cell);
    const i = Math.floor((e.clientY - r.top - pad) / cell);
    if (i >= 0 && j >= 0 && i < order.length && j < order.length && state.onCell) state.onCell(order[i], order[j]);
  });

  return {
    draw,
    setData(n, e) {
      nodes = n;
      edges = e;
      draw();
    },
  };
}

export function timelineView(canvas, opts = {}) {
  let buckets = opts.buckets || [];
  let range = null;
  let marker = null;
  let dragFrom = null;
  const onBrush = opts.onBrush || (() => {});
  const seriesColors = opts.seriesColors || {};
  const types = opts.types || [];

  function xOf(i, w, pad) {
    return pad + (i / Math.max(1, buckets.length - 1)) * (w - pad - 14);
  }

  function draw() {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const pad = 34;
    const plotH = h - 52;
    if (!buckets.length) {
      ctx.fillStyle = pal().emptyText;
      ctx.font = "11px ui-monospace, monospace";
      ctx.fillText("no temporal data", pad, h / 2);
      return;
    }
    let maxTotal = 1;
    for (const b of buckets) maxTotal = Math.max(maxTotal, b.total);
    ctx.strokeStyle = pal().axisLine;
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = 20 + (plotH * g) / 4;
      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(w - 8, y);
      ctx.stroke();
      ctx.fillStyle = pal().axisText;
      ctx.font = "9px ui-monospace, monospace";
      ctx.fillText(fmtInt(Math.round((maxTotal * (4 - g)) / 4)), 4, y + 3);
    }
    for (let i = 0; i < buckets.length; i++) {
      let yBase = 20 + plotH;
      const x = xOf(i, w, pad);
      const bw = Math.max(1.5, (w - pad - 14) / buckets.length - 1.5);
      for (const t of types) {
        const v = buckets[i].byType[t] || 0;
        if (!v) continue;
        const bh = (v / maxTotal) * plotH;
        yBase -= bh;
        ctx.fillStyle = seriesColors[t] || chartColor("degree");
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x - bw / 2, yBase, bw, bh);
      }
      ctx.globalAlpha = 1;
    }
    if (range) {
      const x0 = xOf(range[0], w, pad);
      const x1 = xOf(range[1], w, pad);
      ctx.fillStyle = pal().sweepFill;
      ctx.fillRect(x0, 20, Math.max(1, x1 - x0), plotH);
      ctx.strokeStyle = pal().sweepLine;
      ctx.beginPath();
      ctx.moveTo(x0, 20);
      ctx.lineTo(x0, 20 + plotH);
      ctx.moveTo(x1, 20);
      ctx.lineTo(x1, 20 + plotH);
      ctx.stroke();
    }
    if (marker != null) {
      const xm = xOf(marker, w, pad);
      ctx.strokeStyle = pal().marker;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xm, 20);
      ctx.lineTo(xm, 20 + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = pal().chartLabel;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(fmtDate(buckets[0].t), pad, h - 20);
    const last = fmtDate(buckets[buckets.length - 1].t);
    ctx.fillText(last, w - 8 - ctx.measureText(last).width, h - 20);
    let legendX = pad + 140;
    for (const t of types) {
      ctx.fillStyle = seriesColors[t] || chartColor("degree");
      ctx.fillRect(legendX, h - 27, 8, 8);
      ctx.fillStyle = pal().chartLabel;
      ctx.fillText(t, legendX + 12, h - 20);
      legendX += ctx.measureText(t).width + 30;
    }
  }

  function idxAt(clientX) {
    const r = canvas.getBoundingClientRect();
    const pad = 34;
    const t = (clientX - r.left - pad) / Math.max(1, r.width - pad - 14);
    return clamp(Math.round(t * (buckets.length - 1)), 0, buckets.length - 1);
  }

  canvas.addEventListener("mousedown", (e) => {
    dragFrom = idxAt(e.clientX);
    range = [dragFrom, dragFrom];
    draw();
  });
  canvas.addEventListener("mousemove", (e) => {
    if (dragFrom == null) return;
    const i = idxAt(e.clientX);
    range = [Math.min(dragFrom, i), Math.max(dragFrom, i)];
    draw();
  });
  window.addEventListener("mouseup", () => {
    if (dragFrom == null) return;
    dragFrom = null;
    if (range && range[1] - range[0] < 1) range = null;
    onBrush(range ? [buckets[range[0]].t, buckets[range[1]].t] : null);
    draw();
  });

  return {
    draw,
    setData(b) {
      buckets = b;
      draw();
    },
    setMarker(i) {
      marker = i;
      draw();
    },
    clearRange() {
      range = null;
      draw();
    },
  };
}

export function histogramView(canvas, opts = {}) {
  let values = opts.values || [];
  let labels = opts.labels || [];
  const color = opts.color || chartColor("degree");
  const title = opts.title || "";
  function draw() {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!values.length) return;
    const pad = 32;
    const plotH = h - 44;
    const max = Math.max(1, ...values);
    const bw = (w - pad - 8) / values.length;
    ctx.fillStyle = pal().chartLabel;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(title, pad, 14);
    for (let i = 0; i < values.length; i++) {
      const bh = (values[i] / max) * plotH;
      const x = pad + i * bw;
      const grad = ctx.createLinearGradient(0, 20 + plotH - bh, 0, 20 + plotH);
      grad.addColorStop(0, color);
      grad.addColorStop(1, pal().histFade);
      ctx.fillStyle = grad;
      ctx.fillRect(x, 20 + plotH - bh, Math.max(1, bw - 2), bh);
      if (labels[i] != null) {
        ctx.fillStyle = pal().axisText;
        ctx.font = "8.5px ui-monospace, monospace";
        if (values.length <= 16) ctx.fillText(String(labels[i]), x + 1, 20 + plotH + 11);
      }
    }
    ctx.strokeStyle = pal().axisLine;
    ctx.beginPath();
    ctx.moveTo(pad, 20 + plotH);
    ctx.lineTo(w - 8, 20 + plotH);
    ctx.stroke();
  }
  return { draw, setData(v, l) { values = v; labels = l || []; draw(); } };
}

export function kpi(label, value, sub, cls) {
  return `<div class="kpi ${cls || ""}"><div class="k">${label}</div><div class="v">${value}</div><div class="s">${sub || ""}</div></div>`;
}

export function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function bar(pct, color) {
  return `<div class="bar"><i style="width:${clamp(pct, 0, 100)}%${color ? `;background:${color}` : ""}"></i></div>`;
}
