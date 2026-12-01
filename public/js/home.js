// home.js — the landing page: live numbers, categories with counts, open projects and top freelancers.
const CAT_ICON = { 'Web development': 'web', Design: 'design', Writing: 'writing', 'Mobile apps': 'mobile', Marketing: 'marketing' }; // illustrations in /img/cat-*.svg
const CAT_TEXT = { 'Web development': 'Websites, web apps, bug fixes', Design: 'Logos, UI, social posts', Writing: 'Blogs, SEO, product copy', 'Mobile apps': 'Android and iOS apps', Marketing: 'Ads, social media, email' };
(async () => {
  topBar();
  const s = await api('/api/stats');
  $('#facts').innerHTML = [[s.open, 'open projects'], [s.freelancers, 'freelancers'], [rupees(s.paid), 'paid out (simulated)'], [`${s.rating ?? '–'} ★`, 'average rating']]
    .map(([v, k]) => `<div><b>${v}</b><span>${k}</span></div>`).join('');
  const { projects, categories } = await api('/api/projects');
  $('#cats').innerHTML = categories.map((c) => {
    const n = projects.filter((p) => p.category === c).length;
    return `<a class="cat-tile" href="/jobs.html?category=${encodeURIComponent(c)}"><span class="cat-ico" aria-hidden="true">${CAT_ICON[c] ? `<img src="/img/cat-${CAT_ICON[c]}.svg" alt="" width="72" height="72" loading="lazy" decoding="async">` : '🧩'}</span><b>${esc(c)}</b><span class="muted small">${CAT_TEXT[c] || ''}</span><span class="cat-count">${n} open</span></a>`;
  }).join('');
  $('#latest').innerHTML = [...projects].sort((a, b) => b.budget_max - a.budget_max).slice(0, 3).map(projectCard).join('');
  const { freelancers } = await api('/api/freelancers');
  $('#people').innerHTML = freelancers.slice(0, 4).map((f) => `<a class="person" href="/profile.html?id=${f.id}">
    ${avatarWithStatus(f.name, f.presence, '', f.live)}<h3>${esc(f.name)} ${presenceText(f.presence)}</h3><span class="muted">${esc(f.headline)} · ${esc(f.city)}</span>${stars(f.rating, f.reviews, true)}
    <div class="chips">${skillChips(f.skills.split(',').slice(0, 3).join(','))}</div><span class="rate">${rupees(f.hourly_rate)}/hr · ${f.done} done</span></a>`).join('');
})();
