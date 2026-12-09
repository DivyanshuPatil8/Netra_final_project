import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";
const tables = ["cases", "persons", "organizations", "locations", "entity_relationships"] as const;
serve(async (req) => { const preflight = handleOptions(req); if (preflight) return preflight;
  try { const { client } = await authenticatedClient(req); const values = await Promise.all(tables.map(async (table) => { const { count, error: databaseError } = await client.from(table).select("id", { count: "exact", head: true }); if (databaseError) throw databaseError; return [table, count || 0] as const; }));
    const { data: recentImports, error: importError } = await client.from("data_import_jobs").select("id,filename,status,created_at,source_id").order("created_at", { ascending: false }).limit(10); if (importError && !importError.message.includes("permission denied")) throw importError;
    return json({ success: true, data: { totals: Object.fromEntries(values), recent_imports: recentImports || [] }, metadata: { classifications: ["REAL_PUBLIC_DATA", "ANONYMIZED_PUBLIC_DATA", "AGGREGATE_STATISTICS", "USER_UPLOADED_DATA", "DEMO_ONLY"] } });
  } catch (caught) { const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED"; return error(unauthenticated ? "UNAUTHENTICATED" : "DASHBOARD_FAILED", unauthenticated ? "Authentication required" : "Dashboard could not be loaded", unauthenticated ? 401 : 500); }
});
