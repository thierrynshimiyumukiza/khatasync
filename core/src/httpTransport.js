// Transport that talks to the HTTP server (SRS Table 6.2). Uses fetch, which exists in both
// browsers and Node, so the same code runs in the app and in tests.
// Operations travel in the compact wire format (core/src/wire.js, decision 0005).

import { encodeOps, decodeOps } from './wire.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function call(baseUrl, path, { method = 'GET', body, auth } = {}) {
  // The second header skips the warning page that free ngrok addresses show to browsers.
  const headers = { accept: 'application/json', 'ngrok-skip-browser-warning': '1' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) {
    headers['x-shop-id'] = auth.shopId;
    headers['x-shop-code'] = auth.shopCode;
    headers['x-device-id'] = auth.deviceId;
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, data.error ?? `HTTP ${res.status}`);
  return data;
}

/** Registration calls (no device credentials yet). */
export function httpRegistration(baseUrl) {
  return {
    createShop: ({ deviceId, label }) => call(baseUrl, '/api/shop', { method: 'POST', body: { deviceId, label } }),
    joinShop: ({ shopId, shopCode, deviceId, label }) =>
      call(baseUrl, '/api/shop/join', { method: 'POST', body: { shopId, shopCode, deviceId, label } }),
  };
}

/** Transport for SyncEngine plus device management, for one registered device. */
export function httpTransport(baseUrl, auth) {
  return {
    getClock: () => call(baseUrl, '/api/sync/clock', { auth }),
    push: (ops) => call(baseUrl, '/api/sync/push', { method: 'POST', body: { enc: 'w1', ops: encodeOps(ops) }, auth }),
    pull: async (clock) => {
      const res = await call(baseUrl, '/api/sync/pull', { method: 'POST', body: { enc: 'w1', clock }, auth });
      return { ...res, ops: res.enc === 'w1' ? decodeOps(res.ops) : res.ops };
    },
    putPhoto: (photoId, data) => call(baseUrl, `/api/photos/${encodeURIComponent(photoId)}`, { method: 'PUT', body: { data }, auth }),
    getPhoto: (photoId) => call(baseUrl, `/api/photos/${encodeURIComponent(photoId)}`, { auth }),
    putCatalogue: (catalogue) => call(baseUrl, '/api/catalogue', { method: 'PUT', body: { catalogue }, auth }),
    listDevices: () => call(baseUrl, '/api/devices', { auth }),
    removeDevice: (deviceId) => call(baseUrl, `/api/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE', auth }),
  };
}
