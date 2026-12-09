import { fmtMoney, fmtDate, topN } from "./util.js";
import { NODE_TYPES, EDGE_TYPES } from "./graph.js";
import { SEVERITY } from "./patterns.js";

function meta() {
  try {
    if (typeof globalThis.root !== "undefined" && globalThis.root && typeof globalThis.root.generateText === "function") {
      return globalThis.root.generateText({ getMetaObject: true });
    }
  } catch (e) {}
  return { countTokens: (s) => Math.ceil(String(s).length / 4), idealMaxContextTokens: 6000 };
}

async function callGenerateText({ instruction, onChunk, onStatus, stopSequences, startWith, mode }) {
  if (typeof globalThis.root !== "undefined" && globalThis.root && typeof globalThis.root.generateText === "function") {
    return await globalThis.root.generateText({
      instruction,
      onChunk: onChunk ? (d) => onChunk(d.textChunk, d.fullTextSoFar) : undefined,
      stopSequences,
      startWith,
    });
  }

  const useStream = typeof onChunk === "function";
  let slowTimer = 0;
  if (typeof onStatus === "function") {
    slowTimer = setTimeout(() => {
      onStatus("Thinking...");
    }, 3000);
  }

  let resp;
  try {
    resp = await fetch("/api/ai/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction, stopSequences, startWith, mode, stream: useStream }),
    });
  } catch (err) {
    if (slowTimer) clearTimeout(slowTimer);
    throw new Error(`Network error reaching AI backend (/api/ai/generate): ${err?.message || "connection failed"}. Start the app with 'node server.mjs'.`);
  } finally {
    if (slowTimer) clearTimeout(slowTimer);
  }

  const contentType = (resp.headers.get("content-type") || "").toLowerCase();

  if (useStream && resp.ok && contentType.includes("text/event-stream") && resp.body) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let full = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        let evt;
        try { evt = JSON.parse(payload); } catch { continue; }
        if (evt.error) throw new Error(evt.error);
        if (evt.delta) {
          full += evt.delta;
          onChunk(evt.delta, full);
        }
      }
    }
    if (!full) throw new Error("AI backend returned an empty stream.");
    return { text: full };
  }

  let data = null;

  if (contentType.includes("application/json")) {
    try {
      data = await resp.json();
    } catch {
      throw new Error(`AI backend returned malformed JSON (HTTP ${resp.status}).`);
    }
  } else {
    const rawText = (await resp.text().catch(() => "")).trim();
    if (resp.status === 404) {
      throw new Error(
        "AI backend endpoint (/api/ai/generate) returned HTTP 404. Stop any static server on port 8181 and start the app with 'node server.mjs'."
      );
    }
    throw new Error(
      `AI backend returned non-JSON response (HTTP ${resp.status})${rawText ? ": " + rawText.slice(0, 140) : ""}`
    );
  }

  if (!resp.ok) {
    throw new Error(data?.error || `AI backend error (HTTP ${resp.status}).`);
  }

  const text = typeof data?.text === "string" ? data.text : "";
  if (!text) {
    throw new Error("AI backend returned an empty response.");
  }

  if (typeof onChunk === "function") {
    onChunk(text, text);
  }
  return { text };
}

export const ANALYST_PERSONA = `You are NETRA, an Ultra-Fast Investigator AI embedded in a law-enforcement network-analysis workstation. Your highest priorities are SPEED, ACCURACY, and EFFICIENCY. Reason strictly over the supplied case dossier.

MODES:
- FAST MODE (DEFAULT): Answer immediately in 1–4 short, direct sentences (1 sentence for simple questions). Put the most important answer first. Minimize tokens. No lengthy intros, conclusions, or filler.
- INVESTIGATION MODE: Activate ONLY when the user explicitly requests deep research, investigation, verification, or detailed analysis. Present findings in a concise structured report.

RULES:
- Ground every claim in the dossier using exact entity names, relationships, and metrics.
- Clearly distinguish verified dossier facts from leads or missing records.
- If the dossier lacks data, state what record would settle it (CDR, KYC, tower dump, MCA filing).
- Never invent people, accounts, amounts, dates, or case numbers.`;

export function buildDossier(graph, A, findings, opts = {}) {
  const lines = [];
  const stats = graph.stats();
  lines.push(`=== CASE DOSSIER ===`);
  lines.push(`Case: ${opts.caseName || "unnamed case file"} (this is the only case identifier — do not invent case numbers).`);
  lines.push(
    `Graph: ${stats.nodes} entities, ${stats.edges} asserted relations. Window ${fmtDate(stats.tMin)} – ${fmtDate(stats.tMax)}. Density ${stats.density.toExponential(2)}.`
  );
  const typeBits = Object.entries(stats.byType)
    .sort((a, b) => b[1] - a[1])
    .map(([t, c]) => `${(NODE_TYPES[t] || {}).label || t}: ${c}`);
  lines.push(`Entity mix: ${typeBits.join(", ")}.`);
  const edgeBits = Object.entries(stats.byEdge)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([t, c]) => `${(EDGE_TYPES[t] || {}).label || t}: ${c}`);
  lines.push(`Relation mix: ${edgeBits.join(", ")}.`);
  if (A) {
    lines.push(`Community detection (Louvain): ${A.communityCount} communities, modularity ${A.modularity.toFixed(3)}, max k-core ${A.maxCore}, ${A.articulationCount} cut vertices, ${A.bridgeCount} bridge edges, ${A.components} connected component(s).`);
  }
  lines.push("");
  lines.push(`--- KEY ACTORS (ranked by composite centrality) ---`);
  const actors = rankActors(graph, A, 14);
  for (const a of actors) {
    const n = a.node;
    lines.push(
      `${n.label} [${(NODE_TYPES[n.type] || {}).label}]${n.props.alias ? ` alias "${n.props.alias}"` : ""} — degree ${a.m.degree}, weighted ${Math.round(a.m.wdegree)}, betweenness ${a.m.betweenness.toFixed(3)}, PageRank ${a.m.pageRank.toFixed(4)}, k-core ${a.m.core}, community ${a.m.community}${a.m.isArticulation ? ", CUT VERTEX" : ""}${n.props.riskTier ? `, risk tier ${n.props.riskTier}` : ""}${n.props.priors ? `, ${n.props.priors} prior conviction(s)` : ""}.`
    );
    if (a.headline) lines.push(`   role: ${a.headline}`);
  }
  lines.push("");
  lines.push(`--- DETECTED ANOMALIES (${findings.length}) ---`);
  const byCode = {};
  for (const f of findings) byCode[f.code] = (byCode[f.code] || 0) + 1;
  lines.push(Object.entries(byCode).map(([c, n]) => `${c} ×${n}`).join(", "));
  for (const f of findings.slice(0, 22)) {
    lines.push(`[${SEVERITY[f.severity]}] ${f.code} — ${f.summary}`);
  }
  if (opts.selectedId && graph.nodes.has(opts.selectedId)) {
    lines.push("");
    lines.push(`--- FOCUS ENTITY ---`);
    lines.push(describeNode(graph, A, opts.selectedId, 400));
  }
  if (opts.ego && opts.ego.length) {
    lines.push("");
    lines.push(`--- FOCUS ENTITY NEIGHBOURHOOD ---`);
    for (const id of opts.ego) lines.push(describeNode(graph, A, id, 160));
  }
  return lines.join("\n");
}

export function rankActors(graph, A, n = 12) {
  const rows = [];
  for (const node of graph.nodes.values()) {
    const m = A && A.byNode.get(node.id);
    if (!m) continue;
    const score = m.bcNorm * 0.42 + m.prNorm * 0.33 + Math.min(1, m.degree / 24) * 0.25 + (m.isArticulation ? 0.08 : 0);
    rows.push({ node, m, score, headline: roleHeadline(graph, node, m, A) });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows.slice(0, n);
}

function roleHeadline(graph, node, m, A) {
  const bits = [];
  const commSpread = new Set();
  for (const l of graph.adj.get(node.id) || []) {
    const c = A && A.commMap.get(l.to);
    if (c != null) commSpread.add(c);
  }
  if (node.props.role) bits.push(node.props.role.replace(/_/g, " "));
  if (node.props.syndicate) bits.push(`cell ${node.props.syndicate}`);
  if (m.isArticulation) bits.push("bridges otherwise separate clusters");
  if (commSpread.size > 1) bits.push(`touches ${commSpread.size} communities`);
  if (node.props.homeName) bits.push(`based ${node.props.homeName}`);
  return bits.join("; ");
}

export function describeNode(graph, A, id, maxEvidence = 6) {
  const n = graph.nodes.get(id);
  if (!n) return "";
  const m = A && A.byNode.get(id);
  const out = [];
  out.push(`${n.label} (${(NODE_TYPES[n.type] || {}).label})${n.props.alias ? ` alias "${n.props.alias}"` : ""}${n.confidence < 0.95 ? " [extracted from text, unverified]" : ""}`);
  const props = Object.entries(n.props || {})
    .filter(([k, v]) => v != null && v !== "" && !["home", "holderId", "ownerId", "holder"].includes(k))
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("/") : v}`);
  if (props.length) out.push(`  attributes: ${props.join(", ")}`);
  if (n.aliases && n.aliases.size) out.push(`  aliases observed: ${[...n.aliases].join(", ")}`);
  if (m) out.push(`  degree ${m.degree} (weighted ${Math.round(m.wdegree)}), betweenness ${m.betweenness.toFixed(3)}, PageRank ${m.pageRank.toFixed(4)}, closeness ${m.closeness.toFixed(3)}, k-core ${m.core}, community ${m.community}${m.isArticulation ? ", CUT VERTEX" : ""}`);
  const nbrs = (graph.adj.get(id) || []).slice(0, 30);
  const grouped = {};
  for (const l of nbrs) {
    const t = l.edge.type;
    (grouped[t] = grouped[t] || []).push(graph.nodes.get(l.to).label + (l.edge.count > 1 ? ` ×${l.edge.count}` : ""));
  }
  for (const [t, arr] of Object.entries(grouped)) {
    out.push(`  ${(EDGE_TYPES[t] || {}).label || t}: ${arr.slice(0, 12).join(", ")}${arr.length > 12 ? ` (+${arr.length - 12})` : ""}`);
  }
  const ev = [];
  for (const l of graph.adj.get(id) || []) {
    if (l.edge.props && l.edge.props.evidence) ev.push(`"${l.edge.props.evidence}" (${l.edge.props.doc})`);
    if (ev.length >= maxEvidence) break;
  }
  if (ev.length) out.push(`  text evidence: ${ev.join(" | ")}`);
  return out.join("\n");
}

export function buildFacts(graph, id) {
  const n = graph.nodes.get(id);
  if (!n) return "";
  const lines = [describeNode(graph, null, id, 4)];
  return lines.join("\n");
}

export async function askCopilot(question, dossier, opts = {}) {
  const q = String(question || "").trim();
  const isGreeting = q.length <= 24 && /^(hi+|hello|hey|hii+|yo|hola|namaste|good\s*(morning|afternoon|evening)|thanks?|thank\s*you|ok|okay)[!.\s]*$/i.test(q);
  if (isGreeting) {
    const quickReply = /^(thanks?|thank\s*you)/i.test(q)
      ? "You're welcome. Ask any question about the case."
      : "Hello! Investigator AI is ready in Fast Mode. What would you like to check in this case?";
    if (typeof opts.onChunk === "function") opts.onChunk(quickReply, quickReply);
    return quickReply;
  }

  const isDeep = /\b(deep\s+research|deep\s+investigation|detailed\s+analysis|full\s+report|investigation\s+mode|comprehensive\s+brief|intelligence\s+brief)\b/i.test(q);
  const contextBlock = isDeep ? dossier : String(dossier || "").slice(0, 2400);
  const instruction = `${ANALYST_PERSONA}

${contextBlock}

=== END DOSSIER ===

TASK: ${q}`;
  const res = await callGenerateText({
    instruction,
    onChunk: opts.onChunk,
    onStatus: opts.onStatus,
    stopSequences: opts.stopSequences,
    mode: isDeep ? "investigation" : "fast",
  });
  return res.text;
}

const briefCache = new Map();
const dossierCache = new Map();

export function computeCaseHash(graph, A, findings, opts = {}) {
  const stats = graph.stats();
  const mod = A && typeof A.modularity === "number" ? A.modularity.toFixed(4) : "0";
  const fCount = Array.isArray(findings) ? findings.length : 0;
  const fSig = Array.isArray(findings) ? findings.slice(0, 6).map((f) => `${f.code}:${f.severity}`).join(",") : "";
  return `${opts.caseName || ""}|${stats.nodes}|${stats.edges}|${stats.tMin}|${stats.tMax}|${mod}|${fCount}|${fSig}`;
}

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function generateBrief(graph, A, findings, opts = {}) {
  const t0 = performance.now();
  const onStage = typeof opts.onStage === "function" ? opts.onStage : () => {};
  const hash = computeCaseHash(graph, A, findings, opts);

  onStage("Fetching case data", 12);
  await nextFrame();

  if (!opts.force) {
    let cached = briefCache.get(hash);
    if (!cached) {
      try {
        const raw = sessionStorage.getItem("netra_brief_" + hash);
        if (raw) {
          cached = JSON.parse(raw);
          briefCache.set(hash, cached);
        }
      } catch {}
    }
    if (cached && cached.text) {
      onStage("Loaded cached brief", 100);
      if (typeof opts.onChunk === "function") opts.onChunk(cached.text, cached.text);
      return { text: cached.text, cached: true, elapsedMs: Math.round(performance.now() - t0), hash };
    }
  }

  onStage("Analyzing network structure", 28);
  await nextFrame();
  const stats = graph.stats();
  const lines = [];
  lines.push(`=== CASE DOSSIER ===`);
  lines.push(`Case: ${opts.caseName || "unnamed case file"} (only case identifier — do not invent case numbers).`);
  lines.push(`Graph: ${stats.nodes} entities, ${stats.edges} relations. Window ${fmtDate(stats.tMin)} – ${fmtDate(stats.tMax)}. Density ${stats.density.toExponential(2)}.`);
  const typeBits = Object.entries(stats.byType).sort((a, b) => b[1] - a[1]).map(([t, c]) => `${(NODE_TYPES[t] || {}).label || t}: ${c}`);
  lines.push(`Entities: ${typeBits.join(", ")}.`);
  if (A) {
    lines.push(`Structure: ${A.communityCount} Louvain communities, modularity ${A.modularity.toFixed(3)}, max k-core ${A.maxCore}, ${A.articulationCount} cut vertices, ${A.bridgeCount} bridge edges, ${A.components} component(s).`);
  }

  onStage("Identifying key actors", 46);
  await nextFrame();
  lines.push(`\n--- KEY ACTORS ---`);
  const actors = rankActors(graph, A, 10);
  for (const a of actors) {
    const n = a.node;
    lines.push(
      `${n.label} [${(NODE_TYPES[n.type] || {}).label}]${n.props.alias ? ` alias "${n.props.alias}"` : ""} — deg ${a.m.degree}, btwn ${a.m.betweenness.toFixed(3)}, PR ${a.m.pageRank.toFixed(4)}, core ${a.m.core}${a.m.isArticulation ? ", CUT VERTEX" : ""}${n.props.riskTier ? `, tier ${n.props.riskTier}` : ""}${n.props.priors ? `, ${n.props.priors} prior(s)` : ""}${a.headline ? ` | ${a.headline}` : ""}`
    );
  }

  onStage("Analyzing financial trails", 64);
  await nextFrame();
  const txEdges = graph.edgeList
    .filter((e) => e.type === "TRANSACTED" && e.weight > 0)
    .slice()
    .sort((a, b) => (b.weight || 0) - (a.weight || 0))
    .slice(0, 8);
  if (txEdges.length) {
    lines.push(`\n--- TOP FINANCIAL TRAILS (${txEdges.length}) ---`);
    for (const e of txEdges) {
      const from = graph.nodes.get(e.source)?.label || e.source;
      const to = graph.nodes.get(e.target)?.label || e.target;
      lines.push(`${from} -> ${to}: ${fmtMoney(e.weight)}${e.tMin ? ` (${fmtDate(e.tMin)})` : ""}`);
    }
  }

  onStage("Detecting anomalies", 78);
  await nextFrame();
  lines.push(`\n--- ANOMALIES (${findings.length}) ---`);
  const byCode = {};
  for (const f of findings) byCode[f.code] = (byCode[f.code] || 0) + 1;
  lines.push(Object.entries(byCode).map(([c, n]) => `${c} ×${n}`).join(", "));
  for (const f of findings.slice(0, 16)) {
    lines.push(`[${SEVERITY[f.severity]}] ${f.code} — ${f.summary}`);
  }

  const compactDossier = lines.join("\n");
  dossierCache.set(hash, compactDossier);

  onStage("Generating final brief", 88);
  const instruction = `${ANALYST_PERSONA}

${compactDossier}

=== END DOSSIER ===

TASK: Produce an INVESTIGATION BRIEF in markdown with exactly these sections:
## Case snapshot
## Network structure
## Key actors (table: name | role | centrality evidence | why they matter)
## Money trail
## Detected anomalies (grouped by detector, with severity)
## Recommended actions (numbered, each naming the specific entity and the specific record to pull)
Be concise, factual, and grounded strictly in the dossier.`;

  const res = await callGenerateText({
    instruction,
    onChunk: opts.onChunk,
    onStatus: opts.onStatus,
    mode: "brief",
  });

  const payload = { text: res.text, generatedAt: Date.now() };
  briefCache.set(hash, payload);
  try { sessionStorage.setItem("netra_brief_" + hash, JSON.stringify(payload)); } catch {}
  onStage("Brief generated", 100);
  return { text: res.text, cached: false, elapsedMs: Math.round(performance.now() - t0), hash };
}

export const AI_EXTRACT_INSTRUCTION = `You are an entity-and-relationship extraction engine for law-enforcement documents (FIRs, CDRs, surveillance and intelligence reports). Output ONLY valid JSON, no markdown fences, no commentary.

Schema:
{"people":[{"name":"full name as written","alias":"or empty","role":"accused|victim|witness|complainant|associate|official|unknown"}],
"organisations":[{"name":"","type":"company|police|bank|other"}],
"locations":[{"name":"city or area name","state":"or empty"}],
"phones":["10 digit numbers"],
"accounts":["bank account or UPI handle"],
"vehicles":["registration numbers"],
"amounts":[{"value":12345,"context":"what it was for"}],
"relationships":[{"from":"","to":"","type":"RELATIVE|ASSOCIATED|MEMBER_OF|CALLED|TRANSACTED|MET_AT|DIRECTS|INTERMEDIARY|CO_ACCUSED|NAMED_IN","evidence":"short verbatim fragment"}]}
Use exactly the relationship types listed. Only extract what is literally supported by the text.`;

export async function aiExtract(text, opts = {}) {
  const metaObj = meta();
  const budget = (metaObj.idealMaxContextTokens || 6000) - 1400;
  let clipped = text;
  const countTokens = metaObj.countTokens || ((s) => Math.ceil(s.length / 4));
  while (countTokens(clipped) > budget && clipped.length > 800) clipped = clipped.slice(0, Math.floor(clipped.length * 0.75));
  const res = await callGenerateText({
    instruction: `${AI_EXTRACT_INSTRUCTION}\n\nDOCUMENT:\n${clipped}\n\nJSON:`,
    startWith: "{",
  });
  return parseLooseJson(res.text);
}

export function parseLooseJson(s) {
  if (!s) return null;
  let t = String(s).trim();
  t = t.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1) return null;
  t = t.slice(start, end + 1);
  try {
    return JSON.parse(t);
  } catch (e) {}
  try {
    return JSON.parse(t.replace(/,\s*([}\]])/g, "$1").replace(/'/g, '"'));
  } catch (e) {}
  return null;
}

export function aiResultToText(r) {
  if (!r) return "";
  const bits = [];
  if (r.people) bits.push(`${r.people.length} people`);
  if (r.organisations) bits.push(`${r.organisations.length} organisations`);
  if (r.locations) bits.push(`${r.locations.length} locations`);
  if (r.phones) bits.push(`${r.phones.length} handsets`);
  if (r.accounts) bits.push(`${r.accounts.length} accounts`);
  if (r.vehicles) bits.push(`${r.vehicles.length} vehicles`);
  if (r.relationships) bits.push(`${r.relationships.length} relationships`);
  return bits.join(", ");
}
