// Products: add, edit and deactivate. Every change is an operation in the log.
import { listProducts, OP, parseTaka, randomId } from '@khatasync/core';
import { esc, taka, toast, confirmDialog, productBadge, unitWord } from '../ui.js';

const view = { editing: null, adding: false, showInactive: false };

function productForm(p) {
  const isNew = !p;
  return `
    <form class="card" id="product-form" novalidate>
      <h2 style="margin-top:0">${isNew ? 'Add product' : `Edit ${esc(p.name)}`}</h2>
      <label for="pf-name">Name</label>
      <input id="pf-name" name="name" maxlength="80" required value="${esc(p?.name ?? '')}" placeholder="e.g. Rice 1kg" />
      <label for="pf-unit">Unit</label>
      <input id="pf-unit" name="unit" maxlength="30" required value="${esc(p?.unit ?? 'pcs')}" placeholder="pcs, pack, kg, 250 g" />
      <div class="hint">Quantities are whole units. For loose goods, choose the unit you sell in, e.g. "250 g".</div>
      <label for="pf-price">Selling price (taka)</label>
      <input id="pf-price" name="price" inputmode="decimal" required value="${p ? (p.pricePaisa / 100).toFixed(2) : ''}" placeholder="e.g. 90" />
      ${
        isNew
          ? `<label for="pf-qty">Stock now</label>
             <input id="pf-qty" name="qty" inputmode="numeric" pattern="[0-9]*" value="0" />`
          : ''
      }
      <p class="error-text" id="pf-error" hidden></p>
      <div class="actions">
        <button type="button" class="secondary" data-cancel>Cancel</button>
        <button type="submit">${isNew ? 'Add product' : 'Save changes'}</button>
      </div>
      ${
        !isNew
          ? `<div class="actions"><button type="button" class="${p.active ? 'danger' : 'secondary'}" data-toggle-active>${p.active ? 'Stop selling this product' : 'Sell this product again'}</button></div>`
          : ''
      }
    </form>`;
}

export function render(ctx) {
  if (ctx.params.get('add') === '1') {
    view.adding = true;
    view.editing = null;
  }
  return '<div id="products-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#products-root');
  const all = () => listProducts(ctx.store.replica.ledger, { includeInactive: true });

  function draw() {
    const products = all().filter((p) => view.showInactive || p.active);
    const editing = view.editing ? all().find((p) => p.productId === view.editing) : null;
    const inactive = all().filter((p) => !p.active).length;
    el.innerHTML = `
      <div class="row"><h1 class="grow">Products</h1>${view.adding || editing ? '' : '<button type="button" data-add>+ Add</button>'}</div>
      ${view.adding ? productForm(null) : editing ? productForm(editing) : ''}
      <div class="card">
        ${
          products.length === 0
            ? '<div class="empty"><div class="empty-title">No products yet</div>Tap <b>+ Add</b> to add the things you sell.</div>'
            : `<ul class="list">${products
                .map(
                  (p) => `<li>
                    ${productBadge(p.name, p.productId)}
                    <div class="grow"><div class="name">${esc(p.name)} ${p.active ? '' : '<span class="tag grey">not sold</span>'}</div>
                      <div class="small muted">${taka(p.pricePaisa)} per ${esc(unitWord(p.unit))}</div></div>
                    <div class="right ${p.qty < 0 ? 'negative' : ''}">${p.qty} ${esc(p.unit)}</div>
                    <button type="button" class="ghost" data-edit="${esc(p.productId)}">Edit</button>
                  </li>`,
                )
                .join('')}</ul>`
        }
      </div>
      ${inactive ? `<button type="button" class="ghost" data-inactive>${view.showInactive ? 'Hide' : 'Show'} products not sold (${inactive})</button>` : ''}`;
    el.querySelector('#pf-name')?.focus();
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    // Submit buttons are handled by the form's submit event; re-rendering here would detach the form.
    if (!t || (t.type === 'submit' && t.form)) return;
    if (t.hasAttribute('data-add')) Object.assign(view, { adding: true, editing: null });
    if (t.dataset.edit) Object.assign(view, { adding: false, editing: t.dataset.edit });
    if (t.hasAttribute('data-cancel')) Object.assign(view, { adding: false, editing: null });
    if (t.hasAttribute('data-inactive')) view.showInactive = !view.showInactive;
    if (t.hasAttribute('data-toggle-active')) {
      const p = all().find((x) => x.productId === view.editing);
      if (p.active) {
        const ok = await confirmDialog({
          title: `Stop selling ${p.name}?`,
          message: 'It will no longer appear on the sale screen. Its past sales and stock stay in the records, and you can sell it again later.',
          ok: 'Stop selling',
          danger: true,
        });
        if (!ok) return;
        await ctx.store.record(OP.PRODUCT_DEACTIVATE, { productId: p.productId });
      } else {
        await ctx.store.record(OP.PRODUCT_UPDATE, { productId: p.productId, changes: { active: true } });
      }
      Object.assign(view, { editing: null });
      toast('Saved');
    }
    draw();
  });

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const data = Object.fromEntries(new FormData(form));
    const errorEl = form.querySelector('#pf-error');
    const fail = (msg) => {
      errorEl.hidden = false;
      errorEl.textContent = msg;
    };
    const name = data.name.trim();
    const unit = data.unit.trim();
    const pricePaisa = parseTaka(data.price);
    if (!name) return fail('Enter a product name.');
    if (!unit) return fail('Enter a unit, for example pcs or kg.');
    if (pricePaisa === null) return fail('Enter a price like 90 or 45.50.');
    try {
      if (view.adding) {
        const openingQty = Number(data.qty || 0);
        if (!Number.isSafeInteger(openingQty) || openingQty < 0) return fail('Stock must be a whole number, 0 or more.');
        await ctx.store.record(OP.PRODUCT_CREATE, { productId: randomId(12), name, unit, pricePaisa, openingQty });
        toast(`${name} added`);
      } else {
        const p = all().find((x) => x.productId === view.editing);
        const changes = {};
        if (name !== p.name) changes.name = name;
        if (unit !== p.unit) changes.unit = unit;
        if (pricePaisa !== p.pricePaisa) changes.pricePaisa = pricePaisa;
        if (Object.keys(changes).length) await ctx.store.record(OP.PRODUCT_UPDATE, { productId: p.productId, changes });
        toast('Saved');
      }
      Object.assign(view, { adding: false, editing: null });
      ctx.navigate('#/products', { replace: true });
      draw();
    } catch (error) {
      fail(error.message);
    }
  });

  draw();
}

export function leave() {
  Object.assign(view, { adding: false, editing: null });
}
