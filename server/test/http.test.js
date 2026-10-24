import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Replica, SyncEngine, httpTransport, httpRegistration, OP, fingerprint, stockOf } from '@khatasync/core';
import { openDatabase } from '../src/db.js';
import { SqliteRelay } from '../src/sqliteRelay.js';
import { createApp } from '../src/app.js';

let server;
let base;
let dir;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'khatasync-'));
  const relay = new SqliteRelay(openDatabase(path.join(dir, 'test.sqlite')));
  await new Promise((resolve) => {
    server = createApp(relay).listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => {
  server?.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows may still hold the SQLite file open; the temp folder is cleaned by the OS.
  }
});

describe('HTTP API (SRS Table 6.2)', () => {
  it('registers devices and synchronizes three replicas over HTTP', async () => {
    const reg = httpRegistration(base);
    const { shopId, shopCode } = await reg.createShop({ deviceId: 'owner1', label: 'Owner phone' });
    expect(shopCode).toMatch(/^\d{6}$/);
    await reg.joinShop({ shopId, shopCode, deviceId: 'staff1', label: 'Staff phone' });
    await reg.joinShop({ shopId, shopCode, deviceId: 'staff2', label: 'Tablet' });
    const devices = ['owner1', 'staff1', 'staff2'].map((deviceId) => {
      const replica = new Replica({ deviceId });
      return { replica, engine: new SyncEngine({ replica, transport: httpTransport(base, { shopId, shopCode, deviceId }) }) };
    });
    const [o, s1, s2] = devices;
    o.replica.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    await o.engine.sync();
    await s1.engine.sync();
    await s2.engine.sync();
    s1.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 7, pricePaisa: 9000 }] });
    s2.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 6, pricePaisa: 9000 }] });
    const plan = await s1.engine.plan();
    expect(plan.cost.sendCount).toBe(1);
    const entry = await s1.engine.sync(plan);
    expect(entry.bytesSent).toBe(plan.cost.sendBytes);
    for (const d of [s2, o, s1]) await d.engine.sync();
    expect(new Set(devices.map((d) => fingerprint(d.replica.ledger))).size).toBe(1);
    expect(stockOf(o.replica.ledger, 'rice')).toBe(-1);
    expect(o.engine.history.at(-1).merge.oversold).toEqual([{ productId: 'rice', name: 'Rice 1kg', qty: -1, oversoldBy: 1 }]);
    const list = await httpTransport(base, { shopId, shopCode, deviceId: 'owner1' }).listDevices();
    expect(list.map((d) => d.label)).toEqual(['Owner phone', 'Staff phone', 'Tablet']);
  });

  it('behind a free ngrok address, API answers set the cookie that lets app updates through', async () => {
    const { request } = await import('node:http');
    const headers = await new Promise((resolve, reject) => {
      const req = request(`${base}/api/health`, { headers: { host: 'shop-x.ngrok-free.dev' } }, (res) => {
        res.resume();
        resolve(res.headers);
      });
      req.on('error', reject);
      req.end();
    });
    expect(headers['set-cookie'][0]).toMatch(/^abuse_interstitial=shop-x\.ngrok-free\.dev; Max-Age=31536000; Path=\/; .*Secure; SameSite=Lax/);
    expect((await fetch(`${base}/api/health`)).headers.get('set-cookie')).toBeNull(); // not on other addresses
  });

  it('returns clear errors for bad requests', async () => {
    const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect((await post('/api/shop', '{not json')).status).toBe(400);
    expect((await post('/api/shop', JSON.stringify({ deviceId: 'bad id!' }))).status).toBe(400);
    expect((await fetch(`${base}/api/sync/clock`)).status).toBe(401);
    expect((await fetch(`${base}/api/nothing`)).status).toBe(404);
  });

  it('serves a published catalogue to pages on any address, and only the catalogue', async () => {
    const { shopId, shopCode } = await httpRegistration(base).createShop({ deviceId: 'cat1', label: 'Owner phone' });
    const owner = httpTransport(base, { shopId, shopCode, deviceId: 'cat1' });
    const { publicId } = await owner.putCatalogue({ shop: 'Rahim Store', wa: '8801712345678', products: [{ i: 'rice', n: 'Rice 1kg', u: 'pack', p: 9000 }] });
    const pre = await fetch(`${base}/api/catalogue/${publicId}`, { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toContain('ngrok-skip-browser-warning');
    const res = await fetch(`${base}/api/catalogue/${publicId}`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toMatchObject({ shop: 'Rahim Store', products: [{ n: 'Rice 1kg' }] });
    // Nothing else is readable from other addresses.
    expect((await fetch(`${base}/api/sync/clock`)).headers.get('access-control-allow-origin')).toBeNull();
  });
});
