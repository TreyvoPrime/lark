; Lark Desktop — Windows Setup wizard (NSIS Modern UI)
; Built by packaging/make-desktop.sh (payload staged next to this script).

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "StrFunc.nsh"
${StrLoc}
!include "x64.nsh"

!ifndef LARK_VERSION
  !define LARK_VERSION "3.7.0"
!endif
!ifndef LARK_FILE_VERSION
  !define LARK_FILE_VERSION "3.7.0.0"
!endif
!ifndef LARK_PAYLOAD
  !define LARK_PAYLOAD "payload"
!endif
!ifndef LARK_OUT
  !define LARK_OUT "..\..\release\LarkDesktopSetup.exe"
!endif

Name "Lark Desktop"
OutFile "${LARK_OUT}"
Unicode true
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Lark"
InstallDirRegKey HKCU "Software\LarkDesktop" "InstallDir"
ShowInstDetails show
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "lark-icon.ico"
!define MUI_UNICON "lark-icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP_NOSTRETCH
!define MUI_FINISHPAGE_RUN "$INSTDIR\Lark Desktop.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Lark Desktop"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

VIProductVersion "${LARK_FILE_VERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "Lark Desktop"
VIAddVersionKey /LANG=1033 "FileDescription" "Lark Desktop Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${LARK_VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${LARK_VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "Lark"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Lark"

Section "Lark Desktop" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Verify Microsoft Edge WebView2 Runtime availability on Windows.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 wv2_ok
  ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 wv2_ok
  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Lark Desktop requires Microsoft Edge WebView2 Runtime to open its standalone IDE window.$\r$\n$\r$\nClick OK to continue installing (Lark will prompt to install WebView2 on first launch if missing) or Cancel to abort." IDOK wv2_ok
  Abort
wv2_ok:

  ; 5.0.3: upgrading in place. If Lark is still running its files are locked and the copy
  ; would be incomplete, so ask the user to close it first.
  nsExec::ExecToStack 'tasklist /NH /FI "IMAGENAME eq Lark Desktop.exe"'
  Pop $0
  Pop $1
  StrCmp $0 "error" running_done
  ${StrLoc} $2 "$1" "Lark Desktop.exe" ">"
  StrCmp $2 "" running_done
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Lark Desktop is still running.$\r$\n$\r$\nClose every Lark window, then click Retry. Your settings and projects are kept." IDRETRY wv2_ok
  Abort
running_done:

  ; 5.0.3: keep a copy of the previous runtime (jar, helpers, launcher) before replacing it.
  ; Settings (~/.lark) and projects are never touched by Setup.
  StrCpy $3 "$LOCALAPPDATA\Lark\backup-before-${LARK_VERSION}"
  CreateDirectory "$3"
  CopyFiles /SILENT "$INSTDIR\Lark Desktop.exe" "$3\"
  CreateDirectory "$3\app"
  CopyFiles /SILENT "$INSTDIR\app\*.*" "$3\app\"

  ; Wipe previous runtime and obsolete Edge --app recovery profiles (preserve ~/.lark & Documents\Lark Projects).
  RMDir /r "$INSTDIR\jdk"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$LOCALAPPDATA\Lark\desktop-recovery"
  Delete "$INSTDIR\lark.jar"
  Delete "$INSTDIR\Lark Desktop.exe"
  Delete "$INSTDIR\Lark Enterprise.exe"

  File /r "${LARK_PAYLOAD}\*.*"

  ; 5.0.3: drop update files an earlier failed update left staged, so the new Lark never
  ; swaps an older staged copy back in on its next launch.
  Delete "$INSTDIR\Lark Desktop.exe.pending"
  Delete "$INSTDIR\Lark.exe.pending"
  Delete "$INSTDIR\app\lark.jar.pending"
  Delete "$INSTDIR\lark.jar.pending"
  Delete "$INSTDIR\app\lark-native.exe.pending"
  Delete "$INSTDIR\app\lark-git.exe.pending"
  Delete "$INSTDIR\app\lark-bluetooth.exe.pending"
  Delete "$INSTDIR\app\lark-desktop-shell.exe.pending"
  ; Half-written staging files from an interrupted 5.0.3+ update.
  Delete "$INSTDIR\Lark Desktop.exe.pending.part"
  Delete "$INSTDIR\Lark.exe.pending.part"
  Delete "$INSTDIR\app\lark.jar.extracted.part"
  Delete "$INSTDIR\app\lark.jar.pending.part"
  Delete "$INSTDIR\lark.jar.extracted.part"
  Delete "$INSTDIR\lark.jar.pending.part"
  Delete "$INSTDIR\app\lark-native.exe.pending.part"
  Delete "$INSTDIR\app\lark-git.exe.pending.part"
  Delete "$INSTDIR\app\lark-bluetooth.exe.pending.part"
  Delete "$INSTDIR\app\lark-desktop-shell.exe.pending.part"

  ; Bury runtime folders so the install dir stays clear.
  SetFileAttributes "$INSTDIR\app" HIDDEN
  SetFileAttributes "$INSTDIR\jdk" HIDDEN

  WriteRegStr HKCU "Software\LarkDesktop" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "DisplayName" "Lark Desktop"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "DisplayVersion" "${LARK_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "Publisher" "Lark"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "DisplayIcon" "$INSTDIR\Lark Desktop.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop" "EstimatedSize" "$0"

  CreateDirectory "$SMPROGRAMS\Lark"
  CreateShortCut "$SMPROGRAMS\Lark\Lark Desktop.lnk" "$INSTDIR\Lark Desktop.exe" "" "$INSTDIR\app\lark-icon.ico" 0
  CreateShortCut "$SMPROGRAMS\Lark\Uninstall Lark Desktop.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\Lark Desktop.lnk" "$INSTDIR\Lark Desktop.exe" "" "$INSTDIR\app\lark-icon.ico" 0

  ; Stamp System.AppUserModel.ID so the pin groups with the Edge/Chrome --app window.
  ; Must match packaging/desktop/launcher and src/lark/WinTaskbar.java (TreyvoPrime.Lark.Desktop).
  ExecWait 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\app\Stamp-LarkAumid.ps1"'

  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Lark Desktop.lnk"
  RMDir /r "$SMPROGRAMS\Lark"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LarkDesktop"
  DeleteRegKey HKCU "Software\LarkDesktop"
  RMDir /r "$LOCALAPPDATA\Lark\run-desktop"
SectionEnd
