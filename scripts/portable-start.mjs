// Portable launcher: seeds config.local.json (crate = <app>/crate) on first run,
// starts the sidecar if it isn't already running, then opens the panel.
// Double-click "Start Deckhand.vbs" in the portable root for a windowless launch.
import { spawn } from 'node:child_process';
import { writeFile, mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = process.env.DECKHAND_PORT || 8790;
const PANEL = `http://127.0.0.1:${PORT}/`;
const CFG = join(ROOT, 'config.local.json');
const CRATE = join(ROOT, 'crate');

// First run: crate lives inside the portable folder (the panel can move it later).
await mkdir(CRATE, { recursive: true });
await access(CFG).catch(() => writeFile(CFG, JSON.stringify({ crate: CRATE }, null, 2)));

const ping = async () => {
  try { return (await fetch(`http://127.0.0.1:${PORT}/ping`)).ok; } catch { return false; }
};

if (!(await ping())) {
  spawn(process.execPath, [join(ROOT, 'server', 'app.mjs')], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true,
  }).unref();
  for (let i = 0; i < 40 && !(await ping()); i++) await new Promise(r => setTimeout(r, 250)); // ~10s boot
}

spawn('cmd.exe', ['/c', 'start', '', PANEL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
