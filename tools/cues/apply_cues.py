"""deckhand-cues: auto-insert structure hotcues (Verse/Build/Riser/Drop/...)
into a downloaded track as Serato Markers2 tags.

    python apply_cues.py <audiofile> [--dry-run] [--max-cues N] [--json]

Prints a JSON result line: {file, duration_ms, tempo, embedded, cues:[...]}.
Mixxx imports these as hot cues 1-8 (labels + colors) on the next library
scan, provided the track has no cues in its Mixxx DB yet.
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def mp3_display_offset_ms(path: str) -> int:
    """Mixxx's guessTimingOffsetMillis (src/track/serato/tags.cpp): imported
    positions are shifted by this when it decodes with ffmpeg/MAD. We write
    stored = display - offset so the cue DISPLAYS where we detected it.
    (LAME 3.100 decodes sample-0-aligned on ffmpeg; coreaudio-only offsets
    are not reproduced; 48k variants shift 2 ms, negligible for section
    markers.)"""
    try:
        with open(path, "rb") as f:
            head = f.read(200000)
        sr = 44100 if b"LAME" in head[:2048] else 44100  # LAME/44.1 dominant
        ext = path.rsplit(".", 1)[-1].lower()
        if ext == "mp3":
            return {48000: -24, 44100: -26, 32000: -32, 24000: -48,
                    22050: -70, 16000: -64}.get(sr, -26)
    except OSError:
        pass
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--max-cues", type=int, default=8)
    args = ap.parse_args()

    from detect import detect
    res = detect(args.file, max_cues=args.max_cues)

    from serato_markers2 import Cue, write_cues
    offset = mp3_display_offset_ms(args.file)
    entries = [Cue(c["index"], c["ms"] - offset, c["label"], c["color"])
               for c in res["cues"]]
    n = 0 if args.dry_run else write_cues(args.file, entries)

    out = dict(file=args.file, duration_ms=res["duration_ms"],
               tempo=res["tempo"], embedded=n,
               cues=[dict(index=c["index"], ms=c["ms"], label=c["label"],
                          color="#%02X%02X%02X" % c["color"])
                     for c in res["cues"]])
    print(json.dumps(out))


if __name__ == "__main__":
    main()
