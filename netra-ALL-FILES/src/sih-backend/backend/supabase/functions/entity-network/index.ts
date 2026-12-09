import { authenticatedClient, error, handleOptions, json } from "../shared/http.ts";
serve(async (req) => { const preflight = handleOptions(req); if (preflight) return preflight;
  try { const { client } = await authenticatedClient(req); const payload = await req.json(); const depth = Number(payload.depth ?? 1);
    if (!payload.entity_type || !payload.entity_id || !Number.isInteger(depth) || depth < 1 || depth > 3) return error("VALIDATION_ERROR", "entity_type, entity_id and depth (1–3) are required");
    const { data, error: databaseError } = await client.rpc("entity_network", { p_entity_type: payload.entity_type, p_entity_id: payload.entity_id, p_depth: depth }); if (databaseError) throw databaseError;
    const graph = Array.isArray(data) ? data[0] : data; return json({ success: true, data: { nodes: graph?.nodes ?? [], edges: graph?.edges ?? [] }, metadata: graph?.metadata ?? { depth, total_nodes: 0, total_edges: 0 } });
  } catch (caught) { const unauthenticated = caught instanceof Error && caught.message === "UNAUTHENTICATED"; return error(unauthenticated ? "UNAUTHENTICATED" : "NETWORK_FAILED", unauthenticated ? "Authentication required" : "Network query could not be completed", unauthenticated ? 401 : 500); }
});
