# NETRA — Specification

Source requirement: **MHA / NCRB problem statement ID 26189** — *AI-Powered Criminal Network
Analysis System* (National Crime Records Bureau, Women Safety Division; category Software;
theme Blockchain & Cybersecurity).

> "Develop an AI-powered system that automatically analyzes structured and unstructured
> crime-related data to uncover criminal networks, identify key influencers, detect suspicious
> patterns, and provide actionable intelligence for investigators."

This document records the requirement → feature mapping so it survives any loss of chat history.

## 1. Collect and process data from multiple sources

The system models each source as a first-class record type and keeps per-claim **provenance**
(which source document, which line, which extraction method) on every node and edge.

| Source named in the brief | How it is handled |
| --- | --- |
| FIRs and police reports | `firs` records; free text parsed for persons, addresses, vehicles, sections |
| Call Detail Records (CDRs) | `calls` records → `CALLED` edges with duration/frequency weights |
| Financial transaction records | `txns` records → `TRANSACTED` edges with amount aggregation |
| Surveillance reports | `sightings` records → `SEEN_AT` / co-location links, ANPR vehicle reads |
| Social media intelligence | ingestible as a document type; produces `ASSOCIATED` / `MENTIONED` links |
| Criminal history databases | `convictions` / `arrests` → `CONVICTED` / `ARRESTED` + recidivism features |
| Intelligence agency reports | `intel` notes, parsed like FIRs, flagged source = intelligence |

Ingestion paths: the built-in demonstration corpus, pasted free text, file upload
(`.txt/.csv/.json/.md`) with automatic CSV/JSON column mapping, and an LLM deep-extraction pass for
text the rules miss.

## 2. Extract important entities

`src/extract.js` + `src/ingest.js` recognise and canonicalise:

- **People** — Indian name lexicon + titles/aliases/nicknames, with fuzzy + alias resolution into
  one identity (so "V. Chauhan", "Vikram Chauhan", "Vicky" collapse to one node when evidence
  supports it).
- **Locations** — city/address lexicon plus coordinates (used for travel and co-location checks).
- **Vehicles** — registration-number grammar (`normalizeVehicle`) with ANPR sightings.
- **Phone numbers** — E.164-ish normalisation so the same handset is one node.
- **Bank accounts / financial channels** — account identifiers, IFSC, mule and shell accounts.
- **Organisations** — incl. shell/front companies and known criminal syndicates.
- **Events / documents** — FIRs, intel notes, sightings, arrests, convictions.

Every extraction reports the method (rule / registry-match / LLM) and the source span.

## 3. Relationship maps

All entities are fused into a single `CrimeGraph`. Node types: person, organisation, location,
phone, bank account, vehicle, incident/FIR, document, cash/asset. Edge vocabulary:
`CALLED`, `TRANSACTED`, `ASSOCIATED`, `RELATIVE`, `MEMBER_OF`, `USES`, `OWNS`, `LOCATED_AT`,
`NAMED_IN`, `MET_AT`, `DIRECTS`, `CONVICTED`, `INTERMEDIARY`, `CO_ACCUSED`.
Duplicate evidence is aggregated (weight = evidence strength, count = how many records).
Views: force-directed **network graph**, per-entity **neighbourhood inspector**, and
shortest-**path tracing** between any two entities.

## 4. Identify key individuals

`src/analytics.js` computes, over a configurable weighted projection:

- **PageRank** (influence / brokerage),
- **Betweenness** (Brandes, hop-cost) — who sits on the paths between otherwise separate crews,
- **Closeness**, **degree**, **k-core** (inner circle vs periphery),
- **Articulation points and bridges** — a single person whose removal fragments a network,
- **Louvain communities** with modularity, cohesion, composition and lead actors.

A **top-ranked actors** table and the inspector rank each entity and explain *why* it scores high.

## 5. Detect suspicious patterns

`src/patterns.js` ships **12 detectors**, each emitting severity, evidence and the entities involved:

1. Structuring / smurfing (deposits sized just under the reporting threshold)
2. Circular fund flow (A→B→C→A layering cycles)
3. Layered transfers through shell accounts
4. Money-mule patterns (many in, few out / rapid pass-through)
5. Burner-handset behaviour (short-lived phones, sequential SIM rings)
6. Broker / intermediary identification (high betweenness between otherwise disconnected crews)
7. Temporal bursts (call/transaction activity spikes)
8. Night-time activity concentration
9. Shell-company clusters (shared addresses/directors)
10. Co-accused cliques (repeated joint FIR appearances)
11. Impossible travel (physically inconsistent sightings)
12. Repeat offenders (recidivism from criminal-history records)

Findings are ranked by severity, filterable, and each links back to its evidence.

## 6. Assist investigators — visual and analytical insight

- Nine views: Overview, Network Graph, Structural Analytics, Pattern Detection, Temporal Analysis,
  Data & Extraction, **Parameters & Entities**, Investigator Copilot, Case Brief.
- **Parameters & Entities** lets the investigator tune all 17 detection thresholds live (with
  tighten/loosen/reset and a hint line per changed dial), edit the case identity (title,
  jurisdiction, analysis window, corpus seed + regenerate), and add / rename / delete entities —
  including linking a new entity to an existing one. Every change is replayable and persisted
  per-browser via the kv-plugin, on top of the regenerated corpus.
- A **light/dark theme toggle** in the top bar (and in the mobile drawer) restyles the entire
  workstation — chrome, panels, tables, pills, charts and the graph canvas. The choice is
  remembered in the browser and defaults to the operating-system preference; every text/background
  pair was verified to meet a 3.6:1 minimum contrast ratio in both themes.
- A grounded **copilot** (question → answer over the live graph facts, streaming) and an auto-generated
  **case brief** (situation, key actors, network structure, financial crime, anomalies, next steps).
- Click-through from any finding straight to the relevant nodes in the graph; per-entity inspector
  with recent activity, community, centrality and provenance.
- **Ground-truth validation panel** (demo case only): compares detectors against the known planted
  structure to report separation purity and per-class recall — so the tool's own accuracy is
  auditable rather than asserted.
- Case **export** (JSON) for handing the analysis to another system.

## Verification targets (demo case "Operation GRIDLOCK")

- 5 planted syndicate cells separated by community detection at **100% membership purity**, modularity ≈ 0.78.
- Every planted pattern class recovered (detector recall 100% on the scored classes).
- Layout, labels and responsiveness verified at 390×844 (phone), 1024×768 (tablet, drawer mode) and
  1920×1080 (desktop): no horizontal overflow, topbar fits, sidebar/inspector collapse to drawers.
- Both themes verified across all nine views plus the graph, timeline and histogram canvases,
  with an automated contrast audit over ~440 visible text nodes per theme.
