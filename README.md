# Deckhand

*A hand for your decks* — the companion selector for DJ software.
Give DJ software song-fetching: search streaming services, pull the audio, get it onto a **Mixxx** deck.

Deckhand is a **standalone local sidecar** (plain Node, zero runtime dependencies) with a **web
panel** (`http://127.0.0.1:8790/` — search, fetch, live job chips), plus a tiny **QML
controller-screen panel** that docks inside Mixxx 2.6-beta and executes deck loads. It borrows the
fetch stack from Soranix (MIT, vendored — see `ATTRIBUTION.md`) and talks to Mixxx only over plain
files + localhost HTTP, so no GPL boundary is ever crossed: **nothing is linked into Mixxx, no Mixxx fork.**

```
 web panel (browser, same port) + QML screen on Mixxx deck
 search ──►  Deckhand sidecar (node, 127.0.0.1:8790)
             │  YTM bridge (Innertube, SAPISIDHASH)   ← vendored Soranix
             │  SoundCloud search (yt-dlp scsearch2) · NetEase cloudsearch
             │  yt-dlp (pinned SHA-256, bin/)         → bestaudio m4a
             │  deckhand-id naming + .deckhand.json sidecar metadata
             ▼
        crate folder ──────────────► Mixxx 2.5.4: drag/crate-rescan (Tier A)
             /api/pending (HTTP) ──► Mixxx 2.6-beta QML panel: click-to-deck (Tier B)
                                        └─► PlayerManager.loadTrackFromLocationUrl → Deck 1
```

## Services (v1)

| Service | Search | Fetch to deck | Notes |
|---|---|---|---|
| YouTube Music | ✅ live (INNERTUBE, zero-key) | ✅ **E2E verified** | Premium cookies optional (hd/age-gate) |
| SoundCloud | ✅ live (`scsearch2` via yt-dlp) | ✅ indie verified (mp3/aac) | major-label tracks are DRM-gated → per-track error, no crash |
| NetEase (网易云音乐) | ✅ live (cloudsearch, anonymous) | needs account cookie | anonymous streaming is fully gated by NetEase; set `DECKHAND_NE_COOKIES` |

## Run

```bash
npm run fetch-bins   # downloads pinned yt-dlp.exe, records SHA-256 in core/pin.json
npm test             # 12 core unit tests (node --test)
npm start            # sidecar on http://127.0.0.1:8790
```

Environment (all optional):

| Var | Default | Meaning |
|---|---|---|
| `DECKHAND_PORT` | `8790` | sidecar port (loopback bind) |
| `DECKHAND_TOKEN` | *(empty)* | require `X-Deckhand-Token`; empty = dev-mode loopback |
| `DECKHAND_CRATE` | `../crate` | output folder Mixxx watches / scans |
| `DECKHAND_YTM_COOKIES` | *(unset)* | Netscape cookie file → YTM bridge sends signed SAPISIDHASH requests (member quality, R18) |
| `DECKHAND_NE_COOKIES` | *(unset)* | Netscape cookie file for NetEase (music.163.com) — required to stream/download NE tracks |

## API

| Route | Description |
|---|---|
| `GET /ping` | liveness |
| `GET /api/search?q=…` | YTM search → `[{title,artists,album,videoId,dur,type}]` |
| `POST /api/download {videoId,title,artists,…}` | queue fetch → `{jobId}`; dedupes by `DeckhandId` |
| `GET /api/jobs` | job states (`queued/running/done/error`) |
| `GET /api/pending` | next finished file for the Mixxx panel (`204` = none) |

## Mixxx side

- **Tier B (2.6-beta):** `spike26/controllers/screen.qml` (in the parent dev tree) — a
  `Mixxx.ControllerScreen` bound to a loopMIDI port (create one named **Deckhand** in the loopMIDI
  GUI — loopMIDI has no CLI API); on `init` it polls `/api/pending` and loads the fetched file onto
  Deck 1 via `PlayerManager.getPlayer("[Channel1]").loadTrackFromLocationUrl("file:///…", true)`.
  Known 2.6-beta limitation on Windows: the screen renderer dies ~250 ms after init, so rich
  interactive UIs live in the web panel and the QML screen stays a thin deck-load executor.
- **Tier A (2.5.4 stable, zero Mixxx code):** files land in the crate folder; drag from the panel
  into a deck, or one library rescan.
- End-to-end proof harness (search → download → QML poll → deck): `scripts/e2e.py`.

## Layout

```
core/       ytm-bridge.mjs (vendored port), naming.mjs, ratelimit.mjs, yt-dlp.mjs, pin.json
server/     app.mjs  (node:http, no framework)
scripts/    fetch-bin.mjs (yt-dlp pin), e2e.py
test/       core.test.mjs
bin/        yt-dlp.exe (pinned, gitignored)
```

## Status

M1 sidecar + M2 YTM fetch + M3 Tier-B bridge: **built, live-tested** (real YTM search, real audio,
real deck load). SoundCloud/NetEase adapters, the web panel UI, and ffmpeg normalization are M4+.
See `F:/workspace/.hermes/plans/2026-12-11_0755-mixxx-soranix-deckhand.md` for the full plan.
