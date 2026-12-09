import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";
serve(async (req) => { const preflight = handleOptions(req); if (preflight) return preflight;
  try { const { client } = await authenticatedClient(req); const url = new URL(req.url); let query = client.from("cases").select("id,case_number,fir_number,case_title,crime_type,crime_category,district,state,status,incident_date,source_id,source_name,source_url").limit(100);
    for (const key of ["state", "district", "crime_type", "crime_category", "status"]) { const value = url.searchParams.get(key); if (value) query = query.eq(key, value); }
    const year = url.searchParams.get("year"); if (year && !/^\d{4}$/.test(year)) return error("VALIDATION_ERROR", "year must be four digits"); if (year) query = query.gte("incident_date", `${year}-01-01`).lte("incident_date", `${year}-12-31`);
    const number = url.searchParams.get("case_number"); if (number) query = query.ilike("case_number", `%${number.replace(/[%_]/g, "\\$&")}%`);
    const { data, error: databaseError } = await query; if (databaseError) throw databaseError; return json({ success: true, data: { results: data || [] }, metadata: { count: data?.length || 0 } });
  } catch (caught) { const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED"; return error(unauthenticated ? "UNAUTHENTICATED" : "CASE_SEARCH_FAILED", unauthenticated ? "Authentication required" : "Case search could not be completed", unauthenticated ? 401 : 500); }
});
