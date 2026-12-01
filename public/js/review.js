// review.js — the Review page: after a project is complete, the client and the freelancer rate each other.
const pid = Number(param('project'));

async function load() {
  let d;
  try { d = await api('/api/projects/' + pid); } catch (err) { $('#page').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const p = d.project;
  if (!d.milestones) { $('#page').innerHTML = `<div class="empty"><h2>${esc(p.title)}</h2><p>Only the client and the hired freelancer can review this project.</p></div>`; return; }
  const other = d.role === 'client' ? { name: p.freelancer_name, id: p.freelancer_id, word: 'freelancer' } : { name: p.client_name, id: p.client_id, word: 'client' };
  const otherRating = await api('/api/users/' + other.id);
  $('#page').innerHTML = `<div class="crumbs"><a href="/dashboard.html">Dashboard</a> › <a href="/job.html?id=${pid}">${esc(p.title)}</a> › Review</div>
    ${projectNav(p, 'review', d.role)}
    <h1 style="margin:0 0 6px">Review</h1><p class="muted">${esc(p.title)} · ${badge(p.status)}</p>
    <div class="split"><div>
      ${p.status !== 'completed' ? `<div class="panel">You can rate once every milestone is approved and the project is complete. ${d.milestones.filter((m) => m.status === 'approved').length} of ${d.milestones.length} milestones are approved now.</div>`
        : d.canReview ? `<div class="panel"><h2>Rate ${esc(other.name)} (the ${other.word})</h2><form id="reviewForm" class="form">
          <fieldset style="border:0;padding:0;margin:0"><legend>How was it?</legend><div class="star-input">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="stars" id="st${n}" value="${n}" required><label for="st${n}" title="${n} star${n > 1 ? 's' : ''}">★</label>`).join('')}</div></fieldset>
          <label>Your review (optional)<textarea id="rComment" rows="4" maxlength="600" placeholder="${d.role === 'client' ? 'Quality of work, communication, deadlines' : 'Clear brief, quick feedback, fair and on-time payment'}"></textarea></label>
          <button class="btn big">Post rating</button><div id="rMsg"></div></form></div>`
        : '<div class="panel"><b>✓ You have rated this project.</b> Thank you!</div>'}
      <div class="panel" style="margin-top:14px"><h2>Ratings for this project</h2>${d.reviews.length ? d.reviews.map((r) => `<div class="review">${stars(r.rating, 1, true)} <b>${esc(r.reviewer)}</b> rated <b>${esc(r.reviewee)}</b> · <span class="muted small">${when(r.created_at)}</span><p style="margin:4px 0 0">${esc(r.comment || '')}</p></div>`).join('') : '<p class="muted">No ratings yet. Both sides can rate once.</p>'}</div>
    </div>
    <aside class="side"><a class="panel" href="/profile.html?id=${other.id}" style="display:block;color:inherit;text-decoration:none"><p class="muted small" style="margin:0 0 8px">The ${other.word}</p>
      <div class="row" style="gap:10px">${avatar(other.name)}<b>${esc(other.name)}</b></div><div style="margin-top:10px">${stars(otherRating.rating.avg, otherRating.rating.count)}</div></a></aside></div>`;
  $('#reviewForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/projects/${pid}/reviews`, { method: 'POST', body: { rating: Number(document.querySelector('[name=stars]:checked')?.value), comment: $('#rComment').value } }); load(); }
    catch (err) { msg($('#rMsg'), err.message, false); }
  });
}

(async () => { await topBar(); load(); })();
