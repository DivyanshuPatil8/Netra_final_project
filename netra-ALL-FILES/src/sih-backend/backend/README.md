# SIH26189 Backend

This project implements a production-oriented backend for the Smart India Hackathon problem statement SIH26189. It is designed for law-enforcement-oriented network analysis while remaining compliant with the requirement to use only public, legitimate, and anonymized datasets.

## Goals

- Maintain a normalized relational schema built around persons, cases, organizations, vehicles, locations, communications, and evidence provenance.
- Preserve source provenance and auditability for every record.
- Support graph traversal, advanced search, suspicious pattern detection, and dashboard analytics.
- Enforce RBAC and RLS through Supabase patterns.
- Keep the architecture modular so additional public datasets can be integrated later.

## Project Structure

- `supabase/migrations` — PostgreSQL schema and RLS migration scripts.
- `supabase/functions` — Edge function stubs for search, import, graph, analysis, and AI workflows.
- `src/` — Python modules for ingestion, normalization, graph operations, analytics, AI reasoning, and testing utilities.
- `tests/` — Integration and validation tests.
- `docs/` — API and operational documentation.

## Data Handling Rules

- No fake criminal records.
- Only real public, aggregate, or anonymized legitimate datasets may be used.
- Missing fields remain `NULL`.
- Aggregate NCRB statistics remain aggregate; they are not treated as individual FIRs or person records.
- All records carry `source_id` and provenance metadata.

## Quick Start

1. Create a new Supabase project.
2. Install the Supabase CLI, run `supabase start`, then apply migrations with `supabase db reset` (local) or `supabase db push` (linked project).
3. Configure Supabase environment variables.
4. Create staff users with Supabase Auth, then assign a role in `public.user_profiles` using a privileged admin workflow. New users default to no profile and therefore no data access.
5. Install Python dependencies via `py -m pip install -r requirements.txt` and run `py -m pytest`.

## Environment Variables

Copy `.env.example` to a private `.env` file on server-side tooling only.

```bash
SUPABASE_URL=your_supabase_url
SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
DATABASE_URL=postgresql://user:pass@host:5432/postgres
```

> Do not expose service-role credentials to the frontend. Edge Functions use the caller's JWT and RLS; only a server-side import worker should ever use the service-role key.

## Operational safeguards

- Migrations contain schema only—there are no fabricated people, FIRs, phone numbers, transactions, or relationships.
- Importers require `source_id`, name, URL, and a data classification. Invalid and duplicate rows are reported, not inserted.
- NCRB court disposal data belongs in `ncrb_court_disposal_statistics`; it must not be mapped to individual case or person tables.
- Graph traversal is capped at depth 3 by both the RPC and Edge Function.
- Dataset files are held in the private `dataset-imports` Storage bucket. An admin obtains a one-time upload URL from `import-dataset`; a trusted backend worker performs the parse and writes the import outcome.
- [import_worker.py](src/ingestion/import_worker.py) is the trusted worker entry point. Run it only with server-side Supabase credentials and a reviewed entity mapping; it prevents aggregate NCRB data from entering person/case tables.
- `entity-profile` returns the complete entity record plus one-hop graph links and source/dataset provenance. `global-search` supports `entity_type`, and applicable `state`, `district`, `city`, and `crime_type` filters.
- Saved reports contain only workspace references. They must never add unsupported accusations or inferred criminal records.

## API Response Envelope

```json
{
  "success": true,
  "data": {},
  "metadata": {}
}
```

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable message"
  }
}
```

## Notes

This repository provides the backend architecture, migration scripts, and Python validation modules needed to implement the SIH26189 solution in a Supabase-based environment. For full runtime deployment, connect this project to a live Supabase instance and apply the migration files there.
