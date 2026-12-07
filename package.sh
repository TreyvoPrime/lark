#!/usr/bin/env bash
# Pack Lark into one jar. Running it still needs a JDK.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf build
mkdir -p build dist
find src -name '*.java' > build/sources.list
javac --release 17 -encoding UTF-8 -d build @build/sources.list
# Embed portable launchers so an in-app update can refresh Start Lark.bat
# (Windows must not run from the install jar, or the next swap fails with Access denied).
mkdir -p build/lark/launch
cp "packaging/Start Lark.bat" build/lark/launch/StartLark.bat
cp "packaging/Start Lark.vbs" build/lark/launch/StartLark.vbs
cp packaging/finish-update.bat build/lark/launch/finish-update.bat
cp packaging/start-lark.sh build/lark/launch/start-lark.sh
# Desktop launchers — top-level Start + app\ helpers refreshed on update.
cp "packaging/desktop/Start Lark Desktop.bat" build/lark/launch/StartDesktop.bat
cp "packaging/desktop/Start Lark Desktop.vbs" build/lark/launch/StartDesktop.vbs
cp packaging/desktop/start-lark-desktop.sh build/lark/launch/start-lark-desktop.sh
cp "packaging/desktop/Install Lark Desktop.ps1" build/lark/launch/InstallDesktop.ps1
cp "packaging/desktop/Uninstall Lark Desktop.ps1" build/lark/launch/UninstallDesktop.ps1
cp "packaging/desktop/Stamp-LarkAumid.ps1" build/lark/launch/StampLarkAumid.ps1
# Also embed under LaunchDesktop.* so existing installs still refresh launchers.
cp "packaging/desktop/Start Lark Desktop.bat" build/lark/launch/LaunchDesktop.bat
cp "packaging/desktop/Start Lark Desktop.vbs" build/lark/launch/LaunchDesktop.vbs
# Mobile launchers (touch UI edition).
cp "packaging/mobile/Start Lark Mobile.bat" build/lark/launch/StartMobile.bat
cp "packaging/mobile/Start Lark Mobile.vbs" build/lark/launch/StartMobile.vbs
cp packaging/mobile/start-lark-mobile.sh build/lark/launch/start-lark-mobile.sh
# Ensure mobile UI can reuse desktop vendor/fonts if not duplicated.
mkdir -p web-mobile/vendor web-mobile/fonts
if [ ! -e web-mobile/vendor/codemirror ]; then
  cp -a web/vendor/codemirror web-mobile/vendor/codemirror
fi
if [ ! -e web-mobile/fonts/JetBrainsMono-Regular.woff2 ]; then
  cp -a web/fonts/. web-mobile/fonts/ 2>/dev/null || true
fi
jar --create --file dist/lark.jar --main-class lark.Lark -C build . -C . web -C . web-mobile
# Never leave edition markers beside dist/lark.jar — they make portable runs
# mis-detect as Mobile/Desktop (installDir is the jar's parent).
rm -f dist/mobile.marker dist/desktop.marker dist/executable.marker
echo "Wrote dist/lark.jar"
# Rust Git helper (Pull, Changed files, Switch branch). Optional for a jar-only build:
# Lark shows a clear "helper missing" message when it isn't installed.
if [ "${LARK_SKIP_RUST:-0}" != "1" ] && command -v cargo >/dev/null 2>&1; then
  mkdir -p packaging/desktop/bin packaging/executable/bin
  if cargo build --quiet --release --manifest-path native/lark-git/Cargo.toml; then
    host_bin=native/lark-git/target/release/lark-git
    case "$(uname -s)" in
      MINGW*|MSYS*|CYGWIN*) cp native/lark-git/target/release/lark-git.exe packaging/desktop/bin/lark-git.exe ;;
      Darwin) cp "$host_bin" packaging/desktop/bin/lark-git-mac ;;
      *) cp "$host_bin" packaging/desktop/bin/lark-git-linux ;;
    esac
    echo "Built lark-git for $(uname -s)"
  else
    echo "Warning: lark-git did not build; Git panel actions will report the helper as missing." >&2
  fi
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *)
    if (rustup target list --installed 2>/dev/null | grep -q x86_64-pc-windows-gnu) && command -v x86_64-w64-mingw32-gcc >/dev/null 2>&1; then
      cargo build --quiet --release --target x86_64-pc-windows-gnu --manifest-path native/lark-git/Cargo.toml \
        && cp native/lark-git/target/x86_64-pc-windows-gnu/release/lark-git.exe packaging/desktop/bin/lark-git.exe \
        && echo "Built lark-git.exe (Windows, cross-compiled)"
    fi ;;
  esac
  if [ -f packaging/desktop/bin/lark-git.exe ]; then cp packaging/desktop/bin/lark-git.exe packaging/executable/bin/lark-git.exe; fi
fi
echo "Run portable:     java -jar dist/lark.jar"
echo "Run desktop:      java -cp dist/lark.jar lark.Desktop"
echo "Run executable:   java -cp dist/lark.jar lark.Executable"
echo "Run mobile:       java -cp dist/lark.jar lark.Mobile"
