// First launch: create a shop on the owner phone, or join one from a staff phone.
import { esc, busy, toast } from '../ui.js';

export function render(ctx) {
  const join = ctx.params.get('mode') === 'join';
  const presetShop = ctx.params.get('shop') ?? '';
  return `
    <img class="logo" src="./icons/icon-192.png" alt="" />
    <h1 class="center">Welcome to KhataSync</h1>
    <p class="center muted">Record sales and stock on this phone, even without internet. Every phone in the shop stays in step.</p>
    <div class="mode-switch" style="margin:18px 0">
      <button type="button" class="${join ? 'off' : 'on'}" data-mode="create">New shop</button>
      <button type="button" class="${join ? 'on' : 'off'}" data-mode="join">Join a shop</button>
    </div>
    <form class="card" id="setup-form" novalidate>
      ${
        join
          ? `<p class="muted small">Ask the shop owner to open <b>More → Devices</b> on their phone. It shows the shop ID and shop code.</p>
             <label for="shopId">Shop ID</label>
             <input id="shopId" name="shopId" autocomplete="off" autocapitalize="off" spellcheck="false" required value="${esc(presetShop)}" />
             <label for="shopCode">Shop code</label>
             <input id="shopCode" name="shopCode" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required />`
          : '<p class="muted small">Use this on the owner\'s phone. You can add staff phones afterwards.</p>'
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
  const form = root.querySelector('#setup-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const label = data.label.trim();
    if (!label) return toast('Please give this phone a name.', { error: true });
    busy(form.querySelector('button[type=submit]'), async () => {
      if (data.shopId !== undefined) {
        if (!data.shopId.trim() || !/^\d{6}$/.test(data.shopCode.trim())) {
          toast('Enter the shop ID and the 6-digit shop code.', { error: true });
          return;
        }
        await ctx.store.joinShop(data.shopId.trim(), data.shopCode.trim(), label);
        toast('Joined. Getting the shop data…');
        ctx.navigate('#/sync');
      } else {
        await ctx.store.createShop(label);
        toast('Shop created');
        ctx.navigate('#/products?add=1');
      }
    });
  });
}
