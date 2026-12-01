// dashboard.js — the Client Dashboard, the Freelancer Dashboard and the admin page.
// /dashboard.html sends each person to the dashboard of their role.
const bar = (done, total) => `<span class="progress" title="${done} of ${total} milestones approved"><i style="width:${total ? (done / total) * 100 : 0}%"></i></span>`;
let D;

const views = {
  // ----- Client Dashboard -----
  projects: () => D.projects.length ? D.projects.map((p) => `<a class="list-row" href="/job.html?id=${p.id}"><span>
      <h3>${esc(p.title)}</h3>
      <span class="row">${badge(p.status)}<span class="muted small">${rupees(p.budget_min)} – ${rupees(p.budget_max)} · deadline ${niceDate(p.deadline)}</span>
      ${p.freelancer_name ? `<span class="muted small">· ${esc(p.freelancer_name)}</span>` : ''}</span>
      <span class="row" style="margin-top:6px">${p.pending ? `<span class="alert-dot">${p.pending} new proposal${p.pending === 1 ? '' : 's'}</span>` : ''}
      ${p.to_review ? `<span class="alert-dot">${p.to_review} deliverable${p.to_review === 1 ? '' : 's'} to review</span>` : ''}${p.status === 'in_progress' && p.to_fund ? `<span class="alert-dot">${p.to_fund} milestone${p.to_fund === 1 ? '' : 's'} to fund</span>` : ''}
      ${p.status === 'completed' && !p.reviewed ? '<span class="alert-dot">Rate your freelancer</span>' : ''}</span></span>
      <span class="row">${p.ms_total ? `${bar(p.ms_done, p.ms_total)}<span class="muted small">${p.ms_done}/${p.ms_total} milestones</span>` : ''}<span class="btn small">Open</span></span></a>`).join('')
    : '<div class="empty">No projects yet. <a href="#post">Publish your first project</a>.</div>',
  post: () => `<div class="panel" style="max-width:860px"><h2>Publish a project</h2><form id="postForm" class="form">
      <label>Title<input id="pTitle" maxlength="100" required placeholder="e.g. Website for my bakery"></label>
      <label>Describe the work<textarea id="pDesc" rows="6" maxlength="3000" required placeholder="What you need, for whom, and what 'done' looks like"></textarea></label>
      <div class="filters-bar" style="grid-template-columns:1fr 1fr;margin:0"><label>Category<select id="pCat">${D.categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
      <label>Skills (comma separated)<input id="pSkills" maxlength="200" placeholder="e.g. HTML, CSS"></label></div>
      <div class="filters-bar" style="grid-template-columns:1fr 1fr 1fr;margin:0"><label>Budget from (₹)<input id="pMin" type="number" min="100" step="100" required></label>
      <label>Budget up to (₹)<input id="pMax" type="number" min="100" step="100" required></label><label>Deadline<input id="pDeadline" type="date" required></label></div>
      <button class="btn big">Publish project</button><div id="postMsg"></div></form></div>`,
  // ----- Freelancer Dashboard -----
  work: () => D.projects.length ? D.projects.map((p) => `<a class="list-row" href="/job.html?id=${p.id}"><span><h3>${esc(p.title)}</h3>
      <span class="row">${badge(p.status)}<span class="muted small">for ${esc(p.client_name)}${p.next_due ? ' · next milestone due ' + niceDate(p.next_due) + ' (' + daysLeft(p.next_due) + ')' : ''}</span></span>
      <span class="row" style="margin-top:6px">${p.to_do ? `<span class="alert-dot">${p.to_do} milestone${p.to_do === 1 ? '' : 's'} to submit</span>` : ''}${p.rejected ? `<span class="alert-dot">${p.rejected} rejected: resubmit</span>` : ''}
      ${p.status === 'completed' && !p.reviewed ? '<span class="alert-dot">Rate your client</span>' : ''}</span></span>
      <span class="row">${bar(p.ms_done, p.ms_total)}<span class="muted small">${p.ms_done}/${p.ms_total}</span><span class="btn small">Open</span></span></a>`).join('')
    : '<div class="empty">No active work yet. <a href="/jobs.html">Browse projects</a> and send a proposal.</div>',
  proposals: () => D.proposals.length ? D.proposals.map((x) => `<a class="list-row" href="/job.html?id=${x.project_id}"><span><h3>${esc(x.title)}</h3>
      <span class="muted small">${rupees(x.bid)} · ${x.days} days · client ${esc(x.client_name)} · sent ${ago(x.created_at)}</span>
      ${badge(x.status)}</span><span class="btn small">View</span></a>`).join('')
    : '<div class="empty">No proposals yet. <a href="/jobs.html">Browse open projects</a>.</div>',
  portfolio: () => `<div class="split"><div><div class="job-grid">${D.portfolio.map((w) => `<div class="job-card"><span class="tag">Work sample</span><h3>${esc(w.title)}</h3><p>${esc(w.description)}</p>${w.link ? `<a href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">Open →</a>` : ''}</div>`).join('') || '<div class="empty">Add work samples: clients see them as proof in your proposals.</div>'}</div></div>
    <aside class="panel"><h2>Add a work sample</h2><form id="pfForm" class="form"><label>Title<input id="wTitle" maxlength="100" required></label><label>What you did<textarea id="wDesc" rows="4" maxlength="600" required></textarea></label>
      <label>Link (optional)<input id="wLink" type="url" placeholder="https://"></label><button class="btn">Add to portfolio</button><div id="wMsg"></div></form></aside></div>`,
  // ----- both -----
  profile: () => `<div class="panel" style="max-width:860px"><h2>My profile</h2><p class="muted">Shown on your <a href="/profile.html?id=${D.user.id}">public profile</a>.</p><form id="meForm" class="form">
      <label>Name<input id="mName" maxlength="60" value="${esc(D.user.name)}" required></label><label>Headline<input id="mHead" maxlength="80" value="${esc(D.user.headline || '')}"></label>
      <label>City<input id="mCity" maxlength="40" value="${esc(D.user.city || '')}"></label><label>About<textarea id="mBio" rows="4" maxlength="600">${esc(D.user.bio || '')}</textarea></label>
      ${D.user.role === 'freelancer' ? `<label>Skills (comma separated)<input id="mSkills" maxlength="200" value="${esc(D.user.skills || '')}"></label><label>Rate per hour (₹)<input id="mRate" type="number" min="100" step="50" value="${D.user.hourly_rate || ''}"></label>` : ''}
      <button class="btn">Save profile</button><div id="meMsg"></div></form></div>`,
  wallet: () => `<div class="panel"><div class="row between"><h2>Wallet <span class="muted small">pretend money · no real payments</span></h2><a class="btn small" href="/payments.html">Full payment record</a></div><div class="money-bar" style="margin-bottom:16px"><div><b>${rupees(D.balance)}</b><span>Balance</span></div>
      <div><b>${rupees(D.inEscrow ?? D.pendingPay ?? 0)}</b><span>${D.user.role === 'client' ? 'Held for your milestones' : 'Held for you, paid on approval'}</span></div><div><b>${D.ledger.length}</b><span>Movements</span></div></div>
      <table class="ledger"><thead><tr><th>Date</th><th>What</th><th style="text-align:right">Amount</th></tr></thead><tbody>${D.ledger.map((y) => `<tr><td>${when(y.created_at)}</td><td>${esc(y.note)}${y.title ? `<br><span class="muted small">${esc(y.title)}</span>` : ''}</td><td class="amt ${y.amount > 0 ? 'plus' : 'minus'}">${y.amount > 0 ? '+' : '−'}${rupees(Math.abs(y.amount))}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No movements yet.</td></tr>'}</tbody></table></div>`,
  // ----- admin -----
  platform: () => `<div class="kpis">${[['Users', D.platform.users], ['Projects', D.platform.projects], ['Proposals', D.platform.proposals], ['Held now', rupees(D.platform.escrow)], ['Paid out', rupees(D.platform.paid)], ['Ratings', D.platform.reviews]].map(([k, v]) => `<div class="kpi"><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <div class="split"><div class="panel"><h2>Projects per category</h2>${D.byCategory.map((c) => `<div class="row between review"><span>${esc(c.category)}</span><b>${c.n}</b></div>`).join('')}<p><a href="/history.html">All project history →</a></p></div>
    <aside class="panel"><h2>Ratings below 4 ★</h2><p class="muted small">People to watch</p>${D.lowRated.map((u) => `<div class="review"><a href="/profile.html?id=${u.id}"><b>${esc(u.name)}</b></a> <span class="muted small">${esc(u.role)}</span><br>${stars(u.rating, u.reviews, true)}</div>`).join('') || '<p class="muted">Nobody.</p>'}
    <h2 style="margin-top:20px">Demo data</h2><p class="muted small">Puts all sample data back and logs everybody out.</p><button class="btn danger" id="reset">Reset demo data</button><div id="resetMsg"></div></aside></div>`,
};

const TABS = {
  client: [['projects', 'My projects'], ['post', 'Publish a project'], ['wallet', 'Wallet'], ['profile', 'Profile'], ['history', 'Project history']],
  freelancer: [['work', 'Active work'], ['proposals', 'My proposals'], ['portfolio', 'Portfolio'], ['wallet', 'Earnings'], ['profile', 'Profile'], ['history', 'Project history']],
  admin: [['platform', 'Platform']],
};

function show() {
  const tabs = TABS[D.user.role];
  const name = tabs.some((t) => t[0] === location.hash.slice(1) && t[0] !== 'history') ? location.hash.slice(1) : tabs[0][0];
  $('#tabs').innerHTML = tabs.map(([k, label]) => `<li><a href="${k === 'history' ? '/history.html' : '#' + k}" aria-current="${k === name ? 'page' : 'false'}">${label}</a></li>`).join('');
  $('#view').innerHTML = views[name]();
  wire();
}

function wire() {
  $('#postForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await api('/api/projects', { method: 'POST', body: { title: $('#pTitle').value, description: $('#pDesc').value, category: $('#pCat').value, skills: $('#pSkills').value, budget_min: Number($('#pMin').value), budget_max: Number($('#pMax').value), deadline: $('#pDeadline').value } }); location.href = '/job.html?id=' + r.id; }
    catch (err) { msg($('#postMsg'), err.message, false); }
  });
  $('#pfForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/portfolio', { method: 'POST', body: { title: $('#wTitle').value, description: $('#wDesc').value, link: $('#wLink').value } }); await load(); }
    catch (err) { msg($('#wMsg'), err.message, false); }
  });
  $('#meForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/me', { method: 'PATCH', body: { name: $('#mName').value, headline: $('#mHead').value, city: $('#mCity').value, bio: $('#mBio').value, skills: $('#mSkills')?.value, hourly_rate: $('#mRate')?.value } }); msg($('#meMsg'), 'Saved.'); topBar(); }
    catch (err) { msg($('#meMsg'), err.message, false); }
  });
  $('#reset')?.addEventListener('click', async () => {
    if (!(await askConfirm('Reset all demo data?\nEvery change is deleted and everybody is logged out.', { ok: 'Reset', danger: true }))) return;
    try { await api('/api/admin/reset-demo', { method: 'POST', body: {} }); location.href = '/login.html'; } catch (err) { msg($('#resetMsg'), err.message, false); }
  });
}

async function load() {
  D = await api('/api/dashboard');
  D.categories = (await api('/api/meta')).categories;
  const u = D.user;
  $('#myRating').innerHTML = u.role === 'admin' ? '' : `<span class="muted small">Hello, ${esc(u.name.split(' ')[0])} · your rating</span> <a href="/profile.html?id=${u.id}" style="text-decoration:none">${stars(D.rating.avg, D.rating.count)}</a>`;
  const k = u.role === 'client'
    ? [[rupees(D.balance), 'Wallet (simulated)'], [rupees(D.inEscrow), 'Held in milestones'], [D.projects.filter((p) => p.status === 'open').length, 'Open projects'], [D.projects.filter((p) => p.status === 'in_progress').length, 'In progress'], [D.projects.reduce((a, p) => a + p.pending, 0), 'Proposals waiting']]
    : u.role === 'freelancer'
      ? [[rupees(D.balance), 'Earned (simulated)'], [rupees(D.pendingPay), 'Held for you'], [D.proposals.filter((x) => x.status === 'pending').length, 'Proposals pending'], [D.proposals.filter((x) => x.status === 'accepted').length, 'Accepted'], [D.projects.filter((p) => p.status === 'in_progress').length, 'Active projects']]
      : [];
  $('#kpis').innerHTML = k.map(([v, t]) => `<div class="kpi"><b>${v}</b><span>${t}</span></div>`).join('');
  show();
}

addEventListener('hashchange', show);
(async () => {
  const user = await topBar();
  if (!user) { location.href = '/login.html'; return; }
  const page = document.querySelector('main').dataset.page; // client / freelancer, or none on /dashboard.html
  if (user.role !== 'admin' && page !== user.role) { location.replace(`/${user.role}-dashboard.html${location.hash}`); return; }
  if (user.role === 'admin') $('#hello').textContent = 'Admin dashboard';
  load();
})();
