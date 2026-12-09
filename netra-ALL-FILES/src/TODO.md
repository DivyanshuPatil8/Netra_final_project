# NETRA — TODO / roadmap

Ordered roughly by value-per-effort. Nothing here is required for the current build to work.

## High value

1. **Geospatial map view.** The gazetteer already carries lat/lng for 50 cities, and the demo has
   sightings + impossible-travel flags. A pan/zoom India map with entity pins, travel arcs
   (sighting → sighting, coloured by elapsed time vs great-circle distance) and per-city incident
   heat would make detector #11 visually obvious. Reuse `haversine()` from `patterns.js`.
2. **`$meta.image` for the generator listing.** The platform screenshotter may fail to capture the
   canvas graph. Render the demo, capture a canvas frame (remember `preserveDrawingBuffer`), upload
   it, and set `$meta.image`.
3. **Case persistence via `kv-plugin`.** Save/load named cases (graph, records, chat, brief) so an
   investigator can close the tab and resume. Currently the whole analysis is in-memory.
4. **Victim / women-safety analytics.** The sponsoring division is NCRB *Women Safety*. Add
   victim-link analysis: repeat-victimisation clusters, offender–victim proximity (place + time),
   escalation timelines, and a woman-safety specific risk score. The record schema needs a
   victim/victim-link field first.
5. **Detector tuning UI.** Expose the thresholds currently in `patterns.js` config (structuring
   band, burst z-score, mule ratio, night window, travel speed) as sliders with live re-detection
   and a "why did this fire / not fire" readout.

## Medium value

6. **PDF / printable brief.** `generateBrief` currently renders to the DOM; add a print stylesheet
   and a `window.print()` path (or a small PDF lib) for a court-file-ready document.
7. **Test/provenance drill-down.** Every extraction already records its source; add a panel that
   shows the original sentence with the matched span highlighted, and a "dispute this link" action
   that down-weights an edge and re-runs analytics.
8. **Temporal graph playback.** Scrub a time axis and play the network forming — nodes/edges fade in
   as their first evidence appears. `temporalProfile()` already bins activity by day.
9. **Entity-merge review queue.** `resolvePerson()` merges automatically; surface borderline
   fuzzy matches for a human to confirm/reject, and make merges reversible.
10. **Detector explanations in the copilot.** Feed pattern findings into the dossier so the copilot
    can answer "why is X flagged as a broker?" with the actual evidence rows.

## Longer term / integration

11. **Real connectors** — CDR/CSV import exists; add column-mapping profiles for common NCRB/CCTNS
    and telco export formats, and a schema-validation step that reports rejected rows.
12. **Social-media / open-source intelligence ingestion** — profile + post records, with
    handle-to-person resolution and a coordination detector (identical posting bursts).
13. **Cross-case linkage** — detect entities shared between separate cases (same handset/account
    appearing in two FIR sets) to surface organised crime spanning jurisdictions.
14. **Confidence propagation** — carry extraction confidence through the graph so centrality and
    findings can be reported with error bars rather than point estimates.
15. **Server-backed multi-investigator mode** — shared case state, comments on findings, and an
    audit log of who changed what (`server-plugin`). Requires the admin-auth pattern; no secrets in
    client code.
