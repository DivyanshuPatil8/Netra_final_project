# NETRA — AI-Powered Criminal Network Analysis System

An investigator-facing workstation that ingests fragmented crime/intelligence data (FIRs, CDRs,
financial records, surveillance reports, criminal-history and intel notes), extracts entities and
relations from the unstructured text, fuses everything into one resolved knowledge graph, and then
runs graph analytics + anomaly detection to expose hidden criminal networks, key influencers and
suspicious patterns.

Originally built against MHA / NCRB problem-statement **ID 26189** ("AI-Powered Criminal Network
Analysis System", NCRB Women Safety Division, Software / Blockchain & Cybersecurity). The
requirement-to-feature mapping lives in `SPEC.md`.

## Running it

- `main.pjs` holds `$meta`, the `ai-text-plugin` + `kv-plugin` imports, and the top-level config
  lists (`caseDefaults`, `intelSources` — documentation only; no JS reads them).
- `index.html` holds the whole UI shell: markup, the dark tactical stylesheet, all nine views, the
  boot screen, and `<script type="module" src="src/app.js">`.
- Everything else is in `src/`. `src/app.js` is the entry point and wires the views to the engine.

The demo cases are generated in the browser (seeded PRNG, `src/demo.js`) — no network needed except
for the AI copilot / brief / deep-extraction calls, which require the `ai-text-plugin` import.

The boot screen offers three ways in:

- **Load 3-person case** — `buildSmallDemoData()` in `src/demo.js`. A compact, fully self-contained
  3-person racket (Menon / Sheikh / Yadav): 51 entities / 166 relations. Small enough to read
  end-to-end; all 12 detector classes fire, 19 anomalies, 10 of the 11 scored ground-truth checks
  pass. The one that reads short is `CELL_SEPARATION` at ~67% mean purity — and that is the genuine
  modularity optimum for this graph (forcing the three planted members into one community drops Q
  from 0.2754 to 0.2542). It is *not* a bug and should not be "fixed" by gaming the metric.
- **Load full 1,055-entity case** — `buildDemoData()`: "Operation GRIDLOCK", 5 planted syndicates,
  1,055 entities / 2,475 relations / 25 communities / Q ≈ 0.783 / 111 anomalies across 12 classes /
  12 of 12 scored checks at 100% recall and 100% mean membership purity.
- **Ingest own documents** — paste text or upload `.txt/.csv/.json/.md`; ingested documents merge
  into whatever case is currently loaded.

Both demo cases run through the exact same pipeline (extract → resolve → graph → analytics →
detectors → audit) and are selectable from the same boot screen; `loadCase({small: true})` picks the
compact one.

`window.NETRA` exposes the live state (`graph`, `A`, `patterns`, `audit`, …) and `window.NETRA_VIEW()`
returns the graph view instance — handy for console poking and for the automated self-checks.

## Module map

| File | Role |
| --- | --- |
| `main.pjs` | `$meta`, plugin import, top-level config lists. |
| `index.html` | Markup + all CSS + the 9 view containers + boot screen. |
| `src/app.js` | Entry point: state, boot/load flow, view switching, all renderers, node inspector, path tracing, document ingestion, case export, file/CSV import, top-level wiring. |
| `src/params.js` | The **Parameters & Entities** view: default detection thresholds, the 10 threshold groups / 17 numeric dials, tighten/loosen scaling, case-identity defaults, analyst edit ops (`add`/`update`/`remove`), `replayOps()`, and the kv-plugin prefs load/save/clear helpers. Owns the whole panel's DOM. |
| `src/backend-api.js` | Client for the Supabase/SIH26189 backend: one wrapper per Edge Function, the `{success,data,metadata}` envelope handling, runtime config (`localStorage["netra.backend"]`) and `probe()`. **Not imported by the app** — see "Backend" below. |
| `src/util.js` | Seeded PRNG, formatting, `groupBy`/`topN`/`unique`, phone/vehicle normalisation, HTML escaping. |
| `src/theme.js` | Light/dark theme: the canvas palette for each theme, `initTheme`/`applyTheme`/`toggleTheme`/`onThemeChange`, theme-aware `nodeColor`/`edgeColor`/`communityColor`/`riskColor`/`centralityColor`/`seriesColor`/`chartColor`, and `communityPillStyle` (picks white or near-black pill text per hue). |
| `src/gazetteer.js` | Indian name + alias pools, city coordinates, IPC sections, police stations, banks, org tokens. |
| `src/graph.js` | `CrimeGraph` (nodes/edges/adjacency), `canonicalKey()` entity-resolution keys, node/edge type vocabularies, event log. |
| `src/extract.js` | Rule-based NLP: entity regexes, person-name detection, relation rules (`detectRelation`), `applyExtraction`. |
| `src/ingest.js` | Entity registry (`registerPerson` / `resolvePerson` incl. alias + fuzzy matching), `buildGraph()` (corpus → graph), `ingestUserDocument()` (one pasted/uploaded document → merged graph deltas), demo-map preparation. |
| `src/demo.js` | Seeded synthetic multi-source corpus. `buildDemoData()` = 5 syndicates with planted patterns (structuring, circular flow, layering, mules, burner handsets, brokers, temporal bursts, shell clusters, impossible travel, repeat offenders) + the ground truth used by `validate.js`; `buildSmallDemoData()` = the compact 3-person version of the same corpus. |
| `src/analytics.js` | `project()` (weighted influence projection), components, degree, PageRank, Brandes betweenness, closeness, k-core, articulation points/bridges, Dijkstra path tracing, Louvain communities + stats, suspicious bridges, temporal profile. |
| `src/patterns.js` | `detectAll()` + 12 detectors with severity scoring and human-readable evidence. |
| `src/render.js` | Canvas force-directed graph renderer (Barnes–Hut, slot-anchored community layout, pan/zoom/drag/hit-test/tooltip). |
| `src/extra.js` | Timeline, histogram and KPI/stat helpers. Also exports `matrixView()` (an adjacency matrix) which is currently **not wired to any nav item** — re-add `{id:"matrix", icon:"▦", label:"Adjacency Matrix"}` to `NAV` in `app.js`, a `<section class="view" id="viewMatrix"></section>` to `index.html` and a `renderMatrix()` that calls it to bring it back. |
| `src/ai.js` | Copilot persona, dossier/fact-pack builder (grounded, prefix-cache friendly), `askCopilot`, `generateBrief`, `aiExtract` (LLM-assisted extraction), `parseLooseJson`. |
| `src/validate.js` | `auditCase()` — scores the detectors against the demo's known ground truth (purity, recall, per-class) and runs 13 sanity checks. |

## Backend (SIH26189) — stored but NOT connected

The `src/sih-backend/` tree is a Supabase + Python backend for the same problem statement. It is
**not wired to this generator and cannot be**: it has no deployed Supabase project or credentials,
its 11 Edge Functions all require an authenticated Supabase user (so a browser needs a sign-in flow),
and its data policy forbids fabricated records — which is exactly what the demo corpus is. Read
`src/sih-backend/INTEGRATION.md` for the full endpoint-by-endpoint contract (function → the view that
would consume it), the deploy blockers that were fixed, and the steps to activate it.

`src/backend-api.js` is the ready-made client for that API. It is deliberately not imported anywhere
in `index.html`/`app.js`, so the generator's behaviour is unchanged; importing it is a one-line
change when a real project URL and anon key exist:

```js
const api = await import("./backend-api.js");
api.setConfig({ url: "https://<project>.supabase.co", anonKey: "<anon key>", jwt: "<user JWT>" });
await api.probe();
```

Nothing secret lives in the generator: the anon key and JWT are supplied at runtime and kept in
`localStorage["netra.backend"]`.

## Parameters & Entities view (`src/params.js`)

The tenth view is an analyst control surface rather than a report. It has three jobs:

1. **Live detection thresholds.** 17 numeric dials grouped into 10 cards (`PARAM_GROUPS` / `DEF`).
   Each dial has a unit and a `dir`: `dir:-1` means *lower is stricter*. Edits are debounced (~280 ms)
   and re-run `detectAll()` against the existing graph — no re-ingest, no re-resolution — so the
   whole panel, the status bar and the anomaly list update in well under 100 ms even on the full
   case. `Tighten (precision)` multiplies every threshold by 1.5, `Loosen (recall)` by 0.66, and
   `Reset to defaults` restores `DEF`. A row that differs from its default is marked `.changed` and
   gets a Hint line explaining which way the detector moves.
2. **Case identity.** Title / jurisdiction / analysis-window / corpus-seed. `Apply` relabels the
   current case in place; `Rebuild corpus from seed` or `Reload this case` regenerate the synthetic
   corpus from the chosen seed (the seed is what makes a demo case reproducible).
3. **Entity editor.** Add / rename / delete entities with an optional link to an existing entity
   (`{to, rel, weight}`), a type filter select, a search box, and a sortable table (Type | Entity |
   Deg | PageRank | Cluster | Risk) capped at the 200 most-connected rows. Analyst-created nodes are
   tagged `ANALYST_INPUT` and render in the inspector as *ANALYST-ASSERTED* with an "analyst input"
   pill. Deletes are two-click (the button flips to "confirm?").

Everything an analyst changes is recorded as an **edit op** in `state.editOps` and replayed on top
of the freshly generated corpus on every load (`PM.replayOps(graph, ops)`), so analyst work survives
a reload even though the demo corpus is regenerated from scratch each time.

### Persistence (kv-plugin)

All of the above is persisted per-browser in the kv-plugin folder **`netra`**, key **`prefs`**, as
one object:

```js
{ v:1, thresholds:{...}, caseMeta:{small:{...}, full:{...}}, gen:{small:seed, full:seed},
  titles:{small:"...", full:"..."}, edits:{ small:[op,...], full:[op,...] } }
```

`loadPrefsOnce()` runs before the first `loadCase()`; `scheduleSave()` debounces writes and
`savePrefsNow()` is the "Save now" button. `Clear saved parameters` wipes the folder and reloads a
pristine case. Note the kv folder is keyed to the generator name — renaming the generator (or
forking it) makes previously saved analyst work unreachable.

An edit op looks like:

```js
{ op:"add",  type:"person", label:"Ravi K.", props:{...}, to:"+9198...", rel:"associate", weight:0.6 }
{ op:"update", id:"person:ravi-k", label:"Ravi Kumar", props:{...} }
{ op:"remove", id:"person:ravi-k" }
```

Caveat: renaming a node keeps its **canonical id** (the id is derived from the resolver key at
creation time), so the ops stay addressable across loads — but the old label is retained as an
alias so text mentions keep resolving to the same node.

## Data flow

```
corpus (demo or imported documents)
  → extract.js   (regex + rules: entities, relations, provenance)
  → ingest.js    (registry: alias/phone/account/vehicle resolution → canonical keys)
  → graph.js     (one node per real-world entity, aggregated weighted edges)
  → analytics.js (structurals: PageRank, betweenness, communities, k-core, …)
  → patterns.js  (12 anomaly detectors over the graph + records)
  → render.js / extra.js / app.js (graph canvas, matrix, timeline, tables)
  → ai.js        (copilot chat, auto case brief, LLM deep extraction)
  → validate.js  (demo ground-truth audit → the validation panel)
```

## Notes for the next agent

- **Theming is two-layer: CSS variables + a JS canvas palette.** Everything visual in the DOM must
  use a CSS custom property, never a literal colour — `index.html` defines the dark values in
  `:root` and the light overrides under `html[data-theme="light"]` (the semantic ones are
  `--chrome1/2/3`, `--sunken`, `--row-hover`, `--row-line`, `--hairline`, `--row-sel`, `--strong*`,
  `--mono-fg`, `--body-fg`, `--glass`, `--tip-bg`, `--pill-*`, `--sev1..5-*`, `--code-*`,
  `--track*`, `--msg*-*`, `--rec-*`, `--hl*-*`, `--toast-*`, `--accent-soft`, `--shadow1..3`,
  `--warn-*`, `--btnp-*`, `--scroll*`, `--badge-*`). Canvas-drawn colour can't come from CSS, so
  `src/theme.js` holds a matching palette per theme and `render.js` / `extra.js` read `pal()` at
  draw time — never hardcode a hex in a renderer. Node/edge type colours also have light variants
  (`nodeColor`/`edgeColor`), because the dark palette's pastels are illegible on white.
- `document.documentElement.dataset.theme` is the single source of truth and is set by a tiny
  inline `<script>` at the top of `index.html` (before the app module runs) so a reload doesn't
  flash the wrong theme; `theme.js` persists the choice to `localStorage["netra.theme"]` and falls
  back to `prefers-color-scheme`. `color-scheme` is set per theme so native widgets (scrollbars,
  select popups, checkboxes) follow along. On toggle, `onThemeChange` re-renders the active view
  (`applyFilters()` for the graph, `nav(state.view)` otherwise) because the chart canvases draw once.
  Do not use `communityColor()` as a pill background without `communityPillStyle()` — a hue-derived
  fill needs a luminance-matched text colour or the label disappears.
- **Two different "registry" objects are easy to confuse.** `state.entityRegistry` is the *live*
  entity resolver created by `createRegistry()` (it has `.byAlias`, `.people`, …). `state.registry`
  is only the *stats* counter object (`{resolved, newEntities, droppedCandidates, relations, docs,
  edgesFromText}`). `buildGraph()` returns `{graph, registry, reg, docExtractions}` where `reg` is
  the resolver and `registry` is the stats blob, and it sets `reg.stats = registry`. Pass
  `state.entityRegistry` (not `state.registry`) to `ingestUserDocument()`.
- `util.js`'s `topN()` returns `[{x, s}]`, not `[key, value]` pairs.
- **`graph.addEdge()` takes `srcRef`, not `source`.** `source` is reserved for the provenance
  document string, so an object literal like `{source: a.id, target: b.id, source: doc.title}` used
  to silently pass the *document title* as the source node and attach the edge to a document node
  (which is excluded from the analytical projection). If you add a new call site, pass
  `{srcRef: a, dstRef: b, ...}`.
- **Responsive behaviour.** `@media(max-width:1180px)` turns `#inspector` into a right-hand drawer
  toggled by `#inspBtn` (it also auto-opens on `selectNode()` at that width);
  `@media(max-width:780px)` turns `#sidebar` into a left drawer toggled by `#menuBtn`, hides the
  topbar `AI Brief` / `Export` / `Load Case` buttons and mirrors them into `#sideActions` at the
  bottom of the drawer (the theme toggle is mirrored there too). Both drawers are toggled purely
  with the `open` class.
- `analytics.louvain(P, {restarts})` is the deterministic wrapper (best modularity over N seeds);
  `louvainOnce()` is the single pass. Call the wrapper unless you are benchmarking.
- `$meta.image` points at an uploaded screenshot of the demo case on the graph view (the platform
  screenshotter may not capture the canvas graph). To refresh it: load the demo, switch to Network
  Graph, let the layout settle, then swap the canvas for an `<img src=canvas.toDataURL()>` in the DOM
  and capture the page with the snapshot helper, re-encode to webp and `upload_file` it.
  Caveat learned the hard way: do NOT put `position:relative` on a view container while doing the
  swap — the views are `position:absolute;inset:0` inside `#stage` and overriding it collapses the
  view to zero height.
