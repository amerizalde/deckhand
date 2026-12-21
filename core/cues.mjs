// Auto-cue pass: runs tools/cues/apply_cues.py (librosa structure detector)
// on a freshly downloaded track and embeds Serato Markers2 hotcues
// (Verse/Build/Riser/Drop/Break/Chorus/Outro) into the file, BEFORE Mixxx
// ever scans it — Mixxx imports them as labeled, colored hot cues 1-8.
// All failures are non-fatal: the file ships without cues.
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, writeSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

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

  // Batch scan state: one crate-wide pass at a time; NDJSON progress log.
  const SCAN_LOG = join(tmpdir(), 'deckhand-cue-scan.ndjson');
  let scanChild = null;

  return {
    enabled() { return cfg.autoCues !== false && !!python && existsSync(script); },
    // Start a crate-wide scan (embeds cues into untagged files). Returns
    // {started:true} or throws if a scan is already running / tooling absent.
    startScan(dir, opts = {}) {
      if (scanChild) throw new Error('a cue scan is already running');
      if (!python || !existsSync(script)) throw new Error('cue tooling not installed');
      const fd = openSync(SCAN_LOG, 'w');
      const args = [script, dir, '--scan'];
      if (opts.includeTagged) args.push('--include-tagged');
      if (opts.limit) args.push('--limit', String(opts.limit));
      const child = spawn(python, args, { windowsHide: true, stdio: ['ignore', fd, 'ignore'] });
      child.on('exit', () => { closeSync(fd); scanChild = null; });
      scanChild = child;
      return { started: true, dir };
    },
    // Progress: counts from the NDJSON log + running flag.
    scanStatus() {
      let text = '';
      try { text = readFileSync(SCAN_LOG, 'utf8'); } catch { /* not started yet */ }
      const lines = text.split('\n').filter(l => l.startsWith('{'));
      let summary = null;
      const counts = { scanned: 0, embedded: 0, skipped_tagged: 0, errors: 0 };
      let lastFile = null;
      for (const l of lines) {
        let o; try { o = JSON.parse(l); } catch { continue; }
        if (o.summary) { summary = o.summary; lastFile = o.file ?? lastFile; continue; }
        counts.scanned++;
        if (o.status === 'embedded') counts.embedded++;
        else if (o.status === 'skipped_tagged') counts.skipped_tagged++;
        else if (o.status === 'error') counts.errors++;
        lastFile = o.file ?? lastFile;
      }
      return { running: !!scanChild, lastFile, counts, summary };
    },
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
