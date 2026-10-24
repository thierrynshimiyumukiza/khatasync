import { defineConfig } from 'vite';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));

const listFiles = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.relative(dir, path.join(d.parentPath ?? d.path, d.name)).replaceAll('\\', '/'));

/**
 * The app's base rules (phone width) must load before its wide-screen rules, or laptops get the
 * phone layout. Stylesheets shared between pages can be split into files in another order, so
 * the built app page is checked: the build fails instead of shipping a broken layout.
 */
function checkStylesheetOrder(outDir) {
  const html = readFileSync(path.join(outDir, 'app', 'index.html'), 'utf8');
  const sheets = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/g)].map((m) => readFileSync(path.join(outDir, m[1]), 'utf8'));
  const base = sheets.findIndex((css) => /\.app\{[^}]*max-width:560px/.test(css));
  const wide = sheets.findIndex((css) => css.includes('.app.with-nav'));
  if (base === -1 || wide === -1 || base > wide) throw new Error('app stylesheets load in the wrong order: wide-screen rules would be overridden');
}

// Writes dist/sw.js with the exact list of built files to cache. Hand-written instead of a
// plugin library so the service worker stays small and easy to explain.
//
// The list is made from the files actually written to dist, after the build has finished: a
// phone installs a new version only if every listed file downloads, so one listed file that
// does not exist (for example an empty chunk the bundler drops at the end) blocks every update.
function serviceWorker() {
  return {
    name: 'khatasync-service-worker',
    apply: 'build',
    writeBundle(options) {
      const outDir = options.dir;
      checkStylesheetOrder(outDir);
      const built = listFiles(outDir).filter((f) => f !== 'sw.js' && !f.endsWith('.html'));
      // './' is the landing page, 'app/' the app and 'shop.html' the customer catalogue; all open offline.
      const files = ['./', 'app/', 'shop.html', ...built].sort();
      for (const f of files) {
        const onDisk = f === './' ? 'index.html' : f === 'app/' ? 'app/index.html' : f;
        if (!existsSync(path.join(outDir, onDisk))) throw new Error(`service worker would cache a missing file: ${f}`);
      }
      const hash = createHash('sha256');
      for (const f of [...files, 'index.html', 'app/index.html']) {
        const onDisk = f === './' ? 'index.html' : f === 'app/' ? 'app/index.html' : f;
        hash.update(f).update(readFileSync(path.join(outDir, onDisk)));
      }
      const source = readFileSync(path.join(here, 'src', 'sw-template.js'), 'utf8')
        .replace('__PRECACHE__', JSON.stringify(files))
        .replace('__VERSION__', hash.digest('hex').slice(0, 12));
      writeFileSync(path.join(outDir, 'sw.js'), source);
    },
  };
}

export default defineConfig({
  root: here,
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
  preview: { port: 4173, proxy: { '/api': 'http://localhost:8787' } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        landing: path.join(here, 'index.html'),
        app: path.join(here, 'app', 'index.html'),
        bench: path.join(here, 'bench.html'),
        shop: path.join(here, 'shop.html'), // customer catalogue for WhatsApp orders
      },
    },
  },
  plugins: [serviceWorker()],
});
