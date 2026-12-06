# Lark 4.9.1 Release Notes

Lark **4.9.1** is a critical stability, authentication, native desktop shell, and desktop polish update.

## Summary of Fixes & Improvements

### 1. Rust Native Desktop Shell (`native/lark-desktop-shell`)
- **Confirmed Root Cause:** `AppWindow.openWithRetry()` launched `msedge.exe --app=...` and silently fell back to `openDefaultBrowser(url)` (regular Edge/Chrome tabs with an address bar) whenever Edge profile locks or slow initial UI check-ins occurred.
- **Implemented Solution:** Built `lark-desktop-shell` using Rust (`tao 0.38` + `wry 0.58`) embedding WebView2 on Windows (with WKWebView/WebKitGTK support for macOS/Linux), Win32 DWM theme-synced titlebars, `TreyvoPrime.Lark.Desktop` AUMID, single-instance focus mutex, Win32 Job Object backend cleanup, persistent `window-state.json`, and dedicated `%LOCALAPPDATA%\Lark\webview2` profile storage. Silent browser fallback is disabled; missing WebView2 or backend failures display an actionable native recovery dialog.

### 2. Non-Blocking Browser PKCE OAuth & Account Creation
- **Confirmed Root Cause:** Missing `POST /v1/auth/oauth/authorize` and `/v1/auth/oauth/token` handlers in server backends, a synchronous blocking `oauth_wait_loopback` call that stalled the single-threaded `lark-native serve` RPC bridge for 120 seconds, lack of `/health` preflight checks before launching the browser, and unreachable default `api.lark.rocks` DNS returning opaque curl errors.
- **Implemented Solution:** Implemented async `oauth_start` / `oauth_poll` / `oauth_cancel` with `/health` preflight, complete OAuth authorize/token endpoints in both `server/lark-account-server` and `server/lark-account-dev-server.cjs`, local input validation, friendly curl error mapping, and configurable Account Server URL in Settings → Account & Sync.

### 3. Settings & Close Persistence
- **Implemented Solution:** Added `beforeunload` `keepalive` settings flush in `web/js/app.js`, fixed WebView2 user-data directory, and wired `window.LarkDesktopHost.onCloseRequested` to prompt on unsaved files and flush pending settings before shutdown.

### 4. Editor Tab Bar Scrollbar & Terminal Fullscreen Fix
- **Terminal Fullscreen Lock:** Fixed `setConsoleOpen(false)`, `openPath()`, and `openSettingsTab()` so closing or navigating while `.console-fullscreen` is active always clears `#center.console-fullscreen` and restores `#editor-pane`.
- **Tab Bar Overflow:** Updated `#tabs` in `web/css/ide-polish.css` and `renderTabs()` in `web/js/app.js` with a slim 5px scrollbar below tabs, `min-height: 36px`, `flex: 0 0 auto`, full-path tooltips, mouse-wheel horizontal scrolling, and `scrollIntoView`.

### 5. Desktop Experience & Diagnostics Export
- Disabled browser drag-drop URL navigation, non-editor context menus, accidental `Ctrl+R` reloads, and browser history back/forward gestures inside the native shell.
- Added `/api/diagnostics/export` in `Server.java` and `Export Diagnostics` in Settings → Advanced.
- Updated `packaging/make-desktop.sh` and `packaging/desktop/lark-desktop.nsi` to package `lark-desktop-shell.exe` as `Lark Desktop.exe` and verify WebView2 Runtime on install.
