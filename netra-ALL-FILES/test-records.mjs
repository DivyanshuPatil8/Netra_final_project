import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const testDb = path.resolve("d:/minor-project/netra-ALL-FILES/data/test-records.db");
for (const ext of ["", "-wal", "-shm"]) {
  if (fs.existsSync(testDb + ext)) fs.unlinkSync(testDb + ext);
}

const srv = spawn("node", ["server.mjs"], {
  cwd: "d:/minor-project/netra-ALL-FILES",
  env: { ...process.env, PORT: "8291", RECORDS_DB_PATH: testDb },
});

const base = "http://localhost:8291";
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body) {
    headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  const r = await fetch(`${base}${p}`, { ...opts, headers });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

setTimeout(async () => {
  try {
    // 1. Unauthenticated rejected
    assert.equal((await req("/api/records/stats")).status, 401);

    // 2. HTML page served
    const htmlRes = await fetch(`${base}/records.html`);
    assert.equal(htmlRes.status, 200);

    // 3. Admin login & stats
    const adminLogin = await req("/api/records/auth/login", { method: "POST", body: { username: "admin", password: "Admin@1234" } });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    const stats = await req("/api/records/stats", { token: adminToken });
    assert.equal(stats.status, 200);
    assert.equal(stats.data.kpis.total, 10);
    assert.equal(stats.data.charts.categoryDist.length, 12);

    // 4. Viewer RBAC & encrypted field masking
    const viewerLogin = await req("/api/records/auth/login", { method: "POST", body: { username: "viewer", password: "Viewer@1234" } });
    assert.equal(viewerLogin.status, 200);
    const viewerToken = viewerLogin.data.token;

    const viewerList = await req("/api/records?category=Murder", { token: viewerToken });
    assert.equal(viewerList.status, 200);
    assert.equal(viewerList.data.records[0].sensitive_access_granted, false);
    assert.match(viewerList.data.records[0].address, /Restricted/);

    const viewerCreate = await req("/api/records", { method: "POST", token: viewerToken, body: { full_name: "Test" } });
    assert.equal(viewerCreate.status, 403);

    // 5. Create, Read (decrypted for admin), Update, Delete
    const created = await req("/api/records", {
      method: "POST",
      token: adminToken,
      body: {
        full_name: "Test Subject Beta",
        age: 30,
        gender: "Male",
        address: "42 MG Road, Indore",
        contact: "+91-9800000000",
        id_number: "PAN-TEST9999X",
        crime_category: "Cyber Crime",
        crime_committed: "Alleged phishing test",
        crime_date: "2026-06-01",
        crime_location: "Indore, MP",
        case_number: "TEST-CYB-2026-01",
        police_station: "Cyber PS Indore",
        case_status: "Pending",
        arrest_status: "Not Arrested",
        legal_classification: "Accused",
      },
    });
    assert.equal(created.status, 201);
    const rid = created.data.record.id;
    assert.equal(created.data.record.address, "42 MG Road, Indore");

    const updated = await req(`/api/records/${rid}`, {
      method: "PUT",
      token: adminToken,
      body: { case_status: "Solved", legal_classification: "Convicted", sentence_punishment: "1 year" },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.record.case_status, "Solved");

    const del = await req(`/api/records/${rid}`, { method: "DELETE", token: adminToken });
    assert.equal(del.status, 200);

    // 6. Audit log populated
    const audit = await req("/api/records/audit", { token: adminToken });
    assert.equal(audit.status, 200);
    assert.ok(audit.data.logs.length >= 4);

    console.log("ALL CRIMINAL RECORDS DASHBOARD TESTS PASSED");
  } finally {
    srv.kill();
    setTimeout(() => {
      for (const ext of ["", "-wal", "-shm"]) {
        try { if (fs.existsSync(testDb + ext)) fs.unlinkSync(testDb + ext); } catch {}
      }
      process.exit(0);
    }, 350);
  }
}, 700);
