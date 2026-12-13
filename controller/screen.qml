import QtQuick 2.15
import QtQuick.Controls 2.15
import QtQuick.Layouts 1.3

import Mixxx 1.0 as Mixxx

// Deckhand M3.3: Mixxx 2.6-beta ControllerScreen panel that pulls the next
// fetched track from the Deckhand sidecar and loads it onto Deck 1.
// Polling lives in a WorkerScript (own thread): the beta's QML screen
// renderer pump dies shortly after init, which stops Timers/XHRs on the
// render thread, but the worker thread keeps running for the whole session.
Mixxx.ControllerScreen {
    id: root

    required property string screenId

    property string testPath: "F:/workspace/deckhand/test/Artist - Test [DeckhandId-00000001].mp3"
    property string sidecarUrl: "http://127.0.0.1:8790/api/pending"
    property string status: "idle"

    init: function (controllerName, isDebug) {
        root.status = "init:" + controllerName;
        console.log("Deckhand screen init", root.screenId, "debug:", isDebug);
        Qt.callLater(root.pollAndLoad);
    }

    shutdown: function () {
        console.log("Deckhand screen shutdown");
    }

    // Manual fetch (panel button): async XHR, one-shot.
    function pollAndLoad() {
        console.log("Deckhand poll -> " + root.sidecarUrl);
        var xhr = new XMLHttpRequest();
        xhr.open("GET", root.sidecarUrl, true);
        xhr.timeout = 3000;
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== XMLHttpRequest.DONE) return;
            console.log("Deckhand poll status " + xhr.status);
            if (xhr.status === 200) {
                try {
                    var obj = JSON.parse(xhr.responseText);
                    root.doLoad(obj.path, obj.play !== false);
                } catch (e) {
                    console.log("Deckhand poll parse error: " + e);
                }
            }
        };
        xhr.onerror = function () { console.log("Deckhand poll network error"); };
        xhr.ontimeout = function () { console.log("Deckhand poll timeout"); };
        xhr.send();
    }

    function doLoad(path, play) {
        if (path === undefined || path === null) path = root.testPath;
        if (play === undefined) play = true;
        root.status = "loading...";
        console.log("Deckhand doLoad -> " + path);
        Mixxx.PlayerManager.getPlayer("[Channel1]")
            .loadTrackFromLocationUrl("file:///" + String(path).replace(/\\/g, "/"), play);
        console.log("Deckhand doLoad returned");
    }

    transformFrame: function (frame, timestamp) {
        // Rendering hook: the QML pump only runs while the panel is composited
        // (visible on a 2.6 QML skin deck), so this is our surviving poll cadence.
        root.frameCount++;
        var now = Date.now();
        if (now - root.lastPollMs >= 2000) {
            root.lastPollMs = now;
            root.pollAndLoad();
        }
        return frame;
    }

    property int frameCount: 0
    property real lastPollMs: 0

    Rectangle {
        anchors.fill: parent
        color: "black"

        ColumnLayout {
            anchors.centerIn: parent
            spacing: 14

            Text {
                color: "white"
                font.pixelSize: 22
                text: "Deckhand Panel"
            }
            Text {
                color: "#888888"
                font.pixelSize: 14
                text: "screen " + root.screenId + " | status: " + root.status
            }
            Button {
                text: "Fetch next -> Deck 1 (play)"
                onClicked: root.pollAndLoad()
            }
        }
    }
}
