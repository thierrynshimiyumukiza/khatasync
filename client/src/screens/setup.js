// First launch: create a shop on the owner phone, or join one from a staff phone.
// Joining is easiest by scanning the QR code shown on the owner's phone.
import { OP } from '@khatasync/core';
import { esc, busy, toast, icon } from '../ui.js';
import { canScan, startScanner, parseJoinLink } from '../qr.js';

let scanner = null;

export function render(ctx) {
  const join = ctx.params.get('mode') === 'join';
  const presetShop = ctx.params.get('shop') ?? '';
  const presetCode = ctx.params.get('code') ?? '';
  const fromQr = Boolean(presetShop && presetCode);
  return `
    <img class="logo" src="/icons/icon-192.png" alt="" />
    <h1 class="center">Welcome to KhataSync</h1>
    <p class="center muted">Record sales and stock on this phone, even without internet. Every phone in the shop stays in step.</p>
    <div class="mode-switch" style="margin:1.1rem 0">
      <button type="button" class="${join ? 'off' : 'on'}" data-mode="create">New shop</button>
      <button type="button" class="${join ? 'on' : 'off'}" data-mode="join">Join a shop</button>
    </div>
    <form class="card" id="setup-form" novalidate>
      ${
        join
          ? `${
              fromQr
                ? '<div class="banner ok" style="margin-bottom:.5rem"><strong>Shop found</strong>Give this phone a name and tap Join shop.</div>'
                : `<p class="muted small">On the owner's phone, open <b>More → Devices</b>. Scan the QR code shown there, or type the shop ID and code.</p>
                   ${canScan() ? `<button type="button" class="secondary block" data-scan>${icon('qr')} Scan QR code</button><div class="scanner" id="scanner" hidden></div>` : ''}`
            }
             <div ${fromQr ? 'hidden' : ''}>
               <label for="shopId">Shop ID</label>
               <input id="shopId" name="shopId" autocomplete="off" autocapitalize="off" spellcheck="false" required value="${esc(presetShop)}" />
               <label for="shopCode">Shop code</label>
               <input id="shopCode" name="shopCode" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required value="${esc(presetCode)}" />
             </div>`
          : `<p class="muted small">Use this on the owner's phone. You can add staff phones afterwards.</p>
             <label for="shopName">Shop name</label>
             <input id="shopName" name="shopName" maxlength="60" required placeholder="e.g. Rahim Store" />
             <label for="ownerName">Your name</label>
             <input id="ownerName" name="ownerName" maxlength="60" required placeholder="e.g. Abdul Rahim" />
             <div class="hint">Shown on every phone in the shop. You can add a logo and your photo later in More → Shop profile.</div>`
      }
      <label for="label">Name for this phone</label>
      <input id="label" name="label" maxlength="40" required placeholder="${join ? 'e.g. Staff phone' : 'e.g. Owner phone'}" />
      <div class="hint">Shown to others so they know which phone recorded a sale.</div>
      <div class="actions"><button type="submit" class="block">${join ? 'Join shop' : 'Create shop'}</button></div>
      ${ctx.online ? '' : '<p class="error-text">You are offline. Setting up needs a connection once; after that the app works offline.</p>'}
    </form>`;
}

export function mount(root, ctx) {
  root.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => ctx.navigate(`#/setup?mode=${b.dataset.mode}`)),
  );

  root.querySelector('[data-scan]')?.addEventListener('click', async (e) => {
    const box = root.querySelector('#scanner');
    const button = e.currentTarget;
    if (scanner) {
      scanner.stop();
      scanner = null;
      box.hidden = true;
      button.innerHTML = `${icon('qr')} Scan QR code`;
      return;
    }
    box.hidden = false;
    button.textContent = 'Cancel scanning';
    scanner = startScanner(box);
    try {
      const text = await scanner.result;
      const found = parseJoinLink(text);
      if (!found) {
        toast('That QR code is not a KhataSync shop code.', { error: true });
      } else if (found.origin !== location.origin) {
        toast('That code is for a different KhataSync address.', { error: true });
      } else {
        root.querySelector('#shopId').value = found.shopId;
        root.querySelector('#shopCode').value = found.shopCode;
        toast('Shop found. Give this phone a name and tap Join shop.', { success: true });
        root.querySelector('#label').focus();
      }
    } catch (error) {
      if (error.message !== 'cancelled') toast('Could not open the camera. You can type the shop ID and code instead.', { error: true, ms: 4000 });
    } finally {
      scanner = null;
      box.hidden = true;
      button.innerHTML = `${icon('qr')} Scan QR code`;
    }
  });

  const form = root.querySelector('#setup-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const label = data.label.trim();
    if (data.shopName !== undefined && (!data.shopName.trim() || !data.ownerName.trim())) {
      return toast('Enter the shop name and your name.', { error: true });
    }
    if (!label) return toast('Please give this phone a name.', { error: true });
    busy(form.querySelector('button[type=submit]'), async () => {
      if (data.shopId !== undefined) {
        if (!data.shopId.trim() || !/^\d{6}$/.test(data.shopCode.trim())) {
          toast('Enter the shop ID and the 6-digit shop code.', { error: true });
          return;
        }
        await ctx.store.joinShop(data.shopId.trim(), data.shopCode.trim(), label);
        toast('Joined. Getting the shop data…', { success: true });
        ctx.navigate('#/sync', { replace: true }); // replace: the code does not stay in history
      } else {
        await ctx.store.createShop(label);
        await ctx.store.record(OP.SHOP_UPDATE, { changes: { shopName: data.shopName.trim(), ownerName: data.ownerName.trim() } });
        toast(`${data.shopName.trim()} created`, { success: true });
        ctx.navigate('#/products?add=1');
      }
    });
  });
}

export function leave() {
  scanner?.stop();
  scanner = null;
}
