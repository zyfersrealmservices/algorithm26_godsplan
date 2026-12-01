// ui.js — shared interface pieces: account menu, bottom tab bar, status dots, avatar groups,
// the steps indicator, the timeline, and the hover effects (3D tilt with shine, spotlight).
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

// ---------- status dot (presence) ----------
// One value drives the color AND the text, so meaning never depends on color alone.
const PRESENCE = { available: 'Available', away: 'Away', busy: 'Busy', offline: 'Offline' };
function avatarWithStatus(name, presence, size = '', live = false) {
  const label = PRESENCE[presence] || 'Offline';
  return `<span class="av-wrap ${size}" role="img" aria-label="${esc(name)}, ${label}">${avatar(name, size)}
    <span class="status-dot is-${esc(presence || 'offline')}">${live && !reduceMotion ? '<span class="ping" aria-hidden="true"></span>' : ''}</span></span>`;
}
const presenceText = (presence) => `<span class="presence-text is-${esc(presence || 'offline')}">${PRESENCE[presence] || 'Offline'}</span>`;

// ---------- avatar group ----------
// Overlapping circles in a fixed order (first applicant first), initials as the fallback, +N for the rest.
function avatarGroup(names, max = 4) {
  if (!names?.length) return '';
  const shown = names.length > max ? names.slice(0, max - 1) : names, hidden = names.length - shown.length;
  return `<span class="av-group" role="group" aria-label="${names.length} applicant${names.length === 1 ? '' : 's'}: ${esc(names.join(', '))}">
    ${shown.map((n, i) => `<span class="avatar sm" style="z-index:${max - i}" title="${esc(n)}">${initials(n)}</span>`).join('')}
    ${hidden ? `<span class="avatar sm more" title="${hidden} more">+${hidden}</span>` : ''}</span>`;
}

// ---------- steps indicator ----------
// One zero-based index drives everything: before it = completed (✓), at it = current, after it = upcoming.
const PROJECT_STAGES = ['Publish', 'Hire', 'Payment', 'Delivery', 'Review'];
function stepsIndicator(stages, active, label = 'Project stages') {
  return `<ol class="steps-ind" aria-label="${label}">${stages.map((s, i) => {
    const state = i < active ? 'done' : i === active ? 'current' : 'todo';
    return `<li class="st ${state}" ${state === 'current' ? 'aria-current="step"' : ''}>
      <span class="st-dot" aria-hidden="true">${state === 'done' ? '✓' : i + 1}</span><span class="st-label">${esc(s)}<span class="sr-only"> (${state === 'done' ? 'completed' : state === 'current' ? 'current' : 'upcoming'})</span></span></li>`;
  }).join('<li class="st-sep" aria-hidden="true"></li>')}</ol>`;
}
// The stage a project is at, from its real state: open → Hire; something to fund → Payment; work under way → Delivery; complete → Review; rated → all done.
function projectStage(d) {
  const p = d.project;
  if (p.status === 'open') return 1;
  if (p.status === 'completed') return d.canReview ? 4 : 5;
  if (d.milestones?.some((m) => m.payment_status === 'unpaid')) return 2;
  return 3;
}

// ---------- timeline ----------
// An <ol> in time order: dot + connector, the event on one side, its <time> on the other.
// Finished events have a solid dot; the step still in progress gets a loading dot. The line stops at the last dot.
function timelineHTML(events, { inProgress = false } = {}) {
  return `<ol class="tl">${events.map((e, i) => {
    const last = i === events.length - 1, loading = last && inProgress;
    return `<li class="tl-item ${e.tone || ''} ${loading ? 'loading' : ''}">
      <time class="tl-time" datetime="${esc((e.at || '').replace(' ', 'T'))}Z">${when(e.at)}</time>
      <span class="tl-sep" aria-hidden="true"><span class="tl-dot"></span>${last ? '' : '<span class="tl-line"></span>'}</span>
      <div class="tl-content"><b>${esc(e.title)}</b>${e.detail ? `<span>${esc(e.detail)}</span>` : ''}${loading ? '<span class="muted small">In progress…</span>' : ''}</div></li>`;
  }).join('')}</ol>`;
}

// ---------- account menu ----------
function accountMenuHTML(user) {
  return `<div class="acct"><button class="acct-btn" id="acctBtn" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="acctMenu" aria-label="Account menu for ${esc(user.name)}">${initials(user.name)}</button>
    <div class="acct-menu glass" id="acctMenu" role="menu" aria-labelledby="acctBtn" hidden>
      <div class="acct-label" role="presentation"><b>${esc(user.name)}</b><span>${esc(user.email)}</span></div>
      <a role="menuitem" href="${user.role === 'admin' ? '/dashboard.html' : `/profile.html?id=${user.id}`}">Profile</a>
      <a role="menuitem" href="/dashboard.html#profile">Settings</a>
      <a role="menuitem" href="/payments.html">Payments</a>
      <a role="menuitem" href="/support.html">Help and support</a>
      <div class="acct-sep" role="separator"></div>
      <button role="menuitem" type="button" id="signOut">Sign out</button>
    </div></div>`;
}
function wireAccountMenu() {
  const btn = $('#acctBtn'), menu = $('#acctMenu');
  if (!btn) return;
  const items = () => [...menu.querySelectorAll('[role=menuitem]')];
  const open = (focusFirst) => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); if (focusFirst) items()[0].focus(); };
  const close = (focusBtn) => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focusBtn) btn.focus(); };
  btn.addEventListener('click', () => (menu.hidden ? open(false) : close(false)));
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(true); } });
  menu.addEventListener('keydown', (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    if (e.key === 'Tab') close(false);
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.acct')) close(false); });
  $('#signOut').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', body: {} }); location.href = '/'; });
}

// ---------- bottom tab bar ----------
// Four destinations of equal weight. The current one is tinted and has aria-current="page".
async function bottomBar(user) {
  const here = location.pathname;
  const dash = user ? `/${user.role === 'admin' ? '' : user.role + '-'}dashboard.html` : '/login.html';
  const tabs = [
    ['/', 'Home', '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', here === '/' || here === '/index.html'],
    ['/jobs.html', 'Find work', '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', here === '/jobs.html' || here === '/job.html'],
    ['/inbox.html', 'Inbox', '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 3h6l1-3h5"/>', here === '/inbox.html'],
    [dash, user ? 'Dashboard' : 'Log in', '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>', /dashboard|milestones|deliverable|review|history|payments|login/.test(here)],
  ];
  document.querySelector('.tabbar')?.remove();
  const nav = document.createElement('nav');
  nav.className = 'tabbar glass'; nav.setAttribute('aria-label', 'Main');
  nav.innerHTML = tabs.map(([href, label, icon, on]) => `<a href="${href}" ${on ? 'aria-current="page"' : ''}>
    <span class="tb-icon"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label === 'Inbox' ? '<span class="tb-badge" id="inboxBadge" hidden></span>' : ''}</span><span class="tb-label">${label}</span></a>`).join('');
  document.body.appendChild(nav);
  document.body.classList.add('has-tabbar');
  glassLens(nav);
  adaptGlass();
  if (user) {
    try {
      const { items } = await api('/api/inbox');
      const seen = localStorage.getItem('ff-inbox-seen-' + user.id) || '';
      const n = items.filter((x) => x.created_at > seen).length;
      const badge = $('#inboxBadge');
      if (n && here !== '/inbox.html') { badge.hidden = false; badge.textContent = n > 9 ? '9+' : n; badge.setAttribute('aria-label', `${n} new`); }
    } catch { /* the badge is optional */ }
  }
}

// ---------- hover effects: 3D tilt with shine (mouse only, motion-safe), cursor spotlight (any hover device) ----------
const TILT = '.job-card, .cat-tile, .person, .t-card, .flow-card, .kpi, .how > div, .mock, .ms, .proposal, .list-row, .review, .money-bar > div, .roles-pick span, .prof-head, .topic-pick span, .sup-facts li';
const SPOT = '.t-card, .l-close, .dark-card, .l-hero .mock';
// magnetic: buttons and controls lean toward the pointer, then spring back (values from the pasted Acquiscale code)
const MAGNET = 'button, .btn, input[type=submit], [role=button], .nav-link, .wallet, .acct-btn, .popular a, .tabbar a, .fed-btn, .logo, .who, .page-nav a, .dash-tabs a, .link-arrow, .pill-eyebrow, .chip, .tag, .status, summary';
if (finePointer && !reduceMotion) {
  let current = null, pressed = false, magnet = null;
  // 3D glass tilt: up to 10 degrees, a 2% scale-up while tilting, a press pushes it down to 98%
  const tiltTo = (card, e) => {
    const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const max = card.matches('.l-hero .mock') ? 10 : card.matches('.ms, .proposal, .list-row, .prof-head') ? 3 : 8;
    const s = pressed ? 0.98 : 1.02;
    card.style.transform = `perspective(900px) rotateX(${(y - 0.5) * -2 * max}deg) rotateY(${(x - 0.5) * 2 * max}deg) scale3d(${s}, ${s}, ${s})`;
    card.style.setProperty('--sx', `${x * 100}%`); card.style.setProperty('--sy', `${y * 100}%`);
    card.classList.add('tilting');
  };
  const untilt = () => { if (current) { current.style.transform = ''; current.classList.remove('tilting'); current = null; } };
  const unmagnet = () => { if (magnet) { magnet.style.translate = ''; magnet.style.scale = ''; magnet.classList.remove('magnet-on'); magnet = null; } };
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const card = e.target.closest(TILT);
    if (current && current !== card) untilt();
    if (card) { current = card; tiltTo(card, e); }
    const m = e.target.closest('.acct-menu') ? null : e.target.closest(MAGNET); // the account menu stays still
    if (magnet && magnet !== m) unmagnet();
    if (m && !m.disabled) {
      // pulled toward the pointer (25% across, 35% down), never more than a few pixels, and a 3% grow
      const r = m.getBoundingClientRect(), limit = (v, max) => Math.max(-max, Math.min(max, v));
      const dx = limit((e.clientX - r.left - r.width / 2) * 0.25, 10), dy = limit((e.clientY - r.top - r.height / 2) * 0.35, 6);
      m.style.translate = `${dx.toFixed(1)}px ${dy.toFixed(1)}px`; m.style.scale = pressed ? '0.96' : '1.03';
      m.classList.add('magnet-on'); magnet = m;
    }
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => { pressed = true; if (current) tiltTo(current, e); if (magnet) magnet.style.scale = '0.95'; });
  document.addEventListener('pointerup', (e) => { pressed = false; if (current) tiltTo(current, e); if (magnet) magnet.style.scale = '1.03'; });
  document.documentElement.addEventListener('pointerleave', () => { untilt(); unmagnet(); });
  addEventListener('blur', () => { untilt(); unmagnet(); });

  // the floating header leans very slightly toward the pointer, like a pane of glass on a hinge
  const top = document.querySelector('.top');
  if (top) {
    top.addEventListener('pointermove', (e) => {
      if (!top.classList.contains('floating')) return;
      // while the account menu is open, or the pointer is on it, the header (and the menu inside it) stays flat
      if (e.target.closest('.acct-menu') || ($('#acctMenu') && !$('#acctMenu').hidden)) { top.style.transform = ''; return; }
      const r = top.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      top.style.transform = `perspective(1200px) rotateX(${-y * 3}deg) rotateY(${x * 1.5}deg)`;
    }, { passive: true });
    top.addEventListener('pointerleave', () => { top.style.transform = ''; });
    top.addEventListener('click', () => { if ($('#acctMenu') && !$('#acctMenu').hidden) top.style.transform = ''; }); // menu just opened: flatten
  }

  // hero preview cards bob gently once their entrance is done; pointing at one stops it so you can tilt it
  setTimeout(() => document.querySelectorAll('.l-hero .mock').forEach((m) => m.classList.add('bob')), 1600);
}
// the spotlight only moves a glow, so it runs on any device that can hover; --x / --y follow the pointer
if (matchMedia('(hover: hover)').matches) {
  document.addEventListener('pointermove', (e) => {
    const spot = e.target.closest?.(SPOT);
    if (spot) { const r = spot.getBoundingClientRect(); spot.style.setProperty('--x', `${e.clientX - r.left}px`); spot.style.setProperty('--y', `${e.clientY - r.top}px`); }
  }, { passive: true });
}

// ---------- numbers count up when they scroll into view ----------
// Works on every page: any number in these places animates from 0 to its value once.
// Screen readers get the final value straight away (the moving digits are hidden from them).
const COUNT = '.l-facts b, .kpi b, .money-bar b, .cat-count, .ms-mini b, .mock b[style], .count-up';
const NUM = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s;
function runCount(el) {
  const m = el.textContent.trim().match(NUM);
  if (!m) return;
  const [, pre, raw, post] = m, target = Number(raw.replace(/,/g, '')), decimals = (raw.split('.')[1] || '').length, commas = raw.includes(',');
  if (!target) return;
  const final = el.textContent;
  el.innerHTML = `<span class="sr-only">${esc(final)}</span><span aria-hidden="true"></span>`;
  const out = el.lastChild, show = (v) => { out.textContent = pre + (commas ? v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : v.toFixed(decimals)) + post; };
  const t0 = performance.now(), ms = Math.min(1400, 700 + String(Math.round(target)).length * 90);
  const step = (now) => {
    const p = Math.min(1, (now - t0) / ms), eased = 1 - Math.pow(1 - p, 3);
    show(p < 1 ? (decimals ? target * eased : Math.round(target * eased)) : target);
    if (p < 1) requestAnimationFrame(step); else el.textContent = final; // put the original text back exactly
  };
  show(0); requestAnimationFrame(step);
}
if (!reduceMotion && 'IntersectionObserver' in window) {
  const seen = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { seen.unobserve(en.target); runCount(en.target); } }), { threshold: 0.4 });
  const scan = (root) => root.querySelectorAll?.(COUNT).forEach((el) => { if (!el.dataset.counted) { el.dataset.counted = '1'; seen.observe(el); } });
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches(COUNT) && !n.dataset.counted) { n.dataset.counted = '1'; seen.observe(n); } scan(n); } })))
    .observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => scan(document));
  scan(document);
}

// ---------- Liquid Glass behaviour: the lens, the floating header, and a tint that adapts to the content below ----------
// The tab bar lens slides to the tab under the pointer or keyboard focus, and back to the current page after.
function glassLens(nav) {
  const lens = document.createElement('span'); lens.className = 'tb-lens'; lens.setAttribute('aria-hidden', 'true');
  nav.prepend(lens); nav.classList.add('has-lens');
  const home = () => nav.querySelector('a[aria-current="page"]');
  const moveTo = (a) => { if (!a) { lens.style.width = '0'; return; } lens.style.width = a.offsetWidth + 'px'; lens.style.transform = `translateX(${a.offsetLeft}px)`; };
  nav.querySelectorAll('a').forEach((a) => { a.addEventListener('pointerenter', () => moveTo(a)); a.addEventListener('focus', () => moveTo(a)); });
  nav.addEventListener('pointerleave', () => moveTo(home()));
  nav.addEventListener('focusout', (e) => { if (!nav.contains(e.relatedTarget)) moveTo(home()); });
  addEventListener('resize', () => moveTo(home()));
  requestAnimationFrame(() => moveTo(home()));
}

// Is the page directly under a point dark? Walk up from the element there until something has a solid background.
function darkUnder(x, y, skip) {
  const el = document.elementsFromPoint(x, y).find((n) => !skip.some((s) => s.contains(n)));
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    const c = getComputedStyle(n).backgroundColor.match(/[\d.]+/g);
    if (c && (c[3] === undefined || Number(c[3]) > 0.5)) { const [r, g, b] = c.map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45; }
  }
  return false;
}
let glassQueued = false;
function adaptGlass() {
  if (glassQueued) return; glassQueued = true;
  requestAnimationFrame(() => {
    glassQueued = false;
    const top = document.querySelector('.top'), bar = document.querySelector('.tabbar');
    if (top) {
      top.classList.add('floating'); // always the floating capsule; the shape never changes while scrolling
      const r = top.getBoundingClientRect();
      top.classList.toggle('on-dark', darkUnder(innerWidth / 2, r.bottom + 6, [top, bar].filter(Boolean)) || (scrollY <= 4 && top.dataset.startDark === '1'));
    }
    if (bar) { const r = bar.getBoundingClientRect(); bar.classList.toggle('on-dark', darkUnder(r.left + r.width / 2, r.top + r.height / 2, [bar, top].filter(Boolean))); }
  });
}
(() => {
  const top = document.querySelector('.top');
  if (top && top.classList.contains('on-dark')) top.dataset.startDark = '1'; // the landing page header starts on the dark hero
  addEventListener('scroll', adaptGlass, { passive: true });
  addEventListener('resize', adaptGlass);
  adaptGlass();
  if (top && finePointer) top.addEventListener('pointermove', (e) => { const r = top.getBoundingClientRect(); top.style.setProperty('--hx', `${e.clientX - r.left}px`); }, { passive: true });
})();

// =====================================================================================
// Ripple, card spotlight, floating orbs, reveal on scroll, the self-playing hero card.
// =====================================================================================

// Ripple: pressing any button sends a soft circle out from where you pressed (works for buttons added later too).
document.addEventListener('pointerdown', (e) => {
  const btn = e.target.closest('button, .btn, .fed-btn, .chip, .popular a');
  if (!btn || btn.disabled || reduceMotion) return;
  const r = btn.getBoundingClientRect(), ink = document.createElement('span'), size = Math.max(r.width, r.height) * 2;
  ink.className = 'ripple'; ink.setAttribute('aria-hidden', 'true');
  ink.style.width = ink.style.height = size + 'px';
  ink.style.left = (e.clientX - r.left - size / 2) + 'px'; ink.style.top = (e.clientY - r.top - size / 2) + 'px';
  btn.classList.add('has-ripple'); btn.appendChild(ink);
  ink.addEventListener('animationend', () => ink.remove());
});

// Spotlight on every panel too (light cards get a soft teal glow where the mouse is).
if (matchMedia('(hover: hover)').matches) {
  document.addEventListener('pointermove', (e) => {
    const p = e.target.closest?.('.panel, .job-card, .cat-tile, .person, .kpi, .ms, .proposal, .list-row, .review');
    if (p) { const r = p.getBoundingClientRect(); p.style.setProperty('--x', `${e.clientX - r.left}px`); p.style.setProperty('--y', `${e.clientY - r.top}px`); }
  }, { passive: true });
}

// Floating orbs: big, very blurred circles of colour drifting slowly behind the page (pure decoration).
(() => {
  const orbs = document.createElement('div');
  orbs.className = 'orbs'; orbs.setAttribute('aria-hidden', 'true');
  orbs.innerHTML = '<span class="orb orb-1"></span><span class="orb orb-2"></span><span class="orb orb-3"></span><span class="orb orb-4"></span>';
  document.body.prepend(orbs);
})();

// Reveal on scroll: sections, panels and cards slide up and fade in the first time they come into view.
const REVEAL = '.l-sec .wrap > *, .l-close, .panel, .job-grid > *, .cat-grid > *, .people-grid > *, .kpis > *, .list-row, .tl-item, .review, .ms-table tbody tr, .split > *';
if (!reduceMotion && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  const mark = (root) => {
    const found = [...(root.matches?.(REVEAL) ? [root] : []), ...(root.querySelectorAll?.(REVEAL) || [])];
    found.forEach((el) => {
      if (el.dataset.reveal || el.closest('.top, .tabbar, .l-hero')) return;
      el.dataset.reveal = '1';
      const sib = el.parentElement ? [...el.parentElement.children].indexOf(el) : 0;
      el.style.transitionDelay = Math.min(sib, 6) * 60 + 'ms'; // items in a row arrive one after another
      io.observe(el);
    });
  };
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) mark(n); }))).observe(document.documentElement, { childList: true, subtree: true });
  mark(document);
}

// The milestone card in the hero plays by itself:
// work moves pending > submitted > paid, step by step. Pointing at it pauses it.
(() => {
  const card = [...document.querySelectorAll('.l-hero .mock')].find((m) => m.querySelector('.ms-mini'));
  if (!card || reduceMotion) return;
  const rows = [...card.querySelectorAll('.ms-mini')];
  const LOOK = { paid: ['tick', '✓', 's-released', 'Paid'], submitted: ['tick held', '₹', 's-submitted', 'Submitted'], pending: ['tick wait', '', 's-pending', 'Pending'] };
  const stages = [['paid', 'submitted', 'pending'], ['paid', 'paid', 'pending'], ['paid', 'paid', 'submitted'], ['paid', 'paid', 'paid'], ['paid', 'submitted', 'pending']];
  let i = 0, hovered = false;
  card.addEventListener('pointerenter', () => { hovered = true; }); card.addEventListener('pointerleave', () => { hovered = false; });
  const show = (stage) => rows.forEach((row, k) => {
    const [tickCls, mark, statusCls, label] = LOOK[stage[k]];
    const tick = row.querySelector('.tick'), st = row.querySelector('.status');
    if (st.textContent === label) return;
    tick.className = tickCls; tick.textContent = mark || String(k + 1);
    st.className = 'status ' + statusCls; st.textContent = label;
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
  });
  setInterval(() => { if (hovered || document.hidden) return; i = (i + 1) % stages.length; show(stages[i]); }, 2600);
})();

// ---------- the site's own confirm dialog and toast messages ----------
// Browser pop-ups (confirm/alert) are blocked in some browsers and embedded views: there confirm()
// answers "no" at once and nothing happens. These work everywhere, with the keyboard too.
function askConfirm(text, { ok = 'Confirm', cancel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'ff-dialog';
    dlg.setAttribute('aria-labelledby', 'ffDlgTitle');
    const [title, ...rest] = String(text).split('\n');
    dlg.innerHTML = `<form method="dialog"><h2 id="ffDlgTitle">${esc(title)}</h2>${rest.filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}
      <div class="row ff-dialog-actions"><button class="btn ghost" value="no">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : ''}" value="yes" autofocus>${esc(ok)}</button></div></form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'yes'); dlg.remove(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close('no'); }); // click outside = cancel
    dlg.showModal();
  });
}
function notify(text, ok = true) {
  let box = document.getElementById('ffToasts');
  if (!box) { box = document.createElement('div'); box.id = 'ffToasts'; box.className = 'ff-toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'ff-toast ' + (ok ? 'ok' : 'error'); t.textContent = text;
  box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 4500);
}

// ---------- Milestone progress timeline ----------
// Every milestone of a project in order: approved ones are ticked, the open one shows what is happening,
// the ones after it are locked (a milestone opens only when the one before it is approved).
const LOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const lockNote = (m) => `<span class="lock-note">${LOCK_ICON}Unlocks after "${esc(m.unlock_after || 'the previous milestone')}" is approved</span>`;
function milestoneState(m) {
  if (m.status === 'approved') return { cls: 'done', text: 'Approved' + (m.decided_at ? ' ' + niceDate(m.decided_at) : '') };
  if (m.locked) return { cls: 'locked', text: 'Locked until the one before is approved' };
  if (m.status === 'submitted') return { cls: 'now', text: 'Submitted · in review' };
  if (m.status === 'rejected') return { cls: 'now bad', text: 'Changes requested' };
  return m.payment_status === 'held' ? { cls: 'now', text: 'Funded · work in progress' } : { cls: 'now', text: 'Open · waiting for funding' };
}
function milestoneTimeline(list, here) {
  if (!list || !list.length) return '';
  const done = list.filter((m) => m.status === 'approved');
  const paid = done.reduce((a, m) => a + m.amount, 0), total = list.reduce((a, m) => a + m.amount, 0);
  return `<div class="mtl-wrap"><div class="row between mtl-head"><h2 style="margin:0">Milestone progress</h2>
      <span class="muted small"><b>${done.length} of ${list.length}</b> approved · ${rupees(paid)} of ${rupees(total)} paid</span></div>
    <ol class="mtl" aria-label="Milestone progress: ${done.length} of ${list.length} approved">${list.map((m, i) => {
      const s = milestoneState(m), current = s.cls.startsWith('now');
      return `<li class="mtl-step ${s.cls}${m.id === here ? ' here' : ''}"${current ? ' aria-current="step"' : ''}>
        <span class="mtl-node">${s.cls === 'done' ? '✓' : s.cls === 'locked' ? LOCK_ICON : i + 1}</span>
        <span class="mtl-body"><b>${esc(m.title)}</b><span class="mtl-state">${s.cls === 'locked' && m.unlock_after ? `Unlocks after "${esc(m.unlock_after)}" is approved` : esc(s.text)}</span>
          <span class="muted small">${rupees(m.amount)} · due ${niceDate(m.due_on)}</span></span></li>`;
    }).join('')}</ol></div>`;
}
