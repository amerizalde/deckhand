// core/ne-bridge.mjs — NetEase CloudMusic search (music.163.com cloudsearch, anonymous,
// free-tier mp3s). Downloads run through yt-dlp on https://music.163.com/song/{id}.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

export async function neSearch(q, limit = 20) {
  const res = await fetch('https://music.163.com/api/cloudsearch/pc', {
    method: 'POST',
    headers: {
      'user-agent': UA,
      'content-type': 'application/x-www-form-urlencoded',
      'referer': 'https://music.163.com/',
    },
    body: new URLSearchParams({ s: q, type: '1', offset: '0', limit: String(Math.min(limit, 50)), total: 'true' }),
  });
  if (!res.ok) throw new Error('ne search -> ' + res.status);
  const data = await res.json();
  const songs = (data.result && data.result.songs) || [];
  // NOTE (2026-12): anonymous cloudsearch rows carry no `duration` and empty `artists`;
  // `interval` is seconds. Anonymous streaming is fully gated by NetEase (player/url ->
  // null), so downloads need DECKHAND_NE_COOKIES (user account) via yt-dlp. Search is open.
  return songs
    .filter(s => s.id > 0)
    .map(s => ({
      source: 'ne',
      id: String(s.id),
      seed: 'ne:' + s.id,
      title: s.name,
      artists: (s.artists || []).map(a => a.name),
      dur: (s.interval || 0) * 1000,
      album: s.album && s.album.name,
      img: s.album && s.album.picUrl,
      imgLarge: s.album && s.album.picUrl,
      // yt-dlp's netease extractor matches /m/song?id=, not /song/<id>
      sourceUrl: 'https://music.163.com/m/song?id=' + s.id,
      type: 'track',
    }));
}
