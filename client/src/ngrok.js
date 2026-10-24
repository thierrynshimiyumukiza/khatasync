// Keeping app updates working behind a free ngrok address.

/**
 * Free ngrok addresses answer browsers with a warning page until "Visit Site" is tapped, which
 * sets a cookie. The browser's own check for a new app version (fetching /sw.js) cannot add the
 * header our requests use, so without the cookie it gets the warning page and never updates.
 * Setting the same cookie here keeps updates working on ngrok addresses.
 */
export function keepNgrokUpdatesWorking(doc = document, host = location.hostname) {
  if (!/\.ngrok(-free)?\.(dev|app|io)$/.test(host)) return false;
  doc.cookie = `abuse_interstitial=${host}; path=/; max-age=31536000; secure; samesite=lax`;
  return true;
}
