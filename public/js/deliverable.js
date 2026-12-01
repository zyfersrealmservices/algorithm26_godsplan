// deliverable.js — Deliverable Submission for one milestone.
// The assigned freelancer submits the work (a note and a link). The client approves or rejects it here too.
// Every submission and decision is listed with its time.
const mid = Number(param('milestone'));

async function load() {
  let d;
  try { d = await api('/api/milestones/' + mid); } catch (err) { $('#page').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const ms = d.milestone, live = ms.project_status === 'in_progress';
  const canSubmit = d.role === 'freelancer' && live && !ms.locked && ['pending', 'rejected'].includes(ms.status);
  const canDecide = d.role === 'client' && live && ms.status === 'submitted';
  document.title = 'Deliverables · ' + ms.title;
  $('#page').innerHTML = `<div class="crumbs"><a href="/dashboard.html">Dashboard</a> › <a href="/job.html?id=${ms.project_id}">${esc(ms.project_title)}</a> › <a href="/milestones.html?project=${ms.project_id}">Milestones</a> › ${esc(ms.title)}</div>
    ${projectNav({ id: ms.project_id }, 'milestones', d.role)}
    <div class="split">
      <div>
        <h1 style="margin:0 0 6px">Deliverable submission</h1>
        <p class="muted" style="margin:0 0 10px">${esc(ms.project_title)} › <b>${esc(ms.title)}</b></p>
        ${stepper(MILESTONE_STEPS, ms.status)}
        ${live && ms.locked ? `<div class="panel" style="margin-top:14px">${lockNote(ms)}<p class="muted small" style="margin:8px 0 0">Milestones run in order, so this one can be funded and delivered once the one before it is approved.</p></div>` : ''}
        ${canSubmit ? (ms.payment_status === 'held' ? `<div class="panel" style="margin-top:14px"><h2>${ms.status === 'rejected' ? 'Submit again' : 'Submit your work'}</h2>
          ${ms.status === 'rejected' && d.deliverables[0]?.feedback ? `<div class="deliv feedback" style="margin-bottom:12px">↩️ The client rejected the last version: ${esc(d.deliverables[0].feedback)}</div>` : ''}
          <form id="subForm" class="form"><label>What are you delivering?<textarea id="note" rows="5" maxlength="2000" required placeholder="What is done, what to look at, and how to use it"></textarea></label>
          <label>Link to the work (optional)<input id="link" type="url" placeholder="https://drive.google.com/…"></label><button class="btn big">Submit deliverable</button><div id="sMsg"></div></form></div>`
          : '<div class="panel" style="margin-top:14px">The client has not funded this milestone yet. You can submit once the payment is held.</div>') : ''}
        ${canDecide ? `<div class="panel" style="margin-top:14px"><h2>Review the latest deliverable</h2><div class="row"><button class="btn" id="approve">Approve and release ${rupees(ms.amount)}</button><button class="btn danger" id="rejectBtn">Reject</button></div>
          <form id="rejForm" class="form" hidden><label>Why? (the freelancer sees this)<textarea id="fb" rows="3" maxlength="1000" required></textarea></label><button class="btn danger">Reject deliverable</button></form><div id="dMsg"></div></div>` : ''}
        <div class="panel" style="margin-top:14px">${milestoneTimeline(d.milestones, ms.id)}</div>
        <h2 style="margin-top:24px">Submissions (${d.deliverables.length})</h2>
        ${d.deliverables.map((x, i) => `<div class="ms" style="margin-bottom:10px"><div class="ms-top"><b>Version ${d.deliverables.length - i}</b>${x.decision ? badge(x.decision) : badge('submitted')}</div>
          <p style="white-space:pre-line">${esc(x.note)}</p>${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Open the work →</a>` : ''}
          <p class="muted small" style="margin:8px 0 0">Submitted ${when(x.submitted_at)}${x.decided_at ? ` · ${x.decision} ${when(x.decided_at)}` : ' · waiting for the client'}</p>
          ${x.feedback ? `<div class="deliv feedback">Reason: ${esc(x.feedback)}</div>` : ''}</div>`).join('') || '<div class="empty">Nothing submitted yet.</div>'}
      </div>
      <aside class="side"><div class="panel"><h2>Milestone</h2><dl class="kv"><dt>Amount</dt><dd>${rupees(ms.amount)}</dd><dt>Deadline</dt><dd>${niceDate(ms.due_on)}<br><span class="small">${ms.status === 'approved' ? 'done' : daysLeft(ms.due_on)}</span></dd>
        <dt>Work</dt><dd>${badge(ms.status)}</dd><dt>Payment</dt><dd>${badge(ms.payment_status)}</dd>${ms.funded_at ? `<dt>Funded</dt><dd>${when(ms.funded_at)}</dd>` : ''}${ms.decided_at ? `<dt>${LABEL[ms.status]}</dt><dd>${when(ms.decided_at)}</dd>` : ''}</dl></div></aside>
    </div>`;
  $('#subForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/milestones/${mid}/submit`, { method: 'POST', body: { note: $('#note').value, link: $('#link').value } }); load(); }
    catch (err) { msg($('#sMsg'), err.message, false); }
  });
  $('#approve')?.addEventListener('click', async () => {
    if (!(await askConfirm(`Approve and release ${rupees(ms.amount)} to the freelancer?\n(Simulated money.)`, { ok: 'Approve and pay' }))) return;
    try { const r = await api(`/api/milestones/${mid}/approve`, { method: 'POST', body: {} }); notify(r.message); if (r.completed) location.href = `/review.html?project=${ms.project_id}`; else load(); topBar(); }
    catch (err) { msg($('#dMsg'), err.message, false); }
  });
  $('#rejectBtn')?.addEventListener('click', () => { $('#rejForm').hidden = false; $('#fb').focus(); });
  $('#rejForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/milestones/${mid}/reject`, { method: 'POST', body: { feedback: $('#fb').value } }); load(); }
    catch (err) { msg($('#dMsg'), err.message, false); }
  });
}

(async () => { await topBar(); load(); })();
