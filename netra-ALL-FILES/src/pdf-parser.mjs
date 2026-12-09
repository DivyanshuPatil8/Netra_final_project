import zlib from "node:zlib";

function decodePdfLiteralString(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (next === "\r" || next === "\n") {
      if (next === "\r" && raw[i + 1] === "\n") i++;
    } else if (next >= "0" && next <= "7") {
      let oct = next;
      for (let k = 0; k < 2 && raw[i + 1] >= "0" && raw[i + 1] <= "7"; k++) {
        oct += raw[++i];
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  if (out.length >= 2 && out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let u16 = "";
    for (let i = 2; i + 1 < out.length; i += 2) {
      u16 += String.fromCharCode((out.charCodeAt(i) << 8) | out.charCodeAt(i + 1));
    }
    return u16;
  }
  return out;
}

function decodePdfHexString(hex) {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  const bytes = [];
  for (let i = 0; i < clean.length; i += 2) {
    const pair = clean.slice(i, i + 2).padEnd(2, "0");
    bytes.push(parseInt(pair, 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let u16 = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      u16 += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return u16;
  }
  return bytes.map((b) => (b >= 32 && b <= 126) || b === 10 || b === 13 || b === 9 ? String.fromCharCode(b) : " ").join("");
}

function extractTextFromContentStream(streamText) {
  const chunks = [];
  const btEtRegex = /BT\b([\s\S]*?)\bET/g;
  let block;
  while ((block = btEtRegex.exec(streamText)) !== null) {
    const body = block[1];
    const lineParts = [];
    // Match TJ arrays [...] TJ or single Tj / ' / "
    const opRegex = /\[((?:[^\]\\]|\\.|(?:\([^)]*\)))*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    let m;
    while ((m = opRegex.exec(body)) !== null) {
      if (m[1] !== undefined) {
        const inner = m[1];
        const partRegex = /\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
        let p;
        let arrText = "";
        while ((p = partRegex.exec(inner)) !== null) {
          if (p[1] !== undefined) arrText += decodePdfLiteralString(p[1]);
          else if (p[2] !== undefined) arrText += decodePdfHexString(p[2]);
          else if (p[3] !== undefined && Number(p[3]) < -160) arrText += " ";
        }
        if (arrText.trim()) lineParts.push(arrText);
      } else if (m[2] !== undefined) {
        const s = decodePdfLiteralString(m[2]);
        if (s.trim()) lineParts.push(s);
      } else if (m[3] !== undefined) {
        const s = decodePdfHexString(m[3]);
        if (s.trim()) lineParts.push(s);
      }
    }
    if (lineParts.length) chunks.push(lineParts.join(" ").replace(/\s+/g, " ").trim());
  }
  return chunks.join("\n").trim();
}

export function extractPdfTextNative(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    throw new Error("Empty or invalid PDF file.");
  }
  const header = buffer.subarray(0, 16).toString("latin1");
  if (!header.includes("%PDF-")) {
    throw new Error("Invalid PDF file: missing %PDF- signature.");
  }
  const raw = buffer.toString("latin1");
  if (!raw.includes("%%EOF") && !raw.includes("endobj")) {
    throw new Error("Corrupted PDF file: missing PDF object structure.");
  }
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(raw)) {
    throw new Error("This PDF is encrypted or password-protected. Please upload an unlocked PDF.");
  }

  const pageTexts = [];
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let m;
  while ((m = streamRegex.exec(raw)) !== null) {
    const dict = m[1];
    const streamStr = m[2];
    if (/\/Subtype\s*\/Image\b/.test(dict)) continue;

    let decoded = streamStr;
    if (/\/FlateDecode\b/.test(dict)) {
      const start = m.index + m[0].indexOf("stream") + 6;
      const offset = raw[start] === "\r" && raw[start + 1] === "\n" ? 2 : raw[start] === "\n" ? 1 : 0;
      const end = m.index + m[0].lastIndexOf("endstream");
      const slice = buffer.subarray(start + offset, end);
      try {
        decoded = zlib.inflateSync(slice).toString("latin1");
      } catch {
        try {
          decoded = zlib.inflateRawSync(slice).toString("latin1");
        } catch {
          continue;
        }
      }
    }
    const text = extractTextFromContentStream(decoded);
    if (text && text.length > 1) {
      pageTexts.push(text);
    }
  }

  const combined = pageTexts.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join("\n\n");
  return {
    pageCount: Math.max(1, (raw.match(/\/Type\s*\/Page\b/g) || []).length || pageTexts.length),
    extractedPages: pageTexts.length,
    text: combined,
    isLikelyScanned: combined.replace(/\s+/g, "").length < 20,
  };
}

const PDF_CASE_PROMPT = `You are a forensic and customer-case extraction engine for the NETRA / Jio Case Management System.
Extract ONLY facts explicitly present in the provided PDF document (including OCR of scanned pages and tables). Do NOT invent any entities, IDs, amounts, dates, or relationships.

Return ONLY valid JSON (no markdown fences) matching this schema:
{
  "caseId": "string or empty",
  "caseName": "string or empty",
  "summary": "1-3 sentence factual summary",
  "cases": [{"caseId": "", "customerName": "", "age": "", "mobileNumber": "", "city": "", "jioServiceType": "", "complaintCategory": "", "complaintDescription": "", "caseRegistrationDate": "", "caseStatus": "", "assignedSupportAgent": "", "resolutionDetails": ""}],
  "firs": [{"id": "FIR number/title", "date": "", "station": "", "sections": "", "summary": ""}],
  "people": [{"name": "full name", "alias": "", "role": "accused|suspect|convicted|witness|victim|complainant|associate|official|unknown"}],
  "organisations": [{"name": "company/org/police unit", "type": "company|police|bank|other"}],
  "accounts": [{"name": "account number or UPI ID", "bank": ""}],
  "phones": [{"number": "phone/IMEI"}],
  "locations": [{"name": "city/address"}],
  "vehicles": [{"registration": "plate number"}],
  "transactions": [{"from": "", "to": "", "amount": 0, "date": "", "reference": ""}],
  "relationships": [{"from": "", "to": "", "type": "RELATIVE|ASSOCIATED|MEMBER_OF|CALLED|TRANSACTED|MET_AT|DIRECTS|INTERMEDIARY|CO_ACCUSED|NAMED_IN|LOCATED_AT|USES", "evidence": ""}],
  "timeline": [{"date": "", "event": ""}],
  "extractedText": "clean multi-page text with page markers if scanned"
}`;

export async function parsePdfToNetraCase({ buffer, fileName, geminiKey, geminiBase, groqKey, groqBase }) {
  const native = extractPdfTextNative(buffer);
  const baseName = String(fileName || "Uploaded Case").replace(/\.pdf$/i, "");
  let lastGeminiErr = "";

  // Prefer Gemini Flash native PDF/OCR extraction when GEMINI_API_KEY is configured
  if (geminiKey) {
    const geminiModels = [...new Set([
      process.env.GEMINI_FAST_MODEL || "",
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      process.env.GEMINI_MODEL || "",
    ].filter(Boolean))];

    for (const model of geminiModels) {
      try {
        const url = `${geminiBase}/models/${encodeURIComponent(model)}:generateContent`;
        const generationConfig = {
          temperature: 0.1,
          maxOutputTokens: 4096,
        };
        if (/2\.5/i.test(model)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        const resp = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { text: PDF_CASE_PROMPT },
                  {
                    inlineData: {
                      mimeType: "application/pdf",
                      data: buffer.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig,
          }),
          signal: AbortSignal.timeout(30000),
        });

        if (!resp.ok) {
          const errData = await resp.json().catch(() => null);
          lastGeminiErr = errData?.error?.message || `HTTP ${resp.status}`;
          console.warn(`[NETRA PDF] Gemini ${model} error: ${lastGeminiErr}`);
          if (resp.status === 401 || resp.status === 403) break;
          continue;
        }

        const data = await resp.json().catch(() => null);
        const rawOut = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("") || "";
        const cleaned = rawOut.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
        const s = cleaned.indexOf("{");
        const e = cleaned.lastIndexOf("}");
        if (s !== -1 && e !== -1) {
          const parsed = JSON.parse(cleaned.slice(s, e + 1));
          return {
            ok: true,
            caseId: parsed.caseId || `PDF_${Date.now().toString(36).toUpperCase()}`,
            caseName: parsed.caseName || baseName,
            pageCount: native.pageCount,
            ocrUsed: native.isLikelyScanned,
            rawText: native.text || parsed.extractedText || parsed.summary || "",
            structured: parsed,
          };
        }
      } catch (err) {
        lastGeminiErr = err?.message || String(err);
        console.warn(`[NETRA PDF] Gemini ${model} skipped/failed: ${lastGeminiErr}`);
      }
    }
  }

  // If scanned PDF with no extractable text and Gemini OCR failed
  if (native.isLikelyScanned) {
    const reason = lastGeminiErr ? ` (Gemini OCR error: ${lastGeminiErr})` : "";
    throw new Error(
      `This PDF appears to be scanned/image-only with no embedded text${reason}. Ensure GEMINI_API_KEY is valid and online for OCR, or upload a text-searchable PDF.`
    );
  }

  // Fallback: structure extracted PDF text via Groq if available
  if (groqKey) {
    try {
      const url = `${groqBase}/chat/completions`;
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: process.env.GROQ_FAST_MODEL || "llama-3.1-8b-instant",
          temperature: 0.1,
          max_tokens: 3072,
          messages: [
            { role: "system", content: PDF_CASE_PROMPT },
            { role: "user", content: native.text.slice(0, 18000) },
          ],
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        const rawOut = String(data?.choices?.[0]?.message?.content || "").trim();
        const s = rawOut.indexOf("{");
        const e = rawOut.lastIndexOf("}");
        if (s !== -1 && e !== -1) {
          const parsed = JSON.parse(rawOut.slice(s, e + 1));
          return {
            ok: true,
            caseId: parsed.caseId || `PDF_${Date.now().toString(36).toUpperCase()}`,
            caseName: parsed.caseName || baseName,
            pageCount: native.pageCount,
            ocrUsed: false,
            rawText: native.text,
            structured: parsed,
          };
        }
      }
    } catch (err) {
      console.warn(`[NETRA PDF] Groq structuring skipped/failed: ${err?.message || err}`);
    }
  }

  // Pure native text fallback (no LLM key needed)
  return {
    ok: true,
    caseId: `PDF_${Date.now().toString(36).toUpperCase()}`,
    caseName: baseName,
    pageCount: native.pageCount,
    ocrUsed: false,
    rawText: native.text,
    structured: null,
  };
}
