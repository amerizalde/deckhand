// Deckhand sidecar — plain node:http, binds 127.0.0.1. No deps. (plan M1.5/M3.2)
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { YtmBridge, parseCookies } from '../core/ytm-bridge.mjs';
import { RateLimiter } from '../core/ratelimit.mjs';
import { fetchById, ytDlpJson } from '../core/yt-dlp.mjs';
import { neSearch } from '../core/ne-bridge.mjs';
import { normalizeCrate } from '../core/config.mjs';
import { makeCueApplier } from '../core/cues.mjs';
import { previewArgs, pickPreview, PreviewCache } from '../core/preview.mjs';

// SoundCloud search runs through yt-dlp's scsearch2 extractor (zero-maintenance:
// yt-dlp ships and rotates the client_id; we only parse the JSON).
async function scSearch(q, limit = 20) {
  const data = await ytDlpJson(['--flat-playlist', `--playlist-items=1-${limit}`, `scsearch2:${q}`]);
  return (data.entries || [])
    .filter(e => e.webpage_url && e.duration > 90) // drop 30s previews / stubs
    .map(e => ({
      source: 'sc',
      id: String(e.id),
      seed: 'sc:' + e.id,
      title: e.title,
      artists: [e.uploader].filter(Boolean),
      dur: Math.round((e.duration || 0) * 1000),
      img: e.thumbnail || '',
      imgLarge: e.thumbnail || '',
      sourceUrl: e.webpage_url,
      type: 'track',
    }));
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PANEL = join(ROOT, 'panel');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const PORT = Number(process.env.DECKHAND_PORT || 8790);
const TOKEN = process.env.DECKHAND_TOKEN || ''; // empty = dev mode (loopback only)
// Download directory: env var beats the panel setting (config.local.json) beats the default.
// The panel can change it at runtime; the change survives restarts.
const CONFIG_FILE = join(ROOT, 'config.local.json');
const DEFAULT_CRATE = join(ROOT, '..', 'crate');
let crate = resolvePath(process.env.DECKHAND_CRATE || DEFAULT_CRATE);
let savedCfg = {};
try {
  savedCfg = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
  if (!process.env.DECKHAND_CRATE && savedCfg.crate) {
    const n = normalizeCrate(savedCfg.crate, DEFAULT_CRATE);
    if (n.ok) crate = n.dir;
  }
} catch { /* no config file yet */ }
const cueApplier = makeCueApplier(ROOT, savedCfg); // autoCues:false / cuesPython:"py3.12" to tune
const COOKIES = process.env.DECKHAND_YTM_COOKIES || '';
const NE_COOKIES = process.env.DECKHAND_NE_COOKIES || ''; // NetEase needs a login cookie to stream

const limiter = new RateLimiter({ max: 3, minGapMs: 110 });
const dlLimiter = new RateLimiter({ max: 1, minGapMs: 2000 });
const prevLimiter = new RateLimiter({ max: 2, minGapMs: 300 });
const previews = new PreviewCache();
const STREAM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const ytm = COOKIES ? await YtmBridge.fromCookieFile(COOKIES) : new YtmBridge();

const jobs = new Map();       // jobId -> {state, meta, path, error}
const ready = [];             // completed jobIds awaiting deck pickup
let jobSeq = 0;

function enqueueDownload(meta) {
  const jobId = 'j' + (++jobSeq) + '-' + randomBytes(3).toString('hex');
  const job = { id: jobId, state: 'queued', meta, path: null, error: null, createdAt: Date.now() };
  jobs.set(jobId, job);
  dlLimiter.run('yt-dlp', async () => {
    job.state = 'downloading';
    try {
      const cookies = (meta.source === 'ne' && NE_COOKIES) ? NE_COOKIES : (COOKIES || undefined);
      const r = await fetchById(meta, { outDir: crate, cookiesFile: cookies });
      // Auto-cue pass: embed Serato Markers2 hot cues BEFORE the file is
      // announced, so Mixxx's first scan/parse imports them as hot cues.
      if (r.path && cueApplier.enabled()) {
        job.state = 'analyzing';
        try {
          const cued = await cueApplier.apply(r.path);
          job.cues = cued?.embedded ?? 0;
        } catch (e) { job.cues = 0; job.cueError = String(e.message || e); }
      }
      job.path = r.path; job.state = 'done'; ready.push(jobId);
    } catch (e) {
      job.state = 'error'; job.error = String(e.stderr || e.message || e);
    }
  }).catch(() => {});
  return job;
}

async function serveStatic(pathname, res, send) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.replace(/^\/+/, ''));
  const file = join(PANEL, rel);
  if (!file.startsWith(PANEL)) return send(403, { error: 'no' });
  let buf;
  try { buf = await readFile(file); } catch { return null; }
  const type = MIME[rel.slice(rel.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(buf);
  return true;
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(obj === null || obj === undefined ? '' : JSON.stringify(obj)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-deckhand-token,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); return res.end(); }

  // web panel: static files are open; the token gates the API only
  if (req.method === 'GET' && !url.pathname.startsWith('/api/') && url.pathname !== '/ping') {
    if (await serveStatic(url.pathname, res, send) === null) return send(404, { error: 'not found' });
    return;
  }

  if (TOKEN && req.headers['x-deckhand-token'] !== TOKEN && url.searchParams.get('t') !== TOKEN) return send(401, { error: 'bad token' });

  if (url.pathname === '/ping') return send(200, { ok: true, name: 'deckhand', version: '0.1.0' });

  if (url.pathname === '/api/search') {
    const q = url.searchParams.get('q') || '';
    const service = url.searchParams.get('service') || 'ytm';
    if (!q) return send(400, { error: 'q required' });
    if (service === 'ytm') {
      const items = await limiter.run('music.youtube.com', () => ytm.search(q), 'search:' + q);
      return send(200, { items });
    }
    if (service === 'sc') {
      const items = await limiter.run('sc', () => scSearch(q), 'scsearch:' + q);
      return send(200, { items });
    }
    if (service === 'ne') {
      const items = await limiter.run('ne', () => neSearch(q), 'nesearch:' + q);
      return send(200, { items });
    }
    return send(400, { error: 'unknown service ' + service });
  }

  // ---- audio preview: resolve one stream per press, proxy bytes through us ----
  if (url.pathname === '/api/preview') {
    const meta = {
      source: url.searchParams.get('source') || 'ytm',
      videoId: url.searchParams.get('videoId') || '',
      sourceUrl: url.searchParams.get('sourceUrl') || '',
    };
    if (!meta.videoId && !meta.sourceUrl) return send(400, { error: 'videoId or sourceUrl required' });
    const cookies = (meta.source === 'ne' && NE_COOKIES) ? NE_COOKIES : (COOKIES || undefined);
    let info;
    try {
      info = await prevLimiter.run('preview', () => ytDlpJson(previewArgs(meta, cookies)));
    } catch (e) {
      return send(502, { error: 'preview extract failed: ' + String(e.stderr || e.message || e).split('\n').filter(Boolean).pop() });
    }
    const pick = pickPreview(info);
    if (!pick) return send(502, { error: 'no playable preview stream (DRM/VIP-gated track?)' });
    if (pick.hls) {
      // HLS-only track (SoundCloud today): CDN sends CORS *, so the panel plays
      // the playlist URL directly with hls.js — no byte proxying needed.
      return send(200, { pid: null, url: pick.url, hls: true, title: info.title || '', ct: pick.ct });
    }
    let cookieHeader = '';
    if (cookies) {
      try { cookieHeader = Object.entries(parseCookies(await readFile(cookies, 'utf8'))).map(([k, v]) => `${k}=${v}`).join('; '); } catch { /* cookie file unreadable: stream anonymously */ }
    }
    const pid = previews.set({ ...pick, cookieHeader });
    return send(200, { pid, title: info.title || '', ct: pick.ct, ext: pick.ext, size: pick.size });
  }

  if (url.pathname === '/api/preview/stream') {
    const e = previews.get(url.searchParams.get('pid') || '');
    if (!e) return send(404, { error: 'preview expired — press play again' });
    const headers = { 'user-agent': STREAM_UA };
    if (e.cookieHeader) headers.cookie = e.cookieHeader;
    if (/163\.com|126\.net|163yun/.test(new URL(e.url).hostname)) headers.referer = 'https://music.163.com/';
    if (req.headers.range) {
      // Google signs stream URLs with a per-request range cap: Chrome's media
      // pipeline asks for a 5MB window and googlevideo answers 403. Forward a
      // capped window instead — a 206 narrowed inside the client's requested
      // range is spec-valid, and the media stack fetches further windows as
      // it consumes (seeking keeps working).
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      const CAP = 1024 * 1024;
      if (m && (m[1] || m[2]) !== undefined) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        if (!m[2] || parseInt(m[2], 10) - start >= CAP) headers.range = `bytes=${start}-${start + CAP - 1}`;
        else headers.range = req.headers.range;
      } else headers.range = req.headers.range;
    }
    let up;
    try { up = await fetch(e.url, { headers }); } catch (err) { return send(502, { error: 'preview fetch failed: ' + (err.message || err) }); }
    const hdr = { 'content-type': e.ct, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'access-control-allow-origin': '*' };
    for (const k of ['content-range', 'content-length']) { const v = up.headers.get(k); if (v) hdr[k] = v; }
    res.writeHead(up.status, hdr);
    if (up.body) {
      const src = Readable.fromWeb(up.body);
      src.on('error', () => res.destroy());
      res.on('close', () => src.destroy()); // panel pressed stop: cancel upstream
      src.pipe(res);
    } else res.end();
    return;
  }

  if (url.pathname === '/api/config') {
    if (req.method === 'GET') return send(200, { crate, defaultCrate: DEFAULT_CRATE });
    if (req.method === 'POST') {
      const body = await readJson(req);
      const n = normalizeCrate(body.crate, DEFAULT_CRATE);
      if (!n.ok) return send(400, { error: n.error });
      try { await mkdir(n.dir, { recursive: true }); } catch (e) { return send(400, { error: 'cannot create ' + n.dir + ': ' + (e.message || e) }); }
      crate = n.dir;
      // Merge, don't clobber: config.local.json also carries the mixxx launch path.
      let savedCfg = {};
      try { savedCfg = JSON.parse(await readFile(CONFIG_FILE, 'utf8')); } catch { /* fresh file */ }
      try { await writeFile(CONFIG_FILE, JSON.stringify({ ...savedCfg, crate }, null, 2)); } catch { /* not fatal */ }
      console.log('download directory set to', crate);
      return send(200, { crate });
    }
    return send(405, { error: 'GET or POST' });
  }

  if (url.pathname === '/api/download' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body?.videoId && !body?.sourceUrl) return send(400, { error: 'videoId or sourceUrl required' });
    const job = enqueueDownload(body);
    return send(202, { jobId: job.id });
  }

  if (url.pathname === '/api/jobs') {
    return send(200, { jobs: [...jobs.values()].map(j => ({ id: j.id, state: j.state, path: j.path, error: j.error, cues: j.cues, cueError: j.cueError, title: j.meta?.title })) });
  }

  // Re-run the auto-cue pass on an existing crate file (path must be inside
  // the crate). Overwrites previous Markers2; Mixxx re-imports on next rescan.
  if (url.pathname === '/api/cues' && req.method === 'POST') {
    const body = await readJson(req);
    const norm = p => { const r = resolvePath(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
    const p = resolvePath(String(body?.path || ''));
    if (!norm(p).startsWith(norm(crate))) return send(400, { error: 'path must be inside the crate' });
    try {
      const r = await cueApplier.apply(p);
      return send(200, r ?? { skipped: true, reason: 'autoCues off or unsupported format' });
    } catch (e) { return send(502, { error: String(e.message || e) }); }
  }

  if (url.pathname === '/api/cues/scan' && req.method === 'POST') {
    // Kick off a crate-wide pass: embeds cues into every untagged track.
    let body = {};
    try { body = await readJson(req); }
    catch (e) { return send(400, { error: 'bad JSON body: ' + String(e.message || e) }); }
    let dir = crate;
    if (body?.dir) {
      const norm = p => { const r = resolvePath(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
      dir = resolvePath(String(body.dir));
      if (!norm(dir).startsWith(norm(crate))) return send(400, { error: 'dir must be inside the crate' });
    }
    try {
      const r = cueApplier.startScan(dir, {
        includeTagged: !!body?.includeTagged,
        limit: body?.limit ? Number(body.limit) : 0,
      });
      return send(200, r);
    } catch (e) { return send(409, { error: String(e.message || e) }); }
  }
  if (url.pathname === '/api/cues/scan' && req.method === 'GET') {
    return send(200, cueApplier.scanStatus());
  }

  if (url.pathname === '/api/deck' && req.method === 'POST') {
    const body = await readJson(req);
    const p = String(body?.path || '');
    if (!p) return send(400, { error: 'path required' });
    // Queue for the 2.6-beta QML screen (picks it up on its next poll)…
    const id = 'deck-' + randomBytes(4).toString('hex');
    jobs.set(id, { id, state: 'done', path: p, play: true, title: p });
    ready.unshift(id);
    // …and SysEx for the 2.5.4 stable JS-script path (winmm + WinRT senders).
    const run = (cmd, args) => new Promise(res2 => {
      const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      c.stdout.on('data', d => { out += d; });
      c.on('error', e => res2({ code: -1, out: String(e.message || e) }));
      c.on('exit', code => res2({ code, out: out.trim() }));
    });
    // WinRT sender (MIDI proxy port 'MIDI') + winmm sender (loopMIDI port 'DeckFetch').
    // On unpatched Windows 11 23H2 both transports are OS-broken (MIDI regression,
    // fixed by KB5036892); run both and surface the diagnostics.
    const winrt = await run(join(ROOT, 'bin', 'deckhand-midi', 'DeckhandMidi.exe'), ['MIDI', 'D' + p]);
    const winmm = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(ROOT, 'scripts', 'midi-ping.ps1'), '-SysEx', 'D' + p]);
    const lines = s => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean).pop() || '';
    return send(200, {
      ok: true, queued: true,
      winrt: lines(winrt.out),
      winmm: lines(winmm.out),
    });
  }

  if (url.pathname === '/api/pending') { // consumed by the Mixxx QML panel
    while (ready.length) {
      const j = jobs.get(ready.shift());
      if (j?.state === 'done' && j.path) return send(200, { path: j.path, play: true });
    }
    return send(204, null);
  }

  send(404, { error: 'not found' });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) reject(new Error('body too big')); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

await mkdir(crate, { recursive: true });
createServer((req, res) => handler(req, res).catch(e => { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message || e) })); }))
  .listen(PORT, '127.0.0.1', () => console.log(`Deckhand sidecar on http://127.0.0.1:${PORT} crate=${crate} token=${TOKEN ? 'on' : 'OFF(dev)'}`));
