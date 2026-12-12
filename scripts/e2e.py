# Deckhand E2E: sidecar search -> yt-dlp download -> Mixxx 2.6-beta QML pickup -> deck load.
# Run: python e2e.py  (requires: bin/yt-dlp.exe fetched, loopMIDI 'Deckhand' port present)
import ctypes, json, os, subprocess, sys, time, urllib.request, urllib.parse, glob, re

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))      # deckhand/app
SPIKE = os.path.join(APP, '..', 'spike26')
MIXXX = os.path.join(APP, '..', 'vendor', 'mixxx26b', 'Mixxx', 'mixxx.exe')
BASE = 'http://127.0.0.1:8790'

def http(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header('content-type', 'application/json')
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(req, data, timeout=15) as r:
        return r.status, json.loads(r.read() or 'null') if r.status not in (204,) else None

def log(*a):
    print(*a, flush=True)

def loopmidi_ok():
    winmm = ctypes.windll.winmm
    n = winmm.midiOutGetNumDevs()
    for i in range(n):
        buf = ctypes.create_string_buffer(200)
        if winmm.midiOutGetDevCapsA(i, buf, 200) == 0:
            name = buf.raw[8:40].split(b'\x00')[0].decode('latin-1')
            if 'Deckhand' in name or 'DeckFetch' in name:  # legacy dev port keeps old name
                return True
    return False

def ping_ok():
    try:
        st, _ = http('GET', '/ping')
        return True
    except Exception:
        return False

# ---- 1. sidecar (reuse running one if alive) ----
srv = None
if ping_ok():
    log('sidecar already running, reusing')
else:
    srv = subprocess.Popen(['node', os.path.join(APP, 'server', 'app.mjs')], cwd=APP)
    for _ in range(30):
        if ping_ok():
            break
        time.sleep(0.5)
    else:
        sys.exit('sidecar never answered /ping')
log('sidecar ping:', http('GET', '/ping')[1])

if not loopmidi_ok():
    sys.exit('loopMIDI port Deckhand/DeckFetch not found - create it in loopMIDI GUI and re-run')
log('loopMIDI port: present')

# ---- 2. live search ----
st, res = http('GET', '/api/search?q=' + urllib.parse.quote('get lucky daft punk'))
items = [i for i in res['items'] if i.get('videoId')]
log('search results:', len(items))
for i in items[:3]:
    log('  -', i['title'], '/', ','.join(i['artists']), i['videoId'], i['type'])
pick = items[0]

# ---- 3. download ----
st, r2 = http('POST', '/api/download', {'videoId': pick['videoId'], 'title': pick['title'],
                                        'artists': pick['artists'], 'album': pick.get('album', ''), 'dur': pick.get('dur', 0)})
job_id = r2['jobId']
job, t0 = None, time.time()
while time.time() - t0 < 240:
    _, j = http('GET', '/api/jobs')
    job = [x for x in j['jobs'] if x['id'] == job_id][0]
    if job['state'] in ('done', 'error'):
        break
    time.sleep(2)
if job['state'] != 'done':
    sys.exit('download failed: ' + str(job))
fetched = job['path']
log('DOWNLOADED:', fetched, os.path.getsize(fetched), 'bytes')

# ---- 4. Mixxx (boot-dismiss loop per M0.2 recipe) ----
mx = subprocess.Popen([MIXXX, '--settings-path', SPIKE])
user32 = ctypes.windll.user32
PROCOBJ = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

def titles_for(pid):
    out = []
    def cb(hwnd, _):
        p = ctypes.c_ulong()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid and user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            b = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, b, n + 1)
            if b.value:
                out.append((hwnd, b.value))
        return True
    user32.EnumWindows(PROCOBJ(cb), 0)
    return out

for i in range(30):
    time.sleep(1.2)
    for hwnd, title in titles_for(mx.pid):
        if title != 'Mixxx':
            log('close dialog:', repr(title))
            user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
        else:
            user32.PostMessageW(hwnd, 0x0100, 0x0D, 0)   # VK_RETURN down
            user32.PostMessageW(hwnd, 0x0101, 0x0D, 0)
# graceful close to flush logs (give the analyzer a few seconds on the fetched track first)
time.sleep(15)
for i in range(10):
    for hwnd, title in titles_for(mx.pid):
        if title == 'Mixxx':
            user32.PostMessageW(hwnd, 0x0010, 0, 0)
    if mx.poll() is not None:
        break
    time.sleep(3)
if mx.poll() is None:
    mx.kill()
log('mixxx exited')
if srv:
    srv.terminate()

# ---- 5. verify logs ----
logs = sorted(glob.glob(os.path.join(SPIKE, 'mixxx.log*')), key=os.path.getmtime)
text = ''
for f in logs:
    with open(f, 'r', encoding='utf-8', errors='replace') as fh:
        text += fh.read()
base = os.path.basename(fetched)
checks = {
    'poll ok':         'Deckhand poll status 200' in text,
    'doLoad file':     ('Deckhand doLoad -> ' + fetched) in text,
    'doLoad returned': 'Deckhand doLoad returned' in text,
    'deck/library engaged': bool(re.search(r'(Analyzing|CachingReaderWorker|Adding track|SoundSourceProxy).*' + re.escape(base), text)),
}
for k, v in checks.items():
    log(('PASS ' if v else 'FAIL ') + k)
for ln in text.splitlines():
    if 'Deckhand poll' in ln or 'Deckhand doLoad' in ln or base in ln:
        print('  |', ln.strip()[:160])
sys.exit(0 if all(checks.values()) else 1)
