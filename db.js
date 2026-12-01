// db.js — everything to do with the database lives here (FreelanceFlow).
// The same code works in two places:
//   - On your computer: SQLite through Node's built-in "node:sqlite", in the file data/freelanceflow.db
//   - Online (Vercel):  Turso, a hosted SQLite database, reached with Node's built-in fetch()
// Turso is used when TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are set. Both speak the same SQL,
// so the rest of the code does not care which one it talks to. Still no npm packages.
//
// Every call is "async": the code waits for the answer with "await", because the online
// database answers over the internet.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { staffPasswordProblem } = require('./security');
const { promisify } = require('node:util');

const TURSO_SET = !!(process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN);
// On Vercel without Turso there is no lasting disk: the database goes to /tmp and starts fresh after a while (fine for a quick demo).
const DATA_DIR = process.env.VERCEL && !TURSO_SET ? '/tmp/freelanceflow' : path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'freelanceflow.db');
const TURSO_URL = process.env.TURSO_DATABASE_URL;
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN;
// ONLINE: running on Vercel (or anywhere with NODE_ENV=production). Online, the sample admin password
// written in this code is NEVER accepted: the admin password comes only from the ADMIN_PASSWORD setting.
const ONLINE = !!process.env.VERCEL || process.env.NODE_ENV === 'production';

// ---------- Two ways to reach the database, with the same four functions ----------
//   all(sql, ...args)  -> every row          get(sql, ...args) -> the first row or undefined
//   run(sql, ...args)  -> { changes, lastId } batch([[sql, ...args], ...]) -> all of them or none

// 1. On your computer: a file, through node:sqlite.
function localDatabase() {
  const { DatabaseSync } = require('node:sqlite');
  // 0o700 = only the account that runs the server may open the folder (Linux and Mac).
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const file = new DatabaseSync(DB_FILE);
  try { fs.chmodSync(DB_FILE, 0o600); } catch { /* not supported here */ }
  const tidy = (row) => { for (const k in row) if (row[k] instanceof Uint8Array) row[k] = Buffer.from(row[k]); return row; };
  const one = (sql, args) => {
    const st = file.prepare(sql);
    if (st.columns().length) return { rows: st.all(...args).map(tidy) };
    const r = st.run(...args);
    return { rows: [], changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  };
  return {
    kind: 'local file',
    async all(sql, ...args) { return one(sql, args).rows; },
    async get(sql, ...args) { return one(sql, args).rows[0]; },
    async run(sql, ...args) { const r = one(sql, args); return { changes: r.changes ?? 0, lastId: r.lastId ?? 0, rows: r.rows }; },
    async batch(list) {
      // node:sqlite waits for each step, so nothing else can run in between.
      file.exec('BEGIN');
      try { const out = list.map(([sql, ...args]) => one(sql, args)); file.exec('COMMIT'); return out; }
      catch (err) { file.exec('ROLLBACK'); throw err; }
    },
    exec(sql) { file.exec(sql); },
  };
}

// 2. Online: Turso's "pipeline" web address. Each value is sent with its type.
function tursoDatabase() {
  const url = TURSO_URL.trim().replace(/^(libsql|turso|wss?):\/\//, 'https://').replace(/\/+$/, '') + '/v2/pipeline';
  // the token must only ever travel encrypted
  if (!url.startsWith('https://')) throw Object.assign(new Error('TURSO_DATABASE_URL must start with libsql:// or https://.'), { stopServer: true });
  const toValue = (v) => {
    if (v === null || v === undefined) return { type: 'null' };
    if (Buffer.isBuffer(v)) return { type: 'blob', base64: v.toString('base64') };
    if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
    if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
    return { type: 'text', value: String(v) };
  };
  const fromValue = (v) => v.type === 'integer' ? Number(v.value) : v.type === 'blob' ? Buffer.from(v.base64, 'base64') : v.type === 'null' ? null : v.value;
  const toResult = (r) => ({
    rows: r.rows.map((row) => Object.fromEntries(row.map((v, i) => [r.cols[i].name, fromValue(v)]))),
    changes: r.affected_row_count, lastId: r.last_insert_rowid ? Number(r.last_insert_rowid) : 0,
  });
  const stmt = ([sql, ...args]) => ({ sql, args: args.map(toValue) });

  async function send(requests) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TURSO_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [...requests, { type: 'close' }] }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Database answered ${res.status}`); // the details stay in our log
    const { results } = await res.json();
    const bad = results.find((r) => r.type === 'error');
    if (bad) throw new Error(bad.error.message);
    return results;
  }
  async function one(sql, args) { return toResult((await send([{ type: 'execute', stmt: stmt([sql, ...args]) }]))[0].response.result); }

  return {
    kind: 'Turso',
    async all(sql, ...args) { return (await one(sql, args)).rows; },
    async get(sql, ...args) { return (await one(sql, args)).rows[0]; },
    async run(sql, ...args) { return one(sql, args); },
    // A transaction: BEGIN, each step only if the one before worked, then COMMIT or ROLLBACK.
    async batch(list) {
      const steps = [{ stmt: { sql: 'BEGIN' } }];
      list.forEach((s, i) => steps.push({ condition: { type: 'ok', step: i }, stmt: stmt(s) }));
      const last = steps.length - 1;
      steps.push({ condition: { type: 'ok', step: last }, stmt: { sql: 'COMMIT' } });
      steps.push({ condition: { type: 'not', cond: { type: 'ok', step: last + 1 } }, stmt: { sql: 'ROLLBACK' } });
      const out = (await send([{ type: 'batch', batch: { steps } }]))[0].response.result;
      const error = out.step_errors.find(Boolean);
      if (error || !out.step_results[last + 1]) throw new Error(error ? error.message : 'The change was not saved.');
      return out.step_results.slice(1, last + 1).map(toResult);
    },
  };
}

if (process.env.VERCEL && !(TURSO_URL && TURSO_TOKEN)) {
  console.warn('No Turso settings: using a temporary database in /tmp. Data is lost when Vercel restarts. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to keep it.');
}
const db = TURSO_URL && TURSO_TOKEN ? tursoDatabase() : localDatabase();

// ---------- Password hashing ----------
// We never store a real password. We store a "salt" (random text) and a "hash"
// (a scrambled version made by scrypt). To check a login we scramble the typed
// password the same way and compare the results.
// N, r and p say how much work one scramble takes: the more work, the slower it is to guess.
// They are saved next to the hash, so they can be raised later: scrypt$N$r$p$salt$hash
const WORK = { N: 32768, r: 8, p: 3, maxmem: 96 * 1024 * 1024 };
const scrypt = promisify(crypto.scrypt); // runs in the background, so other visitors do not wait

// Stored instead of a hash: an account with no password yet. Nobody can log in to it.
const LOCKED = '!locked';

const pack = (salt, hash) => ['scrypt', WORK.N, WORK.r, WORK.p, salt, hash.toString('hex')].join('$');
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return pack(salt, await scrypt(password, salt, 64, WORK));
}

async function checkPassword(password, stored) {
  const now = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]+)\$([0-9a-f]{128})$/.exec(stored);
  if (!now) return false;
  const [work, salt, hash] = [{ N: Number(now[1]), r: Number(now[2]), p: Number(now[3]), maxmem: WORK.maxmem }, now[4], now[5]];
  const test = await scrypt(password, salt, 64, work);
  // timingSafeEqual takes the same time for every wrong password, so nothing can be learned from it.
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

// ---------- Tables ----------
const TABLES = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('client', 'freelancer', 'admin')),
    headline      TEXT,                 -- "Full-stack web developer" / "Owner, Kapoor Bakes"
    bio           TEXT,
    skills        TEXT,                 -- comma separated: "React, Node.js"
    hourly_rate   INTEGER,              -- freelancers, in rupees
    city          TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS portfolio (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    freelancer_id INTEGER NOT NULL REFERENCES users(id),
    title         TEXT NOT NULL,
    description   TEXT NOT NULL,
    link          TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS projects (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id     INTEGER NOT NULL REFERENCES users(id),
    title         TEXT NOT NULL,
    description   TEXT NOT NULL,
    category      TEXT NOT NULL,
    skills        TEXT,
    budget_min    INTEGER NOT NULL,
    budget_max    INTEGER NOT NULL,
    deadline      TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
    freelancer_id INTEGER REFERENCES users(id),
    created_at    TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS proposals (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id    INTEGER NOT NULL REFERENCES projects(id),
    freelancer_id INTEGER NOT NULL REFERENCES users(id),
    cover_letter  TEXT NOT NULL,
    bid           INTEGER NOT NULL,
    days          INTEGER NOT NULL,
    portfolio_ids TEXT,                 -- the work samples attached as proof, e.g. "3,5"
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
    decided_at    TEXT,                 -- when it was accepted or rejected
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, freelancer_id))`,
  `CREATE TABLE IF NOT EXISTS milestones (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    title      TEXT NOT NULL,
    amount     INTEGER NOT NULL,
    due_on     TEXT NOT NULL,
    -- the work:   pending → submitted → approved, or → rejected (then submitted again)
    status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'approved', 'rejected')),
    -- the money (simulated): unpaid → held (funded by the client) → released (on approval)
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'held', 'released')),
    funded_at      TEXT,
    submitted_at   TEXT,
    decided_at     TEXT,                -- when it was approved or rejected
    created_at     TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS deliverables (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    milestone_id INTEGER NOT NULL REFERENCES milestones(id),
    note         TEXT NOT NULL,
    link         TEXT,
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
    decision     TEXT CHECK (decision IN ('approved', 'rejected')),
    decided_at   TEXT,                  -- when the client approved or rejected it
    feedback     TEXT)`,                // the client's reason when rejecting
  // SIMULATED money: a ledger. A wallet's balance is the sum of its rows. No real payment happens.
  `CREATE TABLE IF NOT EXISTS payments (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id),
    amount       INTEGER NOT NULL,      -- + money in, - money out
    kind         TEXT NOT NULL CHECK (kind IN ('demo_credit', 'escrow_hold', 'release', 'refund')),
    project_id   INTEGER REFERENCES projects(id),
    milestone_id INTEGER REFERENCES milestones(id),
    note         TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES projects(id),
    reviewer_id INTEGER NOT NULL REFERENCES users(id),
    reviewee_id INTEGER NOT NULL REFERENCES users(id),
    rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, reviewer_id))`,
  // Everything that happens in a project, with the time: the Project History page reads it.
  `CREATE TABLE IF NOT EXISTS activity (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    user_id    INTEGER REFERENCES users(id),
    action     TEXT NOT NULL,          -- project_posted, proposal_sent, proposal_accepted, proposal_rejected, milestone_added, milestone_funded, deliverable_submitted, deliverable_approved, deliverable_rejected, payment_released, project_completed, review_posted
    detail     TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL, -- empty when a visitor (not signed in) reports
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    category   TEXT NOT NULL,          -- account, payment, project, bug, safety, other
    subject    TEXT NOT NULL,
    message    TEXT NOT NULL,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    page       TEXT,                   -- the page they were on, if they came from a link
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
    reply      TEXT,                   -- the support team's answer
    replied_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, stamp TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  'CREATE INDEX IF NOT EXISTS projects_by_status ON projects (status)',
  'CREATE INDEX IF NOT EXISTS proposals_by_project ON proposals (project_id)',
  'CREATE INDEX IF NOT EXISTS milestones_by_project ON milestones (project_id)',
  'CREATE INDEX IF NOT EXISTS payments_by_user ON payments (user_id)',
  'CREATE INDEX IF NOT EXISTS reviews_by_reviewee ON reviews (reviewee_id)',
  'CREATE INDEX IF NOT EXISTS activity_by_project ON activity (project_id)',
  'CREATE INDEX IF NOT EXISTS tickets_by_user ON support_tickets (user_id)',
  'CREATE INDEX IF NOT EXISTS tickets_by_status ON support_tickets (status, created_at)',
];

// ---------- Sample data (MOCK DATA, clearly fake) ----------
const DEMO = { client: 'Client@demo1', freelancer: 'Freelancer@demo1', admin: 'Admin@demo1' };
const CLIENTS = [
  ['Rhea Kapoor', 'rhea', 'Owner, Kapoor Home Bakes', 'Pune', 'I run a home bakery and sell cakes on Instagram.'],
  ['Vikram Rao', 'vikram', 'Founder, GreenCart', 'Bengaluru', 'GreenCart delivers organic groceries in Bengaluru.'],
  ['Neha Singh', 'neha', 'Coordinator, CleanStreets NGO', 'Delhi', 'We run waste awareness drives in Delhi schools.'],
];
const FREELANCERS = [
  ['Aman Verma', 'aman', 'Full-stack web developer', 'Jaipur', 'React, Node.js, SQL, HTML, CSS', 900, 'I build fast websites and web apps for small businesses.'],
  ['Priya Nair', 'priya', 'UI/UX designer', 'Kochi', 'Figma, UI design, UX research, Prototyping', 1100, 'I design clean, simple screens people enjoy using.'],
  ['Farhan Ali', 'farhan', 'Content and SEO writer', 'Lucknow', 'Copywriting, SEO, Blog writing, Hindi', 600, 'Clear writing that ranks on Google, in English and Hindi.'],
  ['Sneha Iyer', 'sneha', 'Brand and logo designer', 'Chennai', 'Logo design, Branding, Illustrator, Canva', 800, 'Logos and brand kits for small Indian brands.'],
  ['Karan Mehta', 'karan', 'Mobile app developer', 'Ahmedabad', 'Flutter, Android, Firebase, Dart', 1000, 'Android and iOS apps with Flutter.'],
];
const CATEGORIES = ['Web development', 'Design', 'Writing', 'Mobile apps', 'Marketing'];

async function seed() {
  if ((await db.get('SELECT COUNT(*) AS n FROM users')).n > 0) return;
  const u = (k) => `(SELECT id FROM users WHERE email = '${k}@flow.test')`; // fixed text, never typed by a user
  const p = (title) => `(SELECT id FROM projects WHERE title = '${title}')`;
  const m = (title) => `(SELECT id FROM milestones WHERE title = '${title}')`;
  const steps = [["INSERT INTO meta (key, value) VALUES ('seeded', datetime('now'))"]];
  steps.push(["INSERT INTO users (name, email, password_hash, role, headline) VALUES ('Platform Admin', 'admin@flow.test', ?, 'admin', 'FreelanceFlow team')", await adminHash()]);
  for (const [name, k, headline, city, bio] of CLIENTS) steps.push(["INSERT INTO users (name, email, password_hash, role, headline, city, bio) VALUES (?, ?, ?, 'client', ?, ?, ?)", name, k + '@flow.test', await hashPassword(DEMO.client), headline, city, bio]);
  for (const [name, k, headline, city, skills, rate, bio] of FREELANCERS) steps.push(["INSERT INTO users (name, email, password_hash, role, headline, city, skills, hourly_rate, bio) VALUES (?, ?, ?, 'freelancer', ?, ?, ?, ?, ?)", name, k + '@flow.test', await hashPassword(DEMO.freelancer), headline, city, skills, rate, bio]);
  const work = [
    ['aman', 'Restaurant ordering website', 'Menu, cart and WhatsApp order button for a Jaipur restaurant. Node.js and SQLite.', 'https://example.com/aman/restaurant'],
    ['aman', 'School attendance dashboard', 'Teachers mark attendance; parents see a monthly report.', 'https://example.com/aman/attendance'],
    ['priya', 'Banking app redesign', 'Simplified money transfer from 6 screens to 3. Tested with 12 users.', 'https://example.com/priya/bank'],
    ['priya', 'Clinic booking flow', 'Mobile booking flow for a dental clinic, from research to prototype.', 'https://example.com/priya/clinic'],
    ['farhan', 'Travel blog series', '20 SEO articles on hill stations; 3 reached page one on Google.', 'https://example.com/farhan/travel'],
    ['sneha', 'Chai brand identity', 'Logo, colours and packaging for a tea startup.', 'https://example.com/sneha/chai'],
    ['sneha', 'Bakery social posts', '30 Instagram post templates for a bakery.', 'https://example.com/sneha/bakery'],
    ['karan', 'Gym membership app', 'Flutter app with plans, check-in QR and reminders.', 'https://example.com/karan/gym'],
  ];
  work.forEach(([k, t, d, l]) => steps.push([`INSERT INTO portfolio (freelancer_id, title, description, link) VALUES (${u(k)}, ?, ?, ?)`, t, d, l]));
  // demo money for every client (simulated)
  CLIENTS.forEach(([, k]) => steps.push([`INSERT INTO payments (user_id, amount, kind, note, created_at) VALUES (${u(k)}, 100000, 'demo_credit', 'Demo wallet credit (simulated)', datetime('now', '-40 days'))`]));
  const day = (n) => `datetime('now', '${n} days')`;
  const projects = [
    ['rhea', 'Website for my home bakery', 'I need a simple website for Kapoor Home Bakes: menu with prices, photos, an order button that opens WhatsApp, and our address. Must look good on phones.', 'Web development', 'HTML, CSS, JavaScript', 15000, 25000, 21, 'open', null, -2],
    ['vikram', 'Logo and brand kit for GreenCart', 'We need a fresh logo, colour palette and a one-page brand guide for our organic grocery delivery brand.', 'Design', 'Logo design, Branding', 8000, 12000, 14, 'open', null, -1],
    ['neha', '10 blog articles on waste segregation', 'Ten 800-word articles in simple English for school students about segregating waste at home. SEO friendly.', 'Writing', 'Blog writing, SEO', 6000, 9000, 20, 'open', null, -3],
    ['vikram', 'Delivery tracking app for riders', 'A simple Android app for our delivery riders: list of orders, map link, mark as delivered.', 'Mobile apps', 'Flutter, Android', 30000, 45000, 30, 'open', null, -1],
    ['vikram', 'Landing page redesign', 'Redesign the GreenCart landing page to get more sign-ups. Wireframes, final design and handoff.', 'Design', 'Figma, UI design', 15000, 20000, 25, 'in_progress', 'priya', -12],
    ['rhea', 'Instagram post designs', '15 post designs for Diwali sweets.', 'Design', 'Canva', 4000, 6000, 10, 'completed', 'sneha', -35],
    ['vikram', 'Product descriptions for 50 items', 'Short, friendly descriptions for 50 organic products.', 'Writing', 'Copywriting', 5000, 7000, 10, 'completed', 'farhan', -30],
    ['neha', 'Fix the volunteer sign-up form', 'Our volunteer form does not send emails. Please fix it.', 'Web development', 'JavaScript', 2000, 4000, 7, 'completed', 'aman', -25],
  ];
  projects.forEach(([c, t, d, cat, sk, lo, hi, dl, st, f, ago]) => steps.push([`INSERT INTO projects (client_id, title, description, category, skills, budget_min, budget_max, deadline, status, freelancer_id, created_at)
    VALUES (${u(c)}, ?, ?, ?, ?, ?, ?, date('now', ?), ?, ${f ? u(f) : 'NULL'}, ${day(ago)})`, t, d, cat, sk, lo, hi, `${dl} days`, st]));
  const proposal = (proj, f, letter, bid, days, pf, st, ago) => [`INSERT INTO proposals (project_id, freelancer_id, cover_letter, bid, days, portfolio_ids, status, created_at, decided_at)
    VALUES (${p(proj)}, ${u(f)}, ?, ?, ?, (SELECT GROUP_CONCAT(id) FROM portfolio WHERE freelancer_id = ${u(f)} AND title IN (${pf.map(() => '?').join(',') || "''"})), ?, ${day(ago)}, ${st === 'pending' ? 'NULL' : day(ago + 1)})`, letter, bid, days, ...pf, st];
  steps.push(proposal('Website for my home bakery', 'aman', 'Hello Rhea! I built an ordering website for a restaurant with a WhatsApp order button, exactly what you need. I can finish in 12 days, mobile first.', 18000, 12, ['Restaurant ordering website'], 'pending', -1));
  steps.push(proposal('Website for my home bakery', 'karan', 'I can make your website and later an app too. I have built apps for small businesses.', 24000, 18, ['Gym membership app'], 'pending', -1));
  steps.push(proposal('Logo and brand kit for GreenCart', 'sneha', 'I made the identity for a chai brand with a similar fresh, natural feel. Three logo ideas, two revisions, brand guide included.', 10000, 9, ['Chai brand identity'], 'pending', 0));
  steps.push(proposal('Logo and brand kit for GreenCart', 'priya', 'I mostly design apps, but I can create a simple, modern logo that also works as an app icon.', 11500, 12, ['Banking app redesign'], 'pending', 0));
  steps.push(proposal('Landing page redesign', 'priya', 'I redesigned a banking app and cut steps in half. I will start with research on your sign-up page.', 18000, 20, ['Banking app redesign', 'Clinic booking flow'], 'accepted', -11));
  steps.push(proposal('Landing page redesign', 'sneha', 'I can design a colourful landing page.', 15000, 15, [], 'rejected', -11));
  steps.push(proposal('Instagram post designs', 'sneha', 'I designed 30 posts for another bakery.', 5000, 7, ['Bakery social posts'], 'accepted', -34));
  steps.push(proposal('Product descriptions for 50 items', 'farhan', 'Friendly product copy in English and Hindi.', 6000, 8, ['Travel blog series'], 'accepted', -29));
  steps.push(proposal('Fix the volunteer sign-up form', 'aman', 'I can fix it in a day.', 3000, 2, ['School attendance dashboard'], 'accepted', -24));
  // milestones, deliverables and simulated payments
  const ms = (proj, title, amount, due, status, pay, funded, submitted, decided) => [`INSERT INTO milestones (project_id, title, amount, due_on, status, payment_status, funded_at, submitted_at, decided_at)
    VALUES (${p(proj)}, ?, ?, date('now', ?), ?, ?, ${funded == null ? 'NULL' : day(funded)}, ${submitted == null ? 'NULL' : day(submitted)}, ${decided == null ? 'NULL' : day(decided)})`, title, amount, `${due} days`, status, pay];
  const pay = (k, amount, kind, proj, mtitle, note, ago) => [`INSERT INTO payments (user_id, amount, kind, project_id, milestone_id, note, created_at) VALUES (${u(k)}, ?, ?, ${p(proj)}, ${m(mtitle)}, ?, ${day(ago)})`, amount, kind, note];
  const del = (mtitle, note, link, ago, decision, decidedAgo) => [`INSERT INTO deliverables (milestone_id, note, link, submitted_at, decision, decided_at) VALUES (${m(mtitle)}, ?, ?, ${day(ago)}, ?, ${decidedAgo == null ? 'NULL' : day(decidedAgo)})`, note, link, decision || null];
  steps.push(ms('Landing page redesign', 'Wireframes and research', 6000, -4, 'approved', 'released', -10, -5, -4));
  steps.push(pay('vikram', -6000, 'escrow_hold', 'Landing page redesign', 'Wireframes and research', 'Funded: Wireframes and research', -10));
  steps.push(del('Wireframes and research', 'Research notes from 5 customer calls and 3 wireframe options.', 'https://example.com/priya/greencart-wireframes', -5, 'approved', -4));
  steps.push(pay('priya', 6000, 'release', 'Landing page redesign', 'Wireframes and research', 'Released: Wireframes and research', -4));
  steps.push(ms('Landing page redesign', 'High-fidelity design', 8000, 3, 'submitted', 'held', -3, 0, null));
  steps.push(pay('vikram', -8000, 'escrow_hold', 'Landing page redesign', 'High-fidelity design', 'Funded: High-fidelity design', -3));
  steps.push(del('High-fidelity design', 'Final desktop and mobile designs in Figma, with the new sign-up section.', 'https://example.com/priya/greencart-final', 0));
  steps.push(ms('Landing page redesign', 'Developer handoff', 4000, 10, 'pending', 'unpaid', null, null, null));
  for (const [proj, title, amt, f, c, note] of [['Instagram post designs', '15 Diwali posts', 5000, 'sneha', 'rhea', '15 posts in Canva, editable.'], ['Product descriptions for 50 items', '50 product descriptions', 6000, 'farhan', 'vikram', 'All 50 descriptions in a shared document.'], ['Fix the volunteer sign-up form', 'Form fix', 3000, 'aman', 'neha', 'Fixed the email settings; tested with 3 sign-ups.']]) {
    steps.push(ms(proj, title, amt, -20, 'approved', 'released', -24, -22, -21));
    steps.push(pay(c, -amt, 'escrow_hold', proj, title, 'Funded: ' + title, -24));
    steps.push(del(title, note, null, -22, 'approved', -21));
    steps.push(pay(f, amt, 'release', proj, title, 'Released: ' + title, -21));
  }
  const review = (proj, from, to, rating, comment) => [`INSERT INTO reviews (project_id, reviewer_id, reviewee_id, rating, comment, created_at) VALUES (${p(proj)}, ${u(from)}, ${u(to)}, ?, ?, ${day(-20)})`, rating, comment];
  steps.push(review('Instagram post designs', 'rhea', 'sneha', 5, 'Beautiful posts, delivered early. Our Diwali orders doubled!'));
  steps.push(review('Instagram post designs', 'sneha', 'rhea', 5, 'Clear brief and quick feedback. Paid on time.'));
  steps.push(review('Product descriptions for 50 items', 'vikram', 'farhan', 4, 'Good writing, needed one round of edits.'));
  steps.push(review('Product descriptions for 50 items', 'farhan', 'vikram', 3, 'Nice project, but the brief changed twice.'));
  steps.push(review('Fix the volunteer sign-up form', 'neha', 'aman', 5, 'Fixed in one day and explained the problem simply.'));
  steps.push(review('Fix the volunteer sign-up form', 'aman', 'neha', 4, 'Friendly client, quick approval.'));
  // two sample support tickets (MOCK DATA): one answered, one still open
  steps.push(
    [`INSERT INTO support_tickets (user_id, name, email, category, subject, message, project_id, status, reply, replied_at, created_at, updated_at)
      SELECT id, name, email, 'payment', 'Where is my held money shown?', 'I funded a milestone but my wallet went down. Is the money lost or is it held somewhere until I approve?', ${p('Landing page redesign')}, 'resolved',
      'Nothing is lost: when you fund a milestone the amount moves out of your wallet and is held for that milestone. You can see it under "Payment held" on the Milestone management page. It goes to the freelancer only when you approve the work.',
      datetime('now', '-6 days'), datetime('now', '-7 days'), datetime('now', '-6 days') FROM users WHERE email = 'vikram@flow.test'`],
    [`INSERT INTO support_tickets (user_id, name, email, category, subject, message, status, created_at, updated_at)
      SELECT id, name, email, 'bug', 'Portfolio link opens a blank page', 'When I click "Open the work" on my portfolio item on my phone, a blank page opens for a second and then closes.', 'open', datetime('now', '-1 day'), datetime('now', '-1 day') FROM users WHERE email = 'priya@flow.test'`],
  );
  steps.push(
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT id, client_id, 'project_posted', title, created_at FROM projects"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT x.project_id, x.freelancer_id, 'proposal_sent', 'Bid ₹' || x.bid || ' in ' || x.days || ' days', x.created_at FROM proposals x"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT x.project_id, p.client_id, 'proposal_' || x.status, u.name, x.decided_at FROM proposals x JOIN projects p ON p.id = x.project_id JOIN users u ON u.id = x.freelancer_id WHERE x.status IN ('accepted', 'rejected')"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT m.project_id, p.client_id, 'milestone_funded', m.title || ' · ₹' || m.amount, m.funded_at FROM milestones m JOIN projects p ON p.id = m.project_id WHERE m.funded_at IS NOT NULL"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT m.project_id, p.freelancer_id, 'deliverable_submitted', m.title, d.submitted_at FROM deliverables d JOIN milestones m ON m.id = d.milestone_id JOIN projects p ON p.id = m.project_id"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT m.project_id, p.client_id, 'deliverable_' || d.decision, m.title, d.decided_at FROM deliverables d JOIN milestones m ON m.id = d.milestone_id JOIN projects p ON p.id = m.project_id WHERE d.decision IS NOT NULL"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT y.project_id, y.user_id, 'payment_released', '₹' || y.amount || ' · ' || m.title, y.created_at FROM payments y JOIN milestones m ON m.id = y.milestone_id WHERE y.kind = 'release'"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT p.id, p.client_id, 'project_completed', p.title, (SELECT MAX(decided_at) FROM milestones WHERE project_id = p.id) FROM projects p WHERE p.status = 'completed'"],
    ["INSERT INTO activity (project_id, user_id, action, detail, created_at) SELECT r.project_id, r.reviewer_id, 'review_posted', r.rating || ' stars', r.created_at FROM reviews r"],
  );
  try { await db.batch(steps); console.log(`Database created and filled with sample (mock) data (${db.kind}).`); }
  catch (err) { if (!/UNIQUE/i.test(err.message)) throw err; }
}

// ---------- The admin account ----------
// ADMIN_PASSWORD (a setting on Vercel, never in the code) is the only admin password online.
// It must be strong. Without a good one, the admin account is LOCKED online: nobody can sign in to it.
// On your own computer, with no ADMIN_PASSWORD, the sample admin password works so you can test.
// PUBLIC_DEMO_ADMIN=1 (a Vercel setting) opens the SAMPLE admin login online too, for a public demo.
// Then anyone can sign in as admin. Remove the setting to lock it again.
const OPEN_ADMIN = (process.env.PUBLIC_DEMO_ADMIN || '').trim() === '1'; // trim: Windows can add a hidden line ending
function adminPassword() {
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!pw) return null;
  const problem = staffPasswordProblem(pw);
  if (problem) { console.error('ADMIN_PASSWORD is not used: ' + problem + ' The admin account stays locked.'); return null; }
  return pw;
}
const SAMPLE_ADMIN = !process.env.ADMIN_PASSWORD && (!ONLINE || OPEN_ADMIN); // does the sample admin password work here?
const DEMO_ADMIN = SAMPLE_ADMIN; // may the login page show the sample admin button?
if (ONLINE && SAMPLE_ADMIN) console.warn('PUBLIC_DEMO_ADMIN=1: the sample admin login is OPEN to everyone online.');
async function adminHash() {
  const pw = adminPassword();
  return pw ? hashPassword(pw) : SAMPLE_ADMIN ? hashPassword(DEMO.admin) : LOCKED;
}
// Runs at every start: makes the admin password match the setting (and ends old admin logins when it changes).
async function syncAdmin() {
  const row = await db.get("SELECT id, password_hash FROM users WHERE email = 'admin@flow.test'");
  if (!row) return;
  const pw = adminPassword();
  if (pw) { if (!(await checkPassword(pw, row.password_hash))) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(pw), row.id); }
  else if (SAMPLE_ADMIN) { if (!(await checkPassword(DEMO.admin, row.password_hash))) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(DEMO.admin), row.id); }
  else if (row.password_hash !== LOCKED) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', LOCKED, row.id);
}

async function prepare() {
  if (db.kind === 'local file') db.exec('PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 3000;');
  for (const sql of TABLES) await db.run(sql);
  await seed();
  await syncAdmin();
}
let readyPromise;
const ready = () => (readyPromise ??= prepare().catch((err) => { readyPromise = undefined; throw err; }));

async function resetDemoData() {
  await db.batch(['support_tickets', 'activity', 'reviews', 'payments', 'deliverables', 'milestones', 'proposals', 'projects', 'portfolio', 'sessions', 'limits', 'users', 'meta']
    .map((t) => [`DELETE FROM ${t}`]).concat([['DELETE FROM sqlite_sequence']]));
  await seed();
}

module.exports = { db, ready, hashPassword, checkPassword, resetDemoData, DEMO, DEMO_ADMIN, CATEGORIES, LOCKED };
