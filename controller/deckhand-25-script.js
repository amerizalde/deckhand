// Deckhand on Mixxx 2.5.4-stable: loopMIDI wake -> load the next fetched track onto deck 1.
// midiIn / midiInSysEx fire on the resident MIDI controller thread — no QML screen,
// no render loop; this survives everything the 2.6-beta renderer cannot.
function DeckhandLoad(path) {
    log("Deckhand: loading " + path);
    var ok = engine.get("player.1", "load", path);
    log("Deckhand: engine load returned " + ok);
}

// SysEx payload format: "D<absolute path to audio file>"
function midiInSysEx(data) {
    log("Deckhand sysEx: " + data);
    if (typeof data === "string" && data.charAt(0) === "D") {
        DeckhandLoad(data.substring(1));
    }
}

function midiIn(status, data1, data2, timestamp) {
    // keepalive probe: 0xF0 status on wire is SysEx only
    log("Deckhand midiIn " + status + " " + data1 + " " + data2);
}
