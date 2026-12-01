// job.js — one project. Visitors see the brief; freelancers send a proposal; the client compares
// proposals and hires; after hiring both sides run the milestones, the held money and the ratings here.
const id = Number(param('id'));
let me = null;

async function load() {
  let d;
  try { d = await api('/api/projects/' + id); } catch (err) { $('#mainCol').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const p = d.project;
  document.title = p.title + ' · FreelanceFlow';
  if (d.limited) { $('#mainCol').innerHTML = `<div class="empty"><h2>${esc(p.title)}</h2><p>This project is ${LABEL[p.status].toLowerCase()} and only its client and freelancer can see the details.</p></div>`; $('#sideCol').innerHTML = ''; return; }

  // ---- the brief ----
  const nav = (d.milestones ? projectNav(p, 'details', d.role) : '');
  let main = `<div class="crumbs"><a href="/dashboard.html">Dashboard</a> › Project details</div>${nav}${p.status === 'cancelled' ? '' : stepsIndicator(PROJECT_STAGES, projectStage(d))}<div class="p-head"><div class="row" style="gap:8px"><span class="tag">${esc(p.category)}</span>${badge(p.status)}<span class="muted small">Posted ${ago(p.created_at)}</span></div>
    <h1>${esc(p.title)}</h1></div>
    <div class="panel"><p class="desc">${esc(p.description)}</p><div class="chips">${(p.skills || '').split(',').filter(Boolean).map((s) => `<span class="chip">${esc(s.trim())}</span>`).join('')}</div></div>`;

  // ---- the workspace (after hiring) ----
  if (d.milestones) main += workspace(d);
  // ---- proposals (the client compares) ----
  if (d.proposals) main += `<h2 style="margin-top:28px">Proposals (${d.proposals.length})</h2>` + (d.proposals.length ? d.proposals.map((x) => proposalCard(x, d)).join('') : '<div class="empty">No proposals yet. Freelancers usually reply within a day.</div>');
  $('#mainCol').innerHTML = main;

  // ---- side panel ----
  let side = `<div class="panel"><dl class="kv"><dt>Budget</dt><dd>${rupees(p.budget_min)} – ${rupees(p.budget_max)}</dd><dt>Deadline</dt><dd>${niceDate(p.deadline)}</dd><dt>Proposals</dt><dd>${p.proposals}</dd>${p.freelancer_name ? `<dt>Hired</dt><dd>${esc(p.freelancer_name)}</dd>` : ''}</dl></div>
    <a class="panel" href="/profile.html?id=${p.client_id}" style="display:block;text-decoration:none;color:inherit"><p class="muted small" style="margin:0 0 8px">About the client</p>
      <div class="row" style="gap:10px">${avatarWithStatus(p.client_name, p.presence, '', p.live)}<span><b>${esc(p.client_name)}</b> ${presenceText(p.presence)}<br><span class="muted small">${esc(p.client_headline || '')}${p.client_city ? ' · ' + esc(p.client_city) : ''}</span></span></div>
      <div style="margin-top:10px">${stars(p.rating, p.reviews)}</div><span class="muted small">Ratings from freelancers who worked with them</span></a>`;
  if (p.status === 'open') side += applyBox(d);
  $('#sideCol').innerHTML = side;
  wire(d);
}

// The proposal form for a freelancer (or a hint for others).
function applyBox(d) {
  if (!me) return `<div class="panel"><h2>Want this project?</h2><p class="muted">Log in as a freelancer to send a proposal.</p><a class="btn" href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">Log in to apply</a></div>`;
  if (me.role !== 'freelancer') return d.role === 'client' ? '' : '<div class="panel muted">Only freelancers can send proposals.</div>';
  if (d.myProposal) return `<div class="panel"><h2>Your proposal</h2>${badge(d.myProposal.status)}<p><b>${rupees(d.myProposal.bid)}</b> in ${d.myProposal.days} days</p><p class="muted">${esc(d.myProposal.cover_letter)}</p>
    ${d.myProposal.status === 'pending' ? `<button class="btn danger small" data-withdraw="${d.myProposal.id}">Withdraw</button>` : ''}<div id="pMsg"></div></div>`;
  return `<div class="panel"><h2>Send a proposal</h2><form id="propForm" class="form">
    <label>Your price (₹)<input id="bid" type="number" min="100" step="100" required value="${d.project.budget_min}"></label>
    <label>Days to finish<input id="days" type="number" min="1" max="365" required value="7"></label>
    <label>Cover letter<textarea id="letter" rows="5" maxlength="2000" required placeholder="Why you are a good fit, and how you will do it"></textarea></label>
    <fieldset class="proof-pick" style="border:0;padding:0;margin:0"><legend style="font-weight:600;font-size:.92rem">Attach portfolio proof (up to 5)</legend><div id="pf" class="form" style="gap:6px;margin-top:6px"><span class="muted small">Loading your work…</span></div></fieldset>
    <button class="btn big">Send proposal</button><div id="pMsg"></div></form></div>`;
}

function proposalCard(x, d) {
  const canHire = d.role === 'client' && d.project.status === 'open' && x.status === 'pending';
  return `<article class="proposal ${x.status}"><div class="who-line">${avatarWithStatus(x.name, x.presence, '', x.live)}
    <span><a href="/profile.html?id=${x.freelancer_id}"><b>${esc(x.name)}</b></a><br><span class="muted small">${esc(x.headline || '')}${x.city ? ' · ' + esc(x.city) : ''} · ${x.done} done</span> ${presenceText(x.presence)}</span>
    <span>${stars(x.rating, x.reviews, true)}</span><span style="margin-left:auto;text-align:right"><b style="font-size:1.2rem">${rupees(x.bid)}</b><br><span class="muted small">in ${x.days} days</span></span></div>
    <p style="white-space:pre-line">${esc(x.cover_letter)}</p>
    ${x.proof.length ? `<div class="proof">${x.proof.map((w) => w.link ? `<a href="${esc(w.link)}" target="_blank" rel="noopener noreferrer"><b>📎 ${esc(w.title)}</b><span class="muted small">${esc(w.description)}</span></a>` : `<div><b>📎 ${esc(w.title)}</b><span class="muted small">${esc(w.description)}</span></div>`).join('')}</div>` : '<p class="muted small">No portfolio proof attached.</p>'}
    <div class="row between" style="margin-top:12px">${badge(x.status)}${canHire ? `<span class="row" style="gap:10px"><button class="btn reject" data-reject-proposal="${x.id}" data-name="${esc(x.name)}">Reject</button><button class="btn" data-hire="${x.id}" data-name="${esc(x.name)}" data-bid="${x.bid}">Hire ${esc(x.name.split(' ')[0])} for ${rupees(x.bid)}</button></span>` : ''}</div></article>`;
}

// After hiring: milestone progress at a glance. The work itself happens on the
// Milestone Management, Deliverable Submission and Review pages.
function workspace(d) {
  const done = d.milestones.filter((m) => m.status === 'approved').length;
  return `<h2 style="margin-top:28px">Milestones and payments</h2>
    <div class="panel"><div class="money-bar"><div><b>${rupees(d.money.total)}</b><span>Total in milestones</span></div><div><b>${rupees(d.money.inEscrow)}</b><span>Payment held (simulated)</span></div><div><b>${rupees(d.money.released)}</b><span>Paid to freelancer</span></div></div>
      <p style="margin:12px 0 0"><span class="progress" style="display:inline-block;vertical-align:middle;width:220px"><i style="width:${d.milestones.length ? (done / d.milestones.length) * 100 : 0}%"></i></span> <b>${done} of ${d.milestones.length}</b> milestones approved</p></div>
    <div class="panel" style="margin-top:14px">${milestoneTimeline(d.milestones)}</div>
    <div class="steps" style="margin-top:14px">${d.milestones.map((ms) => { const last = ms.deliverables.at(-1); return `<div class="ms"><div class="ms-top"><span><b>${esc(ms.title)}</b><br><span class="muted small">Due ${niceDate(ms.due_on)} · ${ms.status === 'approved' ? 'done' : daysLeft(ms.due_on)}</span></span><span class="row"><b>${rupees(ms.amount)}</b>${badge(ms.payment_status)}</span></div>
      ${stepper(MILESTONE_STEPS, ms.status)}
      ${last ? `<div class="deliv ${last.decision === 'rejected' ? 'feedback' : ''}">📦 Latest deliverable: ${esc(last.note)}${last.link ? ` · <a href="${esc(last.link)}" target="_blank" rel="noopener noreferrer">Open the work</a>` : ''}<br><span class="muted small">Submitted ${when(last.submitted_at)}${last.decided_at ? ` · ${last.decision} ${when(last.decided_at)}` : ''}${last.feedback ? ' · reason: ' + esc(last.feedback) : ''}</span></div>` : ''}
      <div class="row" style="margin-top:10px">${ms.locked && d.project.status === 'in_progress' ? lockNote(ms) : ''}<a class="btn ghost small" href="/deliverable.html?milestone=${ms.id}">${ms.locked ? 'Deliverables' : d.role === 'freelancer' && ['pending', 'rejected'].includes(ms.status) && ms.payment_status === 'held' ? 'Submit deliverable' : d.role === 'client' && ms.status === 'submitted' ? 'Review deliverable' : 'Deliverables'}</a></div></div>`; }).join('')}</div>
    <div class="row" style="margin-top:14px"><a class="btn" href="/milestones.html?project=${d.project.id}">Manage milestones</a>${d.project.status === 'completed' ? `<a class="btn dark" href="/review.html?project=${d.project.id}">${d.canReview ? 'Rate ' + (d.role === 'client' ? 'the freelancer' : 'the client') : 'See reviews'}</a>` : ''}<a class="btn ghost" href="/history.html#p${d.project.id}">Project history</a></div>`;
}

// Buttons and forms.
function wire(d) {
  const run = async (el, url, body, confirmText) => {
    if (confirmText && !(await askConfirm(confirmText, { ok: el.dataset.hire ? 'Hire' : el.dataset.rejectProposal ? 'Reject' : 'Yes, withdraw', danger: !!(el.dataset.withdraw || el.dataset.rejectProposal) }))) return;
    const out = el.closest('.ms, .proposal, .panel')?.querySelector('.out, #pMsg') || $('#pMsg');
    try { const r = await api(url, { method: 'POST', body }); if (r.message) notify(r.message); load(); topBar(); }
    catch (err) { msg(out, err.message, false); }
  };
  document.querySelectorAll('[data-hire]').forEach((b) => { b.onclick = () => run(b, `/api/proposals/${b.dataset.hire}/accept`, {}, `Hire ${b.dataset.name} for ${rupees(b.dataset.bid)}?\nOther proposals will be declined. The project starts with one milestone for this price.`); });
  document.querySelectorAll('[data-reject-proposal]').forEach((b) => { b.onclick = () => run(b, `/api/proposals/${b.dataset.rejectProposal}/reject`, {}, `Reject ${b.dataset.name}'s proposal?\nThey will see it as rejected. The project stays open for other proposals.`); });
  document.querySelectorAll('[data-withdraw]').forEach((b) => { b.onclick = () => run(b, `/api/proposals/${b.dataset.withdraw}/withdraw`, {}, 'Withdraw your proposal?'); });
  document.querySelectorAll('[data-fund]').forEach((b) => { b.onclick = () => run(b, `/api/milestones/${b.dataset.fund}/fund`, {}, `Put ${rupees(b.dataset.amount)} on hold for this milestone?\nIt is released to the freelancer only when you approve the work. (Simulated money.)`); });
  document.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = () => run(b, `/api/milestones/${b.dataset.approve}/approve`, {}, `Approve the work and release ${rupees(b.dataset.amount)} to the freelancer?`); });
  document.querySelectorAll('[data-askfix]').forEach((b) => { b.onclick = () => { const f = b.closest('.ms').querySelector('[data-revision]'); f.hidden = false; f.querySelector('textarea').focus(); }; });
  document.querySelectorAll('[data-revision]').forEach((f) => { f.onsubmit = (e) => { e.preventDefault(); run(f, `/api/milestones/${f.dataset.revision}/revision`, { feedback: f.querySelector('textarea').value }); }; });
  document.querySelectorAll('[data-submit]').forEach((f) => { f.onsubmit = (e) => { e.preventDefault(); run(f, `/api/milestones/${f.dataset.submit}/submit`, { note: f.querySelector('textarea').value, link: f.querySelector('input').value }); }; });
  $('#msForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/projects/${id}/milestones`, { method: 'POST', body: { title: $('#msTitle').value, amount: Number($('#msAmount').value), due_on: $('#msDue').value } }); load(); }
    catch (err) { msg($('#msMsg'), err.message, false); }
  });
  $('#reviewForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/projects/${id}/reviews`, { method: 'POST', body: { rating: Number(document.querySelector('[name=stars]:checked')?.value), comment: $('#rComment').value } }); load(); }
    catch (err) { msg($('#rMsg'), err.message, false); }
  });
  if ($('#propForm')) {
    api('/api/dashboard').then(({ portfolio }) => {
      $('#pf').innerHTML = portfolio.length ? portfolio.map((w) => `<label class="check"><input type="checkbox" value="${w.id}"> ${esc(w.title)}</label>`).join('') : '<span class="muted small">You have no portfolio items yet. Add some in your dashboard.</span>';
    });
    $('#propForm').onsubmit = async (e) => {
      e.preventDefault();
      const ids = [...document.querySelectorAll('#pf input:checked')].map((c) => Number(c.value));
      try { await api(`/api/projects/${id}/proposals`, { method: 'POST', body: { bid: Number($('#bid').value), days: Number($('#days').value), cover_letter: $('#letter').value, portfolio_ids: ids } }); load(); }
      catch (err) { msg($('#pMsg'), err.message, false); }
    };
  }
}

(async () => { me = await topBar(); load(); })();
