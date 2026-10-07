// Start the KhataSync synchronization server.
//   PORT     (default 8787)
//   DB_FILE  (default server/data/khatasync.sqlite)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { SqliteRelay } from './sqliteRelay.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const dbFile = process.env.DB_FILE ?? path.join(here, '..', 'data', 'khatasync.sqlite');
const staticDir = path.join(here, '..', '..', 'client', 'dist');

const relay = new SqliteRelay(openDatabase(dbFile));
createApp(relay, { staticDir }).listen(port, () => {
  console.log(`KhataSync server on http://localhost:${port} (database: ${dbFile})`);
});
