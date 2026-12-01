// support.js — Customer support: anyone can report a problem; signed-in people follow their reports;
// the admin sees every report, answers it and moves it open › in progress › resolved.
const TOPIC = { payment: 'Payments and wallet', project: 'Project or proposal', account: 'Account and sign-in', bug: 'Something is broken', safety: 'Report a user', other: 'Something else' };
const SUP_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
const SUP_STEPS = ['open', 'in_progress', 'resolved'];
const supBadge = (s) => `<span class="status sup-${esc(s)}">${SUP_LABEL[s] || esc(s)}</span>`;
let me = null;

(async () => {
  me = await topBar();
  const form = $('#supportForm');
  // visitors give a name and email; signed-in people are already known
  $('#visitorFields').hidden = !!me;
  if (me) {
    $('#formTitle').textContent = `Report a problem, ${me.name.split(' ')[0]}`;
    try {
      const { projects } = await api('/api/history');
      if (projects.length) {
        $('#sProject').insertAdjacentHTML('beforeend', projects.map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join(''));
        $('#projectField').hidden = false;
      }
    } catch { /* the project list is optional */ }
  }
  // links like /support.html?project=5&topic=project fill the form in
  const topic = param('topic'), pid = param('project');
  if (topic && TOPIC[topic]) form.querySelector(`[name=category][value="${topic}"]`).checked = true;
  if (pid && $('#sProject').querySelector(`option[value="${CSS.escape(pid)}"]`)) $('#sProject').value = pid;

  const count = () => { const n = $('#sMessage').value.length; $('#sCount').textContent = `${n} / 3000 · ${n < 20 ? 'at least 20 characters' : 'looks good'}`; };
  $('#sMessage').addEventListener('input', count); count();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const category = form.querySelector('[name=category]:checked')?.value;
    if (!category) { msg($('#sMsg'), 'Please choose what the problem is about.', false); form.querySelector('[name=category]').focus(); return; }
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const r = await api('/api/support', { method: 'POST', body: {
        category, subject: $('#sSubject').value, message: $('#sMessage').value, project_id: $('#sProject').value || undefined,
        name: $('#sName').value, email: $('#sEmail').value, page: document.referrer ? new URL(document.referrer).pathname : '' } });
      form.reset(); count();
      msg($('#sMsg'), me ? `${r.message} You can follow it below.` : `${r.message} Keep this number. Sign in and report from your account if you want to follow the answer on this page.`);
      if (me) loadReports();
    } catch (err) { msg($('#sMsg'), err.message, false); }
    btn.disabled = false;
  };
  if (me) loadReports();
})();

// ---------- your reports, or (admin) the support queue ----------
let filter = '';
async function loadReports() {
  const box = $('#myReports'); box.hidden = false;
  const admin = me.role === 'admin';
  const { tickets, counts } = await api('/api/support' + (admin && filter ? '?status=' + filter : ''));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  box.innerHTML = `<div class="row between l-head"><h2>${admin ? 'Support queue' : 'Your reports'}</h2>
      ${admin ? `<div class="dash-tabs" role="group" aria-label="Show reports">${[['', `All (${total})`], ['open', `Open (${counts.open || 0})`], ['in_progress', `In progress (${counts.in_progress || 0})`], ['resolved', `Resolved (${counts.resolved || 0})`]]
        .map(([v, l]) => `<button type="button" class="${filter === v ? 'on' : ''}" aria-pressed="${filter === v}" data-filter="${v}">${l}</button>`).join('')}</div>` : ''}</div>
    ${tickets.map((t) => ticketHTML(t, admin)).join('') || `<div class="empty">${admin ? 'No reports here.' : 'You have not reported anything yet. If something goes wrong, use the form above.'}</div>`}`;
  box.querySelectorAll('[data-filter]').forEach((b) => { b.onclick = () => { filter = b.dataset.filter; loadReports(); }; });
  box.querySelectorAll('form[data-ticket]').forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/support/' + f.dataset.ticket, { method: 'PATCH', body: { status: f.querySelector('select').value, reply: f.querySelector('textarea').value } });
        loadReports();
      } catch (err) { msg(f.querySelector('.out'), err.message, false); }
    };
  });
}

function ticketHTML(t, admin) {
  const at = SUP_STEPS.indexOf(t.status);
  const steps = `<ol class="sup-steps" aria-label="Report status">${SUP_STEPS.map((s, i) => `<li class="${i < at || t.status === 'resolved' ? 'done' : i === at ? 'now' : ''}" ${i === at ? 'aria-current="step"' : ''}>${SUP_LABEL[s]}</li>`).join('')}</ol>`;
  return `<article class="panel ticket" id="t${t.id}">
    <div class="row between"><span class="row" style="gap:10px"><b class="t-ref">${esc(t.ref)}</b>${supBadge(t.status)}<span class="tag">${TOPIC[t.category] || esc(t.category)}</span></span>
      <time class="muted small" datetime="${esc(t.created_at.replace(' ', 'T'))}Z">Reported ${when(t.created_at)}</time></div>
    <h3>${esc(t.subject)}</h3>
    ${admin ? `<p class="muted small" style="margin:0 0 6px">From <b>${esc(t.name)}</b> · ${esc(t.email)}${t.user_id ? '' : ' · visitor (not signed in)'}${t.page ? ' · came from ' + esc(t.page) : ''}</p>` : ''}
    <p class="t-msg">${esc(t.message)}</p>
    ${t.project_id ? `<p class="small" style="margin:0 0 8px">Project: <a href="/job.html?id=${t.project_id}">${esc(t.project_title || 'Project #' + t.project_id)}</a></p>` : ''}
    ${steps}
    ${t.reply ? `<div class="t-reply"><b>Answer from the FreelanceFlow team</b><span class="muted small"> · ${when(t.replied_at)}</span><p>${esc(t.reply)}</p></div>` : admin ? '' : '<p class="muted small" style="margin:8px 0 0">No answer yet. We will reply here.</p>'}
    ${admin ? `<form class="form t-admin" data-ticket="${t.id}">
        <label>Answer (the person sees this)<textarea rows="3" maxlength="2000">${esc(t.reply || '')}</textarea></label>
        <div class="row"><label class="inline">Status <select>${SUP_STEPS.map((s) => `<option value="${s}" ${s === t.status ? 'selected' : ''}>${SUP_LABEL[s]}</option>`).join('')}</select></label><button class="btn small">Save</button></div>
        <div class="out"></div></form>` : ''}
  </article>`;
}
