// Optional product photos. Taken with the camera, shrunk to a small square thumbnail and kept on
// this phone only: photos are never synced, so they cost no mobile data.
import { transact, getAll } from './idb.js';

const SIZE = 192; // pixels; plenty for a product tile
const cache = new Map(); // productId -> data URL

/** Load all photos into memory once, so screens can draw them without waiting. */
export async function initPhotos(db) {
  cache.clear();
  try {
    for (const p of await getAll(db, 'photos')) cache.set(p.productId, p.dataUrl);
  } catch {
    // an older database without the photos store: no photos yet
  }
}

export function productPhoto(productId) {
  return cache.get(productId) ?? null;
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

export async function savePhoto(db, productId, dataUrl) {
  await transact(db, ['photos'], 'readwrite', (tx) => tx.objectStore('photos').put({ productId, dataUrl, savedAt: Date.now() }));
  cache.set(productId, dataUrl);
}

export async function removePhoto(db, productId) {
  await transact(db, ['photos'], 'readwrite', (tx) => tx.objectStore('photos').delete(productId));
  cache.delete(productId);
}
