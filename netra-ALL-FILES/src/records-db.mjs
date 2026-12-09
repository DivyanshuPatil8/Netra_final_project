import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CRIME_CATEGORIES = [
  "Murder",
  "Attempted Murder (Half Murder)",
  "Cyber Crime",
  "Digital Hacking",
  "Theft",
  "Robbery",
  "Kidnapping",
  "Fraud",
  "Drug-Related Offences",
  "Assault",
  "Sexual Offences",
  "Other Crimes",
];

function getOrCreateEncryptionKey(dataDir) {
  const envKey = process.env.RECORDS_ENCRYPTION_KEY;
  if (envKey && envKey.length >= 32) {
    return crypto.createHash("sha256").update(envKey).digest();
  }
  const keyFile = path.join(dataDir, ".records.key");
  if (fs.existsSync(keyFile)) {
    return Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "hex");
  }
  const generated = crypto.randomBytes(32);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(keyFile, generated.toString("hex"), { mode: 0o600 });
  return generated;
}

export function encryptField(plaintext, key) {
  const val = String(plaintext || "").trim();
  if (!val) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(val, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

export function decryptField(payload, key) {
  if (!payload || !String(payload).includes(":")) return "";
  try {
    const [ivHex, tagHex, encHex] = String(payload).split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(encHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function initRecordsDb(dbPath) {
  const dataDir = path.dirname(dbPath);
  fs.mkdirSync(dataDir, { recursive: true });
  const encKey = getOrCreateEncryptionKey(dataDir);

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS record_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'investigator', 'viewer')) DEFAULT 'viewer',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS record_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES record_users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS criminal_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      criminal_id TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      photo_url TEXT DEFAULT '',
      age INTEGER,
      gender TEXT DEFAULT '',
      address_enc TEXT DEFAULT '',
      contact_enc TEXT DEFAULT '',
      id_number_enc TEXT DEFAULT '',
      crime_category TEXT NOT NULL,
      crime_committed TEXT NOT NULL,
      crime_description TEXT DEFAULT '',
      crime_date TEXT NOT NULL,
      crime_location TEXT NOT NULL,
      case_number TEXT NOT NULL,
      police_station TEXT NOT NULL,
      case_status TEXT NOT NULL CHECK (case_status IN ('Solved', 'Pending', 'Under Investigation', 'Charge Sheet Filed', 'Closed')) DEFAULT 'Pending',
      arrest_status TEXT NOT NULL CHECK (arrest_status IN ('Arrested', 'In Custody', 'On Bail', 'Wanted', 'Not Arrested')) DEFAULT 'Not Arrested',
      legal_classification TEXT NOT NULL CHECK (legal_classification IN ('Accused', 'Convicted', 'Acquitted')) DEFAULT 'Accused',
      sentence_punishment TEXT DEFAULT '',
      court_proceedings TEXT DEFAULT '',
      arrest_details TEXT DEFAULT '',
      timeline_json TEXT NOT NULL DEFAULT '[]',
      documents_json TEXT NOT NULL DEFAULT '[]',
      created_by INTEGER REFERENCES record_users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS record_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES record_users(id) ON DELETE SET NULL,
      username TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      criminal_id TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedRecords(db, encKey);
  return { db, encKey };
}

function seedRecords(db, encKey) {
  if (db.prepare("SELECT COUNT(*) AS c FROM record_users").get().c === 0) {
    const ins = db.prepare("INSERT INTO record_users (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)");
    ins.run("admin", "SP Vikram Rathore (Admin)", "admin", hashPassword("Admin@1234"));
    ins.run("investigator", "Inspector A. Kulkarni", "investigator", hashPassword("Investigator@1234"));
    ins.run("viewer", "Records Viewer", "viewer", hashPassword("Viewer@1234"));
  }

  if (db.prepare("SELECT COUNT(*) AS c FROM criminal_records").get().c === 0) {
    const ins = db.prepare(`
      INSERT INTO criminal_records (
        criminal_id, full_name, photo_url, age, gender,
        address_enc, contact_enc, id_number_enc,
        crime_category, crime_committed, crime_description,
        crime_date, crime_location, case_number, police_station,
        case_status, arrest_status, legal_classification,
        sentence_punishment, court_proceedings, arrest_details,
        timeline_json, documents_json, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const demo = [
      {
        cid: "CRM-2026-0101", name: "Raghavendra Singh", age: 39, gender: "Male",
        addr: "14 Civil Lines, Kanpur, UP", contact: "+91-98XXXXXX12", idn: "DL-UP78-201100441",
        cat: "Murder", committed: "Homicide in commercial warehouse dispute",
        desc: "Convicted after trial for fatal assault during an armed warehouse takeover.",
        date: "2025-08-14", loc: "Kanpur, Uttar Pradesh", caseNo: "FIR-KN-2025-0412", ps: "Kotwali PS, Kanpur",
        cStat: "Solved", aStat: "In Custody", legal: "Convicted",
        sent: "Life Imprisonment under BNS Section 103",
        court: "Sessions Court Kanpur — Judgment dated 2026-02-19",
        arrest: "Arrested on 2025-08-16 near Kanpur Central",
        tl: [
          { date: "2025-08-14", title: "FIR Registered", status: "Completed" },
          { date: "2025-08-16", title: "Arrest & Remand", status: "Completed" },
          { date: "2025-11-02", title: "Charge Sheet Filed", status: "Completed" },
          { date: "2026-02-19", title: "Conviction Pronounced", status: "Completed" },
        ],
        docs: [{ title: "Sessions Court Judgment", ref: "SC-412/2026" }, { title: "Forensic Ballistics Report", ref: "FSL-992" }],
      },
      {
        cid: "CRM-2026-0102", name: "Suresh Kumar Yadav", age: 31, gender: "Male",
        addr: "Plot 22, Vaishali Nagar, Ghaziabad, UP", contact: "+91-97XXXXXX45", idn: "PAN-XXXXY2210K",
        cat: "Attempted Murder (Half Murder)", committed: "Alleged grievous assault with sharp weapon",
        desc: "Alleged attack during highway toll altercation. Matter is currently under trial; accused is presumed innocent until proven guilty.",
        date: "2026-01-19", loc: "Ghaziabad, Uttar Pradesh", caseNo: "FIR-GZ-2026-0088", ps: "Indirapuram PS, Ghaziabad",
        cStat: "Pending", aStat: "Arrested", legal: "Accused",
        sent: "Pending trial (No conviction)",
        court: "CJM Court Ghaziabad — Next hearing 2026-12-20",
        arrest: "Arrested on 2026-01-20; judicial custody",
        tl: [
          { date: "2026-01-19", title: "FIR Registered (BNS 109)", status: "Completed" },
          { date: "2026-01-20", title: "Accused Arrested", status: "Completed" },
          { date: "2026-04-11", title: "Trial Proceedings", status: "Pending" },
        ],
        docs: [{ title: "Medical MLC Report", ref: "MLC-118/2026" }],
      },
      {
        cid: "CRM-2026-0103", name: "Arjun Malhotra", age: 27, gender: "Male",
        addr: "HSR Layout Sector 2, Bengaluru, KA", contact: "+91-99XXXXXX81", idn: "AAD-XXXX-XXXX-8812",
        cat: "Cyber Crime", committed: "Alleged UPI phishing & SIM-swap fraud ring",
        desc: "Alleged operator of spoofed banking SMS gateways targeting senior citizens.",
        date: "2026-02-05", loc: "Bengaluru, Karnataka", caseNo: "CCPS-BLR-2026-0194", ps: "Cyber Crime PS, Bengaluru",
        cStat: "Under Investigation", aStat: "On Bail", legal: "Accused",
        sent: "Under investigation (No conviction)",
        court: "1st ACMM Court Bengaluru — Conditional bail granted",
        arrest: "Detained 2026-02-10; released on conditional bail 2026-03-01",
        tl: [
          { date: "2026-02-05", title: "Cyber Complaint Filed", status: "Completed" },
          { date: "2026-02-10", title: "Device Seizure & Arrest", status: "Completed" },
          { date: "2026-03-01", title: "Bail Order", status: "Pending" },
        ],
        docs: [{ title: "CERT-In / Server Log Extract", ref: "CYB-194" }],
      },
      {
        cid: "CRM-2026-0104", name: "Nikhil Deshpande", age: 29, gender: "Male",
        addr: "Koregaon Park, Pune, MH", contact: "+91-96XXXXXX33", idn: "PP-Z4419021",
        cat: "Digital Hacking", committed: "Unauthorized intrusion into corporate payroll server",
        desc: "Proven unauthorized access under IT Act Section 66 and data exfiltration.",
        date: "2025-10-08", loc: "Pune, Maharashtra", caseNo: "CYB-PN-2025-0301", ps: "Cyber Cell, Pune City",
        cStat: "Solved", aStat: "In Custody", legal: "Convicted",
        sent: "2 years Imprisonment + ₹2,00,000 fine",
        court: "Special Cyber Court Pune — Convicted 2026-05-18",
        arrest: "Arrested 2025-10-14",
        tl: [
          { date: "2025-10-08", title: "Intrusion Detected", status: "Completed" },
          { date: "2025-10-14", title: "Arrested in Pune", status: "Completed" },
          { date: "2026-05-18", title: "Conviction Order", status: "Completed" },
        ],
        docs: [{ title: "Digital Forensic Image Hash", ref: "DFIR-301" }],
      },
      {
        cid: "CRM-2026-0105", name: "Manoj Kumar Das", age: 34, gender: "Male",
        addr: "Salt Lake Sector V, Kolkata, WB", contact: "+91-94XXXXXX09", idn: "VOT-WB-991827",
        cat: "Theft", committed: "Organized two-wheeler theft across metro parking lots",
        desc: "Convicted for theft and receiving stolen property across 4 recovered vehicles.",
        date: "2025-11-21", loc: "Kolkata, West Bengal", caseNo: "FIR-KOL-2025-0519", ps: "Bidhannagar East PS",
        cStat: "Solved", aStat: "In Custody", legal: "Convicted",
        sent: "18 months Simple Imprisonment",
        court: "ACJM Bidhannagar — Judgment 2026-03-14",
        arrest: "Arrested 2025-11-24 with 4 recovered vehicles",
        tl: [
          { date: "2025-11-21", title: "Theft Reported", status: "Completed" },
          { date: "2025-11-24", title: "Vehicle Recovery & Arrest", status: "Completed" },
          { date: "2026-03-14", title: "Convicted", status: "Completed" },
        ],
        docs: [{ title: "Vehicle Seizure Memo", ref: "SM-519" }],
      },
      {
        cid: "CRM-2026-0106", name: "Farhan Qureshi", age: 36, gender: "Male",
        addr: "Dongri, Mumbai, MH", contact: "+91-98XXXXXX70", idn: "DL-MH01-20140881",
        cat: "Robbery", committed: "Alleged highway jewellery consignment robbery",
        desc: "Named as accused in courier van robbery; forensic CCTV matching ongoing.",
        date: "2026-03-02", loc: "Mumbai, Maharashtra", caseNo: "FIR-MH-2026-0115", ps: "Dongri PS, Mumbai",
        cStat: "Pending", aStat: "Wanted", legal: "Accused",
        sent: "Pending investigation",
        court: "Metropolitan Magistrate Court, Mazgaon",
        arrest: "NBW issued; absconding",
        tl: [
          { date: "2026-03-02", title: "Robbery FIR Registered", status: "Completed" },
          { date: "2026-03-10", title: "NBW Issued", status: "Pending" },
        ],
        docs: [{ title: "ANPR Highway Camera Log", ref: "ANPR-115" }],
      },
      {
        cid: "CRM-2026-0107", name: "Deepak Chaurasia", age: 42, gender: "Male",
        addr: "Lajpat Nagar, New Delhi", contact: "+91-91XXXXXX28", idn: "PAN-XXXXC7712N",
        cat: "Fraud", committed: "Alleged fake export-incentive shell company billing",
        desc: "Accused of submitting fabricated bills of lading; matter pending adjudication.",
        date: "2026-01-28", loc: "New Delhi", caseNo: "EOW-DL-2026-0042", ps: "EOW Mandir Marg, New Delhi",
        cStat: "Charge Sheet Filed", aStat: "On Bail", legal: "Accused",
        sent: "Trial pending",
        court: "Patiala House Court, New Delhi",
        arrest: "Joined investigation; court bail",
        tl: [
          { date: "2026-01-28", title: "EOW FIR Registered", status: "Completed" },
          { date: "2026-05-04", title: "Charge Sheet Filed", status: "Completed" },
        ],
        docs: [{ title: "Customs Verification Memo", ref: "CUS-042" }],
      },
      {
        cid: "CRM-2026-0108", name: "Kavita Sharma", age: 33, gender: "Female",
        addr: "Malviya Nagar, Jaipur, RJ", contact: "+91-95XXXXXX61", idn: "AAD-XXXX-XXXX-4410",
        cat: "Theft", committed: "Alleged inventory misappropriation (Acquitted)",
        desc: "Tried on allegation of warehouse stock theft and formally acquitted by court due to audit discrepancy.",
        date: "2025-07-11", loc: "Jaipur, Rajasthan", caseNo: "FIR-RJ-2025-0277", ps: "Malviya Nagar PS, Jaipur",
        cStat: "Closed", aStat: "Not Arrested", legal: "Acquitted",
        sent: "Acquitted by JMFC Court on 2026-01-30",
        court: "JMFC Jaipur — Acquittal Order 2026-01-30",
        arrest: "Never arrested; cooperated with summons",
        tl: [
          { date: "2025-07-11", title: "FIR Registered", status: "Completed" },
          { date: "2026-01-30", title: "Acquittal Order", status: "Completed" },
        ],
        docs: [{ title: "Court Acquittal Order", ref: "JMFC-277" }],
      },
      {
        cid: "CRM-2026-0109", name: "Salim Akhtar", age: 37, gender: "Male",
        addr: "Banjara Hills, Hyderabad, TS", contact: "+91-93XXXXXX54", idn: "DL-TS09-20160093",
        cat: "Drug-Related Offences", committed: "Alleged interstate narcotics transit",
        desc: "Intercepted at checkpost; chemical forensic analysis report awaited.",
        date: "2026-04-09", loc: "Hyderabad, Telangana", caseNo: "NCB-HYD-2026-0061", ps: "Narcotics Cell, Hyderabad",
        cStat: "Under Investigation", aStat: "In Custody", legal: "Accused",
        sent: "Under NDPS remand",
        court: "Special NDPS Court, Nampally",
        arrest: "Arrested 2026-04-09 at Shamshabad Checkpost",
        tl: [
          { date: "2026-04-09", title: "Seizure & Arrest", status: "Completed" },
          { date: "2026-04-20", title: "FSL Sample Sent", status: "Pending" },
        ],
        docs: [{ title: "NDPS Panchnama", ref: "NCB-061" }],
      },
      {
        cid: "CRM-2026-0110", name: "Prakash Tiwari", age: 40, gender: "Male",
        addr: "Gomti Nagar, Lucknow, UP", contact: "+91-92XXXXXX17", idn: "VOT-UP-551902",
        cat: "Kidnapping", committed: "Abduction for ransom (Convicted)",
        desc: "Convicted after victim rescue and corroborated ransom call records.",
        date: "2025-09-03", loc: "Lucknow, Uttar Pradesh", caseNo: "FIR-LKO-2025-0183", ps: "Gomti Nagar PS, Lucknow",
        cStat: "Solved", aStat: "In Custody", legal: "Convicted",
        sent: "7 years Rigorous Imprisonment",
        court: "Sessions Court Lucknow — Judgment 2026-04-22",
        arrest: "Arrested 2025-09-05",
        tl: [
          { date: "2025-09-03", title: "Kidnapping FIR", status: "Completed" },
          { date: "2025-09-05", title: "Victim Rescued & Arrest", status: "Completed" },
          { date: "2026-04-22", title: "Conviction", status: "Completed" },
        ],
        docs: [{ title: "Sessions Judgment", ref: "SC-183/2026" }],
      },
    ];

    for (const d of demo) {
      ins.run(
        d.cid, d.name, "", d.age, d.gender,
        encryptField(d.addr, encKey), encryptField(d.contact, encKey), encryptField(d.idn, encKey),
        d.cat, d.committed, d.desc, d.date, d.loc, d.caseNo, d.ps,
        d.cStat, d.aStat, d.legal, d.sent, d.court, d.arrest,
        JSON.stringify(d.tl), JSON.stringify(d.docs)
      );
    }
  }
}
