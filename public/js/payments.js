// payments.js — Simulated payments.
//   /payments.html?fund=<milestone id>  → checkout: review, pay from the wallet (pretend money), receipt
//   /payments.html                      → payment record: every money movement with a transaction ID and a receipt
// No card or bank details are ever asked for: it is a wallet of pretend money.
const STATE = {
  held: ['Held in escrow', 's-held'], released: ['Released', 's-released'], received: ['Received', 's-released'],
  refunded: ['Refunded', 's-pending'], credited: ['Credited', 's-accepted'],
};
const stateBadge = (r) => {
  const [label, cls] = STATE[r.state] || [r.state, 's-pending'];
  return `<span class="status ${cls}">${r.state === 'released' && r.freelancer_name ? 'Released to ' + esc(r.freelancer_name.split(' ')[0]) : label}</span>`;
};
const money = (n) => `<span class="amt ${n > 0 ? 'plus' : 'minus'}">${n > 0 ? '+' : '−'}${rupees(Math.abs(n))}</span>`;
let me = null;

(async () => {
  me = await topBar();
  const fund = Number(param('fund'));
  if (fund) checkout(fund); else record();
})();

// ---------- 1. Checkout ----------
async function checkout(mid) {
  let d;
  try { d = await api('/api/milestones/' + mid); } catch (err) { $('#page').innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
  const ms = d.milestone, balance = (await api('/api/me')).user.balance;
  document.title = 'Pay for ' + ms.title + ' · FreelanceFlow';
  const back = `<a class="btn ghost" href="/milestones.html?project=${ms.project_id}">Back to milestones</a>`;
  let problem = '';
  if (d.role !== 'client') problem = 'Only the client who owns this project can pay for its milestones.';
  else if (ms.project_status !== 'in_progress') problem = 'This project is not in progress, so nothing can be paid.';
  else if (ms.payment_status !== 'unpaid') problem = 'This milestone is already paid: the money is held in escrow.';
  else if (ms.locked) problem = `This milestone unlocks after "${ms.unlock_after}" is approved.`;
  const short = !problem && balance < ms.amount;
  $('#page').innerHTML = `<div class="crumbs"><a href="/payments.html">Payments</a> › Checkout</div>
    <div class="pay-grid">
      <section class="panel pay-card" aria-labelledby="payTitle">
        ${stepsIndicator(['Review', 'Pay', 'Receipt'], 0, 'Payment steps')}
        <p class="pill-sim">Simulated payment · no real money moves</p>
        <h1 id="payTitle" class="pay-amount">${rupees(ms.amount)}</h1>
        <dl class="kv pay-kv">
          <dt>For</dt><dd><b>${esc(ms.title)}</b><br><span class="muted small">${esc(ms.project_title)}</span></dd>
          <dt>To</dt><dd>${esc(ms.freelancer_name || '–')}<br><span class="muted small">Held in escrow until you approve the work</span></dd>
          <dt>Due</dt><dd>${niceDate(ms.due_on)}</dd>
        </dl>
        <fieldset class="pay-method"><legend>Pay with</legend>
          <label><input type="radio" name="method" value="wallet" checked><span><b>FreelanceFlow wallet</b><small>Simulated balance: ${rupees(balance)}</small></span></label>
        </fieldset>
        <div class="pay-sum"><span>Wallet now</span><b>${rupees(balance)}</b><span>This payment</span><b class="minus">−${rupees(ms.amount)}</b><span>Wallet after</span><b>${rupees(balance - ms.amount)}</b></div>
        ${problem ? `<div class="msg error" role="status">${esc(problem)}</div><div class="row">${back}</div>`
          : short ? `<div class="msg error" role="status">Not enough money in your wallet (simulated): you have ${rupees(balance)}.</div><div class="row">${back}</div>`
          : `<div class="row pay-actions">${back}<button class="btn big" id="payBtn">Pay ${rupees(ms.amount)}</button></div><div id="payMsg" aria-live="polite"></div>`}
      </section>
      <aside class="panel pay-side"><h2>How it works</h2>
        <ol class="pay-how"><li>Your money moves from the wallet into <b>escrow</b> for this milestone.</li><li>${esc((ms.freelancer_name || 'The freelancer').split(' ')[0])} sees it is funded and delivers the work.</li><li>When you <b>approve</b>, it is released to them. If you reject, it stays held while they fix it.</li></ol>
        <p class="muted small">Every payment gets a transaction ID and a receipt in your <a href="/payments.html">payment record</a>.</p></aside>
    </div>`;
  $('#payBtn')?.addEventListener('click', async () => {
    const btn = $('#payBtn');
    btn.disabled = true; btn.innerHTML = '<span class="spin" aria-hidden="true"></span> Processing…';
    document.querySelector('.steps-ind')?.replaceWith(htmlToNode(stepsIndicator(['Review', 'Pay', 'Receipt'], 1, 'Payment steps')));
    try {
      const [r] = await Promise.all([api(`/api/milestones/${mid}/fund`, { method: 'POST', body: {} }), new Promise((ok) => setTimeout(ok, reduceMotion ? 0 : 900))]);
      topBar();
      const rc = r.payment_id ? (await api('/api/payments/' + r.payment_id)).payment : null;
      $('#page').innerHTML = `<div class="crumbs"><a href="/payments.html">Payments</a> › Receipt</div>
        <section class="panel pay-card pay-done" aria-labelledby="doneTitle">
          ${stepsIndicator(['Review', 'Pay', 'Receipt'], 2, 'Payment steps')}
          <div class="pay-tick" aria-hidden="true">✓</div>
          <h1 id="doneTitle">Payment successful</h1>
          <p class="muted">${esc(r.message)}</p>
          ${rc ? receiptHTML(rc) : ''}
          <div class="row pay-actions"><a class="btn ghost" href="/payments.html">Payment record</a>${rc ? '<button class="btn ghost" id="printBtn">Print receipt</button>' : ''}<a class="btn" href="/milestones.html?project=${ms.project_id}">Back to milestones</a></div>
        </section>`;
      $('#printBtn')?.addEventListener('click', () => window.print());
    } catch (err) {
      btn.disabled = false; btn.textContent = `Pay ${rupees(ms.amount)}`;
      msg($('#payMsg'), err.message, false);
    }
  });
}
const htmlToNode = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };

// ---------- a receipt ----------
function receiptHTML(r) {
  return `<div class="receipt" id="receipt">
    <div class="receipt-head"><span class="logo"><i>F</i><span>Freelance<b>Flow</b></span></span><span class="muted small">Simulated payment receipt</span></div>
    <dl class="kv">
      <dt>Transaction ID</dt><dd><b class="mono">${esc(r.ref)}</b></dd>
      <dt>Date</dt><dd>${when(r.created_at)}</dd>
      <dt>Type</dt><dd>${esc(r.type)}</dd>
      ${me?.role === 'admin' ? `<dt>Account</dt><dd>${esc(r.user_name)}</dd>` : ''}
      ${r.project_title ? `<dt>Project</dt><dd>${esc(r.project_title)}</dd>` : ''}
      ${r.milestone_title ? `<dt>Milestone</dt><dd>${esc(r.milestone_title)}</dd>` : ''}
      ${r.kind === 'escrow_hold' && r.freelancer_name ? `<dt>Paid to</dt><dd>${esc(r.freelancer_name)} (through escrow)</dd>` : ''}
      ${r.kind === 'release' && r.client_name ? `<dt>From</dt><dd>${esc(r.client_name)}</dd>` : ''}
      <dt>Amount</dt><dd><b>${money(r.amount)}</b></dd>
      <dt>Status</dt><dd>${stateBadge(r)}</dd>
    </dl>
    <p class="muted small receipt-note">This is a simulated payment for the CodesClash demo. No real money, card or bank was used.</p></div>`;
}

// ---------- 2. Payment record ----------
let all = [], filter = 'all';
async function record() {
  const d = await api('/api/payments');
  all = d.payments;
  const kpi = d.role === 'client'
    ? [[rupees(d.balance), 'Wallet balance (simulated)'], [rupees(d.held), 'Held in escrow'], [rupees(d.paidOut), 'Released to freelancers'], [all.length, 'Transactions']]
    : d.role === 'freelancer'
      ? [[rupees(d.balance), 'Wallet balance (simulated)'], [rupees(d.earned), 'Earned'], [rupees(d.held), 'Held for you, paid on approval'], [all.length, 'Transactions']]
      : [[rupees(d.held), 'Held in escrow (platform)'], [rupees(d.released), 'Released to freelancers'], [d.count, 'Transactions'], [new Set(all.map((r) => r.user_id)).size, 'Accounts']];
  $('#page').innerHTML = `<h1 style="margin:0 0 6px">Payments</h1>
    <p class="muted">${d.role === 'admin' ? 'Every simulated transaction on the platform.' : 'Your simulated wallet and every payment, with a transaction ID and a receipt.'} No real money is used.</p>
    <div class="kpis">${kpi.map(([v, k]) => `<div class="kpi"><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    ${d.toPay?.length ? `<section class="panel" style="margin-top:16px"><h2>Ready to pay</h2>${d.toPay.map((x) => `<div class="list-row pay-row"><span><b>${esc(x.title)}</b><br><span class="muted small">${esc(x.project_title)} · to ${esc(x.freelancer_name || '–')} · due ${niceDate(x.due_on)}</span></span><a class="btn small" href="/payments.html?fund=${x.id}">Pay ${rupees(x.amount)}</a></div>`).join('')}</section>` : ''}
    <section class="panel" style="margin-top:16px">
      <div class="row between"><h2 style="margin:0">Payment record</h2>
        <div class="dash-tabs" role="group" aria-label="Show">${[['all', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([v, l]) => `<button type="button" data-f="${v}" class="${filter === v ? 'on' : ''}" aria-pressed="${filter === v}">${l}</button>`).join('')}</div></div>
      <div class="table-wrap" style="margin-top:12px"><table class="ledger pay-table"><thead><tr><th>Transaction</th><th>Date</th>${d.role === 'admin' ? '<th>Account</th>' : ''}<th>What</th><th>Status</th><th style="text-align:right">Amount</th>${d.role === 'admin' ? '' : '<th style="text-align:right">Balance</th>'}<th></th></tr></thead><tbody id="rows"></tbody></table></div>
    </section>`;
  const draw = () => {
    const list = all.filter((r) => filter === 'all' || (filter === 'in' ? r.amount > 0 : r.amount < 0));
    $('#rows').innerHTML = list.map((r) => `<tr><td><b class="mono">${esc(r.ref)}</b></td><td>${when(r.created_at)}</td>${d.role === 'admin' ? `<td>${esc(r.user_name)}</td>` : ''}
      <td>${esc(r.type)}${r.milestone_title ? `<br><span class="muted small">${esc(r.milestone_title)} · ${esc(r.project_title || '')}</span>` : ''}</td>
      <td>${stateBadge(r)}</td><td style="text-align:right">${money(r.amount)}</td>${d.role === 'admin' ? '' : `<td style="text-align:right" class="muted">${rupees(r.balance_after)}</td>`}
      <td><button type="button" class="btn ghost small" data-receipt="${r.id}">Receipt</button></td></tr>`).join('') || `<tr><td colspan="8" class="muted">No transactions here yet.</td></tr>`;
    document.querySelectorAll('[data-receipt]').forEach((b) => { b.onclick = () => showReceipt(Number(b.dataset.receipt)); });
  };
  document.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { filter = b.dataset.f; document.querySelectorAll('[data-f]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); draw(); }; });
  draw();
}

async function showReceipt(id) {
  const dlg = $('#receiptDlg');
  try {
    const { payment } = await api('/api/payments/' + id);
    dlg.innerHTML = `<form method="dialog"><h2 id="rcptTitle" class="sr-only">Receipt ${esc(payment.ref)}</h2>${receiptHTML(payment)}
      <div class="row ff-dialog-actions"><button class="btn ghost" type="button" id="rcptPrint">Print</button><button class="btn" value="close">Close</button></div></form>`;
    dlg.showModal();
    $('#rcptPrint').onclick = () => window.print();
  } catch (err) { notify(err.message, false); }
}
