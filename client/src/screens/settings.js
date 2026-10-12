// Settings for this phone: appearance and text size.
import { getPrefs, setPref } from '../prefs.js';

function segmented(name, value, options) {
  return `<div class="segmented" role="radiogroup" aria-label="${name}">${options
    .map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === value}" class="${v === value ? 'on' : ''}" data-pref="${name}" data-value="${v}">${label}</button>`)
    .join('')}</div>`;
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
    <p class="small muted center">These settings apply to this phone only.</p>`;
}

export function mount(root, ctx) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pref]');
    if (!b) return;
    setPref(b.dataset.pref, b.dataset.value);
    ctx.rerender();
  });
}
