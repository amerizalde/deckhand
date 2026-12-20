// core/preview.mjs — click-to-hear previews. We ask the pinned yt-dlp to extract
// (not download) one progressive audio stream per track, then the sidecar proxies
// the bytes to the panel (Range-aware), which keeps every service working in HTML5
// <audio> with no CORS, no cookies in the browser, and token-gating intact.

import { randomBytes } from 'node:crypto';

// Progressive audio only, m4a (AAC) first so Safari/QuickTime plays it too.
export const PREVIEW_FMT = 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio';

// args for ytDlpJson() (which prepends -J); extract-only, no output files.
export function previewArgs(meta, cookiesFile) {
  const args = ['-f', PREVIEW_FMT, '--no-playlist'];
  if (cookiesFile) args.push('--cookies', cookiesFile);
  args.push(meta.sourceUrl || `https://music.youtube.com/watch?v=${meta.videoId}`);
  return args;
}

// Pick a stream a browser can play from the extraction JSON.
// Prefers a progressive stream (proxied by the sidecar). If the track is HLS-only
// (SoundCloud serves all streams as HLS since ~2024), returns the playlist URL
// flagged hls:true — the panel plays those with hls.js (CDN sends CORS *).
export function pickPreview(info) {
  const rank = f => {
    const ext = String(f.ext || '').toLowerCase();
    if (ext === 'm4a' || ext === 'm4b') return 0;
    if (ext === 'mp3') return 1;
    if (/mp4a|aac/.test(f.acodec || '')) return 2;
    if (/mp3/.test(f.acodec || '')) return 3;
    return 9;
  };
  // True HLS = the URL is a .m3u8 playlist (yt-dlp labels SC's 'm3u8_native';
  // YouTube DASH urls carry no .m3u8 and ARE direct media). Browser-fetchable
  // means the URL itself is http(s) — protocol labels like m3u8_native sit on
  // perfectly fetchable https playlists.
  const isHlsUrl = u => /\.m3u8([?#]|$)/.test(String(u));
  const isHttpUrl = u => /^https?:/i.test(String(u));
  const progressive = (info?.formats || []).filter(f => f?.url && isHttpUrl(f.url) && !isHlsUrl(f.url));
  const pool = progressive.filter(f => rank(f) < 9);
  const pick = (pool.length ? pool : progressive)
    .sort((a, b) => (rank(a) - rank(b)) || ((b.tbr || b.abr || 0) - (a.tbr || a.abr || 0)))[0];
  if (pick) {
    const ext = String(pick.ext || 'm4a').toLowerCase();
    return { url: pick.url, ext, ct: ctOf(ext), hls: false, tbr: pick.tbr || null, size: pick.size || pick.filesize || null };
  }
  // Single-format site: the top-level url — never a .m3u8 playlist.
  if (info?.url && isHttpUrl(info.url) && !isHlsUrl(info.url)) {
    const ext = String(info.ext || 'm4a').toLowerCase();
    return { url: info.url, ext, ct: ctOf(ext), hls: false, size: info.filesize || null };
  }
  // HLS-only: best-bitrate fetchable playlist, for the panel's hls.js.
  const hls = (info?.formats || []).filter(f => f?.url && isHttpUrl(f.url) && isHlsUrl(f.url))
    .sort((a, b) => (b.tbr || b.abr || 0) - (a.tbr || a.abr || 0))[0];
  if (hls) return { url: hls.url, ext: 'm3u8', ct: 'application/vnd.apple.mpegurl', hls: true, tbr: hls.tbr || null, size: null };
  return null;
}

const ctOf = ext => ({ mp3: 'audio/mpeg', webm: 'audio/webm', ogg: 'audio/ogg' })[ext] || 'audio/mp4';

// pid -> {url, ct, cookieHeader}. Signed stream URLs expire in ~6h; we hold ours
// 30 min (panel re-resolves on every play press) and cap entries so RAM is bounded.
export class PreviewCache {
  constructor({ ttlMs = 30 * 60 * 1000, max = 100 } = {}) { this.ttl = ttlMs; this.max = max; this.map = new Map(); }
  set(entry) {
    const pid = randomBytes(4).toString('hex');
    this.map.set(pid, { ...entry, at: Date.now() });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value); // oldest insertion
    return pid;
  }
  get(pid) {
    const e = this.map.get(pid);
    if (!e) return null;
    if (Date.now() - e.at > this.ttl) { this.map.delete(pid); return null; }
    return e;
  }
}
