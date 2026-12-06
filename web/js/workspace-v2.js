/* Lark IDE Workspace V2: Activity Rail, Modes, Sidebar Search, Breadcrumbs, Palette, Searchable Settings & Keybindings */
(function (root) {
  "use strict";

  const MODE_META = {
    essential: { label: "Essential", title: "Essential mode: clean UI for beginners" },
    developer: { label: "Developer", title: "Developer mode: full workspace controls" },
    focus: { label: "Focus", title: "Focus mode: distractions hidden (Alt+Z)" }
  };

  const ICONS = {
    play: '<svg viewBox="0 0 16 16" aria-hidden="true"><polygon points="5,3 13,8 5,13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    folder: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h4l1.5 1.5H14v7H2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    file: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5l3 3v8H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    terminal: '<svg viewBox="0 0 16 16" aria-hidden="true"><polyline points="3,5 7,8 3,11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="8.5" y1="11" x2="13" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    bulb: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5a3.5 3.5 0 0 0-2 6.4v1.6h4V8.9A3.5 3.5 0 0 0 8 2.5zM6.5 12.5h3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    theme: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="6.2" cy="6.5" r=".8" fill="currentColor"/><circle cx="9.8" cy="6.5" r=".8" fill="currentColor"/><circle cx="6.8" cy="10" r=".8" fill="currentColor"/></svg>',
    share: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="11.5" cy="4" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="4.5" cy="8" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="11.5" cy="12" r="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><line x1="6.1" y1="7.1" x2="9.9" y2="4.9" stroke="currentColor" stroke-width="1.3"/><line x1="6.1" y1="8.9" x2="9.9" y2="11.1" stroke="currentColor" stroke-width="1.3"/></svg>',
    code: '<svg viewBox="0 0 16 16" aria-hidden="true"><polyline points="5.5,4.5 2.5,8 5.5,11.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><polyline points="10.5,4.5 13.5,8 10.5,11.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gear: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.5v1.6M8 11.9v1.6M2.5 8h1.6M11.9 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M11.9 4.1l-1.1 1.1M5.2 10.8l-1.1 1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    settings: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.5v1.6M8 11.9v1.6M2.5 8h1.6M11.9 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M11.9 4.1l-1.1 1.1M5.2 10.8l-1.1 1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };

  function $(id) {
    return typeof document !== "undefined" ? document.getElementById(id) : null;
  }

  function createWorkspaceController(hostApi) {
    const host = hostApi || {};
    let wsState = {
      schemaVersion: 2,
      workspaceMode: "developer",
      activeActivity: "explorer",
      sidebarCollapsed: false,
      sidebarWidth: 260,
      bottomOpen: false,
      bottomTab: "output",
      bottomHeight: 200,
      splitOpen: false,
      splitRatio: 0.5,
      pinnedCommands: [],
      keybindings: {}
    };
    let saveTimer = null;
    let recordingCmdId = null;
    let shortcutQuery = "";
    let initialized = false;
    let searchTimer = null;

    function api(method, url, body) {
      if (typeof host.api === "function") return host.api(method, url, body);
      const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
      return netFetch(url, {
        method,
        headers: { "Content-Type": "application/json", "X-Lark": "1" },
        body: body !== undefined ? JSON.stringify(body) : undefined
      }).then((r) => r.json().catch(() => ({ ok: false, error: "Invalid server response." })));
    }

    function persistSoon() {
      try {
        localStorage.setItem("lark-workspace-v2", JSON.stringify(wsState));
      } catch (_) {}
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        api("PUT", "/api/workspace", wsState).catch(() => {});
      }, 280);
    }

    function applyMode(mode, save = true) {
      const clean = MODE_META[mode] ? mode : "developer";
      const prev = wsState.workspaceMode;
      wsState.workspaceMode = clean;
      if (typeof document !== "undefined") {
        document.body.classList.remove("workspace-essential", "workspace-developer", "workspace-focus");
        document.body.classList.add("workspace-" + clean);
        const pill = $("status-mode-pill");
        if (pill) {
          pill.textContent = MODE_META[clean].label;
          pill.title = MODE_META[clean].title + " — click to switch";
        }
        const focusExit = $("focus-exit-pill");
        if (focusExit) focusExit.hidden = clean !== "focus";
        document.querySelectorAll("[data-ws-mode]").forEach((btn) => {
          btn.setAttribute("aria-pressed", String(btn.dataset.wsMode === clean));
          btn.classList.toggle("is-active", btn.dataset.wsMode === clean);
        });
        if (typeof host.onWorkspaceModeChange === "function") host.onWorkspaceModeChange(clean);
        if (clean === "focus" && prev !== "focus") {
          setSidebarCollapsed(true, false);
          if (typeof host.setConsoleOpen === "function") host.setConsoleOpen(false);
        } else if (prev === "focus" && clean !== "focus") {
          setSidebarCollapsed(false, false);
        }
        if (typeof host.refreshEditors === "function") host.refreshEditors();
      }
      if (save) persistSoon();
    }

    function setSidebarCollapsed(collapsed, save = true) {
      wsState.sidebarCollapsed = !!collapsed;
      const shell = $("shell");
      const files = $("files");
      if (shell) shell.classList.toggle("files-collapsed", wsState.sidebarCollapsed);
      if (files && window.innerWidth <= 760) {
        files.classList.toggle("open", !wsState.sidebarCollapsed);
      }
      syncRailButtons();
      if (typeof host.refreshEditors === "function") host.refreshEditors();
      if (save) persistSoon();
    }

    function syncRailButtons() {
      const collapsed = $("shell") ? $("shell").classList.contains("files-collapsed") : wsState.sidebarCollapsed;
      document.querySelectorAll("#activity-rail .rail-btn[data-activity]").forEach((btn) => {
        const isCurrent = !collapsed && btn.dataset.activity === wsState.activeActivity;
        btn.classList.toggle("is-active", isCurrent);
        btn.setAttribute("aria-selected", String(isCurrent));
      });
    }

    function setActivity(activity, toggleIfActive = false) {
      const valid = ["explorer", "search", "bookmarks", "outline"].includes(activity) ? activity : "explorer";
      const shell = $("shell");
      const currentlyCollapsed = shell ? shell.classList.contains("files-collapsed") : wsState.sidebarCollapsed;

      if (toggleIfActive && !currentlyCollapsed && wsState.activeActivity === valid) {
        setSidebarCollapsed(true, true);
        return;
      }

      wsState.activeActivity = valid;
      const files = $("files");
      if (files) files.dataset.activeView = valid;
      if (currentlyCollapsed) {
        setSidebarCollapsed(false, false);
      }
      syncRailButtons();

      // Ensure inner containers are not left hidden by legacy collapse states
      if (valid === "bookmarks" && $("bookmark-panel")) $("bookmark-panel").hidden = false;
      if (valid === "outline" && $("structure")) $("structure").hidden = false;
      if (valid === "search") {
        setTimeout(() => {
          const inp = $("sidebar-search-input");
          if (inp) {
            inp.focus();
            inp.select();
          }
        }, 20);
      }
      persistSoon();
    }

    function toggleActivity(activity) {
      setActivity(activity, true);
    }

    function renderPinnedTools() {
      const container = $("pinned-tools");
      if (!container || !root.LarkCommands) return;
      container.replaceChildren();
      (wsState.pinnedCommands || []).slice(0, 4).forEach((cmdId) => {
        const item = root.LarkCommands.all().find((c) => c.id === cmdId);
        if (!item) return;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pinned-cmd-btn";
        btn.textContent = item.title.replace(/^Open\s+/i, "").replace(/\s+helper$/i, "");
        btn.title = root.LarkCommands.getTooltip(cmdId);
        btn.dataset.cmd = cmdId;
        btn.addEventListener("click", () => root.LarkCommands.execute(cmdId));
        container.appendChild(btn);
      });
    }

    function syncCommandTooltips() {
      if (!root.LarkCommands) return;
      document.querySelectorAll("[data-cmd], [data-shortcut-id]").forEach((el) => {
        const id = el.dataset.cmd || el.dataset.shortcutId;
        if (!id) return;
        const tip = root.LarkCommands.getTooltip(id);
        if (tip) el.title = tip;
        const kbdEl = el.querySelector(".menu-kbd");
        if (kbdEl) kbdEl.textContent = root.LarkCommands.getShortcut(id) || "";
      });
      renderPinnedTools();
    }

    async function runSidebarSearch(query) {
      const q = String(query || "").trim();
      const box = $("sidebar-search-results");
      const meta = $("sidebar-search-meta");
      if (!box) return;
      box.replaceChildren();
      if (!q) {
        if (meta) meta.textContent = "Search across project files";
        const hint = document.createElement("p");
        hint.className = "path-note";
        hint.textContent = "Type to find symbols, errors, or text across files.";
        box.appendChild(hint);
        return;
      }

      const cs = !!($("sidebar-search-case") && $("sidebar-search-case").checked);
      const t0 = performance.now();
      let hits = [];
      let engineLabel = "JS";
      const project = typeof host.getProject === "function" ? host.getProject() : null;
      if (project && project.id) {
        try {
          const res = await api("POST", "/api/rust/search", {
            project: project.id,
            query: q,
            caseSensitive: cs
          });
          if (res && res.ok && res.result && Array.isArray(res.result.matches)) {
            hits = res.result.matches.map((m) => ({
              path: m.path,
              line: Number(m.line) || 1,
              column: Number(m.column) || 1,
              preview: m.preview || ""
            }));
            engineLabel = "Lark";
          }
        } catch (_) {}
      }

      // Overlay unsaved dirty file matches if Rust backend isn't matched or offline
      const files = typeof host.getFiles === "function" ? host.getFiles() : [];
      if (!hits.length && files.length) {
        const cmpQ = cs ? q : q.toLowerCase();
        for (const f of files) {
          if (!f || f.binary) continue;
          const lines = String(f.content || "").split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const hay = cs ? lines[i] : lines[i].toLowerCase();
            const idx = hay.indexOf(cmpQ);
            if (idx >= 0) {
              hits.push({ path: f.path, line: i + 1, column: idx + 1, preview: lines[i].trim() });
              if (hits.length >= 200) break;
            }
          }
          if (hits.length >= 200) break;
        }
      }

      const elapsed = Math.max(0.1, performance.now() - t0).toFixed(1);
      if (meta) {
        meta.textContent = `${hits.length} match${hits.length === 1 ? "" : "es"} · ${engineLabel} (${elapsed}ms)`;
      }

      if (!hits.length) {
        const empty = document.createElement("p");
        empty.className = "path-note";
        empty.textContent = "No matching lines.";
        box.appendChild(empty);
        return;
      }

      hits.slice(0, 120).forEach((hit) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sidebar-search-hit";
        const top = document.createElement("div");
        top.className = "sidebar-search-hit-top";
        const pathSpan = document.createElement("span");
        pathSpan.textContent = hit.path;
        const lineSpan = document.createElement("span");
        lineSpan.textContent = ":" + hit.line;
        top.append(pathSpan, lineSpan);
        const codeSpan = document.createElement("div");
        codeSpan.className = "sidebar-search-hit-code";
        codeSpan.textContent = hit.preview;
        btn.append(top, codeSpan);
        btn.addEventListener("click", () => {
          if (typeof host.jumpTo === "function") host.jumpTo(hit.path, hit.line, hit.column || 1);
        });
        box.appendChild(btn);
      });
    }

    function renderBreadcrumbs(filePath, symbolName) {
      const el = $("editor-breadcrumbs");
      if (!el) return;
      const enabled = typeof host.areBreadcrumbsEnabled === "function" ? host.areBreadcrumbsEnabled() : true;
      if (!enabled || !filePath || filePath === "lark://settings" || ($("welcome") && !$("welcome").hidden)) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.replaceChildren();

      const project = typeof host.getProject === "function" ? host.getProject() : null;
      const parts = [];
      if (project && project.name) parts.push({ label: project.name, act: () => setActivity("explorer") });
      const segments = String(filePath).split("/").filter(Boolean);
      segments.forEach((seg, idx) => {
        const isLast = idx === segments.length - 1;
        parts.push({
          label: seg,
          current: isLast && !symbolName,
          act: () => setActivity(isLast ? "outline" : "explorer")
        });
      });
      if (symbolName) {
        parts.push({
          label: symbolName,
          current: true,
          act: () => setActivity("outline")
        });
      }

      parts.forEach((p, idx) => {
        if (idx > 0) {
          const sep = document.createElement("span");
          sep.className = "crumb-sep";
          sep.textContent = "›";
          el.appendChild(sep);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "crumb-btn" + (p.current ? " is-current" : "");
        btn.textContent = p.label;
        btn.addEventListener("click", p.act);
        el.appendChild(btn);
      });
    }

    function buildPaletteRows(mode, query) {
      const q = String(query || "").trim();
      if (mode === "commands" || q.startsWith(">")) {
        const cleanQ = q.startsWith(">") ? q.slice(1).trim() : q;
        const cmds = root.LarkCommands ? root.LarkCommands.search(cleanQ) : [];
        return {
          section: cleanQ ? `Commands (${cmds.length})` : "Suggested Commands",
          rows: cmds.slice(0, 40).map((c) => ({
            kind: "command",
            icon: c.icon || "code",
            label: c.title,
            meta: cleanQ ? c.category : "",
            shortcut: c.shortcut,
            disabled: !c.available,
            action: () => {
              if (!c.available) {
                if (typeof host.toast === "function") host.toast(c.disabledReason || "Unavailable right now.");
                return;
              }
              root.LarkCommands.execute(c.id);
            }
          }))
        };
      }
      if (q.startsWith("@") && typeof host.getOutlineItems === "function") {
        const cleanQ = q.slice(1).trim().toLowerCase();
        const syms = (host.getOutlineItems() || []).filter((s) =>
          !cleanQ || (s.name || "").toLowerCase().includes(cleanQ)
        );
        return {
          section: `Symbols in current file (${syms.length})`,
          rows: syms.slice(0, 40).map((s) => ({
            kind: s.kind || "symbol",
            icon: "code",
            label: s.name,
            meta: "Line " + s.line,
            path: typeof host.getActivePath === "function" ? host.getActivePath() : "",
            line: s.line
          }))
        };
      }
      if (typeof host.legacyPaletteEntries === "function") {
        const raw = host.legacyPaletteEntries(q, true);
        return {
          section: q ? `Files & Symbols (${raw.length})` : "Recent & Project Files",
          rows: raw
        };
      }
      return { section: "Items", rows: [] };
    }

    function openSettingsModal(initialCategory) {
      if (typeof host.closePopovers === "function") host.closePopovers();
      if (typeof host.openSettingsTab === "function") {
        host.openSettingsTab({ category: initialCategory, focusSearch: true });
      }
    }

    function closeSettingsModal() {
      recordingCmdId = null;
      recordingCallback = null;
      if (typeof host.closeSettingsTab === "function") {
        host.closeSettingsTab();
      }
    }

    function isSettingsOpen() {
      return typeof host.isSettingsTabActive === "function" ? !!host.isSettingsTabActive() : false;
    }

    let recordingCallback = null;

    function toggleRecordShortcut(cmdId, cb) {
      if (recordingCmdId === cmdId) {
        recordingCmdId = null;
        recordingCallback = null;
        return false;
      }
      recordingCmdId = cmdId;
      recordingCallback = typeof cb === "function" ? cb : null;
      return true;
    }

    function resetShortcut(cmdId) {
      if (!root.LarkCommands) return;
      root.LarkCommands.resetBinding(cmdId);
      wsState.keybindings = root.LarkCommands.exportBindings();
      persistSoon();
    }

    function resetAllShortcuts() {
      if (!root.LarkCommands) return;
      root.LarkCommands.resetAllBindings();
      wsState.keybindings = {};
      persistSoon();
    }

    async function applyCustomBinding(cmdId, chord, feedbackCb) {
      const cb = typeof feedbackCb === "function" ? feedbackCb : recordingCallback;
      const wasmVal = root.LarkSearch && typeof root.LarkSearch.validateShortcut === "function"
        ? root.LarkSearch.validateShortcut(chord)
        : null;
      if (wasmVal === false) {
        if (cb) cb("Rejected by 2-key policy: shortcuts may combine at most 2 keys.", "error");
        return false;
      }

      const res = root.LarkCommands.setBinding(cmdId, chord);
      if (!res.ok) {
        if (cb) cb(res.reason || "Invalid shortcut (2-key maximum).", "error");
        return false;
      }
      recordingCmdId = null;
      recordingCallback = null;
      wsState.keybindings = root.LarkCommands.exportBindings();
      persistSoon();

      // Cross-check full table via Rust IPC service
      try {
        const entries = root.LarkCommands.all()
          .filter((c) => !c.native && c.shortcut)
          .map((c) => ({ id: c.id, context: c.context, shortcut: c.shortcut }));
        await api("POST", "/api/commands/validate", { entries });
      } catch (_) {}

      let msg = res.normalized ? `Assigned "${res.normalized}".` : "Cleared shortcut.";
      let kind = "";
      if (res.conflicts && res.conflicts.length) {
        const names = res.conflicts.map((c) => `${c.title} (${c.context})`).join(", ");
        msg = `Saved "${res.normalized}". Note: conflicts with ${names}.`;
        kind = "warn";
      } else if (res.browserReserved) {
        msg = `Saved "${res.normalized}". Note: standard browsers may reserve this shortcut outside Desktop mode.`;
        kind = "warn";
      }
      if (cb) cb(msg, kind);
      return true;
    }

    function handleShortcutRecordingKey(event) {
      if (!recordingCmdId) return false;
      event.preventDefault();
      event.stopPropagation();
      const cb = recordingCallback;
      if (event.key === "Escape") {
        recordingCmdId = null;
        recordingCallback = null;
        if (cb) cb("", "");
        return true;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        applyCustomBinding(recordingCmdId, "", cb);
        return true;
      }
      const chord = root.LarkCommands.eventToShortcut(event);
      if (!chord) return true; // Ignore lone modifier press
      applyCustomBinding(recordingCmdId, chord, cb);
      return true;
    }

    function openTabContextMenu(tabPath, x, y) {
      const menu = $("tab-context");
      if (!menu) return;
      menu.dataset.tabPath = tabPath;
      menu.hidden = false;
      const maxX = Math.max(8, window.innerWidth - (menu.offsetWidth || 180) - 8);
      const maxY = Math.max(8, window.innerHeight - (menu.offsetHeight || 200) - 8);
      menu.style.left = Math.min(x, maxX) + "px";
      menu.style.top = Math.min(y, maxY) + "px";
    }

    function closeTabContextMenu() {
      const menu = $("tab-context");
      if (menu) menu.hidden = true;
    }

    async function init() {
      if (initialized) return;
      initialized = true;

      // Load saved workspace layout from Rust-backed endpoint (or localStorage fallback)
      try {
        const localRaw = localStorage.getItem("lark-workspace-v2");
        if (localRaw) Object.assign(wsState, JSON.parse(localRaw));
      } catch (_) {}
      try {
        const res = await api("GET", "/api/workspace");
        if (res && res.ok && res.state) {
          Object.assign(wsState, res.state);
        }
      } catch (_) {}

      if (root.LarkCommands && wsState.keybindings) {
        root.LarkCommands.loadUserBindings(wsState.keybindings);
        root.LarkCommands.onChange(syncCommandTooltips);
      }

      // Bind Left Activity Rail
      document.querySelectorAll("#activity-rail .rail-btn[data-activity]").forEach((btn) => {
        btn.addEventListener("click", () => toggleActivity(btn.dataset.activity));
      });
      if ($("rail-palette")) $("rail-palette").addEventListener("click", () => root.LarkCommands && root.LarkCommands.execute("workbench.commandPalette"));
      if ($("rail-shortcuts")) $("rail-shortcuts").addEventListener("click", () => openSettingsModal("shortcuts"));
      if ($("rail-settings")) $("rail-settings").addEventListener("click", () => openSettingsModal());

      // Sidebar search listeners
      if ($("sidebar-search-input")) {
        $("sidebar-search-input").addEventListener("input", () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => runSidebarSearch($("sidebar-search-input").value), 120);
        });
      }
      if ($("sidebar-search-case")) {
        $("sidebar-search-case").addEventListener("change", () => {
          if ($("sidebar-search-input")) runSidebarSearch($("sidebar-search-input").value);
        });
      }

      // Top bar File / Layout / Focus / Status Mode listeners
      if ($("file-menu-btn") && typeof host.togglePopover === "function") {
        $("file-menu-btn").addEventListener("click", (e) => host.togglePopover(e.currentTarget));
      }
      if ($("layout-btn") && typeof host.togglePopover === "function") {
        $("layout-btn").addEventListener("click", (e) => host.togglePopover(e.currentTarget));
      }
      if ($("menu-extras") && typeof host.closePopovers === "function") {
        $("menu-extras").addEventListener("click", (e) => {
          const btn = e.target.closest("button");
          if (btn && !btn.hasAttribute("data-submenu-toggle")) host.closePopovers();
        });
      }
      if (root.LarkMenuSystem && typeof root.LarkMenuSystem.setupMenu === "function") {
        ["menu-project", "menu-file", "menu-extras", "menu-layout", "menu-assist"].forEach((id) => {
          const el = $(id);
          if (el) {
            root.LarkMenuSystem.setupMenu(el, {
              onClose: () => {
                if (typeof host.closePopovers === "function") host.closePopovers();
              },
            });
          }
        });
      }
      if ($("focus-exit-pill")) {
        $("focus-exit-pill").addEventListener("click", () => applyMode("developer", true));
      }
      if ($("status-mode-pill")) {
        $("status-mode-pill").addEventListener("click", () => {
          const order = ["developer", "essential", "focus"];
          const next = order[(order.indexOf(wsState.workspaceMode) + 1) % order.length];
          applyMode(next, true);
        });
      }
      if ($("status-problems-btn")) {
        $("status-problems-btn").addEventListener("click", () => {
          if (typeof host.showConsoleTab === "function") host.showConsoleTab("problems");
          if (typeof host.setConsoleOpen === "function") host.setConsoleOpen(true);
        });
      }

      // Generic [data-cmd] menu / toolbar delegation
      document.addEventListener("click", (event) => {
        const cmdBtn = event.target.closest("[data-cmd]");
        if (cmdBtn && !cmdBtn.closest(".sv-shortcuts-table")) {
          const id = cmdBtn.dataset.cmd;
          if (typeof host.closePopovers === "function") host.closePopovers();
          if (root.LarkCommands) root.LarkCommands.execute(id);
          return;
        }
        const modeBtn = event.target.closest("[data-ws-mode]");
        if (modeBtn) {
          if (typeof host.closePopovers === "function") host.closePopovers();
          applyMode(modeBtn.dataset.wsMode, true);
        }
      });

      // Tab context menu
      if ($("tab-context")) {
        document.addEventListener("pointerdown", (e) => {
          if (!e.target.closest("#tab-context")) closeTabContextMenu();
        });
        $("tab-context").addEventListener("click", (event) => {
          const btn = event.target.closest("[data-tab-act]");
          const act = btn && btn.dataset.tabAct;
          const path = $("tab-context").dataset.tabPath;
          closeTabContextMenu();
          if (!act || !path) return;
          if (typeof host.onTabAction === "function") host.onTabAction(act, path);
        });
      }

      // Settings workspace tab trigger
      if ($("settings")) {
        $("settings").addEventListener("click", () => {
          if (typeof host.openSettingsTab === "function") {
            host.openSettingsTab({ focusSearch: false });
          }
        });
      }
      if ($("layout-reset-btn")) {
        $("layout-reset-btn").addEventListener("click", () => {
          applyMode("developer", false);
          setActivity("explorer");
          setSidebarCollapsed(false, false);
          if (typeof host.resetPanels === "function") host.resetPanels();
          persistSoon();
        });
      }

      // Capture live shortcut recording in capture phase before dispatchKeyEvent
      window.addEventListener("keydown", (event) => {
        if (recordingCmdId) handleShortcutRecordingKey(event);
      }, true);

      applyMode(wsState.workspaceMode, false);
      setActivity(wsState.activeActivity || "explorer", false);
      if (wsState.sidebarCollapsed) setSidebarCollapsed(true, false);
      syncCommandTooltips();
    }

    return {
      init,
      applyMode,
      setActivity,
      toggleActivity,
      setSidebarCollapsed,
      syncRailButtons,
      renderBreadcrumbs,
      buildPaletteRows,
      openSettingsModal,
      closeSettingsModal,
      isSettingsOpen,
      toggleRecordShortcut,
      setCustomShortcut: applyCustomBinding,
      resetShortcut,
      resetAllShortcuts,
      getRecordingCmdId: () => recordingCmdId,
      persistShortcuts: persistSoon,
      exportBindings: () => (root.LarkCommands ? root.LarkCommands.exportBindings() : {}),
      openTabContextMenu,
      closeTabContextMenu,
      syncCommandTooltips,
      runSidebarSearch,
      getState: () => Object.assign({}, wsState),
      iconSvg: (name) => ICONS[name] || ICONS.code
    };
  }

  const exported = { createWorkspaceController, MODE_META };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.LarkWorkspace = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
