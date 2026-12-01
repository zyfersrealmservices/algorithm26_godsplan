// profile.js — a public profile: rating, reviews, and (freelancers) the portfolio.
(async () => {
  topBar();
  let d;
  try { d = await api('/api/users/' + Number(param('id'))); } catch (err) { $('#profile').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const u = d.user, free = u.role === 'freelancer';
  document.title = u.name + ' · FreelanceFlow';
  const kpis = free
    ? [[d.rating.avg ? d.rating.avg + ' ★' : '–', `${d.rating.count} rating${d.rating.count === 1 ? '' : 's'}`], [d.stats.done, 'projects completed'], [rupees(d.stats.earned), 'earned (simulated)'], [rupees(u.hourly_rate), 'per hour']]
    : [[d.rating.avg ? d.rating.avg + ' ★' : '–', `rated by ${d.rating.count} freelancer${d.rating.count === 1 ? '' : 's'}`], [d.stats.posted, 'projects posted'], [d.stats.hired || 0, 'freelancers hired'], [rupees(d.stats.spent), 'paid (simulated)']];
  $('#profile').innerHTML = `
    <div class="panel"><div class="prof-head">${avatarWithStatus(u.name, u.presence, 'lg', u.live)}<div><span class="tag">${free ? 'Freelancer' : 'Client'}</span> ${presenceText(u.presence)}<h1>${esc(u.name)}</h1>
      <p class="muted" style="margin:4px 0">${esc(u.headline || '')}${u.city ? ' · ' + esc(u.city) : ''} · joined ${niceDate(u.created_at)}</p><div class="big-rating">${stars(d.rating.avg, d.rating.count)}</div></div></div>
      ${u.bio ? `<p style="margin-top:16px">${esc(u.bio)}</p>` : ''}${free ? `<div class="chips">${skillChips(u.skills)}</div>` : ''}</div>
    <div class="kpis">${kpis.map(([v, k]) => `<div class="kpi"><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <div class="split">
      <div>
        ${free ? `<h2>Portfolio</h2><div class="job-grid">${d.portfolio.map((w) => `<div class="job-card"><span class="tag">Work sample</span><h3>${esc(w.title)}</h3><p>${esc(w.description)}</p>${w.link ? `<a href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">Open the work →</a>` : ''}</div>`).join('') || '<div class="empty">No work samples yet.</div>'}</div>`
          : `<h2>Open projects</h2>${d.open.map((p) => `<a class="list-row" href="/job.html?id=${p.id}"><span><h3>${esc(p.title)}</h3><span class="muted small">${rupees(p.budget_min)} – ${rupees(p.budget_max)}</span></span><span class="btn small">View</span></a>`).join('') || '<div class="empty">No open projects.</div>'}`}
      </div>
      <aside class="panel"><h2>Ratings and reviews</h2>${d.reviews.map((r) => `<div class="review">${stars(r.rating, 1, true)}<p style="margin:6px 0">${esc(r.comment || 'No comment.')}</p><span class="muted small">${esc(r.reviewer)} · ${esc(r.project)} · ${niceDate(r.created_at)}</span></div>`).join('') || '<p class="muted">No ratings yet.</p>'}</aside>
    </div>`;
})();
