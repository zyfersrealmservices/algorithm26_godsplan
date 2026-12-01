// milestones.js — Milestone Management for one project.
// Client: add milestones, fund them (payment held), approve or reject submitted work.
// Freelancer: sees every milestone, its deadline and status, and goes to Deliverable Submission.
const pid = Number(param('project'));

async function load() {
  let d;
  try { d = await api('/api/projects/' + pid); } catch (err) { $('#page').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const p = d.project;
  if (!d.milestones) { $('#page').innerHTML = `<div class="empty"><h2>${esc(p.title)}</h2><p>Milestones start when the client accepts a proposal. Only the client and the hired freelancer can see them.</p><a class="btn" href="/job.html?id=${pid}">Project details</a></div>`; return; }
  document.title = 'Milestones · ' + p.title;
  const client = d.role === 'client', free = d.role === 'freelancer', live = p.status === 'in_progress';
  const row = (ms) => {
    const last = ms.deliverables.at(-1);
    let action = '';
    if (live && ms.locked) action = lockNote(ms); // milestones run in order
    else if (client && live && ms.payment_status === 'unpaid') action = `<a class="btn small" href="/payments.html?fund=${ms.id}">Fund ${rupees(ms.amount)}</a>`; // goes to the simulated checkout
    else if (client && live && ms.status === 'submitted') action = `<button class="btn small" data-approve="${ms.id}" data-amount="${ms.amount}">Approve</button> <button class="btn danger small" data-reject="${ms.id}">Reject</button>`;
    else if (free && live && ['pending', 'rejected'].includes(ms.status)) action = ms.payment_status === 'held' ? `<a class="btn small" href="/deliverable.html?milestone=${ms.id}">Submit deliverable</a>` : '<span class="muted small">Waiting for the client to fund it</span>';
    return `<tr>
      <td><b>${esc(ms.title)}</b><br><span class="muted small">Added ${when(ms.created_at || '')}</span></td>
      <td>${niceDate(ms.due_on)}<br><span class="small">${ms.status === 'approved' ? 'done' : daysLeft(ms.due_on)}</span></td>
      <td><b>${rupees(ms.amount)}</b></td>
      <td>${stepper(MILESTONE_STEPS, ms.status)}<span class="muted small">${ms.submitted_at ? 'Submitted ' + when(ms.submitted_at) : ''}${ms.decided_at ? ` · ${LABEL[ms.status] || 'Decided'} ${when(ms.decided_at)}` : ''}</span></td>
      <td>${stepper(PAYMENT_STEPS, ms.payment_status)}<span class="muted small">${ms.funded_at ? 'Funded ' + when(ms.funded_at) : ''}</span></td>
      <td>${last ? `<a href="/deliverable.html?milestone=${ms.id}">${ms.deliverables.length} deliverable${ms.deliverables.length === 1 ? '' : 's'}</a>` : '<span class="muted small">None yet</span>'}</td>
      <td>${action}<form class="form" data-rejectform="${ms.id}" hidden><label>Why? (the freelancer sees this)<textarea rows="2" maxlength="1000" required></textarea></label><button class="btn danger small">Reject deliverable</button></form><div class="out"></div></td></tr>`;
  };
  $('#page').innerHTML = `<div class="crumbs"><a href="/dashboard.html">Dashboard</a> › <a href="/job.html?id=${pid}">${esc(p.title)}</a> › Milestones</div>
    ${projectNav(p, 'milestones', d.role)}
    ${stepsIndicator(PROJECT_STAGES, projectStage(d))}
    <div class="row between"><h1 style="margin:0">Milestone management</h1>${badge(p.status)}</div>
    <p class="muted">${esc(p.title)} · client ${esc(p.client_name)} · freelancer ${esc(p.freelancer_name || '–')} · project deadline ${niceDate(p.deadline)}</p>
    <div class="panel"><div class="money-bar"><div><b>${rupees(d.money.total)}</b><span>Total</span></div><div><b>${rupees(d.money.inEscrow)}</b><span>Payment held (simulated)</span></div><div><b>${rupees(d.money.released)}</b><span>Paid</span></div></div>
      ${client ? `<p class="muted small" style="margin:10px 0 0">Your wallet: <b>${rupees(d.balance)}</b> (pretend money). Work status: pending › submitted › approved / rejected. Payment: unpaid › held › paid.</p>` : ''}</div>
    <div class="panel" style="margin-top:14px">${milestoneTimeline(d.milestones)}<p class="muted small" style="margin:0">Milestones run in order: each one opens when the one before it is approved.</p></div>
    <div class="panel" style="margin-top:14px"><div class="table-wrap"><table class="ms-table"><thead><tr><th>Milestone</th><th>Deadline</th><th>Amount</th><th>Work status</th><th>Payment</th><th>Deliverables</th><th></th></tr></thead><tbody>${d.milestones.map(row).join('')}</tbody></table></div></div>
    ${client && live ? `<div class="panel" style="margin-top:14px;max-width:760px"><h2>Add a milestone</h2><form id="msForm" class="form"><label>Title<input id="msTitle" maxlength="100" required placeholder="e.g. First draft"></label>
      <div class="filters-bar" style="grid-template-columns:1fr 1fr;margin:0"><label>Amount (₹)<input id="msAmount" type="number" min="100" step="100" required></label><label>Deadline<input id="msDue" type="date" required></label></div>
      <button class="btn">Add milestone</button><div id="msMsg"></div></form></div>` : ''}
    ${p.status === 'completed' ? `<div class="panel" style="margin-top:14px"><b>All milestones are approved and paid: the project is complete.</b> <a href="/review.html?project=${pid}">Go to the review page →</a></div>` : ''}`;
  wire();
}

function wire() {
  const run = async (el, url, body, question) => {
    if (question && !(await askConfirm(question, { ok: el.dataset.fund ? 'Fund' : 'Approve and pay' }))) return;
    try { const r = await api(url, { method: 'POST', body }); notify(r.message); load(); topBar(); }
    catch (err) { msg(el.closest('td').querySelector('.out'), err.message, false); }
  };
  document.querySelectorAll('[data-fund]').forEach((b) => { b.onclick = () => run(b, `/api/milestones/${b.dataset.fund}/fund`, {}, `Hold ${rupees(b.dataset.amount)} for this milestone?\nIt is paid to the freelancer only when you approve. (Simulated money.)`); });
  document.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = () => run(b, `/api/milestones/${b.dataset.approve}/approve`, {}, `Approve the deliverable and release ${rupees(b.dataset.amount)} to the freelancer?`); });
  document.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = () => { const f = document.querySelector(`[data-rejectform="${b.dataset.reject}"]`); f.hidden = false; f.querySelector('textarea').focus(); }; });
  document.querySelectorAll('[data-rejectform]').forEach((f) => { f.onsubmit = (e) => { e.preventDefault(); run(f, `/api/milestones/${f.dataset.rejectform}/reject`, { feedback: f.querySelector('textarea').value }); }; });
  $('#msForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/projects/${pid}/milestones`, { method: 'POST', body: { title: $('#msTitle').value, amount: Number($('#msAmount').value), due_on: $('#msDue').value } }); load(); }
    catch (err) { msg($('#msMsg'), err.message, false); }
  });
}

(async () => { await topBar(); load(); })();
