// app.js — the back end of FreelanceFlow: one function, handle(req, res), answers every request.
//   - on your computer it is started by server.js;  online (Vercel) by api/index.js
// Roles: client, freelancer, admin. The SERVER checks who may do what on every request.
// Money is SIMULATED: a ledger table (payments); no real payment is made.

const fs = require('node:fs');
const path = require('node:path');
const { db, ready, hashPassword, checkPassword, resetDemoData, CATEGORIES, DEMO_ADMIN } = require('./db');
const { findSession, createSession, endSession, sharedLimit, sharedGiveBack } = require('./sessions');
const { HttpError, MINUTE, HOUR, setSecurityHeaders, limit, clientIp, passwordStamp, clearedCookie, requireSameSite, readBody, cleanText, cleanId, cleanEmail, passwordProblem } = require('./security');

const PUBLIC_DIR = path.join(__dirname, 'public');
const PRIVATE_DIR = path.join(__dirname, 'private');
const DEMO_CREDIT = 100000; // every new client gets ₹1,00,000 of pretend money

// ---------- helpers ----------
const sendJSON = (res, status, data, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(data)); };
const ME_FIELDS = 'id, name, email, role, headline, bio, skills, hourly_rate, city';
const publicUser = (id) => db.get(`SELECT ${ME_FIELDS} FROM users WHERE id = ?`, id);
async function getUser(req) {
  const s = await findSession(req);
  const row = s && await db.get('SELECT password_hash FROM users WHERE id = ?', s.userId);
  if (!row || passwordStamp(row.password_hash) !== s.stamp) { if (s) await endSession(req); return null; }
  return publicUser(s.userId);
}
const need = (user, ...roles) => { if (!user) throw new HttpError(401, 'Please log in first.'); if (!roles.includes(user.role)) throw new HttpError(403, 'You are not allowed to do that.'); };
const todayIndia = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const money = (v, min = 100, max = 1000000) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Please enter a whole amount between ₹${min} and ₹${max}.`); return n; };
const cleanSkills = (v) => cleanText(v, 200).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10).join(', ');
// An optional web link: http or https only (no javascript: tricks).
function cleanLink(v) {
  const t = cleanText(v, 300);
  if (!t) return null;
  let u; try { u = new URL(t); } catch { throw new HttpError(400, 'Please give a full link starting with https://'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new HttpError(400, 'Please give a full link starting with https://');
  return u.href;
}
// Average rating of one person: { avg, count }.
const ratingOf = async (id) => { const r = await db.get('SELECT ROUND(AVG(rating), 1) AS avg, COUNT(*) AS count FROM reviews WHERE reviewee_id = ?', id); return { avg: r.avg, count: r.count }; };
const balanceOf = async (id) => (await db.get('SELECT COALESCE(SUM(amount), 0) AS b FROM payments WHERE user_id = ?', id)).b;
// SQL pieces for "this person's rating", used inside bigger queries.
// Presence (the dot on avatars): from when the person last used the site.
// available = active in the last 5 minutes, away = in the last hour, offline = longer; a freelancer
// working on a project and online shows busy.
const LAST_SEEN = (col) => `(SELECT MAX(seen) FROM sessions WHERE user_id = ${col}) AS last_seen, (SELECT COUNT(*) FROM projects z WHERE z.freelancer_id = ${col} AND z.status = 'in_progress') AS active_jobs`;
function presence(row) {
  const ago = row.last_seen ? Date.now() - row.last_seen : Infinity;
  const online = ago < 5 * MINUTE;
  row.presence = online ? (row.active_jobs > 0 ? 'busy' : 'available') : ago < HOUR ? 'away' : 'offline';
  row.live = online;
  delete row.last_seen; delete row.active_jobs;
  return row;
}
const RATING = (col) => `(SELECT ROUND(AVG(rating), 1) FROM reviews WHERE reviewee_id = ${col}) AS rating, (SELECT COUNT(*) FROM reviews WHERE reviewee_id = ${col}) AS reviews`;

async function loadProject(id) {
  const p = await db.get(`SELECT p.*, c.name AS client_name, c.headline AS client_headline, c.city AS client_city, ${RATING('p.client_id')}, ${LAST_SEEN('p.client_id')},
      f.name AS freelancer_name, (SELECT COUNT(*) FROM proposals x WHERE x.project_id = p.id) AS proposals
    FROM projects p JOIN users c ON c.id = p.client_id LEFT JOIN users f ON f.id = p.freelancer_id WHERE p.id = ?`, id);
  if (!p) throw new HttpError(404, 'Project not found.');
  return presence(p);
}
// One line in the project history (used inside db.batch, so it is saved together with the change).

// ---------- Simulated payments ----------
const txnRef = (id) => 'TXN-' + String(id).padStart(6, '0');
const PAYMENT_SELECT = `SELECT y.id, y.user_id, y.amount, y.kind, y.note, y.created_at, y.project_id, y.milestone_id, u.name AS user_name,
    p.title AS project_title, m.title AS milestone_title, m.payment_status, f.name AS freelancer_name, c.name AS client_name
  FROM payments y JOIN users u ON u.id = y.user_id LEFT JOIN projects p ON p.id = y.project_id LEFT JOIN milestones m ON m.id = y.milestone_id
  LEFT JOIN users f ON f.id = p.freelancer_id LEFT JOIN users c ON c.id = p.client_id`;
// what each row is, and where the money is now
function paymentOut(r) {
  r.ref = txnRef(r.id);
  r.type = { demo_credit: 'Demo wallet credit', escrow_hold: 'Milestone payment', release: 'Milestone payout', refund: 'Refund' }[r.kind] || r.kind;
  r.state = r.kind === 'escrow_hold' ? (r.payment_status === 'released' ? 'released' : 'held') : r.kind === 'release' ? 'received' : r.kind === 'refund' ? 'refunded' : 'credited';
  return r;
}

// ---------- Customer support ----------
const SUPPORT_TOPICS = ['account', 'payment', 'project', 'bug', 'safety', 'other'];
const SUPPORT_STATUS = ['open', 'in_progress', 'resolved'];
const ticketRef = (id) => 'FF-' + String(id).padStart(4, '0');
const ticketOut = (t) => ({ ...t, ref: ticketRef(t.id) });
const log = (projectId, userId, action, detail) => ['INSERT INTO activity (project_id, user_id, action, detail) VALUES (?, ?, ?, ?)', projectId, userId, action, detail ?? null];
const isClientOf = (user, p) => user && user.role === 'client' && p.client_id === user.id;
const isFreelancerOf = (user, p) => user && user.role === 'freelancer' && p.freelancer_id === user.id;
// Milestone dependency: milestones run in order. One opens only when every earlier milestone is approved.
// Adds locked (true/false) and unlock_after (the title of the milestone right before it) to each one.
function withLocks(list) {
  let blocked = false;
  list.forEach((m, i) => {
    m.locked = blocked;
    m.unlock_after = blocked ? list[i - 1].title : null;
    if (m.status !== 'approved') blocked = true;
  });
  return list;
}
async function milestoneFor(user, id) {
  const ms = await db.get('SELECT m.*, p.client_id, p.freelancer_id, p.status AS project_status, p.title AS project_title, f.name AS freelancer_name, c.name AS client_name FROM milestones m JOIN projects p ON p.id = m.project_id JOIN users c ON c.id = p.client_id LEFT JOIN users f ON f.id = p.freelancer_id WHERE m.id = ?', cleanId(id) || 0);
  if (!ms) throw new HttpError(404, 'Milestone not found.');
  return ms;
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const method = req.method, route = url.pathname, ip = clientIp(req), q = url.searchParams;
  limit('api|' + ip, 600, MINUTE);
  if (!['GET', 'HEAD', 'POST', 'PATCH'].includes(method)) throw new HttpError(405, 'Not allowed.', { Allow: 'GET, HEAD, POST, PATCH' });
  if (method !== 'GET' && method !== 'HEAD') requireSameSite(req);
  const user = await getUser(req);
  if (user && method !== 'GET') limit('change|' + user.id, 120, MINUTE);
  let m;

  // ----- public -----
  if (method === 'GET' && route === '/api/health') { await db.get('SELECT 1'); return sendJSON(res, 200, { ok: true, database: db.kind }); }
  if (method === 'GET' && route === '/api/me') return sendJSON(res, 200, { user: user ? { ...user, balance: await balanceOf(user.id) } : null });
  if (method === 'GET' && route === '/api/meta') return sendJSON(res, 200, { categories: CATEGORIES, demoAdmin: DEMO_ADMIN });
  if (method === 'GET' && route === '/api/stats') {
    const n = async (sql) => (await db.get(sql)).n;
    return sendJSON(res, 200, {
      open: await n("SELECT COUNT(*) n FROM projects WHERE status = 'open'"), freelancers: await n("SELECT COUNT(*) n FROM users WHERE role = 'freelancer'"),
      completed: await n("SELECT COUNT(*) n FROM projects WHERE status = 'completed'"), paid: await n("SELECT COALESCE(SUM(amount), 0) n FROM payments WHERE kind = 'release'"),
      rating: (await db.get('SELECT ROUND(AVG(rating), 1) AS r FROM reviews')).r,
    });
  }

  // Browse open projects, with search and filters.
  if (method === 'GET' && route === '/api/projects') {
    const where = ["p.status = 'open'"], args = [];
    const word = cleanText(q.get('q'), 60), cat = q.get('category'), max = Number(q.get('max')) || 0;
    if (word) { where.push('(p.title LIKE ? OR p.description LIKE ? OR p.skills LIKE ?)'); args.push(...Array(3).fill(`%${word}%`)); }
    if (cat && CATEGORIES.includes(cat)) { where.push('p.category = ?'); args.push(cat); }
    if (max > 0) { where.push('p.budget_min <= ?'); args.push(max); }
    const order = { budget: 'p.budget_max DESC', newest: 'p.created_at DESC' }[q.get('sort')] || 'p.created_at DESC';
    const rows = await db.all(`SELECT p.id, p.title, p.description, p.category, p.skills, p.budget_min, p.budget_max, p.deadline, p.created_at,
        c.id AS client_id, c.name AS client_name, c.city AS client_city, ${RATING('p.client_id')}, (SELECT COUNT(*) FROM proposals x WHERE x.project_id = p.id) AS proposals,
        (SELECT GROUP_CONCAT(u.name, '|') FROM (SELECT u.name FROM proposals x JOIN users u ON u.id = x.freelancer_id WHERE x.project_id = p.id ORDER BY x.created_at, x.id) u) AS applicants
      FROM projects p JOIN users c ON c.id = p.client_id WHERE ${where.join(' AND ')} ORDER BY ${order}`, ...args);
    rows.forEach((r) => { r.applicants = r.applicants ? r.applicants.split('|') : []; });
    return sendJSON(res, 200, { projects: rows, categories: CATEGORIES });
  }

  // Top freelancers (home page)
  if (method === 'GET' && route === '/api/freelancers') {
    return sendJSON(res, 200, { freelancers: (await db.all(`SELECT u.id, u.name, u.headline, u.city, u.skills, u.hourly_rate, ${RATING('u.id')}, ${LAST_SEEN('u.id')},
      (SELECT COUNT(*) FROM projects p WHERE p.freelancer_id = u.id AND p.status = 'completed') AS done
      FROM users u WHERE u.role = 'freelancer' ORDER BY rating IS NULL, rating DESC, done DESC`)).map(presence) });
  }

  // One project. What you see depends on who you are.
  m = /^\/api\/projects\/(\d{1,9})$/.exec(route);
  if (method === 'GET' && m) {
    const p = await loadProject(Number(m[1]));
    const owner = isClientOf(user, p), hired = isFreelancerOf(user, p), admin = user?.role === 'admin';
    if (p.status !== 'open' && !owner && !hired && !admin) { // closed projects: only the outline
      return sendJSON(res, 200, { project: { id: p.id, title: p.title, category: p.category, status: p.status, client_name: p.client_name, client_id: p.client_id }, limited: true });
    }
    const out = { project: p, role: owner ? 'client' : hired ? 'freelancer' : admin ? 'admin' : 'visitor' };
    if (owner || admin) {
      out.proposals = await db.all(`SELECT x.id, x.cover_letter, x.bid, x.days, x.status, x.created_at, x.portfolio_ids, u.id AS freelancer_id, u.name, u.headline, u.city, u.hourly_rate, ${RATING('u.id')}, ${LAST_SEEN('u.id')},
        (SELECT COUNT(*) FROM projects z WHERE z.freelancer_id = u.id AND z.status = 'completed') AS done
        FROM proposals x JOIN users u ON u.id = x.freelancer_id WHERE x.project_id = ? ORDER BY x.status = 'withdrawn', x.created_at`, p.id);
      out.proposals.forEach(presence);
      for (const x of out.proposals) {
        const ids = (x.portfolio_ids || '').split(',').map(Number).filter(Boolean);
        x.proof = ids.length ? await db.all(`SELECT id, title, description, link FROM portfolio WHERE freelancer_id = ? AND id IN (${ids.map(() => '?').join(',')})`, x.freelancer_id, ...ids) : [];
      }
    }
    if (user?.role === 'freelancer') out.myProposal = await db.get('SELECT id, cover_letter, bid, days, status, portfolio_ids FROM proposals WHERE project_id = ? AND freelancer_id = ?', p.id, user.id) || null;
    if ((owner || hired || admin) && p.status !== 'open') {
      out.milestones = await db.all('SELECT id, title, amount, due_on, status, payment_status, funded_at, submitted_at, decided_at, created_at FROM milestones WHERE project_id = ? ORDER BY id', p.id);
      withLocks(out.milestones);
      for (const ms of out.milestones) ms.deliverables = await db.all('SELECT note, link, submitted_at, decision, decided_at, feedback FROM deliverables WHERE milestone_id = ? ORDER BY id', ms.id);
      out.activity = await db.all('SELECT a.action, a.detail, a.created_at, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.project_id = ? ORDER BY a.created_at, a.id', p.id);
      out.payments = await db.all(`SELECT y.amount, y.kind, y.note, y.created_at, u.name FROM payments y JOIN users u ON u.id = y.user_id WHERE y.project_id = ? ORDER BY y.id`, p.id);
      out.reviews = await db.all('SELECT r.rating, r.comment, r.created_at, a.name AS reviewer, b.name AS reviewee, r.reviewer_id FROM reviews r JOIN users a ON a.id = r.reviewer_id JOIN users b ON b.id = r.reviewee_id WHERE r.project_id = ?', p.id);
      out.canReview = p.status === 'completed' && (owner || hired) && !out.reviews.some((r) => r.reviewer_id === user.id);
      const sum = (st) => out.milestones.filter((x) => st.includes(x.payment_status)).reduce((a, x) => a + x.amount, 0);
      out.money = { total: sum(['unpaid', 'held', 'released']), inEscrow: sum(['held']), released: sum(['released']), unpaid: sum(['unpaid']) };
      if (owner) out.balance = await balanceOf(user.id);
    }
    return sendJSON(res, 200, out);
  }

  // Public profile with ratings, reviews and portfolio.
  m = /^\/api\/users\/(\d{1,9})$/.exec(route);
  if (method === 'GET' && m) {
    const u = await db.get(`SELECT id, name, role, headline, bio, skills, hourly_rate, city, created_at, ${LAST_SEEN('id')} FROM users WHERE id = ? AND role != 'admin'`, Number(m[1]));
    if (!u) throw new HttpError(404, 'Profile not found.');
    presence(u);
    const reviews = await db.all('SELECT r.rating, r.comment, r.created_at, a.name AS reviewer, a.id AS reviewer_id, p.title AS project FROM reviews r JOIN users a ON a.id = r.reviewer_id JOIN projects p ON p.id = r.project_id WHERE r.reviewee_id = ? ORDER BY r.created_at DESC', u.id);
    const out = { user: u, rating: await ratingOf(u.id), reviews };
    if (u.role === 'freelancer') {
      out.portfolio = await db.all('SELECT id, title, description, link FROM portfolio WHERE freelancer_id = ? ORDER BY id DESC', u.id);
      out.stats = await db.get("SELECT COUNT(*) AS done, COALESCE((SELECT SUM(amount) FROM payments WHERE user_id = ? AND kind = 'release'), 0) AS earned FROM projects WHERE freelancer_id = ? AND status = 'completed'", u.id, u.id);
    } else {
      out.stats = await db.get("SELECT COUNT(*) AS posted, SUM(status IN ('in_progress', 'completed')) AS hired, COALESCE((SELECT -SUM(amount) FROM payments WHERE user_id = ? AND kind = 'escrow_hold'), 0) AS spent FROM projects WHERE client_id = ?", u.id, u.id);
      out.open = await db.all("SELECT id, title, budget_min, budget_max FROM projects WHERE client_id = ? AND status = 'open' ORDER BY created_at DESC", u.id);
    }
    return sendJSON(res, 200, out);
  }

  // ----- accounts -----
  if (method === 'POST' && route === '/api/register') {
    const body = await readBody(req);
    const name = cleanText(body.name, 60), email = cleanEmail(body.email);
    if (!name || !email) throw new HttpError(400, 'Please enter your name and a valid email.');
    if (!['client', 'freelancer'].includes(body.role)) throw new HttpError(400, 'Please choose: hire talent, or find work.');
    const problem = passwordProblem(body.password, email); if (problem) throw new HttpError(400, problem);
    await sharedLimit('register|' + ip, 10, HOUR, 'Too many new accounts from here. Please try again later.');
    const hash = await hashPassword(body.password);
    let r;
    try { r = await db.run('INSERT INTO users (name, email, password_hash, role, headline, city) VALUES (?, ?, ?, ?, ?, ?)', name, email, hash, body.role, cleanText(body.headline, 80) || null, cleanText(body.city, 40) || null); }
    catch (err) { if (/UNIQUE/i.test(err.message)) throw new HttpError(409, 'That email is already registered.'); throw err; }
    if (body.role === 'client') await db.run("INSERT INTO payments (user_id, amount, kind, note) VALUES (?, ?, 'demo_credit', 'Demo wallet credit (simulated)')", r.lastId, DEMO_CREDIT);
    return sendJSON(res, 200, { user: await publicUser(r.lastId) }, { 'Set-Cookie': await createSession(req, r.lastId, hash) });
  }
  if (method === 'POST' && route === '/api/login') {
    const body = await readBody(req);
    const email = cleanText(body.email, 100).toLowerCase(), password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    const keys = [`login|${ip}|${email}`, `login|${ip}`];
    await sharedLimit(keys[0], 8, 15 * MINUTE, 'Too many login attempts. Please wait 15 minutes.');
    await sharedLimit(keys[1], 40, 15 * MINUTE, 'Too many login attempts. Please wait 15 minutes.');
    const row = await db.get('SELECT id, password_hash FROM users WHERE email = ?', email);
    const ok = await checkPassword(password, row ? row.password_hash : 'scrypt$32768$8$3$00$' + '0'.repeat(128));
    if (!row || !ok) throw new HttpError(401, 'Wrong email or password.');
    for (const k of keys) await sharedGiveBack(k);
    return sendJSON(res, 200, { user: await publicUser(row.id) }, { 'Set-Cookie': await createSession(req, row.id, row.password_hash) });
  }
  if (method === 'POST' && route === '/api/logout') { await endSession(req); return sendJSON(res, 200, { ok: true }, { 'Set-Cookie': clearedCookie(req) }); }

  // Customer support: anyone can report a problem, signed in or not.
  if (method === 'POST' && route === '/api/support') {
    const body = await readBody(req);
    const category = SUPPORT_TOPICS.includes(body.category) ? body.category : null;
    const subject = cleanText(body.subject, 120), message = cleanText(body.message, 3000, true);
    const name = user ? user.name : cleanText(body.name, 60), email = user ? user.email : cleanEmail(body.email);
    if (!category) throw new HttpError(400, 'Please choose what the problem is about.');
    if (subject.length < 5) throw new HttpError(400, 'Please write a short subject (at least 5 characters).');
    if (message.length < 20) throw new HttpError(400, 'Please describe the problem in a little more detail (at least 20 characters).');
    if (!user && !name) throw new HttpError(400, 'Please tell us your name.');
    if (!email) throw new HttpError(400, 'Please give an email address we can reach you on.');
    let projectId = null;
    if (user && body.project_id) {
      projectId = cleanId(body.project_id);
      const p = projectId && await db.get('SELECT client_id, freelancer_id FROM projects WHERE id = ?', projectId);
      if (!p) projectId = null;                                          // unknown project: just leave it off
      else if (user.role !== 'admin' && p.client_id !== user.id && p.freelancer_id !== user.id
        && !(await db.get('SELECT 1 FROM proposals WHERE project_id = ? AND freelancer_id = ?', projectId, user.id))) projectId = null;
    }
    const page = cleanText(body.page, 200) || null;
    await sharedLimit('support|' + (user ? 'u' + user.id : clientIp(req)), 6, HOUR, 'You have sent several reports in the last hour. Please wait a little before sending another.');
    const r = await db.run('INSERT INTO support_tickets (user_id, name, email, category, subject, message, project_id, page) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      user ? user.id : null, name, email, category, subject, message, projectId, page);
    const id = r.lastId;
    return sendJSON(res, 201, { id, ref: ticketRef(id), message: `Thanks. Your report ${ticketRef(id)} has reached our support team.` });
  }

  // ----- everything below needs a login -----
  if (!user) throw new HttpError(401, 'Please log in first.');

  if (method === 'PATCH' && route === '/api/me') {
    const body = await readBody(req);
    await sharedLimit('profile|' + user.id, 30, HOUR, 'You have changed your profile many times. Please try again later.');
    const rate = user.role === 'freelancer' && body.hourly_rate !== '' && body.hourly_rate != null ? money(body.hourly_rate, 100, 20000) : null;
    await db.run('UPDATE users SET name = ?, headline = ?, bio = ?, city = ?, skills = ?, hourly_rate = ? WHERE id = ?',
      cleanText(body.name, 60) || user.name, cleanText(body.headline, 80) || null, cleanText(body.bio, 600, true) || null, cleanText(body.city, 40) || null,
      user.role === 'freelancer' ? cleanSkills(body.skills) || null : null, rate, user.id);
    return sendJSON(res, 200, { user: await publicUser(user.id) });
  }

  // Dashboard: what each role needs on one screen.
  if (method === 'GET' && route === '/api/dashboard') {
    const out = { user, balance: await balanceOf(user.id), rating: await ratingOf(user.id) };
    if (user.role === 'client') {
      out.projects = await db.all(`SELECT p.id, p.title, p.status, p.budget_min, p.budget_max, p.created_at, f.name AS freelancer_name,
        (SELECT COUNT(*) FROM proposals x WHERE x.project_id = p.id AND x.status = 'pending') AS pending,
        (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id) AS ms_total, (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.status = 'approved') AS ms_done,
        (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.status = 'submitted') AS to_review, (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.payment_status = 'unpaid' AND NOT EXISTS (SELECT 1 FROM milestones y WHERE y.project_id = x.project_id AND y.id < x.id AND y.status != 'approved')) AS to_fund, p.deadline,
        (SELECT COUNT(*) FROM reviews r WHERE r.project_id = p.id AND r.reviewer_id = p.client_id) AS reviewed
        FROM projects p LEFT JOIN users f ON f.id = p.freelancer_id WHERE p.client_id = ? ORDER BY p.status = 'completed', p.created_at DESC`, user.id);
      out.inEscrow = (await db.get("SELECT COALESCE(SUM(m.amount), 0) AS s FROM milestones m JOIN projects p ON p.id = m.project_id WHERE p.client_id = ? AND m.payment_status = 'held'", user.id)).s;
    } else if (user.role === 'freelancer') {
      out.proposals = await db.all('SELECT x.id, x.bid, x.days, x.status, x.created_at, p.id AS project_id, p.title, p.status AS project_status, c.name AS client_name FROM proposals x JOIN projects p ON p.id = x.project_id JOIN users c ON c.id = p.client_id WHERE x.freelancer_id = ? ORDER BY x.created_at DESC', user.id);
      out.projects = await db.all(`SELECT p.id, p.title, p.status, c.name AS client_name,
        (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id) AS ms_total, (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.status = 'approved') AS ms_done,
        (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.payment_status = 'held' AND x.status IN ('pending', 'rejected') AND NOT EXISTS (SELECT 1 FROM milestones y WHERE y.project_id = x.project_id AND y.id < x.id AND y.status != 'approved')) AS to_do, (SELECT COUNT(*) FROM milestones x WHERE x.project_id = p.id AND x.status = 'rejected') AS rejected, p.deadline, (SELECT MIN(due_on) FROM milestones x WHERE x.project_id = p.id AND x.status != 'approved') AS next_due,
        (SELECT COUNT(*) FROM reviews r WHERE r.project_id = p.id AND r.reviewer_id = p.freelancer_id) AS reviewed
        FROM projects p JOIN users c ON c.id = p.client_id WHERE p.freelancer_id = ? ORDER BY p.status = 'completed', p.created_at DESC`, user.id);
      out.portfolio = await db.all('SELECT id, title, description, link FROM portfolio WHERE freelancer_id = ? ORDER BY id DESC', user.id);
      out.pendingPay = (await db.get("SELECT COALESCE(SUM(m.amount), 0) AS s FROM milestones m JOIN projects p ON p.id = m.project_id WHERE p.freelancer_id = ? AND m.payment_status = 'held'", user.id)).s;
    } else {
      const n = async (sql) => (await db.get(sql)).n;
      out.platform = { users: await n("SELECT COUNT(*) n FROM users WHERE role != 'admin'"), projects: await n('SELECT COUNT(*) n FROM projects'), proposals: await n('SELECT COUNT(*) n FROM proposals'),
        escrow: await n("SELECT COALESCE(SUM(amount), 0) n FROM milestones WHERE payment_status = 'held'"), paid: await n("SELECT COALESCE(SUM(amount), 0) n FROM payments WHERE kind = 'release'"),
        reviews: await n('SELECT COUNT(*) n FROM reviews') };
      out.byCategory = await db.all('SELECT category, COUNT(*) AS n FROM projects GROUP BY category ORDER BY n DESC');
      out.lowRated = await db.all("SELECT u.id, u.name, u.role, ROUND(AVG(r.rating), 1) AS rating, COUNT(*) AS reviews FROM reviews r JOIN users u ON u.id = r.reviewee_id GROUP BY u.id HAVING AVG(r.rating) < 4 ORDER BY rating");
    }
    out.ledger = await db.all('SELECT y.amount, y.kind, y.note, y.created_at, p.title FROM payments y LEFT JOIN projects p ON p.id = y.project_id WHERE y.user_id = ? ORDER BY y.id DESC LIMIT 30', user.id);
    return sendJSON(res, 200, out);
  }

  // Client posts a project.
  if (method === 'POST' && route === '/api/projects') {
    need(user, 'client');
    const body = await readBody(req);
    const title = cleanText(body.title, 100), description = cleanText(body.description, 3000, true);
    if (!title || description.length < 20) throw new HttpError(400, 'Please give a title and describe the work (at least 20 characters).');
    if (!CATEGORIES.includes(body.category)) throw new HttpError(400, 'Please choose a category.');
    const lo = money(body.budget_min), hi = money(body.budget_max);
    if (lo > hi) throw new HttpError(400, 'The lowest budget cannot be more than the highest.');
    if (!isDate(body.deadline) || body.deadline <= todayIndia()) throw new HttpError(400, 'The deadline must be after today.');
    await sharedLimit('post|' + user.id, 20, HOUR, 'You have posted many projects. Please try again later.');
    const r = await db.run('INSERT INTO projects (client_id, title, description, category, skills, budget_min, budget_max, deadline) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', user.id, title, description, body.category, cleanSkills(body.skills) || null, lo, hi, body.deadline);
    await db.run(...log(r.lastId, user.id, 'project_posted', title));
    return sendJSON(res, 201, { id: r.lastId });
  }

  // Freelancer sends a proposal, with portfolio items as proof.
  m = /^\/api\/projects\/(\d{1,9})\/proposals$/.exec(route);
  if (method === 'POST' && m) {
    need(user, 'freelancer');
    const p = await loadProject(Number(m[1]));
    if (p.status !== 'open') throw new HttpError(400, 'This project is no longer taking proposals.');
    const body = await readBody(req);
    const letter = cleanText(body.cover_letter, 2000, true);
    if (letter.length < 20) throw new HttpError(400, 'Please write a short cover letter (at least 20 characters).');
    const bid = money(body.bid), days = Number(body.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, 'Please give the number of days (1 to 365).');
    const wanted = Array.isArray(body.portfolio_ids) ? body.portfolio_ids.map(cleanId) : [];
    if (wanted.some((x) => !x) || wanted.length > 5) throw new HttpError(400, 'Choose up to 5 of your own portfolio items.');
    const own = (await db.all('SELECT id FROM portfolio WHERE freelancer_id = ?', user.id)).map((r) => r.id);
    if (wanted.some((x) => !own.includes(x))) throw new HttpError(403, 'You can only attach your own portfolio items.');
    await sharedLimit('propose|' + user.id, 30, HOUR, 'You have sent many proposals. Please try again later.');
    try { await db.batch([['INSERT INTO proposals (project_id, freelancer_id, cover_letter, bid, days, portfolio_ids) VALUES (?, ?, ?, ?, ?, ?)', p.id, user.id, letter, bid, days, wanted.join(',') || null], log(p.id, user.id, 'proposal_sent', `Bid ₹${bid} in ${days} days`)]); }
    catch (err) { if (/UNIQUE/i.test(err.message)) throw new HttpError(409, 'You already sent a proposal for this project.'); throw err; }
    return sendJSON(res, 201, { ok: true });
  }

  // Client accepts a proposal: the project starts with one milestone for the agreed price.
  m = /^\/api\/proposals\/(\d{1,9})\/(accept|withdraw|reject)$/.exec(route);
  if (method === 'POST' && m) {
    const x = await db.get('SELECT x.*, p.client_id, p.status AS project_status FROM proposals x JOIN projects p ON p.id = x.project_id WHERE x.id = ?', Number(m[1]));
    if (!x) throw new HttpError(404, 'Proposal not found.');
    if (m[2] === 'withdraw') {
      need(user, 'freelancer');
      if (x.freelancer_id !== user.id) throw new HttpError(403, 'This is not your proposal.');
      if (x.status !== 'pending') throw new HttpError(400, 'Only a waiting proposal can be withdrawn.');
      await db.batch([["UPDATE proposals SET status = 'withdrawn', decided_at = datetime('now') WHERE id = ? AND status = 'pending'", x.id], log(x.project_id, user.id, 'proposal_withdrawn', null)]);
      return sendJSON(res, 200, { ok: true });
    }
    need(user, 'client');
    if (x.client_id !== user.id) throw new HttpError(403, 'This is not your project.');
    if (m[2] === 'reject') {
      // the owner turns down one proposal; the project stays open for the others
      if (x.project_status !== 'open' || x.status !== 'pending') throw new HttpError(400, 'Only a waiting proposal can be rejected.');
      await db.batch([
        ["UPDATE proposals SET status = 'rejected', decided_at = datetime('now') WHERE id = ? AND status = 'pending'", x.id],
        ["INSERT INTO activity (project_id, user_id, action, detail) SELECT ?, ?, 'proposal_rejected', name FROM users WHERE id = ? AND changes() = 1", x.project_id, user.id, x.freelancer_id],
      ]);
      return sendJSON(res, 200, { ok: true, message: 'Proposal rejected. The freelancer can see it.' });
    }
    if (x.project_status !== 'open' || x.status !== 'pending') throw new HttpError(400, 'This proposal can no longer be accepted.');
    // One transaction: project open → in progress, this proposal accepted, the others rejected (with the time), a first milestone.
    await db.batch([
      ["UPDATE projects SET status = 'in_progress', freelancer_id = ? WHERE id = ? AND status = 'open'", x.freelancer_id, x.project_id],
      ["INSERT INTO activity (project_id, user_id, action, detail) SELECT x.project_id, ?, 'proposal_rejected', u.name FROM proposals x JOIN users u ON u.id = x.freelancer_id WHERE x.project_id = ? AND x.status = 'pending' AND x.id != ?", user.id, x.project_id, x.id],
      ["UPDATE proposals SET status = CASE WHEN id = ? THEN 'accepted' ELSE 'rejected' END, decided_at = datetime('now') WHERE project_id = ? AND status = 'pending'", x.id, x.project_id],
      ["INSERT INTO activity (project_id, user_id, action, detail) SELECT ?, ?, 'proposal_accepted', name FROM users WHERE id = ?", x.project_id, user.id, x.freelancer_id],
      ["INSERT INTO milestones (project_id, title, amount, due_on) VALUES (?, 'Complete the project', ?, date('now', ?))", x.project_id, x.bid, `${x.days} days`],
      log(x.project_id, user.id, 'milestone_added', `Complete the project · ₹${x.bid}`),
    ]);
    return sendJSON(res, 200, { ok: true, project_id: x.project_id });
  }

  // Client splits the work into more milestones (only while nothing is funded in that part).
  m = /^\/api\/projects\/(\d{1,9})\/milestones$/.exec(route);
  if (method === 'POST' && m) {
    need(user, 'client');
    const p = await loadProject(Number(m[1]));
    if (!isClientOf(user, p)) throw new HttpError(403, 'This is not your project.');
    if (p.status !== 'in_progress') throw new HttpError(400, 'Milestones can be added only while the project is in progress.');
    const body = await readBody(req);
    const title = cleanText(body.title, 100); if (!title) throw new HttpError(400, 'Please name the milestone.');
    await sharedLimit('milestone|' + user.id, 40, HOUR, 'You have added many milestones. Please try again later.');
    const amount = money(body.amount);
    if (!isDate(body.due_on) || body.due_on < todayIndia()) throw new HttpError(400, 'The due date must be today or later.');
    await db.batch([['INSERT INTO milestones (project_id, title, amount, due_on) VALUES (?, ?, ?, ?)', p.id, title, amount, body.due_on], log(p.id, user.id, 'milestone_added', `${title} · ₹${amount}`)]);
    return sendJSON(res, 201, { ok: true });
  }

  // One milestone (the Deliverable Submission page).
  m = /^\/api\/milestones\/(\d{1,9})$/.exec(route);
  if (method === 'GET' && m) {
    const ms = await milestoneFor(user, m[1]);
    if (!(user.role === 'admin' || ms.client_id === user.id || ms.freelancer_id === user.id)) throw new HttpError(403, 'Only the client and the freelancer of this project can see it.');
    const deliverables = await db.all('SELECT note, link, submitted_at, decision, decided_at, feedback FROM deliverables WHERE milestone_id = ? ORDER BY id DESC', ms.id);
    const role = user.id === ms.client_id ? 'client' : user.id === ms.freelancer_id ? 'freelancer' : 'admin';
    const all = withLocks(await db.all('SELECT id, title, amount, due_on, status, payment_status, funded_at, submitted_at, decided_at FROM milestones WHERE project_id = ? ORDER BY id', ms.project_id));
    const me = all.find((x) => x.id === ms.id);
    ms.locked = me.locked; ms.unlock_after = me.unlock_after;
    return sendJSON(res, 200, { milestone: ms, deliverables, role, milestones: all });
  }

  // The milestone cycle. Work: pending → submitted → approved, or → rejected (and then submitted again).
  // Money (simulated): unpaid → held (client funds it) → released (on approval). Every step is one transaction
  // that also writes the time and a line in the project history.
  m = /^\/api\/milestones\/(\d{1,9})\/(fund|submit|reject|approve)$/.exec(route);
  if (method === 'POST' && m) {
    const ms = await milestoneFor(user, m[1]);
    const action = m[2];
    if (ms.project_status !== 'in_progress') throw new HttpError(400, 'This project is not in progress.');
    const clientAction = action !== 'submit';
    // Only the project owner funds, approves and rejects; only the ASSIGNED freelancer submits.
    if (clientAction ? !(user.role === 'client' && ms.client_id === user.id) : !(user.role === 'freelancer' && ms.freelancer_id === user.id)) throw new HttpError(403, clientAction ? 'Only the client who owns this project can do that.' : 'Only the freelancer hired for this project can submit work.');
    if (action === 'fund' || action === 'submit') {
      const before = await db.get("SELECT title FROM milestones WHERE project_id = ? AND id < ? AND status != 'approved' ORDER BY id DESC LIMIT 1", ms.project_id, ms.id);
      if (before) throw new HttpError(409, `This milestone unlocks after "${before.title}" is approved.`);
    }
    const body = await readBody(req);
    if (action === 'fund') {
      if (ms.payment_status !== 'unpaid') throw new HttpError(400, 'This milestone is already funded.');
      if (await balanceOf(user.id) < ms.amount) throw new HttpError(400, 'Not enough money in your wallet (simulated).');
      // The wallet is checked again inside the transaction: two quick "Fund" clicks cannot spend the same money twice.
      await db.batch([
        ["UPDATE milestones SET payment_status = 'held', funded_at = datetime('now') WHERE id = ? AND payment_status = 'unpaid' AND (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE user_id = ?) >= ?", ms.id, user.id, ms.amount],
        ["INSERT INTO payments (user_id, amount, kind, project_id, milestone_id, note) SELECT ?, ?, 'escrow_hold', ?, ?, ? WHERE changes() = 1", user.id, -ms.amount, ms.project_id, ms.id, 'Funded: ' + ms.title],
        ["INSERT INTO activity (project_id, user_id, action, detail) SELECT ?, ?, 'milestone_funded', ? WHERE changes() = 1", ms.project_id, user.id, `${ms.title} · ₹${ms.amount}`],
      ]);
      const funded = await db.get('SELECT payment_status FROM milestones WHERE id = ?', ms.id);
      if (funded.payment_status !== 'held') throw new HttpError(400, 'Not enough money in your wallet (simulated).');
      const txn = await db.get("SELECT id FROM payments WHERE milestone_id = ? AND kind = 'escrow_hold' ORDER BY id DESC LIMIT 1", ms.id);
      return sendJSON(res, 200, { ok: true, payment_id: txn ? txn.id : null, ref: txn ? txnRef(txn.id) : null, message: `₹${ms.amount} is now held (simulated) until you approve the work.` });
    }
    if (action === 'submit') {
      if (!['pending', 'rejected'].includes(ms.status)) throw new HttpError(400, ms.status === 'submitted' ? 'Already submitted: waiting for the client.' : 'This milestone is already approved.');
      if (ms.payment_status !== 'held') throw new HttpError(400, 'Wait until the client funds this milestone.');
      const note = cleanText(body.note, 2000, true); if (note.length < 5) throw new HttpError(400, 'Please describe what you are delivering.');
      await db.batch([
        ['INSERT INTO deliverables (milestone_id, note, link) VALUES (?, ?, ?)', ms.id, note, cleanLink(body.link)],
        ["UPDATE milestones SET status = 'submitted', submitted_at = datetime('now') WHERE id = ? AND status IN ('pending', 'rejected')", ms.id],
        log(ms.project_id, user.id, 'deliverable_submitted', ms.title),
      ]);
      return sendJSON(res, 200, { ok: true, message: 'Submitted. The client will review it.' });
    }
    if (ms.status !== 'submitted') throw new HttpError(400, 'There is no submitted work to review.');
    if (action === 'reject') {
      const fb = cleanText(body.feedback, 1000, true); if (fb.length < 5) throw new HttpError(400, 'Please say why, so the freelancer can fix it.');
      await db.batch([
        ["UPDATE deliverables SET decision = 'rejected', decided_at = datetime('now'), feedback = ? WHERE id = (SELECT MAX(id) FROM deliverables WHERE milestone_id = ?)", fb, ms.id],
        ["UPDATE milestones SET status = 'rejected', decided_at = datetime('now') WHERE id = ? AND status = 'submitted'", ms.id],
        log(ms.project_id, user.id, 'deliverable_rejected', `${ms.title}: ${fb}`),
      ]);
      return sendJSON(res, 200, { ok: true, message: 'Rejected. The freelancer can submit again.' });
    }
    // approve: record it, release the held money, and complete the project when every milestone is approved
    await db.batch([
      ["UPDATE deliverables SET decision = 'approved', decided_at = datetime('now') WHERE id = (SELECT MAX(id) FROM deliverables WHERE milestone_id = ?)", ms.id],
      ["UPDATE milestones SET status = 'approved', payment_status = 'released', decided_at = datetime('now') WHERE id = ? AND status = 'submitted' AND payment_status = 'held'", ms.id],
      ["INSERT INTO payments (user_id, amount, kind, project_id, milestone_id, note) SELECT ?, ?, 'release', ?, ?, ? WHERE changes() = 1", ms.freelancer_id, ms.amount, ms.project_id, ms.id, 'Released: ' + ms.title],
      log(ms.project_id, user.id, 'deliverable_approved', ms.title),
      log(ms.project_id, ms.freelancer_id, 'payment_released', `₹${ms.amount} · ${ms.title}`),
      ["UPDATE projects SET status = 'completed' WHERE id = ? AND status = 'in_progress' AND NOT EXISTS (SELECT 1 FROM milestones WHERE project_id = ? AND status != 'approved')", ms.project_id, ms.project_id],
      ["INSERT INTO activity (project_id, user_id, action, detail) SELECT id, client_id, 'project_completed', title FROM projects WHERE id = ? AND changes() = 1", ms.project_id],
    ]);
    const done = (await db.get('SELECT status FROM projects WHERE id = ?', ms.project_id)).status === 'completed';
    return sendJSON(res, 200, { ok: true, completed: done, message: done ? 'Approved and paid. The project is complete: please rate each other.' : `Approved: ₹${ms.amount} released to the freelancer (simulated).` });
  }

  // Inbox: updates for you, newest first. On a project you are part of: everything others did.
  // On a project you only sent a proposal to: only what happened to proposals.
  if (method === 'GET' && route === '/api/inbox') {
    const items = await db.all(`SELECT a.action, a.detail, a.created_at, a.project_id, p.title, u.name
      FROM activity a JOIN projects p ON p.id = a.project_id LEFT JOIN users u ON u.id = a.user_id
      WHERE (a.user_id IS NULL OR a.user_id != ?) AND (
        p.client_id = ? OR p.freelancer_id = ?
        OR (a.action IN ('proposal_accepted', 'proposal_rejected') AND EXISTS (SELECT 1 FROM proposals x WHERE x.project_id = p.id AND x.freelancer_id = ?)))
      ORDER BY a.created_at DESC, a.id DESC LIMIT 60`, user.id, user.id, user.id, user.id);
    return sendJSON(res, 200, { items });
  }

  // Simulated payments: your payment record (every money movement, with a transaction ID and running balance),
  // what you can pay next, and one receipt. The admin sees every transaction on the platform.
  if (method === 'GET' && route === '/api/payments') {
    const admin = user.role === 'admin';
    const rows = await db.all(`${PAYMENT_SELECT} ${admin ? '' : 'WHERE y.user_id = ?'} ORDER BY y.created_at, y.id`, ...(admin ? [] : [user.id]));
    let run = 0;
    for (const r of rows) { if (!admin) { run += r.amount; r.balance_after = run; } paymentOut(r); }
    rows.reverse();
    const out = { role: user.role, payments: admin ? rows.slice(0, 300) : rows, balance: admin ? null : await balanceOf(user.id) };
    const one = async (sql, ...a) => (await db.get(sql, ...a)).s;
    if (user.role === 'client') {
      out.held = await one("SELECT COALESCE(SUM(m.amount), 0) AS s FROM milestones m JOIN projects p ON p.id = m.project_id WHERE p.client_id = ? AND m.payment_status = 'held'", user.id);
      out.paidOut = await one("SELECT COALESCE(SUM(m.amount), 0) AS s FROM milestones m JOIN projects p ON p.id = m.project_id WHERE p.client_id = ? AND m.payment_status = 'released'", user.id);
      // milestones ready to pay now: unpaid, project running, and open (every earlier milestone approved)
      out.toPay = await db.all(`SELECT x.id, x.title, x.amount, x.due_on, p.id AS project_id, p.title AS project_title, f.name AS freelancer_name
        FROM milestones x JOIN projects p ON p.id = x.project_id LEFT JOIN users f ON f.id = p.freelancer_id
        WHERE p.client_id = ? AND p.status = 'in_progress' AND x.payment_status = 'unpaid'
          AND NOT EXISTS (SELECT 1 FROM milestones y WHERE y.project_id = x.project_id AND y.id < x.id AND y.status != 'approved') ORDER BY x.due_on`, user.id);
    } else if (user.role === 'freelancer') {
      out.held = await one("SELECT COALESCE(SUM(m.amount), 0) AS s FROM milestones m JOIN projects p ON p.id = m.project_id WHERE p.freelancer_id = ? AND m.payment_status = 'held'", user.id);
      out.earned = await one("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE user_id = ? AND kind = 'release'", user.id);
    } else {
      out.held = await one("SELECT COALESCE(SUM(amount), 0) AS s FROM milestones WHERE payment_status = 'held'");
      out.released = await one("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE kind = 'release'");
      out.count = await one('SELECT COUNT(*) AS s FROM payments');
    }
    return sendJSON(res, 200, out);
  }
  m = /^\/api\/payments\/(\d{1,9})$/.exec(route);
  if (method === 'GET' && m) {
    const r = await db.get(`${PAYMENT_SELECT} WHERE y.id = ?`, Number(m[1]));
    // someone else's receipt looks exactly like one that does not exist
    if (!r || (user.role !== 'admin' && r.user_id !== user.id)) throw new HttpError(404, 'Receipt not found.');
    return sendJSON(res, 200, { payment: paymentOut(r) });
  }

  // Customer support: your reports and their answers. The admin sees every report.
  if (method === 'GET' && route === '/api/support') {
    const admin = user.role === 'admin', st = SUPPORT_STATUS.includes(q.get('status')) ? q.get('status') : null;
    const rows = await db.all(`SELECT t.*, p.title AS project_title FROM support_tickets t LEFT JOIN projects p ON p.id = t.project_id
      WHERE (? = 1 OR t.user_id = ?) AND (? IS NULL OR t.status = ?) ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, t.created_at DESC, t.id DESC LIMIT 200`,
      admin ? 1 : 0, user.id, st, st);
    const counts = admin ? await db.all('SELECT status, COUNT(*) AS n FROM support_tickets GROUP BY status') : [];
    return sendJSON(res, 200, { tickets: rows.map(ticketOut), counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
  }
  m = route.match(/^\/api\/support\/(\d+)$/);
  if (method === 'PATCH' && m) {
    need(user, 'admin');
    const t = await db.get('SELECT * FROM support_tickets WHERE id = ?', cleanId(m[1]));
    if (!t) throw new HttpError(404, 'Report not found.');
    const body = await readBody(req);
    const status = SUPPORT_STATUS.includes(body.status) ? body.status : t.status;
    const reply = body.reply === undefined ? t.reply : (cleanText(body.reply, 2000, true) || null);
    if (status === 'resolved' && !reply) throw new HttpError(400, 'Please write an answer before marking the report resolved.');
    await db.run(`UPDATE support_tickets SET status = ?, reply = ?, replied_at = CASE WHEN ? IS NOT NULL AND (reply IS NULL OR reply != ?) THEN datetime('now') ELSE replied_at END, updated_at = datetime('now') WHERE id = ?`,
      status, reply, reply, reply, t.id);
    return sendJSON(res, 200, { ticket: ticketOut(await db.get('SELECT * FROM support_tickets WHERE id = ?', t.id)), message: 'Saved.' });
  }

  // Project History: every project you were part of, with its timeline.
  if (method === 'GET' && route === '/api/history') {
    const where = user.role === 'client' ? 'p.client_id = ?' : user.role === 'freelancer' ? 'p.freelancer_id = ?' : '1 = 1';
    const projects = await db.all(`SELECT p.id, p.title, p.status, p.category, p.created_at, p.deadline, c.name AS client_name, f.name AS freelancer_name,
        (SELECT COALESCE(SUM(amount), 0) FROM milestones WHERE project_id = p.id) AS total,
        (SELECT COALESCE(SUM(amount), 0) FROM milestones WHERE project_id = p.id AND payment_status = 'released') AS paid,
        (SELECT MAX(created_at) FROM activity WHERE project_id = p.id) AS last_activity
      FROM projects p JOIN users c ON c.id = p.client_id LEFT JOIN users f ON f.id = p.freelancer_id WHERE ${where} ORDER BY last_activity DESC`, ...(user.role === 'admin' ? [] : [user.id]));
    for (const p of projects) p.activity = await db.all('SELECT a.action, a.detail, a.created_at, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.project_id = ? ORDER BY a.created_at, a.id', p.id);
    return sendJSON(res, 200, { projects });
  }

  // Both sides rate each other after the project is complete.
  m = /^\/api\/projects\/(\d{1,9})\/reviews$/.exec(route);
  if (method === 'POST' && m) {
    const p = await loadProject(Number(m[1]));
    const owner = isClientOf(user, p), hired = isFreelancerOf(user, p);
    if (!owner && !hired) throw new HttpError(403, 'Only the client and the freelancer of this project can rate it.');
    if (p.status !== 'completed') throw new HttpError(400, 'You can rate once the project is complete.');
    const body = await readBody(req);
    const rating = Number(body.rating); if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Please choose 1 to 5 stars.');
    try { await db.batch([['INSERT INTO reviews (project_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)', p.id, user.id, owner ? p.freelancer_id : p.client_id, rating, cleanText(body.comment, 600, true) || null], log(p.id, user.id, 'review_posted', `${rating} stars`)]); }
    catch (err) { if (/UNIQUE/i.test(err.message)) throw new HttpError(409, 'You already rated this project.'); throw err; }
    return sendJSON(res, 201, { ok: true });
  }

  // Freelancer adds a portfolio item.
  if (method === 'POST' && route === '/api/portfolio') {
    need(user, 'freelancer');
    const body = await readBody(req);
    const title = cleanText(body.title, 100), d = cleanText(body.description, 600, true);
    if (!title || d.length < 10) throw new HttpError(400, 'Please give a title and a short description.');
    await sharedLimit('portfolio|' + user.id, 30, HOUR, 'You have added many portfolio items. Please try again later.');
    const r = await db.run('INSERT INTO portfolio (freelancer_id, title, description, link) VALUES (?, ?, ?, ?)', user.id, title, d, cleanLink(body.link));
    return sendJSON(res, 201, { id: r.lastId });
  }

  if (method === 'POST' && route === '/api/admin/reset-demo') {
    need(user, 'admin');
    await resetDemoData();
    return sendJSON(res, 200, { ok: true }, { 'Set-Cookie': clearedCookie(req) });
  }
  throw new HttpError(404, 'Unknown API route.');
}

// ---------- files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ttf': 'font/ttf' };
const siteFiles = new Map();
if (fs.existsSync(PUBLIC_DIR)) {
  for (const name of fs.readdirSync(PUBLIC_DIR, { recursive: true })) {
    const full = path.join(PUBLIC_DIR, name), address = '/' + name.split(path.sep).join('/');
    if (TYPES[path.extname(name)] && !address.includes('/.') && fs.statSync(full).isFile()) siteFiles.set(address, full);
  }
  siteFiles.set('/', path.join(PUBLIC_DIR, 'index.html'));
}
// Pages only for someone logged in.
const PRIVATE = ['/payments.html', '/inbox.html', '/dashboard.html', '/client-dashboard.html', '/freelancer-dashboard.html', '/milestones.html', '/deliverable.html', '/review.html', '/history.html'];
const PAGE_ROLE = { '/client-dashboard.html': 'client', '/freelancer-dashboard.html': 'freelancer' };
for (const page of PRIVATE) siteFiles.set(page, path.join(PRIVATE_DIR, page.slice(1)));

async function handlePage(req, res, address) {
  limit('files|' + clientIp(req), 1500, MINUTE);
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.', { Allow: 'GET, HEAD' });
  const file = siteFiles.get(address);
  if (!file) throw new HttpError(404, 'Not found.');
  const isPrivate = PRIVATE.includes(address);
  if (isPrivate) {
    const who = await getUser(req);
    if (!who || (PAGE_ROLE[address] && who.role !== PAGE_ROLE[address])) { res.writeHead(302, { Location: who ? '/dashboard.html' : '/login.html', 'Cache-Control': 'no-store' }); return res.end(); }
  }
  const data = await fs.promises.readFile(file);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Content-Length': data.length, 'Cache-Control': isPrivate ? 'no-store' : 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : data);
}

async function handle(req, res) {
  try {
    setSecurityHeaders(req, res, req.url.startsWith('/api/') ? 'data' : 'page');
    let url, address;
    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//')) throw new Error();
      url = new URL(req.url, 'http://localhost'); address = decodeURIComponent(url.pathname);
    } catch { throw new HttpError(400, 'That address is not valid.'); }
    await ready();
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return await handlePage(req, res, address);
  } catch (err) {
    const expected = err instanceof HttpError;
    if (!expected) console.error(err);
    if (res.headersSent) return res.destroy();
    const status = expected ? err.status : 500;
    if (status === 413) res.on('finish', () => req.destroy());
    return sendJSON(res, status, { error: expected ? err.message : 'Server error' }, expected ? err.headers : {});
  }
}

module.exports = { handle };
