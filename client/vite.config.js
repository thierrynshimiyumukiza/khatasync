import { defineConfig } from 'vite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));

// Emits dist/sw.js with the exact list of built files to cache. Hand-written instead of a
// plugin library so the service worker stays small and easy to explain.
function serviceWorker() {
  return {
    name: 'khatasync-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const publicFiles = readdirSync(path.join(here, 'public'), { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => path.relative(path.join(here, 'public'), path.join(d.parentPath ?? d.path, d.name)).replaceAll('\\', '/'));
      // './' is the landing page, 'app/' the app and 'shop.html' the customer catalogue; all open offline.
      const files = ['./', 'app/', 'shop.html', ...Object.keys(bundle), ...publicFiles].sort();
      const version = createHash('sha256').update(files.join('|')).update(JSON.stringify(Object.values(bundle).map((c) => c.code ?? c.source?.length ?? ''))).digest('hex').slice(0, 12);
      const source = readFileSync(path.join(here, 'src', 'sw-template.js'), 'utf8')
        .replace('__PRECACHE__', JSON.stringify(files))
        .replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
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
