// HTTP API of the synchronization server (SRS Table 6.2). All routes live under /api so the
// built client can be served from the same origin (a service worker needs a secure origin).

import express from 'express';
import { existsSync } from 'node:fs';
import { RelayError, encodeOps, decodeOps } from '@khatasync/core';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function authFrom(req) {
  return {
    shopId: req.get('x-shop-id'),
    shopCode: req.get('x-shop-code'),
    deviceId: req.get('x-device-id'),
  };
}

function requireId(value, name) {
  if (typeof value !== 'string' || !ID.test(value)) throw new RelayError(400, `${name} is missing or invalid`);
}

function cleanLabel(label) {
  if (label === undefined) return 'Device';
  if (typeof label !== 'string' || label.trim() === '' || label.length > 40) throw new RelayError(400, 'label must be 1-40 characters');
  return label.trim();
}

/**
 * @param {object} relay a SqliteRelay (or MemoryRelay)
 * @param {object} [opts]
 * @param {string} [opts.staticDir] built client to serve at /
 */
export function createApp(relay, { staticDir } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Free ngrok addresses show browsers a warning page until a cookie is set. The browser's own
  // check for a new app version (fetching /sw.js) cannot send the header our requests use, so
  // without the cookie phones never update. The app's requests do get through, so every API
  // response sets that cookie; even an app version that knows nothing about this then updates.
  app.use('/api', (req, res, next) => {
    const host = [req.get('x-forwarded-host'), req.hostname].find((h) => /\.ngrok(-free)?\.(dev|app|io)$/.test(h ?? ''));
    if (host) res.cookie('abuse_interstitial', host, { path: '/', maxAge: 365 * 86_400_000, secure: true, sameSite: 'lax' });
    next();
  });

  const handle = (fn) => async (req, res, next) => {
    try {
      res.json(await fn(req));
    } catch (error) {
      next(error);
    }
  };

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // Create a shop
  app.post('/api/shop', handle(async (req) => {
    requireId(req.body?.deviceId, 'deviceId');
    return relay.createShop({ deviceId: req.body.deviceId, label: cleanLabel(req.body.label) });
  }));

  // Join a shop
  app.post('/api/shop/join', handle(async (req) => {
    const { shopId, shopCode, deviceId, label } = req.body ?? {};
    requireId(shopId, 'shopId');
    requireId(deviceId, 'deviceId');
    if (typeof shopCode !== 'string') throw new RelayError(400, 'shopCode is missing');
    return relay.joinShop({ shopId, shopCode, deviceId, label: cleanLabel(label) });
  }));

  // Server clock, checked before anything is transferred
  app.get('/api/sync/clock', handle(async (req) => relay.getClock(authFrom(req))));

  // Push. Clients may send the compact wire format (enc: 'w1') or plain operations.
  app.post('/api/sync/push', handle(async (req) => {
    let ops = req.body?.ops;
    if (req.body?.enc === 'w1') {
      try {
        ops = decodeOps(ops);
      } catch {
        throw new RelayError(400, 'malformed operation batch');
      }
    }
    return relay.push(authFrom(req), ops, { bytesIn: Number(req.get('content-length') ?? 0) });
  }));

  // Pull
  app.post('/api/sync/pull', handle(async (req) => {
    const result = await relay.pull(authFrom(req), req.body?.clock);
    return req.body?.enc === 'w1' ? { ...result, enc: 'w1', ops: encodeOps(result.ops) } : result;
  }));

  // Photos: uploaded once, then fetched by phones that do not have them yet
  app.put('/api/photos/:photoId', handle(async (req) => relay.putPhoto(authFrom(req), req.params.photoId, req.body?.data)));
  app.get('/api/photos/:photoId', handle(async (req) => relay.getPhoto(authFrom(req), req.params.photoId)));

  // Customer catalogue: the owner publishes it; customers read it from any address, because the
  // catalogue page may be hosted elsewhere (static hosting) and still fetch fresh prices and photos.
  app.put('/api/catalogue', handle(async (req) => relay.putCatalogue(authFrom(req), req.body?.catalogue)));
  const publicCors = (_req, res, next) => {
    res.set({
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'ngrok-skip-browser-warning',
      'access-control-allow-methods': 'GET',
      'cache-control': 'no-cache',
    });
    next();
  };
  app.options('/api/catalogue/:publicId', publicCors, (_req, res) => res.sendStatus(204));
  app.get('/api/catalogue/:publicId', publicCors, handle(async (req) => relay.getCatalogue(req.params.publicId)));

  // Device list and removal
  app.get('/api/devices', handle(async (req) => relay.listDevices(authFrom(req))));
  app.delete('/api/devices/:deviceId', handle(async (req) => {
    requireId(req.params.deviceId, 'deviceId');
    return relay.removeDevice(authFrom(req), req.params.deviceId);
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));

  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: 'index.html' }));
  }

  app.use((error, _req, res, _next) => {
    if (error instanceof RelayError) return res.status(error.status).json({ error: error.message });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'request too large' });
    console.error(error);
    return res.status(500).json({ error: 'internal error' });
  });

  return app;
}
