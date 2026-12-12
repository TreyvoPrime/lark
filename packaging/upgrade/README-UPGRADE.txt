Finish Lark Update — manual fallback
====================================

Use this only if Lark downloaded an update but still opens the old version.

Windows
  1. Close every Lark window.
  2. Double-click "Finish Lark Update.bat". If Lark isn't in
     %LOCALAPPDATA%\Programs\Lark, drag your Lark folder onto the .bat file.
  3. Open Lark again.

  Or install over the old version: download LarkDesktopSetup.exe from
  https://github.com/TreyvoPrime/lark/releases/latest, close Lark, run it and
  keep the suggested folder.

Linux / Mac
  1. Close Lark.
  2. sh finish-lark-update.sh            (or pass the Lark folder)

The scripts only rename files inside the Lark program folder. Old files are kept
as *.bak. Settings and projects in ~/.lark are never touched.

Before swapping, each downloaded file (*.pending) is checked in full: a .jar
must open as a complete zip, and an .exe must have complete program headers and
sections. A damaged or half-downloaded file is not swapped in; it is kept as
*.pending.bad and the current file stays as it is. In that case close Lark and
run LarkDesktopSetup.exe from the 5.0.3 release. If the check itself can't run
(for example PowerShell is blocked), the script says so and changes nothing.
Half-written staging files (*.pending.part) from an interrupted update are
removed.
