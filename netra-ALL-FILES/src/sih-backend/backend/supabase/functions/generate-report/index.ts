import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";
serve(async (req) => { const preflight = handleOptions(req); if (preflight) return preflight;
  try { const { client, user } = await authenticatedClient(req); const payload = await req.json(); if (!payload.investigation_id) return error("VALIDATION_ERROR", "investigation_id is required");
    const { data: investigation, error: investigationError } = await client.from("investigations").select("id,title,description,status,created_at,updated_at").eq("id", payload.investigation_id).single(); if (investigationError || !investigation) return error("NOT_FOUND", "Investigation was not found", 404);
    const [{ data: entities }, { data: notes }] = await Promise.all([client.from("investigation_entities").select("entity_type,entity_id,notes,created_at").eq("investigation_id", investigation.id), client.from("investigation_notes").select("note,created_at").eq("investigation_id", investigation.id)]);
    const report = { report_version: 1, generated_at: new Date().toISOString(), investigation, entities: entities || [], notes: notes || [], conclusions: [], evidence_notice: "This report contains saved workspace references only. Any analytical conclusion must cite source records and distinguish FACT, INFERENCE, and UNKNOWN." };
    const { data, error: writeError } = await client.from("generated_reports").insert({ investigation_id: investigation.id, generated_by: user.id, report }).select("id,created_at").single(); if (writeError) throw writeError;
    return json({ success: true, data: { ...data, report }, metadata: { conclusion_status: "UNKNOWN" } }, 201);
  } catch (caught) { const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED"; return error(unauthenticated ? "UNAUTHENTICATED" : "REPORT_FAILED", unauthenticated ? "Authentication required" : "Report could not be generated", unauthenticated ? 401 : 500); }
});
