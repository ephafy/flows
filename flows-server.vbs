' Flows: lokálny server bez okna (http://localhost:8484). Ak už beží, hneď skončí.
' Kópia tohto súboru v priečinku Po spustení (shell:startup) ho spúšťa pri prihlásení do Windows.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = CreateObject("WScript.Shell").ExpandEnvironmentStrings("%USERPROFILE%\Desktop\FLOWS")
If fso.FileExists(WScript.ScriptFullName) And fso.FileExists(fso.GetParentFolderName(WScript.ScriptFullName) & "\serve.js") Then dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "node """ & dir & "\serve.js""", 0, False
