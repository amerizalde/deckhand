// Fetch pinned yt-dlp binary from official GitHub releases; record/verify SHA-256.
// node scripts/fetch-bin.mjs [--update]
import { writeFile, readFile, mkdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const URL_BIN = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
const DEST = join(ROOT, 'bin', 'yt-dlp.exe');
const PIN = join(ROOT, 'core', 'pin.json');

async function main() {
  const update = process.argv.includes('--update');
  await access(DEST).then(() => { console.log('bin present:', DEST); process.exit(0); }, () => {});
  console.log('downloading', URL_BIN);
  const r = await fetch(URL_BIN, { redirect: 'follow' });
  if (!r.ok) throw new Error('download failed: ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  const sha = createHash('sha256').update(buf).digest('hex');
  let pin = { ytDlpExe: {} };
  try { pin = JSON.parse(await readFile(PIN, 'utf8')); } catch {}
  const cur = pin.ytDlpExe?.sha256;
  if (cur && cur !== sha && !update) throw new Error(`SHA mismatch! pinned=${cur} got=${sha} (use --update to repin)`);
  pin.ytDlpExe = { sha256: sha, url: URL_BIN, fetchedAt: new Date().toISOString(), bytes: buf.length };
  await mkdir(join(ROOT, 'bin'), { recursive: true });
  await writeFile(DEST, buf);
  await writeFile(PIN, JSON.stringify(pin, null, 2));
  console.log('saved', DEST, `${buf.length} bytes`, 'sha256=' + sha);
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
