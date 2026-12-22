' Deckhand launcher, no console windows.
' Starts the sidecar (if needed) and opens the panel in the default browser.
Dim sh, appDir
Set sh = CreateObject("WScript.Shell")
appDir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\") - 1) ' ...\app\scripts
appDir = Left(appDir, InStrRev(appDir, "\") - 1) ' ...\app
sh.CurrentDirectory = appDir
sh.Run "node.exe scripts\launch-deckhand.mjs", 0, False
