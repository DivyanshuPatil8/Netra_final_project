import { fmtMoney, fmtDate } from "./util.js";
import { NODE_TYPES, EDGE_TYPES } from "./graph.js";

export const CRIME_CATEGORY_LIST = [
  "Murder / Attempted Murder",
  "Theft",
  "Robbery",
  "Dacoity",
  "Fraud",
  "Cheating",
  "Financial Scams",
  "Cybercrime",
  "Identity Theft",
  "Money Laundering",
  "Drug Trafficking",
  "Human Trafficking",
  "Kidnapping",
  "Extortion",
  "Bribery / Corruption",
  "Forgery",
  "Criminal Conspiracy",
  "Assault",
  "Sexual Offences",
  "Arms-Related Offences",
  "Other Recorded Offences",
];

export function classifyCrimeCategory(rawCrime = "", sections = []) {
  const txt = `${rawCrime} ${Array.isArray(sections) ? sections.join(" ") : sections}`.toLowerCase();
  if (!txt.trim()) return "Other Recorded Offences";
  if (/murder|homicide|302|307|103|109/.test(txt)) return "Murder / Attempted Murder";
  if (/dacoity|395|310/.test(txt)) return "Dacoity";
  if (/robbery|392|309/.test(txt)) return "Robbery";
  if (/theft|379|303|stolen/.test(txt)) return "Theft";
  if (/launder|pmla|hawala|shell|mule/.test(txt)) return "Money Laundering";
  if (/identity theft|66c|impersonat/.test(txt)) return "Identity Theft";
  if (/cyber|phish|hack|66d|it act|online/.test(txt)) return "Cybercrime";
  if (/scam|ponzi|investment/.test(txt)) return "Financial Scams";
  if (/cheat|420|318/.test(txt)) return "Cheating";
  if (/fraud|embezzl/.test(txt)) return "Fraud";
  if (/narcotic|drug|ndps|heroin|ganja|cannabis/.test(txt)) return "Drug Trafficking";
  if (/human traffic|143|370/.test(txt)) return "Human Trafficking";
  if (/kidnap|abduct|363|364|137/.test(txt)) return "Kidnapping";
  if (/extort|ransom|384|308/.test(txt)) return "Extortion";
  if (/brib|corrupt|pca/.test(txt)) return "Bribery / Corruption";
  if (/forg|467|468|471|336/.test(txt)) return "Forgery";
  if (/conspirac|120b|61/.test(txt)) return "Criminal Conspiracy";
  if (/sexual|376|64|pocso/.test(txt)) return "Sexual Offences";
  if (/assault|hurt|323|324|115/.test(txt)) return "Assault";
  if (/arms|weapon|firearm|25 arms/.test(txt)) return "Arms-Related Offences";
  return "Other Recorded Offences";
}

function na(v) {
  if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) return "No Data Available";
  return Array.isArray(v) ? v.join(", ") : String(v);
}

export function getCaseIntelligence(graph, docs = []) {
  if (!graph) return [];
  const firEvents = new Map();
  for (const ev of graph.events || []) {
    if (ev.kind === "fir" && ev.id) firEvents.set(ev.id, ev);
  }

  const cases = [];
  for (const n of graph.nodes.values()) {
    if (n.type !== "event") continue;
    const p = n.props || {};
    const ev = firEvents.get(n.id) || {};
    const links = graph.adj.get(n.id) || [];

    const accused = [];
    const complainants = [];
    const witnesses = [];
    const victims = [];
    const arrested = [];
    const agencies = [];
    const otherEntities = [];
    const evidenceRefs = [];

    for (const l of links) {
      const target = graph.nodes.get(l.to);
      if (!target) continue;
      const role = String(l.edge.props?.role || "").toLowerCase();
      if (l.edge.props?.evidence) {
        evidenceRefs.push({ text: l.edge.props.evidence, doc: l.edge.props.doc || "Graph Edge" });
      }
      if (target.type === "org" || role.includes("station")) {
        agencies.push(target);
      } else if (target.type === "person") {
        if (role === "complainant") complainants.push(target);
        else if (role === "witness") witnesses.push(target);
        else if (role === "victim") victims.push(target);
        else if (role === "arrested") arrested.push(target);
        else if (role === "accused") accused.push(target);
        else otherEntities.push({ node: target, role: role || l.edge.type });
      } else {
        otherEntities.push({ node: target, role: l.edge.type });
      }
    }

    const sections = Array.isArray(p.sections) ? p.sections : p.sections ? [p.sections] : [];
    const category = classifyCrimeCategory(p.crime || n.label, sections);
    const linkedIds = new Set([...accused, ...arrested, ...complainants].map((x) => x.id));

    // Linked transactions involving accused/linked accounts
    const relatedAccounts = new Set();
    for (const pid of linkedIds) {
      for (const l of graph.adj.get(pid) || []) {
        const t = graph.nodes.get(l.to);
        if (t && t.type === "account") relatedAccounts.add(t.id);
      }
    }
    const txns = (graph.events || []).filter(
      (e) => e.kind === "txn" && (relatedAccounts.has(e.from) || relatedAccounts.has(e.to))
    );

    const sourceDocs = (docs || []).filter((d) =>
      (d.text || "").includes(n.id) || accused.some((a) => (d.text || "").toLowerCase().includes(a.label.toLowerCase()))
    );

    cases.push({
      id: n.id,
      firNumber: n.label || n.id,
      rawCrime: p.crime || "No Data Available",
      category,
      description: ev.narrative || p.narrative || p.description || "No Data Available",
      sections: sections.length ? sections.join(", ") : "No Data Available",
      date: p.date ? fmtDate(p.date) : "No Data Available",
      rawDate: p.date || null,
      location: [p.station, p.district].filter(Boolean).join(", ") || "No Data Available",
      district: p.district || "No Data Available",
      station: p.station || "No Data Available",
      status: p.status || "Under Investigation",
      verification: n.confidence >= 0.9 ? "Verified Record" : "Extracted / Unverified",
      sources: [...(n.sources || [])],
      accused,
      arrested,
      complainants,
      witnesses,
      victims,
      agencies,
      otherEntities,
      txns: txns.slice(0, 15),
      evidenceRefs,
      sourceDocs: sourceDocs.slice(0, 6),
    });
  }

  cases.sort((a, b) => (b.rawDate || 0) - (a.rawDate || 0));
  return cases;
}

export function getCrimeAnalytics(graph) {
  const cases = getCaseIntelligence(graph, []);
  const byCategory = new Map();
  const byLocation = new Map();
  const byStatus = new Map();

  for (const cat of CRIME_CATEGORY_LIST) {
    byCategory.set(cat, { category: cat, cases: 0, persons: new Set() });
  }

  for (const c of cases) {
    const entry = byCategory.get(c.category) || { category: c.category, cases: 0, persons: new Set() };
    entry.cases += 1;
    for (const p of [...c.accused, ...c.arrested]) entry.persons.add(p.id);
    byCategory.set(c.category, entry);

    const loc = c.district !== "No Data Available" ? c.district : c.location;
    byLocation.set(loc, (byLocation.get(loc) || 0) + 1);
    byStatus.set(c.status, (byStatus.get(c.status) || 0) + 1);
  }

  // Convictions & Acquittals strictly from court/document records
  let convictionsCount = 0;
  let acquittalsCount = 0;
  for (const e of graph.edgeList || []) {
    if (e.type === "CONVICTED") convictionsCount++;
  }
  for (const c of cases) {
    if (/acquitted/i.test(c.status)) acquittalsCount++;
  }

  const pendingOrOngoing = cases.filter((c) => !/closed|disposed|convicted|acquitted/i.test(c.status)).length;

  return {
    totalCases: cases.length,
    convictionsCount,
    acquittalsCount,
    pendingOrOngoing,
    categoryStats: [...byCategory.values()].filter((x) => x.cases > 0).sort((a, b) => b.cases - a.cases),
    locationStats: [...byLocation.entries()].sort((a, b) => b[1] - a[1]),
    statusStats: [...byStatus.entries()].sort((a, b) => b[1] - a[1]),
    cases,
  };
}

export function getEntityLegalProfile(graph, A, patterns, docs, id) {
  const n = graph.nodes.get(id);
  if (!n) return null;
  const p = n.props || {};
  const m = (A && A.byNode.get(id)) || { degree: n.degree || 0, wdegree: 0, betweenness: 0, pageRank: 0, closeness: 0, core: 1, community: 0 };
  const links = graph.adj.get(id) || [];

  // Derive Legal Statuses strictly from documented edges/records (NEVER from centrality/associations)
  const statuses = new Set();
  const convictions = [];
  const firRecords = [];
  const crimeClassifications = [];
  const connected = {
    persons: [],
    orgs: [],
    accounts: [],
    phones: [],
    locations: [],
    vehicles: [],
    events: [],
    documents: [],
  };
  const evidenceItems = [];

  for (const l of links) {
    const t = graph.nodes.get(l.to);
    if (!t) continue;
    const ep = l.edge.props || {};
    if (ep.evidence) {
      evidenceItems.push({ text: ep.evidence, doc: ep.doc || "Documented Edge", relation: l.edge.type, entity: t.label });
    }

    if (t.type === "person") connected.persons.push({ node: t, link: l });
    else if (t.type === "org") connected.orgs.push({ node: t, link: l });
    else if (t.type === "account") connected.accounts.push({ node: t, link: l });
    else if (t.type === "phone") connected.phones.push({ node: t, link: l });
    else if (t.type === "location") connected.locations.push({ node: t, link: l });
    else if (t.type === "vehicle") connected.vehicles.push({ node: t, link: l });
    else if (t.type === "event") connected.events.push({ node: t, link: l });
    else if (t.type === "document") connected.documents.push({ node: t, link: l });

    if (l.edge.type === "CONVICTED" && t.type === "document") {
      statuses.add("Convicted");
      convictions.push({
        id: t.id,
        year: ep.year || t.props?.year || "No Data Available",
        crime: ep.crime || t.props?.crime || t.label,
        court: ep.court || t.props?.court || "No Data Available",
        section: t.props?.section || "No Data Available",
        source: [...(t.sources || [])].join(", ") || "CRIMINAL_HISTORY_DB",
      });
      crimeClassifications.push({
        category: classifyCrimeCategory(ep.crime || t.props?.crime || "", [t.props?.section || ""]),
        firOrCaseId: t.id,
        sections: t.props?.section || "No Data Available",
        date: ep.year ? String(ep.year) : "No Data Available",
        location: ep.court || t.props?.court || "No Data Available",
        role: "Convicted (Court Record)",
        caseStatus: "Convicted",
        evidenceRefs: t.label,
        sourceRecords: [...(t.sources || [])].join(", ") || "CRIMINAL_HISTORY_DB",
        verificationStatus: "Verified Court Record",
      });
    }

    if (t.type === "event") {
      const tp = t.props || {};
      const roleRaw = String(ep.role || "").toLowerCase();
      let roleLabel = "Associated in Record";
      if (roleRaw === "accused") { statuses.add("Accused"); roleLabel = "Accused"; }
      else if (roleRaw === "arrested") { statuses.add("Arrested"); roleLabel = "Arrested"; }
      else if (roleRaw === "complainant") { statuses.add("Complainant"); roleLabel = "Complainant"; }
      else if (roleRaw === "witness") { statuses.add("Witness"); roleLabel = "Witness"; }
      else if (roleRaw === "victim") { statuses.add("Victim"); roleLabel = "Victim"; }
      else if (roleRaw === "suspect") { statuses.add("Suspect"); roleLabel = "Suspect"; }
      else if (/investigation/i.test(tp.status || "")) { statuses.add("Under Investigation"); }

      if (/acquitted/i.test(tp.status || "")) statuses.add("Acquitted");
      if (/discharged/i.test(tp.status || "")) statuses.add("Discharged");

      const secs = Array.isArray(tp.sections) ? tp.sections.join(", ") : (ep.sections || tp.sections || "No Data Available");
      const cat = classifyCrimeCategory(tp.crime || ep.crime || "", secs);

      firRecords.push({
        id: t.id,
        label: t.label,
        crime: tp.crime || ep.crime || "No Data Available",
        category: cat,
        station: tp.station || "No Data Available",
        district: tp.district || "No Data Available",
        sections: secs,
        status: tp.status || "Under Investigation",
        date: tp.date ? fmtDate(tp.date) : "No Data Available",
        rawDate: tp.date || 0,
        role: roleLabel,
        source: [...(t.sources || [])].join(", ") || "FIR_DB",
      });

      crimeClassifications.push({
        category: cat,
        firOrCaseId: t.label || t.id,
        sections: secs,
        date: tp.date ? fmtDate(tp.date) : "No Data Available",
        location: [tp.station, tp.district].filter(Boolean).join(", ") || "No Data Available",
        role: roleLabel,
        caseStatus: tp.status || "Under Investigation",
        evidenceRefs: ep.evidence || t.label,
        sourceRecords: [...(t.sources || [])].join(", ") || "FIR_DB",
        verificationStatus: t.confidence >= 0.9 ? "Verified Record" : "Unverified / Extracted",
      });
    }
  }

  if (statuses.size === 0) {
    statuses.add(n.confidence >= 0.9 ? "No Criminal Status Recorded" : "Unknown / Unverified");
  }

  // Financial Intelligence
  const accountIds = new Set(connected.accounts.map((a) => a.node.id));
  if (n.type === "account") accountIds.add(n.id);
  const transactions = (graph.events || [])
    .filter((ev) => ev.kind === "txn" && (accountIds.has(ev.from) || accountIds.has(ev.to)))
    .map((ev) => ({
      date: ev.t ? fmtDate(ev.t) : "No Data Available",
      rawDate: ev.t || 0,
      amount: ev.amount != null ? fmtMoney(ev.amount) : "No Data Available",
      channel: ev.channel || "No Data Available",
      fromId: ev.from,
      fromLabel: graph.nodes.get(ev.from)?.label || ev.from,
      toId: ev.to,
      toLabel: graph.nodes.get(ev.to)?.label || ev.to,
      ref: ev.ref || "No Data Available",
      purpose: ev.purpose || "No Data Available",
      verified: graph.nodes.get(ev.from)?.confidence >= 0.9 && graph.nodes.get(ev.to)?.confidence >= 0.9,
    }))
    .sort((a, b) => b.rawDate - a.rawDate);

  // 2-hop indirect connections (explicitly separated from direct)
  const directIds = new Set([id, ...links.map((l) => l.to)]);
  const indirectPersons = new Map();
  for (const l of links) {
    const mid = graph.nodes.get(l.to);
    if (!mid) continue;
    for (const l2 of graph.adj.get(mid.id) || []) {
      if (directIds.has(l2.to)) continue;
      const target2 = graph.nodes.get(l2.to);
      if (target2 && target2.type === "person" && !indirectPersons.has(target2.id)) {
        indirectPersons.set(target2.id, { node: target2, via: mid.label, viaId: mid.id, relation: l2.edge.type });
      }
    }
  }

  // Chronological Timeline
  const timeline = [];
  for (const f of firRecords) {
    timeline.push({ rawDate: f.rawDate || 0, date: f.date, type: "FIR / Case", title: `${f.label} (${f.role})`, detail: `${f.crime} — ${f.station}`, source: f.source });
  }
  for (const tx of transactions.slice(0, 12)) {
    timeline.push({ rawDate: tx.rawDate || 0, date: tx.date, type: "Transaction", title: `${tx.amount} via ${tx.channel}`, detail: `${tx.fromLabel} → ${tx.toLabel}`, source: tx.ref });
  }
  for (const ev of graph.events || []) {
    if (ev.kind === "sighting" && ev.person === id) {
      const loc = graph.nodes.get(ev.location)?.label || ev.location;
      timeline.push({ rawDate: ev.t || 0, date: fmtDate(ev.t), type: "Sighting", title: `Observed at ${loc}`, detail: ev.source || "Surveillance", source: ev.source || "SIG_DB" });
    }
  }
  timeline.sort((a, b) => b.rawDate - a.rawDate);

  // Matching source documents
  const sourceDocs = (docs || []).filter((d) =>
    (d.text || "").toLowerCase().includes(n.label.toLowerCase()) ||
    [...(n.aliases || [])].some((al) => (d.text || "").toLowerCase().includes(al.toLowerCase()))
  );

  const findings = (patterns?.findings || []).filter((f) => f.nodes.includes(id));

  return {
    node: n,
    metrics: m,
    legalStatuses: [...statuses],
    identity: {
      fullName: na(n.label),
      uniqueId: na(n.id),
      aliases: n.aliases?.size ? [...n.aliases].join(", ") : na(p.alias),
      ageOrDob: p.dob || (p.age != null ? `${p.age} years` : "No Data Available"),
      gender: p.gender === "M" ? "Male" : p.gender === "F" ? "Female" : na(p.gender),
      address: na(p.address || p.homeName || p.city),
      occupation: na(p.role ? p.role.replace(/_/g, " ") : p.occupation),
      verification: n.confidence >= 0.9 ? "Verified Record" : "Extracted / Unverified",
      sources: [...(n.sources || [])].join(", ") || "No Data Available",
    },
    convictions,
    firRecords,
    crimeClassifications,
    transactions,
    connected,
    indirectPersons: [...indirectPersons.values()].slice(0, 12),
    evidenceItems,
    sourceDocs,
    timeline,
    findings,
  };
}

export function globalSearch(graph, docs = [], query = "") {
  const q = String(query || "").trim().toLowerCase();
  if (!graph || q.length < 2) return [];
  const results = [];

  for (const n of graph.nodes.values()) {
    const aliasStr = n.aliases?.size ? [...n.aliases].join(" ") : "";
    const propsStr = JSON.stringify(n.props || {});
    const hay = `${n.id} ${n.label} ${aliasStr} ${propsStr}`.toLowerCase();
    if (hay.includes(q)) {
      const cat = n.type === "event" ? classifyCrimeCategory(n.props?.crime || "", n.props?.sections) : null;
      results.push({
        kind: NODE_TYPES[n.type]?.label || n.type,
        type: n.type,
        id: n.id,
        title: n.label,
        subtitle: cat ? `${cat} · ${n.props?.station || ""}` : (n.props?.role || n.props?.homeName || n.id),
        sources: [...(n.sources || [])].join(", ") || "Graph Registry",
        nodeId: n.id,
      });
    }
  }

  for (const d of docs || []) {
    if (`${d.id} ${d.title} ${d.source} ${d.text}`.toLowerCase().includes(q)) {
      results.push({
        kind: "Source Document",
        type: "document",
        id: d.id,
        title: d.title || d.id,
        subtitle: `${d.source || "Document"} · ${d.date ? fmtDate(d.date) : ""}`,
        sources: d.source || d.id,
        docId: d.id,
      });
    }
  }

  return results.slice(0, 30);
}
