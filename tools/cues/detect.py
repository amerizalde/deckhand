"""Musical-structure cue detector for DJ sets (EDM/heuristic v1).

Loads audio at 22050 (librosa -> ffmpeg/soundfile), computes RMS, spectral
centroid and onset strength, segments via aggregative novelty clustering,
classifies sections (Verse/Build/Riser/Drop/Break/Chorus/Outro), snaps cues
to beat/onset grids, and emits <=8 hotcues (Serato index 0..7).

Positions are decoded-sample milliseconds of the full decoded file (Mixxx's
ffmpeg/MAD decoders apply a small decoder-specific timing offset to Serato
tags on import; Deckhand's mp3s are LAME -> the ffmpeg -26 ms at 44.1k is
compensated at embedding time, see apply_cues.py).
"""

import numpy as np
import scipy.ndimage
import scipy.signal
import librosa

# Serato hotcue palette (approximate), RGB 0-255
PALETTE = {
    "Intro":   (0x9B, 0x33, 0xFF),   # purple
    "Verse":   (0x00, 0x72, 0xFF),   # blue
    "Build":   (0xFF, 0x93, 0x00),   # orange
    "Riser":   (0xFF, 0x93, 0x00),   # orange
    "Drop":    (0xFF, 0x27, 0x26),   # red
    "Break":   (0x1F, 0xBC, 0xFF),   # sky
    "Chorus":  (0x31, 0xFF, 0x28),   # green
    "Outro":   (0x99, 0x99, 0x99),   # gray
    "Main":    (0xFF, 0x27, 0x26),   # red
}
LABEL_ORDER = ["Drop", "Build", "Riser", "Break", "Chorus", "Verse", "Intro", "Outro", "Main"]


def _rms_norm(y, sr, hop=1024):
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
    rms = np.maximum(rms, 1e-10)
    db = librosa.amplitude_to_db(rms, ref=np.max(rms))
    nrg = np.clip((db + 40.0) / 40.0, 0.0, 1.0)  # 1 = loudest, 0 = -40 dB
    return nrg, hop


def _features(y, sr, hop):
    cent = librosa.feature.spectral_centroid(y=y, sr=sr, hop_length=hop)[0]
    cent = librosa.util.normalize(cent)
    on_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    on = librosa.util.normalize(scipy.signal.savgol_filter(on_env, 51, 1))
    return cent, on


def _segment(nrg, on, cent, sr, hop, tempo):
    """Novelty peak-picking segmentation: boundaries at loudness/timbre
    jumps, min gap 8 s, segments split so none exceeds ~32 s."""
    hop_time = hop / sr
    nrg_d = np.abs(np.diff(nrg))
    mix = 0.5 * cent + 0.5 * on
    mix_d = np.abs(np.diff(mix))
    nov = librosa.util.normalize(nrg_d) + 0.7 * librosa.util.normalize(mix_d)
    nov = scipy.ndimage.median_filter(nov, size=int(3.0 / hop_time) | 1)
    thr = float(nov.mean() + 0.75 * nov.std())
    # local maxima with 8s suppression
    cand = []
    sup = int(8.0 / hop_time)
    order = np.argsort(nov)[::-1]
    taken = np.zeros(len(nov), bool)
    for i in order:
        if nov[i] < thr:
            break
        if taken[max(0, i - sup):i + sup + 1].any():
            continue
        cand.append(i)
        taken[max(0, i - sup):i + sup + 1] = True
    cand = sorted(cand)
    # enforce max segment length: add strongest novelty inside oversized spans
    max_len = int(32.0 / hop_time)
    pts = [0] + cand + [len(nrg) - 1]
    out, prev = [0], 0
    for p in pts[1:]:
        while p - prev > max_len:
            span = slice(prev + sup, p - sup)
            if nov[span].size == 0:
                q = prev + max_len
            else:
                q = prev + sup + int(np.argmax(nov[span]))
            out.append(q)
            prev = q
        out.append(p)
        prev = p
    return np.unique(np.array(out))


def _classify(nrg, on, cent, bnd, sr, hop, tempo):
    hop_time = hop / sr
    secs = []
    for i in range(len(bnd) - 1):
        a, b = bnd[i], bnd[i + 1]
        if (b - a) * hop_time < 2.0:
            continue
        seg = slice(a, b + 1)
        secs.append(dict(
            a=a, b=b, t0=a * hop_time, t1=b * hop_time,
            dur=(b - a) * hop_time,
            e=float(np.median(nrg[seg])),
            o=float(np.median(on[seg])),
            c=float(np.median(cent[seg])),
        ))
    if not secs:
        return secs
    es = np.array([s["e"] for s in secs])
    lo, hi = np.percentile(es, 20), np.percentile(es, 80)
    emin, emax = es.min(), es.max()
    ehi = float(np.median(es[es >= np.percentile(es, 70)]))
    elo = float(np.median(es[es <= np.percentile(es, 30)]))
    oq = np.percentile([s["o"] for s in secs], 66)

    for s in secs:
        if s["dur"] > 90:
            s["label"] = "Verse"
            continue
        if s["e"] >= 0.62 and s["o"] >= oq:
            s["label"] = "Drop"
        elif s["e"] <= 0.35:
            s["label"] = "Break"
        else:
            s["label"] = "Verse"

    # builds: rising energy+centroid ramp leading into a Drop
    for i, s in enumerate(secs):
        if s["label"] != "Drop" or i == 0:
            continue
        p = secs[i - 1]
        ramp = s["e"] - p["e"]
        rise = p["c"] - (secs[i - 2]["c"] if i >= 2 else p["c"])
        if 3.0 <= p["dur"] <= 22 and (ramp > 0.12 or (rise > 0.06 and ramp > 0.03)):
            p["label"] = "Build"

    # choruses: repeat of the loudest long high-energy section
    drops = [s for s in secs if s["label"] == "Drop"]
    if drops:
        loud_dur = max(drops, key=lambda s: s["e"] * s["dur"])
        for s in secs:
            if s["label"] == "Verse" and s["dur"] >= 12 \
                    and s["e"] >= np.percentile(es, 70) and s["o"] >= oq \
                    and abs(s["e"] - loud_dur["e"]) < 0.15:
                s["label"] = "Chorus"

    if secs and secs[0]["label"] in ("Break", "Verse") and secs[0]["dur"] < 25 \
            and secs[0]["e"] < 0.55 * emax:
        secs[0]["label"] = "Intro"
    if secs and secs[-1]["label"] in ("Break", "Verse") and secs[-1]["dur"] < 40:
        secs[-1]["label"] = "Outro"
    return secs


def _snap(fr, cand, win):
    if len(cand) == 0:
        return fr
    k = int(np.argmin(np.abs(cand - fr)))
    return int(cand[k]) if abs(cand[k] - fr) <= win else fr


def load_audio(path: str, sr: int = 22050):
    """soundfile first (wav/flac/ogg/mp3); m4a & friends fall back to an
    ffmpeg pipe to raw f32 (ffmpeg is a Deckhand system dependency)."""
    import numpy as np
    import soundfile as sf
    import subprocess
    ext = path.rsplit(".", 1)[-1].lower()
    if ext in ("wav", "flac", "ogg"):
        y, s = sf.read(path, dtype="float32", always_2d=True)
        y = y.mean(axis=1)
    else:  # ffmpeg pipe -> same decode base as Mixxx's ffmpeg decoder
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", path, "-f", "f32le",
             "-acodec", "pcm_f32le", "-ac", "1", "-ar", str(sr), "-"],
            capture_output=True, check=True)
        y, s = np.frombuffer(proc.stdout, dtype=np.float32), sr
    if s != sr:  # soundfile path: resample
        import librosa
        y = librosa.resample(y.astype("float32"), orig_sr=s, target_sr=sr)
        s = sr
    return y, s


def detect(path: str, max_cues: int = 8):
    y, sr = load_audio(path, 22050)
    dur = len(y) / sr
    if dur < 12.0:
        # Scratch samples / vocal blips: structure markers are meaningless,
        # and _segment's 3 s smoothing windows overflow on tiny clips.
        return dict(duration_ms=int(dur * 1000), tempo=0.0, cues=[])
    nrg, hop = _rms_norm(y, sr)
    cent, on = _features(y, sr, hop)
    tempo, beats = librosa.beat.beat_track(y=y, sr=sr, start_bpm=128, trim=False)
    tempo = float(np.atleast_1d(tempo)[0])
    beat_fr = librosa.frames_to_samples(beats, hop_length=hop)
    onset_fr = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    onset_fr = librosa.util.normalize(onset_fr)
    try:
        onset_fr = librosa.onset.onset_detect(onset_envelope=onset_fr, sr=sr,
                                              hop_length=hop, backtrack=True)
    except Exception:  # empty beat grid / no strong-beat onsets
        onset_fr = librosa.onset.onset_detect(onset_envelope=onset_fr, sr=sr,
                                              hop_length=hop, backtrack=False)
    onset_fr = librosa.frames_to_samples(onset_fr, hop_length=hop)

    bnd = _segment(nrg, on, cent, sr, hop, tempo)
    secs = _classify(nrg, on, cent, bnd, sr, hop, tempo)

    # 1 beat after section starts (skip pickup), capped to a bar (~4 beats)
    beat_iv = 60.0 / max(60.0, tempo)
    win = int(1.2 * sr)
    for s in secs:
        start = _snap(int(s["t0"] * sr) + int(beat_iv * sr), onset_fr, win)
        start = min(start, int(s["t0"] * sr) + int(4.5 * beat_iv * sr))
        s["cue"] = int(max(0, min(dur - 1, start / sr)) * 1000)

    # 2.2s riser marker before each drop, snapped down onto the onset grid
    for s in secs:
        if s["label"] == "Drop":
            cand = onset_fr[(onset_fr > int((s["t0"] + 1.0) * sr)) &
                            (onset_fr <= int(s["t0"] * sr))]
            tgt = int((s["t0"] - 2.2) * sr)
            if len(cand):
                s["riser"] = int(cand[int(np.argmin(np.abs(cand - tgt)))] / sr * 1000)
            else:
                s["riser"] = int(max(0, s["t0"] - 2.2) * 1000)

    events = [(s["cue"], s["label"]) for s in secs] + \
             [(s["riser"], "Riser") for s in secs if s.get("riser") is not None and s["label"] == "Drop"]
    events = [(ms, lab) for ms, lab in events if 0 <= ms <= dur * 1000]
    # dedupe closer than 4 s (prefer earlier time), enforce monotonic grid
    events.sort(key=lambda e: e[0])
    kept = []
    for ms, lab in events:
        if not kept or ms - kept[-1][0] >= 4000:
            kept.append((ms, lab))
        elif LABEL_ORDER.index(lab) < LABEL_ORDER.index(kept[-1][1]):
            kept[-1] = (ms, lab)

    # budget: drops first, then builds/risers, breaks, choruses, fill rest by
    # chronological importance (earliest), finally intro/outro as filler
    prio = sorted(range(len(kept)),
                  key=lambda i: (LABEL_ORDER.index(kept[i][1]), kept[i][0]))
    chosen = sorted(prio[:max_cues])
    cues = [dict(ms=kept[i][0], label=kept[i][1], color=PALETTE[kept[i][1]])
            for i in chosen]
    # hotcue order = chronological; renumber 0..N-1
    for idx, c in enumerate(cues):
        c["index"] = idx
    return dict(duration_ms=int(dur * 1000), tempo=round(tempo, 2), cues=cues)
