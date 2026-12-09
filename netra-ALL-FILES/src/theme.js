import { NODE_TYPES, EDGE_TYPES } from "./graph.js";

const LS_KEY = "netra.theme";

const DARK = {
  name: "dark",
  canvasBg: "#101722",
  nodeColors: null,
  edgeColors: null,
  communitySat: 60,
  communityLight: 62,
  communityFallback: "#7892ac",
  riskColors: { A: "#e05260", B: "#e09353", C: "#d8c4ab", D: "#748a39", E: "#5a94cf" },
  riskFallback: "#8fa2b8",
  centralityLight: (s) => 40 + s * 26,
  verified: { ok: "#5a94cf", low: "#e09353" },
  label: "rgba(240,230,214,0.95)",
  labelDim: "rgba(216,196,171,0.72)",
  labelHot: "#ffffff",
  labelHalo: "rgba(16,23,34,0.92)",
  ringSelect: "#ffffff",
  ringHit: "#d8c4ab",
  ringLowConf: "#e09353",
  nodeInner: "rgba(0,0,0,0.55)",
  edgeOnPath: "#ffffff",
  edgeArrow: "#5a94cf",
  axisLine: "#253549",
  axisText: "#d8c4ab",
  chartLabel: "#e4d5be",
  emptyText: "#708399",
  sweepFill: "rgba(90,148,207,.15)",
  sweepLine: "rgba(90,148,207,.75)",
  marker: "#d8c4ab",
  histFade: "rgba(90,148,207,0.15)",
  series: { call: "#5a94cf", txn: "#d8c4ab", fir: "#e09353", arrest: "#e05260", surveillance: "#748a39", calls: "#5a94cf", "₹ lakh": "#d8c4ab" },
  charts: { severity: "#e05260", core: "#748a39", degree: "#5a94cf", matrix: "#5a94cf" },
};

const LIGHT = {
  name: "light",
  canvasBg: "#ede4d5",
  nodeColors: {
    person: "#2b5c8f",
    org: "#637530",
    location: "#4a7a3b",
    phone: "#7b4f8c",
    account: "#366899",
    vehicle: "#b82b3a",
    event: "#c96820",
    document: "#627387",
    money: "#526027",
  },
  edgeColors: {
    CALLED: "#2b5c8f",
    TRANSACTED: "#526027",
    ASSOCIATED: "#708090",
    RELATIVE: "#b82b3a",
    MEMBER_OF: "#637530",
    USES: "#7b4f8c",
    OWNS: "#4a7a3b",
    LOCATED_AT: "#4a7a3b",
    NAMED_IN: "#c96820",
    MET_AT: "#5a6b7e",
    DIRECTS: "#2b5c8f",
    CONVICTED: "#991b1b",
    INTERMEDIARY: "#9333ea",
    CO_ACCUSED: "#ea580c",
  },
  communitySat: 58,
  communityLight: 44,
  communityFallback: "#6b7c91",
  riskColors: { A: "#b82b3a", B: "#c96820", C: "#637530", D: "#2e7d32", E: "#2b5c8f" },
  riskFallback: "#627387",
  centralityLight: (s) => 56 - s * 24,
  verified: { ok: "#2b5c8f", low: "#c96820" },
  label: "rgba(19,27,38,0.95)",
  labelDim: "rgba(50,68,92,0.72)",
  labelHot: "#0e141c",
  labelHalo: "rgba(237,228,213,0.94)",
  ringSelect: "#101722",
  ringHit: "#637530",
  ringLowConf: "#c96820",
  nodeInner: "rgba(255,255,255,0.6)",
  edgeOnPath: "#101722",
  edgeArrow: "#2b5c8f",
  axisLine: "#d4c5b0",
  axisText: "#4a5c73",
  chartLabel: "#25364b",
  emptyText: "#687b92",
  sweepFill: "rgba(43,92,143,.14)",
  sweepLine: "rgba(43,92,143,.65)",
  marker: "#637530",
  histFade: "rgba(43,92,143,0.12)",
  series: { call: "#2b5c8f", txn: "#637530", fir: "#c96820", arrest: "#b82b3a", surveillance: "#4a5320", calls: "#2b5c8f", "₹ lakh": "#637530" },
  charts: { severity: "#b82b3a", core: "#526027", degree: "#2b5c8f", matrix: "#2b5c8f" },
};

let current = "dark";
let cache = DARK;
const subs = new Set();

export function storedTheme() {
  try {
    const s = localStorage.getItem(LS_KEY);
    if (s === "light" || s === "dark") return s;
  } catch (e) {}
  try {
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  } catch (e) {}
  return "dark";
}

export function themeName() {
  return current;
}

export function isLight() {
  return current === "light";
}

export function pal() {
  return cache;
}

export function applyTheme(name, opts = {}) {
  const n = name === "light" ? "light" : "dark";
  const changed = n !== current;
  current = n;
  cache = n === "light" ? LIGHT : DARK;
  try {
    document.documentElement.setAttribute("data-theme", n);
  } catch (e) {}
  if (!opts.transient) {
    try {
      localStorage.setItem(LS_KEY, n);
    } catch (e) {}
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", n === "light" ? "#ede4d5" : "#101722");
  if (changed) {
    for (const cb of [...subs]) {
      try {
        cb(n);
      } catch (e) {}
    }
  }
  return n;
}

export function initTheme() {
  return applyTheme(storedTheme(), { transient: true });
}

export function toggleTheme() {
  return applyTheme(current === "light" ? "dark" : "light");
}

export function onThemeChange(cb) {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function nodeColor(type) {
  const c = cache.nodeColors;
  return (c && c[type]) || (NODE_TYPES[type] || {}).color || "#90a4ae";
}

export function edgeColor(type) {
  const c = cache.edgeColors;
  return (c && c[type]) || (EDGE_TYPES[type] || {}).color || "#78909c";
}

export function communityColor(c) {
  if (c == null) return cache.communityFallback;
  const h = (c * 137.508) % 360;
  return `hsl(${h.toFixed(0)} ${cache.communitySat}% ${cache.communityLight}%)`;
}

function toRgb(col) {
  const s = String(col).trim();
  if (s[0] === "#") {
    let h = s.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const hs = /hsl\(\s*([\d.]+)\s*[, ]\s*([\d.]+)%\s*[, ]\s*([\d.]+)%\s*\)/.exec(s);
  if (hs) {
    const hh = parseFloat(hs[1]) / 360;
    const ss = parseFloat(hs[2]) / 100;
    const ll = parseFloat(hs[3]) / 100;
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const p = 2 * ll - q;
    const ch = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [ch(hh + 1 / 3) * 255, ch(hh) * 255, ch(hh - 1 / 3) * 255].map((v) => Math.round(v));
  }
  const rs = /rgba?\(([^)]+)\)/.exec(s);
  if (rs) {
    const p = rs[1].split(",").map(Number);
    return [p[0] || 0, p[1] || 0, p[2] || 0];
  }
  return [0, 0, 0];
}

function relLum(rgb) {
  const f = (x) => {
    const v = x / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

export function onColor(background) {
  const L = relLum(toRgb(background));
  const againstWhite = 1.05 / (L + 0.05);
  const darkL = relLum([10, 28, 38]);
  const againstDark = (Math.max(L, darkL) + 0.05) / (Math.min(L, darkL) + 0.05);
  return againstWhite >= againstDark ? "#ffffff" : "#0a1c26";
}

export function communityPillStyle(c) {
  const bg = communityColor(c);
  return `background:${bg};color:${onColor(bg)}`;
}

export function riskColor(tier) {
  return cache.riskColors[tier] || cache.riskFallback;
}

export function centralityColor(score) {
  const s = Math.max(0, Math.min(1, score));
  const hue = 210 - s * 210;
  return `hsl(${hue.toFixed(0)} 85% ${cache.centralityLight(s).toFixed(0)}%)`;
}

export function seriesColor(key, fallback) {
  return cache.series[key] || fallback || "#4fc3f7";
}

export function chartColor(key, fallback) {
  return cache.charts[key] || fallback || "#4fc3f7";
}
