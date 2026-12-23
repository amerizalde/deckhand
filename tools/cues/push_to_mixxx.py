"""push_to_mixxx.py — write embedded Serato Markers2 hotcues straight into the
Mixxx library DB.

Why: Mixxx only ingests Serato markers for tracks NEWLY imported into the
library, and skips the import for any track that already has cue rows — which
is every track in a long-lived library. The file tags are correct; the DB just
never picked them up. This tool inserts hotcue rows (type=1, hotcue slots
0-7, length=0, RGB color int) exactly like Mixxx's own importer writes them,
into FREE hotcue slots only: the user's own hot cues are never displaced.

Safe window: Mixxx must be closed (it caches cue tables in memory and
rewrites rows on exit). We refuse to run while it is open, and back the DB
up to %TEMP% before writing.

Re-runnable: rows we manage (type=1 with a label in the Deckhand label set)
are deleted and rewritten per track, so repeated pushes never duplicate.

    python push_to_mixxx.py [--db PATH] [--crate DIR] [--dry-run] [--limit N]

Prints one NDJSON line per track, then a summary.
"""

import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

LABELS = ("Intro", "Verse", "Build", "Riser", "Drop", "Break", "Chorus", "Outro")
EXTS = (".mp3", ".m4a", ".m4b", ".mp4", ".ogg", ".flac")


def mixxx_running() -> bool:
    if os.name != "nt":
        return False
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq mixxx.exe"],
                         capture_output=True, text=True).stdout
    return "mixxx.exe" in out


def read_file_cues(path):
    """Decoded Markers2 cues -> [(ms, label, (r,g,b)), ...] chronological."""
    from serato_markers2 import decode_inner, _qt_unb64, has_cues
    if not has_cues(path):
        return None
    ext = path.rsplit(".", 1)[-1].lower()
    if ext == "mp3":
        from mutagen.id3 import ID3, ID3NoHeaderError
        try:
            tags = ID3(path)
        except ID3NoHeaderError:
            return None
        geob = [g for g in tags.getall("GEOB") if getattr(g, "desc", "") == "Serato Markers2"]
        if not geob:
            return None
        raw = geob[0].data
        b64 = raw[raw.index(b"\x01\x01") + 2:]
        inner = _qt_unb64(b64)
    elif ext in ("m4a", "m4b", "mp4"):
        from mutagen.mp4 import MP4
        tags = MP4(path)
        key = next((a for a in tags.tags.keys()
                    if a.endswith(":markersv2") and a.startswith("----:com.serato.dj")), None)
        if not key:
            return None
        dec = _qt_unb64(bytes(tags.tags[key][0]))
        i = dec.index(b"\x01\x01", 40)
        inner = _qt_unb64(dec[i + 2:])
    elif ext == "ogg":
        from mutagen.oggvorbis import OggVorbis
        from serato_markers2 import OGG_KEY
        tags = OggVorbis(path)
        if OGG_KEY not in tags:
            return None
        import base64
        dec = base64.b64decode(tags[OGG_KEY][0].encode("ascii"))
        i = dec.index(b"\x01\x01", 40)
        inner = _qt_unb64(dec[i + 2:])
    elif ext == "flac":
        from mutagen.flac import FLAC
        from serato_markers2 import FLAC_KEY
        tags = FLAC(path)
        if FLAC_KEY not in tags:
            return None
        import base64
        dec = base64.b64decode(tags[FLAC_KEY][0].encode("ascii"))
        i = dec.index(b"\x01\x01", 40)
        inner = _qt_unb64(dec[i + 2:])
    else:
        return None
    cues = [c for c in decode_inner(inner)
            if getattr(c, "label", None) in LABELS and hasattr(c, "pos_ms")]
    return sorted(cues, key=lambda c: c.pos_ms)


def sample_rate(path) -> int:
    ext = path.rsplit(".", 1)[-1].lower()
    try:
        if ext == "mp3":
            from mutagen.mp3 import MP3
            return int(MP3(path).info.sample_rate)
        if ext in ("m4a", "m4b", "mp4"):
            from mutagen.mp4 import MP4
            return int(MP4(path).info.sample_rate)
        if ext == "ogg":
            from mutagen.oggvorbis import OggVorbis
            return int(OggVorbis(path).info.sample_rate)
        if ext == "flac":
            from mutagen.flac import FLAC
            return int(FLAC(path).info.sample_rate)
    except Exception:
        pass
    return 44100


def db_location(path: str) -> str:
    """DB locations look like 'S:/Music/artist - title.mp3': forward slashes,
    uppercase drive letter."""
    p = os.path.abspath(path).replace("\\", "/")
    if len(p) > 1 and p[1] == ":":
        p = p[0].upper() + p[1:]
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=os.path.expandvars(
        r"%LOCALAPPDATA%\Mixxx\mixxxdb.sqlite"))
    ap.add_argument("--crate", default=r"s:\Music")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    if mixxx_running():
        print(json.dumps(dict(fatal="Mixxx is running — close it, then push "
                                      "cues, then open Mixxx")))
        sys.exit(2)

    dbpath = os.path.abspath(args.db)
    if not args.dry_run:
        stamp = "pre-push"
        for suf in ("", "-wal", "-shm"):
            if os.path.exists(dbpath + suf):
                shutil.copy2(dbpath + suf,
                             os.path.join(os.environ.get("TEMP", "."),
                                          f"mixxxdb.sqlite.{stamp}{suf}"))

    db = sqlite3.connect(dbpath)
    counts = dict(files=0, matched=0, missing=0, inserted=0, skipped_user_full=0, errors=0)
    label_ph = ",".join("?" * len(LABELS))
    for root, _dirs, files in os.walk(args.crate):
        for name in sorted(files):
            if not name.lower().endswith(EXTS):
                continue
            path = os.path.join(root, name)
            try:
                cues = read_file_cues(path)
            except Exception as e:  # one unreadable file must not kill the push
                counts["errors"] += 1
                print(json.dumps(dict(file=path, status="read_error", error=str(e))), flush=True)
                continue
            if not cues:
                continue
            counts["files"] += 1
            row = db.execute(
                "select id from track_locations where lower(replace(location,'\\','/')) = ?",
                (db_location(path).lower(),)).fetchone()
            if not row:
                counts["missing"] += 1
                print(json.dumps(dict(file=path, status="not_in_library")), flush=True)
                continue
            counts["matched"] += 1
            tid = row[0]
            user_slots = {r[0] for r in db.execute(
                "select hotcue from cues where track_id=? and type=1 and (label is null or label='')",
                (tid,))}
            our_slots = {r[0] for r in db.execute(
                f"select hotcue from cues where track_id=? and type=1 and label in ({label_ph})",
                (tid, *LABELS))}
            free = [s for s in range(8) if s not in user_slots | our_slots]
            # keep chronologically-prioritized markers: drops first, then
            # builds/risers, then the rest — fill free slots by that priority,
            # emit chosen ones back in chronological order
            prio = sorted(cues, key=lambda c: (LABELS.index(c.label), c.pos_ms))
            take = prio[:len(free)]
            take.sort(key=lambda c: c.pos_ms)
            if not take:
                counts["skipped_user_full"] += 1
                print(json.dumps(dict(file=path, status="skipped_user_full")), flush=True)
                continue
            if not args.dry_run:
                db.execute(
                    f"delete from cues where track_id=? and type=1 and label in ({label_ph})",
                    (tid, *LABELS))
                for slot, c in zip(free, take):
                    rgb = c.rgb if isinstance(c.rgb, tuple) else c.rgb
                    db.execute(
                        "insert into cues (track_id, type, position, length, hotcue, label, color) "
                        "values (?,1,?,0,?,?,?)",
                        (tid, c.pos_ms * sample_rate(path) / 1000.0, slot,
                         c.label, (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]))
                db.commit()
            counts["inserted"] += len(take)
            print(json.dumps(dict(file=path, status="pushed", cues=len(take),
                                  slots=len(free))), flush=True)
            if args.limit and counts["files"] >= args.limit:
                print(json.dumps(dict(summary=counts, stopped="limit")), flush=True)
                return
    print(json.dumps(dict(summary=counts)), flush=True)


if __name__ == "__main__":
    main()
