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
  [ -f "$1" ] && cp -p "$1" "$1.bak"
  if mv -f "$1.pending" "$1"; then echo "Updated $1"; else echo "Couldn't replace $1"; fi
}
swap "$ROOT/app/lark.jar"
swap "$ROOT/lark.jar"
swap "$ROOT/app/lark-native"
swap "$ROOT/app/lark-git"
swap "$ROOT/app/lark-git-linux"
swap "$ROOT/app/lark-git-mac"
echo "Done. Start Lark again."
