// Deckhand web panel — talks to the sidecar on the same origin. No framework.
const $ = (s) => document.querySelector(s);
const resultsEl = $('#results'), jobsEl = $('#jobs');
let svc = 'ytm';
let token = localStorage.getItem('deckhand.token') || '';
const jobBtn = new Map();          // jobId -> button element
const NOTES = {
  ytm: 'YouTube Music — fetches bestaudio m4a. Premium cookie (server env) unlocks member quality.',
  sc: 'SoundCloud — indie/CC tracks fetch clean; major-label uploads are DRM-gated and will error per-track.',
  ne: 'NetEase (网易云) — search is open; streaming needs your music.163.com cookie set on the sidecar (DECKHAND_NE_COOKIES).',
};

async function api(path, opts = {}) {
  opts.headers = Object.assign({ 'content-type': 'application/json' }, opts.headers || {});
  if (token) opts.headers['x-deckhand-token'] = token;
  const r = await fetch(path, opts);
  if (r.status === 401) { askToken(); throw new Error('unauthorized'); }
  if (r.status === 204) return null;
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.error) || ('HTTP ' + r.status));
  return body;
}

function fmtDur(ms) {
  if (!ms) return '--:--';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const artistsOf = (it) => (Array.isArray(it.artists) ? it.artists.join(', ') : it.artist || '') || 'unknown artist';

// ---- search ----
async function search() {
  const q = $('#q').value.trim();
  if (!q) return;
  resultsEl.innerHTML = '';
  $('#empty').style.display = 'none';
  $('#note').innerHTML = '<span class="warn">searching ' + esc(svc) + '…</span>';
  try {
    const { items } = await api('/api/search?service=' + svc + '&q=' + encodeURIComponent(q));
    $('#note').textContent = (items.length || 'no') + ' results · ' + svc.toUpperCase();
    for (const it of items) resultsEl.appendChild(rowFor(it));
    if (!items.length) $('#empty').style.display = 'block';
  } catch (e) {
    $('#note').innerHTML = '<span class="warn">search failed: ' + esc(e.message) + '</span>';
  }
}

// ---- audio preview: one shared <audio>, ▶ per row toggles it ----
// Two paths: progressive streams are proxied by the sidecar (pid); HLS-only
// tracks (SoundCloud today) play the CDN playlist directly via vendored hls.js.
const player = new Audio();
let playingBtn = null;
let hlsInst = null;
function resetPrevBtn() {
  if (playingBtn) { playingBtn.textContent = '▶'; playingBtn.className = 'prev'; playingBtn = null; }
}
function stopPreview() {
  if (hlsInst) { hlsInst.destroy(); hlsInst = null; }
  player.pause(); player.removeAttribute('src'); player.load();
  resetPrevBtn();
}
player.addEventListener('ended', stopPreview);
player.addEventListener('pause', () => { if (!player.src) resetPrevBtn(); });
player.addEventListener('error', () => { if (playingBtn) { playingBtn.textContent = '✕'; playingBtn.title = 'playback error'; } });

async function previewTrack(it, btn) {
  if (btn === playingBtn) { stopPreview(); return; }
  stopPreview();
  // Gesture unlock: play a silent WAV muted, synchronously, inside the click
  // handler. Chrome exempts media elements that have played on a user gesture,
  // so the async audible play() below (after a 1-8s server resolve) never
  // trips the autoplay policy.
  try {
    player.muted = true;
    player.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAA==';
    player.play().catch(() => {});
  } catch { /* not fatal */ }
  const old = btn.textContent;
  btn.textContent = '…'; btn.className = 'prev busy'; btn.title = 'resolving stream…';
  const qs = new URLSearchParams();
  qs.set('source', it.source || svc);
  if (it.videoId) qs.set('videoId', it.videoId);
  if (it.sourceUrl) qs.set('sourceUrl', it.sourceUrl);
  try {
    const p = await api('/api/preview?' + qs.toString());
    if (p.hls) {
      if (window.Hls && Hls.isSupported()) {
        hlsInst = new Hls({ maxBufferLength: 30 });
        hlsInst.on(Hls.Events.ERROR, (ev, data) => {
          if (!data.fatal) return;
          btn.textContent = '✕'; btn.className = 'prev err'; btn.title = 'HLS: ' + (data.details || data.type);
          stopPreview();
        });
        hlsInst.loadSource(p.url);
        hlsInst.attachMedia(player);
      } else if (player.canPlayType('application/vnd.apple.mpegurl')) {
        player.src = p.url; // Safari: native HLS
      } else {
        throw new Error('this browser cannot play HLS previews');
      }
    } else {
      player.src = '/api/preview/stream?pid=' + p.pid + (token ? '&t=' + encodeURIComponent(token) : '');
    }
    player.muted = false;
    await player.play();
    playingBtn = btn;
    btn.textContent = '■'; btn.className = 'prev on';
    btn.title = 'playing preview · press to stop';
  } catch (e) {
    btn.textContent = '✕'; btn.className = 'prev err'; btn.title = e.message;
    setTimeout(() => { if (!btn.classList.contains('on')) { btn.textContent = old; btn.className = 'prev'; } }, 1800);
  }
}

function rowFor(it) {
  const li = document.createElement('li');
  li.className = 'row';
  const img = it.img
    ? `<img loading="lazy" src="${esc(it.img)}" onerror="this.outerHTML='<div class=&quot;ph&quot;>♪</div>'">`
    : '<div class="ph">♪</div>';
  li.innerHTML = `${img}
    <div class="tt"><div class="t">${esc(it.title)}</div><div class="a">${esc(artistsOf(it))}${it.album ? ' · ' + esc(it.album) : ''}</div></div>
    <div class="meta"><button class="prev" title="preview audio">▶</button><span class="dur mono">${fmtDur(it.dur)}</span><span class="svc">${esc((it.source || svc).toUpperCase())}</span></div>`;
  const btn = document.createElement('button');
  btn.className = 'fetch';
  btn.textContent = 'fetch';
  btn.onclick = () => fetchTrack(it, btn);
  li.querySelector('.meta').appendChild(btn);
  const prev = li.querySelector('.prev');
  prev.onclick = () => previewTrack(it, prev);
  return li;
}

// ---- fetch ----
async function fetchTrack(it, btn) {
  if (btn.classList.contains('busy')) return;
  btn.textContent = 'queued…'; btn.classList.add('busy');
  try {
    const meta = Object.assign({}, it);
    if (svc === 'ytm') meta.source = 'ytm';
    const r = await api('/api/download', { method: 'POST', body: JSON.stringify(meta) });
    jobBtn.set(r.jobId, btn);
    btn.dataset.job = r.jobId;
    pollJobs(true);
  } catch (e) {
    btn.textContent = 'error'; btn.classList.remove('busy'); btn.classList.add('err');
    btn.title = e.message;
  }
}

// ---- jobs ----
let pollTimer = null;
async function pollJobs(onceSoon) {
  clearTimeout(pollTimer);
  try {
    const { jobs } = await api('/api/jobs');
    jobsEl.querySelectorAll('.job').forEach((n) => n.remove());
    let active = 0;
    for (const j of jobs.slice(-12).reverse()) {
      const span = document.createElement('span');
      span.className = 'job ' + j.state;
      const label = j.state === 'done' ? (j.title || 'track') + ' → Mixxx queue'
        : j.state === 'error' ? (j.title || 'track') + ' ✕ ' + (j.error || '').split('\n')[0].slice(0, 70)
        : (j.title || 'track') + '…';
      span.innerHTML = `<span class="jt">${esc(label)}</span>`;
      jobsEl.appendChild(span);
      if (j.state === 'queued' || j.state === 'downloading') active++;
      const btn = jobBtn.get(j.id);
      if (btn) {
        if (j.state === 'done') {
        btn.textContent = '→ deck'; btn.className = 'fetch ok';
        btn.onclick = async () => {
          if (btn.classList.contains('busy')) return;
          btn.textContent = '…'; btn.classList.add('busy');
          try {
            const r = await api('/api/deck', { method: 'POST', body: JSON.stringify({ path: j.path }) });
            btn.textContent = '✓ sent';
            btn.title = 'winmm: ' + (r.winmm || '?') + ' | winrt: ' + (r.winrt || '?')
              + (r.ok ? '' : '\nMIDI transport on this Windows build needs the April-2024 patch (KB5036892) — see README.');
          } catch (e) {
            btn.textContent = 'deck ✕'; btn.title = e.message;
          }
          btn.classList.remove('busy');
        };
      }
        if (j.state === 'error') { btn.textContent = 'DRM/err'; btn.className = 'fetch err'; btn.title = j.error || ''; }
        if (j.state === 'downloading') btn.textContent = 'fetching…';
      }
    }
    if (active) pollTimer = setTimeout(() => pollJobs(), 1500);
  } catch { /* sidecar briefly down */ }
}

// ---- download directory ----
async function loadConfig() {
  try {
    const c = await api('/api/config');
    $('#cratedir').textContent = c.crate;
  } catch { $('#cratedir').textContent = '?'; }
}
$('#crateset').onclick = async () => {
  const cur = $('#cratedir').textContent;
  const dir = prompt('Download directory (absolute path, e.g. D:\\music\\deckhand):', cur);
  if (dir === null || dir.trim() === '' || dir === cur) return;
  try {
    const c = await api('/api/config', { method: 'POST', body: JSON.stringify({ crate: dir.trim() }) });
    $('#cratedir').textContent = c.crate;
  } catch (e) { alert('could not change download directory: ' + e.message); }
};

// ---- connection + token ----
async function ping() {
  const c = $('#conn');
  try {
    const r = await fetch('/ping');
    const d = await r.json();
    c.textContent = 'sidecar v' + d.version; c.className = 'conn on';
  } catch { c.textContent = 'sidecar down'; c.className = 'conn off'; }
}
function askToken() {
  const t = prompt('Deckhand access token:');
  if (t !== null) { token = t.trim(); localStorage.setItem('deckhand.token', token); }
}
$('#tokenbtn').onclick = askToken;

// ---- wiring ----
for (const tab of document.querySelectorAll('.tab')) {
  tab.onclick = () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    svc = tab.dataset.svc;
    $('#note').innerHTML = '<span class="warn">' + esc(NOTES[svc]) + '</span>';
    if ($('#q').value.trim()) search();
  };
}
$('#go').onclick = search;
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== $('#q')) { e.preventDefault(); $('#q').focus(); }
});
$('#note').innerHTML = '<span class="warn">' + esc(NOTES.ytm) + '</span>';
ping(); setInterval(ping, 10000);
loadConfig();
pollJobs();

// ---- cue scan ----
// One crate-wide pass embeds structure hotcues into untagged tracks; tracks
// that already carry Serato markers (ours or from Serato DJ) are skipped.
const cueBtn = $('#cuescan'), cueHint = $('#cuehint');
let cuePolling = false;
function cueRender(s) {
  const c = s.counts || {};
  const bits = [];
  if (c.embedded) bits.push(c.embedded + ' cued');
  if (c.skipped_tagged) bits.push(c.skipped_tagged + ' had markers');
  if (c.errors) bits.push(c.errors + ' errors');
  const last = (s.lastFile || '').split(/[\\/]/).pop() || '';
  cueHint.textContent = (s.running ? 'cue-scan running: ' : 'cue-scan: ') + (bits.join(' · ') || 'idle') + (last ? ' — ' + last : '');
  cueBtn.disabled = !!s.running;
}
async function cuePoll() {
  if (cuePolling) return;
  cuePolling = true;
  try {
    const s = await api('/api/cues/scan');
    cueRender(s);
    if (s.running) setTimeout(cuePoll, 5000);
  } catch (e) { /* sidecar offline; ping() reports it */ }
  cuePolling = false;
}
cueBtn.onclick = async () => {
  cueBtn.disabled = true;
  try { await api('/api/cues/scan', { method: 'POST', body: '{}' }); cueHint.textContent = 'cue-scan starting…'; cuePoll(); }
  catch (e) { cueHint.textContent = 'cue-scan: ' + e.message; cueBtn.disabled = false; }
};
api('/api/cues/scan').then(cueRender).catch(() => {});
