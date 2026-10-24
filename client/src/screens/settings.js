// Settings for this phone: appearance, text size, and the app version with an update check.
import { getPrefs, setPref } from '../prefs.js';
import { toast } from '../ui.js';

function segmented(name, value, options) {
  return `<div class="segmented" role="radiogroup" aria-label="${name}">${options
    .map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === value}" class="${v === value ? 'on' : ''}" data-pref="${name}" data-value="${v}">${label}</button>`)
    .join('')}</div>`;
}

/** The version this phone runs: the name of the service worker's cache ("khatasync-shell-<version>"). */
async function installedVersion() {
  try {
    const keys = await caches.keys();
    return keys.find((k) => k.startsWith('khatasync-shell-'))?.slice('khatasync-shell-'.length) ?? null;
  } catch {
    return null;
  }
}

export function render() {
  const prefs = getPrefs();
  return `
    <h1>Settings</h1>
    <h2>Appearance</h2>
    <div class="card">
      ${segmented('theme', prefs.theme, [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']])}
      <p class="small muted">Automatic follows the phone's setting. Dark is easier on the eyes at night and saves battery on many phones.</p>
    </div>
    <h2>Text size</h2>
    <div class="card">
      ${segmented('text', prefs.text, [['normal', 'Normal'], ['large', 'Large']])}
      <p class="small muted">Large makes all text and buttons bigger.</p>
    </div>
    <h2>App version</h2>
    <div class="card">
      <div class="stat"><span class="muted">This phone runs</span><b id="app-version">…</b></div>
      <div class="actions"><button type="button" class="secondary" data-update>Check for update</button></div>
      <p class="small muted">Needs a connection to the shop server. When a new version is found, a Reload button appears.</p>
    </div>
    <p class="small muted center">These settings apply to this phone only.</p>`;
}

export function mount(root, ctx) {
  installedVersion().then((v) => {
    const el = root.querySelector('#app-version');
    if (el) el.textContent = v ?? 'development build';
  });
  root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-update]')) {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (!reg) return toast('Updates are checked automatically in the installed app.');
      const before = await installedVersion();
      try {
        await reg.update();
      } catch {
        return toast('Could not reach the shop server. Check the connection and that the server is running.', { error: true, ms: 4500 });
      }
      // A new version installs in a moment and then shows the Reload banner.
      setTimeout(async () => {
        if (reg.installing || reg.waiting || (await installedVersion()) !== before) return;
        toast('This phone already has the newest version.', { success: true });
      }, 1500);
      return;
    }
    const b = e.target.closest('[data-pref]');
    if (!b) return;
    setPref(b.dataset.pref, b.dataset.value);
    ctx.rerender();
  });
}
