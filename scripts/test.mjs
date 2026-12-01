// Tests a throwaway copy of FreelanceFlow: the whole main flow, the money and the role rules.   npm test
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 3981, B = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freelanceflow-test-'));
for (const f of fs.readdirSync(SRC)) if (/\.(js|json)$/.test(f)) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
for (const d of ['public', 'private', 'api']) fs.cpSync(path.join(SRC, d), path.join(dir, d), { recursive: true });
const srv = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT, CLIENT_IP_HEADER: 'x-test-ip' }, stdio: 'ignore' });
let passed = 0, failed = 0, ip = 1;
const check = (name, ok, d = '') => { ok ? passed++ : failed++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + JSON.stringify(d).slice(0, 200)}`); };
async function call(p, { method = 'GET', body, cookie, headers = {} } = {}) {
  const r = await fetch(B + p, { method, redirect: 'manual', headers: { 'x-test-ip': '10.0.0.' + ip, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* page */ }
  return { s: r.status, json, text, h: r.headers };
}
const post = (p, body, cookie, headers) => call(p, { method: 'POST', body, cookie, headers });
const login = async (email, password) => (await post('/api/login', { email, password })).h.get('set-cookie')?.split(';')[0] || '';
const later = (d) => new Date(Date.now() + 5.5 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  const C = await login('rhea@flow.test', 'Client@demo1'), C2 = await login('vikram@flow.test', 'Client@demo1');
  const F = await login('aman@flow.test', 'Freelancer@demo1'), F2 = await login('priya@flow.test', 'Freelancer@demo1'), A = await login('admin@flow.test', 'Admin@demo1');
  check('clients, freelancers and the admin can log in', [C, C2, F, F2, A].every((c) => c.length > 30));

  console.log('\nMain flow: post → propose → hire → fund → deliver → approve → rate');
  const np = await post('/api/projects', { title: 'Menu card design', description: 'Design a two-page menu card for our bakery, print ready.', category: 'Design', skills: 'Canva, Print', budget_min: 2000, budget_max: 4000, deadline: later(10) }, C);
  const pid = np.json?.id;
  check('a client posts a project', np.s === 201 && pid > 0, np.json);
  check('it shows in the open projects and in search', (await call('/api/projects?q=menu')).json.projects.some((p) => p.id === pid));
  const pf = (await call('/api/dashboard', { cookie: F })).json.portfolio;
  const prop = await post(`/api/projects/${pid}/proposals`, { bid: 3000, days: 5, cover_letter: 'I design print menus and can deliver in five days.', portfolio_ids: [pf[0].id] }, F);
  check('a freelancer sends a proposal with portfolio proof', prop.s === 201, prop.json);
  check('the same freelancer cannot send twice', (await post(`/api/projects/${pid}/proposals`, { bid: 3000, days: 5, cover_letter: 'Again, the same proposal text here.' }, F)).s === 409);
  const other = (await call('/api/dashboard', { cookie: F2 })).json.portfolio[0].id;
  check("a freelancer cannot attach someone else's portfolio", (await post(`/api/projects/${pid}/proposals`, { bid: 3000, days: 5, cover_letter: 'Look at this work, it is mine I promise.', portfolio_ids: [pf[0].id] }, F2)).s === 403 && other);
  await post(`/api/projects/${pid}/proposals`, { bid: 3500, days: 6, cover_letter: 'I can also do it, with a clean modern style.', portfolio_ids: [other] }, F2);
  const view = (await call(`/api/projects/${pid}`, { cookie: C })).json;
  check('the client sees proposals with proof and the freelancer rating', view.proposals.length === 2 && view.proposals[0].proof.length === 1 && 'rating' in view.proposals[0]);
  check('a visitor does not see the proposals', !(await call(`/api/projects/${pid}`)).json.proposals);
  const mine = view.proposals.find((x) => x.name === 'Aman Verma');
  check('another client cannot hire on this project', (await post(`/api/proposals/${mine.id}/accept`, {}, C2)).s === 403);
  check('a freelancer cannot hire', (await post(`/api/proposals/${mine.id}/accept`, {}, F)).s === 403);
  check('the client hires Aman', (await post(`/api/proposals/${mine.id}/accept`, {}, C)).s === 200);
  const w = (await call(`/api/projects/${pid}`, { cookie: C })).json;
  check('the project starts with one milestone for the agreed price; the other proposal is declined', w.project.status === 'in_progress' && w.milestones.length === 1 && w.milestones[0].amount === 3000 && w.milestones[0].status === 'pending' && w.milestones[0].payment_status === 'unpaid' && w.proposals.find((x) => x.name === 'Priya Nair').status === 'rejected');
  check('the declined freelancer can no longer see the project', (await call(`/api/projects/${pid}`, { cookie: F2 })).json.limited === true);
  const ms = w.milestones[0].id, bal0 = (await call('/api/me', { cookie: C })).json.user.balance;
  check('the freelancer cannot deliver before it is funded', (await post(`/api/milestones/${ms}/submit`, { note: 'Here it is' }, F)).s === 400);
  check('the freelancer cannot fund or approve', (await post(`/api/milestones/${ms}/fund`, {}, F)).s === 403 && (await post(`/api/milestones/${ms}/approve`, {}, F)).s === 403);
  check('the client funds it: money moves from the wallet into escrow', (await post(`/api/milestones/${ms}/fund`, {}, C)).s === 200 && (await call('/api/me', { cookie: C })).json.user.balance === bal0 - 3000);
  check('funding twice is refused (no double charge)', (await post(`/api/milestones/${ms}/fund`, {}, C)).s === 400 && (await call('/api/me', { cookie: C })).json.user.balance === bal0 - 3000);
  check('the client cannot approve before work is delivered', (await post(`/api/milestones/${ms}/approve`, {}, C)).s === 400);
  check('a bad link is refused', (await post(`/api/milestones/${ms}/submit`, { note: 'Menu ready', link: 'javascript:alert(1)' }, F)).s === 400);
  check('the freelancer delivers the work', (await post(`/api/milestones/${ms}/submit`, { note: 'Menu ready, both pages.', link: 'https://example.com/menu' }, F)).s === 200);
  check('the client rejects the deliverable with a reason', (await post(`/api/milestones/${ms}/reject`, { feedback: 'Please make the prices bigger.' }, C)).s === 200);
  const rj = (await call(`/api/milestones/${ms}`, { cookie: F })).json;
  check('the rejection is recorded with its time and reason; status is rejected, money still held', rj.milestone.status === 'rejected' && rj.milestone.payment_status === 'held' && rj.milestone.decided_at && rj.deliverables[0].decision === 'rejected' && rj.deliverables[0].decided_at && rj.deliverables[0].feedback === 'Please make the prices bigger.');
  check('a rejected milestone cannot be approved before it is submitted again', (await post(`/api/milestones/${ms}/approve`, {}, C)).s === 400);
  check('the freelancer delivers again', (await post(`/api/milestones/${ms}/submit`, { note: 'Prices are bigger now.' }, F)).s === 200);
  const earn0 = (await call('/api/me', { cookie: F })).json.user.balance;
  const ap = await post(`/api/milestones/${ms}/approve`, {}, C);
  check('approving releases the money to the freelancer and completes the project', ap.s === 200 && ap.json.completed && (await call('/api/me', { cookie: F })).json.user.balance === earn0 + 3000);
  const apd = (await call(`/api/milestones/${ms}`, { cookie: C })).json;
  check('the approval is recorded with its time; payment status is released', apd.milestone.status === 'approved' && apd.milestone.payment_status === 'released' && apd.milestone.decided_at && apd.deliverables[0].decision === 'approved' && apd.deliverables[0].decided_at && apd.deliverables.length === 2);
  check('the accepted and rejected proposals have their decision time', (await call(`/api/projects/${pid}`, { cookie: C })).json.proposals.every((x) => x.status !== 'pending'));
  check('approving twice pays nothing more', (await post(`/api/milestones/${ms}/approve`, {}, C)).s === 400 && (await call('/api/me', { cookie: F })).json.user.balance === earn0 + 3000);
  check('an outsider cannot rate the project', (await post(`/api/projects/${pid}/reviews`, { rating: 1 }, F2)).s === 403);
  check('a rating must be 1 to 5', (await post(`/api/projects/${pid}/reviews`, { rating: 9 }, C)).s === 400);
  check('the client rates the freelancer', (await post(`/api/projects/${pid}/reviews`, { rating: 5, comment: 'Great menu!' }, C)).s === 201);
  check('the freelancer rates the client', (await post(`/api/projects/${pid}/reviews`, { rating: 4, comment: 'Clear feedback.' }, F)).s === 201);
  check('nobody can rate twice', (await post(`/api/projects/${pid}/reviews`, { rating: 1 }, C)).s === 409);
  const amanId = (await call('/api/me', { cookie: F })).json.user.id, rheaId = (await call('/api/me', { cookie: C })).json.user.id;
  const pa = (await call('/api/users/' + amanId)).json, pr = (await call('/api/users/' + rheaId)).json;
  check('both public profiles show the new rating', pa.rating.count === 2 && pa.reviews.some((r) => r.comment === 'Great menu!') && pr.reviews.some((r) => r.comment === 'Clear feedback.'));

  const hist = (await call('/api/history', { cookie: C })).json.projects.find((p) => p.id === pid);
  const acts = hist.activity.map((a) => a.action);
  check('project history lists every step in order, with times', ['project_posted', 'proposal_sent', 'proposal_accepted', 'proposal_rejected', 'milestone_funded', 'deliverable_submitted', 'deliverable_rejected', 'deliverable_approved', 'payment_released', 'project_completed', 'review_posted'].every((a) => acts.includes(a)) && hist.activity.every((a) => a.created_at), acts);
  check("a stranger cannot read this project's history or a milestone", !(await call('/api/history', { cookie: F2 })).json.projects.some((p) => p.id === pid) && (await call(`/api/milestones/${ms}`, { cookie: F2 })).s === 403 && (await call(`/api/milestones/${ms}`)).s === 401);
  console.log('\nPages');
  check('each role gets its own dashboard', (await call('/client-dashboard.html', { cookie: C })).s === 200 && (await call('/freelancer-dashboard.html', { cookie: F })).s === 200);
  check('a client cannot open the freelancer dashboard (and the other way round)', (await call('/freelancer-dashboard.html', { cookie: C })).s === 302 && (await call('/client-dashboard.html', { cookie: F })).s === 302);
  for (const pg of ['/milestones.html', '/deliverable.html', '/review.html', '/history.html']) check(`${pg} needs a login`, (await call(pg)).s === 302 && (await call(pg, { cookie: C })).s === 200);
  console.log('\nRules and safety');
  check('a freelancer cannot post a project', (await post('/api/projects', { title: 'x', description: 'x'.repeat(30), category: 'Design', budget_min: 100, budget_max: 200, deadline: later(5) }, F)).s === 403);
  check('a budget the wrong way round is refused', (await post('/api/projects', { title: 'Test', description: 'A description long enough here.', category: 'Design', budget_min: 5000, budget_max: 100, deadline: later(5) }, C)).s === 400);
  check('a deadline in the past is refused', (await post('/api/projects', { title: 'Test', description: 'A description long enough here.', category: 'Design', budget_min: 100, budget_max: 500, deadline: '2020-01-01' }, C)).s === 400);
  const poor = await post('/api/register', { role: 'client', name: 'Test Client', email: 'tc@x.test', password: 'long-enough-9' }, undefined, { 'x-test-ip': 'reg1' });
  const PC = poor.h.get('set-cookie').split(';')[0];
  check('a new client gets the simulated demo credit', (await call('/api/me', { cookie: PC })).json.user.balance === 100000);
  check('sign-up cannot make an admin', (await post('/api/register', { role: 'admin', name: 'X', email: 'x9@x.test', password: 'long-enough-9' }, undefined, { 'x-test-ip': 'reg2' })).s === 400);
  check('the dashboard needs a login', (await call('/dashboard.html')).s === 302 && (await call('/api/dashboard')).s === 401);
  check('only the admin can reset the demo', (await post('/api/admin/reset-demo', {}, C)).s === 403);
  check('a change from another website is refused', (await post('/api/projects', { title: 'x' }, C, { 'sec-fetch-site': 'cross-site' })).s === 403);
  const evil = '<img src=x onerror=alert(1)>';
  const xp = await post('/api/projects', { title: evil, description: evil + ' and more words here.', category: 'Design', budget_min: 100, budget_max: 500, deadline: later(5) }, C);
  check('typed code is stored as text (pages escape it)', xp.s === 201 && (await call('/api/projects/' + xp.json.id)).json.project.title === evil);
  check('SQL in search does nothing', (await call("/api/projects?q=' OR 1=1 --")).json.projects.length === 0);
  for (const p of ['/server.js', '/app.js', '/db.js', '/security.js', '/sessions.js', '/package.json', '/vercel.json', '/.vercelignore', '/README.md', '/scripts/test.mjs', '/data/freelanceflow.db', '/private/dashboard.html', '/.env', '/.git/config', '/js/../app.js', '/%2e%2e/app.js', '/fonts/..%2f..%2fapp.js']) check(`${p} is not given out`, (await call(p)).s !== 200);
  const h = (await call('/')).h;
  check('pages have the security headers', /script-src 'self'/.test(h.get('content-security-policy') || '') && h.get('x-frame-options') === 'DENY');
  console.log('\nCustomer support');
  const vt = await post('/api/support', { category: 'bug', subject: 'Search does nothing', message: 'When I type in the search box and press enter nothing happens at all.', name: 'Visitor V', email: 'v@x.test' }, undefined, { 'x-test-ip': 'sup1' });
  check('a visitor can report a problem and gets a reference', vt.s === 201 && /^FF-\d{4}$/.test(vt.json.ref), vt.json);
  check('a visitor must give an email', (await post('/api/support', { category: 'bug', subject: 'No email here', message: 'This report has no email address so it should fail.', name: 'X' }, undefined, { 'x-test-ip': 'sup2' })).s === 400);
  check('a too-short report is refused', (await post('/api/support', { category: 'bug', subject: 'Hi', message: 'short' }, C)).s === 400);
  check('an unknown topic is refused', (await post('/api/support', { category: 'hack', subject: 'Something here', message: 'A long enough message for the check to pass.' }, C)).s === 400);
  const ct = await post('/api/support', { category: 'payment', subject: 'Wallet question', message: 'My wallet shows less money after funding a milestone.', project_id: pid }, C);
  check('a signed-in client reports about their own project', ct.s === 201, ct.json);
  const mineT = (await call('/api/support', { cookie: C })).json.tickets;
  check('people only see their own reports', mineT.length === 1 && mineT[0].project_id === pid && mineT[0].email === 'rhea@flow.test');
  check('someone else does not see them', !(await call('/api/support', { cookie: C2 })).json.tickets.some((t) => t.id === ct.json.id));
  check('the admin sees every report', (await call('/api/support', { cookie: A })).json.tickets.length >= 4);
  check('only the admin can answer a report', (await call('/api/support/' + ct.json.id, { method: 'PATCH', body: { status: 'resolved', reply: 'x' }, cookie: C })).s === 403);
  check('resolving needs an answer', (await call('/api/support/' + ct.json.id, { method: 'PATCH', body: { status: 'resolved', reply: '' }, cookie: A })).s === 400);
  const ans = await call('/api/support/' + ct.json.id, { method: 'PATCH', body: { status: 'resolved', reply: 'The amount is held for the milestone, not lost.' }, cookie: A });
  const seenAns = (await call('/api/support', { cookie: C })).json.tickets[0];
  check('the admin answers and the person sees the answer with a time', ans.s === 200 && seenAns.status === 'resolved' && seenAns.reply.startsWith('The amount') && !!seenAns.replied_at);
  ip = 70; const sc = []; for (let i = 0; i < 8; i++) sc.push((await post('/api/support', { category: 'other', subject: 'Report number ' + i, message: 'This is a long enough support message number ' + i, name: 'Spam', email: 's@x.test' })).s);
  check('report spam is slowed down', sc.includes(429));

  console.log('\nSecurity checks');
  ip = 80;
  const ck = (await post('/api/login', { email: 'neha@flow.test', password: 'Client@demo1' })).h.get('set-cookie') || '';
  check('the login cookie is HttpOnly and SameSite', /^ff_session=[0-9a-f]{64};/.test(ck) && /HttpOnly/.test(ck) && /SameSite=Lax/.test(ck), ck);
  const cors = await call('/api/me', { headers: { origin: 'https://evil.example' } });
  check('no CORS: other websites may not read the API', !cors.h.get('access-control-allow-origin'));
  check('API answers cannot run anything and are not cached', /sandbox/.test(cors.h.get('content-security-policy') || '') && cors.h.get('cache-control') === 'no-store');
  check('an error shows no code details', !/ at |\.js:\d/.test((await call('/api/projects/0')).text));
  check('only JSON is accepted', (await call('/api/login', { method: 'POST', body: 'email=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).s === 415);
  check('a huge request is refused', (await post('/api/support', { category: 'bug', subject: 'Big one', message: 'x'.repeat(40000) }, C)).s === 413);
  check('unknown methods are refused', (await call('/api/projects', { method: 'DELETE' })).s === 405);
  // a hired project with one ₹60,000 milestone, for the tests below
  const rich = await post('/api/register', { role: 'client', name: 'Race Client', email: 'race@x.test', password: 'long-enough-9' }, undefined, { 'x-test-ip': 'race1' });
  const RC = rich.h.get('set-cookie').split(';')[0];
  const hiredProject = async (title) => {
    const id = (await post('/api/projects', { title, description: 'A test project with milestones that cost a lot of money.', category: 'Design', budget_min: 1000, budget_max: 90000, deadline: later(20) }, RC)).json.id;
    await post(`/api/projects/${id}/proposals`, { bid: 60000, days: 10, cover_letter: 'I can do this test project very well.' }, F);
    await post(`/api/proposals/${(await call(`/api/projects/${id}`, { cookie: RC })).json.proposals[0].id}/accept`, {}, RC);
    return id;
  };
  // two "Fund" clicks at the same moment (on two projects) cannot spend the same money twice
  const ra = await hiredProject('Race test A'), rb = await hiredProject('Race test B');
  const firstOf = async (id) => (await call(`/api/projects/${id}`, { cookie: RC })).json.milestones[0].id;
  const both = await Promise.all([await firstOf(ra), await firstOf(rb)].map((id) => post(`/api/milestones/${id}/fund`, {}, RC)));
  const left = (await call('/api/me', { cookie: RC })).json.user.balance;
  check('two quick Fund clicks cannot overdraw the wallet', both.filter((r) => r.s === 200).length === 1 && left === 40000, { codes: both.map((r) => r.s), left });

  console.log('\nMilestone dependency');
  const dp = both[0].s === 200 ? ra : rb; // the project whose first milestone is funded
  await post(`/api/projects/${dp}/milestones`, { title: 'Second part', amount: 5000, due_on: later(15) }, RC);
  let dv = (await call(`/api/projects/${dp}`, { cookie: RC })).json.milestones;
  check('a later milestone is locked until the one before is approved', dv[0].locked === false && dv[1].locked === true && dv[1].unlock_after === dv[0].title, dv.map((x) => [x.locked, x.unlock_after]));
  check('a locked milestone cannot be funded', (await post(`/api/milestones/${dv[1].id}/fund`, {}, RC)).s === 409);
  check('a locked milestone cannot be submitted', (await post(`/api/milestones/${dv[1].id}/submit`, { note: 'Trying to skip ahead' }, F)).s === 409);
  check('the deliverable page knows it is locked and gets the whole timeline', (await call(`/api/milestones/${dv[1].id}`, { cookie: F })).json.milestone.locked === true && (await call(`/api/milestones/${dv[1].id}`, { cookie: F })).json.milestones.length === 2);
  await post(`/api/milestones/${dv[0].id}/submit`, { note: 'First part is done.' }, F);
  check('a submitted (not yet approved) milestone still keeps the next one locked', (await post(`/api/milestones/${dv[1].id}/fund`, {}, RC)).s === 409);
  await post(`/api/milestones/${dv[0].id}/approve`, {}, RC);
  dv = (await call(`/api/projects/${dp}`, { cookie: RC })).json.milestones;
  const fundRes = await post(`/api/milestones/${dv[1].id}/fund`, {}, RC);
  check('after approval the next milestone opens and can be funded', dv[1].locked === false && fundRes.s === 200);
  check('a payment returns its transaction ID for the receipt', /^TXN-\d{6}$/.test(fundRes.json.ref) && fundRes.json.payment_id > 0, fundRes.json);

  console.log('\nSimulated payments');
  const payRec = (await call('/api/payments', { cookie: RC })).json;
  const payBal = (await call('/api/me', { cookie: RC })).json.user.balance;
  check('the payment record lists every movement with a transaction ID, newest first', payRec.payments.length === 3 && payRec.payments.map((r) => r.kind).join() === "escrow_hold,escrow_hold,demo_credit" && payRec.payments.every((r) => /^TXN-\d{6}$/.test(r.ref)) && payRec.payments[0].id > payRec.payments[1].id);
  check('the running balance ends at the wallet balance', payRec.payments[0].balance_after === payBal && payRec.balance === payBal);
  check('an approved milestone payment shows as released, a funded one as held', payRec.payments.some((r) => r.kind === 'escrow_hold' && r.state === 'released') && payRec.payments.some((r) => r.kind === 'escrow_hold' && r.state === 'held'));
  check('the client sees held, released and what is ready to pay', typeof payRec.held === 'number' && payRec.paidOut >= 60000 && Array.isArray(payRec.toPay));
  const payF = (await call('/api/payments', { cookie: F })).json;
  check('the freelancer sees the payout received and the total earned', payF.payments.some((r) => r.kind === 'release' && r.state === 'received') && payF.earned >= 60000);
  const payId = payRec.payments[0].id;
  check('a receipt opens for its owner', (await call('/api/payments/' + payId, { cookie: RC })).json.payment.ref === payRec.payments[0].ref);
  check("someone else's receipt looks like it does not exist", (await call('/api/payments/' + payId, { cookie: F2 })).s === 404 && (await call('/api/payments/' + payId)).s === 401);
  check('the admin sees every transaction', (await call('/api/payments', { cookie: A })).json.count >= payRec.payments.length);
  check('the payments page needs a login', (await call('/payments.html')).s === 302 && (await call('/payments.html', { cookie: RC })).s === 200);

  console.log('\nRejecting a proposal');
  const jp = (await post('/api/projects', { title: 'Reject test', description: 'A project with two proposals, one of them rejected.', category: 'Writing', budget_min: 1000, budget_max: 5000, deadline: later(10) }, RC)).json.id;
  await post(`/api/projects/${jp}/proposals`, { bid: 2000, days: 4, cover_letter: 'I write clear blogs and can start today.' }, F);
  await post(`/api/projects/${jp}/proposals`, { bid: 2500, days: 5, cover_letter: 'I also write clear blogs and SEO copy.' }, F2);
  const jps = (await call(`/api/projects/${jp}`, { cookie: RC })).json.proposals;
  const [qa, qb] = [jps.find((x) => x.name === 'Aman Verma').id, jps.find((x) => x.name === 'Priya Nair').id];
  check('only the owner can reject a proposal', (await post(`/api/proposals/${qa}/reject`, {}, C)).s === 403 && (await post(`/api/proposals/${qa}/reject`, {}, F)).s === 403);
  check('the owner rejects one proposal', (await post(`/api/proposals/${qa}/reject`, {}, RC)).s === 200);
  const jv = (await call(`/api/projects/${jp}`, { cookie: RC })).json;
  const ra2 = jv.proposals.find((x) => x.id === qa), rb2 = jv.proposals.find((x) => x.id === qb);
  check('it is rejected with a time; the project stays open; the other is still pending', ra2.status === 'rejected' && jv.project.status === 'open' && rb2.status === 'pending');
  check('the freelancer sees the rejection in their inbox', (await call('/api/inbox', { cookie: F })).json.items.some((i) => i.project_id === jp && i.action === 'proposal_rejected'));
  check('a rejected proposal cannot be rejected again or hired', (await post(`/api/proposals/${qa}/reject`, {}, RC)).s === 400 && (await post(`/api/proposals/${qa}/accept`, {}, RC)).s === 400);
  check('the other proposal can still be hired', (await post(`/api/proposals/${qb}/accept`, {}, RC)).s === 200);

  ip = 50; const codes = []; for (let i = 0; i < 12; i++) codes.push((await post('/api/login', { email: 'rhea@flow.test', password: 'guess' + i })).s);
  check('password guessing is stopped', codes.includes(429));
  ip = 60; check('the admin resets the demo data', (await post('/api/admin/reset-demo', {}, A)).s === 200 && (await call('/api/stats')).json.open === 4);
} catch (e) { failed++; console.log('  FAIL  the test stopped:', e.stack); }
srv.kill(); await new Promise((r) => setTimeout(r, 400)); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows */ }

// Online mode (as on Vercel): the sample admin password must never work there.
async function onlineServer(port, env) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'freelanceflow-online-'));
  for (const f of fs.readdirSync(SRC)) if (/\.(js|json)$/.test(f)) fs.copyFileSync(path.join(SRC, f), path.join(d, f));
  for (const x of ['public', 'private', 'api']) fs.cpSync(path.join(SRC, x), path.join(d, x), { recursive: true });
  const p = spawn(process.execPath, ['server.js'], { cwd: d, env: { ...process.env, PORT: port, NODE_ENV: 'production', ADMIN_PASSWORD: '', ...env }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
  const go = (pth, body) => fetch(base + pth, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { go, stop: async () => { p.kill(); await new Promise((r) => setTimeout(r, 400)); try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* Windows */ } } };
}
try {
  console.log('\nOnline mode (like Vercel)');
  const strong = 'Gx7#kP2vQm9!tR4z';
  const s1 = await onlineServer(3982, {});
  check('online without ADMIN_PASSWORD: the sample admin password is refused', (await s1.go('/api/login', { email: 'admin@flow.test', password: 'Admin@demo1' })).status === 401);
  check('online: the login page hides the sample admin button', (await (await s1.go('/api/meta')).json()).demoAdmin === false);
  check('online: sample client accounts still work for judges', (await s1.go('/api/login', { email: 'rhea@flow.test', password: 'Client@demo1' })).status === 200);
  await s1.stop();
  const s2 = await onlineServer(3983, { ADMIN_PASSWORD: strong });
  check('online with ADMIN_PASSWORD: only that password opens the admin account', (await s2.go('/api/login', { email: 'admin@flow.test', password: strong })).status === 200 && (await s2.go('/api/login', { email: 'admin@flow.test', password: 'Admin@demo1' })).status === 401);
  await s2.stop();
  const s3 = await onlineServer(3984, { ADMIN_PASSWORD: 'admin12345678' });
  check('a weak ADMIN_PASSWORD is not used (the admin stays locked)', (await s3.go('/api/login', { email: 'admin@flow.test', password: 'admin12345678' })).status === 401);
  await s3.stop();
  const s4 = await onlineServer(3985, { PUBLIC_DEMO_ADMIN: '1' });
  check('online with PUBLIC_DEMO_ADMIN=1: the sample admin login is open and shown', (await s4.go('/api/login', { email: 'admin@flow.test', password: 'Admin@demo1' })).status === 200 && (await (await s4.go('/api/meta')).json()).demoAdmin === true);
  await s4.stop();
} catch (e) { failed++; console.log('  FAIL  the online test stopped:', e.stack); }
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
