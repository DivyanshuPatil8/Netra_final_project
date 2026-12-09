import { mulberry32, clamp, pad, normalizePhone } from "./util.js";
import { FIRST_NAMES_M, FIRST_NAMES_F, SURNAMES, ALIAS_STYLES, CITIES, ORG_SUFFIXES, CRIME_TYPES, IPC_SECTIONS, POLICE_STATIONS, LOCATION_TOKENS, MONTH_NAMES, BANKS } from "./gazetteer.js";
import { canonicalKey } from "./graph.js";

const DAY = 864e5;
const END = Date.UTC(2026, 5, 30, 18, 0, 0);
const START = END - 180 * DAY;

export const SYNDICATE_DEFS = [
  { id: "S1", name: "Northern Corridor Narcotics", crime: "Narcotics", home: "Delhi", secondary: ["Ghaziabad", "Amritsar", "Srinagar"], size: 34, color: "#5c7cfa" },
  { id: "S2", name: "Coastal Extortion Ring", crime: "Extortion", home: "Mumbai", secondary: ["Thane", "Pune", "Goa"], size: 30, color: "#ff8a65" },
  { id: "S3", name: "Cyber Mule Grid", crime: "Cyber Fraud", home: "Noida", secondary: ["Gurugram", "Jaipur", "Lucknow"], size: 28, color: "#4dd0e1" },
  { id: "S4", name: "Western Arms Channel", crime: "Arms Trafficking", home: "Jaipur", secondary: ["Gwalior", "Surat", "Kanpur"], size: 24, color: "#ffd54f" },
  { id: "S5", name: "Eastern Land & Transport Racket", crime: "Land Grabbing", home: "Kolkata", secondary: ["Howrah", "Patna", "Siliguri"], size: 22, color: "#a5d6a7" },
];

export function buildDemoData(seed = 20260630) {
  const rnd = mulberry32(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const pickN = (a, n) => {
    const c = [...a];
    const out = [];
    while (out.length < n && c.length) out.push(c.splice(Math.floor(rnd() * c.length), 1)[0]);
    return out;
  };
  const rint = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const rfloat = (lo, hi) => lo + rnd() * (hi - lo);
  const chance = (p) => rnd() < p;

  const usedNames = new Set();
  const usedAliases = new Set();
  const persons = [];
  const orgs = [];
  const phones = [];
  const accounts = [];
  const vehicles = [];
  const locations = [];

  const cityById = new Map();
  for (const c of CITIES) {
    const id = canonicalKey("location", c.name);
    cityById.set(id, c);
    locations.push({
      id,
      label: c.name,
      state: c.state,
      lat: c.lat,
      lng: c.lng,
      kind: "city",
    });
  }
  const cityNameOf = (id) => (cityById.get(id) || {}).name || "Mumbai";

  function newPerson(opts) {
    let name = null;
    for (let i = 0; i < 40 && !name; i++) {
      const first = chance(0.78) ? pick(FIRST_NAMES_M) : pick(FIRST_NAMES_F);
      const last = pick(SURNAMES);
      const full = `${first} ${last}`;
      if (!usedNames.has(full)) {
        usedNames.add(full);
        name = full;
      }
    }
    if (!name) name = `Subject ${pad(persons.length + 1, 3)}`;
    const id = canonicalKey("person", name);
    const p = {
      id,
      type: "person",
      label: name,
      props: Object.assign(
        {
          age: rint(19, 62),
          gender: FIRST_NAMES_F.includes(name.split(" ")[0]) ? "F" : "M",
          priors: 0,
        },
        opts.props || {}
      ),
    };
    if (p.props.home) p.props.homeName = cityNameOf(p.props.home);
    if (opts.alias && chance(opts.aliasChance == null ? 0.55 : opts.aliasChance)) {
      p.props.alias = `${opts.alias} ${pick(["Bhai", "Bhaiya", "Anna", "Sir"])}`.replace(/\s+/g, " ");
      usedAliases.add(p.props.alias);
    }
    persons.push(p);
    return p;
  }

  const SYNDICATES = [];

  for (const def of SYNDICATE_DEFS) {
    const S = {
      def,
      members: [],
      boss: null,
      lieutenants: [],
      operatives: [],
      home: canonicalKey("location", def.home),
      places: def.secondary.map((c) => canonicalKey("location", c)),
    };
    const boss = newPerson({ alias: pick(ALIAS_STYLES), aliasChance: 0.9, props: { role: "boss", syndicate: def.id, priors: rint(1, 4), home: S.home, riskTier: "A" } });
    S.boss = boss;
    S.members.push(boss);
    const nLt = rint(3, 5);
    for (let i = 0; i < nLt; i++) {
      const lt = newPerson({ alias: pick(ALIAS_STYLES), props: { role: "lieutenant", syndicate: def.id, priors: rint(0, 2), home: pick([S.home, ...S.places]), riskTier: "B" } });
      S.lieutenants.push(lt);
      S.members.push(lt);
    }
    for (let i = 0; i < def.size - 1 - nLt; i++) {
      const op = newPerson({ props: { role: pick(["operative", "operative", "operative", "courier", "shooter", "financier"]), syndicate: def.id, priors: rint(0, 2), home: pick([S.home, ...S.places]), riskTier: chance(0.2) ? "C" : "D" } });
      S.operatives.push(op);
      S.members.push(op);
    }
    SYNDICATES.push(S);
  }

  const support = [];
  const supportRoles = [
    { role: "hawala_operator", n: 3, home: "Surat" },
    { role: "shell_director", n: 5, home: "Ahmedabad" },
    { role: "mule_holder", n: 8, home: "Patna" },
    { role: "lawyer", n: 2, home: "Delhi" },
    { role: "vehicle_fixer", n: 3, home: "Kanpur" },
  ];
  for (const sr of supportRoles) {
    for (let i = 0; i < sr.n; i++) {
      const p = newPerson({ props: { role: sr.role, syndicate: null, priors: sr.role === "lawyer" ? 0 : rint(0, 1), home: canonicalKey("location", sr.home), riskTier: sr.role === "hawala_operator" ? "B" : "C" } });
      support.push(p);
    }
  }

  const allPersons = [...persons];
  const byRole = (r) => allPersons.filter((p) => p.props.role === r);

  const hawalaOps = byRole("hawala_operator");
  const shellDirectors = byRole("shell_director");
  const muleHolders = byRole("mule_holder");
  const fixers = byRole("vehicle_fixer");

  function newOrg({ label, kind, address, incorporated, directors, syndicate, bank }) {
    const id = canonicalKey("org", label);
    const o = {
      id,
      type: "org",
      label,
      props: { kind, address, incorporated, directors: directors || [], syndicate: syndicate || null, bank: bank || pick(BANKS) },
    };
    orgs.push(o);
    return o;
  }

  for (const S of SYNDICATES) {
    const front = `${pick(["Shakti", "Kamakhya", "Surya", "Trident", "Nandini", "Ganesh", "Bhairav", "Chetak", "Vayu", "Meghna"])} ${pick(ORG_SUFFIXES)}`;
    S.front = newOrg({ label: front, kind: "front", address: `${rint(1, 90)} ${pick(LOCATION_TOKENS)}, ${CITIES.find((c) => canonicalKey("location", c.name) === S.home).name}`, incorporated: START - rint(400, 1600) * DAY, directors: [S.boss.label], syndicate: S.def.id });
    S.shells = [];
    const nShell = rint(2, 4);
    for (let i = 0; i < nShell; i++) {
      const dirs = [pick(shellDirectors).label, chance(0.5) ? pick(shellDirectors).label : S.lieutenants[0].label];
      const addr = `${rint(10, 400)} ${pick(LOCATION_TOKENS)}, ${pick([S.home ? "Sector 62" : "", "Nehru Place", "MIDC", "Salt Lake Sector V", "Banjara Hills"])}`.trim();
      S.shells.push(
        newOrg({ label: `${pick(["Blue", "Silver", "Orbit", "Vertex", "Prime", "Unity", "Zenith", "Delta", "Omega", "Pioneer"])} ${pick(ORG_SUFFIXES)}`, kind: "shell", address: addr, incorporated: END - rint(60, 500) * DAY, directors: dirs, syndicate: S.def.id })
      );
    }
  }

  const sharedAddress = "402 Sunrise Tower, Nehru Place";
  const sharedDirs = [shellDirectors[0].label, shellDirectors[1].label];
  const sharedShells = [];
  for (let i = 0; i < 6; i++) {
    sharedShells.push(newOrg({ label: `${pick(["Meridian", "Cascade", "Harbour", "Beacon", "Sterling", "Vantage"])} ${pick(ORG_SUFFIXES)}`, kind: "shell", address: sharedAddress, incorporated: END - rint(30, 110) * DAY, directors: sharedDirs, syndicate: null }));
  }
  for (let i = 0; i < SYNDICATES.length; i++) {
    const S = SYNDICATES[i];
    S.stations = [POLICE_STATIONS[(i * 2) % POLICE_STATIONS.length], POLICE_STATIONS[(i * 2 + 1) % POLICE_STATIONS.length]];
  }
  const usedStations = [...new Set(SYNDICATES.flatMap((S) => S.stations))];
  const policeOrgs = usedStations.map((ps) => ({ id: canonicalKey("org", ps), type: "org", label: ps, props: { kind: "police" } }));
  orgs.push(...policeOrgs);

  const usedPhone = new Set();
  function newPhone(holder, kind) {
    let num;
    do {
      num = String(pick([6, 7, 8, 9])) + String(rint(100000000, 999999999));
    } while (usedPhone.has(num));
    usedPhone.add(num);
    const id = canonicalKey("phone", num);
    const ph = { id, type: "phone", label: "+91 " + num.slice(0, 5) + " " + num.slice(5), props: { msisdn: num, kind, holder: holder ? holder.label : null, holderId: holder ? holder.id : null, registered: holder ? holder.label : "Unregistered (KYC mismatch)" } };
    phones.push(ph);
    return ph;
  }

  const usedAcc = new Set();
  function newAccount(holder, kind, bank) {
    let num;
    do {
      num = String(rint(10, 99)) + String(rint(10000000, 99999999)) + String(rint(100, 999));
    } while (usedAcc.has(num));
    usedAcc.add(num);
    const id = canonicalKey("account", num);
    const b = bank || pick(BANKS);
    const ifsc = b.slice(0, 4).toUpperCase() + "0" + String(rint(100000, 999999));
    const acc = { id, type: "account", label: `${b} ••••${num.slice(-4)}`, props: { accountNo: num, bank: b, ifsc, holder: holder.label, holderId: holder.id, kind } };
    accounts.push(acc);
    return acc;
  }

  for (const p of persons) {
    const primary = newPhone(p, "primary");
    p.phone = primary;
    p.account = newAccount(p, "personal");
    if (p.props.role === "boss" || p.props.role === "lieutenant") {
      p.burner = newPhone(p, "burner");
    }
    if (chance(0.3)) p.burner2 = newPhone(p, "burner");
  }
  for (const o of orgs) {
    if (o.props.kind === "police") continue;
    o.account = newAccount(o, "corporate");
    if (o.props.kind === "shell") o.account2 = newAccount(o, "corporate");
  }

  const vehicleBrands = ["Mahindra Scorpio", "Toyota Innova", "Maruti Swift Dzire", "Hyundai Creta", "Tata Ace", "Force Traveller", "Bajaj Pulsar", "Royal Enfield Bullet", "Ashok Leyland Dost", "Honda Activa"];
  const statePrefix = { Maharashtra: "MH", Delhi: "DL", "Uttar Pradesh": "UP", Haryana: "HR", Rajasthan: "RJ", Gujarat: "GJ", "West Bengal": "WB", Bihar: "BR", "Madhya Pradesh": "MP", Karnataka: "KA", "Tamil Nadu": "TN", Telangana: "TS", Punjab: "PB", Kerala: "KL" };
  const usedVeh = new Set();
  function newVehicle(owner) {
    const city = CITIES.find((c) => c.name === owner.props.homeName) || CITIES[0];
    const pre = statePrefix[city.state] || "MH";
    let reg;
    do {
      reg = `${pre} ${pad(rint(1, 60), 2)} ${pick(["AB", "CD", "CX", "GH", "JK", "MN", "PQ", "RS", "TV", "XY"])} ${pad(rint(1000, 9999), 4)}`;
    } while (usedVeh.has(reg));
    usedVeh.add(reg);
    const id = canonicalKey("vehicle", reg);
    const v = { id, type: "vehicle", label: reg, props: { make: pick(vehicleBrands), owner: owner.label, ownerId: owner.id, state: city.state, color: pick(["White", "Black", "Silver", "Grey", "Blue", "Red", "Dark Green"]) } };
    vehicles.push(v);
    return v;
  }
  for (const p of persons) if (p.props.role !== "mule_holder" && chance(0.45)) p.vehicle = newVehicle(p);
  for (const p of byRole("vehicle_fixer")) {
    p.vehiclesPool = [newVehicle(p), newVehicle(p)];
  }

  const calls = [];
  const txns = [];
  const firs = [];
  const convictions = [];
  const arrests = [];
  const sightings = [];
  const intel = [];

  function timeIn(daysAgo, hourBias) {
    const day = END - Math.floor(daysAgo) * DAY;
    const h = clamp(Math.round(hourBias == null ? 8 + rnd() * 15 : hourBias + rfloat(-3, 3)), 0, 23);
    return day - 12 * 3600e3 + h * 3600e3 + rint(0, 3599) * 1000;
  }

  function addCall(from, to, t, opts = {}) {
    const asMsisdn = (x) => (typeof x === "string" ? x : x && x.props ? x.props.msisdn : x && x.msisdn ? x.msisdn : null);
    const fromPhone = asMsisdn(opts.fromPhone) || asMsisdn(from.burner && chance(0.25) ? from.burner : from.phone);
    const toPhone = asMsisdn(opts.toPhone) || asMsisdn(to.burner && chance(0.25) ? to.burner : to.phone);
    if (!fromPhone || !toPhone) return null;
    const rec = {
      kind: "call",
      t,
      from: from.id,
      to: to.id,
      phoneFrom: fromPhone,
      phoneTo: toPhone,
      duration: chance(0.3) ? rint(5, 60) : rint(60, 900),
      tower: opts.tower || from.props.home,
      towerOther: opts.towerOther || to.props.home,
      direction: "outgoing",
      flagged: !!opts.flagged,
    };
    calls.push(rec);
    return rec;
  }

  function addTxn(from, to, amount, t, channel, opts = {}) {
    const resolveAcc = (x, override) => {
      if (!x) return null;
      if (typeof x === "string") return x;
      if (x.type === "account") return x.id;
      if (override) return typeof override === "string" ? override : override.id;
      if (x.account) return x.account.id;
      if (x.account2 && chance(0.3)) return x.account2.id;
      return null;
    };
    const fromAcc = resolveAcc(from, opts.fromAcc);
    const toAcc = resolveAcc(to, opts.toAcc);
    if (!fromAcc || !toAcc || fromAcc === toAcc) return null;
    const rec = {
      kind: "txn",
      t,
      from: fromAcc,
      to: toAcc,
      amount,
      channel: channel || pick(["UPI", "IMPS", "NEFT", "RTGS", "CASH", "CHEQUE"]),
      ref: `${pick(["UTR", "REF", "TXN"])}${rint(100000, 999999)}`,
      purpose: opts.purpose || pick(["consultancy", "goods supply", "logistics", "advance", "settlement", "services"]),
    };
    txns.push(rec);
    return rec;
  }

  for (const S of SYNDICATES) {
    const members = S.members;
    const chain = [S.boss, ...S.lieutenants];
    const opsByLt = new Map(S.lieutenants.map((lt) => [lt.id, pickN(S.operatives, rint(3, 7))]));
    for (const [ltId, ops] of opsByLt) {
      const lt = members.find((m) => m.id === ltId);
      const nCalls = rint(70, 120);
      for (let i = 0; i < nCalls; i++) {
        const op = pick(ops);
        const night = chance(0.18);
        addCall(lt, op, timeIn(rfloat(0, 180), night ? rfloat(0, 5) : null), { tower: lt.props.home, towerOther: op.props.home });
        if (chance(0.35)) addCall(op, lt, timeIn(rfloat(0, 180)));
      }
      const nBossCalls = rint(15, 40);
      for (let i = 0; i < nBossCalls; i++) {
        addCall(S.boss, lt, timeIn(rfloat(0, 180), chance(0.3) ? rfloat(20, 24) : null), { tower: S.home, towerOther: lt.props.home });
      }
    }
    for (let i = 0; i < rint(40, 70); i++) {
      addCall(pick(S.operatives), pick(S.operatives), timeIn(rfloat(0, 180)));
    }
  }

  const burstEpisodes = [];
  for (const S of SYNDICATES) {
    const hub = [S.boss, ...S.lieutenants.slice(0, 3), ...(S.crew || [])];
    const daysAgo = rint(18, 152);
    const t0 = END - daysAgo * DAY + rint(19, 22) * 3600e3;
    const n = rint(30, 48);
    for (let i = 0; i < n; i++) {
      const a = pick(hub);
      const others = hub.filter((x) => x !== a);
      const b = pick(others.length ? others : hub);
      addCall(a, b, t0 + rint(0, 200) * 60e3, { flagged: true });
    }
    burstEpisodes.push({ syndicate: S.def.id, t: t0, calls: n, hubSize: hub.length, members: hub.map((h) => h.id) });
  }

  const kmBetween = (a, b) => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const la1 = (a.lat * Math.PI) / 180;
    const la2 = (b.lat * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const travelFlags = [];
  for (const S of SYNDICATES) {
    const person = pick([...S.lieutenants, ...S.operatives]);
    const homeCity = CITIES.find((c) => canonicalKey("location", c.name) === person.props.home) || CITIES[0];
    const far = CITIES.filter((c) => kmBetween(homeCity, c) > 1200).sort((a, b) => kmBetween(homeCity, b) - kmBetween(homeCity, a))[0];
    if (!far) continue;
    const t = END - rint(25, 155) * DAY + rint(6, 20) * 3600e3;
    sightings.push({ kind: "sighting", t, person: person.id, location: canonicalKey("location", homeCity.name), source: "Surveillance Report" });
    sightings.push({ kind: "sighting", t: t + rint(3, 6) * 3600e3, person: person.id, location: canonicalKey("location", far.name), source: "ANPR / Surveillance Report" });
    travelFlags.push({ person: person.id, from: homeCity.name, to: far.name, km: Math.round(kmBetween(homeCity, far)) });
  }

  const brokerPairs = [];
  for (let i = 0; i < SYNDICATES.length; i++) {
    for (let j = i + 1; j < SYNDICATES.length; j++) {
      const a = SYNDICATES[i];
      const b = SYNDICATES[j];
      if (chance(0.75)) {
        const al = pick(a.lieutenants);
        const bl = pick(b.lieutenants);
        brokerPairs.push([al, bl]);
        const n = rint(4, 10);
        for (let k = 0; k < n; k++) {
          addCall(al, bl, timeIn(rfloat(0, 180), chance(0.4) ? rfloat(21, 26) : null));
        }
      }
    }
  }

  hawalaOps.forEach((ho, hi) => {
    const primary = SYNDICATES[hi % SYNDICATES.length];
    const link = (S, n) => {
      const contact = pick([S.boss, ...S.lieutenants]);
      S.contacts = S.contacts || [];
      S.contacts.push(ho);
      for (let i = 0; i < n; i++) addCall(contact, ho, timeIn(rfloat(0, 180)));
    };
    link(primary, rint(45, 85));
    const others = SYNDICATES.filter((S) => S !== primary);
    if (others.length && chance(0.8)) link(pick(others), rint(3, 7));
  });
  for (const sd of shellDirectors) {
    for (const S of SYNDICATES) {
      if (chance(0.35)) {
        const contact = pick([S.boss, ...S.lieutenants]);
        for (let i = 0; i < rint(3, 8); i++) addCall(contact, sd, timeIn(rfloat(0, 180)));
      }
    }
  }

  const burnerRing = [];
  const burnerPhoneNode = newPhone(null, "burner");
  burnerPhoneNode.props.shared = true;
  {
    const users = pickN(allPersons.filter((p) => p.props.role !== "mule_holder"), 9);
    const start = END - 26 * DAY;
    for (let i = 0; i < 46; i++) {
      const u = pick(users);
      const v = pick(users.filter((x) => x !== u));
      const t = start + rfloat(0, 25) * DAY;
      calls.push({ kind: "call", t, from: u.id, to: v.id, phoneFrom: burnerPhoneNode.props.msisdn, phoneTo: v.phone.props.msisdn, duration: rint(10, 120), tower: u.props.home, towerOther: v.props.home, direction: "outgoing", flagged: true });
      burnerRing.push([u, v]);
    }
    for (const u of users) {
      calls.push({ kind: "call", t: start + rfloat(0, 25) * DAY, from: u.id, to: u.id === users[0].id ? users[1].id : users[0].id, phoneFrom: burnerPhoneNode.props.msisdn, phoneTo: u.phone.props.msisdn, duration: rint(10, 90), tower: u.props.home, towerOther: u.props.home, direction: "outgoing", flagged: true });
    }
  }

  for (const S of SYNDICATES) {
    const boss = S.boss;
    for (let i = 0; i < rint(30, 60); i++) {
      const op = pick(S.operatives);
      const amt = Math.round(rfloat(15000, 400000));
      addTxn(op, pick([...S.lieutenants, boss]), amt, timeIn(rfloat(0, 180)), "UPI", { purpose: "collection" });
    }
    for (let i = 0; i < rint(14, 28); i++) {
      const amt = [500000, 1000000, 1500000, 2500000, 4000000][rint(0, 4)] + rint(0, 99999);
      addTxn(boss, pick(hawalaOps), amt, timeIn(rfloat(0, 180)), pick(["RTGS", "NEFT", "IMPS"]), { purpose: pick(["consultancy", "logistics", "property advance"]) });
    }
    for (const sh of S.shells) {
      for (let i = 0; i < rint(4, 12); i++) {
        addTxn(S.front, sh, Math.round(rfloat(200000, 3000000)), timeIn(rfloat(0, 180)), "RTGS", { purpose: "inter-company loan" });
        addTxn(sh, pick(hawalaOps), Math.round(rfloat(150000, 2500000)), timeIn(rfloat(0, 180)), "NEFT", { purpose: "services" });
      }
    }
  }

  for (const ho of hawalaOps) {
    for (let i = 0; i < rint(20, 40); i++) {
      addTxn(ho, pick(sharedShells), Math.round(rfloat(300000, 4000000)), timeIn(rfloat(0, 180)), pick(["RTGS", "CASH"]), { purpose: "trade settlement" });
    }
  }

  const structuringFindings = [];
  const muleTargets = pickN(muleHolders, 4);
  for (const mule of muleTargets) {
    const collector = pick(sharedShells);
    const n = rint(9, 22);
    const deposits = [];
    for (let i = 0; i < n; i++) {
      const amt = rint(34000, 49500);
      const from = pick(allPersons.filter((p) => p.props.role !== "mule_holder"));
      const t = END - rint(0, 6) * DAY - rint(0, 20) * 3600e3;
      addTxn(from, mule, amt, t, pick(["UPI", "CASH", "IMPS"]), { purpose: "transfer" });
      deposits.push(t);
    }
    addTxn(mule, collector, deposits.length * 42000, END - 1 * DAY, "RTGS", { purpose: "consolidation" });
    structuringFindings.push({ mule, collector, count: n, account: mule.account && mule.account.id });
  }

  const cycles = [];
  for (const S of SYNDICATES.slice(0, 3)) {
    const a = S.front;
    const b = pick(S.shells);
    const c = pick(sharedShells);
    const base = timeIn(rfloat(5, 60));
    const amt = rint(800000, 3000000);
    const t1 = addTxn(a, b, amt, base, "RTGS", { purpose: "advance" });
    const t2 = addTxn(b, c, amt * 0.94, base + rint(6, 72) * 3600e3, "NEFT", { purpose: "services" });
    const t3 = addTxn(c, a, amt * 0.88, base + rint(80, 240) * 3600e3, "RTGS", { purpose: "loan repayment" });
    cycles.push({ nodes: [a, b, c], accounts: [t1 && t1.from, t1 && t1.to, t2 && t2.to].filter(Boolean), amount: amt, legs: [t1, t2, t3] });
  }

  const layeringAccounts = [];
  for (let i = 0; i < 4; i++) {
    const transit = newAccount(sharedShells[i % sharedShells.length], "transit");
    layeringAccounts.push(transit);
    const funders = pickN(sharedShells, 3);
    const payoutPool = sharedShells.filter((s) => s.id !== transit.props.holderId);
    for (let k = 0; k < 12; k++) {
      const t = END - rint(2, 90) * DAY;
      const amt = rint(400000, 1800000);
      addTxn(pick(funders), transit, amt, t, "RTGS", { purpose: "trading" });
      addTxn(transit, pick(payoutPool), Math.round(amt * rfloat(0.9, 0.97)), t + rint(2, 60) * 3600e3, "NEFT", { purpose: "payout" });
    }
  }

  const cyberVictims = [];
  for (let i = 0; i < 24; i++) {
    const v = newPerson({ props: { role: "victim", syndicate: null, priors: 0, home: pick([canonicalKey("location", "Noida"), canonicalKey("location", "Gurugram"), canonicalKey("location", "Jaipur"), canonicalKey("location", "Lucknow")]), riskTier: "E" } });
    v.account = newAccount(v, "personal");
    v.phone = newPhone(v, "primary");
    cyberVictims.push(v);
  }
  for (const S of [SYNDICATES[2]]) {
    for (const v of cyberVictims) {
      const amt = rint(8000, 240000);
      const t = END - rint(0, 150) * DAY;
      addTxn(v, pick(S.operatives), amt, t, pick(["UPI", "IMPS", "NEFT"]), { purpose: pick(["investment", "KYC update", "insurance premium", "job deposit"]) });
      const op = pick(S.operatives);
      for (let i = 0; i < rint(2, 6); i++) addCall(op, v, t - rint(0, 3) * DAY, { fromPhone: op.phone, toPhone: v.phone });
    }
  }

  const personById = new Map(allPersons.map((p) => [p.id, p]));
  const narrativeTargets = [];

  for (const S of SYNDICATES) {
    const nFir = rint(5, 8);
    const crew = pickN(S.members, rint(3, 4));
    S.crew = crew;
    for (let i = 0; i < nFir; i++) {
      const crime = S.def.crime;
      const district = CITIES.find((c) => canonicalKey("location", c.name) === S.home);
      const station = pick(S.stations || POLICE_STATIONS);
      let accused;
      if (i < 2) {
        accused = [...crew];
      } else if (i === 2) {
        accused = crew.slice(0, crew.length - 1);
        const extra = pickN(S.members.filter((m) => !accused.includes(m)), 1);
        accused = [...accused, ...extra];
      } else {
        accused = pickN(S.members, rint(2, 5));
        if (chance(0.6)) accused.push(...pickN(S.members.filter((m) => !accused.includes(m)), 1));
      }
      const complainant = newPerson({ props: { role: "complainant", syndicate: null, priors: 0, home: S.home, riskTier: "E" } });
      const t = START + rfloat(0, 180) * DAY;
      const narrative = composeNarrative({ rnd, pick, S, crime, district, station, accused, complainant, t, vehicles, phones, locations, allPersons });
      const fir = {
        id: `FIR_${district.name.slice(0, 3).toUpperCase()}_${pad(firs.length + 1, 3)}`,
        date: t,
        crime,
        station: `${station}, ${district.name}`,
        district: district.name,
        sections: IPC_SECTIONS[crime],
        accused: accused.map((a) => a.id),
        complainant: complainant.id,
        narrative,
        status: pick(["Under Investigation", "Charge-sheeted", "Under Investigation", "Closed - Untraced", "Charge-sheeted"]),
      };
      firs.push(fir);
      narrativeTargets.push(fir);
      for (const a of accused) if (chance(0.25)) arrests.push({ kind: "arrest", t: t + rint(0, 20) * DAY, person: a.id, station: fir.station, firId: fir.id });
    }
  }

  for (const p of allPersons) {
    if (p.props.priors > 0) {
      for (let i = 0; i < p.props.priors; i++) {
        convictions.push({ person: p.id, year: 2016 + rint(0, 8), crime: pick(CRIME_TYPES), court: `${pick(CITIES.slice(0, 20)).name} Sessions Court`, section: pick(IPC_SECTIONS[p.props.role === "victim" ? "Cyber Fraud" : pick(CRIME_TYPES)]) });
      }
    }
  }
  const lawAbiding = new Set(convictions.map((c) => c.person));

  for (const p of allPersons) {
    if (p.props.role === "victim" || p.props.role === "complainant") continue;
    if (chance(0.3)) {
      const home = locations.find((l) => l.id === p.props.home) || locations[0];
      const other = pick(locations);
      const t = START + rfloat(0, 180) * DAY;
      sightings.push({ kind: "sighting", t, person: p.id, location: home.id, source: "Surveillance Report" });
      if (chance(0.35)) {
        sightings.push({ kind: "sighting", t: t + rint(2, 400) * 3600e3, person: p.id, location: other.id, source: "ANPR / Surveillance Report" });
      }
    }
  }

  for (const S of SYNDICATES.slice(0, 4)) {
    intel.push(composeIntel({ rnd, pick, S, allPersons }));
  }
  for (let i = 0; i < 4; i++) intel.push(composeCDRNote({ rnd, pick, allPersons, calls, S: SYNDICATES[i % SYNDICATES.length] }));

  const supportRecords = [
    { id: "INTEL_001", source: "Intelligence Agency Report", date: END - 12 * DAY, text: intel.find((x) => x.kind === "intel") ? intel[0].text : "" },
  ];

  return {
    seed,
    tMin: START,
    tMax: END,
    labels: { persons, orgs, locations, phones, accounts, vehicles },
    records: { calls, txns, firs, convictions, arrests, sightings, burnerRing, burnerPhone: burnerPhoneNode.id, structuringFindings, cycles, layeringAccounts, brokerPairs, burstEpisodes, travelFlags, muleAccounts: muleTargets.map((h) => h.account && h.account.id).filter(Boolean), sharedShellIds: sharedShells.map((s) => s.id) },
    documents: [...narrativeTargets.map((f) => ({ id: f.id, source: "FIR Narrative", date: f.date, title: `${f.crime} — ${f.station}`, text: f.narrative })), ...intel],
    syndicates: SYNDICATES.map((s) => ({ id: s.def.id, name: s.def.name, crime: s.def.crime, home: s.home, size: s.members.length, color: s.def.color })),
    stations: SYNDICATES.map((s) => ({ id: s.def.id, stations: s.stations })),
    groundTruth: {
      cells: SYNDICATES.map((s) => ({ id: s.def.id, name: s.def.name, members: s.members.map((m) => m.id) })),
      crews: SYNDICATES.map((s) => ({ id: s.def.id, members: (s.crew || []).map((m) => m.id) })),
      bursts: burstEpisodes,
      travel: travelFlags,
    },
  };
}

function composeNarrative(ctx) {
  const { rnd, pick, S, crime, district, station, accused, complainant, t, locations, allPersons } = ctx;
  const d = new Date(t);
  const dateStr = `${pad(d.getUTCDate(), 2)}/${pad(d.getUTCMonth() + 1, 2)}/${d.getUTCFullYear()}`;
  const names = accused.map((a) => a.label);
  const aliases = accused.filter((a) => a.props.alias).map((a) => `${a.label} @ ${a.props.alias}`);
  const phonesUsed = accused.filter((a) => a.phone).map((a) => a.phone.props.msisdn);
  const veh = accused.find((a) => a.vehicle) || pick(allPersons.filter((p) => p.vehicle)) || pick(allPersons);
  const vehicle = veh.vehicle || (accused[0].vehicle ? accused[0].vehicle : null);
  const place = pick(locations.filter((l) => l.id !== district.id));
  const amount = [200000, 500000, 1200000, 2500000, 4000000, 750000][Math.floor(rnd() * 6)] + Math.floor(rnd() * 99999);
  const subPlace = `${pick(LOCATION_TOKENS)}, ${place.label}`;

  const bodies = {
    Narcotics: `Acting on a specific input, a raiding team of ${station} intercepted a vehicle bearing registration number ${vehicle ? vehicle.label : "MH 02 CX 4471"} near ${subPlace} on ${dateStr}. The occupants, ${names.slice(0, 3).join(", ")}, were apprehended and ${(1 + rnd() * 4).toFixed(2)} kg of contraband was recovered from a concealed cavity. During interrogation, ${names[0]} disclosed that the consignment was arranged by ${aliases[0] || names[1]}, who is absconding. Another accused, ${names[names.length - 1]}, arranged the vehicle and acted as a courier. Mobile number ${phonesUsed[0] || "9812345678"} was used for coordination and shows repeated contact with ${phonesUsed[1] || "9845012345"} in the week preceding the recovery. Call detail records place the accused near the ${pick(LOCATION_TOKENS)} area on the intervening night.`,
    Extortion: `A complaint was received at ${station} from the complainant ${complainant.label}, resident of ${district.name}, stating that on ${dateStr} he was intercepted by ${names.slice(0, 2).join(" and ")} who demanded a payment of ₹${amount.toLocaleString("en-IN")} as "protection money" for allowing his construction work to continue. When the complainant refused, the accused threatened him with a firearm and his vehicle bearing registration ${vehicle ? vehicle.label : "DL 8C AB 1234"} was later found with its tyres slashed near ${subPlace}. Investigation revealed that ${names[0]} is a close associate of ${aliases[1] || names[1]} and that the money was to be collected through a hawala channel. The mobile number ${phonesUsed[0] || "9876543210"} was used to issue the threats.`,
    "Cyber Fraud": `On ${dateStr}, the complainant ${complainant.label} reported that she was induced to transfer ₹${amount.toLocaleString("en-IN")} to an account under the pretext of ${pick(["a high-return investment scheme", "an insurance premium refund", "a job deposit", "KYC re-verification"])}. The call originated from number ${phonesUsed[0] || "7012345678"}, which was traced to a device registered in the name of ${names[0]}. Investigation established that ${names.join(", ")} operated a network of mule accounts and withdrew the proceeds in cash within minutes of credit. The accused ${names[0]} is also named in a similar complaint at ${pick(POLICE_STATIONS)}.`,
    "Arms Trafficking": `A trap was laid by ${station} near ${subPlace} on ${dateStr} following credible intelligence that a consignment of illegal firearms was to be delivered to ${names[0]}. The team intercepted the accused ${names.join(", ")} and recovered ${2 + Math.floor(rnd() * 6)} country-made pistols and ${10 + Math.floor(rnd() * 40)} live cartridges from a hidden compartment of vehicle ${vehicle ? vehicle.label : "RJ 14 PQ 8899"}. The accused ${names[0]} disclosed that the weapons were procured from ${names[names.length - 1]} and that payments were routed through a shell company. Mobile ${phonesUsed[0] || "9823456789"} was in contact with a foreign number in the days preceding the delivery.`,
    "Land Grabbing": `On ${dateStr}, the complainant ${complainant.label} alleged that ${names.join(", ")} and others, armed with country-made weapons, forcibly occupied his land at ${subPlace} and fabricated documents worth ₹${amount.toLocaleString("en-IN")} in connivance with the accused. The vehicle ${vehicle ? vehicle.label : "WB 20 XY 4567"} used to transport the material was traced to ${names[0]}. Investigation revealed that ${names[0]} acts at the instance of ${aliases[1] || names[1]} and that the disputed transaction was routed through a shell entity.`,
    "Money Laundering": `Investigations into the accounts of ${names[0]} revealed layering of proceeds of crime to the tune of ₹${amount.toLocaleString("en-IN")} on ${dateStr}. The funds were routed from an account maintained at a private bank to an entity controlled by ${names[1]}, and thereafter repatriated through a shell company. The accused ${names.join(", ")} were found to be in telephonic contact using number ${phonesUsed[0] || "9912345678"}.`,
    Kidnapping: `On ${dateStr}, the complainant reported that ${names[0]} and his associates abducted a businessman from ${subPlace} and demanded a ransom of ₹${amount.toLocaleString("en-IN")}. The vehicle used bearing number ${vehicle ? vehicle.label : "UP 16 GH 3344"} was identified through CCTV. ${names[1] || names[0]} is stated to have made the ransom calls from mobile ${phonesUsed[0] || "9834567890"}.`,
    Murder: `On ${dateStr}, the body of an unidentified male was recovered near ${subPlace} with gunshot injuries. Investigation revealed that the deceased was killed over a rivalry with ${names[0]}, who is a history-sheeter of ${station}. The weapon was supplied by ${names[1] || names[0]} and the escape vehicle ${vehicle ? vehicle.label : "MH 04 RS 7788"} belonged to the accused ${names[names.length - 1]}.`,
    "Vehicle Theft": `On ${dateStr}, a vehicle bearing registration ${vehicle ? vehicle.label : "HR 26 MN 9012"} was reported stolen from ${subPlace}. During investigation, the vehicle was recovered from a workshop operated by ${names[0]}. The accused ${names.join(", ")} are part of a syndicate that re-registers stolen vehicles with forged documents.`,
    Gambling: `A raid was conducted at ${subPlace} on ${dateStr} and ${names.join(", ")} were found operating an illegal betting racket handling ₹${amount.toLocaleString("en-IN")} per day. Mobile number ${phonesUsed[0] || "9845678901"} was used as the betting line.`,
    "Human Trafficking": `On ${dateStr}, acting on a tip-off, ${station} rescued ${2 + Math.floor(rnd() * 6)} persons from ${subPlace} and arrested ${names.join(", ")}. The accused ${names[0]} arranged the transport and ${names[1] || names[0]} arranged forged identity documents.`,
    "Contract Killing": `On ${dateStr}, an attempt was made on the life of a local trader at ${subPlace}. The assailants escaped on a motorcycle. Investigation established that ${names[0]} was hired by ${aliases[1] || names[1]} for ₹${amount.toLocaleString("en-IN")} through an intermediary. Mobile ${phonesUsed[0] || "9878901234"} was used for the contract calls.`,
  };
  return bodies[crime] || bodies.Narcotics;
}

function composeIntel({ rnd, pick, S, allPersons }) {
  const mem = pick(allPersons.filter((p) => p.props.role === "boss" || p.props.role === "lieutenant"));
  const mem2 = pick(allPersons.filter((p) => p.props.role === "lieutenant"));
  const ho = pick(allPersons.filter((p) => p.props.role === "hawala_operator"));
  const place = pick([S.home, ...S.def.secondary.map((c) => canonicalKey("location", c))]);
  const ph = allPersons.filter((p) => p.phone);
  const text = `Source reports that ${mem.label} ${mem.props.alias ? `alias ${mem.props.alias}` : ""} of ${S.def.name} is planning to shift the operations cell from ${pick(CITIES).name} to ${pick(CITIES).name} ahead of the festival season. The proceeds are being routed through ${ho.label}, who operates a hawala channel and maintains accounts with a co-operative bank. ${mem2.label} has been tasked with collecting outstanding payments from the ${place} area. Source further states that ${mem.label} travels in a vehicle whose registration begins with "${pick(["MH", "DL", "UP", "RJ", "WB", "GJ"])}" and uses multiple mobile handsets, including one number obtained on a forged identity document. The syndicate has reportedly inducted ${1 + Math.floor(rnd() * 5)} new members including one former constable. Intercepted conversation on ${pick(ph).phone.props.msisdn} suggests an upcoming land deal in ${pick(CITIES).name}.`;
  return { id: `INTEL_${pad(Math.floor(100 + rnd() * 800), 3)}`, source: "Intelligence Agency Report", date: END - Math.floor(5 + rnd() * 95) * DAY, title: `Human source report — ${S.def.name}`, text, kind: "intel", syndicate: S.def.id };
}

function composeCDRNote({ rnd, pick, allPersons, calls, S }) {
  const a = pick(allPersons.filter((p) => p.props.role !== "victim"));
  const b = pick(allPersons.filter((p) => p.id !== a.id && p.props.role !== "victim"));
  const n = 10 + Math.floor(rnd() * 60);
  const during = pick(["the night preceding the incident", "the week of the seizure", "the day the ransom was paid", "the intervening night", "the two days prior to the raid"]);
  const text = `CDR analysis of mobile number ${a.phone.props.msisdn} belonging to ${a.label} reveals ${n} calls to number ${b.phone.props.msisdn} registered in the name of ${b.label} during ${during}. The average call duration was ${10 + Math.floor(rnd() * 200)} seconds and the longest exchange lasted ${Math.floor(rnd() * 40) + 3} minutes. The cell tower locations for these calls are consistent with movement between ${pick(CITIES).name} and ${pick(CITIES).name}. Three calls were made from a cell ID associated with the ${pick(LOCATION_TOKENS)} area, where the vehicle used in the offence was later recovered. The subscriber ${b.label} is ${pick(["a known associate of the accused", "the brother-in-law of the accused", "an employee of the firm named in the FIR", "a co-accused in an earlier case"])}.`;
  return { id: `CDR_${pad(Math.floor(200 + rnd() * 600), 3)}`, source: "Call Detail Records", date: END - Math.floor(3 + rnd() * 87) * DAY, title: `CDR excerpt — ${a.label} / ${b.label}`, text, kind: "cdr" };
}

// ---------------------------------------------------------------------------
// Compact three-person case. Same record shape as the large corpus, but built
// from a single hand-authored racket so the whole pipeline (entity resolution,
// fund-flow, communities, all 12 detectors, ground-truth audit) can be read end
// to end. Exactly three person entities exist; everything else is an artefact
// (companies, handsets, accounts, vehicles, locations) that hangs off them.
// ---------------------------------------------------------------------------
export function buildSmallDemoData(seed = 778822) {
  const rnd = mulberry32(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const rint = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const rfloat = (lo, hi) => lo + rnd() * (hi - lo);
  const day = (n) => Math.round(n * DAY);
  const at = (daysAgo, utcHour, utcMin = 0) => {
    const d = new Date(END - day(daysAgo));
    d.setUTCHours(utcHour, utcMin, 0, 0);
    return d.getTime();
  };
  const cityOf = (name) => CITIES.find((c) => c.name === name) || CITIES[0];
  const loc = (name) => canonicalKey("location", name);

  const CITY_NAMES = ["Delhi", "Mumbai", "Ghaziabad", "Pune", "Goa"];
  const locations = CITY_NAMES.map((n) => {
    const c = cityOf(n);
    return { id: loc(n), label: c.name, state: c.state, lat: c.lat, lng: c.lng, kind: "city" };
  });

  const people = [
    { label: "Ravi Shankar Menon", alias: "RS Bhai", home: "Delhi", priors: 3, role: "mastermind", age: 47, riskTier: "A" },
    { label: "Imran Sheikh", alias: "Immy Bhai", home: "Mumbai", priors: 1, role: "financier", age: 39, riskTier: "B" },
    { label: "Deepak Yadav", home: "Ghaziabad", priors: 2, role: "courier", age: 31, riskTier: "B" },
  ];
  const persons = people.map((p) => ({
    id: canonicalKey("person", p.label),
    type: "person",
    label: p.label,
    props: Object.assign({ age: p.age, gender: "M", priors: p.priors, role: p.role, riskTier: p.riskTier, home: loc(p.home), homeName: p.home }, p.alias ? { alias: p.alias } : {}),
  }));
  const pid = (label) => canonicalKey("person", label);
  const RAVI = pid("Ravi Shankar Menon");
  const IMRAN = pid("Imran Sheikh");
  const DEEPAK = pid("Deepak Yadav");

  const phones = [];
  const addPhone = (num, holderLabel, kind, opts = {}) => {
    const id = canonicalKey("phone", num);
    const ph = {
      id,
      type: "phone",
      label: "+91 " + num.slice(0, 5) + " " + num.slice(5),
      props: Object.assign({ msisdn: num, kind, holder: holderLabel || null, holderId: null, registered: holderLabel || "Unregistered (KYC mismatch)" }, opts.props || {}),
    };
    phones.push(ph);
    return ph;
  };
  const raviPhone = addPhone("9810421773", "Ravi Shankar Menon", "primary");
  const raviBurner = addPhone("9871462093", "Ravi Shankar Menon", "burner");
  const imranPhone = addPhone("9820715544", "Imran Sheikh", "primary");
  const imranSecond = addPhone("9833220917", "Imran Sheikh", "secondary");
  const deepakPhone = addPhone("9910778230", "Deepak Yadav", "primary");
  const deepakCourier = addPhone("9650344881", "Deepak Yadav", "burner");
  const officePhone = addPhone("9873556612", "Ganesh Exports Pvt Ltd", "office");
  const sharedBurner = addPhone("7012884590", null, "burner", { props: { shared: true } });

  const accounts = [];
  const addAccount = (num, holderLabel, holderId, kind, bank) => {
    const id = canonicalKey("account", num);
    const b = bank || pick(BANKS);
    const acc = {
      id,
      type: "account",
      label: `${b} ••••${num.slice(-4)}`,
      props: { accountNo: num, bank: b, ifsc: b.slice(0, 4).toUpperCase() + "0" + rint(100000, 999999), holder: holderLabel, holderId, kind },
    };
    accounts.push(acc);
    return acc;
  };
  const raviA = addAccount("201945781239", "Ravi Shankar Menon", RAVI, "personal", "SBI");
  const raviB = addAccount("501947223108", "Ravi Shankar Menon", RAVI, "property", "HDFC");
  const imranA = addAccount("601992337455", "Imran Sheikh", IMRAN, "personal", "ICICI");
  const imranB = addAccount("918230044671", "Imran Sheikh", IMRAN, "hawala", "Axis");
  const deepakA = addAccount("330177882014", "Deepak Yadav", DEEPAK, "personal", "PNB");
  const deepakB = addAccount("330177900562", "Deepak Yadav", DEEPAK, "salary", "PNB");

  const orgs = [];
  const addOrg = ({ label, kind, address, incorporated, directors, account, account2 }) => {
    const o = {
      id: canonicalKey("org", label),
      type: "org",
      label,
      props: { kind, address, incorporated, directors: directors || [], syndicate: "C1", bank: account ? account.props.bank : pick(BANKS) },
    };
    if (account) o.account = account;
    if (account2) o.account2 = account2;
    orgs.push(o);
    return o;
  };
  const front = addOrg({
    label: "Ganesh Exports Pvt Ltd",
    kind: "front",
    address: "Plot 22, Industrial Area, Ghaziabad",
    incorporated: END - day(900),
    directors: ["Ravi Shankar Menon"],
    account: addAccount("772011456890", "Ganesh Exports Pvt Ltd", "O:Ganesh Exports Pvt Ltd", "corporate", "ICICI"),
  });
  const sharedAddr = "402 Sunrise Tower, Nehru Place";
  const shellA = addOrg({
    label: "Meridian Infra Pvt Ltd",
    kind: "shell",
    address: sharedAddr,
    incorporated: END - day(268),
    directors: ["Ravi Shankar Menon", "Imran Sheikh"],
    account: addAccount("882300441125", "Meridian Infra Pvt Ltd", "O:Meridian Infra Pvt Ltd", "corporate", "Kotak"),
    account2: addAccount("882300471908", "Meridian Infra Pvt Ltd", "O:Meridian Infra Pvt Ltd", "transit", "Kotak"),
  });
  const shellB = addOrg({
    label: "Cascade Logistics Pvt Ltd",
    kind: "shell",
    address: sharedAddr,
    incorporated: END - day(241),
    directors: ["Ravi Shankar Menon", "Imran Sheikh"],
    account: addAccount("943011220034", "Cascade Logistics Pvt Ltd", "O:Cascade Logistics Pvt Ltd", "corporate", "BOB"),
    account2: addAccount("943011260778", "Cascade Logistics Pvt Ltd", "O:Cascade Logistics Pvt Ltd", "corporate", "BOB"),
  });
  const shellC = addOrg({
    label: "Harbour Trade Pvt Ltd",
    kind: "shell",
    address: sharedAddr,
    incorporated: END - day(209),
    directors: ["Imran Sheikh"],
    account: addAccount("660199224517", "Harbour Trade Pvt Ltd", "O:Harbour Trade Pvt Ltd", "corporate", "Canara"),
  });
  const stations = ["Crime Branch PS", "Special Cell PS", "Narcotics Cell PS"];
  for (const s of stations) orgs.push({ id: canonicalKey("org", s), type: "org", label: s, props: { kind: "police" } });

  const vehicles = [];
  const addVehicle = (reg, ownerId, ownerLabel, make, color, state) => {
    const v = { id: canonicalKey("vehicle", reg), type: "vehicle", label: reg, props: { make, owner: ownerLabel, ownerId, state, color } };
    vehicles.push(v);
    return v;
  };
  const raviCar = addVehicle("DL 3C AB 4471", RAVI, "Ravi Shankar Menon", "Toyota Fortuner", "Black", "Delhi");
  const deepakCar = addVehicle("UP 14 CX 9082", DEEPAK, "Deepak Yadav", "Maruti Swift Dzire", "White", "Uttar Pradesh");

  const calls = [];
  const txns = [];
  const firs = [];
  const convictions = [];
  const arrests = [];
  const sightings = [];

  const raviHome = loc("Delhi");
  const deepakHome = loc("Ghaziabad");
  const imranHome = loc("Mumbai");
  const addCall = (fromId, toId, t, opts = {}) => {
    const rec = {
      kind: "call",
      t,
      from: fromId,
      to: toId,
      phoneFrom: opts.from || null,
      phoneTo: opts.to || null,
      duration: opts.duration || rint(20, 800),
      tower: opts.tower || null,
      towerOther: opts.towerOther || null,
      direction: "outgoing",
      flagged: !!opts.flagged,
    };
    calls.push(rec);
    return rec;
  };

  const dayHours = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  const nightHours = [19, 20, 21, 22]; // 19:00-22:00 UTC == 00:30-03:30 IST
  for (let i = 0; i < 60; i++) addCall(RAVI, IMRAN, at(rfloat(0, 180) + 1, pick(dayHours), rint(0, 59)), { from: raviPhone.props.msisdn, to: imranPhone.props.msisdn, tower: raviHome, towerOther: imranHome });
  for (let i = 0; i < 50; i++) addCall(RAVI, DEEPAK, at(rfloat(0, 180) + 1, pick(dayHours), rint(0, 59)), { from: raviPhone.props.msisdn, to: deepakPhone.props.msisdn, tower: raviHome, towerOther: deepakHome });
  for (let i = 0; i < 30; i++) addCall(IMRAN, DEEPAK, at(rfloat(0, 180) + 1, pick(dayHours), rint(0, 59)), { from: imranPhone.props.msisdn, to: deepakCourier.props.msisdn, tower: imranHome, towerOther: deepakHome });
  for (let i = 0; i < 24; i++) addCall(RAVI, IMRAN, at(rfloat(2, 178), pick(nightHours), rint(0, 59)), { from: raviBurner.props.msisdn, to: imranSecond.props.msisdn, tower: raviHome, towerOther: imranHome, flagged: true });
  for (let i = 0; i < 16; i++) addCall(IMRAN, RAVI, at(rfloat(2, 178), pick(nightHours), rint(0, 59)), { from: imranSecond.props.msisdn, to: raviBurner.props.msisdn, tower: imranHome, towerOther: raviHome, flagged: true });

  const BURST_DAYS_AGO = 41;
  const burstStart = at(BURST_DAYS_AGO, 13, 10); // 18:40 IST
  const burstHub = [RAVI, IMRAN, DEEPAK];
  for (let i = 0; i < 22; i++) {
    const a = pick(burstHub);
    const b = pick(burstHub.filter((x) => x !== a));
    addCall(a, b, burstStart + rint(0, 180) * 60e3, { tower: raviHome, towerOther: deepakHome, flagged: true });
  }

  const burnerUsers = [raviPhone, raviBurner, imranPhone, imranSecond, deepakPhone, deepakCourier];
  const ownerOfPhone = { [raviPhone.props.msisdn]: RAVI, [raviBurner.props.msisdn]: RAVI, [imranPhone.props.msisdn]: IMRAN, [imranSecond.props.msisdn]: IMRAN, [deepakPhone.props.msisdn]: DEEPAK, [deepakCourier.props.msisdn]: DEEPAK };
  for (let i = 0; i < 30; i++) {
    const ph = pick(burnerUsers);
    const t = at(rfloat(3, 27), rint(0, 23), rint(0, 59));
    addCall(ownerOfPhone[ph.props.msisdn], pick([RAVI, IMRAN, DEEPAK]), t, { from: sharedBurner.props.msisdn, to: ph.props.msisdn, tower: raviHome, towerOther: deepakHome, flagged: true });
  }
  for (let i = 0; i < 9; i++) addCall(DEEPAK, RAVI, at(rfloat(10, 120), pick(dayHours), rint(0, 59)), { from: officePhone.props.msisdn, to: deepakPhone.props.msisdn, tower: raviHome, towerOther: deepakHome });
  for (let i = 0; i < 7; i++) addCall(IMRAN, RAVI, at(rfloat(10, 120), pick(dayHours), rint(0, 59)), { from: officePhone.props.msisdn, to: imranPhone.props.msisdn, tower: raviHome, towerOther: imranHome });

  const addTxn = (from, to, amount, t, channel, opts = {}) => {
    const idd = (x) => (typeof x === "string" ? x : x.id);
    if (idd(from) === idd(to)) return null;
    const rec = {
      kind: "txn",
      t,
      from: idd(from),
      to: idd(to),
      amount,
      channel: channel || "UPI",
      ref: opts.ref || `${pick(["UTR", "REF", "TXN"])}${rint(100000, 999999)}`,
      purpose: opts.purpose || pick(["consultancy", "goods supply", "logistics", "advance", "settlement"]),
    };
    txns.push(rec);
    return rec;
  };

  for (let i = 0; i < 18; i++) addTxn(deepakB, deepakA, rint(12000, 48000), at(rfloat(20, 170), rint(10, 16), rint(0, 59)), pick(["UPI", "CASH", "IMPS"]), { purpose: "collection" });

  const structSenders = [raviA, raviB, imranA, imranB, front.account, shellA.account, shellB.account, shellC.account];
  const STRUCT_DAYS = 9;
  for (let i = 0; i < 14; i++) {
    const sender = structSenders[i % structSenders.length];
    addTxn(sender, deepakA, rint(34000, 49500), at(STRUCT_DAYS - Math.floor(i / 3), rint(10, 17), rint(0, 59)), pick(["UPI", "CASH", "IMPS"]), { purpose: "transfer" });
  }
  addTxn(deepakA, imranB, 581000, at(3, 11, 20), "RTGS", { purpose: "consolidation" });
  addTxn(deepakA, shellA.account, 118000, at(3, 12, 5), "NEFT", { purpose: "services" });

  const transit = shellA.account2;
  for (let k = 0; k < 10; k++) {
    const t = at(rfloat(10, 100), rint(9, 14), rint(0, 59));
    const amt = rint(120000, 260000);
    addTxn(pick([front.account, shellB.account, shellC.account]), transit, amt, t, "RTGS", { purpose: "trading" });
    addTxn(transit, pick([imranB, raviB]), Math.round(amt * 0.94), t + rint(1, 20) * 3600e3, "NEFT", { purpose: "payout" });
  }

  const cycBase = at(28, 10, 0);
  const leg1 = addTxn(shellB.account2, shellC.account, 900000, cycBase, "RTGS", { purpose: "advance" });
  const leg2 = addTxn(shellC.account, front.account, 850000, cycBase + 40 * 3600e3, "NEFT", { purpose: "services" });
  const leg3 = addTxn(front.account, shellB.account2, 800000, cycBase + 90 * 3600e3, "RTGS", { purpose: "loan repayment" });
  const cycles = [{ nodes: [shellB, shellC, front], accounts: [shellB.account2.id, shellC.account.id, front.account.id], amount: 900000, legs: [leg1, leg2, leg3] }];

  for (let i = 0; i < 12; i++) addTxn(pick([raviA, imranA, front.account]), pick([shellB.account, shellC.account]), rint(200000, 900000), at(rfloat(5, 150), rint(9, 15), rint(0, 59)), pick(["RTGS", "NEFT"]), { purpose: "trade settlement" });

  const firSpecs = [
    { crime: "Money Laundering", station: "Crime Branch PS", district: "Delhi", daysAgo: 140, hour: 11, status: "Charge-sheeted" },
    { crime: "Extortion", station: "Special Cell PS", district: "Delhi", daysAgo: 96, hour: 15, status: "Under Investigation" },
    { crime: "Narcotics", station: "Narcotics Cell PS", district: "Mumbai", daysAgo: 52, hour: 12, status: "Charge-sheeted" },
  ];
  const narratives = [
    "Acting on a reference received from the Financial Intelligence Unit, Crime Branch PS registered a case on 11/02/2026 against Ravi Shankar Menon alias RS Bhai, Imran Sheikh alias Immy Bhai and Deepak Yadav under sections 3 PMLA, 4 PMLA and 120B IPC. Investigation disclosed that Ravi Shankar Menon directs Ganesh Exports Pvt Ltd and controls three companies, namely Meridian Infra Pvt Ltd, Cascade Logistics Pvt Ltd and Harbour Trade Pvt Ltd, which share the registered address 402 Sunrise Tower, Nehru Place and were incorporated within the last nine months. Cash collected from unauthorised narcotics sales was deposited in tranches below the reporting threshold into the account of Deepak Yadav, a known associate of Ravi Shankar Menon. Deepak Yadav transferred the consolidated amount to Imran Sheikh, who routed the same funds back to Ganesh Exports Pvt Ltd through the three shell companies as fabricated trade advances. Mobile number 9810421773 was used by Ravi Shankar Menon to coordinate with Imran Sheikh on the intervening night of 08/02/2026, and handset 7012884590 appears to have been rotated among the couriers of the racket.",
    "A complaint was received at Special Cell PS from a builder of Ghaziabad alleging that on 06/03/2026 Deepak Yadav and Imran Sheikh intercepted him near a warehouse and demanded protection money of Rs 12,00,000 for allowing his construction work to continue. When the complainant refused, Deepak Yadav threatened him and the tyres of the complainant's vehicle were later found slashed. Investigation revealed that Deepak Yadav is a close associate of Ravi Shankar Menon and that Ravi Shankar Menon is the intermediary between the extortion demand and the collection channel operated by Imran Sheikh. Calls between number 9910778230 held by Deepak Yadav and number 9810421773 held by Ravi Shankar Menon were intercepted on the day of the incident. The money was to be collected in cash and adjusted against a fake invoice raised by Meridian Infra Pvt Ltd.",
    "Acting on specific input, a raiding team of Narcotics Cell PS intercepted a vehicle bearing registration number UP 14 CX 9082 near a toll plaza on 04/05/2026 and recovered 2.4 kilograms of contraband along with handset 7012884590. The occupant Deepak Yadav stated that the consignment was arranged by Imran Sheikh and that the courier fee was paid in cash at the instance of Ravi Shankar Menon. The cell tower dump for number 7012884590 shows 22 contacts with handsets held by Ravi Shankar Menon and Imran Sheikh inside a three hour window on the night preceding the seizure. A surveillance log places Deepak Yadav in Delhi on the evening of 05/05/2026 and at a beach shack in Goa early the next morning, which is not physically reconcilable. Investigation further revealed that the vehicle was purchased in the name of Deepak Yadav but was financed from the account maintained by Harbour Trade Pvt Ltd.",
  ];
  firSpecs.forEach((spec, i) => {
    const d = cityOf(spec.district);
    const t = at(spec.daysAgo, spec.hour, rint(0, 59));
    firs.push({
      id: `FIR_${d.name.slice(0, 3).toUpperCase()}_00${i + 1}`,
      date: t,
      crime: spec.crime,
      station: `${spec.station}, ${d.name}`,
      district: d.name,
      sections: IPC_SECTIONS[spec.crime],
      accused: [RAVI, IMRAN, DEEPAK],
      complainant: null,
      narrative: narratives[i],
      status: spec.status,
    });
  });
  arrests.push({ kind: "arrest", t: at(133, 9, 30), person: DEEPAK, station: `Crime Branch PS, Delhi`, firId: firs[0].id });
  arrests.push({ kind: "arrest", t: at(45, 18, 10), person: RAVI, station: `Narcotics Cell PS, Mumbai`, firId: firs[2].id });

  convictions.push({ person: RAVI, year: 2015, crime: "Money Laundering", court: "Delhi Sessions Court", section: "3 PMLA" });
  convictions.push({ person: RAVI, year: 2018, crime: "Extortion", court: "Delhi Sessions Court", section: "384 IPC / 308 BNS" });
  convictions.push({ person: RAVI, year: 2021, crime: "Narcotics", court: "Delhi Sessions Court", section: "8/21 NDPS Act" });
  convictions.push({ person: IMRAN, year: 2019, crime: "Money Laundering", court: "Mumbai Sessions Court", section: "4 PMLA" });
  convictions.push({ person: DEEPAK, year: 2017, crime: "Vehicle Theft", court: "Ghaziabad Sessions Court", section: "379 IPC / 303 BNS" });
  convictions.push({ person: DEEPAK, year: 2020, crime: "Narcotics", court: "Ghaziabad Sessions Court", section: "8/21 NDPS Act" });

  sightings.push({ kind: "sighting", t: at(120, 9, 15), person: RAVI, location: raviHome, source: "Surveillance Report" });
  sightings.push({ kind: "sighting", t: at(74, 16, 40), person: RAVI, location: raviHome, source: "ANPR / Surveillance Report" });
  sightings.push({ kind: "sighting", t: at(100, 8, 20), person: IMRAN, location: imranHome, source: "Surveillance Report" });
  sightings.push({ kind: "sighting", t: at(70, 13, 5), person: IMRAN, location: loc("Pune"), source: "ANPR / Surveillance Report" });
  sightings.push({ kind: "sighting", t: at(63, 11, 30), person: DEEPAK, location: deepakHome, source: "Surveillance Report" });
  const travelT = at(33, 12, 30);
  sightings.push({ kind: "sighting", t: travelT, person: DEEPAK, location: raviHome, source: "Surveillance Report" });
  sightings.push({ kind: "sighting", t: travelT + 5 * 3600e3, person: DEEPAK, location: loc("Goa"), source: "ANPR / Surveillance Report" });

  const documents = [
    { id: firs[0].id, source: "FIR Narrative", date: firs[0].date, title: `Money Laundering — ${firs[0].station}`, text: narratives[0], kind: "fir" },
    { id: firs[1].id, source: "FIR Narrative", date: firs[1].date, title: `Extortion — ${firs[1].station}`, text: narratives[1], kind: "fir" },
    { id: firs[2].id, source: "FIR Narrative", date: firs[2].date, title: `Narcotics — ${firs[2].station}`, text: narratives[2], kind: "fir" },
    {
      id: "INTEL_401",
      source: "Intelligence Agency Report",
      date: at(88, 10, 0),
      title: "Human source report — Menon / Sheikh channel",
      kind: "intel",
      text: "Source reports that Ravi Shankar Menon alias RS Bhai runs a collection channel from Delhi through Deepak Yadav, a courier who deposits cash below the reporting threshold and hands the consolidated amount to Imran Sheikh in Mumbai. Imran Sheikh is described by the source as the financier and middleman who launders the proceeds through Meridian Infra Pvt Ltd, Cascade Logistics Pvt Ltd and Harbour Trade Pvt Ltd, all of which are controlled by Ravi Shankar Menon and share an office at Nehru Place. The source states that Ravi Shankar Menon has been convicted in an earlier money laundering case and continues to operate on the strength of a suspended sentence. Deepak Yadav is said to be in telephonic contact with Ravi Shankar Menon using number 9910778230 and with Imran Sheikh using a second handset that is changed every few weeks. A meeting between Ravi Shankar Menon and Imran Sheikh was reportedly held at a hotel in Mumbai in the last week of the month.",
    },
    {
      id: "INTEL_402",
      source: "Intelligence Agency Report",
      date: at(44, 21, 0),
      title: "Intercept summary — pre-seizure window",
      kind: "intel",
      text: "Interception of number 7012884590 indicates that the handset is shared among Deepak Yadav and his couriers. In a three hour window on the night preceding the seizure, the number made 22 contacts with handsets held by Ravi Shankar Menon and Imran Sheikh. Ravi Shankar Menon was heard instructing Deepak Yadav to move the consignment in vehicle UP 14 CX 9082 and to settle the outstanding amount with Imran Sheikh through the usual account. Imran Sheikh referred to a payout from Harbour Trade Pvt Ltd and asked that the invoice be raised as a logistics service. The speakers used the terms settlement, advance and payout, indicating a layered transfer. Deepak Yadav is named in two earlier criminal cases and is described by the source as a repeat offender working directly under Ravi Shankar Menon.",
    },
    {
      id: "CDR_501",
      source: "Call Detail Records",
      date: at(40, 9, 0),
      title: "CDR excerpt — 9810421773 / 9820715544",
      kind: "cdr",
      text: "CDR analysis of mobile number 9810421773 belonging to Ravi Shankar Menon reveals heavy contact with number 9820715544 registered in the name of Imran Sheikh during the intervening night of the offence. The longest exchange lasted 14 minutes and 38 seconds. Several calls were made from a cell tower consistent with the Nehru Place area where the shell companies maintain their registered office, and the subscriber Imran Sheikh is a known associate of Ravi Shankar Menon. The same number maintains contact with 9910778230 held by Deepak Yadav, and 27 percent of all contacts occur between midnight and four in the morning.",
    },
    {
      id: "SURV_601",
      source: "Surveillance Report",
      date: at(33, 20, 0),
      title: "Physical surveillance log — Deepak Yadav",
      kind: "surveillance",
      text: "The subject Deepak Yadav was observed at a toll plaza near Delhi at 18:05 on 29/05/2026 and boarding a flight from Delhi. ANPR reads for vehicle UP 14 CX 9082 were captured at the same location. The subject was photographed at a beach shack in Goa at 07:40 the next morning, a separation of roughly 1500 kilometres in about five hours, which cannot be covered by the vehicle traced to him. The surveillance team also recorded a brief meeting with Imran Sheikh at the Mumbai airport the following week. Vehicle UP 14 CX 9082 is registered in the name of Deepak Yadav and was purchased with funds transferred from the account of Harbour Trade Pvt Ltd.",
    },
    {
      id: "FIU_701",
      source: "Financial Intelligence Unit",
      date: at(12, 11, 0),
      title: "Financial analysis note — sub-threshold deposit run",
      kind: "financial",
      text: "Analysis of transaction records shows 14 deposits between Rs 34,000 and Rs 49,500 into the account of Deepak Yadav at PNB within five days, from eight distinct source accounts including the accounts of Ganesh Exports Pvt Ltd, Meridian Infra Pvt Ltd, Cascade Logistics Pvt Ltd and Harbour Trade Pvt Ltd. The pattern is consistent with structuring to stay below the Rs 50,000 reporting threshold. The entire balance was consolidated and transferred to Imran Sheikh through RTGS within 72 hours, and a second tranche was routed to Meridian Infra Pvt Ltd. The account of Meridian Infra Pvt Ltd received funds from three related companies and paid out 94 percent of the inflow within hours, indicating a transit or layering account with near-zero retained balance. A three hop circular flow of Rs 8,00,000 to Rs 9,00,000 was observed between Cascade Logistics Pvt Ltd, Harbour Trade Pvt Ltd and Ganesh Exports Pvt Ltd.",
    },
  ];

  const structuringFindings = [{ mule: persons[2], collector: shellA, count: 14, account: deepakA.id }];
  const burstEpisodes = [{ syndicate: "C1", t: burstStart, calls: 22, hubSize: 3, members: [RAVI, IMRAN, DEEPAK] }];
  const travelFlags = [{ person: DEEPAK, from: "Delhi", to: "Goa", km: 1500 }];

  return {
    seed,
    tMin: START,
    tMax: END,
    labels: { persons, orgs, locations, phones, accounts, vehicles },
    records: {
      calls,
      txns,
      firs,
      convictions,
      arrests,
      sightings,
      burnerRing: [[RAVI, DEEPAK], [IMRAN, DEEPAK], [RAVI, IMRAN]],
      burnerPhone: sharedBurner.id,
      structuringFindings,
      cycles,
      layeringAccounts: [transit],
      brokerPairs: [],
      burstEpisodes,
      travelFlags,
      muleAccounts: [deepakA.id],
      sharedShellIds: [shellA.id, shellB.id, shellC.id],
    },
    documents,
    syndicates: [{ id: "C1", name: "Menon - Sheikh - Yadav money-laundering racket", crime: "Money Laundering", home: raviHome, size: 3, color: "#5c7cfa" }],
    stations: [{ id: "C1", stations }],
    groundTruth: {
      cells: [{ id: "C1", name: "Menon - Sheikh - Yadav racket", members: [RAVI, IMRAN, DEEPAK] }],
      crews: [{ id: "C1", members: [RAVI, IMRAN, DEEPAK] }],
      bursts: burstEpisodes,
      travel: travelFlags,
    },
  };
}
