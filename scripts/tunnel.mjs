// Starts the public HTTPS address for the local server (http://localhost:8787).
// Finds ngrok even when the terminal was opened before ngrok was installed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const DOMAIN = process.env.KHATASYNC_DOMAIN ?? 'unprudentially-puisne-anja.ngrok-free.dev';
const PORT = process.env.PORT ?? '8787';

const candidates = ['ngrok'];
if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  candidates.push(
    path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages', 'Ngrok.Ngrok_Microsoft.Winget.Source_8wekyb3d8bbwe', 'ngrok.exe'),
    path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ngrok.exe'),
  );
}

function start(index) {
  const exe = candidates[index];
  if (!exe) {
    console.error('ngrok was not found. Install it with: winget install Ngrok.Ngrok');
    process.exit(1);
  }
  if (exe !== 'ngrok' && !existsSync(exe)) return start(index + 1);
  const child = spawn(exe, ['http', `--url=${DOMAIN}`, PORT], { stdio: 'inherit' });
  child.on('error', (error) => {
    if (error.code === 'ENOENT') start(index + 1);
    else {
      console.error(error.message);
      process.exit(1);
    }
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

console.log(`Opening https://${DOMAIN} -> http://localhost:${PORT}`);
start(0);
