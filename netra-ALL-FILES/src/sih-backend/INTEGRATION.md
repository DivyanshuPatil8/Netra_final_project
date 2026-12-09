# Connecting the SIH26189 backend to the NETRA frontend

**Status: not connected.** The backend in this folder is an architecture skeleton, not a running
service. Nothing in it can be reached from the NETRA generator until a Supabase project exists and
the functions are deployed. The read-only client that will talk to it is already written —
`src/backend-api.js` — but it is deliberately **not imported by the app**, so the frontend is
untouched and behaves exactly as before.

## What this folder actually is

| Path | What it is | Runs? |
| --- | --- | --- |
| `backend/supabase/migrations/*.sql` | PostgreSQL schema, RLS policies, RPCs, storage buckets | only after `supabase db push` |
| `backend/supabase/functions/*/index.ts` | 11 Deno Edge Functions = the real HTTP API | only after `supabase functions deploy` |
| `backend/src/**/*.py` | Python modules for ingestion / normalisation / graph / analytics | **no entry point** — no `main.py`, no uvicorn app; `search_api.py` returns empty stubs |
| `backend/tests/*.py` | pytest suites for the Python modules | yes, locally |
| `backend/*.pyc`, `pytest_cache/`, `venv/pyvenv.cfg` | build/cache artefacts that were copied along | never |

There is no FastAPI server to start. `requirements.txt` lists FastAPI and uvicorn, but the Python
tree has no ASGI application, so the only callable API surface is the Edge Functions.

## Why it cannot be connected yet

1. **No deployment.** `backend/env.example` holds placeholders (`https://your-project.supabase.co`,
   `your-anon-key`). A real project URL + anon key is required before a single request can succeed.
2. **Every function requires an authenticated user.** `supabase/config.toml` sets
   `verify_jwt = true` for all 11 functions and `_shared/http.ts` rejects any request without a
   valid Supabase Auth JWT (`authenticatedClient`). A browser therefore needs a sign-in flow
   (email/password or magic link) — that is a frontend feature, and you asked me not to change the
   frontend.
3. **No data.** The backend's own policy is "no fake criminal records; only real public,
   aggregate or anonymised datasets", and importers must run server-side with the service-role key.
   NETRA's demo corpus is synthetic by design, so it can never be pushed into these tables — the two
   halves share a domain, not a dataset.

## Deploy blocker found and fixed

All 11 Edge Functions imported `../_shared/http.ts`, but the helper lived at
`supabase/functions/shared/http.ts` (no underscore). With the imports as written, **every function
would fail to bundle at deploy time.** The imports now point at the folder that exists
(`../shared/http.ts`).

Note: Supabase's convention for a shared, non-deployed folder is `_shared`. This workspace's file
service rejects path segments starting with `_`, so the folder could not be renamed here — rename it
to `_shared` and restore the underscore in the imports in your own repository if you want to follow
the convention.

## API surface (all responses use the `{success, data, metadata}` / `{success, error:{code,message}}` envelope)

| Edge Function | Method | Input | NETRA frontend feature it would feed |
| --- | --- | --- | --- |
| `dashboard` | GET | — | Overview KPI cards (`data.totals`, `data.recent_imports`) |
| `global-search` | GET | `q` (2–200 chars), `entity_type`, `state`, `district`, `city`, `crime_type` | top-bar `#searchBox` + Graph Filters |
| `case-search` | GET | `state`, `district`, `crime_type`, `crime_category`, `status`, `year`, `case_number` | Data & Extraction → case table |
| `entity-profile` | POST | `{entity_type, entity_id}` | investigation console (right-hand dossier) |
| `entity-network` | POST | `{entity_type, entity_id, depth 1–3}` | Network Graph |
| `analyze-network` | POST | — | Structural Analytics (degree + communities) |
| `detect-patterns` | POST | — | Pattern Detection (`REPEATED_CONNECTION` only) |
| `entity-resolution` | POST | `{entity_a:{id,label}, entity_b:{id,label}}` | Parameters & Entities → add/link flow |
| `generate-report` | POST | `{investigation_id}` | Case Brief |
| `ai-analysis` | POST | `{evidence:[{source_id,source_name,source_url,record_id?,statement?}]}` (1–50) | Investigator Copilot (grounded, returns `UNKNOWN` without a reviewed provider) |
| `import-dataset` | POST | `{source_id, filename, data_class}` | Data & Extraction → "Add intelligence" intake (returns a signed upload URL) |

## Activating it

1. Create the Supabase project, then `supabase db push` and `supabase functions deploy`.
2. Create a staff user and assign a role row in `public.user_profiles` — new users have no profile
   and therefore no data access.
3. In the generator console (or from code):
   `NETRA_API.setConfig({ url: "https://<project>.supabase.co", anonKey: "<anon key>", jwt: "<user JWT>" })`
   then `await NETRA_API.probe()`.
4. Decide how the frontend gets its JWT. Options: a small sign-in panel (a real frontend change), or
   an existing session token pasted in by the operator.

`src/backend-api.js` exposes `status()`, `probe()`, one wrapper per endpoint above, and a
`BackendError` carrying `code`/`status`. It persists config to `localStorage["netra.backend"]` and
never reads a key from source — anon keys and JWTs must be supplied at runtime.

## Housekeeping

`src/` ships publicly with the generator and counts against its storage quota. The compiled
`__pycache__`/`.pyc` files, `pytest_cache/` and `venv/pyvenv.cfg` that were copied into this tree are
regenerable artefacts and do not belong there; delete them before the generator is saved.
