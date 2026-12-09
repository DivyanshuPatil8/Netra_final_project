import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";

type Evidence = { source_id: string; source_name: string; source_url: string; record_id?: string; statement?: string };

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

async function analyzeWithGemini(evidence: Evidence[], facts: string[]): Promise<{ text: string; model: string } | null> {
  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) return null;

  const model = Deno.env.get("GEMINI_MODEL") || "gemini-3.8-flash";
  const systemInstruction =
    "You are NETRA Investigator AI. Analyze ONLY the supplied source-backed evidence entries. " +
    "Never invent people, case numbers, dates, or assert criminal guilt. " +
    "Clearly separate documented facts from investigative leads and unknown information.";

  const userPrompt =
    `Supplied evidence entries (${evidence.length}):\n` +
    JSON.stringify(evidence.map(({ source_id, source_name, source_url, record_id, statement }) => ({
      source_id,
      source_name,
      source_url,
      record_id,
      statement,
    }))) +
    (facts.length ? `\n\nExtracted statements:\n${facts.join("\n")}` : "") +
    "\n\nProvide a thorough, well-structured investigative synthesis detailing documented facts, patterns, leads, and missing information.";

  try {
    const response = await fetch(`${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 4096 },
      }),
    });

    if (!response.ok) return null;
    const payload = await response.json();
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    const text = parts.map((p: { text?: string }) => p?.text ?? "").join("").trim();
    return text ? { text, model } : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  try {
    await authenticatedClient(req);
    const payload = await req.json();
    const evidence = Array.isArray(payload.evidence) ? (payload.evidence as Evidence[]) : [];
    if (
      !evidence.length ||
      evidence.length > 50 ||
      evidence.some((item) => !item.source_id || !item.source_name || !item.source_url)
    ) {
      return error(
        "VALIDATION_ERROR",
        "Provide 1–50 evidence entries, each with source_id, source_name, and source_url",
      );
    }

    const facts = evidence
      .filter((item) => typeof item.statement === "string" && item.statement.trim())
      .map((item) => item.statement!.trim())
      .slice(0, 20);

    const geminiResult = await analyzeWithGemini(evidence, facts);

    return json({
      success: true,
      data: {
        finding: facts.length ? facts : "No factual statement was supplied with the cited evidence.",
        evidence: evidence.map(({ source_id, source_name, source_url, record_id }) => ({
          source_id,
          source_name,
          source_url,
          record_id,
        })),
        inference: geminiResult
          ? geminiResult.text
          : "UNKNOWN: no model-generated conclusion is returned without a configured GEMINI_API_KEY.",
        missing_information: "Relationship nature, identity resolution, and facts absent from the cited records remain unknown.",
        confidence: "Evidence-dependent",
      },
      metadata: geminiResult
        ? { mode: "gemini-grounded", provider: "google-gemini", model: geminiResult.model, evidence_count: evidence.length }
        : { mode: "deterministic-grounded", evidence_count: evidence.length },
    });
  } catch (caught) {
    const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED";
    return error(
      unauthenticated ? "UNAUTHENTICATED" : "AI_ANALYSIS_FAILED",
      unauthenticated ? "Authentication required" : "Evidence analysis could not be completed",
      unauthenticated ? 401 : 500,
    );
  }
});
