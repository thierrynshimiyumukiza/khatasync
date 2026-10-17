// Products: add, edit and deactivate. Every change is an operation in the log.
import { listProducts, OP, parseTaka, randomId } from '@khatasync/core';
import { esc, taka, toast, confirmDialog, productBadge, unitWord, icon, enableSwipe } from '../ui.js';
import { productPhoto, shrinkImage, savePhoto, removePhoto } from '../photos.js';

const view = { editing: null, adding: false, showInactive: false, pendingPhoto: null };

function thumb(p) {
  const photo = productPhoto(p.productId);
  return photo ? `<img class="badge photo" src="${photo}" alt="" />` : productBadge(p.name, p.productId);
}

/** Optional photo: shown in the form, kept on this phone only. */
function photoField(p) {
  const src = view.pendingPhoto ?? (p ? productPhoto(p.productId) : null);
  return `
    <label>Photo <span class="muted small">(optional, stays on this phone)</span></label>
    <div class="photo-pick">
      ${src ? `<img class="badge photo big-badge" src="${src}" alt="Product photo" />` : `<span class="badge big-badge empty-photo">${icon('camera')}</span>`}
      <label class="btn secondary file-btn">${icon('camera')} Take photo
        <input type="file" accept="image/*" capture="environment" id="pf-photo-camera" hidden />
      </label>
      <label class="btn secondary file-btn">${icon('image')} Choose from gallery
        <input type="file" accept="image/*" id="pf-photo-gallery" hidden />
      </label>
      ${src ? '<button type="button" class="ghost" data-remove-photo>Remove</button>' : ''}
    </div>`;
}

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
      ${photoField(p)}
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
      <div class="row"><h1 class="grow">Products</h1>${view.adding || editing ? '' : `<button type="button" data-add>${icon('plus')} Add</button>`}</div>
      ${view.adding ? productForm(null) : editing ? productForm(editing) : ''}
      <div class="card">
        ${
          products.length === 0
            ? `<div class="empty"><div class="empty-icon">${icon('box')}</div><div class="empty-title">No products yet</div>Tap <b>Add</b> to add the things you sell.</div>`
            : `<ul class="list">${products
                .map(
                  (p) => `<li data-swipe="${esc(p.productId)}" data-swipe-label="Edit">
                    ${thumb(p)}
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
    if (t.hasAttribute('data-cancel')) Object.assign(view, { adding: false, editing: null, pendingPhoto: null });
    if (t.hasAttribute('data-inactive')) view.showInactive = !view.showInactive;
    if (t.hasAttribute('data-remove-photo')) {
      if (view.editing) await removePhoto(ctx.store.db, view.editing);
      view.pendingPhoto = null;
    }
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

  // Photo: shrink it; existing products save at once, new ones when they are added.
  el.addEventListener('change', async (e) => {
    // Two pickers: the camera (capture) and the gallery (no capture, so Android shows the photo library).
    if (!e.target.id?.startsWith('pf-photo-') || !e.target.files?.[0]) return;
    try {
      const dataUrl = await shrinkImage(e.target.files[0]);
      if (view.editing) {
        await savePhoto(ctx.store.db, view.editing, dataUrl);
        toast('Photo saved', { success: true });
      } else view.pendingPhoto = dataUrl;
      draw();
    } catch (error) {
      toast(error.message, { error: true });
    }
  });

  // Swipe a product to the left to edit it (the Edit button does the same).
  enableSwipe(el, (productId) => {
    Object.assign(view, { adding: false, editing: productId });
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
        const productId = randomId(12);
        await ctx.store.record(OP.PRODUCT_CREATE, { productId, name, unit, pricePaisa, openingQty });
        if (view.pendingPhoto) await savePhoto(ctx.store.db, productId, view.pendingPhoto);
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
      Object.assign(view, { adding: false, editing: null, pendingPhoto: null });
      ctx.navigate('#/products', { replace: true });
      draw();
    } catch (error) {
      fail(error.message);
    }
  });

  draw();
}

export function leave() {
  Object.assign(view, { adding: false, editing: null, pendingPhoto: null });
}
