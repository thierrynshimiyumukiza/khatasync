// Record sale: tap products, set quantities on the keypad, confirm.
// The sale is shown as recorded only after it is stored on the phone.
import { listProducts, OP, parseTaka } from '@khatasync/core';
import { esc, taka, toast, inputDialog } from '../ui.js';

const state = { lines: [], active: -1, keypadFresh: true };

function reset() {
  state.lines = [];
  state.active = -1;
  state.keypadFresh = true;
}

export function render() {
  return '<div id="sell-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#sell-root');
  const products = () => listProducts(ctx.store.replica.ledger);
  const byId = () => Object.fromEntries(products().map((p) => [p.productId, p]));

  const lineTotal = (l) => l.qty * l.pricePaisa;
  const total = () => state.lines.reduce((a, l) => a + lineTotal(l), 0);

  function draw() {
    const list = products();
    const known = byId();
    state.lines = state.lines.filter((l) => known[l.productId]);
    if (state.active >= state.lines.length) state.active = state.lines.length - 1;
    const active = state.lines[state.active];
    el.innerHTML = `
      <h1>Record sale</h1>
      ${
        list.length === 0
          ? '<div class="card"><p>No products yet.</p><a class="btn block" href="#/products?add=1">Add a product</a></div>'
          : `<div class="grid">${list
              .map(
                (p) => `<button type="button" class="product-btn ${state.lines.some((l) => l.productId === p.productId) ? 'selected' : ''}" data-add="${esc(p.productId)}">
                  ${esc(p.name)}
                  <span class="small">${taka(p.pricePaisa)} · ${p.qty < 0 ? `<span class="negative">${p.qty}</span>` : p.qty} ${esc(p.unit)}</span>
                </button>`,
              )
              .join('')}</div>`
      }
      ${
        state.lines.length
          ? `<h2>This sale</h2>
             <div class="card">
               ${state.lines
                 .map((l, i) => {
                   const p = known[l.productId];
                   const overridden = l.pricePaisa !== p.pricePaisa;
                   return `<div class="cart-line ${i === state.active ? 'active' : ''}" data-line="${i}">
                     <div class="grow"><div class="name">${esc(p.name)}</div>
                       <div class="small muted">${l.qty} × ${taka(l.pricePaisa)}${overridden ? ' <span class="tag warn">price changed</span>' : ''}</div></div>
                     <div class="right"><b>${taka(lineTotal(l))}</b></div>
                     <button type="button" class="ghost" data-remove="${i}" aria-label="Remove ${esc(p.name)}">✕</button>
                   </div>`;
                 })
                 .join('')}
             </div>
             ${
               active
                 ? `<div class="card">
                      <div class="row"><div class="grow muted">Quantity of ${esc(known[active.productId].name)}</div>
                        <button type="button" class="ghost" data-price>Change price</button></div>
                      <div class="qty-display" aria-live="polite">${active.qty}</div>
                      <div class="keypad">
                        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-key="${n}">${n}</button>`).join('')}
                        <button type="button" data-key="clear" aria-label="Clear">C</button><button type="button" data-key="0">0</button><button type="button" data-key="back" aria-label="Delete last digit">⌫</button>
                      </div>
                    </div>`
                 : ''
             }
             <div class="total-bar">
               <div class="stat"><span>Total</span><span class="value">${taka(total())}</span></div>
               <div class="actions"><button type="button" class="secondary" data-cancel>Clear</button><button type="button" data-confirm ${total() > 0 && state.lines.every((l) => l.qty > 0) ? '' : 'disabled'}>Confirm sale</button></div>
             </div>`
          : list.length
            ? '<p class="muted center" style="margin-top:16px">Tap a product to add it.</p>'
            : ''
      }`;
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.add) {
      const id = t.dataset.add;
      const i = state.lines.findIndex((l) => l.productId === id);
      if (i >= 0) {
        state.lines[i].qty += 1;
        state.active = i;
      } else {
        state.lines.push({ productId: id, qty: 1, pricePaisa: byId()[id].pricePaisa });
        state.active = state.lines.length - 1;
      }
      state.keypadFresh = true;
    }
    if (t.dataset.remove !== undefined) {
      state.lines.splice(Number(t.dataset.remove), 1);
      state.active = state.lines.length - 1;
    }
    if (t.dataset.key) {
      const line = state.lines[state.active];
      const k = t.dataset.key;
      let s = state.keypadFresh ? '' : String(line.qty);
      if (k === 'clear') s = '';
      else if (k === 'back') s = String(line.qty).slice(0, -1);
      else s = (s + k).replace(/^0+/, '').slice(0, 5);
      line.qty = Number(s || 0);
      state.keypadFresh = false;
    }
    if (t.hasAttribute('data-price')) {
      const line = state.lines[state.active];
      const input = await inputDialog({
        title: 'Price for this sale',
        label: 'Price per unit (taka)',
        value: (line.pricePaisa / 100).toFixed(2),
        hint: `Normal price is ${taka(byId()[line.productId].pricePaisa)}. The product's price is not changed.`,
        inputmode: 'decimal',
      });
      if (input !== null) {
        const paisa = parseTaka(input);
        if (paisa === null) toast('Enter a price like 45 or 45.50', { error: true });
        else line.pricePaisa = paisa; // Recorded with this sale only
      }
    }
    if (t.hasAttribute('data-cancel')) reset();
    if (t.hasAttribute('data-confirm')) {
      t.disabled = true;
      try {
        const op = await ctx.store.record(OP.SALE_RECORD, {
          lines: state.lines.map((l) => ({ productId: l.productId, qty: l.qty, pricePaisa: l.pricePaisa })),
        });
        reset();
        toast(`Sale recorded: ${taka(op.payload.totalPaisa)}`);
      } catch (error) {
        toast(`Could not save the sale: ${error.message}`, { error: true, ms: 5000 });
      }
    }
    draw();
  });

  el.addEventListener('click', (e) => {
    const row = e.target.closest('[data-line]');
    if (row && !e.target.closest('button')) {
      state.active = Number(row.dataset.line);
      state.keypadFresh = true;
      draw();
    }
  });

  draw();
}
