// Download-directory validation, shared by the sidecar and its tests.
import { isAbsolute, resolve } from 'node:path';

// normalizeCrate(input, defaultDir) -> {ok, dir} | {ok:false, error}
// Rules: user-set values must be absolute (no surprises about "where did my file go");
// the default (env or built-in) is allowed to be relative to the app root.
export function normalizeCrate(input, defaultDir) {
  const s = String(input ?? '').trim();
  if (!s) return { ok: true, dir: resolve(defaultDir) };
  if (!isAbsolute(s)) return { ok: false, error: 'download directory must be an absolute path (e.g. D:\\music\\deckhand)' };
  return { ok: true, dir: resolve(s) };
}
