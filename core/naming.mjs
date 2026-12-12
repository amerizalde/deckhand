// Deckhand file naming: "Artist - Title [DeckhandId-xxxxxxxx].ext"
// Deterministic id from videoId -> dedupe + state tracking (plan §3).
import { createHash } from 'node:crypto';

export function deckhandId(videoId) {
  return createHash('sha1').update(String(videoId)).digest('hex').slice(0, 8);
}

// Cross-service identity seed: ytm keeps bare videoId (stable ids from the first E2E);
// other services namespace their numeric id so they can't collide with YouTube ids.
export function seedOf(meta) {
  return meta.seed || meta.videoId;
}

export function sanitize(s) {
  return String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
}

export function baseName({ title, artists = [], videoId, seed }) {
  const a = sanitize(artists.join(', ')) || 'Unknown Artist';
  const t = sanitize(title) || 'Unknown Title';
  return `${a} - ${t} [DeckhandId-${deckhandId(seed || videoId)}]`;
}

// parse "Artist - Title [DeckhandId-xxxxxxxx].ext" from a filename
export function parseName(fileName) {
  const m = /^(.+) - (.+) \[DeckhandId-([0-9a-f]{8})\]\.[^.]+$/.exec(fileName);
  return m ? { artist: m[1], title: m[2], id: m[3] } : null;
}
