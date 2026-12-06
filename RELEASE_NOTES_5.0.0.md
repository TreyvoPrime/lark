# Lark 5.0.0 — The Workspace Update

Lark 5.0 unifies the IDE around a cohesive, refined productivity aesthetic while preserving Lark's local-first architecture, beginner-friendly philosophy, and zero-AI-bloat focus.

## Highlights

- **Lark Design System 2.0 (`web/css/design-system.css`, `web/js/menu-system.js`):** Centralized surface, border, spacing, radius, and typography tokens across all themes (`Lark Dark`, `Lark Light`, `Aurora`, and custom themes) with universal keyboard-navigable single-column menus (`ArrowUp`, `ArrowDown`, `ArrowRight`, `ArrowLeft`, `Home`, `End`, `Escape`).
- **Universal Single-Column Menus:** Replaced legacy 2-column `.menu-panel-grid` popovers and the oversized Code Blocks dropdown across **Project**, **File**, **Tools**, **Layout** (with visual `Essential` / `Developer` mode cards), and **Code** (with context-aware disabled states and collapsible submenus).
- **Dedicated Drag-and-Drop Lark Blocks Sidebar (`web/js/blocks-panel.js`):** Moved Java Code Blocks into a dedicated `#activity-rail` sidebar panel (`Alt+5`) with live search, Favorites, Recently Used, conceptual categories, descriptions, and direct `assist.js` drag-and-drop placement with atomic undo and automatic imports.
- **Lark Home (`web/js/home.js`):** Replaced the static `Lark 4.0` welcome view with a dynamic workspace launcher featuring the installed version (`5.0.0`), Continue Working card, Quick Start actions, searchable/pinnable/deduplicated Recent Projects (`Reveal in Explorer`, `Remove`), What's New, dismissible Discover Lark pills, optional Account chip, and startup workspace restore toggle.
- **Lark Share Collaboration Hub (`web/js/share.js`):** Modernized the disconnected hub view with primary **Host Session** and **Join Session** cards alongside Nearby Sessions, Friends, Connection, and Diagnostics.
- **Native Desktop Shell (`native/lark-desktop-shell`, `tao` + `wry`):** Upgraded to `5.0.0`, preserving dedicated WebView2 desktop windowing, loopback-bound authenticated backend lifecycle, and full Rust-powered account/workspace services.
