// login.js — log in, or create a client or freelancer account.
const next = () => param('next') && /^\/[a-z]/.test(param('next')) ? param('next') : '/dashboard.html'; // only our own pages
function show(join) {
  $('#signinView').hidden = join; $('#joinForm').hidden = !join;
  $('#tabLogin').setAttribute('aria-pressed', String(!join)); $('#tabJoin').setAttribute('aria-pressed', String(join)); msg($('#message'), '');
}
$('#tabLogin').onclick = () => show(false);
// Online the admin password is private, so the sample admin button is removed there.
api('/api/meta').then((m) => { if (!m.demoAdmin) document.querySelector('[data-email="admin@flow.test"]')?.remove(); }).catch(() => document.querySelector('[data-email="admin@flow.test"]')?.remove());
$('#tabJoin').onclick = () => show(true);
if (location.hash === '#join') show(true);
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try { await api('/api/login', { method: 'POST', body: { email: $('#email').value, password: $('#password').value } }); location.href = next(); }
  catch (err) { msg($('#message'), err.message, false); }
};
// Register in two steps: 1. details, 2. select role.
const step = (n) => { $('#step1').hidden = n !== 1; $('#step2').hidden = n !== 2; $('#ws1').classList.toggle('on', n === 1); $('#ws2').classList.toggle('on', n === 2); };
$('#toStep2').onclick = () => { if (['#jName', '#jEmail', '#jPass'].every((s) => $(s).reportValidity())) { step(2); document.querySelector('[name=role]:checked').focus(); } };
$('#backStep1').onclick = () => step(1);
$('#joinForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('/api/register', { method: 'POST', body: { role: document.querySelector('[name=role]:checked').value, name: $('#jName').value, email: $('#jEmail').value, headline: $('#jHeadline').value, city: $('#jCity').value, password: $('#jPass').value } });
    location.href = '/dashboard.html';
  } catch (err) { msg($('#message'), err.message, false); }
};
document.querySelectorAll('[data-email]').forEach((b) => { b.onclick = () => { show(false); $('#email').value = b.dataset.email; $('#password').value = b.dataset.pass; $('#password').focus(); }; });

// Show or hide the password. The button keeps its name "Show password"; aria-pressed says whether it is on.
$('#pwToggle').onclick = () => {
  const on = $('#password').type === 'password';
  $('#password').type = on ? 'text' : 'password';
  $('#pwToggle').setAttribute('aria-pressed', String(on));
  $('#password').focus();
};
// Google / Apple sign-in needs keys from those companies, which this demo doesn't have. Say so plainly.
document.querySelectorAll('[data-provider]').forEach((b) => { b.onclick = () => msg($('#message'), b.dataset.provider + " sign-in isn't connected in this demo yet. Please sign in with your email and password.", false); });
