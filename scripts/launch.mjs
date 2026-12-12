// Launches Deckhand and Mixxx together: starts the sidecar if it isn't already
// running, then starts Mixxx. Mixxx's path lives in config.local.json:
//   { "mixxx": { "exe": "C:\\Program Files\\Mixxx\\mixxx.exe", "args": [] } }
// Double-click scripts/launch-mixxx.vbs for a windowless launch.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = process.env.DECKHAND_PORT || 8790;

const cfg = await readFile(join(ROOT, 'config.local.json'), 'utf8').then(JSON.parse).catch(() => ({}));
const mixxx = cfg.mixxx || {};
if (!mixxx.exe) {
  console.error('Set the Mixxx path in config.local.json, e.g.\n  { "mixxx": { "exe": "C:\\\\Program Files\\\\Mixxx\\\\mixxx.exe" } }');
  process.exit(1);
}

const ping = async () => {
  try { return (await fetch(`http://127.0.0.1:${PORT}/ping`)).ok; } catch { return false; }
};

if (!(await ping())) {
  spawn(process.execPath, [join(ROOT, 'server', 'app.mjs')], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true,
  }).unref();
  for (let i = 0; i < 40 && !(await ping()); i++) await new Promise(r => setTimeout(r, 250)); // ~10s boot
}

spawn(mixxx.exe, mixxx.args || [], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
