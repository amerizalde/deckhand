// yt-dlp runner: spawn pinned binary, download bestaudio (m4a, no ffmpeg needed),
// write .deckhand.json sidecar. (plan M1.3/M1.4; JSON3 progress: phase-1 uses
// completion only, progress events land in M2.)
import { execFile } from 'node:child_process';
import { readdir, writeFile, mkdir, stat, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseName, deckhandId, seedOf } from './naming.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const BIN = join(ROOT, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

export async function assertBin() {
  await access(BIN);
  const s = await stat(BIN);
  if (s.size < 1_000_000) throw new Error('yt-dlp binary looks truncated: ' + BIN);
}

export function buildArgs({ videoId, sourceUrl, outDir, base, cookiesFile, proxy }) {
  const args = [
    '-f', 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best',
    '--no-playlist', '--no-warnings', '--newline',
    '--restrict-filenames',
    '-o', join(outDir, `${base}.%(ext)s`),
  ];
  if (cookiesFile) args.push('--cookies', cookiesFile);
  if (proxy) args.push('--proxy', proxy);
  args.push(sourceUrl || `https://music.youtube.com/watch?v=${videoId}`);
  return args;
}

// JSON-mode yt-dlp invocation for search extractors (e.g. scsearch2:<query>).
export function ytDlpJson(args) {
  return new Promise((resolve, reject) => {
    execFile(BIN, ['-J', '--no-warnings', ...args], { maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stdout, stderr }));
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
  });
}

// fetchById(meta) -> {path, sidecar} — dedupe: if the exact base file exists, reuse it.
export async function fetchById(meta, opts = {}) {
  const { outDir, cookiesFile, proxy } = opts;
  await assertBin();
  await mkdir(outDir, { recursive: true });
  const base = baseName(meta);
  const files = await readdir(outDir);
  const existing = files.find(f => f.startsWith(base + '.'));
  if (existing) {
    const path = join(outDir, existing);
    return { path, deduped: true, sidecar: join(outDir, existing + '.deckhand.json') };
  }
  const args = buildArgs({ videoId: meta.videoId, sourceUrl: meta.sourceUrl, outDir, base, cookiesFile, proxy });
  await new Promise((resolve, reject) => {
    execFile(BIN, args, { maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stdout, stderr }));
      resolve();
    });
  });
  const after = await readdir(outDir);
  const made = after.find(f => f.startsWith(base + '.') && !f.endsWith('.deckhand.json'));
  if (!made) throw new Error('yt-dlp finished but produced no file for ' + base);
  const path = join(outDir, made);
  const sidecar = path + '.deckhand.json';
  await writeFile(sidecar, JSON.stringify({
    v: 1, source: meta.source || 'ytm', trackId: meta.id ?? meta.videoId,
    videoId: meta.videoId, title: meta.title, artists: meta.artists,
    album: meta.album || '', durMs: meta.dur || 0, img: meta.imgLarge || meta.img || '',
    deckhandId: deckhandId(seedOf(meta)), fetchedAt: new Date().toISOString(),
  }, null, 2));
  return { path, deduped: false, sidecar };
}
