// FR70: all amounts are whole numbers of paisa (1 taka = 100 paisa), so totals are exact.

export function isPaisa(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Parse user input such as "12", "12.5" or "12.50" taka into paisa. Returns null if invalid. */
export function parseTaka(text) {
  const match = /^\s*(\d{1,9})(?:\.(\d{1,2}))?\s*$/.exec(String(text));
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  return whole * 100 + fraction;
}

/** Format paisa as taka with two decimals, e.g. 125050 -> "৳1,250.50". */
export function formatTaka(paisa) {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(paisa);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const fraction = String(abs % 100).padStart(2, '0');
  return `${sign}৳${whole}.${fraction}`;
}
