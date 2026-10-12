// QR codes for joining a shop: the owner's phone shows one, a staff phone scans it.
// The link carries the shop ID and code in the part after '#', which browsers never send to a server.
import { renderSVG } from 'uqr';

export function joinLink(device, origin = location.origin) {
  const params = new URLSearchParams({ mode: 'join', shop: device.shopId, code: device.shopCode });
  return `${origin}/app/#/setup?${params}`;
}

export function qrSvg(text) {
  return renderSVG(text, { ecc: 'M', border: 2 });
}

/** Read shop ID and code from a scanned join link. Returns null if it is not one. */
export function parseJoinLink(text) {
  try {
    const url = new URL(text);
    const query = url.hash.split('?')[1] ?? '';
    const params = new URLSearchParams(query);
    const shopId = params.get('shop');
    const shopCode = params.get('code');
    if (!url.hash.startsWith('#/setup') || !shopId || !shopCode) return null;
    return { shopId, shopCode, origin: url.origin };
  } catch {
    return null;
  }
}

/** True when this browser can scan QR codes with the camera inside the app. */
export function canScan() {
  return 'BarcodeDetector' in globalThis && Boolean(navigator.mediaDevices?.getUserMedia);
}

/**
 * Show the camera inside `container` and resolve with the first QR code's text.
 * Returns { result: Promise<string>, stop() }.
 */
export function startScanner(container) {
  let stream = null;
  let stopped = false;
  let timer = null;
  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.muted = true;
  container.innerHTML = '';
  container.append(video);

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((t) => t.stop());
    container.innerHTML = '';
  };

  const result = (async () => {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (stopped) {
      stop();
      throw new Error('cancelled');
    }
    video.srcObject = stream;
    await video.play();
    const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    return new Promise((resolve, reject) => {
      const tick = async () => {
        if (stopped) return reject(new Error('cancelled'));
        try {
          const codes = await detector.detect(video);
          if (codes.length > 0) {
            stop();
            return resolve(codes[0].rawValue);
          }
        } catch {
          // a frame that could not be read: try the next one
        }
        timer = setTimeout(tick, 250);
      };
      tick();
    });
  })();

  return { result, stop };
}
