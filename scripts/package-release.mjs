// Builds the portable Windows release: a self-contained folder (bundled node +
// pinned yt-dlp) zipped for a GitHub release, plus the windowless start script,
// a startup opt-in, and a self-deleting uninstaller.
// node scripts/package-release.mjs [--node v22.x.y]  -> dist/deckhand-<ver>-win-x64.zip
import { cp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const DIST = join(ROOT, 'dist');
const APP = join(DIST, 'Deckhand');            // zip root folder
const APPDIR = join(APP, 'app');

const powershell = (cmd) =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd],
    { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 }).toString().trim();

// 1. Portable layout -----------------------------------------------------------
await rm(DIST, { recursive: true, force: true });
await mkdir(join(APPDIR, 'scripts'), { recursive: true });
await mkdir(join(APPDIR, 'bin'), { recursive: true });
for (const dir of ['server', 'core', 'panel', 'brand']) {
  await cp(join(ROOT, dir), join(APPDIR, dir), { recursive: true });
}
for (const f of ['scripts/portable-start.mjs', 'package.json', 'README.md', 'LICENSE']) {
  await cp(join(ROOT, f), join(APPDIR, f)).catch(() => {}); // LICENSE optional
}
const ytdlp = join(ROOT, 'bin', 'yt-dlp.exe');
await cp(ytdlp, join(APPDIR, 'bin', 'yt-dlp.exe')); // pinned binary (core/pin.json ships in core/)

// 2. Bundled Node runtime (x64, latest v22 LTS) --------------------------------
const cliNode = process.argv.indexOf('--node');
let ver = cliNode > 0 ? process.argv[cliNode + 1] : null;
if (!ver) {
  const listing = await fetch('https://nodejs.org/dist/latest-v22.x/').then(r => r.text());
  ver = listing.match(/node-v(\d+\.\d+\.\d+)-win-x64\.zip/)[1];
}
const zipName = `node-v${ver}-win-x64`;
const tmp = join(DIST, '_node');
await mkdir(tmp, { recursive: true });
console.log(`downloading ${zipName}.zip ...`);
const dl = await fetch(`https://nodejs.org/dist/v${ver}/${zipName}.zip`, { redirect: 'follow' });
if (!dl.ok) throw new Error(`node download failed: ${dl.status}`);
const buf = Buffer.from(await dl.arrayBuffer());
if (buf.length < 10_000_000) throw new Error(`node download looks truncated: ${buf.length} bytes`);
await writeFile(join(tmp, `${zipName}.zip`), buf);
powershell(`Expand-Archive -LiteralPath '${join(tmp, zipName + '.zip')}' -DestinationPath '${tmp}' -Force`);
await cp(join(tmp, zipName, 'node.exe'), join(APP, 'runtime', 'node.exe'), { recursive: false }).catch(async () => {
  await mkdir(join(APP, 'runtime'), { recursive: true });
  await cp(join(tmp, zipName, 'node.exe'), join(APP, 'runtime', 'node.exe'));
});
await rm(tmp, { recursive: true, force: true });

// 3. Entry scripts --------------------------------------------------------------
await writeFile(join(APP, 'Start Deckhand.vbs'), `' Deckhand portable: windowless start (sidecar + panel).
Dim sh, root
Set sh = CreateObject("WScript.Shell")
root = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\\") - 1)
sh.CurrentDirectory = root & "\\app"
sh.Run """" & root & "\\runtime\\node.exe"" scripts\\portable-start.mjs", 0, False
`);

await writeFile(join(APP, 'Add to Startup.cmd'), `@echo off
rem Adds "Start Deckhand" to your Windows Startup folder (logon autostart).
powershell -NoProfile -Command "$ws=New-Object -ComObject WScript.Shell; $l=$ws.CreateShortcut((Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Deckhand.lnk')); $l.TargetPath='C:\\Windows\\System32\\wscript.exe'; $l.Arguments='"%~dp0Start Deckhand.vbs"'; $l.WorkingDirectory='%~dp0'; $l.IconLocation='%~dp0app\\brand\\deckhand.ico,0'; $l.Save()"
echo Deckhand will start automatically at logon.
pause
`);

await writeFile(join(APP, 'Uninstall.cmd'), `@echo off
rem Stops Deckhand, removes its shortcuts, then deletes the whole portable folder.
rem Nothing is written to the registry.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Uninstall.ps1"
`);

await writeFile(join(APP, 'Uninstall.ps1'), `# Stops Deckhand, removes shortcuts, deletes this folder (no registry writes).
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*\\app\\server\\app.mjs*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$lnks = @(
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Deckhand.lnk'),
  (Join-Path $env:USERPROFILE 'Desktop\\Deckhand.lnk')
)
Remove-Item -LiteralPath $lnks -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
try {
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
} catch {
  # Folder busy (e.g. this script's own handle): spawn a TEMP copy that retries detached.
  $tmp = Join-Path $env:TEMP ('dh-del-' + [guid]::NewGuid().ToString('N') + '.ps1')
  Set-Content -Path $tmp -Value "Start-Sleep 3; Remove-Item -LiteralPath '$root' -Recurse -Force; Remove-Item -LiteralPath '$tmp' -Force"
  Start-Process powershell -WindowStyle Hidden -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $tmp + '"')
}
`);

await writeFile(join(APP, 'README-portable.txt'), `DECKHAND PORTABLE (Windows x64)

Start: double-click "Start Deckhand.vbs"  - starts the sidecar (hidden) and
opens the panel in your browser at http://127.0.0.1:8790/
Downloads land in the "app\\crate" folder; the panel setting can point them
at your Mixxx music folder instead.

Optional: "Add to Startup.cmd" starts Deckhand automatically at logon.

Uninstall: run "Uninstall.cmd"  - it stops the sidecar, removes any shortcuts
it created, and deletes this folder. Nothing is written to the registry.

Cue markers (auto hotcues on download) additionally need a Python with librosa;
without it, downloads work and cue embedding is skipped.
`);

// 4. Zip ------------------------------------------------------------------------
const zipPath = join(DIST, `deckhand-${pkg.version}-win-x64.zip`);
powershell(`Compress-Archive -LiteralPath '${APP}' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`);
const z = await stat(zipPath);
const sha = createHash('sha256').update(await readFile(zipPath)).digest('hex');
console.log(`dist: ${zipPath}`);
console.log(`size: ${(z.size / 1048576).toFixed(1)} MB  sha256: ${sha}`);
