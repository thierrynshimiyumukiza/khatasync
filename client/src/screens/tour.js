// First-run tour: three short cards, shown once on a new phone before setup.
import { icon } from '../ui.js';

const KEY = 'khatasync-tour-done';

export function tourDone() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true; // storage blocked: do not trap the user in the tour
  }
}

function finish() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // ignore
  }
}

const CARDS = [
  ['sell', 'Sell, even offline', 'Every sale is saved on this phone first. No internet needed to record sales or check stock.'],
  ['sync', 'Sync when you can', 'When there is a connection, the app shows how much mobile data a sync will use, then sends only what is new.'],
  ['products', 'Every phone stays in step', 'Owner and staff sell on their own phones. When they sync, every sale is kept and none is counted twice.'],
];

export function render() {
  return `
    <div class="tour">
      <button type="button" class="ghost tour-skip" data-done>Skip</button>
      <div class="tour-track" id="tour-track">
        ${CARDS.map(
          ([ic, title, text], i) => `<section class="tour-card" aria-label="${i + 1} of ${CARDS.length}">
            <div class="tour-art">${icon(ic)}</div>
            <h1>${title}</h1>
            <p class="muted">${text}</p>
          </section>`,
        ).join('')}
      </div>
      <div class="tour-dots" aria-hidden="true">${CARDS.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>
      <button type="button" class="block big" data-next>Next</button>
    </div>`;
}

export function mount(root, ctx) {
  const track = root.querySelector('#tour-track');
  const dots = [...root.querySelectorAll('.tour-dots span')];
  const next = root.querySelector('[data-next]');
  // The current card is tracked directly; swiping by hand updates it from the scroll position.
  let current = 0;
  const update = () => {
    dots.forEach((d, k) => d.classList.toggle('on', k === current));
    next.textContent = current === CARDS.length - 1 ? 'Get started' : 'Next';
  };
  let scrollTimer = null;
  track.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      current = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      update();
    }, 120);
  }, { passive: true });
  next.addEventListener('click', () => {
    if (current >= CARDS.length - 1) {
      finish();
      ctx.navigate('#/setup', { replace: true });
      return;
    }
    current += 1;
    clearTimeout(scrollTimer);
    track.scrollTo({ left: current * track.clientWidth, behavior: 'smooth' });
    update();
  });
  root.querySelector('[data-done]').addEventListener('click', () => {
    finish();
    ctx.navigate('#/setup', { replace: true });
  });
}
