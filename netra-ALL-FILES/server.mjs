import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleRecordsApi } from "./src/records-api.mjs";
import { parsePdfToNetraCase } from "./src/pdf-parser.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env into process.env if not already set (server-side only; never exposed to client)
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 8181);
const GEMINI_API_BASE = (process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
const GROQ_API_BASE = (process.env.GROQ_API_BASE || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const NON_RETRYABLE_STATUS = new Set([400, 401, 403, 404]);
const MAX_RETRIES = 1;
const BASE_DELAY_MS = 250;
const UPSTREAM_TIMEOUT_MS = 12000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let cachedDiscoveredModels = { at: 0, models: [] };
let cachedGroqModels = { at: 0, models: [] };

async function discoverGroqModels(apiKey, excludeSet) {
  const now = Date.now();
  if (now - cachedGroqModels.at < 5 * 60 * 1000 && cachedGroqModels.models.length > 0) {
    return cachedGroqModels.models.filter((m) => !excludeSet.has(m));
  }
  try {
    const resp = await fetch(`${GROQ_API_BASE}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return [];
    const data = await resp.json().catch(() => null);
    const list = (data?.data || [])
      .map((m) => m?.id)
      .filter((id) => typeof id === "string" && !/whisper|guard|tts|audio|safeguard|prompt-guard/i.test(id));
    cachedGroqModels = { at: now, models: list };
    return list.filter((m) => !excludeSet.has(m));
  } catch {
    return [];
  }
}

async function discoverFallbackModels(apiKey, excludeSet) {
  const now = Date.now();
  if (cachedDiscoveredModels.models.length > 0 && now - cachedDiscoveredModels.at < 10 * 60 * 1000) {
    return cachedDiscoveredModels.models.filter((m) => !excludeSet.has(m));
  }
  try {
    const resp = await fetch(`${GEMINI_API_BASE}/models?pageSize=50`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!resp.ok) return [];
    const data = await resp.json().catch(() => null);
    const list = (data?.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter((name) => name && !/embedding|imagen|veo|tts|audio|robotics|aqa|bisect/i.test(name))
      .sort((a, b) => {
        const rank = (s) => (/flash/i.test(s) ? 0 : /pro/i.test(s) ? 1 : /gemma/i.test(s) ? 2 : 3);
        return rank(a) - rank(b);
      });
    cachedDiscoveredModels = { at: now, models: list };
    return list.filter((m) => !excludeSet.has(m));
  } catch {
    return [];
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readRawBody(req, maxBytes = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Request payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", (err) => reject(err));
  });
}

function parseMultipartFormData(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || "");
  if (!m) throw new Error("Missing multipart boundary.");
  const boundary = Buffer.from("--" + (m[1] || m[2]));
  const sep = Buffer.from("\r\n\r\n");
  const files = {};
  const fields = {};

  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    const start = pos + boundary.length;
    if (buf.subarray(start, start + 2).equals(Buffer.from("--"))) break;
    const headerStart = buf[start] === 13 && buf[start + 1] === 10 ? start + 2 : start;
    const headerEnd = buf.indexOf(sep, headerStart);
    if (headerEnd === -1) break;

    const headerStr = buf.subarray(headerStart, headerEnd).toString("utf8");
    const bodyStart = headerEnd + 4;
    const nextPos = buf.indexOf(boundary, bodyStart);
    if (nextPos === -1) break;
    let bodyEnd = nextPos;
    if (bodyEnd >= 2 && buf[bodyEnd - 2] === 13 && buf[bodyEnd - 1] === 10) bodyEnd -= 2;
    const bodyBuf = buf.subarray(bodyStart, bodyEnd);

    const nameMatch = /name="([^"]+)"/i.exec(headerStr);
    const fileMatch = /filename="([^"]*)"/i.exec(headerStr);
    if (nameMatch) {
      if (fileMatch) {
        files[nameMatch[1]] = { filename: fileMatch[1], buffer: bodyBuf };
      } else {
        fields[nameMatch[1]] = bodyBuf.toString("utf8");
      }
    }
    pos = nextPos;
  }
  return { files, fields };
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Request payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

const INVESTIGATOR_SYSTEM_PROMPT = `You are ULTRA-FAST INVESTIGATOR AI. Priorities: SPEED, ACCURACY, EFFICIENCY.
- FAST MODE (DEFAULT): Answer in 1-3 short, direct sentences (1 sentence for simple questions). Put the answer first. No filler, no intros, no conclusions.
- INVESTIGATION MODE: Activate ONLY when the user explicitly requests deep research, investigation, verification, or detailed analysis.
- Ground every claim in provided data; never invent facts, entities, amounts, dates, or case numbers.`;

function buildGeminiBody(instruction, generationConfig, model) {
  const cfg = { ...generationConfig };
  if (/2\.5/i.test(model) && !cfg.thinkingConfig) {
    cfg.thinkingConfig = { thinkingBudget: cfg._thinkingBudget ?? 0 };
  }
  delete cfg._thinkingBudget;
  return {
    systemInstruction: { parts: [{ text: INVESTIGATOR_SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: instruction }] }],
    generationConfig: cfg,
  };
}

async function streamGeminiModel({ apiKey, model, instruction, generationConfig, onDelta }) {
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(buildGeminiBody(instruction, generationConfig, model)),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, message: `Network error reaching Gemini API: ${err?.message || "connection failed"}` };
  }
  if (!upstream.ok || !upstream.body) {
    const errData = await upstream.json().catch(() => null);
    return { ok: false, status: upstream.status, message: errData?.error?.message || `Gemini API HTTP ${upstream.status}` };
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let emitted = false;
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
      if (!payload || payload === "[DONE]") continue;
      try {
        const json = JSON.parse(payload);
        const parts = json?.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          const delta = parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
          if (delta) { emitted = true; onDelta(delta); }
        }
      } catch { }
    }
  }
  return emitted ? { ok: true, model } : { ok: false, status: 502, message: "Gemini stream returned no text." };
}

async function streamGroqModel({ apiKey, model, instruction, generationConfig, onDelta }) {
  const url = `${GROQ_API_BASE}/chat/completions`;
  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [
          { role: "system", content: INVESTIGATOR_SYSTEM_PROMPT },
          { role: "user", content: instruction },
        ],
        temperature: generationConfig?.temperature ?? 0.15,
        max_tokens: generationConfig?.maxOutputTokens ?? 320,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, message: `Network error reaching Groq API: ${err?.message || "connection failed"}` };
  }
  if (!upstream.ok || !upstream.body) {
    const errData = await upstream.json().catch(() => null);
    return { ok: false, status: upstream.status, message: errData?.error?.message || `Groq API HTTP ${upstream.status}` };
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let emitted = false;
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
      if (!payload || payload === "[DONE]") continue;
      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta?.content || "";
        if (delta) { emitted = true; onDelta(delta); }
      } catch { }
    }
  }
  return emitted ? { ok: true, model } : { ok: false, status: 502, message: "Groq stream returned no text." };
}

async function callGeminiModel({ apiKey, model, instruction, generationConfig, startWith, maxRetries = MAX_RETRIES }) {
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const jitter = Math.floor(Math.random() * 200);
      const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1) + jitter;
      console.warn(`[NETRA AI] Retrying model=${model} (attempt ${attempt}/${MAX_RETRIES}) in ${delay}ms...`);
      await sleep(delay);
    }

    let upstream;
    let data = null;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(buildGeminiBody(instruction, generationConfig, model)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      data = await upstream.json().catch(() => null);
    } catch (err) {
      lastError = {
        status: 502,
        retryable: true,
        message: `Network error reaching Gemini API: ${err?.message || "connection failed"}`,
      };
      console.error(`[NETRA AI] Network error (model=${model}, attempt=${attempt}): ${lastError.message}`);
      continue;
    }

    if (!upstream.ok) {
      const msg = data?.error?.message || `Gemini API returned HTTP ${upstream.status}`;
      const retryable = RETRYABLE_STATUS.has(upstream.status) && !NON_RETRYABLE_STATUS.has(upstream.status);
      lastError = { status: upstream.status, retryable, message: msg };
      console.error(`[NETRA AI] Gemini error (model=${model}, status=${upstream.status}, attempt=${attempt}, retryable=${retryable}): ${msg}`);
      if (!retryable) {
        return { ok: false, ...lastError };
      }
      continue;
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts) || parts.length === 0) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      lastError = {
        status: 502,
        retryable: false,
        message: finishReason
          ? `Gemini returned no text content (finishReason: ${finishReason}).`
          : "Gemini returned an empty or unexpected response.",
      };
      console.error(`[NETRA AI] Empty content (model=${model}, finishReason=${finishReason || "unknown"})`);
      return { ok: false, ...lastError };
    }

    let text = parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("").trim();
    if (startWith && text && !text.startsWith(startWith)) {
      const idx = text.indexOf(startWith);
      if (idx !== -1) text = text.slice(idx);
    }

    return { ok: true, text, model, attempts: attempt + 1 };
  }

  return { ok: false, ...(lastError || { status: 503, retryable: true, message: "Gemini API temporarily unavailable." }) };
}

async function callGroqModel({ apiKey, model, instruction, generationConfig, startWith, maxRetries = MAX_RETRIES }) {
  const url = `${GROQ_API_BASE}/chat/completions`;
  let lastError = null;

  const bodyPayload = {
    model,
    messages: [
      { role: "system", content: INVESTIGATOR_SYSTEM_PROMPT },
      { role: "user", content: instruction },
    ],
    temperature: generationConfig?.temperature ?? 0.2,
    max_tokens: generationConfig?.maxOutputTokens ?? 1024,
  };
  if (Array.isArray(generationConfig?.stopSequences) && generationConfig.stopSequences.length > 0) {
    bodyPayload.stop = generationConfig.stopSequences.slice(0, 4);
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const jitter = Math.floor(Math.random() * 200);
      const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1) + jitter;
      console.warn(`[NETRA AI] Retrying Groq model=${model} (attempt ${attempt}/${maxRetries}) in ${delay}ms...`);
      await sleep(delay);
    }

    let upstream;
    let data = null;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      data = await upstream.json().catch(() => null);
    } catch (err) {
      lastError = {
        status: 502,
        retryable: true,
        message: `Network error reaching Groq API: ${err?.message || "connection failed"}`,
      };
      console.error(`[NETRA AI] Groq network error (model=${model}, attempt=${attempt}): ${lastError.message}`);
      continue;
    }

    if (!upstream.ok) {
      const msg = data?.error?.message || `Groq API returned HTTP ${upstream.status}`;
      const retryable = RETRYABLE_STATUS.has(upstream.status) && !NON_RETRYABLE_STATUS.has(upstream.status);
      lastError = { status: upstream.status, retryable, message: msg };
      console.error(`[NETRA AI] Groq error (model=${model}, status=${upstream.status}, attempt=${attempt}, retryable=${retryable}): ${msg}`);
      if (!retryable) return { ok: false, ...lastError };
      continue;
    }

    let text = String(data?.choices?.[0]?.message?.content || "").trim();
    if (!text) {
      return { ok: false, status: 502, retryable: false, message: "Groq returned an empty response." };
    }
    if (startWith && !text.startsWith(startWith)) {
      const idx = text.indexOf(startWith);
      if (idx !== -1) text = text.slice(idx);
    }

    return { ok: true, text, model, attempts: attempt + 1 };
  }

  return { ok: false, ...(lastError || { status: 503, retryable: true, message: "Groq API temporarily unavailable." }) };
}

async function handleAiGenerate(req, res) {
  const groqKey = process.env.GROQ_API_KEY || "";
  const apiKey = process.env.GEMINI_API_KEY || "";
  if (!groqKey && !apiKey) {
    return sendJson(res, 500, {
      error: "Neither GROQ_API_KEY nor GEMINI_API_KEY is configured on the server. Set one in .env.",
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message || "Bad request" });
  }

  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  if (!instruction) {
    return sendJson(res, 400, { error: "Missing 'instruction' text for AI generation." });
  }

  const isBriefMode = body.mode === "brief";
  const isDeepInvestigation =
    body.mode === "investigation" ||
    Boolean(body.startWith) ||
    (!isBriefMode && /\b(deep\s+research|deep\s+investigation|detailed\s+analysis|full\s+report|investigation\s+mode|comprehensive\s+brief|intelligence\s+brief)\b/i.test(instruction));

  const generationConfig = {
    temperature: isDeepInvestigation ? 0.3 : isBriefMode ? 0.25 : 0.15,
    maxOutputTokens: isDeepInvestigation
      ? Number(process.env.AI_MAX_OUTPUT_TOKENS || process.env.GEMINI_MAX_OUTPUT_TOKENS || 4096)
      : isBriefMode
        ? Number(process.env.AI_BRIEF_MAX_TOKENS || 2048)
        : Number(process.env.AI_FAST_MAX_TOKENS || 320),
    _thinkingBudget: isDeepInvestigation ? 1024 : 0,
  };
  if (Array.isArray(body.stopSequences) && body.stopSequences.length > 0) {
    generationConfig.stopSequences = body.stopSequences.slice(0, 5);
  }

  const maxRetries = isDeepInvestigation ? MAX_RETRIES : 0;
  const geminiCandidates = [...new Set([
    process.env.GEMINI_FAST_MODEL || "",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    process.env.GEMINI_MODEL || "",
    process.env.GEMINI_FALLBACK_MODEL || "",
  ].filter(Boolean))];
  const groqFast = process.env.GROQ_FAST_MODEL || process.env.GROQ_FALLBACK_MODEL || "llama-3.1-8b-instant";
  const groqDeep = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const groqCandidates = [...new Set((isDeepInvestigation ? [groqDeep, groqFast] : [groqFast, groqDeep]).filter(Boolean))];

  // Streaming SSE fast path
  if (body.stream === true) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    const sendSse = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    const onDelta = (delta) => sendSse({ delta });

    let lastErr = null;
    if (apiKey) {
      const triedGem = new Set();
      for (const m of geminiCandidates) {
        triedGem.add(m);
        const r = await streamGeminiModel({ apiKey, model: m, instruction, generationConfig, onDelta });
        if (r.ok) { sendSse({ done: true, model: r.model }); return res.end(); }
        lastErr = r;
        if (r.status === 401 || r.status === 403) break;
      }
      if (lastErr && lastErr.status !== 401 && lastErr.status !== 403) {
        const discoveredGem = await discoverFallbackModels(apiKey, triedGem);
        for (const m of discoveredGem.slice(0, 2)) {
          const r = await streamGeminiModel({ apiKey, model: m, instruction, generationConfig, onDelta });
          if (r.ok) { sendSse({ done: true, model: r.model }); return res.end(); }
          lastErr = r;
        }
      }
    }

    if (groqKey) {
      const triedGroq = new Set();
      for (const m of groqCandidates) {
        triedGroq.add(m);
        const r = await streamGroqModel({ apiKey: groqKey, model: m, instruction, generationConfig, onDelta });
        if (r.ok) { sendSse({ done: true, model: r.model }); return res.end(); }
        lastErr = r;
        if (r.status === 401 || r.status === 403) break;
      }
      if (lastErr && lastErr.status !== 401 && lastErr.status !== 403) {
        const discoveredGroq = await discoverGroqModels(groqKey, triedGroq);
        for (const m of discoveredGroq.slice(0, 3)) {
          const r = await streamGroqModel({ apiKey: groqKey, model: m, instruction, generationConfig, onDelta });
          if (r.ok) { sendSse({ done: true, model: r.model }); return res.end(); }
          lastErr = r;
        }
      }
    }

    sendSse({ error: lastErr?.message || "AI backend unavailable." });
    return res.end();
  }

  // Non-streaming fast path: prefer Gemini Flash when GEMINI_API_KEY is configured
  let lastGemRes = null;
  if (apiKey) {
    const triedGem = new Set();
    for (let i = 0; i < geminiCandidates.length; i++) {
      const m = geminiCandidates[i];
      triedGem.add(m);
      const resGem = await callGeminiModel({
        apiKey,
        model: m,
        instruction,
        generationConfig,
        startWith: body.startWith,
        maxRetries: i === 0 ? maxRetries : 0,
      });
      if (resGem.ok) {
        return sendJson(res, 200, { text: resGem.text, model: resGem.model, provider: "gemini", fallbackUsed: i > 0 });
      }
      lastGemRes = resGem;
      if (resGem.status === 401 || resGem.status === 403) break;
    }
    if (lastGemRes && lastGemRes.status !== 401 && lastGemRes.status !== 403) {
      const discoveredGem = await discoverFallbackModels(apiKey, triedGem);
      for (const m of discoveredGem.slice(0, 2)) {
        const resGem = await callGeminiModel({ apiKey, model: m, instruction, generationConfig, startWith: body.startWith, maxRetries: 0 });
        if (resGem.ok) {
          return sendJson(res, 200, { text: resGem.text, model: resGem.model, provider: "gemini", fallbackUsed: true });
        }
        lastGemRes = resGem;
      }
    }
    if (!groqKey) {
      return sendJson(res, lastGemRes?.status || 503, { error: lastGemRes?.message || "Gemini API unavailable." });
    }
  }

  // Groq provider (primary when only GROQ_API_KEY is set, or fallback when Gemini is unavailable)
  if (groqKey) {
    const triedGroq = new Set();
    let lastGroqRes = null;
    for (let i = 0; i < groqCandidates.length; i++) {
      const m = groqCandidates[i];
      triedGroq.add(m);
      const gRes = await callGroqModel({
        apiKey: groqKey,
        model: m,
        instruction,
        generationConfig,
        startWith: body.startWith,
        maxRetries: i === 0 ? maxRetries : 0,
      });
      if (gRes.ok) {
        return sendJson(res, 200, { text: gRes.text, model: gRes.model, provider: "groq", fallbackUsed: i > 0 });
      }
      lastGroqRes = gRes;
      if (gRes.status === 401 || gRes.status === 403) break;
    }
    if (lastGroqRes && lastGroqRes.status !== 401 && lastGroqRes.status !== 403) {
      const discoveredGroq = await discoverGroqModels(groqKey, triedGroq);
      for (const m of discoveredGroq.slice(0, 3)) {
        const gRes = await callGroqModel({ apiKey: groqKey, model: m, instruction, generationConfig, startWith: body.startWith, maxRetries: 0 });
        if (gRes.ok) {
          return sendJson(res, 200, { text: gRes.text, model: gRes.model, provider: "groq", fallbackUsed: true });
        }
        lastGroqRes = gRes;
      }
    }
    const st = lastGroqRes?.status >= 400 && lastGroqRes.status < 600 ? lastGroqRes.status : 503;
    return sendJson(res, st, { error: lastGroqRes?.message || lastGemRes?.message || "AI backend unavailable." });
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && reqUrl.pathname === "/api/health") {
    const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
    const hasGroqKey = Boolean(process.env.GROQ_API_KEY);
    return sendJson(res, 200, {
      ok: true,
      provider: hasGeminiKey ? "gemini" : "groq",
      model: hasGeminiKey ? (process.env.GEMINI_FAST_MODEL || process.env.GEMINI_MODEL || "gemini-2.5-flash") : (process.env.GROQ_FAST_MODEL || "llama-3.1-8b-instant"),
      fallbackModel: hasGeminiKey ? (process.env.GEMINI_FALLBACK_MODEL || "gemini-2.0-flash") : (process.env.GROQ_MODEL || "llama-3.3-70b-versatile"),
      hasGroqKey,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  }

  if (reqUrl.pathname === "/api/records" || reqUrl.pathname.startsWith("/api/records/")) {
    await handleRecordsApi(req, res, reqUrl, readJsonBody);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/api/ai/generate") {
    await handleAiGenerate(req, res);
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    });
    res.end();
    return;
  }

  if (req.method === "POST" && reqUrl.pathname.replace(/\/+$/, "") === "/api/case/parse-pdf") {
    const ct = String(req.headers["content-type"] || "").toLowerCase();
    let fileName = "uploaded.pdf";
    let buffer = null;

    try {
      if (ct.includes("multipart/form-data")) {
        const rawBuf = await readRawBody(req, 30 * 1024 * 1024);
        const { files } = parseMultipartFormData(rawBuf, req.headers["content-type"]);
        const pdfFile = files.file || Object.values(files)[0];
        if (!pdfFile || !pdfFile.buffer || pdfFile.buffer.length === 0) {
          return sendJson(res, 400, { success: false, error: "No PDF file provided" });
        }
        fileName = pdfFile.filename || "uploaded.pdf";
        if (!fileName.toLowerCase().endsWith(".pdf")) {
          return sendJson(res, 400, { success: false, error: "Only PDF files are supported" });
        }
        buffer = pdfFile.buffer;
      } else {
        const body = await readJsonBody(req, 30 * 1024 * 1024);
        const base64 = typeof body.base64 === "string" ? body.base64.trim() : "";
        if (!base64) {
          return sendJson(res, 400, { success: false, error: "No PDF file provided" });
        }
        fileName = body.fileName || "uploaded.pdf";
        buffer = Buffer.from(base64, "base64");
      }

      const result = await parsePdfToNetraCase({
        buffer,
        fileName,
        geminiKey: process.env.GEMINI_API_KEY || "",
        geminiBase: GEMINI_API_BASE,
        groqKey: process.env.GROQ_API_KEY || "",
        groqBase: GROQ_API_BASE,
      });
      return sendJson(res, 200, {
        success: true,
        message: "PDF processed successfully",
        case_data: result,
        ...result,
      });
    } catch (err) {
      return sendJson(res, 400, { success: false, error: err?.message || "Failed to parse PDF file." });
    }
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("Method Not Allowed");
    return;
  }

  // Block access to sensitive server files
  const relPath = decodeURIComponent(reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname);
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, "");
  const baseName = path.basename(safePath);
  if (baseName.startsWith(".env") || baseName === "server.mjs" || baseName === ".gitignore" || safePath.startsWith("data" + path.sep) || baseName.startsWith(".records")) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return;
  }

  const fullPath = path.join(__dirname, safePath);
  if (!fullPath.startsWith(__dirname)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const headers = { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" };
    if (ext === ".html" || ext === ".js" || ext === ".mjs") {
      headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(fullPath).pipe(res);
  });
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.error(
      `[NETRA] Port ${PORT} is already in use by another server (e.g. npx serve or python http.server).\n` +
      `Close that terminal / stop the process on port ${PORT}, then run: node server.mjs`
    );
    process.exit(1);
  }
  console.error("[NETRA] Server error:", err);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`NETRA server listening on http://localhost:${PORT}`);
});
