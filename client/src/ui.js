// Small UI helpers shared by the screens. Plain DOM, no framework.
import { formatTaka, formatBytes } from '@khatasync/core';
import { productPhoto, photoById } from './photos.js';

export const bytes = formatBytes;

/** Taka for display: "৳90" for whole taka, "৳90.50" otherwise. */
export function taka(paisa) {
  const text = formatTaka(paisa);
  return paisa % 100 === 0 ? text.replace(/\.00$/, '') : text;
}

/** "piece" instead of the abbreviation "pcs" when a unit is read as a word. */
export function unitWord(unit) {
  return /^(pcs?|pieces?)$/i.test(String(unit).trim()) ? 'piece' : unit;
}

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

export function shiftDay(dateString, days) {
  const [y, m, d] = dateString.split('-').map(Number);
  return todayString(new Date(y, m - 1, d + days).getTime());
}

/** "Today", "Yesterday" or "Fri, 10 Oct 2026", always day before month. */
export function dayLabel(dateString) {
  if (dateString === todayString()) return 'Today';
  if (dateString === shiftDay(todayString(), -1)) return 'Yesterday';
  const [y, m, d] = dateString.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** A day picker: previous / next arrows and a calendar, shown as "Today" or "Fri, 10 Oct 2026". */
export function dayPicker(id, dateString) {
  const isToday = dateString === todayString();
  return `
    <div class="day-picker" data-day-picker="${esc(id)}">
      <button type="button" class="icon-btn" data-day-step="-1" aria-label="Previous day">${icon('back')}</button>
      <label class="day-label">
        <span>${esc(dayLabel(dateString))}</span>
        <input type="date" id="${esc(id)}" value="${esc(dateString)}" max="${todayString()}" aria-label="Choose a day" />
      </label>
      <button type="button" class="icon-btn" data-day-step="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>${icon('forward')}</button>
    </div>`;
}

/** Wire a dayPicker inside `root`; calls onChange(newDateString). */
export function bindDayPicker(root, current, onChange) {
  root.addEventListener('click', (e) => {
    const step = e.target.closest('[data-day-step]')?.dataset.dayStep;
    if (!step) return;
    const next = shiftDay(current(), Number(step));
    if (next <= todayString()) onChange(next);
  });
  root.addEventListener('change', (e) => {
    if (e.target.closest('[data-day-picker]') && e.target.value) onChange(e.target.value);
  });
}

export function seconds(ms) {
  if (ms === null || ms === undefined) return null;
  if (ms < 1000) return 'under 1 second';
  const s = Math.round(ms / 1000);
  return s < 60 ? `about ${s} second${s === 1 ? '' : 's'}` : `about ${Math.round(s / 60)} min`;
}

/** Compact duration for tables: "<1 s", "4 s", "2 min". */
export function shortDuration(ms) {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return '<1 s';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/**
 * One connection state for every screen, so the status bar and the cards never disagree.
 * "online" means the phone has a network AND the server answered the last request.
 */
export function connectionState(store, online) {
  if (!online) return { key: 'offline', label: 'Offline', detail: 'No internet on this phone. Sales are still saved here.' };
  if (store.serverReachable === false) return { key: 'unreachable', label: 'Server not reachable', detail: 'The phone has internet but the shop server did not answer. Sales are still saved here.' };
  return { key: 'online', label: 'Online', detail: 'Connected to the shop server.' };
}

/** Name for a device: this phone, a known label, or a short code. */
export function deviceName(store, deviceId) {
  if (deviceId === store.device.deviceId) return 'This phone';
  return store.deviceLabels?.[deviceId] ?? `Phone ${deviceId.slice(0, 4)}`;
}

/**
 * A product's photo, or a coloured badge with its initials, so products are recognisable at a
 * glance on every screen. `big` is the larger size used in dialogs and forms.
 */
export function productBadge(name, productId, { big = false } = {}) {
  const photo = productPhoto(productId);
  if (photo) return `<img class="badge photo${big ? ' big-badge' : ''}" src="${photo}" alt="" />`;
  // Ignore sizes and numbers ("1kg", "400g", "30") so "Beans 1kg" becomes "BE", not "B1".
  const words = String(name).trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  const base = words.length ? words : [String(name).trim()];
  const initials = (base.length > 1 ? base[0][0] + base[1][0] : base[0].slice(0, 2)).toUpperCase();
  let h = 0;
  for (const c of String(productId)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="badge${big ? ' big-badge' : ''}" style="--hue:${h % 360}" aria-hidden="true">${esc(initials)}</span>`;
}

/** Small tags after a sale: its WhatsApp order, and why it no longer counts (reversed or accepted twice). */
export function saleTags(s) {
  let out = '';
  if (s.orderId) out += ` · <span class="tag">order #${esc(s.orderId)}</span>`;
  if (s.duplicate) out += ' · <span class="tag warn">accepted twice, not counted</span>';
  else if (s.reversedBy) out += ' · <span class="tag grey">reversed</span>';
  return out;
}

/** A round photo (owner, logo) by identifier, or an icon in its place. */
export function avatar(photoId, fallbackIcon, { big = false, square = false, label = '' } = {}) {
  const src = photoById(photoId);
  const cls = `avatar${big ? ' big-avatar' : ''}${square ? ' square' : ''}`;
  return src
    ? `<img class="${cls}" src="${src}" alt="${esc(label)}" />`
    : `<span class="${cls} empty-photo" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${icon(fallbackIcon)}</span>`;
}

/**
 * Two pickers for one photo: the camera, and the gallery. The gallery input must not have
 * `capture`, or Android opens the camera and offers no photo library.
 * Inputs are `${prefix}-camera` and `${prefix}-gallery`; Remove has data-remove-photo="prefix".
 */
export function photoPicker(prefix, src, { round = false, emptyIcon = 'camera' } = {}) {
  const cls = round ? 'avatar big-avatar' : 'badge photo big-badge';
  return `<div class="photo-pick" data-picker="${prefix}">
      ${src ? `<img class="${cls}" src="${src}" alt="" />` : `<span class="${round ? 'avatar big-avatar' : 'badge big-badge'} empty-photo" aria-hidden="true">${icon(emptyIcon)}</span>`}
      <label class="btn secondary file-btn">${icon('camera')} Take photo
        <input type="file" accept="image/*" capture="environment" id="${prefix}-camera" hidden />
      </label>
      <label class="btn secondary file-btn">${icon('image')} Choose from gallery
        <input type="file" accept="image/*" id="${prefix}-gallery" hidden />
      </label>
      ${src ? `<button type="button" class="ghost" data-remove-photo="${prefix}">Remove</button>` : ''}
    </div>`;
}

/** A short vibration where the phone supports it. */
export function haptic(pattern = 25) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // not supported: ignore
  }
}

/**
 * Show a short message. `action` adds a button such as Undo: { label, onClick }.
 * `success` shows a tick.
 */
export function toast(message, { error = false, success = false, ms = 2600, action = null } = {}) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}${success ? ' success' : ''}`;
  el.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  if (success) el.insertAdjacentHTML('afterbegin', '<span class="tick" aria-hidden="true">✓</span>');
  el.append(text);
  let timer;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-action';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      clearTimeout(timer);
      el.remove();
      action.onClick();
    });
    el.append(b);
  }
  document.body.append(el);
  timer = setTimeout(() => el.remove(), ms);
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
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  chat: '<path d="M4 20l1.4-4A8 8 0 1 1 8 19z"/><path d="M9 10h6M9 13h4"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7l3-3h11v3"/><circle cx="16.5" cy="13.5" r="1.2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  forward: '<path d="M9 6l6 6-6 6"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.01"/>',
  box: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  store: '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v8h14v-8M10 21v-5h4v5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>',
  backspace: '<path d="M21 5H9l-6 7 6 7h12z"/><path d="M12 9l6 6M18 9l-6 6"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  wifiOff: '<path d="M2 8.5a16 16 0 0 1 4.6-2.8M22 8.5a16 16 0 0 0-9.2-3.4M5 12.5a11 11 0 0 1 4-2.2M19 12.5a11 11 0 0 0-3-1.8M8.5 16a6 6 0 0 1 7 0M12 20v.01M3 3l18 18"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

const reduceMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Count numbers up to their value: <span data-countup="49000" data-format="taka">.
 * A timer guarantees the final value even when animation frames are paused.
 */
export function animateCounters(root) {
  for (const el of root.querySelectorAll('[data-countup]')) {
    const target = Number(el.dataset.countup);
    const fmt = el.dataset.format === 'taka' ? taka : (v) => String(v);
    const final = fmt(target);
    if (reduceMotion() || !Number.isFinite(target) || target === 0 || typeof requestAnimationFrame !== 'function') {
      el.textContent = final;
      continue;
    }
    const start = performance.now();
    let done = false;
    setTimeout(() => {
      done = true;
      el.textContent = final;
    }, 800);
    const step = (now) => {
      if (done) return;
      const k = Math.min(1, (now - start) / 650);
      el.textContent = k < 1 ? fmt(Math.round(target * (1 - (1 - k) ** 3))) : final;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

/**
 * Swipe a list row to the left to trigger an action, as a shortcut for its visible button.
 * Rows need data-swipe="<id>" and data-swipe-label="Edit"; onSwipe(id) runs past the threshold.
 */
export function enableSwipe(root, onSwipe, { threshold = 90 } = {}) {
  let row = null;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let horizontal = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target.closest('button, a, input')) return;
    row = e.target.closest('[data-swipe]');
    if (!row) return;
    startX = e.clientX;
    startY = e.clientY;
    dx = 0;
    horizontal = null;
  });
  root.addEventListener('pointermove', (e) => {
    if (!row) return;
    const mx = e.clientX - startX;
    const my = e.clientY - startY;
    if (horizontal === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) horizontal = Math.abs(mx) > Math.abs(my);
    if (!horizontal) return;
    dx = Math.min(0, mx);
    row.classList.add('swiping');
    row.classList.toggle('swipe-ready', -dx >= threshold);
    row.style.transform = `translateX(${Math.max(dx, -threshold * 1.4)}px)`;
  });
  const end = () => {
    if (!row) return;
    const r = row;
    const fire = horizontal && -dx >= threshold;
    r.style.transform = '';
    r.classList.remove('swiping', 'swipe-ready');
    row = null;
    if (fire) {
      haptic(15);
      onSwipe(r.dataset.swipe);
    }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}
