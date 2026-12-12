@echo off
rem ============================================================================
rem  Finish Lark Update - manual fallback for Lark Desktop on Windows.
rem  Use this if Lark is stuck on 4.9.1, 5.0, 5.0.1 or 5.0.2 and the in-app
rem  update never finishes. It checks each downloaded file (*.pending) in full,
rem  then swaps it in, keeping the old one as *.bak. A damaged file is kept as
rem  *.pending.bad and the current file is left alone.
rem  It never touches your settings or projects in %USERPROFILE%\.lark.
rem ============================================================================
setlocal EnableExtensions
set "ROOT=%LOCALAPPDATA%\Programs\Lark"
if not "%~1"=="" set "ROOT=%~1"
if not exist "%ROOT%\app\lark.jar" (
  echo Couldn't find Lark in "%ROOT%".
  echo Drag your Lark folder onto this file, or run:  "Finish Lark Update.bat" "C:\path\to\Lark"
  pause
  exit /b 1
)

echo Close every Lark window before continuing.
tasklist /NH /FI "IMAGENAME eq Lark Desktop.exe" | find /I "Lark Desktop.exe" >nul && (
  echo Lark Desktop is still running. Close it, then run this again.
  pause
  exit /b 1
)

set "PROBLEMS=0"

set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=powershell.exe"
rem The checker script is the part of this file after the "# LARK-PS-BEGIN" line at the end.
rem PowerShell finds that marker itself, so the result doesn't depend on how a tool counts lines.
rem Lines that start with "# LARK-PS" are skipped as well.
set "CHECK=%TEMP%\lark-finish-check-%RANDOM%%RANDOM%.ps1"
"%PS%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$lines = [IO.File]::ReadAllLines('%~f0'); $at = -1; for ($i = 0; $i -lt $lines.Length; $i++) { if ($lines[$i].Trim() -eq '# LARK-PS-BEGIN') { $at = $i } }; if ($at -lt 0) { exit 1 }; $out = @($lines[($at + 1)..($lines.Length - 1)] | Where-Object { -not $_.TrimStart().StartsWith('# LARK-PS') }); if ($out.Count -eq 0) { exit 1 }; [IO.File]::WriteAllLines('%CHECK%', $out)" >nul 2>&1
if errorlevel 1 goto :no_checker
if not exist "%CHECK%" goto :no_checker

call :swap "%ROOT%\app\lark.jar"
call :swap "%ROOT%\lark.jar"
call :swap "%ROOT%\app\lark-native.exe"
call :swap "%ROOT%\app\lark-git.exe"
call :swap "%ROOT%\app\lark-bluetooth.exe"
call :swap "%ROOT%\Lark Desktop.exe"
call :swap "%ROOT%\Lark.exe"
del /f /q "%CHECK%" >nul 2>&1

rem Half-written staging files from an interrupted 5.0.3+ update (only files Lark stages).
for %%F in ("lark.jar.extracted" "lark.jar.pending" "lark-native.exe.pending" "lark-git.exe.pending" "lark-bluetooth.exe.pending" "lark-desktop-shell.exe.pending") do (
  del /f /q "%ROOT%\%%~F.part" "%ROOT%\app\%%~F.part" >nul 2>&1
)
del /f /q "%ROOT%\Lark Desktop.exe.pending.part" "%ROOT%\Lark.exe.pending.part" >nul 2>&1

echo.
if "%PROBLEMS%"=="0" (
  echo Done. Start Lark Desktop again.
) else (
  echo Finished with problems ^(see above^). Start Lark Desktop and check its version.
)
pause
exit /b 0

:no_checker
echo Couldn't prepare the file checker, so nothing was changed.
echo Close Lark and run LarkDesktopSetup.exe from the 5.0.3 release.
pause
exit /b 1

:swap
if not exist "%~1.pending" exit /b 0
set "KIND=exe"
if /I "%~x1"==".jar" set "KIND=jar"
"%PS%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%CHECK%" -Path "%~1.pending" -Kind %KIND%
set "RC=%errorlevel%"
if "%RC%"=="0" goto :do_swap
set "PROBLEMS=1"
if "%RC%"=="1" (
  echo "%~1.pending" is incomplete or damaged, so "%~1" was left unchanged.
  if exist "%~1.pending.bad" del /f /q "%~1.pending.bad" >nul 2>&1
  ren "%~1.pending" "%~nx1.pending.bad" >nul 2>&1
  echo Kept the damaged file as "%~nx1.pending.bad".
) else (
  echo Couldn't run the file check with PowerShell ^(exit code %RC%^), so "%~1" was left unchanged.
)
echo Close Lark and run LarkDesktopSetup.exe from the 5.0.3 release.
exit /b 0

:do_swap
if exist "%~1.bak" del /f /q "%~1.bak" >nul 2>&1
if exist "%~1" ren "%~1" "%~nx1.bak" >nul 2>&1
if exist "%~1" (
  echo Couldn't replace "%~1" - a program is still using it.
  set "PROBLEMS=1"
  exit /b 0
)
ren "%~1.pending" "%~nx1" >nul 2>&1
if exist "%~1" (
  echo Updated "%~1"
) else (
  if exist "%~1.bak" ren "%~1.bak" "%~nx1" >nul 2>&1
  set "PROBLEMS=1"
)
exit /b 0

# LARK-PS-BEGIN
# Lark pending-file checker (extracted from "Finish Lark Update.bat").
param([string]$Path, [string]$Kind)
# Exit 0 = complete and valid, 1 = incomplete or damaged, anything else = checker failed.
$ErrorActionPreference = 'Stop'
try {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { exit 1 }
  if ((Get-Item -LiteralPath $Path).Length -eq 0) { exit 1 }
  if ($Kind -eq 'jar') {
    Add-Type -AssemblyName System.IO.Compression | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
    $zip = [System.IO.Compression.ZipFile]::OpenRead($Path)
    try {
      if ($zip.Entries.Count -eq 0) { exit 1 }
      $buf = New-Object byte[] 65536
      foreach ($entry in $zip.Entries) {
        if ($entry.FullName.EndsWith('/')) { continue }
        $stream = $entry.Open()
        try { while ($stream.Read($buf, 0, $buf.Length) -gt 0) { } } finally { $stream.Dispose() }
      }
    } finally { $zip.Dispose() }
    exit 0
  }
  # PE: same check as the desktop shell. Every section's raw data must end inside the file.
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  $size = $bytes.Length
  if ($size -lt 88) { exit 1 }
  if ($bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) { exit 1 }
  $pe = [BitConverter]::ToUInt32($bytes, 0x3C)
  if ($pe -lt 64 -or ($pe + 24) -gt $size) { exit 1 }
  if ($bytes[$pe] -ne 0x50 -or $bytes[$pe + 1] -ne 0x45 -or $bytes[$pe + 2] -ne 0 -or $bytes[$pe + 3] -ne 0) { exit 1 }
  $sections = [BitConverter]::ToUInt16($bytes, $pe + 6)
  $optSize = [BitConverter]::ToUInt16($bytes, $pe + 20)
  if ($sections -eq 0 -or $sections -gt 96) { exit 1 }
  $table = $pe + 24 + $optSize
  if (($table + 40 * $sections) -gt $size) { exit 1 }
  for ($i = 0; $i -lt $sections; $i++) {
    $sec = $table + 40 * $i
    $rawSize = [BitConverter]::ToUInt32($bytes, $sec + 16)
    $rawPtr = [BitConverter]::ToUInt32($bytes, $sec + 20)
    if ($rawSize -gt 0 -and ([uint64]$rawPtr + [uint64]$rawSize) -gt [uint64]$size) { exit 1 }
  }
  exit 0
} catch [System.IO.InvalidDataException] {
  exit 1
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 3
}
