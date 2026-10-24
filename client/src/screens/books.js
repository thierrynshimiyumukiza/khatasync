// The books of account: income statement, balance sheet, trial balance, cash book, petty cash book,
// bKash/Nagad book, general ledger and the journal (with sales, purchases and returns journals).
// All are calculated from the shop's records (core/src/books.js); nothing here is typed in twice.
import {
  ACCOUNTS, ACCOUNT_ORDER, journal, trialBalance, incomeStatement, balanceSheet, accountBook, balances,
} from '@khatasync/core';
import { esc, taka, dateTime, icon } from '../ui.js';

const VIEWS = [
  ['income', 'Profit & loss'],
  ['balance', 'Balance sheet'],
  ['cash', 'Cash book'],
  ['petty', 'Petty cash'],
  ['mobile', 'bKash / Nagad'],
  ['journal', 'Journal'],
  ['ledger', 'General ledger'],
  ['trial', 'Trial balance'],
];

const PERIODS = [
  ['today', 'Today'],
  ['week', 'Last 7 days'],
  ['month', 'This month'],
  ['lastmonth', 'Last month'],
  ['year', 'This year'],
  ['all', 'All time'],
];

const JOURNALS = [
  ['all', 'All entries'],
  ['sale', 'Sales journal'],
  ['purchase', 'Purchases journal'],
  ['return', 'Returns journal'],
  ['expense', 'Expenses'],
  ['money', 'Money moved'],
];

/** [from, to) for a period name, in this phone's local time. */
export function periodRange(name, now = Date.now()) {
  const d = new Date(now);
  const day = (y, m, dd) => new Date(y, m, dd).getTime();
  const tomorrow = day(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  switch (name) {
    case 'today':
      return [day(d.getFullYear(), d.getMonth(), d.getDate()), tomorrow];
    case 'week':
      return [day(d.getFullYear(), d.getMonth(), d.getDate() - 6), tomorrow];
    case 'lastmonth':
      return [day(d.getFullYear(), d.getMonth() - 1, 1), day(d.getFullYear(), d.getMonth(), 1)];
    case 'year':
      return [day(d.getFullYear(), 0, 1), tomorrow];
    case 'all':
      return [-Infinity, Infinity];
    default:
      return [day(d.getFullYear(), d.getMonth(), 1), tomorrow];
  }
}

const money = (paisa) => (paisa < 0 ? `(${taka(-paisa)})` : taka(paisa));
const cell = (paisa) => (paisa ? taka(paisa) : '');

function incomeView(ledger, from, to) {
  const s = incomeStatement(ledger, from, to);
  const line = (label, value, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${money(value)}</td></tr>`;
  return `<table class="books">
      ${line('Sales', s.salesPaisa)}
      ${line('Less: sales returns', -s.returnsPaisa)}
      ${line('Net sales', s.netSalesPaisa, 'sub')}
      ${line('Less: cost of goods sold', -s.cogsPaisa)}
      ${line('Gross profit', s.grossPaisa, 'sub')}
      ${s.expenses.map((x) => line(`Less: ${esc(x.name)}`, -x.amountPaisa)).join('')}
      ${s.lossPaisa ? line('Less: stock lost or damaged', -s.lossPaisa) : ''}
      ${line(s.netPaisa < 0 ? 'Net loss' : 'Net profit', s.netPaisa, 'total')}
    </table>
    ${
      s.uncostedQty
        ? `<p class="small muted">${s.uncostedQty} item${s.uncostedQty === 1 ? '' : 's'} sold had no buying price recorded, so the cost of goods sold is too low and the profit too high by their cost.</p>`
        : ''
    }`;
}

function balanceView(ledger, to) {
  const b = balanceSheet(ledger, to);
  const line = (label, value, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${money(value)}</td></tr>`;
  return `<table class="books">
      <tr class="head"><td colspan="2">What the shop has</td></tr>
      ${b.assets.map((a) => line(esc(a.name), a.amountPaisa)).join('')}
      ${line('Total', b.totalAssetsPaisa, 'total')}
      <tr class="head"><td colspan="2">Owner's equity</td></tr>
      ${line("Owner's capital (money and goods put in)", b.capitalPaisa)}
      ${line('Less: owner took out', -b.drawingsPaisa)}
      ${line(b.profitPaisa < 0 ? 'Loss so far' : 'Profit so far', b.profitPaisa)}
      ${line('Total', b.equityPaisa, 'total')}
    </table>
    <p class="small ${b.balanced ? 'muted' : 'negative'}">${b.balanced ? `${icon('check')} Both sides are equal: the books balance.` : 'The two sides differ.'}</p>`;
}

function trialView(ledger, to) {
  const tb = trialBalance(ledger, to);
  return `<table class="books">
      <thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${tb.rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${cell(r.debit)}</td><td class="num">${cell(r.credit)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="num">${taka(tb.debit)}</td><td class="num">${taka(tb.credit)}</td></tr></tbody>
    </table>
    <p class="small muted">${tb.debit === tb.credit ? `${icon('check')} Debits equal credits.` : 'Debits and credits differ.'} Every entry is made by the app with equal debits and credits, so this holds after every sync.</p>`;
}

function bookView(ledger, account, from, to) {
  const b = accountBook(ledger, account, from, to);
  const isMoney = ['cash', 'mobile', 'petty'].includes(account);
  const [inLabel, outLabel] = isMoney ? ['In', 'Out'] : ['Debit', 'Credit'];
  return `<table class="books">
      <thead><tr><th>When</th><th>What</th><th class="num">${inLabel}</th><th class="num">${outLabel}</th><th class="num">Balance</th></tr></thead>
      <tbody>
        <tr class="sub"><td></td><td>Brought forward</td><td></td><td></td><td class="num">${money(b.opening)}</td></tr>
        ${b.rows
          .map((r) => `<tr><td class="small">${dateTime(r.time)}</td><td>${esc(r.memo)}</td><td class="num">${cell(r.debit)}</td><td class="num">${cell(r.credit)}</td><td class="num">${money(r.balance)}</td></tr>`)
          .join('')}
        <tr class="total"><td></td><td>Carried forward</td><td></td><td></td><td class="num">${money(b.closing)}</td></tr>
      </tbody>
    </table>
    ${b.rows.length ? '' : '<p class="small muted">Nothing in this period.</p>'}`;
}

function ledgerView(ledger, from, to, account) {
  const used = balances(journal(ledger));
  const accounts = ACCOUNT_ORDER.filter((a) => used[a] !== undefined);
  const chosen = accounts.includes(account) ? account : accounts[0];
  if (!chosen) return '<p class="muted">No entries yet.</p>';
  return `<label for="bk-account">Account</label>
    <select id="bk-account">${accounts.map((a) => `<option value="${a}" ${a === chosen ? 'selected' : ''}>${esc(ACCOUNTS[a].name)}</option>`).join('')}</select>
    ${bookView(ledger, chosen, from, to)}`;
}

function journalView(ledger, from, to, kind) {
  const entries = journal(ledger).filter((e) => e.time >= from && e.time < to && (kind === 'all' || e.kind === kind || (kind === 'purchase' && e.kind === 'opening')));
  return `<select id="bk-journal" aria-label="Which journal">${JOURNALS.map(([v, label]) => `<option value="${v}" ${v === kind ? 'selected' : ''}>${label}</option>`).join('')}</select>
    <table class="books journal">
      <thead><tr><th>When / account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${entries
        .map(
          (e) => `<tr class="sub"><td colspan="3">${dateTime(e.time)} · ${esc(e.memo)}</td></tr>
            ${e.lines.map((l) => `<tr><td class="${l.credit ? 'indent' : ''}">${esc(ACCOUNTS[l.account].name)}</td><td class="num">${cell(l.debit)}</td><td class="num">${cell(l.credit)}</td></tr>`).join('')}`,
        )
        .join('')}</tbody>
    </table>
    ${entries.length ? '' : '<p class="small muted">No entries in this period.</p>'}`;
}

function journalCsv(ledger) {
  const rows = [['time', 'entry', 'kind', 'description', 'account', 'debit_taka', 'credit_taka']];
  for (const e of journal(ledger)) {
    for (const l of e.lines) rows.push([new Date(e.time).toISOString(), e.key, e.kind, e.memo, ACCOUNTS[l.account].name, (l.debit / 100).toFixed(2), (l.credit / 100).toFixed(2)]);
  }
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replaceAll('"', '""')}"` : c)).join(',')).join('\n');
}

export function render() {
  return '<div id="books-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#books-root');
  const ledger = ctx.store.replica.ledger;
  const view = VIEWS.some(([v]) => v === ctx.params.get('view')) ? ctx.params.get('view') : 'income';
  const period = PERIODS.some(([p]) => p === ctx.params.get('period')) ? ctx.params.get('period') : 'month';
  const [from, to] = periodRange(period);
  const go = (changes) => {
    const q = new URLSearchParams(ctx.params);
    for (const [k, v] of Object.entries(changes)) q.set(k, v);
    ctx.navigate(`#/books?${q}`, { replace: true });
  };

  const body = {
    income: () => incomeView(ledger, from, to),
    balance: () => balanceView(ledger, to),
    trial: () => trialView(ledger, to),
    cash: () => bookView(ledger, 'cash', from, to),
    petty: () => bookView(ledger, 'petty', from, to),
    mobile: () => bookView(ledger, 'mobile', from, to),
    ledger: () => ledgerView(ledger, from, to, ctx.params.get('account')),
    journal: () => journalView(ledger, from, to, ctx.params.get('journal') ?? 'all'),
  }[view]();

  const atEnd = view === 'balance' || view === 'trial';
  el.innerHTML = `
    <h1>Books</h1>
    <div class="tab-strip" role="tablist">${VIEWS.map(([v, label]) => `<button type="button" role="tab" aria-selected="${v === view}" class="chip-btn ${v === view ? 'on' : ''}" data-view="${v}">${label}</button>`).join('')}</div>
    <div class="row books-period">
      <label for="bk-period" class="grow">${atEnd ? 'At the end of' : 'Period'}</label>
      <select id="bk-period">${PERIODS.map(([p, label]) => `<option value="${p}" ${p === period ? 'selected' : ''}>${label}</option>`).join('')}</select>
    </div>
    <section class="card">${body}</section>
    <div class="actions"><button type="button" class="secondary" data-export>Export journal (CSV)</button><a class="btn secondary" href="#/money">Money</a></div>
    <p class="small muted">Calculated from every sale, purchase with a cost, expense, stock loss and money move recorded on the shop's phones. Stock is valued at average cost. Customer and supplier credit are not included.</p>`;

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.view) go({ view: t.dataset.view });
    if (t.hasAttribute('data-export')) {
      const url = URL.createObjectURL(new Blob([journalCsv(ledger)], { type: 'text/csv' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `khatasync-journal-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'bk-period') go({ period: e.target.value });
    if (e.target.id === 'bk-account') go({ account: e.target.value });
    if (e.target.id === 'bk-journal') go({ journal: e.target.value });
  });
}
