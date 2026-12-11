#!/bin/sh
# Finish Lark Update - manual fallback for Lark Desktop on Linux/Mac.
# Swaps in files an update left as *.pending, keeping the old ones as *.bak.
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
swap() {
  [ -f "$1.pending" ] || return 0
  magic=$(head -c 2 "$1.pending" 2>/dev/null | od -An -tx1 | tr -d ' \n')
  case "$1" in
    *.jar) want=504b ;;
    *) want="" ;;
  esac
  if [ ! -s "$1.pending" ] || { [ -n "$want" ] && [ "$magic" != "$want" ]; }; then
    echo "Skipped $1.pending - it looks empty or incomplete. Re-download Lark instead."
    return 0
  fi
  [ -f "$1" ] && cp -p "$1" "$1.bak"
  if mv -f "$1.pending" "$1"; then echo "Updated $1"; else echo "Couldn't replace $1"; fi
}
swap "$ROOT/app/lark.jar"
swap "$ROOT/lark.jar"
swap "$ROOT/app/lark-native"
swap "$ROOT/app/lark-git"
swap "$ROOT/app/lark-git-linux"
swap "$ROOT/app/lark-git-mac"
rm -f "$ROOT"/*.part "$ROOT"/app/*.part 2>/dev/null
echo "Done. Start Lark again."
