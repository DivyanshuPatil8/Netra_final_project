import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

export const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
export function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
export function error(code: string, message: string, status = 400) { return json({ success: false, error: { code, message } }, status); }
export async function authenticatedClient(req: Request) {
  const authorization = req.headers.get("Authorization");
  if (!authorization) throw new Error("UNAUTHENTICATED");
  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) throw new Error("UNAUTHENTICATED");
  return { client, user };
}
export function handleOptions(req: Request) { return req.method === "OPTIONS" ? new Response("ok", { headers: corsHeaders }) : null; }
