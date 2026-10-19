// Photos: product photos, the shop logo and the owner's photo.
//
// A photo is never put in the operation log. It is shrunk to a small square JPEG, given an
// identifier made from its content, and stored once. Operations only carry that identifier
// (for example a product update { photo: id }), so the log stays small and photo changes merge
// like any other field. During a sync each phone uploads the photos it added and downloads the
// ones it is missing. A photo never changes, so it never conflicts and is only sent once.
import { OP, photoRefs, randomId } from '@khatasync/core';
import { transact, getAll } from './idb.js';

const SIZE = 192; // pixels; plenty for a product tile
/** Assumed size of a photo not downloaded yet, for the cost shown before a sync. */
export const TYPICAL_PHOTO_BYTES = 15_000;

// The app has one shop store; screens draw photos from it without passing it around.
let current = null;

/**
 * Load all photos into memory once, so screens can draw them without waiting.
 * Each store keeps its own photos: store.photos (id -> data URL) and store.uploadedPhotos.
 */
export async function initPhotos(store) {
  current = store;
  store.photos = new Map();
  store.uploadedPhotos = new Set();
  for (const p of await getAll(store.db, 'images')) {
    store.photos.set(p.id, p.dataUrl);
    if (p.uploaded) store.uploadedPhotos.add(p.id);
  }
  await moveOldPhotos(store);
}

/**
 * Photos saved by the first version of this feature were kept per product on this phone only.
 * Give each one an identifier and record it on its product, so it reaches the other phones too.
 */
async function moveOldPhotos(store) {
  const old = await getAll(store.db, 'photos');
  for (const { productId, dataUrl } of old) {
    const product = store.replica.ledger.products[productId];
    if (product && !product.fields.photo?.value) {
      const id = await storePhoto(store, dataUrl);
      await store.record(OP.PRODUCT_UPDATE, { productId, changes: { photo: id } });
    }
    await transact(store.db, ['photos'], 'readwrite', (tx) => tx.objectStore('photos').delete(productId));
  }
}

/** The data URL of a photo by identifier, if this phone has it. */
export function photoById(id) {
  return id ? (current?.photos.get(id) ?? null) : null;
}

/** The current photo of a product on this phone, or null (not set, or not downloaded yet). */
export function productPhoto(productId) {
  return photoById(current?.replica.ledger.products[productId]?.fields.photo?.value);
}

/** Shrink an image file to a centred square JPEG data URL. */
export function shrinkImage(file, size = SIZE) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as a picture.'));
    };
    img.src = url;
  });
}

/**
 * Identifier of a photo: the SHA-256 of its data, so the same picture always gets the same id.
 * Pages served over plain http (a computer's LAN address) have no crypto.subtle; a random id
 * works there too, it only loses the de-duplication.
 */
export async function photoId(dataUrl) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return randomId(32);
  const hash = await subtle.digest('SHA-256', new TextEncoder().encode(dataUrl));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function putImage(store, id, dataUrl, isUploaded) {
  await transact(store.db, ['images'], 'readwrite', (tx) => tx.objectStore('images').put({ id, dataUrl, uploaded: isUploaded, savedAt: Date.now() }));
  store.photos.set(id, dataUrl);
  if (isUploaded) store.uploadedPhotos.add(id);
}

/** Keep a new photo on this phone (uploaded at the next sync). Returns its identifier. */
export async function storePhoto(store, dataUrl) {
  const id = await photoId(dataUrl);
  if (!store.photos.has(id)) await putImage(store, id, dataUrl, false);
  return id;
}

const photoBytes = (dataUrl) => new TextEncoder().encode(JSON.stringify({ data: dataUrl })).length;

/** Photos this phone added that the server does not have yet, and photos this phone is missing. */
function photoWork(store) {
  const refs = photoRefs(store.replica.ledger);
  const toSend = [...refs].filter((id) => store.photos.has(id) && !store.uploadedPhotos.has(id));
  const toReceive = [...refs].filter((id) => !store.photos.has(id));
  return { toSend, toReceive };
}

/** What the photo part of a sync will cost, shown before the user confirms. */
export function photoPlan(store) {
  const { toSend, toReceive } = photoWork(store);
  const receiveCount = store.canDownloadPhotos ? toReceive.length : 0;
  return {
    sendCount: toSend.length,
    sendBytes: toSend.reduce((a, id) => a + photoBytes(store.photos.get(id)), 0),
    receiveCount,
    receiveBytes: receiveCount * TYPICAL_PHOTO_BYTES,
    skipped: toReceive.length - receiveCount,
  };
}

/** Upload this phone's new photos, then download missing ones if the setting allows. */
export async function transferPhotos(store) {
  const t = store.transport;
  const result = { photosSent: 0, photosReceived: 0, photoBytesSent: 0, photoBytesReceived: 0 };
  if (!t?.putPhoto) return result;
  const { toSend, toReceive } = photoWork(store);
  for (const id of toSend) {
    const dataUrl = store.photos.get(id);
    await t.putPhoto(id, dataUrl);
    await putImage(store, id, dataUrl, true);
    result.photosSent += 1;
    result.photoBytesSent += photoBytes(dataUrl);
  }
  if (!store.canDownloadPhotos) return result;
  for (const id of toReceive) {
    let res;
    try {
      res = await t.getPhoto(id);
    } catch (error) {
      if (error?.status === 404) continue; // its phone has not uploaded it yet; try next sync
      throw error;
    }
    await putImage(store, id, res.data, true);
    result.photosReceived += 1;
    result.photoBytesReceived += photoBytes(res.data);
  }
  return result;
}
