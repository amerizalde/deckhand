"""Serato Markers2 encoder/decoder.

Byte layout mirrors Mixxx's parser (src/track/serato/markers2.cpp), which is
ground truth. Containers per format (src/track/taglib/trackmetadata_*.cpp):

  mp3  : ID3v2 GEOB frame, description "Serato Markers2",
         value = 0x01 0x01 + base64(inner) padded with NULs (min 470 bytes)
  m4a  : MP4 freeform atom "----:com.serato.dj:markersv2",
         value = base64( "application/octet-stream\\0\\0Serato Markers2"
                 + 0x01 0x01 + base64(inner), NUL-padded min 470, with '=' )
  ogg  : Vorbis comment "SERATO_MARKERS2" = base64(inner)
  flac : Vorbis comment "SERATO_MARKERS_V2" = same as m4a value

inner = 0x01 0x01 + [name + 0x00 + u32be size + payload]... + 0x00

CUE  payload = 0x00, u8 index, u32be position_ms, 0x00, r, g, b(stored),
               0x00 0x00, label utf8 + 0x00      (13 + len(label) bytes)
LOOP payload = 0x00, u8 index, u32be start_ms, u32be end_ms, FF FF FF FF,
               0x00, r, g, b, 0x00, u8 locked, label + 0x00  (21 + len(label))

Positions are MILLISECONDS (Mixxx passes the raw u32 straight into
CueInfo's millisecond fields; timing offsets are added in ms).
Stored hotcue/track colors are obfuscated per byte:
    stored = disp < 0x66 ? (disp - 0x9A) & 0xFF : (disp + 0x66) & 0xFF
(Mixxx color.cpp: decode is c < 0x66 -> +0x9A, else -0x66).
"""

import base64
import struct

MP3_DESC = "Serato Markers2"
MP4_ATOM = "----:com.serato.dj:markersv2"
OGG_KEY = "SERATO_MARKERS2"
FLAC_KEY = "SERATO_MARKERS_V2"
PREFIX = b"application/octet-stream\x00\x00Serato Markers2"
# Mixxx's MP4 import (markers2.cpp parseBase64Encoded) checks that the
# base64-decoded payload starts with the prefix *including* its NUL
# terminator (kSeratoMarkers2Base64EncodedPrefix uses sizeof() = 42 bytes).
PREFIX_NUL = PREFIX + b"\x00"
MIN_ALLOC = 470


# ---------------------------------------------------------------- colors

def obfuscate(disp: int) -> int:
    return (disp - 0x9A) & 0xFF if disp < 0x66 else (disp + 0x66) & 0xFF


def deobfuscate(stored: int) -> int:
    return (stored + 0x9A) & 0xFF if stored < 0x66 else (stored - 0x66) & 0xFF


# ------------------------------------------------------------- base64 (Qt style)

def _qt_b64(data: bytes, chop_padding: bool) -> bytes:
    """Qt QByteArray::toBase64: 54-byte blocks -> b64 (with '='), '\n' between
    blocks; Serato chops the final byte when the last block needed padding."""
    out, off = [], 0
    while off < len(data):
        block = data[off:off + 54]
        if off > 0:
            out.append(b"\n")
        out.append(base64.b64encode(block))
        if chop_padding and len(block) % 3:
            out[-1] = out[-1][:-1]
        off += len(block)
    return b"".join(out)


def _qt_unb64(data: bytes) -> bytes:
    """Qt fromBase64 semantics: each block is its own base64 unit, chopped
    trailing padding tolerated (a 4n+1 remnant drops its last char)."""
    out = []
    for b in data.split(b"\n"):
        b = b.rstrip(b"=")
        if not b:
            continue
        if len(b) % 4 == 1:
            b = b[:-1]
        out.append(base64.b64decode(b + b"=" * 4))
    return b"".join(out)


# ------------------------------------------------------------------ entries

class Cue:
    def __init__(self, index: int, pos_ms: int, label: str, rgb):
        self.index, self.pos_ms, self.label, self.rgb = index, int(pos_ms), label, rgb

    def payload(self) -> bytes:
        r, g, b = (obfuscate(c) for c in self.rgb)
        return (b"\x00" + bytes([self.index]) + struct.pack(">I", self.pos_ms)
                + b"\x00" + bytes([r, g, b]) + b"\x00\x00"
                + self.label.encode("utf-8") + b"\x00")

    def __repr__(self):
        return (f"Cue(index={self.index}, pos_ms={self.pos_ms}, "
                f"label={self.label!r}, rgb={self.rgb})")


class Loop:
    def __init__(self, index: int, start_ms: int, end_ms: int, label: str, rgb, locked=0):
        self.index, self.start_ms, self.end_ms = index, int(start_ms), int(end_ms)
        self.label, self.rgb, self.locked = label, rgb, locked

    def payload(self) -> bytes:
        r, g, b = (obfuscate(c) for c in self.rgb)
        return (b"\x00" + bytes([self.index])
                + struct.pack(">II", self.start_ms, self.end_ms)
                + b"\xff\xff\xff\xff\x00" + bytes([r, g, b]) + b"\x00"
                + bytes([self.locked])
                + self.label.encode("utf-8") + b"\x00")

    def __repr__(self):
        return (f"Loop(index={self.index}, start_ms={self.start_ms}, "
                f"end_ms={self.end_ms}, label={self.label!r}, rgb={self.rgb})")


class TrackColor:
    def __init__(self, rgb):
        self.rgb = rgb

    def payload(self) -> bytes:
        r, g, b = (obfuscate(c) for c in self.rgb)
        return b"\x00" + bytes([r, g, b])


# -------------------------------------------------------------- inner stream

def encode_inner(entries) -> bytes:
    data = b"\x01\x01"
    for e in entries:
        name, payload = _entry_name(e), e.payload()
        data += name + b"\x00" + struct.pack(">I", len(payload)) + payload
    data += b"\x00"
    return data


def _entry_name(e) -> bytes:
    if isinstance(e, Cue):
        return b"CUE"
    if isinstance(e, Loop):
        return b"LOOP"
    if isinstance(e, TrackColor):
        return b"COLOR"
    raise TypeError(e)


def decode_inner(data: bytes) -> list:
    """Mirror of SeratoMarkers2::parseCommon for round-trip checks.

    Tolerant by design: real-world Markers2 written by Serato DJ carries
    entries we don't model (BPMLOCK, RBRUSH, ...) and occasional quirks at
    the tail. We parse entry by entry and stop at the first structural
    surprise — like Mixxx, which ignores what it can't parse. Our own
    round-trips always parse fully (selftest asserts the full list).
    """
    assert data.startswith(b"\x01\x01"), "bad inner header"
    entries, off = [], 2
    try:
        while True:
            z = data.index(b"\x00", off)
            name, off = data[off:z], z + 1
            if not name:
                return entries
            (size,) = struct.unpack(">I", data[off:off + 4])
            off += 4
            payload, off = data[off:off + size], off + size
            if name == b"CUE":
                idx = payload[1]
                (pos,) = struct.unpack(">I", payload[2:6])
                r, g, b = (deobfuscate(c) for c in payload[7:10])
                label = payload[12:-1].decode("utf-8")
                entries.append(Cue(idx, pos, label, (r, g, b)))
            elif name == b"LOOP":
                idx = payload[1]
                s, e = struct.unpack(">II", payload[2:10])
                r, g, b = (deobfuscate(c) for c in payload[15:18])
                locked = payload[19]
                label = payload[21:-1].decode("utf-8")
                entries.append(Loop(idx, s, e, label, (r, g, b), locked))
            elif name == b"COLOR":
                r, g, b = (deobfuscate(c) for c in payload[1:4])
                entries.append(TrackColor((r, g, b)))
            # unknown entry names (BPMLOCK, RBRUSH, ...) are skipped: Mixxx
            # ignores what it can't parse, so do we — never crash on foreign
            # payloads written by Serato DJ itself.
    except (ValueError, struct.error, IndexError):
        pass  # structural tail surprise: keep what parsed cleanly
    return entries


# ------------------------------------------------------- container encoders

def encode_mp3_value(entries) -> bytes:
    outer = b"\x01\x01" + _qt_b64(encode_inner(entries), chop_padding=True)
    return outer.ljust(MIN_ALLOC, b"\x00")


def encode_mp4_value(entries) -> bytes:
    outer = (PREFIX_NUL + b"\x01\x01"
             + _qt_b64(encode_inner(entries), chop_padding=True))
    return _qt_b64(outer.ljust(MIN_ALLOC, b"\x00"), chop_padding=False)


def encode_ogg_value(entries) -> bytes:
    return _qt_b64(encode_inner(entries), chop_padding=True)


def has_cues(path: str) -> bool:
    """True when the file already carries a Serato Markers2 tag (ours from a
    Deckhand download, or the user's own markers from Serato DJ — batch scans
    must not clobber either). On any read error we report True so a locked or
    half-written file is skipped, never overwritten."""
    ext = path.rsplit(".", 1)[-1].lower()
    try:
        if ext == "mp3":
            from mutagen.id3 import ID3, ID3NoHeaderError
            try:
                tags = ID3(path)
            except ID3NoHeaderError:
                return False
            return any(getattr(g, "desc", "") == MP3_DESC
                       for g in tags.getall("GEOB"))
        if ext in ("m4a", "m4b", "mp4"):
            from mutagen.mp4 import MP4
            tags = MP4(path)
            return any(a.endswith(":markersv2") and a.startswith("----:com.serato.dj")
                       for a in tags.tags.keys())
        if ext == "ogg":
            from mutagen.oggvorbis import OggVorbis
            return OGG_KEY in OggVorbis(path)
        if ext == "flac":
            from mutagen.flac import FLAC
            return FLAC_KEY in FLAC(path)
        return False  # unsupported extension: nothing to check
    except Exception:
        return True

# ---------------------------------------------------------------- writers

def write_cues(path: str, entries) -> int:
    """Embed Markers2 into the file at `path` (mp3/m4a/ogg/flac). Returns count."""
    ext = path.rsplit(".", 1)[-1].lower()
    cues = [e for e in entries if isinstance(e, Cue)]
    if ext == "mp3":
        from mutagen.id3 import GEOB, ID3, ID3NoHeaderError
        try:
            tags = ID3(path)
        except ID3NoHeaderError:
            tags = ID3()
        tags.delall("GEOB")  # replace any previous Markers2 GEOB
        tags.add(GEOB(encoding=3, mime=b"application/octet-stream",
                      desc="Serato Markers2", name="markers2",
                      data=encode_mp3_value(entries),
                      owner_identification_string=""))
        tags.save(path, v2_version=3)
    elif ext in ("m4a", "m4b", "mp4"):
        from mutagen.mp4 import MP4, MP4FreeForm
        tags = MP4(path)
        existing = [a for a in tags.tags.keys()
                    if a.endswith(":markersv2") and a.startswith("----:com.serato.dj")]
        for k in existing:
            del tags.tags[k]
        tags.tags["----:com.serato.dj:markersv2"] = [
            MP4FreeForm(encode_mp4_value(entries), dataformat=1, version=0)]
        tags.save()
    elif ext == "ogg":
        from mutagen.oggvorbis import OggVorbis
        tags = OggVorbis(path)
        tags[OGG_KEY] = [encode_ogg_value(entries).decode("ascii")]
        tags.save()
    elif ext == "flac":
        from mutagen.flac import FLAC
        tags = FLAC(path)
        tags[FLAC_KEY] = [encode_mp4_value(entries).decode("ascii")]
        tags.save()
    else:
        raise ValueError(f"unsupported format: {ext}")
    return len(cues)
