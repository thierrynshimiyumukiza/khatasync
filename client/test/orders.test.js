// Order links, catalogue links, WhatsApp messages and typed orders.
import { describe, it, expect } from 'vitest';
import {
  newOrderId, waNumber, encodeCatalogue, decodeCatalogue, orderLink, parseOrderQuery, findOrderLink, orderMessage,
  parseOrderText, whatsappLink, catalogueLink,
} from '../src/orders.js';

const products = [
  { productId: 'rice1', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000 },
  { productId: 'rice5', name: 'Rice 5kg', unit: 'bag', pricePaisa: 42000 },
  { productId: 'tea', name: 'Tea 400g', unit: 'pack', pricePaisa: 22000 },
  { productId: 'soap', name: 'Lux Soap', unit: 'bar', pricePaisa: 6000 },
  { productId: 'oil', name: 'Soybean Oil 1L', unit: 'bottle', pricePaisa: 18000, active: false },
];

describe('order numbers and phone numbers', () => {
  it('order numbers are 6 easy-to-read characters', () => {
    const id = newOrderId();
    expect(id).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('turns local Bangladeshi numbers into the international form WhatsApp needs', () => {
    expect(waNumber('01712 345678')).toBe('8801712345678');
    expect(waNumber('+880 1712-345678')).toBe('8801712345678');
    expect(waNumber('0088 01712345678')).toBe('8801712345678');
    expect(waNumber('1712345678')).toBe('8801712345678');
    expect(waNumber('123')).toBeNull();
  });
});

describe('links', () => {
  it('a catalogue survives the round trip through its link, Bangla names included', () => {
    const c = { shop: 'রহিম স্টোর', wa: '8801712345678', app: 'https://shop.example', products, publicId: 'abc', server: 'https://shop.example' };
    const back = decodeCatalogue(encodeCatalogue(c));
    expect(back).toMatchObject({ shop: 'রহিম স্টোর', wa: '8801712345678', app: 'https://shop.example', publicId: 'abc' });
    expect(back.products[0]).toEqual({ productId: 'rice1', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000 });
    expect(catalogueLink('https://host.example/', c)).toMatch(/^https:\/\/host\.example\/shop\.html#c=[A-Za-z0-9_-]+$/);
  });

  it('an order link carries the order exactly and can be found inside a forwarded message', () => {
    const order = { orderId: 'K7F3AB', items: [{ productId: 'rice1', qty: 2 }, { productId: 'tea', qty: 1 }], customer: 'Karim Mia', phone: '8801812345678' };
    const link = orderLink('https://shop.example', order);
    expect(link).toBe('https://shop.example/app/#/order?o=K7F3AB&d=rice1:2,tea:1&n=Karim+Mia&t=8801812345678');
    expect(parseOrderQuery(link.split('?')[1])).toEqual(order);
    expect(findOrderLink(`Fwd:\nOrder #K7F3AB\n${link}\nthanks`)).toEqual(order);
    expect(parseOrderQuery('o=K7&d=rice1:2')).toBeNull(); // order number too short
    expect(parseOrderQuery('o=K7F3AB&d=rice1:0')).toBeNull(); // nothing to sell
  });

  it('the WhatsApp message is readable on its own and ends with the order link', () => {
    const order = { orderId: 'K7F3AB', items: [{ productId: 'rice1', qty: 2 }, { productId: 'tea', qty: 1 }], customer: 'Karim' };
    const text = orderMessage({ shop: 'Rahim Store', order, products, app: 'https://shop.example' });
    expect(text).toContain('Order #K7F3AB for Rahim Store');
    expect(text).toContain('2 × Rice 1kg (৳180)');
    expect(text).toContain('Total about ৳400');
    expect(text).toContain('Name: Karim');
    expect(findOrderLink(text)).toMatchObject({ orderId: 'K7F3AB' });
    expect(whatsappLink('8801712345678', 'hi there')).toBe('https://wa.me/8801712345678?text=hi%20there');
  });
});

describe('typed orders', () => {
  it('reads quantities and products from a typed message', () => {
    const r = parseOrderText('Assalamu alaikum bhai\n2 tea\nsoap x3, rice 5kg - 1', products);
    const found = r.lines.filter((l) => l.productId).map((l) => [l.productId, l.qty]);
    expect(found).toEqual([['tea', 2], ['soap', 3], ['rice5', 1]]);
    expect(r.fromLink).toBe(false);
  });

  it('asks which one when two products match equally, and understands Bangla digits', () => {
    const r = parseOrderText('৩ rice', products);
    expect(r.lines[0]).toMatchObject({ qty: 3, productId: null, candidates: ['rice1', 'rice5'] });
  });

  it('sizes are not quantities, and products no longer sold are not offered', () => {
    expect(parseOrderText('rice 1kg', products).lines[0]).toMatchObject({ qty: 1, productId: 'rice1' });
    expect(parseOrderText('2 soybean oil', products).lines[0]).toMatchObject({ productId: null, candidates: [] });
  });

  it('a message with an order link is read from the link, not the text', () => {
    const r = parseOrderText('Order #K7F3AB\n5 × something\nhttps://x.example/app/#/order?o=K7F3AB&d=tea:1', products);
    expect(r).toMatchObject({ fromLink: true, orderId: 'K7F3AB', lines: [{ productId: 'tea', qty: 1 }] });
  });

  it('keeps the order number and name from our own message if the link was cut off', () => {
    const r = parseOrderText('Order #K7F3AB for Rahim Store\n2 × Rice 1kg (৳180)\nTotal about ৳180\nName: Karim', products);
    expect(r).toMatchObject({ orderId: 'K7F3AB', customer: 'Karim' });
    expect(r.lines.map((l) => [l.productId, l.qty])).toEqual([['rice1', 2]]);
  });
});

describe('updates behind ngrok', () => {
  it('sets the cookie that lets the browser fetch new versions through a free ngrok address', async () => {
    const { keepNgrokUpdatesWorking } = await import('../src/ngrok.js');
    const doc = { cookie: '' };
    expect(keepNgrokUpdatesWorking(doc, 'unprudentially-puisne-anja.ngrok-free.dev')).toBe(true);
    expect(doc.cookie).toMatch(/^abuse_interstitial=unprudentially-puisne-anja\.ngrok-free\.dev; path=\/; max-age=31536000/);
    const other = { cookie: '' };
    expect(keepNgrokUpdatesWorking(other, 'localhost')).toBe(false);
    expect(other.cookie).toBe('');
  });
});
