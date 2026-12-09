import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";
const tables = ["persons", "organizations", "vehicles", "locations", "cases", "events"] as const;
const fields = { persons: "full_name", organizations: "organization_name", vehicles: "registration_number", locations: "location_name", cases: "case_number", events: "event_name" };
const supportedFilters = { persons: [], organizations: [], vehicles: [], locations: ["state", "district", "city"], cases: ["state", "district", "crime_type"], events: [] } as const;
serve(async (req) => {
  const preflight = handleOptions(req); if (preflight) return preflight;
  try {
    const { client } = await authenticatedClient(req); const url = new URL(req.url); const query = (url.searchParams.get("q") || "").trim();
    if (query.length < 2 || query.length > 200) return error("VALIDATION_ERROR", "q must contain 2–200 characters");
    const requested = url.searchParams.get("entity_type"); const selected = requested ? tables.filter((table) => table === requested) : tables;
    if (!selected.length) return error("VALIDATION_ERROR", "Unsupported entity_type");
    const rows: unknown[] = [];
    for (const table of selected) { let request = client.from(table).select(`id,source_id,source_url,${fields[table]},data_sources(source_name,dataset_name,dataset_version,source_url)`).ilike(fields[table], `%${query.replace(/[%_]/g, "\\$&")}%`).limit(25); for (const filter of supportedFilters[table]) { const value = url.searchParams.get(filter); if (value) request = request.eq(filter, value); } const { data, error: databaseError } = await request; if (databaseError) throw databaseError; rows.push(...(data || []).map((row) => ({ ...row, label: row[fields[table]], entity_type: table.slice(0, -1), provenance: row.data_sources }))); }
    return json({ success: true, data: { query, results: rows }, metadata: { count: rows.length } });
  } catch (caught) { const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED"; return error(unauthenticated ? "UNAUTHENTICATED" : "SEARCH_FAILED", unauthenticated ? "Authentication required" : "Search could not be completed", unauthenticated ? 401 : 500); }
});
