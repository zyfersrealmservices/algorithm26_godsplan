// inbox.js — updates on your projects and proposals, newest first. Opening it clears the tab bar badge.
const INBOX_WORDS = {
  project_posted: 'Project published', proposal_sent: 'New proposal', proposal_accepted: 'Proposal accepted', proposal_rejected: 'Proposal rejected', proposal_withdrawn: 'Proposal withdrawn',
  milestone_added: 'Milestone added', milestone_funded: 'Milestone funded · payment held', deliverable_submitted: 'Deliverable submitted', deliverable_approved: 'Deliverable approved',
  deliverable_rejected: 'Deliverable rejected', payment_released: 'Payment released (simulated)', project_completed: 'Project completed', review_posted: 'New rating',
};
(async () => {
  const user = await topBar();
  if (!user) { location.href = '/login.html'; return; }
  const { items } = await api('/api/inbox');
  const key = 'ff-inbox-seen-' + user.id, seen = localStorage.getItem(key) || '';
  $('#page').innerHTML = `<h1 style="margin:0 0 6px">Inbox</h1><p class="muted">What others did on your projects and proposals. ${items.filter((x) => x.created_at > seen).length} new.</p>
    ${items.map((x) => `<a class="list-row" href="/job.html?id=${x.project_id}"><span><span class="row" style="gap:8px">${x.created_at > seen ? '<span class="alert-dot">New</span>' : ''}<b>${INBOX_WORDS[x.action] || esc(x.action)}</b><span class="muted small">${x.name ? 'by ' + esc(x.name) : ''}</span></span>
      <span class="muted small">${esc(x.title)}${x.detail ? ' · ' + esc(x.detail) : ''}</span></span><time class="muted small" datetime="${esc(x.created_at.replace(' ', 'T'))}Z">${when(x.created_at)}</time></a>`).join('') || '<div class="empty">No updates yet.</div>'}`;
  if (items[0]) localStorage.setItem(key, items[0].created_at);
})();
