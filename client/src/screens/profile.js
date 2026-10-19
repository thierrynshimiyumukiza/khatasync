// Shop profile: shop name, owner, contact details, logo and owner photo.
// Edited on the owner's phone and shared with every phone through the operation log; photos
// travel separately (see photos.js). Staff phones see the profile but cannot change it.
import { OP, shopProfile } from '@khatasync/core';
import { esc, toast, avatar, photoPicker, icon } from '../ui.js';
import { photoById, shrinkImage, storePhoto } from '../photos.js';

// Photos chosen in the form but not saved yet: a data URL, or null for "remove".
const pending = {};

const PHOTO_FIELDS = { 'sp-logo': 'logo', 'sp-owner': 'ownerPhoto' };

export function render() {
  return '<div id="profile-root"></div>';
}

function readOnly(profile) {
  const row = (label, value) => (value ? `<div class="kv"><span>${label}</span><b>${esc(value)}</b></div>` : '');
  return `
    <div class="card profile-card">
      ${avatar(profile.logo, 'store', { big: true, square: true, label: 'Shop logo' })}
      <div class="grow"><div class="name">${esc(profile.shopName || 'Shop name not set yet')}</div>
        ${profile.address ? `<div class="small muted">${esc(profile.address)}</div>` : ''}</div>
    </div>
    <div class="card profile-card">
      ${avatar(profile.ownerPhoto, 'user', { big: true, label: 'Owner photo' })}
      <div class="grow"><div class="small muted">Owner</div><div class="name">${esc(profile.ownerName || 'Not set yet')}</div></div>
    </div>
    <div class="card">${row('Phone', profile.phone)}${row('Message on receipts', profile.note)}${
      profile.phone || profile.note ? '' : '<p class="small muted" style="margin:0">No contact details yet.</p>'
    }</div>
    <p class="small muted center">Only the owner's phone can change these details.</p>`;
}

function form(profile) {
  const src = (prefix) => (prefix in pending ? pending[prefix] : photoById(profile[PHOTO_FIELDS[prefix]]));
  return `
    <form class="card" id="profile-form" novalidate>
      <h2 class="card-title" style="margin-top:0">${icon('store')} Shop</h2>
      <label for="sp-shop">Shop name</label>
      <input id="sp-shop" name="shopName" maxlength="60" required value="${esc(profile.shopName ?? '')}" placeholder="e.g. Rahim Store" />
      <label>Logo <span class="muted small">(optional)</span></label>
      ${photoPicker('sp-logo', src('sp-logo'), { emptyIcon: 'store' })}
      <label for="sp-address">Address <span class="muted small">(optional)</span></label>
      <input id="sp-address" name="address" maxlength="200" value="${esc(profile.address ?? '')}" placeholder="e.g. 12 Mirpur Road, Dhaka" />
      <label for="sp-note">Message on receipts <span class="muted small">(optional)</span></label>
      <input id="sp-note" name="note" maxlength="120" value="${esc(profile.note ?? '')}" placeholder="e.g. Thank you, come again" />

      <h2 class="card-title" style="margin-top:1.4rem">${icon('user')} Owner</h2>
      <label for="sp-owner-name">Your name</label>
      <input id="sp-owner-name" name="ownerName" maxlength="60" required value="${esc(profile.ownerName ?? '')}" placeholder="e.g. Abdul Rahim" />
      <label>Your photo <span class="muted small">(optional)</span></label>
      ${photoPicker('sp-owner', src('sp-owner'), { round: true, emptyIcon: 'user' })}
      <label for="sp-phone">Phone number <span class="muted small">(optional)</span></label>
      <input id="sp-phone" name="phone" type="tel" inputmode="tel" maxlength="20" value="${esc(profile.phone ?? '')}" placeholder="e.g. 01712 345678" />
      <div class="hint">Shown on reports and to staff phones. It is not sent anywhere else.</div>

      <p class="error-text" id="sp-error" hidden></p>
      <div class="actions"><button type="submit" class="block">Save shop profile</button></div>
    </form>
    <p class="small muted center">These details reach every phone in the shop at the next sync.</p>`;
}

export function mount(root, ctx) {
  const el = root.querySelector('#profile-root');
  const { store } = ctx;
  const owner = store.device.isOwner;

  function draw() {
    const profile = shopProfile(store.replica.ledger);
    el.innerHTML = `<h1>Shop profile</h1>${owner ? form(profile) : readOnly(profile)}`;
  }

  // Redraw only the picker, so typed but unsaved text stays in the form.
  function redrawPicker(prefix) {
    const profile = shopProfile(store.replica.ledger);
    const src = prefix in pending ? pending[prefix] : photoById(profile[PHOTO_FIELDS[prefix]]);
    el.querySelector(`[data-picker="${prefix}"]`).outerHTML = photoPicker(prefix, src, prefix === 'sp-owner' ? { round: true, emptyIcon: 'user' } : { emptyIcon: 'store' });
  }

  el.addEventListener('change', async (e) => {
    const prefix = Object.keys(PHOTO_FIELDS).find((p) => e.target.id?.startsWith(`${p}-`));
    if (!prefix || !e.target.files?.[0]) return;
    try {
      pending[prefix] = await shrinkImage(e.target.files[0]);
      redrawPicker(prefix);
    } catch (error) {
      toast(error.message, { error: true });
    }
  });

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove-photo]');
    if (!b) return;
    pending[b.dataset.removePhoto] = null;
    redrawPicker(b.dataset.removePhoto);
  });

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const errorEl = el.querySelector('#sp-error');
    const fail = (msg) => {
      errorEl.hidden = false;
      errorEl.textContent = msg;
    };
    const next = {
      shopName: data.shopName.trim(),
      ownerName: data.ownerName.trim(),
      address: data.address.trim(),
      note: data.note.trim(),
      phone: data.phone.trim(),
    };
    if (!next.shopName) return fail('Enter the shop name.');
    if (!next.ownerName) return fail('Enter your name.');
    if (!/^[0-9+\-\s()]*$/.test(next.phone)) return fail('A phone number can only have digits, spaces, +, - and brackets.');
    try {
      for (const [prefix, field] of Object.entries(PHOTO_FIELDS)) {
        if (prefix in pending) next[field] = pending[prefix] ? await storePhoto(store, pending[prefix]) : null;
      }
      // Only fields that changed are recorded; a field never set counts as empty.
      const current = shopProfile(store.replica.ledger);
      const blank = (k) => (Object.values(PHOTO_FIELDS).includes(k) ? null : '');
      const changes = Object.fromEntries(Object.entries(next).filter(([k, v]) => (current[k] ?? blank(k)) !== v));
      if (Object.keys(changes).length) await store.record(OP.SHOP_UPDATE, { changes });
      for (const k of Object.keys(pending)) delete pending[k];
      toast('Shop profile saved', { success: true });
      draw();
    } catch (error) {
      fail(error.message);
    }
  });

  draw();
}

export function leave() {
  for (const k of Object.keys(pending)) delete pending[k];
}
