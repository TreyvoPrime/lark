@echo off
rem ============================================================================
rem  Finish Lark Update - manual fallback for Lark Desktop on Windows.
rem  Use this if Lark is stuck on 4.9.1, 5.0, 5.0.1 or 5.0.2 and the in-app
rem  update never finishes. It swaps in the files the update already downloaded
rem  (*.pending), keeping the old ones as *.bak. It never touches your settings
rem  or projects in %USERPROFILE%\.lark.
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

call :swap "%ROOT%\app\lark.jar"
call :swap "%ROOT%\lark.jar"
call :swap "%ROOT%\app\lark-native.exe"
call :swap "%ROOT%\app\lark-git.exe"
call :swap "%ROOT%\app\lark-bluetooth.exe"
call :swap "%ROOT%\Lark Desktop.exe"
call :swap "%ROOT%\Lark.exe"

rem Remove half-written staging files left by an interrupted update.
del /f /q "%ROOT%\*.part" "%ROOT%\app\*.part" >nul 2>&1

echo.
echo Done. Start Lark Desktop again. If it still shows the old version, run
echo LarkDesktopSetup.exe from https://github.com/TreyvoPrime/lark/releases/latest
echo and install it into the same folder.
pause
exit /b 0

rem A staged file must be non-empty and start with MZ (.exe) or PK (.jar).
:valid
for %%A in ("%~1.pending") do if "%%~zA"=="0" exit /b 1
set "MAGIC=4D5A"
if /I "%~2"==".jar" set "MAGIC=504B"
powershell -NoProfile -NonInteractive -Command "try { $f = [IO.File]::OpenRead('%~1.pending'); $b = New-Object byte[] 2; $n = $f.Read($b, 0, 2); $f.Close(); if ($n -eq 2 -and ('{0:X2}{1:X2}' -f $b[0], $b[1]) -eq '%MAGIC%') { exit 0 } else { exit 1 } } catch { exit 1 }"
exit /b %errorlevel%

:swap
if not exist "%~1.pending" exit /b 0
call :valid "%~1" "%~x1"
if errorlevel 1 (
  echo Skipped "%~1.pending" - it looks empty or incomplete. Run LarkDesktopSetup.exe instead.
  exit /b 0
)
if exist "%~1.bak" del /f /q "%~1.bak" >nul 2>&1
if exist "%~1" ren "%~1" "%~nx1.bak" >nul 2>&1
if exist "%~1" (
  echo Couldn't replace "%~1" - a program is still using it.
  exit /b 0
)
ren "%~1.pending" "%~nx1" >nul 2>&1
if exist "%~1" (echo Updated "%~1") else (if exist "%~1.bak" ren "%~1.bak" "%~nx1" >nul 2>&1)
exit /b 0
