// Generates the PNG app icons without any image library (NFR34): a green tile with a white
// ledger page and three lines. Run: node client/scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function png(size, maskable) {
  const green = [27, 127, 91];
  const white = [255, 255, 255];
  const pale = [214, 236, 226];
  const pad = maskable ? 0.24 : 0.16; // maskable icons need a larger safe zone
  const px = (x, y) => {
    const u = x / size;
    const v = y / size;
    const inPage = u > pad + 0.06 && u < 1 - pad - 0.06 && v > pad && v < 1 - pad;
    if (!inPage) return green;
    const lineY = [0.38, 0.5, 0.62].map((t) => pad + (1 - 2 * pad) * ((t - 0.16) / 0.68));
    const onLine = lineY.some((ly) => Math.abs(v - ly) < 0.022) && u > pad + 0.14 && u < 1 - pad - 0.14;
    const margin = Math.abs(u - (pad + 0.2)) < 0.012;
    return onLine ? green : margin ? pale : white;
  };
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(px(x, y), y * (size * 3 + 1) + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) {
  writeFileSync(path.join(out, `icon-${size}.png`), png(size, false));
  writeFileSync(path.join(out, `maskable-${size}.png`), png(size, true));
}
console.log(`icons written to ${out}`);
