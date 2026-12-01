// history.js — Project History: every project you were part of, with a timeline of what happened and when.
const WORDS = {
  project_posted: ['Project published', ''], proposal_sent: ['Proposal sent', ''], proposal_accepted: ['Proposal accepted', 'good'], proposal_rejected: ['Proposal rejected', 'bad'],
  proposal_withdrawn: ['Proposal withdrawn', 'bad'], milestone_added: ['Milestone added', ''], milestone_funded: ['Milestone funded · payment held', ''],
  deliverable_submitted: ['Deliverable submitted', ''], deliverable_approved: ['Deliverable approved', 'good'], deliverable_rejected: ['Deliverable rejected', 'bad'],
  payment_released: ['Payment released (simulated)', 'good'], project_completed: ['Project completed', 'good'], review_posted: ['Rating posted', 'good'],
};

(async () => {
  const user = await topBar();
  const { projects } = await api('/api/history');
  const filter = (s) => projects.filter((p) => !s || p.status === s);
  const render = (s) => {
    const list = filter(s);
    $('#list').innerHTML = list.map((p) => `<details class="panel" id="p${p.id}" style="margin-bottom:12px" ${location.hash === '#p' + p.id ? 'open' : ''}>
      <summary class="row between" style="cursor:pointer"><span><b>${esc(p.title)}</b><br><span class="muted small">${esc(p.category)} · client ${esc(p.client_name)}${p.freelancer_name ? ' · freelancer ' + esc(p.freelancer_name) : ''} · last activity ${when(p.last_activity)}</span></span>
        <span class="row">${badge(p.status)}<span class="muted small">${rupees(p.paid)} of ${rupees(p.total)} paid</span></span></summary>
      ${timelineHTML(p.activity.map((a) => ({ at: a.created_at, title: (WORDS[a.action] || [a.action])[0], detail: [a.detail, a.name ? 'by ' + a.name : ''].filter(Boolean).join(' · '), tone: (WORDS[a.action] || [])[1] })), { inProgress: p.status === 'in_progress' })}
      <div class="row"><a class="btn ghost small" href="/job.html?id=${p.id}">Project details</a></div></details>`).join('') || '<div class="empty">No projects here yet.</div>';
  };
  $('#page').innerHTML = `<div class="crumbs"><a href="/dashboard.html">Dashboard</a> › Project history</div>
    <h1 style="margin:0 0 6px">Project history</h1><p class="muted">Every project you ${user.role === 'client' ? 'published' : user.role === 'freelancer' ? 'were hired for' : 'oversee'}, with each step and its time: proposals, milestones, deliverables, approvals, rejections and payments.</p>
    <div class="filters-bar" style="grid-template-columns:260px"><label>Show<select id="st"><option value="">All projects (${projects.length})</option><option value="completed">Completed (${filter('completed').length})</option><option value="in_progress">In progress (${filter('in_progress').length})</option><option value="open">Open (${filter('open').length})</option></select></label></div>
    <div id="list"></div>`;
  $('#st').onchange = () => render($('#st').value);
  render('');
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
})();
