Option Explicit
Dim shell, fso, folder, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
folder = fso.GetParentFolderName(folder)

command = "cmd /c cd /d """ & folder & """ && (py -3 server.py || python server.py || node server.mjs)"
shell.Run command, 0, False
WScript.Sleep 1500
shell.Run "http://127.0.0.1:8080", 1, False
