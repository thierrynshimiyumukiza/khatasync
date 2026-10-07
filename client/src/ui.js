// Small UI helpers shared by the screens. Plain DOM, no framework.
import { formatTaka, formatBytes } from '@khatasync/core';

export const taka = formatTaka;
export const bytes = formatBytes;

export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function timeAgo(ts, now = Date.now()) {
  if (!ts) return 'never';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function clockTime(ts) {
  return new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function dateTime(ts) {
  return new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function dayRange(dateString) {
  const [y, m, d] = dateString.split('-').map(Number);
  const from = new Date(y, m - 1, d).getTime();
  return [from, new Date(y, m - 1, d + 1).getTime()];
}

export function todayString(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function seconds(ms) {
  if (ms === null || ms === undefined) return null;
  if (ms < 1000) return 'under 1 second';
  const s = Math.round(ms / 1000);
  return s < 60 ? `about ${s} second${s === 1 ? '' : 's'}` : `about ${Math.round(s / 60)} min`;
}

/** Human name for a device: this phone, a known label, or a short code. */
export function deviceName(store, deviceId) {
  if (deviceId === store.device.deviceId) return 'This phone';
  return store.deviceLabels?.[deviceId] ?? `Phone ${deviceId.slice(0, 4)}`;
}

export function toast(message, { error = false, ms = 2600 } = {}) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

/** Confirmation that says what will happen. Resolves true or false. */
export function confirmDialog({ title, message, ok = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">${esc(title)}</h2>
        <p>${esc(message)}</p>
        <div class="actions">
          <button type="button" class="secondary" data-act="cancel">Cancel</button>
          <button type="button" class="${danger ? 'danger' : ''}" data-act="ok">${esc(ok)}</button>
        </div>
      </div>`;
    const done = (value) => {
      overlay.remove();
      resolve(value);
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) done(false);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act) done(act === 'ok');
    });
    document.body.append(overlay);
    overlay.querySelector('[data-act="ok"]').focus();
  });
}

/** Ask for one value. Resolves the text, or null if cancelled. */
export function inputDialog({ title, label, value = '', hint = '', inputmode = 'text', ok = 'Save' }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">${esc(title)}</h2>
        <label for="dlg-input">${esc(label)}</label>
        <input id="dlg-input" inputmode="${esc(inputmode)}" autocomplete="off" value="${esc(value)}" />
        ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
        <div class="actions">
          <button type="button" class="secondary" data-act="cancel">Cancel</button>
          <button type="submit">${esc(ok)}</button>
        </div>
      </form>`;
    const input = overlay.querySelector('input');
    const done = (v) => {
      overlay.remove();
      resolve(v);
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-act="cancel"]')) done(null);
    });
    overlay.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      done(input.value);
    });
    document.body.append(overlay);
    input.focus();
    input.select();
  });
}

/** Run an async action from a button, with a busy state and error toast. */
export async function busy(button, fn) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Please wait…';
  try {
    return await fn();
  } catch (error) {
    toast(friendlyError(error), { error: true, ms: 4000 });
    return undefined;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

export function friendlyError(error) {
  const msg = String(error?.message ?? error);
  if (error?.status === 401) return 'Shop ID or shop code is not correct.';
  if (error?.status === 403) return 'This phone is not allowed in this shop any more.';
  if (/fetch|network|Failed to fetch|Load failed|offline/i.test(msg)) return 'No connection to the server. Your data is safe on this phone.';
  return msg;
}

const ICONS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  sell: '<path d="M6 6h15l-1.5 9h-12z"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M6 6L5 3H2"/>',
  products: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
  sync: '<path d="M4 12a8 8 0 0 1 13.7-5.7L20 8"/><path d="M20 4v4h-4"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16"/><path d="M4 20v-4h4"/>',
  more: '<circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}
