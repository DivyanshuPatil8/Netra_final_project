import { CrimeGraph, canonicalKey, resolvePersonCandidates, NODE_TYPES } from "./graph.js";
import { extractFromText, similarityScore } from "./extract.js";
import { normalizeName, nameTokens, topN, unique, groupBy, sumBy } from "./util.js";
import { FIRST_NAMES_M, FIRST_NAMES_F, SURNAMES, LOCATION_LOOKUP, ORG_SUFFIXES } from "./gazetteer.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

const NAME_SET = new Set([...FIRST_NAMES_M, ...FIRST_NAMES_F].map((n) => n.toLowerCase()));
const SURNAME_SET = new Set(SURNAMES.map((n) => n.toLowerCase()));
const ORG_TOKEN = new RegExp("\\b(" + ORG_SUFFIXES.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b", "i");
// Single corporate words. A repeated capitalised phrase like "Meridian Infra" or
// "Harbour Trade" otherwise passes the repeat-count person heuristic and creates a
// phantom person alongside the real organisation.
const ORG_WORD = /\b(pvt|private|ltd|limited|llp|inc|enterprises|traders|exports|exim|logistics|infra|infrastructure|builders|realtors|imports|corporation|holdings|industries|constructions|transport|agencies|solutions|finance|capital|trade|trading|company|corporation)\b/i;

export function createRegistry() {
  return {
    people: new Map(),
    byAlias: new Map(),
    orgs: new Map(),
    phones: new Map(),
    accounts: new Map(),
    vehicles: new Map(),
    locations: new Map(),
  };
}

export function registerPerson(reg, id, label, alias) {
  reg.people.set(id, { id, label, tokens: nameTokens(label), alias: alias || null });
  if (alias) reg.byAlias.set(normalizeName(alias), id);
}

export function resolvePerson(graph, reg, raw) {
  const key = canonicalKey("person", raw);
  if (graph.nodes.has(key)) return { id: key, match: "exact" };
  const cand = resolvePersonCandidates(graph, raw);
  if (cand) return { id: cand, match: "fuzzy" };
  const norm = normalizeName(raw);
  const byAlias = reg.byAlias.get(norm);
  if (byAlias) return { id: byAlias, match: "alias" };
  let best = null;
  for (const p of reg.people.values()) {
    const s = similarityScore(raw, p.label);
    if (s >= 0.6 && (!best || s > best.s)) best = { id: p.id, s };
  }
  if (best) return { id: best.id, match: "registry" };
  return { id: null, match: "none" };
}

export function personNameIsPlausible(raw, counts) {
  const toks = nameTokens(raw);
  if (toks.length < 2 || toks.length > 4) return false;
  const c = counts.get(toks.join(" ")) || 0;
  if (c >= 2) return true;
  if (NAME_SET.has(toks[0]) && SURNAME_SET.has(toks[toks.length - 1])) return true;
  return false;
}

export async function buildGraph(data, ctx = {}) {
  const log = ctx.log || (() => { });
  const onProgress = ctx.onProgress || (() => { });
  const graph = new CrimeGraph();
  const reg = createRegistry();
  const registry = { resolved: 0, newEntities: 0, droppedCandidates: 0, docs: 0, relations: 0, edgesFromText: 0 };
  reg.stats = registry;

  log("Initialising case entity registry", "info");
  const peopleByKey = new Map();
  for (const p of data.labels.persons) {
    const key = canonicalKey("person", p.label);
    peopleByKey.set(p.id, key);
    const node = graph.addNode({ id: key, type: "person", label: p.label, props: p.props, source: "CASE_REGISTRY", alias: p.props.alias });
    registerPerson(reg, key, p.label, p.props.alias);
  }
  onProgress(0.05, "Registry: persons");
  await tick();

  for (const o of data.labels.orgs) {
    graph.addNode({ id: o.id, type: "org", label: o.label, props: o.props, source: "CASE_REGISTRY" });
    reg.orgs.set(o.id, o.label);
  }
  for (const l of data.labels.locations) {
    graph.addNode({ id: l.id, type: "location", label: l.label, props: l, source: "CASE_REGISTRY" });
    reg.locations.set(l.id, l.label);
  }
  for (const ph of data.labels.phones) {
    graph.addNode({ id: ph.id, type: "phone", label: ph.label, props: ph.props, source: "CASE_REGISTRY" });
    reg.phones.set(ph.props.msisdn, ph.id);
  }
  for (const a of data.labels.accounts) {
    graph.addNode({ id: a.id, type: "account", label: a.label, props: a.props, source: "CASE_REGISTRY" });
    reg.accounts.set(a.props.accountNo, a.id);
  }
  for (const v of data.labels.vehicles) {
    graph.addNode({ id: v.id, type: "vehicle", label: v.label, props: v.props, source: "CASE_REGISTRY" });
    reg.vehicles.set(v.label, v.id);
  }
  log(`Registry loaded — ${data.labels.persons.length} persons, ${data.labels.orgs.length} organisations, ${data.labels.phones.length} handsets, ${data.labels.accounts.length} accounts, ${data.labels.vehicles.length} vehicles, ${data.labels.locations.length} locations`, "ok");
  onProgress(0.15, "Registry loaded");
  await tick();

  log("Owning relations: person → handset / account / vehicle, director → company", "info");
  for (const p of data.labels.persons) {
    const pid = canonicalKey("person", p.label);
    const allPhones = [p.phone, p.burner, p.burner2].filter(Boolean);
    for (const ph of allPhones) {
      graph.addNode({ id: ph.id, type: "phone", label: ph.label, props: ph.props, source: "CASE_REGISTRY" });
      graph.addEdge({ source: pid, target: ph.id, type: "USES", weight: 1, props: { kind: ph.props.kind, registered: ph.props.registered } });
    }
    if (p.account) graph.addEdge({ source: pid, target: p.account.id, type: "OWNS", weight: 1, props: { kind: "personal" } });
    if (p.vehicle) graph.addEdge({ source: pid, target: p.vehicle.id, type: "OWNS", weight: 1, props: { make: p.vehicle.props.make } });
    if (p.vehiclesPool) for (const v of p.vehiclesPool) graph.addEdge({ source: pid, target: v.id, type: "OWNS", weight: 1 });
    if (p.props.home) graph.addEdge({ source: pid, target: p.props.home, type: "LOCATED_AT", weight: 1, props: { role: "residence" } });
  }
  for (const o of data.labels.orgs) {
    if (o.props.kind === "police") continue;
    if (o.account) graph.addEdge({ source: o.id, target: o.account.id, type: "OWNS", weight: 1, props: { kind: "corporate" } });
    if (o.account2) graph.addEdge({ source: o.id, target: o.account2.id, type: "OWNS", weight: 1, props: { kind: "corporate" } });
    for (const d of o.props.directors || []) {
      const did = peopleByKey.get([...peopleByKey.keys()].find((k) => graph.nodes.get(k) && graph.nodes.get(k).label === d)) || canonicalKey("person", d);
      if (graph.nodes.has(did)) graph.addEdge({ source: did, target: o.id, type: "DIRECTS", weight: 1, props: { role: "director" } });
    }
  }
  onProgress(0.25, "Ownership graph");
  await tick();

  log(`Linking ${data.records.calls.length} call detail records`, "info");
  const flaggedContacts = new Map();
  for (const c of data.records.calls) {
    const a = data.personKeyMap[c.from] || canonicalKey("person", labelOf(data, c.from));
    const b = data.personKeyMap[c.to] || canonicalKey("person", labelOf(data, c.to));
    if (!graph.nodes.has(a) || !graph.nodes.has(b)) continue;
    graph.addEvent({ kind: "call", t: c.t, from: a, to: b, phoneFrom: c.phoneFrom, phoneTo: c.phoneTo, duration: c.duration, tower: c.tower, flagged: c.flagged });
    graph.addEdge({ source: a, target: b, type: "CALLED", weight: 1, time: c.t, props: { duration: c.duration, via: c.phoneFrom } });
    const pf = reg.phones.get(c.phoneFrom);
    const pt = reg.phones.get(c.phoneTo);
    if (pf) graph.addEdge({ source: a, target: pf, type: "USES", weight: 1, time: c.t, props: { observed: true } });
    if (pt) graph.addEdge({ source: b, target: pt, type: "USES", weight: 1, time: c.t, props: { observed: true } });
    if (c.flagged) {
      flaggedContacts.set(a, (flaggedContacts.get(a) || 0) + 1);
      flaggedContacts.set(b, (flaggedContacts.get(b) || 0) + 1);
    }
  }
  log(`Call graph built — ${graph.edgeList.filter((e) => e.type === "CALLED").length} distinct calling relations`, "ok");
  onProgress(0.45, "Call graph");
  await tick();

  log(`Processing ${data.records.txns.length} financial transactions`, "info");
  const bigFlows = new Map();
  for (const t of data.records.txns) {
    if (!graph.nodes.has(t.from) || !graph.nodes.has(t.to)) continue;
    graph.addEvent({ kind: "txn", t: t.t, from: t.from, to: t.to, amount: t.amount, channel: t.channel, ref: t.ref, purpose: t.purpose });
    graph.addEdge({ source: t.from, target: t.to, type: "TRANSACTED", weight: t.amount, time: t.t, props: { channel: t.channel } });
    bigFlows.set(t.from, (bigFlows.get(t.from) || 0) + t.amount);
    bigFlows.set(t.to, (bigFlows.get(t.to) || 0) + t.amount);
  }
  log(`Fund-flow graph built — ${data.records.txns.length} transfers, largest single flow ${Math.max(0, ...[...bigFlows.values()]).toLocaleString("en-IN")}`, "ok");
  onProgress(0.58, "Fund flows");
  await tick();

  log(`Registering ${data.records.firs.length} FIRs, ${data.records.convictions.length} prior convictions, ${data.records.sightings.length} sightings`, "info");
  for (const f of data.records.firs) {
    const evId = graph.addNode({ id: f.id, type: "event", label: f.id, props: { crime: f.crime, station: f.station, district: f.district, sections: f.sections, status: f.status, date: f.date, kind: "fir" }, source: "FIR_DB" }).id;
    graph.addEvent({ kind: "fir", id: evId, t: f.date, crime: f.crime, station: f.station, district: f.district, accused: f.accused.map((a) => data.personKeyMap[a] || a), narrative: f.narrative });
    const stationId = canonicalKey("org", f.station.split(",")[0]);
    if (graph.nodes.has(stationId)) graph.addEdge({ source: stationId, target: evId, type: "NAMED_IN", weight: 1, time: f.date, props: { role: "investigating station" } });
    for (const a of f.accused) {
      const aid = data.personKeyMap[a] || a;
      if (!graph.nodes.has(aid)) continue;
      graph.addEdge({ source: aid, target: evId, type: "NAMED_IN", weight: 2, time: f.date, props: { role: "accused", crime: f.crime, sections: f.sections.join(", ") } });
    }
    if (f.complainant) {
      const cid = data.personKeyMap[f.complainant] || f.complainant;
      if (graph.nodes.has(cid)) graph.addEdge({ source: cid, target: evId, type: "NAMED_IN", weight: 1, time: f.date, props: { role: "complainant" } });
    }
    const ids = f.accused.map((a) => data.personKeyMap[a] || a).filter((a) => graph.nodes.has(a));
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        graph.addEdge({ source: ids[i], target: ids[j], type: "CO_ACCUSED", weight: 1, time: f.date, props: { crime: f.crime, fir: f.id } });
  }
  for (const c of data.records.convictions) {
    const pid = data.personKeyMap[c.person] || c.person;
    if (!graph.nodes.has(pid)) continue;
    const docId = "CONV_" + c.year + "_" + pid.slice(2, 12);
    graph.addNode({ id: docId, type: "document", label: `Conviction ${c.year} — ${c.crime}`, props: { kind: "conviction", year: c.year, court: c.court, section: c.section, crime: c.crime }, source: "CRIMINAL_HISTORY_DB" });
    graph.addEdge({ source: pid, target: docId, type: "CONVICTED", weight: 2, props: { year: c.year, crime: c.crime, court: c.court } });
  }
  for (const a of data.records.arrests) {
    const pid = data.personKeyMap[a.person] || a.person;
    if (graph.nodes.has(pid) && graph.nodes.has(a.firId)) graph.addEdge({ source: pid, target: a.firId, type: "NAMED_IN", weight: 1, time: a.t, props: { role: "arrested" } });
  }
  for (const s of data.records.sightings) {
    const pid = data.personKeyMap[s.person] || s.person;
    if (!graph.nodes.has(pid) || !graph.nodes.has(s.location)) continue;
    graph.addEvent({ kind: "sighting", t: s.t, person: pid, location: s.location, source: s.source });
    graph.addEdge({ source: pid, target: s.location, type: "LOCATED_AT", weight: 1, time: s.t, props: { source: s.source, observed: true } });
  }
  log(`Structured ingestion complete — ${graph.nodes.size} nodes / ${graph.edgeList.length} edges`, "ok");
  onProgress(0.7, "Structured records");
  await tick();

  log(`Running NLP entity extraction over ${data.documents.length} unstructured documents`, "info");
  const candCounts = new Map();
  const docExtractions = [];
  for (const doc of data.documents) {
    const ex = extractFromText(doc.text, { docId: doc.id });
    docExtractions.push({ doc, ex });
    for (const p of ex.entities.person) {
      const t = nameTokens(p.raw).join(" ");
      candCounts.set(t, (candCounts.get(t) || 0) + 1);
    }
  }
  registry.docs = data.documents.length;
  let docIdx = 0;
  for (const { doc, ex } of docExtractions) {
    docIdx++;
    let docNodeId = doc.id;
    if (!graph.nodes.has(docNodeId)) {
      const n = graph.addNode({ id: docNodeId, type: "document", label: doc.title || doc.id, props: { source: doc.source, date: doc.date, kind: doc.kind || "report", excerpt: doc.text.slice(0, 240) }, source: doc.source });
      docNodeId = n.id;
    }
    const mentionIds = [];
    const seenMention = new Set();
    for (const p of ex.entities.person) {
      const res = resolvePerson(graph, reg, p.raw);
      let id = res.id;
      if (id) {
        registry.resolved++;
        const n = graph.nodes.get(id);
        if (n && res.match === "fuzzy") n.aliases.add(p.raw);
      } else {
        if (ORG_WORD.test(p.raw) || !personNameIsPlausible(p.raw, candCounts)) {
          registry.droppedCandidates++;
          continue;
        }
        const key = canonicalKey("person", p.raw);
        if (!graph.nodes.has(key)) {
          graph.addNode({ id: key, type: "person", label: p.raw, props: { unverified: true, mentionOnly: true }, source: doc.id, confidence: 0.55 });
          registry.newEntities++;
        }
        id = key;
      }
      if (!seenMention.has(id)) {
        seenMention.add(id);
        mentionIds.push(id);
      }
    }
    for (const o of ex.entities.org) {
      let id = canonicalKey("org", o.raw);
      if (!graph.nodes.has(id)) {
        if (!ORG_TOKEN.test(o.raw)) continue;
        graph.addNode({ id, type: "org", label: o.raw, props: { unverified: true }, source: doc.id, confidence: 0.6 });
        registry.newEntities++;
      }
      if (!seenMention.has(id)) {
        seenMention.add(id);
        mentionIds.push(id);
      }
    }
    for (const l of ex.entities.location) {
      let id = canonicalKey("location", l.raw);
      if (!graph.nodes.has(id)) {
        const city = LOCATION_LOOKUP.get(l.raw.toLowerCase());
        if (!city && !l.local) continue;
        graph.addNode({ id, type: "location", label: l.raw, props: city ? { state: city.state, lat: city.lat, lng: city.lng, kind: "city" } : { kind: "micro-location", unverified: true }, source: doc.id, confidence: 0.7 });
        registry.newEntities++;
      }
      if (!seenMention.has(id)) {
        seenMention.add(id);
        mentionIds.push(id);
      }
    }
    for (const t of ["phone", "account", "vehicle"]) {
      for (const item of ex.entities[t]) {
        let id = canonicalKey(t, item.raw);
        if (t === "phone") {
          const known = reg.phones.get(item.raw);
          if (known) id = known;
        }
        if (t === "account") {
          const digits = item.raw.replace(/\D/g, "");
          const known = reg.accounts.get(digits) || reg.accounts.get(item.raw);
          if (known) id = known;
        }
        if (t === "vehicle") {
          const known = reg.vehicles.get(item.raw.toUpperCase());
          if (known) id = known;
        }
        if (!graph.nodes.has(id)) {
          graph.addNode({ id, type: t, label: item.raw, props: { unverified: true }, source: doc.id, confidence: 0.65 });
          registry.newEntities++;
        }
        if (!seenMention.has(id)) {
          seenMention.add(id);
          mentionIds.push(id);
        }
      }
    }
    for (const mid of mentionIds) {
      graph.addEdge({ source: mid, target: docNodeId, type: "NAMED_IN", weight: 1, time: doc.date, props: { source: doc.source } });
    }
    for (const r of ex.relations) {
      const ra = resolvePerson(graph, reg, r.a).id || canonicalKey("person", r.a);
      const rb = r.bType === "org" ? canonicalKey("org", r.b) : resolvePerson(graph, reg, r.b).id || canonicalKey("person", r.b);
      if (!graph.nodes.has(ra) || !graph.nodes.has(rb) || ra === rb) continue;
      const et = r.type;
      const e = graph.addEdge({ source: ra, target: rb, type: et, weight: 1, time: doc.date, srcRef: doc.id, confidence: r.confidence, props: { label: r.label, evidence: r.evidence, extracted: true, doc: doc.id } });
      if (e) {
        registry.relations++;
        registry.edgesFromText++;
      }
    }
    onProgress(0.7 + 0.28 * (docIdx / docExtractions.length), `NLP extraction ${docIdx}/${docExtractions.length}`);
    if (docIdx % 6 === 0) await tick();
  }
  registry.callEdges = graph.edgeList.filter((e) => e.type === "CALLED").length;
  registry.txnEdges = graph.edgeList.filter((e) => e.type === "TRANSACTED").length;
  log(`Extraction complete — ${registry.resolved} entity mentions resolved to the registry, ${registry.newEntities} new entities created, ${registry.droppedCandidates} low-confidence candidates discarded, ${registry.edgesFromText} relations asserted from text`, "ok");
  graph.recomputeDegrees();
  onProgress(1, "Complete");
  return { graph, registry, reg, docExtractions };
}

function labelOf(data, id) {
  const p = data.labels.persons.find((x) => x.id === id);
  return p ? p.label : id;
}

export function prepareDemoMaps(data) {
  const personKeyMap = {};
  for (const p of data.labels.persons) personKeyMap[p.id] = canonicalKey("person", p.label);
  data.personKeyMap = personKeyMap;
  return data;
}

export function ingestUserDocument(graph, reg, doc) {
  const ex = extractFromText(doc.text, { docId: doc.id });
  let docNodeId = doc.id;
  if (!graph.nodes.has(docNodeId)) {
    graph.addNode({ id: docNodeId, type: "document", label: doc.title || doc.id, props: { source: doc.source, date: doc.date, kind: "user-upload", excerpt: doc.text.slice(0, 240) }, source: doc.source });
  }
  const added = { entities: [], relations: 0, resolved: 0 };
  const mention = new Set();
  for (const p of ex.entities.person) {
    const res = resolvePerson(graph, reg, p.raw);
    let id = res.id;
    if (id) {
      added.resolved++;
    } else {
      id = canonicalKey("person", p.raw);
      if (!graph.nodes.has(id)) {
        graph.addNode({ id, type: "person", label: p.raw, props: { unverified: true, mentionOnly: true }, source: doc.id, confidence: 0.55 });
        added.entities.push(id);
      }
    }
    mention.add(id);
  }
  for (const o of ex.entities.org) {
    const id = canonicalKey("org", o.raw);
    if (graph.nodes.has(id)) {
      added.resolved++;
      mention.add(id);
      continue;
    }
    if (ORG_TOKEN.test(o.raw)) {
      graph.addNode({ id, type: "org", label: o.raw, props: { unverified: true }, source: doc.id, confidence: 0.6 });
      added.entities.push(id);
      mention.add(id);
    }
  }
  for (const l of ex.entities.location) {
    const id = canonicalKey("location", l.raw);
    if (graph.nodes.has(id)) {
      added.resolved++;
      mention.add(id);
      continue;
    }
    const city = LOCATION_LOOKUP.get(l.raw.toLowerCase());
    if (!city && !l.local) continue;
    graph.addNode({ id, type: "location", label: l.raw, props: city ? { state: city.state, lat: city.lat, lng: city.lng, kind: "city" } : { kind: "micro-location", unverified: true }, source: doc.id });
    added.entities.push(id);
    mention.add(id);
  }
  for (const t of ["phone", "account", "vehicle"]) {
    for (const item of ex.entities[t]) {
      const id = canonicalKey(t, item.raw);
      if (!graph.nodes.has(id)) {
        graph.addNode({ id, type: t, label: item.raw, props: { unverified: true }, source: doc.id });
        added.entities.push(id);
      } else {
        added.resolved++;
      }
      mention.add(id);
    }
  }
  for (const id of mention) graph.addEdge({ source: id, target: docNodeId, type: "NAMED_IN", weight: 1, time: doc.date, props: { source: doc.source } });
  for (const r of ex.relations) {
    const ra = resolvePerson(graph, reg, r.a).id || canonicalKey("person", r.a);
    const rb = r.bType === "org" ? canonicalKey("org", r.b) : resolvePerson(graph, reg, r.b).id || canonicalKey("person", r.b);
    if (!graph.nodes.has(ra) || !graph.nodes.has(rb) || ra === rb) continue;
    const e = graph.addEdge({ source: ra, target: rb, type: r.type, weight: 1, time: doc.date, srcRef: doc.id, confidence: r.confidence, props: { label: r.label, evidence: r.evidence, extracted: true, doc: doc.id } });
    if (e) added.relations++;
  }
  graph.recomputeDegrees();
  if (reg && reg.stats) {
    reg.stats.resolved += added.resolved;
    reg.stats.newEntities += added.entities.length;
    reg.stats.relations += added.relations;
  }
  return { ex, added };
}
