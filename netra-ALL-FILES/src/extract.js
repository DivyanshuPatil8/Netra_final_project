import {
  normalizePhone,
  normalizeVehicle,
  normalizeName,
  jaccard,
  nameTokens,
  hashString,
  pad,
} from "./util.js";
import { CITIES, LOCATION_TOKENS, LOCATION_LOOKUP, ORG_SUFFIXES, POLICE_STATIONS } from "./gazetteer.js";

export const RX = {
  phone: /(?:\+?91[\s-]?)?\b([6-9]\d{9})\b/g,
  landline: /\b0(\d{2,4})[\s-]?(\d{6,8})\b/g,
  vehicle: /\b([A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{0,3}[\s-]?\d{4})\b/g,
  account: /\b(\d{9,18})\b/g,
  ifsc: /\b([A-Z]{4}0[A-Z0-9]{6})\b/g,
  upi: /\b([a-zA-Z0-9._-]{3,})@(okaxis|oksbi|okhdfcbank|okicici|ybl|paytm|apl|upi|ibl|axl)\b/g,
  amount: /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(crore|cr|lakh|lakhs|lac|thousand|k)?\b/gi,
  amount2: /\b([\d,]{3,}(?:\.\d+)?)\s*(crore|cr|lakh|lakhs)\b/gi,
  date: /\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/g,
  dateText: /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/gi,
  time: /\b(\d{1,2})[:.](\d{2})\s*(am|pm|hrs|hours)?\b/gi,
  fir: /\b(?:FIR\s*(?:No\.?|number)?\s*)?(\d{1,4})\s*\/\s*(\d{2,4})\b/gi,
  org: /\b([A-Z][A-Za-z&.]+(?:\s+[A-Z][A-Za-z&.]+){0,3}\s+(?:Pvt\.?\s+Ltd\.?|Private\s+Limited|Enterprises|Traders|Exports|Logistics|Infra|Infrastructure|Builders|Realtors|Imports|Corporation|Holdings|Industries|Constructions|Transport|Agencies|Solutions|Finance|Capital|& Co\.?))\b/g,
  namedPerson:
    /\b(?:Shri|Shree|Sri|Mr\.?|Smt\.?|Mrs\.?|Ms\.?|Dr\.?)?\s?([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,3})\b/g,
  role: /\b(s\/o|w\/o|d\/o|son of|wife of|daughter of|brother of|sister of|father of|driver of|manager of|partner of|associate of|member of|director of|employee of|resident of|native of|owner of|a\/k\/a|alias|aka|absconding|arrested|detained|convicted|history[- ]sheeter|wanted|absconder|kingpin|mastermind|procurer|supplier|receiver|hawala|account holder)\b/gi,
  currencyWord: /\b(hawala|benami|kickback|bribe|ransom|extortion|proceeds of crime|shell company|dummy account|mule account|round[- ]tripping)\b/gi,
};

const AMOUNT_MULT = {
  crore: 1e7, cr: 1e7, lakh: 1e5, lakhs: 1e5, lac: 1e5, thousand: 1e3, k: 1e3,
};

const MONTH_ABBR = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

export function parseAmount(numStr, mult) {
  const v = parseFloat(String(numStr).replace(/,/g, ""));
  if (isNaN(v)) return null;
  return Math.round(v * (AMOUNT_MULT[(mult || "").toLowerCase()] || 1));
}

export function parseDateParts(d, m, y) {
  let day = parseInt(d, 10);
  let mon = parseInt(m, 10) - 1;
  let yr = parseInt(y, 10);
  if (yr < 100) yr += yr > 40 ? 1900 : 2000;
  if (mon > 11 && day <= 12) {
    const t = mon;
    mon = day - 1;
    day = t + 1;
  }
  if (mon < 0 || mon > 11 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(yr, mon, day, 12, 0, 0));
  return isNaN(dt.getTime()) ? null : dt.getTime();
}

export function extractFromText(text, opts = {}) {
  const found = { person: [], org: [], location: [], phone: [], account: [], vehicle: [], event: [], money: [] };
  const relations = [];
  const push = (type, raw, meta) => {
    if (!raw || String(raw).trim().length < 2) return;
    found[type].push(Object.assign({ raw: String(raw).trim(), type }, meta || {}));
  };

  let m;
  RX.phone.lastIndex = 0;
  while ((m = RX.phone.exec(text))) push("phone", normalizePhone(m[1]), { pos: m.index });
  RX.vehicle.lastIndex = 0;
  while ((m = RX.vehicle.exec(text))) {
    const v = normalizeVehicle(m[1]);
    if (v.length >= 8 && v.length <= 12) push("vehicle", m[1].toUpperCase().replace(/\s+/g, " "), { pos: m.index });
  }
  RX.ifsc.lastIndex = 0;
  while ((m = RX.ifsc.exec(text))) push("account", m[1], { ifsc: true, pos: m.index });
  RX.upi.lastIndex = 0;
  while ((m = RX.upi.exec(text))) push("account", m[0], { upi: true, pos: m.index });
  RX.account.lastIndex = 0;
  while ((m = RX.account.exec(text))) {
    const a = m[1];
    if (a.length >= 11 && a.length <= 18 && !/^0+$/.test(a) && parseInt(a.slice(0, 2), 10) < 100) {
      push("account", a, { pos: m.index });
    }
  }

  const amounts = [];
  RX.amount.lastIndex = 0;
  while ((m = RX.amount.exec(text))) {
    const v = parseAmount(m[1], m[2]);
    if (v != null) amounts.push({ value: v, pos: m.index, raw: m[0] });
  }
  RX.amount2.lastIndex = 0;
  while ((m = RX.amount2.exec(text))) {
    const v = parseAmount(m[1], m[2]);
    if (v != null) amounts.push({ value: v, pos: m.index, raw: m[0] });
  }
  for (const a of amounts) push("money", a.raw, { value: a.value, pos: a.pos });

  const dates = [];
  RX.date.lastIndex = 0;
  while ((m = RX.date.exec(text))) {
    const t = parseDateParts(m[1], m[2], m[3]);
    if (t) dates.push(t);
  }
  RX.dateText.lastIndex = 0;
  while ((m = RX.dateText.exec(text))) {
    const t = parseDateParts(m[1], MONTH_ABBR[m[2].toLowerCase().slice(0, 3)] + 1, m[3]);
    if (t) dates.push(t);
  }

  RX.org.lastIndex = 0;
  while ((m = RX.org.exec(text))) push("org", m[1].replace(/\s+/g, " ").trim(), { pos: m.index });

  const lower = text.toLowerCase();
  for (const c of CITIES) {
    const re = new RegExp("\\b" + c.name.toLowerCase() + "\\b", "g");
    let mm;
    while ((mm = re.exec(lower))) push("location", c.name, { state: c.state, pos: mm.index });
    const st = new RegExp("\\b" + c.state.toLowerCase() + "\\b", "g");
    while ((mm = st.exec(lower))) push("location", c.state, { isState: true, pos: mm.index });
  }
  for (const token of LOCATION_TOKENS) {
    const re = new RegExp("\\b([A-Z][a-z]+)\\s+" + token.replace(/\s+/g, "\\s+") + "\\b", "g");
    while ((m = re.exec(text))) push("location", m[1] + " " + token, { pos: m.index, local: true });
  }
  for (const ps of POLICE_STATIONS) {
    if (lower.includes(ps.toLowerCase())) push("org", ps, { kind: "police", pos: lower.indexOf(ps.toLowerCase()) });
  }

  const sentences = splitSentences(text);
  for (const s of sentences) {
    const persons = extractPersonNames(s);
    for (const p of persons) push("person", p, { sentence: s });
    if (persons.length >= 2) {
      const rel = detectRelation(s);
      for (let i = 0; i < persons.length; i++) {
        for (let j = i + 1; j < persons.length; j++) {
          relations.push({
            a: persons[i],
            b: persons[j],
            type: rel.type,
            label: rel.label,
            evidence: s.trim(),
            confidence: rel.confidence,
          });
        }
      }
    }
    const orgsInSentence = [];
    RX.org.lastIndex = 0;
    let om;
    while ((om = RX.org.exec(s))) orgsInSentence.push(om[1].trim());
    for (const p of persons) {
      for (const o of orgsInSentence) {
        const rel = detectOrgRelation(s);
        relations.push({ a: p, b: o, aType: "person", bType: "org", type: rel.type, label: rel.label, evidence: s.trim(), confidence: rel.confidence });
      }
    }
  }

  return { entities: found, relations, dates, amounts, sentences, meta: opts };
}

export function splitSentences(text) {
  return String(text)
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?;])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);
}

const HONORIFICS = /^(shri|shree|sri|mr|mrs|ms|smt|dr|late|accused|witness|complainant|victim)\.?$/i;

export function extractPersonNames(sentence) {
  const words = sentence.split(/\s+/);
  const names = [];
  let cur = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[,;:()"']/g, "");
    const isCap = /^[A-Z][a-z]{1,}$/.test(w) || /^[A-Z][a-z]+[A-Z][a-z]+$/.test(w);
    if (isCap && !HONORIFICS.test(w)) {
      cur.push(w);
    } else {
      if (cur.length >= 2) names.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length >= 2) names.push(cur.join(" "));
  return names.filter((n) => {
    const parts = n.split(" ");
    if (parts.length > 4) return false;
    const first = parts[0].toLowerCase();
    if (LOCATION_LOOKUP.has(first)) return false;
    if (["Then", "Thereafter", "Subsequently", "During", "Investigation", "Case", "Section", "Act", "Court", "Police", "Station", "However", "Later", "Meanwhile", "Further", "Also", "The", "And", "After", "Before", "On", "In", "At"].includes(parts[0])) return false;
    return true;
  });
}

const REL_RULES = [
  { re: /\b(brother|sibling|bhai)\b/i, type: "RELATIVE", label: "Brother of" },
  { re: /\b(sister)\b/i, type: "RELATIVE", label: "Sister of" },
  { re: /\b(wife|spouse|husband)\b/i, type: "RELATIVE", label: "Spouse of" },
  { re: /\b(son|daughter|father|mother)\b/i, type: "RELATIVE", label: "Family of" },
  { re: /\b(driver|bodyguard|gunman|shooter)\b/i, type: "ASSOCIATED", label: "Employee of" },
  { re: /\b(partner|associate|accomplice|aide|henchman|aide-de-camp)\b/i, type: "ASSOCIATED", label: "Associate of" },
  { re: /\b(member|gang|syndicate|module|network)\b/i, type: "MEMBER_OF", label: "Gang associate" },
  { re: /\b(called|phoned|contacted|dialled|dialed|spoke to|in touch|conversation)\b/i, type: "CALLED", label: "In contact with" },
  { re: /\b(transferred|paid|deposited|remitted|wired|routed)\b/i, type: "TRANSACTED", label: "Funds transferred to" },
  { re: /\b(met|meeting|rendezvous)\b/i, type: "MET_AT", label: "Met" },
  { re: /\b(absconding|wanted|fled|escaped)\b/i, type: "ASSOCIATED", label: "Co-named (absconding)" },
  { re: /\b(intermediary|middleman|fixer|broker|liaison)\b/i, type: "INTERMEDIARY", label: "Acts as intermediary" },
  { re: /\b(introduced|known to|close to)\b/i, type: "ASSOCIATED", label: "Known to" },
];

export function detectRelation(sentence) {
  for (const r of REL_RULES) {
    if (r.re.test(sentence)) return { type: r.type, label: r.label, confidence: 0.75 };
  }
  return { type: "ASSOCIATED", label: "Co-mentioned in report", confidence: 0.45 };
}

export function detectOrgRelation(sentence) {
  if (/\b(director|promoter|proprietor|managing|md|ceo|chairman)\b/i.test(sentence))
    return { type: "DIRECTS", label: "Directs", confidence: 0.8 };
  if (/\b(employee|works|worked|staff|driver|accountant|manager)\b/i.test(sentence))
    return { type: "MEMBER_OF", label: "Employed by", confidence: 0.72 };
  return { type: "ASSOCIATED", label: "Linked to", confidence: 0.5 };
}

export function applyExtraction(graph, extraction, context) {
  const { docId, date, registerNode } = context;
  const created = [];
  for (const [type, items] of Object.entries(extraction.entities)) {
    if (type === "money") continue;
    for (const it of items) {
      const n = registerNode(type, it.raw, Object.assign({}, it, { docId, date }));
      if (n) created.push({ node: n, item: it });
    }
  }
  return created;
}

export function similarityScore(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;
  const j = jaccard(ta, tb);
  if (ta.join(" ") === tb.join(" ")) return 1;
  if (ta[0] === tb[0] && (ta[ta.length - 1] === tb[tb.length - 1])) return 0.9;
  return j;
}

export function docIdFor(source, seq) {
  return `${source.toUpperCase().replace(/\s+/g, "_")}_${pad(seq, 4)}`;
}

export function makeExtractionSummary(extraction) {
  const rows = [];
  for (const [type, items] of Object.entries(extraction.entities)) {
    if (type === "money") {
      rows.push({ type, count: items.length, sample: items.slice(0, 3).map((i) => i.raw).join(", ") });
      continue;
    }
    rows.push({ type, count: items.length, sample: items.slice(0, 4).map((i) => i.raw).join(", ") });
  }
  return rows;
}

export function stableId(prefix, label) {
  return prefix + ":" + hashString(label).toString(36);
}
