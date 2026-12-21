# Deckhand

Deckhand gets songs into your DJ set. You search YouTube Music, SoundCloud, or NetEase in your
browser, click **fetch**, and the audio lands in a folder Mixxx watches. If you run Mixxx 2.6-beta,
Deckhand can also load the track straight onto deck 1 for you.

Everything runs on your machine. No accounts, no server, nothing uploaded.

## How it works

```
 your browser                        Mixxx
 ┌──────────┐    search    ┌─────────────┐   files    ┌───────────────┐
 │  panel   │ ───────────► │   Deckhand  │ ─────────► │  crate folder │
 │ :8790    │ ◄─────────── │   sidecar   │            └──────┬────────┘
 └──────────┘   job status │   (node)    │   next track      │
                           │             │ ──────────► QML panel on the
                           └─────────────┘   /api/pending   deck (2.6-beta)
```

There are three pieces:

1. **The sidecar.** A plain Node program (no dependencies) that searches, downloads with
   [yt-dlp](https://github.com/yt-dlp/yt-dlp), and names files with a stable `[DeckhandId-xxxxxxxx]`
   tag so the same track never downloads twice.
2. **The web panel.** Served by the sidecar at `http://127.0.0.1:8790/`. Tabs for each service, a
   search box, a ▶ preview button per track (audition before you fetch), a fetch button, and a
   little job bar at the bottom.
3. **The deck step (optional).** For Mixxx 2.6-beta, a small QML controller screen (in
   `controller/`) polls the sidecar and loads finished tracks onto deck 1. For Mixxx 2.5.4,
   a controller script plus a loopMIDI port (free, theloopmidi.com) does the same: the panel's
   deck button sends a SysEx message holding the file path and the script loads it. Skip the
   step and you just drag files out of the crate folder, no Mixxx-side code at all.

Nothing is ever linked into Mixxx. It's all plain files and localhost HTTP, so the GPL line stays
clean and there is no Mixxx fork.

## Install

You need [Node.js](https://nodejs.org) (18 or newer, tested on 24). The pinned fetcher binary is
the Windows build of yt-dlp; on other platforms swap `bin/yt-dlp.exe` for your platform's build.

```bash
git clone https://github.com/amerizalde/deckhand
cd deckhand
npm run fetch-bins   # downloads the pinned yt-dlp and records its SHA-256
npm test             # 12 quick unit tests
npm start            # starts the sidecar + panel on http://127.0.0.1:8790/
```

Open <http://127.0.0.1:8790/> and you're looking at the panel.

## Use

1. Pick a service tab (YouTube Music, SoundCloud, NetEase).
2. Search. Results show title, artist, length, artwork.
3. Press **fetch**. The job bar at the bottom tracks it: `fetching…` then `✓ → Mixxx queue`.
4. Finished audio lands in your download folder (the footer shows where; press **change** to point
   it somewhere else, e.g. a folder Mixxx scans as a crate). The setting is remembered.
   - **Mixxx 2.5.4:** drag the file onto a deck, or add the folder as a crate and rescan.
   - **Mixxx 2.6-beta:** install the screen once, and after that fetched tracks show up on deck 1
     by themselves:
     1. Install [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and create a
        virtual MIDI port named `DeckFetch`.
     2. Copy `controller/screen.qml` into `%LOCALAPPDATA%\Mixxx\controllers\`, together with
        `controller/DeckFetch.midi.xml`. The XML filename must match the loopMIDI port name,
        that's how Mixxx finds the mapping.
     3. Restart Mixxx and enable the controller (Preferences → MIDI). A Deckhand screen appears
        on a deck and starts polling.

## Launching Mixxx and Deckhand together

If you want Mixxx's shortcut to bring Deckhand along, point it at
`scripts/launch-mixxx.vbs` (right-click the Mixxx shortcut → replace target with
`wscript.exe "...\deckhand\app\scripts\launch-mixxx.vbs"`). It first checks whether the sidecar is
already up, starts it if not, then starts Mixxx, and keeps the console windows out of the way.
Tell it where your Mixxx lives via `config.local.json` in the app folder:

```json
{
  "mixxx": { "exe": "C:\\Program Files\\Mixxx\\mixxx.exe", "args": [] }
}
```

`config.local.json` is also where your download-folder choice is kept. It's gitignored, so
machine-specific settings never end up in commits.

## What works, what doesn't

| Service | Search | Preview ▶ | Fetch | Catch |
|---|---|---|---|---|
| YouTube Music | works | works (proxied m4a) | works, verified end to end | a YouTube Premium cookie file unlocks member-quality audio (`DECKHAND_YTM_COOKIES`) |
| SoundCloud | works | works (HLS playlist played by bundled hls.js) | indie and CC tracks work | major-label uploads are DRM-protected; those fail per-track with a clear message |
| NetEase 网易云音乐 | works, anonymously | works for free tracks | needs your music.163.com cookie | NetEase blocks anonymous streaming; set `DECKHAND_NE_COOKIES` with a Netscape-format cookie file |

Previews never write files and never download the full track: the sidecar resolves one
stream URL through yt-dlp, caches it for ten minutes, and streams it to the browser on
demand (byte-range aware, so nothing is fetched beyond what the playhead consumes).

### Deck buttons and Windows Update

The 2.5.4 deck path sends MIDI through loopMIDI, and Windows 11 23H2 carries a MIDI bug from
its March 2024 update that drops every outgoing message. Microsoft fixed it in April 2024
(KB5036892, folded into every cumulative update since). Run Windows Update and the deck button
lands. If it doesn't, the button tooltip carries the sender's diagnostics.

## Settings

All optional. Set them as environment variables before `npm start`.

| Variable | Default | What it does |
|---|---|---|
| `DECKHAND_PORT` | `8790` | port, always bound to 127.0.0.1 |
| `DECKHAND_TOKEN` | *(empty)* | if set, every API call needs this token; empty means local-dev mode |
| `DECKHAND_CRATE` | `../crate` | where finished tracks land; the panel's **change** button overrides it at runtime (persisted in `config.local.json`, gitignored) |
| `DECKHAND_YTM_COOKIES` | *(unset)* | Netscape cookie file for YouTube member content |
| `DECKHAND_NE_COOKIES` | *(unset)* | Netscape cookie file for NetEase playback |

## API

The panel is just a client of a small JSON API, so you can script it yourself:

| Route | Description |
|---|---|
| `GET /ping` | am I alive |
| `GET /api/search?service=ytm\|sc\|ne&q=...` | search results |
| `GET /api/preview?source=..&videoId=..\|sourceUrl=..` | resolve a preview stream: `{pid}` (proxied) or `{hls:true,url}` (playlist) |
| `GET /api/preview/stream?pid=..` | the audio bytes, Range-aware; pair with `Range:` for seeking |
| `POST /api/download` | queue a track: post back the search result JSON, returns `{jobId}` |
| `GET /api/jobs` | state of every job |
| `GET /api/config` · `POST /api/config {crate}` | read / set the download directory (saved to `config.local.json`) |
| `GET /api/pending` | the next finished track for the Mixxx screen (`204` when idle) |
| `POST /api/deck {path}` | send a finished file to deck 1 (SysEx over loopMIDI) |

## Layout

```
core/       search bridges, preview resolve, naming, rate limiting, yt-dlp driver
server/     the sidecar (node:http, no framework, also serves the panel)
panel/      the web UI (plain html/css/js; hls.min.js vendored, MIT)
controller/ the Mixxx 2.6-beta QML screen + MIDI mapping
scripts/    fetch-bin.mjs (yt-dlp pin), launch.mjs + launch-mixxx.vbs (start Deckhand with Mixxx),
            e2e.py (end-to-end proof harness)
test/       unit tests
bin/        yt-dlp.exe (pinned, gitignored)
```

## Notes

The 2.6-beta QML renderer on Windows dies about 250 ms after startup, which is why the rich UI
lives in the web panel and the QML screen is deliberately a thin deck-load executor. If that
limitation gets fixed upstream, more of the UI can move onto the deck.

The YouTube Music search stack is a vendored MIT port from Soranix (see `ATTRIBUTION.md`).
Deckhand is MIT licensed and is not affiliated with, endorsed by, or a derivative work of Mixxx.

## Auto-cue (Serato Markers2)

Every download is analyzed by the bundled librosa pipeline in `tools/cues/` and gets labeled
hot cues (Intro / Verse / Build / Riser / Drop / Break / Chorus / Outro, max 8) embedded as
Serato Markers2 **before** the file is announced — so Mixxx imports them as colored, named
hot cues on first scan. Labels are advisory structure estimates, not guarantees.

```bash
# preview detections without writing anything
python tools/cues/apply_cues.py "path/to/track.mp3" --dry-run --json

# re-run detection on an existing crate file (overwrites previous markers)
curl -X POST http://127.0.0.1:8790/api/cues \
  -H "content-type: application/json" \
  -d '{"path":"S:/Music/Artist - Title [DeckhandId-abcd1234].mp3"}'
```

`config.local.json` knobs: `"autoCues": false` disables the pass, `"cuesPython"` overrides the
interpreter. Setting up the venv:

```bash
uv venv tools/cues/.venv
uv pip install --python tools/cues/.venv "librosa==0.10.2" mutagen soundfile scipy
python tools/cues/selftest.py   # must print ALL SELF-TESTS PASSED
