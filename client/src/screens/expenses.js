// Expenses: money spent on running the shop (rent, electricity, transport...). Used for profit.
import { OP, EXPENSE_CATEGORIES, expensesBetween, parseTaka } from '@khatasync/core';
import { esc, taka, toast, clockTime, deviceName, dayRange, todayString, dayPicker, bindDayPicker, confirmDialog, icon } from '../ui.js';

const LABELS = { rent: 'Rent', electricity: 'Electricity', transport: 'Transport', wages: 'Wages', supplies: 'Shop supplies', other: 'Other' };
let day = null;

export function render() {
  return '<div id="expenses-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#expenses-root');
  const { store } = ctx;
  day ??= todayString();

  function draw() {
    const [from, to] = dayRange(day);
    const list = expensesBetween(store.replica.ledger, from, to);
    el.innerHTML = `
      <h1>Expenses</h1>
      <form class="card" id="expense-form" novalidate>
        <h2 class="card-title" style="margin-top:0">${icon('wallet')} Money spent</h2>
        <label for="ex-amount">Amount (taka)</label>
        <input id="ex-amount" name="amount" inputmode="decimal" required placeholder="e.g. 500" />
        <label for="ex-category">For</label>
        <select id="ex-category" name="category">${EXPENSE_CATEGORIES.map((c) => `<option value="${c}">${LABELS[c]}</option>`).join('')}</select>
        <label for="ex-paid">Paid from</label>
        <select id="ex-paid" name="paidFrom"><option value="cash">Cash drawer</option><option value="mobile">bKash / Nagad</option><option value="petty">Petty cash</option></select>
        <label for="ex-note">Note <span class="muted small">(optional)</span></label>
        <input id="ex-note" name="note" maxlength="120" placeholder="e.g. Rickshaw to the wholesale market" />
        <p class="error-text" id="ex-error" hidden></p>
        <div class="actions"><button type="submit">Save expense</button></div>
      </form>
      ${dayPicker('ex-day', day)}
      <div class="card">
        <div class="stat"><span class="muted">Spent on this day</span><span class="value">${taka(list.totalPaisa)}</span></div>
        ${
          list.expenses.length
            ? `<ul class="list">${list.expenses
                .map(
                  (x) => `<li><div class="grow"><div class="name">${LABELS[x.category] ?? esc(x.category)}${x.note ? ` · <span class="muted">${esc(x.note)}</span>` : ''}</div>
                    <div class="small muted">${clockTime(x.deviceTime)} · ${esc(deviceName(store, x.deviceId))}${x.reversedBy ? ' · <span class="tag grey">removed</span>' : ''}</div></div>
                    <div class="right">${x.reversedBy ? `<s class="muted">${taka(x.amountPaisa)}</s>` : `<b>${taka(x.amountPaisa)}</b>`}</div>
                    ${x.reversedBy ? '' : `<button type="button" class="ghost" data-remove="${esc(x.key)}">Remove</button>`}</li>`,
                )
                .join('')}</ul>`
            : '<div class="empty small">No expenses on this day.</div>'
        }
      </div>
      <p class="small muted center">Expenses are taken off your profit in Reports. They sync to every phone.</p>`;
  }

  bindDayPicker(el, () => day, (d) => {
    day = d;
    draw();
  });

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const amountPaisa = parseTaka(data.amount);
    const err = el.querySelector('#ex-error');
    if (!amountPaisa) {
      err.hidden = false;
      err.textContent = 'Enter an amount like 500 or 45.50.';
      return;
    }
    const note = data.note.trim();
    await store.record(OP.EXPENSE_RECORD, { amountPaisa, category: data.category, paidFrom: data.paidFrom, ...(note ? { note } : {}) });
    toast(`Expense saved · ${taka(amountPaisa)}`, { success: true });
    day = todayString();
    draw();
  });

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-remove]');
    if (!t) return;
    const ok = await confirmDialog({ title: 'Remove this expense?', message: 'It stays in the records, marked as removed, and no longer counts.', ok: 'Remove', danger: true });
    if (!ok) return;
    const [deviceId, seq] = t.dataset.remove.split('#');
    await store.record(OP.EXPENSE_REVERSE, { expense: { deviceId, seq: Number(seq) } });
    draw();
  });

  draw();
}
