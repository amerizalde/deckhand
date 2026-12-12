# Attribution

Deckhand vendors and adapts code from **Soranix** (https://github.com/mixooo/soranix, upstream
commit `973531c25205`), MIT licensed:

> MIT License
> Copyright (c) 2026 mixooo and Soranix contributors

Vendored/adapted files:
- `core/ytm-bridge.mjs` ← `ytm-bridge.js` (pure JSON parsers kept nearly verbatim; the
  `call()` transport was rewritten for Node: Netscape cookies → `Cookie` header +
  `SAPISIDHASH` signing, static `INNERTUBE_CONTEXT`, `fetch` to music.youtube.com).
  Player/DOM/canvas functions were dropped (Mixxx replaces playback).

yt-dlp is downloaded from its official GitHub releases (pinned; SHA-256 recorded on fetch) —
public domain / Unlicense, invoked as a separate process, unmodified.
