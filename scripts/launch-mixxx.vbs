' Deckhand + Mixxx launcher, no console windows.
' Starts node scripts\launch.mjs hidden; that starts the sidecar (if needed) and Mixxx.
Dim sh, appDir
Set sh = CreateObject("WScript.Shell")
appDir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\") - 1) ' ...\app\scripts
appDir = Left(appDir, InStrRev(appDir, "\") - 1) ' ...\app
sh.CurrentDirectory = appDir
sh.Run "node.exe scripts\launch.mjs", 0, False
