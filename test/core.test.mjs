import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { deckhandId, seedOf, baseName, parseName, sanitize } from '../core/naming.mjs';
import { normalizeCrate } from '../core/config.mjs';
import { parseCookies, YtmBridge } from '../core/ytm-bridge.mjs';
import { RateLimiter } from '../core/ratelimit.mjs';
import { buildArgs } from '../core/yt-dlp.mjs';
import { neSearch } from '../core/ne-bridge.mjs';

test('deckhandId deterministic 8 hex', () => {
  const a = deckhandId('dQw4w9WgXcQ');
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.equal(a, deckhandId('dQw4w9WgXcQ'));
  assert.notEqual(a, deckhandId('otherId'));
});

test('baseName + parseName roundtrip with sanitize', () => {
  const b = baseName({ title: 'Bad <Guy>: "Live"', artists: ['DJ/Foo?'], videoId: 'vid1' });
  assert.ok(!/[<>:"/\\|?*]/.test(b));
  assert.ok(b.endsWith(']'), b);
  const f = b + '.m4a';
  const p = parseName(f);
  assert.ok(p, 'parses: ' + f);
  assert.equal(p.id, deckhandId('vid1'));
});

test('parseCookies reads Netscape format', () => {
  const c = parseCookies('# comment\n\t\n.music.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tabc123\n.music.youtube.com\tTRUE\t/\tTRUE\t0\t__Secure-3PAPISID\tdef456');
  assert.equal(c.SAPISID, 'abc123');
  assert.equal(c['__Secure-3PAPISID'], 'def456');
});

test('song() parses a musicResponsiveListItemRenderer search row', () => {
  const y = new YtmBridge();
  const row = {
    musicResponsiveListItemRenderer: {},
    playlistItemData: { videoId: 'VID123' },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song Title' }] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [
        { text: 'Artist Name', navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } },
        { text: ' • ' },
        { text: 'Album Name', navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } } } } },
        { text: ' • ' }, { text: '3:21' },
      ] } } },
    ],
    overlay: { thumbnailOverlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: { watchEndpoint: { videoId: 'VID123', watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } } } } } } } } },
  };
  const s = y.song(row);
  assert.equal(s.videoId, 'VID123');
  assert.equal(s.title, 'Song Title');
  assert.equal(s.artists[0], 'Artist Name');
  assert.equal(s.album, 'Album Name');
  assert.equal(s.dur, 201000);
  assert.equal(s.type, 'MUSIC_VIDEO_TYPE_ATV');
});

test('songs() walks nested JSON', () => {
  const y = new YtmBridge();
  const j = { a: { b: [{ musicResponsiveListItemRenderer: { playlistItemData: { videoId: 'X1' }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'T' }] } } }] } }] } };
  assert.equal(y.songs(j).length, 1);
});

test('rate limiter: concurrency<=2, spacing respected', async () => {
  const rl = new RateLimiter({ max: 2, minGapMs: 20 });
  let active = 0, peak = 0;
  const t0 = Date.now();
  const runs = Array.from({ length: 6 }, (_, i) => rl.run('h', async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, 10));
    active--;
    return i;
  }));
  await Promise.all(runs);
  assert.ok(peak <= 2, 'peak ' + peak);
  assert.ok(Date.now() - t0 >= 5 * 20, 'spacing total too fast: ' + (Date.now() - t0));
});

test('rate limiter: dedupe coalesces identical inflight keys', async () => {
  const rl = new RateLimiter({ max: 3, minGapMs: 0 });
  let calls = 0;
  const fn = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return 'v'; };
  const [a, b] = await Promise.all([rl.run('h', fn, 'k'), rl.run('h', fn, 'k')]);
  assert.equal(calls, 1);
});

test('yt-dlp buildArgs: m4a format, restrict names, url, cookies', () => {
  const args = buildArgs({ videoId: 'abc', outDir: 'C:/crate', base: 'A - T [DeckhandId-12345678]', cookiesFile: 'C:/c.txt' });
  assert.ok(args.includes('bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best'));
  assert.ok(args.includes('--restrict-filenames'));
  assert.ok(args.join(' ').includes('watch?v=abc'));
  assert.ok(args.includes('--cookies'));
});

test('yt-dlp buildArgs: sourceUrl override for non-ytm services', () => {
  const args = buildArgs({ sourceUrl: 'https://soundcloud.com/u/t', outDir: 'C:/crate', base: 'A - T [DeckhandId-12345678]' });
  assert.ok(args.at(-1) === 'https://soundcloud.com/u/t');
  assert.ok(!args.join(' ').includes('watch?v='));
});

test('naming: seed namespaces non-ytm ids; ytm keeps bare videoId', () => {
  assert.notEqual(deckhandId('sc:123'), deckhandId('123'));
  assert.equal(seedOf({ seed: 'sc:123', videoId: 'x' }), 'sc:123');
  assert.equal(seedOf({ videoId: 'abc' }), 'abc');
});

test('ne: cloudsearch maps to Deckhand meta (network; DECKHAND_LIVE=1)', async () => {
  if (process.env.DECKHAND_LIVE !== '1') return;
  const items = await neSearch('faye wong', 5);
  assert.ok(items.length > 0, 'no results');
  assert.ok(items[0].sourceUrl.includes('music.163.com/song/'));
  assert.ok(items[0].seed.startsWith('ne:'));
});

test('live: YTM search + metadata (network; DECKHAND_LIVE=1)', async () => {
  if (process.env.DECKHAND_LIVE !== '1') return;
  const y = new YtmBridge();
  const items = await y.search('daft punk get lucky');
  assert.ok(items.length > 0, 'no results');
  const s = items.find(x => x.videoId);
  const meta = await y.songById(s.videoId);
  assert.ok(meta.title.length > 0);
  assert.equal(meta.videoId, s.videoId);
});

test('normalizeCrate: absolute accepted, relative rejected, blank falls back to default', () => {
  const abs = path.resolve('.'); // guaranteed absolute on any platform
  assert.equal(normalizeCrate(abs, 'ignored').dir, abs);
  const rel = normalizeCrate('just/relative', abs);
  assert.equal(rel.ok, false);
  assert.match(rel.error, /absolute/);
  assert.equal(normalizeCrate('', abs).dir, abs);
});
