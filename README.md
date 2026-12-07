# Lark 5.0.1

**A lightweight, local-first Java IDE powered by a hybrid Java + Rust native architecture.**

Lark is a free, open-source Java development environment designed to be fast, approachable, and distraction-free—with integrated debugging, Quick Fix code intelligence, Chromatic Studio theming, drag-and-drop Lark Blocks, real-time Lark Share collaboration, optional cross-device Lark Account synchronization, and a dedicated Rust Tao + Wry native desktop shell.

## What's New in 5.0.1

- **Pull** next to Push: fast-forward only, with clear messages for diverged branches, uncommitted changes, offline and expired sign-in. Powered by the new Rust `lark-git` helper.
- **Changed files** panel with Modified/New/Deleted/Renamed labels, inline or side-by-side diffs, per-file staging and commits.
- **Switch branch** dropdown with local and GitHub branches and a **New branch** button.
- Five new colourful themes: **Flamingo**, **Kingfisher**, **Toucan**, **Peacock** and **Cockatiel**.
- **Lark Account = Sign in with GitHub**, with settings backup to a secret `lark-settings.json` gist (themes and editor preferences only) and friends by GitHub username.
- Fixed: Home › Clone Repository… now works every time, and Lark finds Edge, Chrome, Brave, Chromium or Vivaldi in many more places before falling back to a browser tab.

See [RELEASE_NOTES_5.0.1.md](RELEASE_NOTES_5.0.1.md).

## What's New in 5.0.0

- **Lark Design System 2.0 (`web/css/design-system.css`, `web/js/menu-system.js`):** Centralized neutral surface, spacing, radius, border, and typography tokens across all themes with universal single-column keyboard-navigable menus (`ArrowUp`, `ArrowDown`, `ArrowRight`, `ArrowLeft`, `Home`, `End`, `Escape`).
- **Universal Single-Column Menus:** Replaced legacy 2-column `.menu-panel-grid` popovers and the oversized Code Blocks dropdown across **Project**, **File**, **Tools**, **Layout** (with `Essential` / `Developer` mode cards), and **Code** (with context-aware disabled states and collapsible submenus).
- **Dedicated Drag-and-Drop Lark Blocks Sidebar (`web/js/blocks-panel.js`):** Moved Java Code Blocks into a dedicated `#activity-rail` sidebar panel (`Alt+5`) with live search, Favorites, Recently Used, conceptual categories, descriptions, and direct `assist.js` drag-and-drop placement with atomic undo and automatic imports.
- **Lark Home (`web/js/home.js`):** Replaced the static `Lark 4.0` welcome screen with a dynamic workspace launcher featuring the installed version (`5.0.0`), Continue Working card, Quick Start actions, searchable/pinnable/deduplicated Recent Projects, What's New, dismissible Discover Lark pills, optional Account chip, and startup workspace restore toggle.
- **Lark Share Collaboration Hub (`web/js/share.js`):** Modernized the disconnected hub view with primary **Host Session** and **Join Session** cards alongside Nearby Sessions, Friends, Connection, and Diagnostics.

## Previous 4.9.1 Highlights

- **Rust Native Desktop Shell (`native/lark-desktop-shell`):** Embedded WebView2/WKWebView/WebKitGTK application window via `tao` + `wry`, replacing browser `--app` launches with Win32 AUMID identity, single-instance guard, DWM dark/light titlebar theming, Win32 Job Object backend process lifecycle ownership, persistent window bounds (`window-state.json`), and actionable WebView2/backend recovery dialogs.
- **Browser PKCE Sign-In & Account Creation Reliability:** Added non-blocking OAuth loopback polling (`account.oauthStart` / `account.oauthPoll` / `account.oauthCancel`), preflight `/health` check before opening the browser, complete `GET/POST /v1/auth/oauth/authorize` + `POST /v1/auth/oauth/token` handlers in both `lark-account-server` and `lark-account-dev-server.cjs`, friendly network/TLS/validation diagnostics, and configurable Account Server URL.
- **Settings & Layout Persistence:** Added synchronous `beforeunload` keepalive settings flushing, unsaved-file close confirmation via `LarkDesktopHost`, and fixed WebView2 user-data directory (`%LOCALAPPDATA%\Lark\webview2`).
- **Tab Bar Overflow & Terminal Fullscreen Fixes:** Dedicated slim bottom scrollbar space with mouse-wheel horizontal scrolling and active tab auto-scroll, plus clearing `.console-fullscreen` whenever closing the terminal or opening any file.
- **Diagnostics Export & Installer Updates:** Added `/api/diagnostics/export` + `Export Diagnostics` in Advanced Settings and WebView2 Runtime detection in `lark-desktop.nsi`.

## Previous 4.9.0 Highlights

- **Lark Account & Lark Sync (Optional, Rust-First):** Synchronize themes, custom Chromatic palettes, fonts, keyboard shortcuts, and editor preferences across devices using OS-native credential storage (Windows Credential Manager, macOS Keychain, Linux Secret Service), RFC 7636 PKCE sign-in, offline-first queuing, automatic local backups, and 3-way conflict resolution.
- **Lark Friends & Share Integration:** Add friends by `@username`, share optional online presence, send direct Lark Share invitations without room codes, and manage incoming/outgoing requests, blocking, and privacy controls.
- **Integrated Settings Workspace:** Full-tab, registry-driven Preferences workspace (`Ctrl+,`) with instant fuzzy search, 11 organized categories, and flat theme-aware controls.
- **Chromatic Studio & Curated Themes:** Built-in theme customizer with live syntax preview, accent presets, and 8 curated themes.
- **Quick Fix All & Code Intelligence:** Transactional multi-file/batch Quick Fix application (`Select all`, `Safe only`, `Clear`) alongside Smart Explain and inline diagnostics.
- **Auto Build & Hardened Local API:** Streamlined build experience, resilient request retries (`LarkNet`), and streamlined GitHub OAuth sign-in.

## Architecture & Repository Structure

Lark combines a portable Java backend, a persistent Rust native engine (`lark-native`), a lightweight web/desktop UI, and an optional Rust Account Server:

- `src/lark/` — Core Java IDE server, JDK compilation/runner, JDI debugger, code intelligence, GitHub integration, and Lark Share transport/relay.
- `native/lark-native/` — Persistent Rust native subsystem (`serve` JSON-lines RPC):
  - `crates/account/` — Lark Account, Sync schema/merge, OS credential store, PKCE OAuth, and Friends client.
  - `crates/smartbuild/` — Incremental Java project builder & dependency graph.
  - `crates/chromatic/` — Incremental syntax tokenization & theme validation.
  - `src/` — File search, keybindings validation, authoritative settings registry, workspace persistence, and PTY terminal.
- `server/lark-account-server/` — Production Rust + Axum + PostgreSQL backend for Lark Account, Sync, and Friends (with `migrations/001_initial.sql`).
- `web/` — Desktop & Web IDE frontend (CodeMirror, Settings Workspace, Chromatic Studio, Lark Share, Account & Friends UI).
- `relay/` — Ephemeral HTTPS message relay for remote Lark Share sessions.

## Get Lark

- **Desktop:** Visit [lark.rocks](https://lark.rocks/) or [GitHub Releases](https://github.com/TreyvoPrime/lark/releases) for Windows, macOS, and Linux builds.
- **Web Preview:** Try Lark in your browser at [web.lark.rocks](https://web.lark.rocks/).

## License

Lark is available under the [MIT License](LICENSE).
