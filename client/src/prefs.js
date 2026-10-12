// Per-phone display preferences: theme and text size. Kept in localStorage because they only
// matter on this phone; if storage is unavailable the defaults are used.

const KEY = 'khatasync-prefs';
const DEFAULTS = { theme: 'auto', text: 'normal' };

export function getPrefs() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setPref(name, value) {
  const prefs = { ...getPrefs(), [name]: value };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // private mode or blocked storage: still apply for this session
  }
  applyPrefs(prefs);
  return prefs;
}

/** Apply theme ('auto' | 'light' | 'dark') and text size ('normal' | 'large') to the page. */
export function applyPrefs(prefs = getPrefs()) {
  const root = document.documentElement;
  if (prefs.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', prefs.theme);
  if (prefs.text === 'large') root.setAttribute('data-text', 'large');
  else root.removeAttribute('data-text');
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b2f23' : '#1b7f5b');
}
