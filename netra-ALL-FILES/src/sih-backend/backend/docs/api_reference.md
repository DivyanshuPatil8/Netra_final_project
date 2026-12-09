# API Reference

## Response Envelope

All API responses follow the same envelope:

```json
{
  "success": true,
  "data": {},
  "metadata": {}
}
```

Error responses:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable message"
  }
}
```

## Core Endpoints

- `GET /api/v1/dashboard`
- `GET /api/v1/search/global`
- `GET /api/v1/search/entity`
- `GET /api/v1/search/case`
- `GET /api/v1/network/{entity_type}/{entity_id}`
- `POST /api/v1/import/csv`
- `POST /api/v1/import/json`
- `POST /api/v1/import/xlsx`
- `POST /api/v1/ai/extract-entities`
- `POST /api/v1/ai/summarize-case`

- `GET /functions/v1/dashboard`
- `POST /functions/v1/analyze-network`
- `POST /functions/v1/detect-patterns`
- `POST /functions/v1/entity-resolution`
- `POST /functions/v1/generate-report`
- `POST /functions/v1/entity-profile`

Supabase Edge Function equivalents are `global-search`, `case-search`, `entity-network`, and `import-dataset`. They require an authenticated Supabase JWT. Graph calls accept `{ "entity_type": "person", "entity_id": "uuid", "depth": 1 }`; depth is limited to 1–3.

`import-dataset` creates an auditable pending job only. A privileged, server-side worker must parse the Storage object, validate its provenance, and update counts/error logs. It must never accept a service-role key from a browser.

All Edge Functions return the success/error envelope. The AI endpoint is deliberately deterministic until a reviewed grounding provider is configured: it only returns submitted, provenance-bearing evidence and labels unsupported conclusions `UNKNOWN`.

## Evidence Requirements

Every analytic result must include:

- source
- dataset
- original record
- source URL
- confidence

This guarantees investigators can trace the result to a public or anonymized source.

Phone, transaction, and communication data are never available to `viewer` accounts. They require an authenticated `admin`, `investigator`, or `analyst` role, and records must link to a registered source.
