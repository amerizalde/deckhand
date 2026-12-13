// Deckhand deck poller: runs inside a QML WorkerScript thread, so it keeps
// polling even after the beta's controller-screen renderer pump dies (~250 ms
// after init, see spike26). Synchronous XHR on its own thread; schedules the
// next poll with setTimeout; forwards {path, play} to the screen root.
WorkerScript.onMessage = function (message) {
    var url = message.url;
    var tick = function () {
        var xhr = new XMLHttpRequest();
        try {
            xhr.open("GET", url, false); // synchronous: blocks this worker only
            xhr.send();
            if (xhr.status === 200) {
                var obj = JSON.parse(xhr.responseText);
                if (obj && obj.path) {
                    WorkerScript.sendMessage({ path: obj.path, play: obj.play !== false });
                }
            }
        } catch (e) {
            WorkerScript.sendMessage({ error: String(e) });
        }
        setTimeout(tick, 2000);
    };
    tick();
};
