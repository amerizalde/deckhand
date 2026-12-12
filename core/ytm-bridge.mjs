// Deckhand — YouTube Music API bridge for Node.
// Adapted from Soranix `ytm-bridge.js` (MIT, (c) 2026 mixooo and Soranix contributors,
// upstream 973531c25205) — see ATTRIBUTION.md. Pure JSON parsers kept near-verbatim;
// the transport (call) is rewritten for Node: no DOM, Netscape cookie file -> Cookie
// header + SAPISIDHASH signing, static INNERTUBE_CONTEXT, global fetch.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const ORIGIN = 'https://music.youtube.com';
// Fallback WEB_REMIX context (used only if the live fetch fails).
const FALLBACK_CONTEXT = {
  client: { clientName: 'WEB_REMIX', clientVersion: '1.20231128.01.001', platform: 'DESKTOP_PLATFORM', hl: 'en', gl: 'US' },
};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

// Extract the JSON object value for "KEY": from a JS page (balanced-brace scan).
export function extractJsonObj(html, key) {
  const i = html.indexOf('"' + key + '":');
  if (i < 0) return null;
  let s = html.indexOf('{', i);
  let d = 0, inStr = false, esc = false;
  for (let j = s; j < html.length; j++) {
    const c = html[j];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') inStr = !inStr;
    if (inStr) continue;
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) return JSON.parse(html.slice(s, j + 1)); }
  }
  return null;
}

// Netscape cookies.txt -> { name: value }
export function parseCookies(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (f.length >= 7) out[f[5]] = f[6];
  }
  return out;
}

export class YtmBridge {
  constructor({ cookies = null } = {}) { this.cookies = cookies; this._ctx = null; }

  static async fromCookieFile(path) {
    return new YtmBridge({ cookies: parseCookies(await readFile(path, 'utf8')) });
  }

  // Like Soranix's page: use the site's own INNERTUBE_CONTEXT (fetched once, cached).
  async context() {
    if (this._ctx) return this._ctx;
    try {
      const r = await fetch(ORIGIN + '/music', { headers: { 'user-agent': UA } });
      const ctx = extractJsonObj(await r.text(), 'INNERTUBE_CONTEXT');
      if (ctx?.client) { this._ctx = ctx; return ctx; }
    } catch {}
    this._ctx = FALLBACK_CONTEXT;
    return this._ctx;
  }

  async call(endpoint, body) {
    const context = await this.context();
    const headers = {
      'content-type': 'application/json',
      'x-goog-authuser': '0',
      'x-origin': ORIGIN,
      origin: ORIGIN,
      referer: ORIGIN + '/',
      'user-agent': UA,
    };
    if (this.cookies) {
      headers.cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
      const sid = this.cookies['__Secure-3PAPISID'] || this.cookies['SAPISID'];
      if (sid) {
        const ts = Math.floor(Date.now() / 1000);
        const h = createHash('sha1').update(`${ts} ${sid} ${ORIGIN}`).digest('hex');
        headers.authorization = `SAPISIDHASH ${ts}_${h}`;
      }
    }
    const r = await fetch(`${ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: 'POST', headers, body: JSON.stringify({ context, ...body }),
    });
    if (!r.ok) throw new Error('YouTube Music answered ' + r.status);
    return r.json();
  }

  // ---- pure Soranix parsers (verbatim) ----
  static txt = r => (r?.runs || []).map(x => x.text).join('') || r?.simpleText || '';
  static toMs = s => { const p = String(s || '').trim().split(':').map(Number); return p.length > 1 && !p.some(isNaN) ? p.reduce((a, b) => a * 60 + b, 0) * 1000 : 0; };
  static big = url => String(url || '').replace(/=w\d+-h\d+[^&?]*$/, '=w544-h544-l90-rj');
  static walk(o, key, out = []) {
    if (o && typeof o === 'object') {
      if (Array.isArray(o)) { for (const x of o) YtmBridge.walk(x, key, out); return out; }
      for (const k in o) { if (k === key) out.push(o[k]); else YtmBridge.walk(o[k], key, out); }
    }
    return out;
  }
  static pageType = run => run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';

  song(r) {
    const { txt, toMs, big, walk, pageType } = YtmBridge;
    const we = walk(r.overlay, 'watchEndpoint')[0] || walk(r.flexColumns, 'watchEndpoint')[0];
    const id = r.playlistItemData?.videoId || we?.videoId;
    if (!id) return null;
    const type = we?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || '';
    const cols = (r.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer?.text);
    const runs = cols.slice(1).flatMap(c => c?.runs || []);
    let artists = runs.filter(x => /ARTIST|USER_CHANNEL/.test(pageType(x))).map(x => x.text);
    const album = runs.find(x => /ALBUM/.test(pageType(x)))?.text || '';
    const durText = txt(r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text) || runs.map(x => x.text).find(t => /^\d+:\d\d(:\d\d)?$/.test(t.trim())) || '';
    if (!artists.length) {
      const parts = runs.map(x => x.text).join('').split(' • ').map(s => s.trim()).filter(Boolean);
      const a = parts.find(p => !/^(song|video|episode|podcast|playlist|album|single|ep|artist)$/i.test(p) && !/^\d+:\d\d/.test(p)
        && !/\b(views?|plays?|subscribers?|listeners?|songs?|episodes?)$/i.test(p) && !/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(p) && !/^\d{4}$/.test(p) && !/\bago$/i.test(p));
      if (a) artists = [a];
    }
    const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    return { videoId: id, type, title: txt(cols[0]), artists, album, dur: toMs(durText), img: thumbs[0]?.url || '', imgLarge: big(thumbs.at(-1)?.url) };
  }

  songs(j) { return YtmBridge.walk(j, 'musicResponsiveListItemRenderer').map(r => this.song(r)).filter(Boolean); }

  async search(q) {
    let j = await this.call('search', { query: String(q), params: 'EgWKAQIIAWoMEA4QChADEAQQCRAF' });
    let out = this.songs(j);
    if (!out.length) out = this.songs(await this.call('search', { query: String(q) }));
    return out.slice(0, 60);
  }

  // one song/video by id (queue lookup) — Soranix song(id)
  async songById(id) {
    const { txt, toMs, big, walk, pageType } = YtmBridge;
    const p = walk(await this.call('music/get_queue', { videoIds: [String(id)] }), 'playlistPanelVideoRenderer')[0];
    if (!p) return null;
    const by = p.longBylineText?.runs || [], thumbs = p.thumbnail?.thumbnails || [];
    const who = by.filter(x => /ARTIST|USER_CHANNEL|PODCAST/.test(pageType(x))).map(x => x.text);
    return { videoId: p.videoId || String(id), type: p.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || '',
      title: txt(p.title), artists: who.length ? who : [txt(p.shortBylineText)].filter(Boolean), album: by.find(x => /ALBUM/.test(pageType(x)))?.text || '',
      dur: toMs(txt(p.lengthText)), img: thumbs[0]?.url || '', imgLarge: big(thumbs.at(-1)?.url) };
  }

  async album(id) { return this.songs(await this.call('browse', { browseId: String(id) })); }
  async liked() { return this.songs(await this.call('browse', { browseId: 'VLLM' })); }
  async playlist(id) { return this.songs(await this.call('browse', { browseId: 'VL' + String(id) })); }
}
