"""Self-test: round-trip encode->decode, then embed into copies of real
crate files (mp3 + m4a) and read the atoms back with mutagen."""
import shutil, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serato_markers2 import (Cue, TrackColor, encode_inner, decode_inner,
                             encode_mp3_value, encode_mp4_value, write_cues)

PAL = {
    "Drop":     (0xFF, 0x27, 0x26),
    "Riser":    (0xFF, 0x93, 0x00),
    "Chorus":   (0x31, 0xFF, 0x28),
    "Break":    (0x1F, 0xBC, 0xFF),
    "Verse":    (0x9B, 0x33, 0xFF),
    "Outro":    (0x00, 0x72, 0xFF),
}

entries = [TrackColor((0xFF, 0x27, 0x26))] + [
    Cue(i, ms, lab, PAL[lab]) for i, (ms, lab) in enumerate([
        (3000, "Verse"), (15500, "Riser"), (18250, "Drop"),
        (48000, "Break"), (52123, "Riser"), (54000, "Drop"),
        (88300, "Chorus"), (120000, "Outro")])
]

# 1) inner round-trip
inner = encode_inner(entries)
back = decode_inner(inner)
assert len(back) == len(entries), (len(back), len(entries))
for a, b in zip(entries, back):
    if isinstance(a, Cue):
        assert (a.index, a.pos_ms, a.label, a.rgb) == (b.index, b.pos_ms, b.label, b.rgb), (a, b)
print("inner round-trip OK", len(inner), "bytes")

# 2) mp3 GEOB container
v = encode_mp3_value(entries)
assert v.startswith(b"\x01\x01") and len(v) >= 470
inner2 = decode_inner(__import__("serato_markers2")._qt_unb64(v[2:].rstrip(b"\x00")))
assert [c.pos_ms for c in inner2 if isinstance(c, Cue)] == [c.pos_ms for c in entries if isinstance(c, Cue)]
print("mp3 container round-trip OK", len(v), "bytes")

# 3) embed into real crate files
crate = r"F:\workspace\deckhand\crate"
test = r"F:\workspace\deckhand\app\tools\cues\testfiles"
os.makedirs(test, exist_ok=True)
import glob
mp3 = glob.glob(os.path.join(crate, "*.mp3"))[0]
m4a = glob.glob(os.path.join(crate, "*.m4a"))[0]
for src in (mp3, m4a):
    dst = os.path.join(test, "cuetest_" + os.path.basename(src))
    shutil.copy2(src, dst)
    n = write_cues(dst, entries)
    print("embedded", n, "cues ->", os.path.basename(dst))

# 4) read atoms back
from mutagen.id3 import ID3
from mutagen.mp4 import MP4
mp3test = os.path.join(test, "cuetest_" + os.path.basename(mp3))
geob = [f for f in ID3(mp3test).values() if f.FrameID == "GEOB"]
raw = geob[0].data
assert raw.startswith(b"\x01\x01")
back_mp3 = decode_inner(__import__("serato_markers2")._qt_unb64(raw[2:].rstrip(b"\x00")))
print("mp3 file GEOB read OK:", [c for c in back_mp3 if isinstance(c, Cue)][:2])

mp4 = MP4(os.path.join(test, "cuetest_" + os.path.basename(m4a)))
atom = mp4.tags["----:com.serato.dj:markersv2"][0]
assert int(atom.dataformat) == 1, "mp4 atom must be TEXT (dataformat=1): TagLib returns empty strings for implicit-binary freeforms"
import base64
decoded = base64.b64decode(bytes(atom).replace(b"\n", b""))
# Mixxx (markers2.cpp) requires the decoded payload to start with the
# prefix plus its NUL terminator: 42 bytes, then 0x01 0x01, then b64(inner).
assert decoded.startswith(b"application/octet-stream\x00\x00Serato Markers2\x00"), decoded[:44]
inner_mp4 = decoded[42:]
assert inner_mp4.startswith(b"\x01\x01")
back_mp4 = decode_inner(__import__("serato_markers2")._qt_unb64(inner_mp4[2:].rstrip(b"\x00")))
cues = [c for c in back_mp4 if isinstance(c, Cue)]
assert len(cues) == 8, cues
print("m4a atom read OK:", cues[2])
print("ALL SELF-TESTS PASSED")
