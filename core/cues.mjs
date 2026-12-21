// Auto-cue pass: runs tools/cues/apply_cues.py (librosa structure detector)
// on a freshly downloaded track and embeds Serato Markers2 hotcues
// (Verse/Build/Riser/Drop/Break/Chorus/Outro) into the file, BEFORE Mixxx
// ever scans it — Mixxx imports them as labeled, colored hot cues 1-8.
// All failures are non-fatal: the file ships without cues.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const EXTENSIONS = new Set(['.mp3', '.m4a', '.mp4', '.ogg', '.flac']);

export function makeCueApplier(ROOT, cfg = {}) {
  const toolsDir = join(ROOT, 'tools', 'cues');
  const script = join(toolsDir, 'apply_cues.py');
  const python = cfg.cuesPython
    || (existsSync(join(toolsDir, '.venv', 'Scripts', 'python.exe'))
        ? join(toolsDir, '.venv', 'Scripts', 'python.exe')
        : (existsSync(join(toolsDir, '.venv', 'bin', 'python'))
           ? join(toolsDir, '.venv', 'bin', 'python') : null));

  function run(path, extraArgs = []) {
    return new Promise((resolve, reject) => {
      const p = spawn(python, [script, path, ...extraArgs], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      const killer = setTimeout(() => { p.kill(); reject(new Error('cues timeout')); }, 240000);
      p.stdout.on('data', d => { out += d; });
      p.stderr.on('data', d => { err += d; });
      p.on('error', e => { clearTimeout(killer); reject(e); });
      p.on('exit', code => {
        clearTimeout(killer);
        if (code !== 0) return reject(new Error('cues exit ' + code + ': ' + err.split('\n').pop()));
        try { resolve(JSON.parse(out.trim().split('\n').pop())); }
        catch (e) { reject(new Error('cues bad JSON: ' + out.slice(0, 200))); }
      });
    });
  }

  return {
    enabled() { return cfg.autoCues !== false && !!python && existsSync(script); },
    // Resolve-then-embed. Returns the cue list, or null when skipped.
    async apply(path) {
      if (!this.enabled()) return null;
      const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
      if (!EXTENSIONS.has(ext)) return null;
      const r = await run(path);
      return r;
    },
    // Dry-run preview (no write) for the panel.
    async preview(path) {
      if (!python || !existsSync(script)) throw new Error('cue tooling not installed');
      return run(path, ['--dry-run']);
    },
  };
}
