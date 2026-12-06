# Lark 4.9.0

**A lightweight, local-first Java IDE powered by a hybrid Java + Rust native architecture.**

Lark is a free, open-source Java development environment designed to be fast, approachable, and distraction-free—with integrated debugging, Quick Fix code intelligence, Chromatic Studio theming, real-time Lark Share collaboration, and optional cross-device Lark Account synchronization.

## What's New in 4.9.0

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
