// common.js — helpers used by every page of FreelanceFlow.

// Talk to our server (JSON). Throws the server's message when something fails.
async function api(url, options = {}) {
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
// VERY IMPORTANT for safety: shows < > & " ' as text, so typed code never runs (stops XSS).
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const $ = (s, r = document) => r.querySelector(s);
const rupees = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const niceDate = (d) => new Date(d.length === 10 ? d + 'T00:00:00' : d.replace(' ', 'T') + 'Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const ago = (d) => { const s = (Date.now() - new Date(d.replace(' ', 'T') + 'Z')) / 1000; return s < 3600 ? 'just now' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
const msg = (el, text, ok = true) => { if (el) el.innerHTML = text ? `<div class="msg ${ok ? 'ok' : 'error'}" role="status">${esc(text)}</div>` : ''; };
const initials = (name) => esc(String(name).split(' ').map((w) => w[0]).slice(0, 2).join(''));
const avatar = (name, cls = '') => `<span class="avatar ${cls}" aria-hidden="true">${initials(name)}</span>`;
const param = (k) => new URLSearchParams(location.search).get(k);

// Stars for a rating: ★★★★☆ 4.2 (12)
function stars(avg, count, small = false) {
  if (!count) return `<span class="stars none${small ? ' small' : ''}">No ratings yet</span>`;
  const full = Math.round(avg);
  return `<span class="stars${small ? ' small' : ''}" aria-label="${avg} out of 5 from ${count} ratings"><b>${'★'.repeat(full)}<i>${'★'.repeat(5 - full)}</i></b> ${avg} <span class="muted">(${count})</span></span>`;
}
const skillChips = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${esc(x)}</span>`).join('');

// The top bar: shows "Log in" or the person's name, wallet and dashboard.
async function topBar() {
  const { user } = await api('/api/me');
  const right = $('#navRight');
  if (right) right.innerHTML = user
    ? `<a class="nav-link" href="/jobs.html">Find work</a><a class="nav-link" href="/dashboard.html">Dashboard</a><a class="nav-link" href="/history.html">History</a><a class="wallet" href="/dashboard.html#wallet" title="Wallet (simulated)">${rupees(user.balance)}</a>
       <span class="who"><span>${esc(user.name.split(' ')[0])}</span><em>${esc(user.role)}</em></span>${accountMenuHTML(user)}`
    : `<a class="nav-link" href="/jobs.html">Find work</a><a class="nav-link" href="/login.html#join">Join</a><a class="btn" href="/login.html">Log in</a>`;
  if (user) wireAccountMenu();
  bottomBar(user);
  return user;
}

// A project as a card (jobs list, home page).
const projectCard = (p) => `<a class="job-card" href="/job.html?id=${p.id}">
  <div class="row between"><span class="tag">${esc(p.category)}</span><span class="muted small">${ago(p.created_at)}</span></div>
  <h3>${esc(p.title)}</h3>
  <p class="clip">${esc(p.description)}</p>
  <div class="chips">${skillChips(p.skills)}</div>
  <div class="row between foot-line">
    <span class="budget">${rupees(p.budget_min)} – ${rupees(p.budget_max)}</span>
    <span class="row" style="gap:8px">${typeof avatarGroup === 'function' ? avatarGroup(p.applicants) : ''}<span class="muted small">${p.proposals} proposal${p.proposals === 1 ? '' : 's'}</span></span>
  </div>
  <div class="row client-line">${avatar(p.client_name, 'sm')}<span>${esc(p.client_name)}${p.client_city ? ' · ' + esc(p.client_city) : ''}</span>${stars(p.rating, p.reviews, true)}</div>
</a>`;

// ---------- statuses, shown the same way on every page ----------
const LABEL = {
  open: 'Open', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled',
  pending: 'Pending', submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected', accepted: 'Accepted', withdrawn: 'Withdrawn',
  unpaid: 'Unpaid', held: 'Payment held', released: 'Paid',
};
const badge = (s) => `<span class="status s-${esc(s)}">${LABEL[s] || esc(s)}</span>`;
// The steps a status goes through, with the current one lit: pending › submitted › approved / rejected
function stepper(steps, current) {
  const at = steps.findIndex((s) => (Array.isArray(s) ? s.includes(current) : s === current));
  return `<ol class="stepper" aria-label="Status: ${LABEL[current] || current}">${steps.map((s, i) => {
    const names = Array.isArray(s) ? s : [s];
    const label = names.includes(current) ? `<b>${LABEL[current]}</b>` : names.map((n) => LABEL[n]).join(' / '); // the outcome once known, else both choices
    return `<li class="${i < at ? 'done' : i === at ? 'now s-' + current : ''}">${label}</li>`;
  }).join('')}</ol>`;
}
const MILESTONE_STEPS = ['pending', 'submitted', ['approved', 'rejected']];
const PROPOSAL_STEPS = ['pending', ['accepted', 'rejected']];
const PAYMENT_STEPS = ['unpaid', 'held', 'released'];
const when = (d) => (d ? new Date(d.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const daysLeft = (d) => { const n = Math.ceil((new Date(d + 'T23:59:59') - Date.now()) / 864e5); return n < 0 ? `<span class="late">${-n} day${n === -1 ? '' : 's'} late</span>` : n === 0 ? '<span class="late">due today</span>' : `${n} day${n === 1 ? '' : 's'} left`; };

// The pages of one project, as tabs: Details · Milestones · Review · History
const projectNav = (p, here, role) => `<nav class="page-nav" aria-label="Project pages">${[
  ['details', `/job.html?id=${p.id}`, 'Project details'], ['milestones', `/milestones.html?project=${p.id}`, 'Milestone management'],
  ['review', `/review.html?project=${p.id}`, 'Review'], ['history', `/history.html#p${p.id}`, 'Project history'],
].map(([k, href, label]) => `<a href="${href}" aria-current="${k === here ? 'page' : 'false'}">${label}</a>`).join('')}<a class="report-link" href="/support.html?topic=project&project=${p.id}">Report a problem</a></nav>`;
