#!/bin/sh
# Finish Lark Update - manual fallback for Lark Desktop on Linux/Mac.
# Swaps in files an update left as *.pending, keeping the old ones as *.bak.
# A *.pending file is checked in full before it is swapped in; a damaged one is
# kept as *.pending.bad and the current file is left alone.
# Never touches ~/.lark (settings) or your projects.
# Usage: sh finish-lark-update.sh [install-folder]
set -u
if [ $# -ge 1 ]; then
  ROOT=$1
elif [ -d "$HOME/Library/Application Support/Lark/app" ]; then
  ROOT="$HOME/Library/Application Support/Lark"
else
  ROOT="$HOME/.local/share/Lark"
  [ -f "$ROOT/app/lark.jar" ] || ROOT="$HOME/Lark"
fi
if [ ! -f "$ROOT/app/lark.jar" ] && [ ! -f "$ROOT/lark.jar" ]; then
  echo "Couldn't find Lark in $ROOT. Pass the install folder: sh finish-lark-update.sh /path/to/Lark" >&2
  exit 1
fi
if pgrep -f "$ROOT/app/lark.jar" >/dev/null 2>&1; then
  echo "Lark is still running. Close it, then run this again." >&2
  exit 1
fi

SETUP_HINT="Close Lark and run LarkDesktopSetup.exe from the 5.0.3 release (on Linux/Mac, download the full Lark zip again and unzip it over the Lark folder)."
problems=0

# Returns 0 if the jar is a complete zip (every entry read and CRC-checked), 1 if damaged,
# 2 if no zip checker is available.
check_jar() {
  if command -v unzip >/dev/null 2>&1; then
    unzip -tqq "$1" >/dev/null 2>&1 && return 0
    return 1
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$1" <<'PY'
import sys, zipfile
try:
    with zipfile.ZipFile(sys.argv[1]) as z:
        sys.exit(0 if z.testzip() is None and z.namelist() else 1)
except Exception:
    sys.exit(1)
PY
    return $?
  fi
  if command -v jar >/dev/null 2>&1; then
    jar tf "$1" >/dev/null 2>&1 && return 0
    return 1
  fi
  return 2
}

# Unix helpers (ELF / Mach-O): non-empty and a known header.
check_helper() {
  [ -s "$1" ] || return 1
  magic=$(head -c 4 "$1" 2>/dev/null | od -An -tx1 | tr -d ' \n')
  case "$magic" in
    7f454c46|feedface|feedfacf|cefaedfe|cffaedfe|cafebabe|bebafeca) return 0 ;;
  esac
  return 1
}

set_aside() {
  mv -f "$1.pending" "$1.pending.bad" 2>/dev/null
  echo "Kept the damaged file as $1.pending.bad."
  echo "$SETUP_HINT"
  problems=1
}

swap() {
  [ -f "$1.pending" ] || return 0
  case "$1" in
    *.jar)
      check_jar "$1.pending"; rc=$?
      if [ $rc -eq 2 ]; then
        echo "Couldn't check $1.pending (no unzip, python3 or jar found), so it was not swapped in."
        echo "$SETUP_HINT"
        problems=1
        return 0
      fi
      ;;
    *) check_helper "$1.pending"; rc=$? ;;
  esac
  if [ $rc -ne 0 ]; then
    echo "$1.pending is incomplete or damaged, so $1 was left unchanged."
    set_aside "$1"
    return 0
  fi
  [ -f "$1" ] && cp -p "$1" "$1.bak"
  if mv -f "$1.pending" "$1"; then echo "Updated $1"; else echo "Couldn't replace $1"; problems=1; fi
}

swap "$ROOT/app/lark.jar"
swap "$ROOT/lark.jar"
swap "$ROOT/app/lark-native"
swap "$ROOT/app/lark-git"
swap "$ROOT/app/lark-git-linux"
swap "$ROOT/app/lark-git-mac"

# Half-written staging files from an interrupted 5.0.3+ update (only files Lark stages).
for d in "$ROOT" "$ROOT/app"; do
  for n in lark.jar.extracted lark.jar.pending lark-native.pending lark-git.pending lark-git-linux.pending lark-git-mac.pending; do
    [ -f "$d/$n.part" ] && rm -f "$d/$n.part"
  done
done

if [ $problems -eq 0 ]; then
  echo "Done. Start Lark again."
else
  echo "Finished with problems (see above). Start Lark and check its version."
fi
exit $problems
