// Launches Deckhand alone: starts the sidecar if it isn't already running,
// then opens the panel in the default browser.
// Double-click scripts/launch-deckhand.vbs for a windowless launch.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = process.env.DECKHAND_PORT || 8790;
const PANEL = `http://127.0.0.1:${PORT}/`;

const ping = async () => {
  try { return (await fetch(`http://127.0.0.1:${PORT}/ping`)).ok; } catch { return false; }
};

if (!(await ping())) {
  spawn(process.execPath, [join(ROOT, 'server', 'app.mjs')], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true,
  }).unref();
  for (let i = 0; i < 40 && !(await ping()); i++) await new Promise(r => setTimeout(r, 250)); // ~10s boot
}

// Open the panel through the default browser (Windows start handler).
spawn('cmd.exe', ['/c', 'start', '', PANEL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
