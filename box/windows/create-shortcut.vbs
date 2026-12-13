Option Explicit
Dim shell, files, folder, target, shortcut
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
folder = files.GetParentFolderName(WScript.ScriptFullName)
target = files.BuildPath(folder, "BoxingCoach.Desktop.exe")
If Not files.FileExists(target) Then
    MsgBox "Extract the entire ZIP first, then run this file from the app folder.", 48, "JDC"
    WScript.Quit 1
End If
Set shortcut = shell.CreateShortcut(files.BuildPath(shell.SpecialFolders("Desktop"), "JDC.lnk"))
shortcut.TargetPath = target
shortcut.WorkingDirectory = folder
shortcut.IconLocation = target & ",0"
shortcut.Description = "JDC - Boxing and jump rope"
shortcut.Save
MsgBox "JDC shortcut created on your desktop. Keep the app folder in this location.", 64, "JDC"
