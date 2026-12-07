#!/bin/sh
# Build Lark Desktop — default installed edition (Setup wizard + buried app/jdk).
set -eu
cd "$(dirname "$0")/.."
if [ "${LARK_SKIP_PACKAGE:-}" != "1" ] || [ ! -f dist/lark.jar ]; then
  ./package.sh
fi
root=$(pwd)
version=$(sed -n 's/.*VERSION = "\([^"]*\)".*/\1/p' src/lark/Settings.java | head -n 1)
file_version=$(printf '%s\n' "$version" | awk -F. '{printf "%d.%d.%d.%d", $1, $2, $3, $4}')
feed_base=${LARK_UPDATE_BASE:-}
cache=${LARK_JDK_CACHE:-"$root/release/.jdk-cache"}
mkdir -p "$cache" release packaging/desktop/bin
chmod +x packaging/fetch-portable-jdk.sh packaging/desktop/start-lark-desktop.sh

github_latest="https://github.com/TreyvoPrime/lark/releases/latest/download"
if [ -n "$feed_base" ]; then
  feed_base=$(printf '%s' "$feed_base" | sed 's:/*$::')
else
  feed_base="$github_latest"
fi

echo "Building Lark Desktop.exe (Windows, no console)..."
if ! command -v cargo >/dev/null 2>&1 || ! command -v go >/dev/null 2>&1; then
  echo "Rust, Cargo and Go are required to build the Desktop package." >&2
  exit 1
fi
(
  cd native/lark-desktop-shell
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) target=x86_64-pc-windows-msvc ;; *) target=x86_64-pc-windows-gnu ;; esac
  cargo build --release --target "$target"
  cp "target/$target/release/lark-desktop-shell.exe" ../../packaging/desktop/bin/LarkDesktop.exe
  cargo build --release --target "$target" --manifest-path ../lark-native/Cargo.toml
  cp "../lark-native/target/$target/release/lark-native.exe" ../../packaging/desktop/bin/lark-native.exe
  cargo build --release --target "$target" --manifest-path ../lark-git/Cargo.toml
  cp "../lark-git/target/$target/release/lark-git.exe" ../../packaging/desktop/bin/lark-git.exe
)
cp packaging/desktop/bin/LarkDesktop.exe "packaging/desktop/bin/Lark Desktop.exe"
(
  cd packaging/bluetooth
  GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../lark-bluetooth.exe .
)
ls -lh packaging/desktop/bin/LarkDesktop.exe

echo "Building Desktop icon (.ico)..."
python3 - <<'PY'
from pathlib import Path
try:
    from PIL import Image, ImageDraw
except ImportError:
    raise SystemExit("Pillow required to build lark-icon.ico")
src = Path("packaging/desktop/lark-icon.png")
out = Path("packaging/desktop/lark-icon.ico")
if out.is_file():
    # Keep the hand-built multi-size icon; rebuilding from the PNG blurs small sizes.
    print("Keeping", out)
    raise SystemExit(0)
if src.is_file():
    im = Image.open(src).convert("RGBA")
else:
    im = Image.new("RGBA", (256, 256), (27, 25, 22, 255))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((16, 16, 240, 240), radius=48, fill=(27, 25, 22, 255))
    d.arc((40, 60, 216, 220), 200, 340, fill=(227, 164, 90, 255), width=18)
im.save(out, sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Wrote", out)
PY

fetch_cached() {
  os=$1
  arch=$2
  dest="$cache/${os}-${arch}"
  if [ -e "$dest/jdk/bin/java" ] || [ -e "$dest/jdk/bin/java.exe" ]; then
    if [ -e "$dest/jdk/lib/jvm.cfg" ]; then
      echo "Using cached JDK: $dest/jdk"
      return 0
    fi
  fi
  rm -rf "$dest"
  mkdir -p "$dest"
  packaging/fetch-portable-jdk.sh "$os" "$arch" "$dest"
}

# Copy the Linux/Mac lark-git helper to $2 if one is available (built or provided).
cp_unix_git() {
  case "$1" in
    linux) g=${LARK_GIT_LINUX:-packaging/desktop/bin/lark-git-linux} ;;
    mac) g=${LARK_GIT_MAC:-packaging/desktop/bin/lark-git-mac} ;;
    *) return 0 ;;
  esac
  if [ ! -f "$g" ] && [ "$1" = linux ] && [ "$(uname -s)" = Linux ] && command -v cargo >/dev/null 2>&1; then
    if cargo build --locked --release --manifest-path native/lark-git/Cargo.toml >&2; then
      g=native/lark-git/target/release/lark-git
    fi
  fi
  if [ -f "$g" ]; then
    cp "$g" "$2"; chmod 755 "$2"
  elif [ "$1" = mac ]; then
    echo "Note: no Mac lark-git (set LARK_GIT_MAC to the CI artifact); Mac users only get the Git helper if their Mac install zip included it." >&2
  fi
}

stage_desktop() {
  stage=$1
  mkdir -p "$stage/app"
  cp "packaging/desktop/bin/Lark Desktop.exe" "$stage/Lark Desktop.exe"
  cp dist/lark.jar "$stage/app/lark.jar"
  cp packaging/lark-bluetooth.exe "$stage/app/lark-bluetooth.exe"
  cp packaging/desktop/bin/lark-native.exe "$stage/app/lark-native.exe"
  cp packaging/desktop/bin/lark-git.exe "$stage/app/lark-git.exe"
  # 5.0.1: the update feed sends lark-desktop-update.zip to every OS, so the update zip also
  # carries the Linux (and, when built, Mac) Git helper under OS-suffixed names.
  for uos in linux mac; do
    cp_unix_git "$uos" "$stage/app/lark-git-$uos"
  done
  cp packaging/desktop/README-DESKTOP.txt "$stage/README.txt"
  cp packaging/desktop/start-lark-desktop.sh "$stage/start-lark-desktop.sh"
  cp packaging/desktop/start-lark-desktop.sh "$stage/Launch Lark Desktop.command"
  cp packaging/desktop/lark-icon.ico "$stage/app/lark-icon.ico"
  if [ -f packaging/desktop/lark-icon.png ]; then
    cp packaging/desktop/lark-icon.png "$stage/app/lark-icon.png"
  fi
  if [ -f packaging/desktop/lark-icon.rgba ]; then
    cp packaging/desktop/lark-icon.rgba "$stage/app/lark-icon.rgba"
  fi
  if [ -f packaging/desktop/Stamp-LarkAumid.ps1 ]; then
    cp packaging/desktop/Stamp-LarkAumid.ps1 "$stage/app/Stamp-LarkAumid.ps1"
  fi
  if [ -f "packaging/desktop/Install Lark Desktop.ps1" ]; then
    cp "packaging/desktop/Install Lark Desktop.ps1" "$stage/app/Install Lark Desktop.ps1"
  fi
  printf 'desktop\n' > "$stage/app/desktop.marker"
  printf '%s\n' "$github_latest/update.json" > "$stage/app/update-feed.url"
  chmod 755 "$stage/start-lark-desktop.sh" "$stage/Launch Lark Desktop.command"
}

echo "Staging Lark Desktop Windows payload (buried app/ + jdk/)..."
fetch_cached windows x64
payload=$(mktemp -d)
stage_desktop "$payload"
cp -a "$cache/windows-x64/jdk" "$payload/jdk"

rm -f release/lark-desktop-windows.zip
(cd "$payload" && zip -X -r "$root/release/lark-desktop-windows.zip" .)
ls -lh release/lark-desktop-windows.zip

# NSIS Setup wizard — primary Desktop download.
if ! command -v makensis >/dev/null 2>&1; then
  echo "makensis not found — skipping LarkDesktopSetup.exe (install nsis)." >&2
else
  echo "Building LarkDesktopSetup.exe (NSIS wizard)..."
  nsi_dir="packaging/desktop"
  rm -rf "$nsi_dir/payload"
  mkdir -p "$nsi_dir/payload"
  cp -a "$payload"/. "$nsi_dir/payload/"
  makensis \
    -D"LARK_VERSION=$version" \
    -D"LARK_FILE_VERSION=$file_version" \
    -D"LARK_PAYLOAD=payload" \
    -D"LARK_OUT=$root/release/LarkDesktopSetup.exe" \
    "$nsi_dir/lark-desktop.nsi"
  ls -lh release/LarkDesktopSetup.exe
  rm -rf "$nsi_dir/payload"
fi

rm -rf "$payload"

# Include the launcher: the updater stages a running executable as .pending.
stage_u=$(mktemp -d)
stage_desktop "$stage_u"
rm -f release/lark-desktop-update.zip
(cd "$stage_u" && zip -X -r "$root/release/lark-desktop-update.zip" .)
rm -rf "$stage_u"
ls -lh release/lark-desktop-update.zip

# Portable aliases (same Desktop update payload).
cp -f release/lark-desktop-update.zip release/lark-update.zip
cp -f release/lark-desktop-update.zip release/lark.zip

# Mac/Linux Desktop payload zips (exe-less; shell launcher + buried app/jdk).
pack_unix() {
  name=$1
  os=$2
  arch=$3
  echo "Building $name (Desktop unix payload)..."
  fetch_cached "$os" "$arch"
  stage=$(mktemp -d)
  mkdir -p "$stage/app"
  cp dist/lark.jar "$stage/app/lark.jar"
  case "$os" in linux) native=${LARK_NATIVE_LINUX:-} ;; mac) native=${LARK_NATIVE_MAC:-} ;; esac
  if [ -n "$native" ] && [ -f "$native" ]; then
    cp "$native" "$stage/app/lark-native"; chmod 755 "$stage/app/lark-native"
  elif [ "${LARK_REQUIRE_NATIVE:-0}" = 1 ]; then
    echo "Missing native helper for $os/$arch" >&2; exit 1
  fi
  cp_unix_git "$os" "$stage/app/lark-git"
  if [ -f "$stage/app/lark-git" ]; then
    :
  elif [ "${LARK_REQUIRE_NATIVE:-0}" = 1 ]; then
    echo "Missing lark-git helper for $os/$arch (build native/lark-git on that OS or set LARK_GIT_${os})" >&2; exit 1
  else
    echo "Note: no lark-git for $os; that zip's Git panel will explain the helper is missing." >&2
  fi
  cp packaging/desktop/README-DESKTOP.txt "$stage/README.txt"
  cp packaging/desktop/start-lark-desktop.sh "$stage/start-lark-desktop.sh"
  cp packaging/desktop/start-lark-desktop.sh "$stage/Launch Lark Desktop.command"
  printf 'desktop\n' > "$stage/app/desktop.marker"
  printf '%s\n' "$github_latest/update.json" > "$stage/app/update-feed.url"
  chmod 755 "$stage/start-lark-desktop.sh" "$stage/Launch Lark Desktop.command"
  cp -a "$cache/${os}-${arch}/jdk" "$stage/jdk"
  rm -f "release/$name"
  (cd "$stage" && zip -X -r "$root/release/$name" .)
  rm -rf "$stage"
  ls -lh "release/$name"
}

host_arch=$(uname -m)
case "$host_arch" in
  arm64|aarch64) host_arch=aarch64 ;;
  *) host_arch=x64 ;;
esac
pack_unix lark-desktop-mac.zip mac "$host_arch"
pack_unix lark-desktop-linux.zip linux "$host_arch"
cp -f release/lark-desktop-mac.zip release/lark-mac.zip
cp -f release/lark-desktop-linux.zip release/lark-linux.zip
cp -f release/lark-desktop-windows.zip release/lark-windows.zip

if [ -f release/update.json ]; then
  python3 - <<PY
import json, pathlib, hashlib
p = pathlib.Path("release/update.json")
data = json.loads(p.read_text())
base = "$feed_base"
data["version"] = "$version"
data.setdefault("downloads", {})
for k in ("desktop", "desktop-windows", "desktop-mac", "desktop-linux",
          "windows", "mac", "linux", "any"):
    data["downloads"][k] = f"{base}/lark-desktop-update.zip"
data["desktop"] = {
  "windows": f"{base}/LarkDesktopSetup.exe",
  "windows-zip": f"{base}/lark-desktop-windows.zip",
  "mac": f"{base}/lark-desktop-mac.zip",
  "linux": f"{base}/lark-desktop-linux.zip",
}
data.pop("enterprise", None)
data.pop("school", None)
for k in list(data.get("downloads", {})):
    if "enterprise" in k or "school" in k:
        data["downloads"].pop(k, None)
sha = data.setdefault("sha256", {})
def h(path):
    f = pathlib.Path(path)
    return hashlib.sha256(f.read_bytes()).hexdigest() if f.is_file() else ""
hu = h("release/lark-desktop-update.zip")
if hu:
    for k in ("desktop", "desktop-windows", "desktop-mac", "desktop-linux",
              "lark-desktop-update.zip", "lark-update.zip", "any", "windows", "mac", "linux"):
        sha[k] = hu
hs = h("release/LarkDesktopSetup.exe")
if hs:
    sha["LarkDesktopSetup.exe"] = hs
for k in list(sha):
    if "enterprise" in k or "school" in k:
        sha.pop(k, None)
p.write_text(json.dumps(data, indent=2) + "\n")
print("Updated release/update.json with desktop keys")
PY
fi

echo "Lark Desktop packages ready for $version"
echo "Primary: release/LarkDesktopSetup.exe"
echo "Also:    release/lark-desktop-windows.zip (payload)"
echo "Update:  release/lark-desktop-update.zip"
