// jobs.js — open projects with search, category, budget and sort.
let first = true;
async function load() {
  const p = new URLSearchParams({ q: $('#q').value, category: $('#cat').value, max: $('#max').value, sort: $('#sort').value });
  const { projects, categories } = await api('/api/projects?' + p);
  if (first) { $('#cat').innerHTML += categories.map((c) => `<option>${esc(c)}</option>`).join(''); first = false; }
  $('#count').textContent = `${projects.length} open project${projects.length === 1 ? '' : 's'}`;
  $('#list').innerHTML = projects.length ? projects.map(projectCard).join('') : '<div class="empty">No project matches. Try another word or category.</div>';
}
$('#q').value = param('q') || '';
let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
['#cat', '#max', '#sort'].forEach((s) => { $(s).onchange = load; });
$('#filters').onsubmit = (e) => { e.preventDefault(); load(); };
topBar(); load();
