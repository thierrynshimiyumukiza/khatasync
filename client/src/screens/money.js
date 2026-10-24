// Money: how much is in the cash drawer, in bKash/Nagad and in petty cash, and money moved
// between them or by the owner. Each move is an operation, synced like a sale.
import { OP, moneyBalances, parseTaka } from '@khatasync/core';
import { esc, taka, toast, dateTime, deviceName, icon } from '../ui.js';

// What happened, in shop words → from / to.
const MOVES = [
  ['owner>cash', 'Owner put money into the drawer'],
  ['cash>owner', 'Owner took money from the drawer'],
  ['cash>petty', 'Top up petty cash from the drawer'],
  ['petty>cash', 'Put petty cash back in the drawer'],
  ['cash>mobile', 'Paid cash into bKash / Nagad'],
  ['mobile>cash', 'Cashed out from bKash / Nagad'],
  ['owner>mobile', 'Owner sent money to the shop bKash / Nagad'],
  ['mobile>owner', 'Owner took money from the shop bKash / Nagad'],
];
const PLACE = { owner: 'Owner', cash: 'Drawer', mobile: 'bKash / Nagad', petty: 'Petty cash' };

export function render() {
  return '<div id="money-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#money-root');
  const { store } = ctx;

  function draw() {
    const ledger = store.replica.ledger;
    const bal = moneyBalances(ledger);
    const moves = Object.entries(ledger.moves ?? {})
      .map(([key, m]) => ({ key, ...m }))
      .sort((a, b) => b.deviceTime - a.deviceTime)
      .slice(0, 20);
    const started = moves.length > 0;
    const row = (label, value, href) =>
      `<a class="stat money-row" href="${href}"><span class="muted">${label}</span><span class="value ${value < 0 ? 'negative' : ''}">${taka(value)}</span></a>`;
    el.innerHTML = `
      <h1>Money</h1>
      <div class="card">
        ${row('Cash in drawer', bal.cash, '#/books?view=cash')}
        ${row('bKash / Nagad', bal.mobile, '#/books?view=mobile')}
        ${row('Petty cash', bal.petty, '#/books?view=petty')}
        ${
          bal.cash < 0 || bal.mobile < 0 || bal.petty < 0
            ? '<p class="small muted">Below zero means more was paid out than the app knows came in: record the money the shop started with, or money the owner put in.</p>'
            : ''
        }
      </div>
      ${
        started
          ? ''
          : `<div class="banner ok"><strong>Start here</strong>Count the cash in the drawer now and record it as "Owner put money into the drawer", with the note "Opening cash". Do the same for money already in the shop's bKash or Nagad.</div>`
      }
      <form class="card" id="money-form" novalidate>
        <h2 class="card-title" style="margin-top:0">${icon('wallet')} Record money moved</h2>
        <label for="mv-kind">What happened</label>
        <select id="mv-kind" name="kind">${MOVES.map(([v, label]) => `<option value="${v}">${label}</option>`).join('')}</select>
        <label for="mv-amount">Amount (taka)</label>
        <input id="mv-amount" name="amount" inputmode="decimal" required placeholder="e.g. 2000" />
        <label for="mv-note">Note <span class="muted small">(optional)</span></label>
        <input id="mv-note" name="note" maxlength="120" value="${started ? '' : 'Opening cash'}" placeholder="e.g. Change for the day" />
        <p class="error-text" id="mv-error" hidden></p>
        <div class="actions"><button type="submit">Save</button></div>
      </form>
      <h2>Recent</h2>
      <div class="card">
        ${
          moves.length
            ? `<ul class="list">${moves
                .map(
                  (m) => `<li><div class="grow"><div class="name">${PLACE[m.from]} → ${PLACE[m.to]}${m.note ? ` · <span class="muted">${esc(m.note)}</span>` : ''}</div>
                    <div class="small muted">${dateTime(m.deviceTime)} · ${esc(deviceName(store, m.deviceId))}</div></div>
                    <div class="right"><b>${taka(m.amountPaisa)}</b></div></li>`,
                )
                .join('')}</ul>`
            : '<div class="empty small">Nothing recorded yet.</div>'
        }
        <p class="small muted">A mistake is corrected by recording the opposite move. Every move is kept in the books.</p>
      </div>
      <div class="actions"><a class="btn secondary" href="#/books">Open the books</a></div>`;
  }

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const amountPaisa = parseTaka(data.amount);
    const err = el.querySelector('#mv-error');
    if (!amountPaisa) {
      err.hidden = false;
      err.textContent = 'Enter an amount like 2000 or 150.50.';
      return;
    }
    const [from, to] = data.kind.split('>');
    const note = data.note.trim();
    await store.record(OP.MONEY_MOVE, { from, to, amountPaisa, ...(note ? { note } : {}) });
    toast(`Saved · ${taka(amountPaisa)}`, { success: true });
    draw();
  });

  draw();
}
