const $ = (id) => document.getElementById(id);

const CATEGORIES = [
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

const state = {
  token: localStorage.getItem("netra_records_token") || "",
  user: null,
  view: "dashboard",
  selectedId: null,
  filters: {
    q: "",
    category: "",
    location: "",
    dateFrom: "",
    dateTo: "",
    caseStatus: "",
    arrestStatus: "",
    sort: "newest",
    page: 1,
    limit: 6,
  },
};

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg) {
  const el = $("recToast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (opts.body && typeof opts.body === "object") {
    headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.includes("/auth/login")) {
    signOutLocal();
    throw new Error("Session expired");
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function canEdit() {
  return state.user && ["admin", "investigator"].includes(state.user.role);
}
function isAdmin() {
  return state.user && state.user.role === "admin";
}

function pill(text) {
  const t = String(text || "");
  const cls =
    t === "Solved" || t === "Completed" || t === "Acquitted" || t === "Closed" ? "solved" :
    t === "Pending" || t === "On Bail" || t === "Charge Sheet Filed" ? "pending" :
    t === "Convicted" || t === "Wanted" || t === "In Custody" ? "convicted" :
    t === "Accused" || t === "Under Investigation" || t === "Arrested" ? "accused" : "neutral";
  return `<span class="pill ${cls}">${esc(t)}</span>`;
}

function photoBox(rec, lg = false) {
  const ini = String(rec.full_name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("");
  if (rec.photo_url) {
    return `<div class="pcPhoto ${lg ? "lg" : ""}"><img src="${esc(rec.photo_url)}" alt="${esc(rec.full_name)}" /></div>`;
  }
  return `<div class="pcPhoto ${lg ? "lg" : ""}">${esc(ini)}</div>`;
}

function signOutLocal() {
  state.token = "";
  state.user = null;
  localStorage.removeItem("netra_records_token");
  $("recShell").classList.add("hidden");
  $("recAuthGate").classList.remove("hidden");
}

async function boot() {
  if (state.token) {
    try {
      const { user } = await api("/api/records/auth/me");
      state.user = user;
      enterApp();
      return;
    } catch {
      signOutLocal();
    }
  } else {
    $("recAuthGate").classList.remove("hidden");
  }
}

function enterApp() {
  $("recAuthGate").classList.add("hidden");
  $("recShell").classList.remove("hidden");
  $("recUserBadge").textContent = `${state.user.full_name} (${state.user.role.toUpperCase()})`;
  $("navAdd").classList.toggle("hidden", !canEdit());
  navigate("dashboard");
}

for (const btn of document.querySelectorAll("[data-login]")) {
  btn.onclick = () => {
    const [u, p] = btn.dataset.login.split("|");
    $("recUser").value = u;
    $("recPass").value = p;
  };
}

$("recLoginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("recLoginErr").textContent = "";
  try {
    const res = await api("/api/records/auth/login", {
      method: "POST",
      body: { username: $("recUser").value.trim(), password: $("recPass").value },
    });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem("netra_records_token", res.token);
    enterApp();
  } catch (err) {
    $("recLoginErr").textContent = err.message;
  }
};

$("recLogoutBtn").onclick = async () => {
  try { await api("/api/records/auth/logout", { method: "POST" }); } catch {}
  signOutLocal();
};

$("recMenuBtn").onclick = () => $("recSidebar").classList.toggle("open");

for (const b of document.querySelectorAll(".recNavItem[data-view]")) {
  b.onclick = () => {
    $("recSidebar").classList.remove("open");
    navigate(b.dataset.view);
  };
}

$("recTopSearch").addEventListener("input", () => {
  state.filters.q = $("recTopSearch").value.trim();
  state.filters.page = 1;
  if (state.view === "dashboard" || state.view === "records") renderRecordsSection();
});

async function navigate(view, id = null) {
  state.view = view;
  state.selectedId = id;
  for (const b of document.querySelectorAll(".recNavItem[data-view]")) {
    b.classList.toggle("active", b.dataset.view === view || (view === "detail" && b.dataset.view === "records"));
  }
  const titles = {
    dashboard: "Criminal Records Management Dashboard",
    records: "All Criminal Records",
    add: "Add New Criminal Record",
    categories: "Crime Categories",
    statistics: "Crime Statistics & Analytics",
    history: "Case History & Timeline",
    reports: "Reports & Audit Log",
    settings: "Security & Settings",
    detail: "Criminal Profile Details",
  };
  $("recPageTitle").textContent = titles[view] || "Dashboard";

  $("recContent").innerHTML = `<div class="recCard">Loading records...</div>`;
  try {
    if (view === "dashboard") await renderDashboard();
    else if (view === "records") await renderAllRecords();
    else if (view === "detail" && id) await renderDetail(id);
    else if (view === "add") renderForm(null);
    else if (view === "categories") await renderCategoriesView();
    else if (view === "statistics") await renderStatsView();
    else if (view === "history") await renderHistoryView();
    else if (view === "reports") await renderReportsView();
    else if (view === "settings") renderSettingsView();
  } catch (err) {
    $("recContent").innerHTML = `<div class="recCard" style="color:var(--red)">${esc(err.message)}</div>`;
  }
}

function buildDonutSvg(items) {
  const total = items.reduce((s, x) => s + x.count, 0) || 1;
  const cols = ["#c85a3a", "#2563eb", "#059669", "#d97706", "#7c3aed", "#0891b2"];
  const r = 40, c = 2 * Math.PI * r;
  let off = 0;
  const segs = items.filter((x) => x.count > 0).map((x, i) => {
    const d = (x.count / total) * c;
    const svg = `<circle cx="56" cy="56" r="${r}" fill="transparent" stroke="${cols[i % cols.length]}" stroke-width="14" stroke-dasharray="${d} ${c - d}" stroke-dashoffset="${-off}" />`;
    off += d;
    return svg;
  }).join("");
  return `<div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
    <svg width="112" height="112" viewBox="0 0 112 112" style="transform:rotate(-90deg)">
      <circle cx="56" cy="56" r="${r}" fill="transparent" stroke="#f3f4f6" stroke-width="14" />
      ${segs}
    </svg>
    <div style="display:flex;flex-direction:column;gap:5px;font-size:12px">
      ${items.map((x, i) => `<div><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${cols[i % cols.length]};margin-right:6px"></span>${esc(x.label)}: <strong>${x.count}</strong></div>`).join("")}
    </div>
  </div>`;
}

function barChartHtml(items) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return `<div class="barChart">
    ${items.map((i) => `
      <div class="barRow">
        <span title="${esc(i.label)}" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(i.label)}</span>
        <div class="barTrack"><div class="barFill" style="width:${Math.round((i.count / max) * 100)}%"></div></div>
        <strong class="mono">${i.count}</strong>
      </div>
    `).join("")}
  </div>`;
}

async function renderDashboard() {
  const stats = await api("/api/records/stats");
  const k = stats.kpis;
  $("recContent").innerHTML = `
    <div class="statGrid">
      <div class="statCard"><div class="statLbl">Total Criminal Records</div><div class="statVal">${k.total}</div></div>
      <div class="statCard"><div class="statLbl">Murder Cases</div><div class="statVal" style="color:var(--red)">${k.murder}</div></div>
      <div class="statCard"><div class="statLbl">Attempted Murder</div><div class="statVal" style="color:var(--accent)">${k.attemptedMurder}</div></div>
      <div class="statCard"><div class="statLbl">Cyber Crime Cases</div><div class="statVal" style="color:var(--blue)">${k.cyber}</div></div>
      <div class="statCard"><div class="statLbl">Theft Cases</div><div class="statVal" style="color:var(--amber)">${k.theft}</div></div>
      <div class="statCard"><div class="statLbl">Solved Cases</div><div class="statVal" style="color:var(--green)">${k.solved}</div></div>
      <div class="statCard"><div class="statLbl">Pending Cases</div><div class="statVal" style="color:var(--amber)">${k.pending}</div></div>
    </div>

    <div class="grid2">
      <div class="recCard"><h3 style="margin:0 0 12px;font-size:14.5px">Crime Category Distribution</h3>${barChartHtml(stats.charts.categoryDist)}</div>
      <div class="recCard"><h3 style="margin:0 0 12px;font-size:14.5px">Case Status Distribution</h3>${buildDonutSvg(stats.charts.statusDist)}</div>
    </div>

    <div class="grid2">
      <div class="recCard"><h3 style="margin:0 0 12px;font-size:14.5px">Monthly Crime Statistics</h3>${barChartHtml(stats.charts.monthlyStats)}</div>
      <div class="recCard"><h3 style="margin:0 0 12px;font-size:14.5px">Crime Location Statistics</h3>${barChartHtml(stats.charts.locationStats)}</div>
    </div>

    <div id="recordsMount"></div>
  `;
  await renderRecordsSection();
}

async function renderAllRecords() {
  $("recContent").innerHTML = `<div id="recordsMount"></div>`;
  await renderRecordsSection();
}

async function renderRecordsSection() {
  const mount = $("recordsMount");
  if (!mount) return;
  const f = state.filters;
  const params = new URLSearchParams({
    q: f.q,
    category: f.category,
    location: f.location,
    dateFrom: f.dateFrom,
    dateTo: f.dateTo,
    caseStatus: f.caseStatus,
    arrestStatus: f.arrestStatus,
    sort: f.sort,
    page: String(f.page),
    limit: String(f.limit),
  });
  const data = await api(`/api/records?${params.toString()}`);

  mount.innerHTML = `
    <div class="recCard" style="margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
        <strong>Crime Category Filters (${data.total} matching records)</strong>
        <button class="recBtn sm" id="clearAllBtn">Clear All Filters</button>
      </div>

      <div class="catFilterBar">
        <button class="catPill ${!f.category ? "active" : ""}" data-cat="">All Categories</button>
        ${CATEGORIES.map((c) => `<button class="catPill ${f.category === c ? "active" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
      </div>

      <div class="filterControls">
        <input id="fltLoc" placeholder="Filter by location..." value="${esc(f.location)}" />
        <input id="fltFrom" type="date" value="${esc(f.dateFrom)}" title="From Date" />
        <input id="fltTo" type="date" value="${esc(f.dateTo)}" title="To Date" />
        <select id="fltCase">
          <option value="">All Case Statuses</option>
          ${["Solved", "Pending", "Under Investigation", "Charge Sheet Filed", "Closed"].map((s) => `<option value="${s}" ${f.caseStatus === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
        <select id="fltArrest">
          <option value="">All Arrest Statuses</option>
          ${["Arrested", "In Custody", "On Bail", "Wanted", "Not Arrested"].map((s) => `<option value="${s}" ${f.arrestStatus === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
        <select id="fltSort">
          <option value="newest" ${f.sort === "newest" ? "selected" : ""}>Sort: Newest</option>
          <option value="oldest" ${f.sort === "oldest" ? "selected" : ""}>Sort: Oldest</option>
          <option value="name" ${f.sort === "name" ? "selected" : ""}>Sort: Name (A–Z)</option>
          <option value="age" ${f.sort === "age" ? "selected" : ""}>Sort: Age</option>
        </select>
      </div>
    </div>

    ${data.records.length ? `
      <div class="profileGrid">
        ${data.records.map((r) => `
          <div class="profileCard">
            <div class="pcTop">
              ${photoBox(r)}
              <div style="min-width:0;flex:1">
                <div style="font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.full_name)}</div>
                <div class="mono">${esc(r.criminal_id)} · ${r.age || "—"} yrs · ${esc(r.gender || "—")}</div>
                <div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap">
                  ${pill(r.legal_classification)}
                  ${pill(r.case_status)}
                  ${pill(r.arrest_status)}
                </div>
              </div>
            </div>

            <div class="pcMetaGrid">
              <div><span>Crime Category</span><strong>${esc(r.crime_category)}</strong></div>
              <div><span>Case Number</span><strong class="mono">${esc(r.case_number)}</strong></div>
              <div style="grid-column:1/-1"><span>Crime Committed</span><strong>${esc(r.crime_committed)}</strong></div>
              <div><span>Date &amp; Location</span><strong>${esc(r.crime_date)} · ${esc(r.crime_location)}</strong></div>
              <div><span>Police Station</span><strong>${esc(r.police_station)}</strong></div>
              <div><span>Address</span><strong>${esc(r.address || "—")}</strong></div>
              <div><span>Contact</span><strong>${esc(r.contact || "—")}</strong></div>
              <div style="grid-column:1/-1"><span>Sentence / Status</span><strong>${esc(r.sentence_punishment || "Pending")}</strong></div>
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto;padding-top:6px">
              <button class="recBtn primary sm" data-view-id="${r.id}">View Details →</button>
              ${canEdit() ? `<button class="recBtn sm" data-edit-id="${r.id}">Edit</button>` : ""}
            </div>
          </div>
        `).join("")}
      </div>

      <div class="pagination">
        <button class="recBtn sm" id="pgPrev" ${data.page <= 1 ? "disabled" : ""}>← Previous</button>
        <span class="mono">Page ${data.page} of ${data.totalPages} (${data.total} total)</span>
        <button class="recBtn sm" id="pgNext" ${data.page >= data.totalPages ? "disabled" : ""}>Next →</button>
      </div>
    ` : `<div class="recCard" style="text-align:center;padding:36px">No criminal records match the selected filters.</div>`}
  `;

  for (const b of mount.querySelectorAll("[data-cat]")) {
    b.onclick = () => { f.category = b.dataset.cat; f.page = 1; renderRecordsSection(); };
  }
  $("clearAllBtn").onclick = () => {
    state.filters = { q: "", category: "", location: "", dateFrom: "", dateTo: "", caseStatus: "", arrestStatus: "", sort: "newest", page: 1, limit: 6 };
    $("recTopSearch").value = "";
    renderRecordsSection();
  };
  $("fltLoc").onchange = (e) => { f.location = e.target.value.trim(); f.page = 1; renderRecordsSection(); };
  $("fltFrom").onchange = (e) => { f.dateFrom = e.target.value; f.page = 1; renderRecordsSection(); };
  $("fltTo").onchange = (e) => { f.dateTo = e.target.value; f.page = 1; renderRecordsSection(); };
  $("fltCase").onchange = (e) => { f.caseStatus = e.target.value; f.page = 1; renderRecordsSection(); };
  $("fltArrest").onchange = (e) => { f.arrestStatus = e.target.value; f.page = 1; renderRecordsSection(); };
  $("fltSort").onchange = (e) => { f.sort = e.target.value; f.page = 1; renderRecordsSection(); };

  if ($("pgPrev")) $("pgPrev").onclick = () => { if (f.page > 1) { f.page--; renderRecordsSection(); } };
  if ($("pgNext")) $("pgNext").onclick = () => { if (f.page < data.totalPages) { f.page++; renderRecordsSection(); } };

  for (const b of mount.querySelectorAll("[data-view-id]")) {
    b.onclick = () => navigate("detail", Number(b.dataset.viewId));
  }
  for (const b of mount.querySelectorAll("[data-edit-id]")) {
    b.onclick = async () => {
      const { record } = await api(`/api/records/${b.dataset.editId}`);
      renderForm(record);
    };
  }
}

async function renderDetail(id) {
  const { record: r } = await api(`/api/records/${id}`);
  $("recContent").innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px">
      <button class="recBtn" id="backRecBtn">← Back to Records</button>
      <div style="display:flex;gap:8px">
        ${canEdit() ? `<button class="recBtn primary" id="detEditBtn">Edit Record</button>` : ""}
        ${isAdmin() ? `<button class="recBtn danger" id="detDelBtn">Delete Record</button>` : ""}
      </div>
    </div>

    <!-- Top Profile Card (Matching Uploaded Reference Layout) -->
    <div class="detailHero">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>
          <h2 style="margin:0;font-size:21px">${esc(r.full_name)} (${esc(r.criminal_id)})</h2>
          <div class="mono" style="margin-top:2px">Case ${esc(r.case_number)} · ${esc(r.police_station)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${pill(r.legal_classification)}
          ${pill(r.case_status)}
          ${pill(r.arrest_status)}
        </div>
      </div>

      <div class="detailHeroGrid">
        ${photoBox(r, true)}
        <div class="detailKvGrid">
          <div class="detailKv"><span>Full Name</span><strong>${esc(r.full_name)}</strong></div>
          <div class="detailKv"><span>Criminal ID</span><strong class="mono">${esc(r.criminal_id)}</strong></div>
          <div class="detailKv"><span>Age / Gender</span><strong>${r.age || "—"} yrs · ${esc(r.gender || "—")}</strong></div>
          <div class="detailKv"><span>Crime Category</span><strong>${esc(r.crime_category)}</strong></div>
          <div class="detailKv"><span>Address</span><strong>${esc(r.address || "—")}</strong></div>
          <div class="detailKv"><span>Contact Information</span><strong>${esc(r.contact || "—")}</strong></div>
          <div class="detailKv"><span>ID Document</span><strong class="mono">${esc(r.id_number || "—")}</strong></div>
          <div class="detailKv"><span>Legal Status Note</span><strong>${r.legal_classification === "Convicted" ? "Proven Court Conviction" : r.legal_classification === "Acquitted" ? "Formally Acquitted" : "Accused / Allegation Only"}</strong></div>
        </div>
      </div>
    </div>

    <!-- Bottom 2-Column Cards (Matching Uploaded Reference Layout) -->
    <div class="grid2">
      <div class="recCard">
        <h3 style="margin:0 0 12px;font-size:15px">Crime, Arrest &amp; Court Proceedings</h3>
        <div class="listRow"><span>Offence (${r.legal_classification === "Convicted" ? "Established" : "Alleged"})</span><strong>${esc(r.crime_committed)}</strong></div>
        <div class="listRow"><span>Date &amp; Location</span><strong>${esc(r.crime_date)} · ${esc(r.crime_location)}</strong></div>
        <div class="listRow"><span>Police Station</span><strong>${esc(r.police_station)}</strong></div>
        <div class="listRow"><span>Arrest Details</span><strong>${esc(r.arrest_details || r.arrest_status)}</strong></div>
        <div class="listRow"><span>Court Proceedings</span><strong>${esc(r.court_proceedings || "Pending")}</strong></div>
        <div class="listRow"><span>Sentence / Punishment</span><strong>${esc(r.sentence_punishment || "None")}</strong></div>
        <div style="margin-top:10px;font-size:12.5px;color:var(--muted)">${esc(r.crime_description)}</div>
      </div>

      <div class="recCard">
        <h3 style="margin:0 0 12px;font-size:15px">Case History, Timeline &amp; Evidence</h3>
        ${(r.timeline || []).map((t) => `
          <div class="listRow">
            <div><strong>${esc(t.title)}</strong><div class="mono">${esc(t.date)}</div></div>
            ${pill(t.status || "Completed")}
          </div>
        `).join("") || `<div class="mono">No timeline entries</div>`}

        <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border)">
          <strong style="font-size:12.5px">Related Documents &amp; Evidence</strong>
          ${r.sensitive_access_granted
            ? ((r.documents || []).map((d) => `<div class="listRow"><span>📄 ${esc(d.title)}</span><span class="mono">${esc(d.ref || "")}</span></div>`).join("") || `<div class="mono" style="margin-top:6px">No documents attached.</div>`)
            : `<div class="mono" style="margin-top:6px;color:var(--amber)">Restricted — Authorized Investigators/Admins only.</div>`}
        </div>
      </div>
    </div>
  `;

  $("backRecBtn").onclick = () => navigate("records");
  if ($("detEditBtn")) $("detEditBtn").onclick = () => renderForm(r);
  if ($("detDelBtn")) {
    $("detDelBtn").onclick = async () => {
      if (!confirm(`Delete criminal record ${r.criminal_id}?`)) return;
      await api(`/api/records/${r.id}`, { method: "DELETE" });
      toast("Record deleted");
      navigate("records");
    };
  }
}

function renderForm(existing = null) {
  const isEdit = Boolean(existing);
  $("recPageTitle").textContent = isEdit ? `Edit Record — ${existing.criminal_id}` : "Add New Criminal Record";
  let uploadedPhoto = existing?.photo_url || "";

  $("recContent").innerHTML = `
    <div class="recCard" style="max-width:860px">
      <h3 style="margin:0 0 16px">${isEdit ? "Update Criminal Record" : "Register New Criminal Record"}</h3>
      <form id="recCrudForm" class="recFormGrid">
        <label>Full Name *<input name="full_name" required value="${esc(existing?.full_name || "")}" /></label>
        <label>Age<input name="age" type="number" min="0" max="120" value="${esc(existing?.age ?? "")}" /></label>
        <label>Gender<select name="gender">
          ${["Male", "Female", "Other"].map((g) => `<option value="${g}" ${(existing?.gender || "Male") === g ? "selected" : ""}>${g}</option>`).join("")}
        </select></label>
        <label>Crime Category *<select name="crime_category" required>
          ${CATEGORIES.map((c) => `<option value="${esc(c)}" ${(existing?.crime_category || "") === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
        </select></label>
        <label class="full">Crime Committed / Alleged Offence *<input name="crime_committed" required value="${esc(existing?.crime_committed || "")}" /></label>
        <label class="full">Offence Description<textarea name="crime_description" rows="2">${esc(existing?.crime_description || "")}</textarea></label>
        <label>Date of Crime *<input name="crime_date" type="date" required value="${esc(existing?.crime_date || "")}" /></label>
        <label>Location of Crime *<input name="crime_location" required value="${esc(existing?.crime_location || "")}" /></label>
        <label>Case Number *<input name="case_number" required value="${esc(existing?.case_number || "")}" /></label>
        <label>Police Station *<input name="police_station" required value="${esc(existing?.police_station || "")}" /></label>
        <label>Case Status<select name="case_status">
          ${["Pending", "Under Investigation", "Charge Sheet Filed", "Solved", "Closed"].map((s) => `<option value="${s}" ${(existing?.case_status || "Pending") === s ? "selected" : ""}>${s}</option>`).join("")}
        </select></label>
        <label>Arrest Status<select name="arrest_status">
          ${["Not Arrested", "Arrested", "In Custody", "On Bail", "Wanted"].map((s) => `<option value="${s}" ${(existing?.arrest_status || "Not Arrested") === s ? "selected" : ""}>${s}</option>`).join("")}
        </select></label>
        <label>Legal Classification<select name="legal_classification">
          ${["Accused", "Convicted", "Acquitted"].map((s) => `<option value="${s}" ${(existing?.legal_classification || "Accused") === s ? "selected" : ""}>${s}</option>`).join("")}
        </select></label>
        <label>Sentence / Punishment (if convicted)<input name="sentence_punishment" value="${esc(existing?.sentence_punishment || "")}" /></label>
        <label class="full">Address (Encrypted &amp; Restricted)<input name="address" value="${esc(existing?.sensitive_access_granted ? existing.address : "")}" /></label>
        <label>Contact Information (Encrypted)<input name="contact" value="${esc(existing?.sensitive_access_granted ? existing.contact : "")}" /></label>
        <label>ID Number (Encrypted)<input name="id_number" value="${esc(existing?.sensitive_access_granted ? existing.id_number : "")}" /></label>
        <label class="full">Court Proceedings<input name="court_proceedings" value="${esc(existing?.court_proceedings || "")}" /></label>
        <label class="full">Arrest Details<input name="arrest_details" value="${esc(existing?.arrest_details || "")}" /></label>
        <label class="full">Upload Photograph (Optional)<input id="recPhotoFile" type="file" accept="image/*" /></label>
        <div class="full" style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px">
          <button type="button" class="recBtn" id="cancelRecForm">Cancel</button>
          <button type="submit" class="recBtn primary">${isEdit ? "Update Record" : "Save Record"}</button>
        </div>
      </form>
    </div>
  `;

  $("recPhotoFile").onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { uploadedPhoto = String(reader.result || ""); };
    reader.readAsDataURL(file);
  };
  $("cancelRecForm").onclick = () => navigate(isEdit ? "detail" : "records", existing?.id || null);
  $("recCrudForm").onsubmit = async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    payload.photo_url = uploadedPhoto;
    if (isEdit) {
      await api(`/api/records/${existing.id}`, { method: "PUT", body: payload });
      toast("Record updated");
      navigate("detail", existing.id);
    } else {
      const { record } = await api("/api/records", { method: "POST", body: payload });
      toast(`Created ${record.criminal_id}`);
      navigate("detail", record.id);
    }
  };
}

async function renderCategoriesView() {
  const { categories } = await api("/api/records/categories");
  $("recContent").innerHTML = `
    <div class="profileGrid">
      ${categories.map((c) => `
        <div class="recCard" style="cursor:pointer" data-open-cat="${esc(c.name)}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>${esc(c.name)}</strong>
            <span class="pill accused">${c.count} record(s)</span>
          </div>
          <div class="mono" style="margin-top:8px">Click to filter records in this category →</div>
        </div>
      `).join("")}
    </div>
  `;
  for (const el of $("recContent").querySelectorAll("[data-open-cat]")) {
    el.onclick = () => { state.filters.category = el.dataset.openCat; state.filters.page = 1; navigate("records"); };
  }
}

async function renderStatsView() {
  const stats = await api("/api/records/stats");
  $("recContent").innerHTML = `
    <div class="grid2">
      <div class="recCard"><h3 style="margin:0 0 12px">Crime Category Distribution</h3>${barChartHtml(stats.charts.categoryDist)}</div>
      <div class="recCard"><h3 style="margin:0 0 12px">Case Status Distribution</h3>${buildDonutSvg(stats.charts.statusDist)}</div>
      <div class="recCard"><h3 style="margin:0 0 12px">Monthly Crime Statistics</h3>${barChartHtml(stats.charts.monthlyStats)}</div>
      <div class="recCard"><h3 style="margin:0 0 12px">Crime Location Statistics</h3>${barChartHtml(stats.charts.locationStats)}</div>
    </div>
  `;
}

async function renderHistoryView() {
  const { records } = await api("/api/records?limit=50");
  $("recContent").innerHTML = `
    <div class="recCard">
      <h3 style="margin:0 0 12px">Case History &amp; Timeline</h3>
      ${records.map((r) => `
        <div class="listRow" style="cursor:pointer" data-hist-id="${r.id}">
          <div><strong>${esc(r.full_name)}</strong> <span class="mono">(${esc(r.criminal_id)} · ${esc(r.case_number)})</span><div class="mono">${esc(r.crime_date)} · ${esc(r.crime_category)}</div></div>
          <div>${pill(r.legal_classification)} ${pill(r.case_status)}</div>
        </div>
      `).join("")}
    </div>
  `;
  for (const el of $("recContent").querySelectorAll("[data-hist-id]")) {
    el.onclick = () => navigate("detail", Number(el.dataset.histId));
  }
}

async function renderReportsView() {
  const { records } = await api("/api/records?limit=50");
  let auditHtml = `<div class="mono">Audit log restricted to Admin / Investigator roles.</div>`;
  if (canEdit()) {
    const { logs } = await api("/api/records/audit");
    auditHtml = logs.slice(0, 20).map((l) => `
      <div class="listRow"><div><strong>${esc(l.username)}</strong> — ${esc(l.action)} <span class="mono">${esc(l.criminal_id)}</span><div class="mono">${esc(l.details)}</div></div><span class="mono">${esc(l.created_at)}</span></div>
    `).join("");
  }
  $("recContent").innerHTML = `
    <div class="recCard" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center">
      <div><strong>Export Criminal Records Report (CSV)</strong><div class="mono">Exports ${records.length} records respecting your role permissions</div></div>
      <button class="recBtn primary" id="exportCsvBtn">Download CSV</button>
    </div>
    <div class="recCard"><h3 style="margin:0 0 12px">Security &amp; Audit Log</h3>${auditHtml}</div>
  `;
  $("exportCsvBtn").onclick = () => {
    const cols = ["criminal_id", "full_name", "age", "gender", "crime_category", "crime_committed", "crime_date", "crime_location", "case_number", "police_station", "case_status", "arrest_status", "legal_classification"];
    const csv = [cols.join(","), ...records.map((r) => cols.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "criminal_records_report.csv";
    a.click();
  };
}

function renderSettingsView() {
  $("recContent").innerHTML = `
    <div class="recCard" style="max-width:640px">
      <h3 style="margin:0 0 12px">Security &amp; Privacy Settings</h3>
      <div class="listRow"><span>Active Role</span><strong>${esc(state.user.role.toUpperCase())}</strong></div>
      <div class="listRow"><span>Sensitive Field Encryption</span><strong>AES-256-GCM (Server-side)</strong></div>
      <div class="listRow"><span>Restricted Fields Access</span><strong>${canEdit() ? "Authorized (Decrypted)" : "Masked (Viewer Policy)"}</strong></div>
      <div class="listRow"><span>Evidentiary Policy</span><strong>Allegations strictly separated from Proven Convictions</strong></div>
    </div>
  `;
}

boot();
