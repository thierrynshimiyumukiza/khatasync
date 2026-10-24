// Customer orders by WhatsApp. Pure functions shared by the shop's app and the customer's
// catalogue page (shop.html), so both read and write exactly the same formats.
//
// Flow: the customer opens the catalogue link, picks products and taps "Order on WhatsApp".
// WhatsApp opens with a message to the shop that contains an order link. On the shop's phone the
// link opens KhataSync (which works offline), and "Accept and sell" records an ordinary sale that
// carries the order number. WhatsApp carries the message; no KhataSync server is involved.
//
// Order link:     <app>/app/#/order?o=K7F3AB&d=rice:2,tea:1&n=Karim&t=8801712345678
// Catalogue link: <host>/shop.html#c=<base64url of the catalogue JSON>
// The data sits after '#', which browsers never send to any server.

const ORDER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A new order number such as "K7F3AB" (no 0/O or 1/I, so it is easy to read out). */
export function newOrderId(length = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ORDER_ALPHABET[b % ORDER_ALPHABET.length]).join('');
}

/**
 * A phone number in the international form wa.me needs (digits only, with country code).
 * Bangladeshi mobile numbers written locally ("01712 345678") get 880 in front.
 */
export function waNumber(phone) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^01\d{9}$/.test(d)) d = `88${d}`;
  else if (/^1\d{9}$/.test(d)) d = `880${d}`;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** "৳90" or "৳90.50" (the same rule as the app). */
export function takaText(paisa) {
  const whole = Math.trunc(paisa / 100);
  const rest = paisa % 100;
  return `৳${whole.toLocaleString('en-IN')}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

// ------------------------------------------------------------------ base64url (UTF-8 safe)

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const bin = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// ------------------------------------------------------------------ catalogue link

/**
 * Encode a catalogue for the link. Only what a customer needs: shop name, WhatsApp number,
 * where the shop's app lives (for the order link), and products with name, unit and price.
 * `publicId` and `server` let the page fetch fresh prices and photos when it can.
 */
export function encodeCatalogue({ shop, wa, app, note, publicId, server, products }) {
  const data = { s: shop, w: wa, a: app, p: products.map((p) => [p.productId, p.name, p.unit, p.pricePaisa]) };
  if (note) data.n = note;
  if (publicId) data.k = publicId;
  if (server) data.v = server;
  return toBase64Url(JSON.stringify(data));
}

export function decodeCatalogue(encoded) {
  const d = JSON.parse(fromBase64Url(encoded));
  if (!d || typeof d.s !== 'string' || !Array.isArray(d.p)) throw new Error('not a catalogue');
  return {
    shop: d.s,
    wa: d.w,
    app: d.a,
    note: d.n ?? '',
    publicId: d.k ?? null,
    server: d.v ?? null,
    products: d.p.map(([productId, name, unit, pricePaisa]) => ({ productId, name, unit, pricePaisa })),
  };
}

export function catalogueLink(base, catalogue) {
  return `${base.replace(/\/$/, '')}/shop.html#c=${encodeCatalogue(catalogue)}`;
}

// ------------------------------------------------------------------ order link and message

/** The query part of an order link: o=…&d=rice:2,tea:1&n=…&t=… */
export function orderQuery({ orderId, items, customer, phone }) {
  const q = new URLSearchParams({ o: orderId, d: items.map((i) => `${i.productId}:${i.qty}`).join(',') });
  if (customer) q.set('n', customer);
  if (phone) q.set('t', phone);
  return q.toString().replaceAll('%2C', ',').replaceAll('%3A', ':');
}

export function orderLink(app, order) {
  return `${app.replace(/\/$/, '')}/app/#/order?${orderQuery(order)}`;
}

/** Read the order from URLSearchParams (or a query string). Returns null if it is not an order. */
export function parseOrderQuery(params) {
  const q = typeof params === 'string' ? new URLSearchParams(params) : params;
  const orderId = (q.get('o') ?? '').toUpperCase();
  const items = (q.get('d') ?? '')
    .split(',')
    .map((part) => {
      const [productId, qty] = part.split(':');
      return { productId, qty: Number(qty) };
    })
    .filter((i) => /^[A-Za-z0-9_-]{1,64}$/.test(i.productId ?? '') && Number.isSafeInteger(i.qty) && i.qty > 0 && i.qty <= 10_000);
  if (!/^[A-Z0-9]{4,12}$/.test(orderId) || items.length === 0) return null;
  const customer = (q.get('n') ?? '').trim().slice(0, 60) || null;
  const phone = waNumber(q.get('t'));
  return { orderId, items, customer, phone };
}

/** Find an order link anywhere in a text, such as a forwarded WhatsApp message. */
export function findOrderLink(text) {
  const m = /\/order\?([^\s#]+)/.exec(String(text ?? ''));
  return m ? parseOrderQuery(m[1]) : null;
}

/** The WhatsApp message the customer sends. Readable on its own; the link carries the exact order. */
export function orderMessage({ shop, order, products, app }) {
  const byId = Object.fromEntries(products.map((p) => [p.productId, p]));
  let total = 0;
  const lines = order.items.map((i) => {
    const p = byId[i.productId];
    total += i.qty * (p?.pricePaisa ?? 0);
    return `${i.qty} × ${p?.name ?? i.productId}${p ? ` (${takaText(i.qty * p.pricePaisa)})` : ''}`;
  });
  return [
    `Order #${order.orderId} for ${shop}`,
    ...lines,
    `Total about ${takaText(total)}`,
    ...(order.customer ? [`Name: ${order.customer}`] : []),
    '',
    `Shop: open in KhataSync ${orderLink(app, order)}`,
  ].join('\n');
}

/** wa.me link that opens WhatsApp with the text ready to send (to a number, or to choose a chat). */
export function whatsappLink(number, text) {
  return `https://wa.me/${number ?? ''}?text=${encodeURIComponent(text)}`;
}

// ------------------------------------------------------------------ typed orders

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';
const NOISE = new Set(['x', 'pcs', 'pc', 'piece', 'pieces', 'pack', 'packs', 'packet', 'packets', 'please', 'pls', 'and', 'the', 'of', 'i', 'want', 'need', 'send', 'give', 'me', 'hi', 'hello', 'bhai', 'vai', 'apu', 'salam', 'salaam', 'assalamu', 'alaikum', 'thanks', 'thank', 'you', 'dhonnobad']);

const words = (text) => text.toLowerCase().match(/[\p{L}][\p{L}\p{N}]*|\d+[\p{L}]+/gu) ?? [];

/** How well a piece of text names a product: 0 (no match) to 1 (every word of the name matches). */
function matchScore(textWords, product) {
  const nameWords = words(product.name);
  if (nameWords.length === 0) return 0;
  const matches = (nw) => textWords.some((tw) => tw === nw || (tw.length >= 3 && (nw.startsWith(tw) || tw.startsWith(nw))));
  // At least one real word must match; a size such as "1kg" alone is not enough.
  if (!nameWords.some((nw) => /^\p{L}/u.test(nw) && matches(nw))) return 0;
  return nameWords.filter(matches).length / nameWords.length;
}

/**
 * Turn a typed order ("2 rice, 1 tea and soap") into lines. Each line has the best product, or
 * several candidates when two products match equally well, or none. Bangla digits are understood.
 * A message that contains an order link is read exactly from the link instead.
 */
export function parseOrderText(text, products) {
  const raw = String(text ?? '');
  const linked = findOrderLink(raw);
  if (linked) return { ...linked, fromLink: true, lines: linked.items.map((i) => ({ ...i, text: '', candidates: [] })) };

  const normalized = raw.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)));
  const orderId = /#([A-Z0-9]{4,12})\b/.exec(normalized)?.[1] ?? null;
  const customer = /^\s*name\s*:\s*(.+)$/im.exec(normalized)?.[1]?.trim().slice(0, 60) ?? null;
  const active = products.filter((p) => p.active !== false);
  const lines = [];
  for (const chunk of normalized.split(/\n|,|;|\band\b|&|\+/i)) {
    const part = chunk.trim();
    if (!part || /^(order\s*#|total\b|name\s*:|shop\s*:)/i.test(part)) continue;
    // Quantity: the first number standing on its own: "2 rice", "rice x2", "2× rice", "rice - 2".
    // Sizes such as "1kg" are part of a word, so they are not quantities.
    let qty = 1;
    for (const token of part.toLowerCase().split(/[\s\-–]+/)) {
      const m = /^[x×*]?(\d{1,4})[x×*]?$/.exec(token);
      if (m) {
        qty = Number(m[1]);
        break;
      }
    }
    const textWords = words(part).filter((w) => !NOISE.has(w));
    if (textWords.length === 0) continue;
    const scored = active.map((p) => ({ p, score: matchScore(textWords, p) })).filter((s) => s.score > 0);
    scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
    const best = scored[0];
    const tied = best ? scored.filter((s) => s.score === best.score) : [];
    lines.push({
      text: part,
      qty: qty > 0 ? qty : 1,
      productId: tied.length === 1 ? best.p.productId : null,
      candidates: tied.length > 1 ? tied.map((s) => s.p.productId) : [],
    });
  }
  return { orderId, customer, phone: null, fromLink: false, lines };
}
