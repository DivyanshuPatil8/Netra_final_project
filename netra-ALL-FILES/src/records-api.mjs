import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CRIME_CATEGORIES,
  initRecordsDb,
  encryptField,
  decryptField,
  verifyPassword,
} from "./records-db.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.RECORDS_DB_PATH || path.join(__dirname, "..", "data", "records.db");
const { db, encKey } = initRecordsDb(DB_PATH);

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function safeJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function logAudit(user, action, criminalId = "", details = "") {
  try {
    db.prepare(
      "INSERT INTO record_audit_logs (user_id, username, action, criminal_id, details) VALUES (?, ?, ?, ?, ?)"
    ).run(user?.id || null, user?.username || "system", action, String(criminalId), String(details));
  } catch {}
}

function getAuthUser(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, s.expires_at
       FROM record_sessions s JOIN record_users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM record_sessions WHERE token = ?").run(token);
    return null;
  }
  return { id: row.id, username: row.username, full_name: row.full_name, role: row.role, token };
}

function requireUser(req, res, roles = null) {
  const user = getAuthUser(req);
  if (!user) {
    json(res, 401, { error: "Authentication required" });
    return null;
  }
  if (roles && !roles.includes(user.role)) {
    json(res, 403, { error: `Access denied. Required role: ${roles.join(" or ")}` });
    return null;
  }
  return user;
}

function canViewSensitive(user) {
  return user && ["admin", "investigator"].includes(user.role);
}

function formatRecord(row, user) {
  const authorized = canViewSensitive(user);
  return {
    id: row.id,
    criminal_id: row.criminal_id,
    full_name: row.full_name,
    photo_url: row.photo_url || "",
    age: row.age,
    gender: row.gender || "",
    address: authorized ? decryptField(row.address_enc, encKey) : "[Restricted — Authorized Personnel Only]",
    contact: authorized ? decryptField(row.contact_enc, encKey) : "[Restricted — Authorized Personnel Only]",
    id_number: authorized ? decryptField(row.id_number_enc, encKey) : "[Restricted — Authorized Personnel Only]",
    crime_category: row.crime_category,
    crime_committed: row.crime_committed,
    crime_description: row.crime_description || "",
    crime_date: row.crime_date,
    crime_location: row.crime_location,
    case_number: row.case_number,
    police_station: row.police_station,
    case_status: row.case_status,
    arrest_status: row.arrest_status,
    legal_classification: row.legal_classification,
    sentence_punishment: row.sentence_punishment || "",
    court_proceedings: row.court_proceedings || "",
    arrest_details: row.arrest_details || "",
    timeline: safeJson(row.timeline_json, []),
    documents: authorized ? safeJson(row.documents_json, []) : [],
    sensitive_access_granted: authorized,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function nextCriminalId() {
  const maxId = Number(db.prepare("SELECT MAX(id) AS m FROM criminal_records").get()?.m || 0) + 101;
  return `CRM-2026-${String(maxId).padStart(4, "0")}`;
}

export async function handleRecordsApi(req, res, urlObj, readJsonBody) {
  const p = urlObj.pathname;
  const m = req.method;

  // ── AUTH ─────────────────────────────────────────────────────────────────
  if (m === "POST" && p === "/api/records/auth/login") {
    const body = await readJsonBody(req).catch(() => null);
    if (!body?.username || !body?.password) return json(res, 400, { error: "Username and password required" });
    const user = db.prepare("SELECT * FROM record_users WHERE lower(username) = ?").get(String(body.username).trim().toLowerCase());
    if (!user || !verifyPassword(body.password, user.password_hash)) {
      return json(res, 401, { error: "Invalid username or password" });
    }
    const token = crypto.randomBytes(32).toString("hex");
    const exp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare("INSERT INTO record_sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, user.id, exp);
    logAudit(user, "LOGIN", "", "Signed in to Criminal Records Dashboard");
    return json(res, 200, { token, user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role } });
  }

  if (m === "POST" && p === "/api/records/auth/logout") {
    const user = getAuthUser(req);
    if (user) {
      db.prepare("DELETE FROM record_sessions WHERE token = ?").run(user.token);
      logAudit(user, "LOGOUT", "", "Signed out");
    }
    return json(res, 200, { ok: true });
  }

  if (m === "GET" && p === "/api/records/auth/me") {
    const user = requireUser(req, res);
    if (!user) return;
    const { token: _t, ...safe } = user;
    return json(res, 200, { user: safe });
  }

  // ── CATEGORIES & STATS ───────────────────────────────────────────────────
  if (m === "GET" && p === "/api/records/categories") {
    const user = requireUser(req, res);
    if (!user) return;
    const counts = new Map(
      db.prepare("SELECT crime_category, COUNT(*) AS c FROM criminal_records GROUP BY crime_category").all().map((r) => [r.crime_category, r.c])
    );
    return json(res, 200, {
      categories: CRIME_CATEGORIES.map((name) => ({ name, count: counts.get(name) || 0 })),
    });
  }

  if (m === "GET" && p === "/api/records/stats") {
    const user = requireUser(req, res);
    if (!user) return;
    const all = db.prepare("SELECT crime_category, crime_date, crime_location, case_status FROM criminal_records").all();
    const total = all.length;
    const murder = all.filter((r) => r.crime_category === "Murder").length;
    const attemptedMurder = all.filter((r) => r.crime_category === "Attempted Murder (Half Murder)").length;
    const cyber = all.filter((r) => r.crime_category === "Cyber Crime" || r.crime_category === "Digital Hacking").length;
    const theft = all.filter((r) => r.crime_category === "Theft").length;
    const solved = all.filter((r) => r.case_status === "Solved" || r.case_status === "Closed").length;
    const pending = all.filter((r) => ["Pending", "Under Investigation", "Charge Sheet Filed"].includes(r.case_status)).length;

    const categoryDist = CRIME_CATEGORIES.map((cat) => ({
      label: cat,
      count: all.filter((r) => r.crime_category === cat).length,
    }));

    const monthMap = new Map();
    const locMap = new Map();
    const statusMap = new Map();
    for (const r of all) {
      const ym = String(r.crime_date || "").slice(0, 7) || "Unknown";
      monthMap.set(ym, (monthMap.get(ym) || 0) + 1);
      const loc = r.crime_location || "Unknown";
      locMap.set(loc, (locMap.get(loc) || 0) + 1);
      statusMap.set(r.case_status, (statusMap.get(r.case_status) || 0) + 1);
    }

    return json(res, 200, {
      kpis: { total, murder, attemptedMurder, cyber, theft, solved, pending },
      charts: {
        categoryDist,
        monthlyStats: [...monthMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, count]) => ({ label, count })),
        locationStats: [...locMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, count]) => ({ label, count })),
        statusDist: [...statusMap.entries()].map(([label, count]) => ({ label, count })),
      },
    });
  }

  // ── AUDIT LOG ────────────────────────────────────────────────────────────
  if (m === "GET" && p === "/api/records/audit") {
    const user = requireUser(req, res, ["admin", "investigator"]);
    if (!user) return;
    const logs = db.prepare("SELECT * FROM record_audit_logs ORDER BY id DESC LIMIT 100").all();
    return json(res, 200, { logs });
  }

  // ── LIST / FILTER / PAGINATE ─────────────────────────────────────────────
  if (m === "GET" && p === "/api/records") {
    const user = requireUser(req, res);
    if (!user) return;
    const q = (urlObj.searchParams.get("q") || "").trim().toLowerCase();
    const category = urlObj.searchParams.get("category") || "";
    const location = (urlObj.searchParams.get("location") || "").trim().toLowerCase();
    const dateFrom = urlObj.searchParams.get("dateFrom") || "";
    const dateTo = urlObj.searchParams.get("dateTo") || "";
    const caseStatus = urlObj.searchParams.get("caseStatus") || "";
    const arrestStatus = urlObj.searchParams.get("arrestStatus") || "";
    const sort = urlObj.searchParams.get("sort") || "newest";
    const page = Math.max(1, Number(urlObj.searchParams.get("page") || 1));
    const limit = Math.min(50, Math.max(1, Number(urlObj.searchParams.get("limit") || 6)));

    let rows = db.prepare("SELECT * FROM criminal_records").all().filter((r) => {
      if (q && !`${r.full_name} ${r.criminal_id} ${r.case_number} ${r.crime_committed} ${r.crime_location}`.toLowerCase().includes(q)) return false;
      if (category && r.crime_category !== category) return false;
      if (location && !r.crime_location.toLowerCase().includes(location)) return false;
      if (dateFrom && r.crime_date < dateFrom) return false;
      if (dateTo && r.crime_date > dateTo) return false;
      if (caseStatus && r.case_status !== caseStatus) return false;
      if (arrestStatus && r.arrest_status !== arrestStatus) return false;
      return true;
    });

    if (sort === "oldest") rows.sort((a, b) => a.crime_date.localeCompare(b.crime_date));
    else if (sort === "name") rows.sort((a, b) => a.full_name.localeCompare(b.full_name));
    else if (sort === "age") rows.sort((a, b) => (a.age || 0) - (b.age || 0));
    else rows.sort((a, b) => b.id - a.id);

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const paged = rows.slice(offset, offset + limit).map((r) => formatRecord(r, user));

    return json(res, 200, { records: paged, total, page, totalPages, limit });
  }

  // ── SINGLE RECORD ────────────────────────────────────────────────────────
  const idMatch = p.match(/^\/api\/records\/(\d+)$/);
  if (m === "GET" && idMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    const row = db.prepare("SELECT * FROM criminal_records WHERE id = ?").get(Number(idMatch[1]));
    if (!row) return json(res, 404, { error: "Record not found" });
    if (canViewSensitive(user)) logAudit(user, "VIEW_SENSITIVE", row.criminal_id, "Viewed full criminal profile");
    return json(res, 200, { record: formatRecord(row, user) });
  }

  // ── CREATE ───────────────────────────────────────────────────────────────
  if (m === "POST" && p === "/api/records") {
    const user = requireUser(req, res, ["admin", "investigator"]);
    if (!user) return;
    const body = await readJsonBody(req, 5 * 1024 * 1024).catch(() => null);
    if (!body?.full_name || !body?.crime_category || !body?.crime_committed || !body?.crime_date || !body?.crime_location || !body?.case_number || !body?.police_station) {
      return json(res, 400, { error: "Required: full_name, crime_category, crime_committed, crime_date, crime_location, case_number, police_station" });
    }
    const criminalId = String(body.criminal_id || "").trim() || nextCriminalId();
    const legalClass = ["Accused", "Convicted", "Acquitted"].includes(body.legal_classification) ? body.legal_classification : "Accused";
    const sentence = legalClass === "Convicted" ? String(body.sentence_punishment || "").trim() : String(body.sentence_punishment || (legalClass === "Acquitted" ? "Acquitted" : "Pending trial (No conviction)")).trim();

    try {
      const info = db
        .prepare(
          `INSERT INTO criminal_records (
            criminal_id, full_name, photo_url, age, gender,
            address_enc, contact_enc, id_number_enc,
            crime_category, crime_committed, crime_description,
            crime_date, crime_location, case_number, police_station,
            case_status, arrest_status, legal_classification,
            sentence_punishment, court_proceedings, arrest_details,
            timeline_json, documents_json, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          criminalId,
          String(body.full_name).trim(),
          String(body.photo_url || "").trim(),
          body.age ? Number(body.age) : null,
          String(body.gender || "").trim(),
          encryptField(body.address || "", encKey),
          encryptField(body.contact || "", encKey),
          encryptField(body.id_number || "", encKey),
          String(body.crime_category).trim(),
          String(body.crime_committed).trim(),
          String(body.crime_description || "").trim(),
          String(body.crime_date).trim(),
          String(body.crime_location).trim(),
          String(body.case_number).trim(),
          String(body.police_station).trim(),
          String(body.case_status || "Pending").trim(),
          String(body.arrest_status || "Not Arrested").trim(),
          legalClass,
          sentence,
          String(body.court_proceedings || "").trim(),
          String(body.arrest_details || "").trim(),
          JSON.stringify(Array.isArray(body.timeline) ? body.timeline : [{ date: body.crime_date, title: "Case Registered", status: "Completed" }]),
          JSON.stringify(Array.isArray(body.documents) ? body.documents : []),
          user.id
        );
      const created = db.prepare("SELECT * FROM criminal_records WHERE id = ?").get(info.lastInsertRowid);
      logAudit(user, "CREATE", created.criminal_id, `Created criminal record for ${created.full_name}`);
      return json(res, 201, { record: formatRecord(created, user) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // ── UPDATE ───────────────────────────────────────────────────────────────
  if (m === "PUT" && idMatch) {
    const user = requireUser(req, res, ["admin", "investigator"]);
    if (!user) return;
    const id = Number(idMatch[1]);
    const existing = db.prepare("SELECT * FROM criminal_records WHERE id = ?").get(id);
    if (!existing) return json(res, 404, { error: "Record not found" });
    const body = await readJsonBody(req, 5 * 1024 * 1024).catch(() => null);
    if (!body) return json(res, 400, { error: "Invalid JSON" });

    db.prepare(
      `UPDATE criminal_records SET
        full_name = ?, photo_url = ?, age = ?, gender = ?,
        address_enc = ?, contact_enc = ?, id_number_enc = ?,
        crime_category = ?, crime_committed = ?, crime_description = ?,
        crime_date = ?, crime_location = ?, case_number = ?, police_station = ?,
        case_status = ?, arrest_status = ?, legal_classification = ?,
        sentence_punishment = ?, court_proceedings = ?, arrest_details = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      String(body.full_name ?? existing.full_name).trim(),
      String(body.photo_url ?? existing.photo_url).trim(),
      body.age !== undefined ? (body.age === "" || body.age === null ? null : Number(body.age)) : existing.age,
      String(body.gender ?? existing.gender).trim(),
      body.address !== undefined ? encryptField(body.address, encKey) : existing.address_enc,
      body.contact !== undefined ? encryptField(body.contact, encKey) : existing.contact_enc,
      body.id_number !== undefined ? encryptField(body.id_number, encKey) : existing.id_number_enc,
      String(body.crime_category ?? existing.crime_category).trim(),
      String(body.crime_committed ?? existing.crime_committed).trim(),
      String(body.crime_description ?? existing.crime_description).trim(),
      String(body.crime_date ?? existing.crime_date).trim(),
      String(body.crime_location ?? existing.crime_location).trim(),
      String(body.case_number ?? existing.case_number).trim(),
      String(body.police_station ?? existing.police_station).trim(),
      String(body.case_status ?? existing.case_status).trim(),
      String(body.arrest_status ?? existing.arrest_status).trim(),
      String(body.legal_classification ?? existing.legal_classification).trim(),
      String(body.sentence_punishment ?? existing.sentence_punishment).trim(),
      String(body.court_proceedings ?? existing.court_proceedings).trim(),
      String(body.arrest_details ?? existing.arrest_details).trim(),
      id
    );
    const updated = db.prepare("SELECT * FROM criminal_records WHERE id = ?").get(id);
    logAudit(user, "UPDATE", updated.criminal_id, `Updated record for ${updated.full_name}`);
    return json(res, 200, { record: formatRecord(updated, user) });
  }

  // ── DELETE ───────────────────────────────────────────────────────────────
  if (m === "DELETE" && idMatch) {
    const user = requireUser(req, res, ["admin"]);
    if (!user) return;
    const id = Number(idMatch[1]);
    const existing = db.prepare("SELECT criminal_id, full_name FROM criminal_records WHERE id = ?").get(id);
    if (!existing) return json(res, 404, { error: "Record not found" });
    db.prepare("DELETE FROM criminal_records WHERE id = ?").run(id);
    logAudit(user, "DELETE", existing.criminal_id, `Deleted record for ${existing.full_name}`);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: "Records API route not found" });
}
