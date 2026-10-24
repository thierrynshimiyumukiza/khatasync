// Stock: record arrivals and losses; negative stock is highlighted.
import { listProducts, OP, LOSS_REASONS, averageCost, parseTaka } from '@khatasync/core';
import { esc, toast, productBadge, taka, unitWord } from '../ui.js';
import { oversoldBanner } from './home.js';

const view = { productId: null, kind: null };

export function render() {
  return '<div id="stock-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#stock-root');

  function draw() {
    const products = listProducts(ctx.store.replica.ledger);
    const selected = products.find((p) => p.productId === view.productId);
    el.innerHTML = `
      <h1>Stock</h1>
      ${oversoldBanner(ctx.store.replica.ledger)}
      ${
        selected
          ? `<form class="card" id="stock-form" novalidate>
              <h2 style="margin-top:0">${view.kind === 'receipt' ? 'Stock arrived' : 'Stock lost or damaged'}: ${esc(selected.name)}</h2>
              <label for="sf-qty">Quantity (${esc(selected.unit)})</label>
              <input id="sf-qty" name="qty" inputmode="numeric" pattern="[0-9]*" required />
              ${
                view.kind === 'receipt'
                  ? `<label for="sf-cost">What you paid for all of it (taka) <span class="muted small">(optional)</span></label>
                     <input id="sf-cost" name="cost" inputmode="decimal" placeholder="e.g. 750" />
                     <label for="sf-paid">Paid with</label>
                     <select id="sf-paid" name="paidFrom"><option value="cash">Cash from the drawer</option><option value="mobile">bKash / Nagad</option></select>
                     <div class="hint">Used to work out your profit.${
                       averageCost(ctx.store.replica.ledger, selected.productId) === null
                         ? ''
                         : ` Average cost so far: ${taka(averageCost(ctx.store.replica.ledger, selected.productId))} per ${esc(unitWord(selected.unit))}.`
                     }</div>`
                  : ''
              }
              ${
                view.kind === 'loss'
                  ? `<label for="sf-reason">Reason</label>
                     <select id="sf-reason" name="reason">${LOSS_REASONS.map((r) => `<option value="${r}">${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select>`
                  : ''
              }
              <p class="error-text" id="sf-error" hidden></p>
              <div class="actions"><button type="button" class="secondary" data-cancel>Cancel</button><button type="submit">Save</button></div>
            </form>`
          : ''
      }
      <div class="card">
        ${
          products.length === 0
            ? '<div class="empty"><div class="empty-title">No products yet</div>Add products first, then record stock arriving or lost here.</div>'
            : `<ul class="list">${products
                .map(
                  (p) => `<li>
                    ${productBadge(p.name, p.productId)}
                    <div class="grow"><div class="name">${esc(p.name)}</div>
                      <div class="${p.qty < 0 ? 'negative' : 'muted'} small">${p.qty} ${esc(p.unit)}${p.qty < 0 ? ' · oversold' : ''}</div></div>
                    <button type="button" class="secondary" data-receipt="${esc(p.productId)}" aria-label="Stock arrived for ${esc(p.name)}">+ In</button>
                    <button type="button" class="secondary" data-loss="${esc(p.productId)}" aria-label="Stock lost for ${esc(p.name)}">− Out</button>
                  </li>`,
                )
                .join('')}</ul>`
        }
      </div>`;
    el.querySelector('#sf-qty')?.focus();
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    // Submit buttons are handled by the form's submit event; re-rendering here would detach the form.
    if (!t || (t.type === 'submit' && t.form)) return;
    if (t.dataset.receipt) Object.assign(view, { productId: t.dataset.receipt, kind: 'receipt' });
    if (t.dataset.loss) Object.assign(view, { productId: t.dataset.loss, kind: 'loss' });
    if (t.hasAttribute('data-cancel')) Object.assign(view, { productId: null, kind: null });
    draw();
  });

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const qty = Number(data.qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      const err = el.querySelector('#sf-error');
      err.hidden = false;
      err.textContent = 'Enter a whole number greater than 0.';
      return;
    }
    const cost = (data.cost ?? '').trim();
    const costPaisa = cost ? parseTaka(cost) : undefined;
    if (costPaisa === null) {
      const err = el.querySelector('#sf-error');
      err.hidden = false;
      err.textContent = 'Enter what you paid like 750 or 749.50, or leave it empty.';
      return;
    }
    if (view.kind === 'receipt') await ctx.store.record(OP.STOCK_RECEIPT, { productId: view.productId, qty, ...(costPaisa !== undefined ? { costPaisa, paidFrom: data.paidFrom === 'mobile' ? 'mobile' : 'cash' } : {}) });
    else await ctx.store.record(OP.STOCK_LOSS, { productId: view.productId, qty, reason: data.reason });
    toast('Stock updated');
    Object.assign(view, { productId: null, kind: null });
    draw();
  });

  draw();
}

export function leave() {
  Object.assign(view, { productId: null, kind: null });
}
