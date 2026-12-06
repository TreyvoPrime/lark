(function (root) {
  "use strict";

  const MOD_ORDER = ["Ctrl", "Alt", "Shift", "Meta"];
  const MOD_KEYS = new Set(["Control", "Ctrl", "Alt", "Shift", "Meta", "Cmd", "Command"]);
  const BROWSER_RESERVED = new Set(["Ctrl+W", "Ctrl+N", "Ctrl+T", "Ctrl+Tab"]);

  const KEY_ALIASES = {
    " ": "Space",
    "spacebar": "Space",
    "space": "Space",
    "escape": "Esc",
    "esc": "Esc",
    "arrowup": "Up",
    "up": "Up",
    "arrowdown": "Down",
    "down": "Down",
    "arrowleft": "Left",
    "left": "Left",
    "arrowright": "Right",
    "right": "Right",
    "backslash": "\\",
    "comma": ",",
    "period": ".",
    "slash": "/",
    "enter": "Enter",
    "return": "Enter",
    "tab": "Tab",
    "backspace": "Backspace",
    "delete": "Delete"
  };

  /** Normalize a single key token for display & comparison. */
  function normalizeKeyToken(tok) {
    const raw = String(tok || "").trim();
    if (!raw) return "";
    const low = raw.toLowerCase();
    if (low === "ctrl" || low === "control" || low === "cmd" || low === "command") return "Ctrl";
    if (low === "alt" || low === "option") return "Alt";
    if (low === "shift") return "Shift";
    if (low === "meta" || low === "super" || low === "win") return "Meta";
    if (KEY_ALIASES[low]) return KEY_ALIASES[low];
    if (/^f([1-9]|1[0-2])$/i.test(raw)) return raw.toUpperCase();
    if (raw.length === 1) return raw.toUpperCase();
    return raw[0].toUpperCase() + raw.slice(1);
  }

  /** Normalize a shortcut string like "ctrl + ." into "Ctrl+.". */
  function normalizeShortcut(chord) {
    const str = String(chord || "").trim();
    if (!str) return "";
    // Reject multi-stage chords (space-separated sequences)
    if (/\s+/.test(str.replace(/\s*\+\s*/g, "+"))) {
      return str;
    }
    const parts = str.split("+").map((p) => normalizeKeyToken(p)).filter(Boolean);
    if (!parts.length) return "";
    const mods = [];
    let primary = "";
    for (const p of parts) {
      if (MOD_ORDER.includes(p)) {
        if (!mods.includes(p)) mods.push(p);
      } else if (!primary) {
        primary = p;
      } else {
        // More than one non-modifier key
        mods.push(p);
      }
    }
    mods.sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b));
    return primary ? [...mods, primary].join("+") : mods.join("+");
  }

  /**
   * Enforce Lark's mandatory two-key maximum policy.
   * Returns { ok, normalized, keyCount, reason, browserReserved }.
   */
  function validateTwoKeyShortcut(chord) {
    const raw = String(chord || "").trim();
    if (!raw) return { ok: true, normalized: "", keyCount: 0, reason: "", browserReserved: false };
    if (/\s+/.test(raw.replace(/\s*\+\s*/g, "+"))) {
      return { ok: false, normalized: raw, keyCount: 3, reason: "Multi-stage shortcuts are not allowed (2-key maximum)." };
    }
    const parts = raw.split("+").map((p) => normalizeKeyToken(p)).filter(Boolean);
    const norm = normalizeShortcut(raw);
    const uniqueParts = norm ? norm.split("+") : [];
    const mods = uniqueParts.filter((p) => MOD_ORDER.includes(p));
    const nonMods = uniqueParts.filter((p) => !MOD_ORDER.includes(p));

    if (parts.length > 2 || uniqueParts.length > 2) {
      return { ok: false, normalized: norm, keyCount: Math.max(parts.length, uniqueParts.length), reason: "Shortcuts can use at most 2 simultaneous keys." };
    }
    if (nonMods.length !== 1) {
      return { ok: false, normalized: norm, keyCount: uniqueParts.length, reason: "Shortcut must include exactly one primary key (e.g. Ctrl+S or F5)." };
    }
    if (mods.includes("Shift") && mods.length === 1 && nonMods[0].length === 1) {
      return { ok: false, normalized: norm, keyCount: 2, reason: "Shift + single character interferes with typing." };
    }
    return {
      ok: true,
      normalized: norm,
      keyCount: uniqueParts.length,
      reason: "",
      browserReserved: BROWSER_RESERVED.has(norm)
    };
  }

  /** Convert a DOM KeyboardEvent into a normalized shortcut string (returns "" if modifier-only). */
  function eventToShortcut(event) {
    if (!event) return "";
    const key = event.key || "";
    if (MOD_KEYS.has(key)) return "";
    const mods = [];
    if (event.ctrlKey || event.metaKey) mods.push("Ctrl");
    if (event.altKey) mods.push("Alt");
    if (event.shiftKey) mods.push("Shift");

    let primary = "";
    const code = event.code || "";
    if (code === "Space" || key === " ") primary = "Space";
    else if (code === "Backslash") primary = "\\";
    else if (code === "Comma") primary = ",";
    else if (code === "Period") primary = ".";
    else if (code === "Slash") primary = "/";
    else if (/^Digit([0-9])$/.test(code)) primary = code.slice(5);
    else if (/^Key([A-Z])$/.test(code)) primary = code.slice(3);
    else primary = normalizeKeyToken(key);

    if (!primary) return "";
    if (mods.length + 1 > 2) {
      return [...mods, primary].join("+");
    }
    return mods.length ? mods[0] + "+" + primary : primary;
  }

  function contextsOverlap(ctxA, ctxB) {
    const a = ctxA || "global";
    const b = ctxB || "global";
    if ((a === "non_debug" && b === "debugger") || (a === "debugger" && b === "non_debug")) {
      return false;
    }
    if (a === "global" || b === "global") return true;
    return a === b;
  }

  /** Default command specifications (all strictly <= 2 simultaneous keys). */
  const DEFAULT_COMMANDS = [
    // Files and projects
    { id: "file.new", title: "New file", category: "Files", icon: "file", defaultShortcut: "Ctrl+N", context: "global", aliases: ["create file", "new class"] },
    { id: "file.open", title: "Open file", category: "Files", icon: "folder", defaultShortcut: "Ctrl+O", context: "global", aliases: ["open"] },
    { id: "file.save", title: "Save file", category: "Files", icon: "file", defaultShortcut: "Ctrl+S", context: "global", aliases: ["save", "write"] },
    { id: "file.saveAll", title: "Save all files", category: "Files", icon: "file", defaultShortcut: "Alt+S", context: "global", aliases: ["save all", "flush"] },
    { id: "file.close", title: "Close tab", category: "Files", icon: "file", defaultShortcut: "Ctrl+W", context: "global", aliases: ["close file", "close editor"] },
    { id: "project.switch", title: "Switch project", category: "Project", icon: "folder", defaultShortcut: "Alt+P", context: "global", aliases: ["open project", "projects"] },
    { id: "project.new", title: "New project", category: "Project", icon: "folder", defaultShortcut: "", context: "global", aliases: ["create project"] },
    { id: "project.import", title: "Import project / folder", category: "Project", icon: "folder", defaultShortcut: "", context: "global", aliases: ["import", "open folder", "zip"] },
    { id: "project.export", title: "Export project (zip)", category: "Project", icon: "folder", defaultShortcut: "", context: "global", aliases: ["download zip", "package"] },
    { id: "file.quickOpen", title: "Quick file navigation", category: "Navigation", icon: "file", defaultShortcut: "Ctrl+P", context: "global", aliases: ["goto file", "open class"] },
    { id: "file.rename", title: "Rename file", category: "Files", icon: "file", defaultShortcut: "F2", context: "explorer", aliases: ["rename path"] },
    { id: "tab.next", title: "Next tab", category: "Navigation", icon: "file", defaultShortcut: "Ctrl+Tab", context: "global", aliases: ["switch tab"] },
    { id: "tab.prev", title: "Previous tab", category: "Navigation", icon: "file", defaultShortcut: "Alt+Left", context: "global", aliases: ["back tab"] },
    { id: "tab.reopen", title: "Reopen closed tab", category: "Files", icon: "file", defaultShortcut: "Alt+T", context: "global", aliases: ["restore tab", "undo close"] },

    // Editing
    { id: "edit.undo", title: "Undo", category: "Edit", icon: "code", defaultShortcut: "Ctrl+Z", context: "editor", native: true, aliases: ["revert"] },
    { id: "edit.redo", title: "Redo", category: "Edit", icon: "code", defaultShortcut: "Ctrl+Y", context: "editor", native: true, aliases: ["reapply"] },
    { id: "edit.copy", title: "Copy", category: "Edit", icon: "code", defaultShortcut: "Ctrl+C", context: "editor", native: true, aliases: [] },
    { id: "edit.paste", title: "Paste", category: "Edit", icon: "code", defaultShortcut: "Ctrl+V", context: "editor", native: true, aliases: [] },
    { id: "edit.cut", title: "Cut", category: "Edit", icon: "code", defaultShortcut: "Ctrl+X", context: "editor", native: true, aliases: [] },
    { id: "edit.selectAll", title: "Select all", category: "Edit", icon: "code", defaultShortcut: "Ctrl+A", context: "editor", native: true, aliases: [] },
    { id: "edit.find", title: "Find in file", category: "Edit", icon: "code", defaultShortcut: "Ctrl+F", context: "editor", aliases: ["search file"] },
    { id: "edit.replace", title: "Replace in file", category: "Edit", icon: "code", defaultShortcut: "Ctrl+H", context: "editor", aliases: ["find and replace"] },
    { id: "edit.duplicateLine", title: "Duplicate line", category: "Edit", icon: "code", defaultShortcut: "Ctrl+D", context: "editor", aliases: ["clone line", "copy line"] },
    { id: "edit.toggleComment", title: "Toggle line comment", category: "Edit", icon: "code", defaultShortcut: "Ctrl+/", context: "editor", aliases: ["comment", "uncomment"] },
    { id: "edit.moveLineUp", title: "Move line up", category: "Edit", icon: "code", defaultShortcut: "Alt+Up", context: "editor", aliases: ["shift line up"] },
    { id: "edit.moveLineDown", title: "Move line down", category: "Edit", icon: "code", defaultShortcut: "Alt+Down", context: "editor", aliases: ["shift line down"] },
    { id: "edit.beautify", title: "Beautify / Format code", category: "Code", icon: "code", defaultShortcut: "Alt+F", context: "editor", aliases: ["format", "indent", "pretty"] },
    { id: "edit.goToLine", title: "Go to line", category: "Navigation", icon: "code", defaultShortcut: "Ctrl+G", context: "editor", aliases: ["jump line"] },
    { id: "edit.deleteLine", title: "Delete line", category: "Edit", icon: "code", defaultShortcut: "Ctrl+L", context: "editor", aliases: ["remove line"] },
    { id: "edit.findNext", title: "Find next", category: "Edit", icon: "code", defaultShortcut: "F3", context: "editor", aliases: ["next match"] },
    { id: "edit.findPrev", title: "Find previous", category: "Edit", icon: "code", defaultShortcut: "Alt+F3", context: "editor", aliases: ["prev match"] },

    // Java and Code Intelligence
    { id: "code.quickFix", title: "Quick Fix", category: "Code Intelligence", icon: "bulb", defaultShortcut: "Ctrl+.", context: "editor", aliases: ["fix", "repair", "correction"] },
    { id: "code.quickFixAll", title: "Quick Fix All", category: "Code Intelligence", icon: "bulb", defaultShortcut: "Alt+.", context: "editor", aliases: ["fix all", "batch fix"] },
    { id: "code.smartExplain", title: "Smart Explain", category: "Code Intelligence", icon: "bulb", defaultShortcut: "Alt+E", context: "editor", aliases: ["explain error", "help error"] },
    { id: "code.autocomplete", title: "Trigger autocomplete", category: "Code Intelligence", icon: "code", defaultShortcut: "Ctrl+Space", context: "editor", aliases: ["hint", "suggest", "intellisense"] },
    { id: "code.goToDefinition", title: "Go to definition", category: "Code Intelligence", icon: "code", defaultShortcut: "F12", context: "editor", aliases: ["jump definition", "declaration"] },
    { id: "code.renameSymbol", title: "Rename symbol", category: "Code Intelligence", icon: "code", defaultShortcut: "F2", context: "editor", aliases: ["refactor rename"] },
    { id: "code.findReferences", title: "Find references / usages", category: "Code Intelligence", icon: "code", defaultShortcut: "Alt+R", context: "editor", aliases: ["usages", "references"] },
    { id: "code.viewDocs", title: "View Java documentation", category: "Code Intelligence", icon: "bulb", defaultShortcut: "F1", context: "editor", aliases: ["explain keyword", "docs", "javadoc"] },
    { id: "code.nextDiagnostic", title: "Next diagnostic", category: "Code Intelligence", icon: "bulb", defaultShortcut: "F8", context: "editor", aliases: ["next error", "next problem"] },
    { id: "code.prevDiagnostic", title: "Previous diagnostic", category: "Code Intelligence", icon: "bulb", defaultShortcut: "F7", context: "editor", aliases: ["prev error", "previous problem"] },
    { id: "code.organizeImports", title: "Organize imports", category: "Code Intelligence", icon: "code", defaultShortcut: "Alt+I", context: "editor", aliases: ["sort imports", "clean imports"] },
    { id: "code.extractMethod", title: "Extract method", category: "Code", icon: "code", defaultShortcut: "", context: "editor", aliases: ["refactor method"] },
    { id: "code.introduceVar", title: "Introduce variable", category: "Code", icon: "code", defaultShortcut: "", context: "editor", aliases: ["extract variable"] },
    { id: "code.matchingBrace", title: "Jump to matching brace", category: "Navigation", icon: "code", defaultShortcut: "Ctrl+M", context: "editor", aliases: ["brace", "bracket"] },
    { id: "code.restartIntel", title: "Restart Java intelligence engine", category: "Code Intelligence", icon: "gear", defaultShortcut: "", context: "global", aliases: ["restart java", "reanalyze"] },
    { id: "code.restoreDismissed", title: "Restore dismissed Quick Fixes", category: "Code Intelligence", icon: "bulb", defaultShortcut: "", context: "global", aliases: ["undismiss", "reset quick fix"] },

    // Run and debug
    { id: "run.start", title: "Run project", category: "Run", icon: "play", defaultShortcut: "F5", context: "non_debug", aliases: ["execute", "compile and run", "main"] },
    { id: "run.stop", title: "Stop execution", category: "Run", icon: "play", defaultShortcut: "F6", context: "global", aliases: ["cancel", "terminate"] },
    { id: "build.compile", title: "Build project", category: "Build", icon: "gear", defaultShortcut: "", context: "global", aliases: ["auto build", "compile"] },
    { id: "build.cleanRebuild", title: "Clean & rebuild project", category: "Build", icon: "gear", defaultShortcut: "", context: "global", aliases: ["clean", "rebuild", "clear cache"] },
    { id: "build.verify", title: "Lark Verify: inspect build health", category: "Build", icon: "bulb", defaultShortcut: "", context: "global", aliases: ["verify", "diagnose", "check jdk"] },
    { id: "build.exportStandard", title: "Export as Standard Java project…", category: "Build", icon: "folder", defaultShortcut: "", context: "global", aliases: ["export standard java", "portable java"] },
    { id: "build.toggleMode", title: "Toggle Auto Build / Standard Java mode", category: "Build", icon: "gear", defaultShortcut: "", context: "global", aliases: ["build mode", "standard mode", "auto build"] },
    { id: "build.runLastGood", title: "Run last successful build snapshot", category: "Build", icon: "play", defaultShortcut: "", context: "global", aliases: ["last good", "previous build"] },
    { id: "debug.start", title: "Start debugger", category: "Debug", icon: "play", defaultShortcut: "F9", context: "global", aliases: ["debug"] },
    { id: "debug.toggleBreakpoint", title: "Toggle breakpoint", category: "Debug", icon: "bulb", defaultShortcut: "Ctrl+B", context: "editor", aliases: ["breakpoint"] },
    { id: "debug.stepOver", title: "Step over", category: "Debug", icon: "play", defaultShortcut: "F10", context: "debugger", aliases: ["next"] },
    { id: "debug.stepInto", title: "Step into", category: "Debug", icon: "play", defaultShortcut: "F11", context: "debugger", aliases: ["step"] },
    { id: "debug.stepOut", title: "Step out", category: "Debug", icon: "play", defaultShortcut: "F4", context: "debugger", aliases: ["out"] },
    { id: "debug.continue", title: "Continue debugging", category: "Debug", icon: "play", defaultShortcut: "F5", context: "debugger", aliases: ["resume"] },

    // Workspace and navigation
    { id: "workbench.commandPalette", title: "Command Palette", category: "Workbench", icon: "terminal", defaultShortcut: "Ctrl+K", context: "global", aliases: ["commands", "actions"] },
    { id: "view.explorer", title: "Show Explorer", category: "View", icon: "folder", defaultShortcut: "Alt+1", context: "global", aliases: ["files", "tree"] },
    { id: "view.search", title: "Search in project", category: "View", icon: "folder", defaultShortcut: "Alt+2", context: "global", aliases: ["find in files", "grep"] },
    { id: "view.bookmarks", title: "Show Bookmarks", category: "View", icon: "folder", defaultShortcut: "Alt+3", context: "global", aliases: ["bookmarks"] },
    { id: "view.outline", title: "Show Outline", category: "View", icon: "code", defaultShortcut: "Alt+4", context: "global", aliases: ["structure", "symbols"] },
    { id: "view.blocks", title: "Open Blocks Library", category: "Code", icon: "code", defaultShortcut: "Alt+5", context: "global", aliases: ["blocks", "library", "drag", "snippets"] },
    { id: "view.toggleSidebar", title: "Toggle sidebar", category: "Layout", icon: "folder", defaultShortcut: "Ctrl+E", context: "global", aliases: ["collapse sidebar", "files"] },
    { id: "bookmarks.toggle", title: "Toggle bookmark at cursor", category: "View", icon: "bulb", defaultShortcut: "Alt+B", context: "editor", aliases: ["add bookmark"] },
    { id: "view.toggleTerminal", title: "Toggle terminal panel", category: "Layout", icon: "terminal", defaultShortcut: "Ctrl+J", context: "global", aliases: ["console", "output", "bottom panel"] },
    { id: "view.splitEditor", title: "Split editor", category: "Layout", icon: "code", defaultShortcut: "Ctrl+\\", context: "global", aliases: ["split", "side by side"] },
    { id: "view.focusMode", title: "Toggle Focus mode", category: "Layout", icon: "code", defaultShortcut: "Alt+Z", context: "global", aliases: ["zen", "distraction free"] },
    { id: "view.modeEssential", title: "Switch to Essential mode", category: "Layout", icon: "code", defaultShortcut: "", context: "global", aliases: ["beginner mode", "simple"] },
    { id: "view.modeDeveloper", title: "Switch to Developer mode", category: "Layout", icon: "code", defaultShortcut: "", context: "global", aliases: ["full mode"] },
    { id: "view.fullscreen", title: "Toggle panel fullscreen", category: "Layout", icon: "code", defaultShortcut: "Alt+Enter", context: "global", aliases: ["maximize", "fullscreen"] },
    { id: "view.resetLayout", title: "Reset workspace layout", category: "Layout", icon: "gear", defaultShortcut: "", context: "global", aliases: ["restore layout"] },
    { id: "workbench.closePopup", title: "Close active popup", category: "Workbench", icon: "gear", defaultShortcut: "Esc", context: "global", aliases: ["dismiss", "cancel"] },

    // Lark-specific tools
    { id: "tools.github", title: "Open GitHub sync", category: "Tools", icon: "share", defaultShortcut: "Alt+G", context: "global", aliases: ["git", "push", "clone"] },
    { id: "tools.share", title: "Start or open Lark Share", category: "Tools", icon: "share", defaultShortcut: "Alt+H", context: "global", aliases: ["collaborate", "lan", "pair"] },
    { id: "tools.scratch", title: "Toggle Scratch pad", category: "Tools", icon: "code", defaultShortcut: "Alt+N", context: "global", aliases: ["scratchpad", "playground"] },
    { id: "tools.uml", title: "Open UML class diagram", category: "Tools", icon: "code", defaultShortcut: "Alt+U", context: "global", aliases: ["uml", "diagram"] },
    { id: "tools.flow", title: "Open Lark Flow", category: "Tools", icon: "code", defaultShortcut: "Alt+L", context: "global", aliases: ["flowchart", "control flow"] },
    { id: "tools.assign", title: "Open Assignment helper", category: "Tools", icon: "bulb", defaultShortcut: "Alt+A", context: "global", aliases: ["homework", "assignment"] },
    { id: "tools.codeImage", title: "Export code image", category: "Tools", icon: "theme", defaultShortcut: "Alt+C", context: "global", aliases: ["screenshot", "svg", "snapshot"] },
    { id: "workbench.settings", title: "Open Settings", category: "Preferences", icon: "gear", defaultShortcut: "Ctrl+,", context: "global", aliases: ["preferences", "options", "config"] },
    { id: "workbench.themes", title: "Change color theme", category: "Preferences", icon: "theme", defaultShortcut: "Alt+M", context: "global", aliases: ["theme", "dark mode", "light mode", "colors"] },
    { id: "workbench.help", title: "View keyboard shortcuts & help", category: "Preferences", icon: "bulb", defaultShortcut: "Alt+F1", context: "global", aliases: ["help", "shortcuts"] }
  ];

  function createRegistry() {
    const commands = new Map();
    let userBindings = {};
    let recentIds = [];
    let contextProbes = {
      isDebugActive: () => false,
      isModalOpen: () => false,
      isPaletteOpen: () => false,
      isSettingsOpen: () => false
    };
    let onChangeCallbacks = [];

    DEFAULT_COMMANDS.forEach((spec) => {
      const check = validateTwoKeyShortcut(spec.defaultShortcut);
      if (!check.ok) {
        throw new Error("Invalid default shortcut for " + spec.id + ": " + spec.defaultShortcut + " (" + check.reason + ")");
      }
      commands.set(spec.id, Object.assign({}, spec, {
        defaultShortcut: check.normalized,
        when: null,
        run: null
      }));
    });

    function notify() {
      onChangeCallbacks.forEach((fn) => { try { fn(); } catch (_) {} });
    }

    function getShortcut(id) {
      const cmd = commands.get(id);
      if (!cmd) return "";
      if (Object.prototype.hasOwnProperty.call(userBindings, id)) {
        return userBindings[id] || "";
      }
      return cmd.defaultShortcut || "";
    }

    function isAvailable(id) {
      const cmd = commands.get(id);
      if (!cmd) return { ok: false, reason: "Unknown command" };
      if (typeof cmd.when === "function") {
        try {
          const res = cmd.when();
          if (res === false) return { ok: false, reason: "Not available in current state" };
          if (res && res.ok === false) return { ok: false, reason: res.reason || "Unavailable" };
        } catch (_) {}
      }
      return { ok: true, reason: "" };
    }

    function findConflicts(id, chord, ctxOverride) {
      const check = validateTwoKeyShortcut(chord);
      if (!check.ok || !check.normalized) return [];
      const targetCmd = commands.get(id);
      const targetCtx = ctxOverride || (targetCmd ? targetCmd.context : "global");
      const conflicts = [];
      commands.forEach((other) => {
        if (other.id === id) return;
        const otherKey = getShortcut(other.id);
        if (!otherKey || otherKey !== check.normalized) return;
        if (contextsOverlap(targetCtx, other.context)) {
          conflicts.push({ id: other.id, title: other.title, context: other.context, shortcut: otherKey });
        }
      });
      return conflicts;
    }

    function setBinding(id, chord) {
      const cmd = commands.get(id);
      if (!cmd) return { ok: false, reason: "Unknown command" };
      const check = validateTwoKeyShortcut(chord);
      if (!check.ok) return { ok: false, reason: check.reason };
      if (check.normalized === cmd.defaultShortcut) {
        delete userBindings[id];
      } else {
        userBindings[id] = check.normalized;
      }
      notify();
      return {
        ok: true,
        normalized: check.normalized,
        browserReserved: check.browserReserved,
        conflicts: findConflicts(id, check.normalized, cmd.context)
      };
    }

    function resetBinding(id) {
      delete userBindings[id];
      notify();
    }

    function resetAllBindings() {
      userBindings = {};
      notify();
    }

    function loadUserBindings(map) {
      userBindings = {};
      if (map && typeof map === "object") {
        Object.entries(map).forEach(([id, chord]) => {
          if (!commands.has(id)) return;
          const check = validateTwoKeyShortcut(chord);
          if (check.ok && check.normalized !== commands.get(id).defaultShortcut) {
            userBindings[id] = check.normalized;
          }
        });
      }
      notify();
    }

    function exportBindings() {
      return Object.assign({}, userBindings);
    }

    function bindHandlers(handlerMap, probes) {
      if (probes) Object.assign(contextProbes, probes);
      if (!handlerMap) return;
      Object.entries(handlerMap).forEach(([id, entry]) => {
        const cmd = commands.get(id);
        if (!cmd) return;
        if (typeof entry === "function") {
          cmd.run = entry;
        } else if (entry && typeof entry === "object") {
          if (typeof entry.run === "function") cmd.run = entry.run;
          if (typeof entry.when === "function") cmd.when = entry.when;
        }
      });
    }

    function resolveContext(target) {
      if (contextProbes.isModalOpen()) return "modal";
      if (contextProbes.isPaletteOpen()) return "palette";
      const el = target || (typeof document !== "undefined" ? document.activeElement : null);
      if (el && el.closest) {
        if (el.closest("#terminal-pane")) return "terminal";
        if (el.closest(".CodeMirror")) return "editor";
        if (el.closest("#files")) return "explorer";
        if (el.closest("#search-panel")) return "search";
        if (el.matches && (el.matches("input, textarea, select") || el.isContentEditable)) return "input";
      }
      if (contextProbes.isSettingsOpen()) return "settings";
      return "global";
    }

    function matchingContexts(activeCtx) {
      const set = new Set(["global"]);
      if (activeCtx) set.add(activeCtx);
      if (contextProbes.isDebugActive() && activeCtx !== "input" && activeCtx !== "modal" && activeCtx !== "terminal") {
        set.add("debugger");
      } else {
        set.add("non_debug");
      }
      return set;
    }

    function execute(id) {
      const cmd = commands.get(id);
      if (!cmd) return false;
      const avail = isAvailable(id);
      if (!avail.ok) return avail;
      if (typeof cmd.run !== "function") return false;
      recentIds = [id, ...recentIds.filter((x) => x !== id)].slice(0, 12);
      return Promise.resolve(cmd.run());
    }

    function dispatchKeyEvent(event) {
      if (!event || event.isComposing || event.keyCode === 229) return false;
      const chord = eventToShortcut(event);
      if (!chord) return false;
      const el = event.target || (typeof document !== "undefined" ? document.activeElement : null);
      const ctx = resolveContext(el);

      // Never hijack terminal Ctrl+C/D/Z/V or typing inside regular inputs/modals.
      if (ctx === "terminal" && chord !== "Ctrl+J" && chord !== "Ctrl+K" && chord !== "Esc") {
        return false;
      }
      if ((ctx === "input" || ctx === "modal" || ctx === "palette")
          && chord !== "Esc" && chord !== "Ctrl+K" && chord !== "Ctrl+,") {
        const inSettings = ctx === "input" && el && el.closest && el.closest("#settings-view");
        if (!(inSettings && (chord === "Ctrl+W" || chord === "Ctrl+Tab" || chord === "Alt+Left"))) {
          return false;
        }
      }

      const activeContexts = matchingContexts(ctx);
      // Score matches by specificity: debugger > editor/explorer/search > global
      const priority = (c) => (c === "debugger" ? 3 : c === "global" ? 1 : 2);
      const matches = [];
      commands.forEach((cmd) => {
        if (cmd.native) return; // Let CodeMirror/browser handle native undo/copy/paste/selectAll.
        if (!activeContexts.has(cmd.context)) return;
        if (getShortcut(cmd.id) !== chord) return;
        matches.push(cmd);
      });
      if (!matches.length) return false;
      matches.sort((a, b) => priority(b.context) - priority(a.context));

      for (const cmd of matches) {
        if (typeof cmd.run !== "function") continue;
        const avail = isAvailable(cmd.id);
        if (!avail.ok) continue;
        event.preventDefault();
        event.stopPropagation();
        execute(cmd.id);
        return cmd.id;
      }
      return false;
    }

    function search(query) {
      const q = String(query || "").trim().toLowerCase();
      const all = Array.from(commands.values()).map((cmd) => {
        const shortcut = getShortcut(cmd.id);
        const avail = isAvailable(cmd.id);
        const recentRank = recentIds.indexOf(cmd.id);
        let score = 0;

        if (!q) {
          score = recentRank >= 0 ? 500 - recentRank : (shortcut ? 120 : 60);
        } else {
          // Use Rust WASM command scorer when loaded, with deterministic JS fallback.
          if (root && root.LarkSearch && typeof root.LarkSearch.scoreCommand === "function") {
            const hay = (cmd.title + "\0" + cmd.category + " " + (cmd.aliases || []).join(" ")).toLowerCase();
            const wasmScore = root.LarkSearch.scoreCommand(q, hay);
            score = wasmScore !== null && wasmScore !== undefined ? wasmScore : 0;
          } else {
            const title = cmd.title.toLowerCase();
            const hay = (cmd.title + " " + cmd.category + " " + (cmd.aliases || []).join(" ")).toLowerCase();
            if (title === q) score = 300;
            else if (title.startsWith(q)) score = 240;
            else if (title.includes(q)) score = 180;
            else if (hay.includes(q)) score = 120;
            else {
              let qi = 0;
              for (let i = 0; i < title.length && qi < q.length; i++) {
                if (title[i] === q[qi]) qi++;
              }
              score = qi === q.length ? 70 : 0;
            }
          }
          if (score > 0 && recentRank >= 0) score += 25;
        }
        return {
          id: cmd.id,
          title: cmd.title,
          category: cmd.category,
          icon: cmd.icon,
          shortcut,
          context: cmd.context,
          available: avail.ok,
          disabledReason: avail.reason,
          recent: recentRank >= 0,
          score
        };
      }).filter((item) => item.score > 0);

      all.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
      return all;
    }

    function all() {
      return Array.from(commands.values()).map((cmd) => Object.assign({}, cmd, {
        shortcut: getShortcut(cmd.id),
        modified: Object.prototype.hasOwnProperty.call(userBindings, cmd.id)
      }));
    }

    function getTooltip(id) {
      const cmd = commands.get(id);
      if (!cmd) return "";
      const sc = getShortcut(id);
      return sc ? cmd.title + " (" + sc + ")" : cmd.title;
    }

    return {
      DEFAULT_COMMANDS,
      normalizeShortcut,
      validateTwoKeyShortcut,
      eventToShortcut,
      findConflicts,
      getShortcut,
      getTooltip,
      setBinding,
      resetBinding,
      resetAllBindings,
      loadUserBindings,
      exportBindings,
      bindHandlers,
      resolveContext,
      execute,
      dispatchKeyEvent,
      search,
      all,
      onChange: (fn) => onChangeCallbacks.push(fn)
    };
  }

  const instance = createRegistry();
  instance.createRegistry = createRegistry;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = instance;
  } else {
    root.LarkCommands = instance;
  }
})(typeof window !== "undefined" ? window : globalThis);
