(function () {
  const CHROMATIC = window.LarkThemes;
  const THEME_IDS = (CHROMATIC && CHROMATIC.CURATED_ORDER) || [
    "lark-dark", "lark-light", "midnight", "obsidian", "arctic", "ember", "aurora", "graphite",
    "flamingo", "kingfisher", "toucan", "peacock", "cockatiel"
  ];
  const BOOT_ID = (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID()
    : ("boot-" + Date.now() + "-" + Math.random().toString(16).slice(2));
  const BOOT_STARTED_AT = Date.now();
  const INSTANCE_COOKIE = "lark_instance";
  const FONT_STACKS = {
    jetbrains: '"JetBrains Mono", "Cascadia Mono", "Liberation Mono", ui-monospace, monospace',
    fira: '"Fira Code", "JetBrains Mono", ui-monospace, monospace',
    source: '"Source Code Pro", "JetBrains Mono", ui-monospace, monospace',
    plex: '"IBM Plex Mono", "JetBrains Mono", ui-monospace, monospace',
    roboto: '"Roboto Mono", "JetBrains Mono", ui-monospace, monospace',
    space: '"Space Mono", "Courier New", monospace',
    inconsolata: 'Inconsolata, "Courier New", monospace',
    ubuntu: '"Ubuntu Mono", "Courier New", monospace',
    cousine: 'Cousine, "Courier New", monospace',
    sharetech: '"Share Tech Mono", "Courier New", monospace',
    vt323: 'VT323, "Courier New", monospace',
    cascadia: '"Cascadia Code", "Cascadia Mono", "JetBrains Mono", ui-monospace, monospace',
    aptos: '"Aptos Mono", "Cascadia Mono", "JetBrains Mono", ui-monospace, monospace',
    lucida: '"Lucida Console", "Courier New", monospace',
    consolas: 'Consolas, Menlo, Monaco, "Courier New", monospace',
    system: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
  };
  const state = {
    settings: null,
    projects: [],
    project: null,
    files: [],
    dirs: [],
    open: [],
    active: null,
    activeB: null,
    selected: null,
    collapsed: new Set(),
    problems: [],
    markProblems: [],
    localProblems: [],
    job: null,
    poll: null,
    scratchJob: null,
    scratchPoll: null,
    dirty: new Set(),
    timers: new Map(),
    terminal: null,
    terminalStart: null,
    terminalEpoch: 0,
    termPoll: null,
    termPollSequence: 0,
    termHistory: [],
    termHistIndex: -1,
    consoleTab: "output",
    recent: [],
    breakpoints: new Map(),
    debug: null,
    debugPoll: null,
    debugLineMark: null,
    split: false,
    runConfigs: [],
    testJob: null,
    testPoll: null,
    discoveredTests: [],
    paletteItems: [],
    compileProblems: [],
    checkTimer: null,
    checkSeq: 0,
    braceMarks: [],
    searchHits: [],
    searchIndex: 0,
    dragPath: null,
    dragTab: null,
    closedTabs: []
  };
  let workspaceCtrl = null;
  const SETTINGS_TAB = "lark://settings";
  let settingsView = null;
  let lastSourceTabBeforeSettings = null;
  let lastUpdateStatusText = "";
  function isVirtualTab(path) {
    return path === SETTINGS_TAB;
  }
  const docs = new Map();
  let sharedGuest = false, sharePreviousProject = null;
  const parsedCache = new Map();
  const lineMarks = [];
  let cm = null;
  let cmB = null;
  let cmScratch = null;
  let focusedEditor = "a";
  let suppress = false;
  let paletteIndex = 0;
  let modalResolve = null;
  const SCRATCH_KEY = "lark-scratch-source"; // prior single-pad key (migrated once)
  const SCRATCH_DECK_KEY = "lark-scratch-deck-v1";
  const SCRATCH_POS_KEY = "lark-scratch-pos";
  const SCRATCH_MAX = 12;
  const SCRATCH_STARTER =
    "// Scratch — no class or main needed.\n"
    + "// Imports stay at the top; everything else runs inside main.\n\n"
    + "int n = 5;\n"
    + "System.out.println(\"n squared = \" + (n * n));\n";
  let spaceHeld = false;
  let scratchDrag = null;
  let scratchResize = null;
  let scratchDeck = null;
  let scratchSwitching = false;
  const detachedScratchWindows = new Map();
  const detachedScratchRuns = new Map();
  let assignSketch = "";

  const $ = (id) => document.getElementById(id);

  async function api(method, path, body, skipLocal = false) {
    // Guests may watch, stop and answer their OWN local run jobs (started through /api/share/run).
    const guestLocalJob = /^\/api\/run\/[^/]+(\/(stop|input))?$/.test(path);
    if (sharedGuest && !guestLocalJob && (/^\/api\/(run|debug|tests|terminal|check|github|git|recovery)(\/|$)/.test(path) || (path.startsWith("/api/projects/") && method !== "GET")))
      throw new Error("Shared guests cannot execute host tools or change the shared file structure.");
    if (method === "POST" && /^\/api\/(run|debug|tests|terminal)$/.test(path) && window.LarkShareEditing?.sessionActive()) await window.LarkShareEditing.flush();
    if (!skipLocal) await window.LarkLocalFiles.before(method, path, body);
    const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
    const res = await netFetch(path, {
      method: method,
      headers: { "Content-Type": "application/json", "X-Lark": "1" },
      body: body == null ? undefined : JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Lark sent a response that wasn't JSON." }));
    if (!res.ok || data.ok === false) { const error = new Error(data.error || "Request failed"); error.status = res.status; throw error; }
    return data;
  }

  function toast(message, ms) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    $("toasts").appendChild(el);
    setTimeout(() => el.remove(), ms || 4200);
  }

  let themeDraft = null;
  let themeSnapshot = null;

  function themeName(theme) {
    const id = CHROMATIC ? CHROMATIC.migrateThemeId(theme) : (theme || "lark-dark");
    if (id === "custom" && state.settings && state.settings.customThemeJson) {
      try {
        const p = JSON.parse(state.settings.customThemeJson);
        if (p && p.name) return p.name;
      } catch (_) {}
      return "Custom Theme";
    }
    const def = CHROMATIC && CHROMATIC.THEMES[id];
    return (def && def.name) || "Lark Dark";
  }

  function currentThemeId() {
    if (themeDraft && themeDraft.theme) return themeDraft.theme;
    const raw = (state.settings && state.settings.theme) || document.documentElement.dataset.theme || "lark-dark";
    return CHROMATIC ? CHROMATIC.migrateThemeId(raw) : raw;
  }

  function activeThemeState() {
    const s = state.settings || {};
    const d = themeDraft || {};
    return {
      theme: d.theme !== undefined ? d.theme : (s.theme || "lark-dark"),
      syntaxTheme: d.syntaxTheme !== undefined ? d.syntaxTheme : (s.syntaxTheme || "match"),
      accentColor: d.accentColor !== undefined ? d.accentColor : (s.accentColor || "match"),
      themeSync: d.themeSync !== undefined ? d.themeSync : (s.themeSync || "manual"),
      lightThemePref: d.lightThemePref !== undefined ? d.lightThemePref : (s.lightThemePref || "lark-light"),
      darkThemePref: d.darkThemePref !== undefined ? d.darkThemePref : (s.darkThemePref || "lark-dark"),
      customThemeJson: d.customThemeJson !== undefined ? d.customThemeJson : (s.customThemeJson || ""),
      uiDensity: s.uiDensity || "comfortable",
      editorLineHeight: s.editorLineHeight || "balanced",
      commentItalics: s.commentItalics !== false,
      paramItalics: !!s.paramItalics
    };
  }

  function applyTheme(theme, save, overrideState) {
    const eff = Object.assign(activeThemeState(), overrideState || {});
    if (theme) eff.theme = CHROMATIC ? CHROMATIC.migrateThemeId(theme) : theme;
    const resolved = CHROMATIC ? CHROMATIC.applyToDocument(document, eff) : null;
    const activeId = (resolved && resolved.id) || eff.theme || "lark-dark";
    if ($("theme")) $("theme").title = "Themes · " + themeName(activeId);
    if ($("status-theme-pill")) {
      $("status-theme-pill").textContent = (resolved && resolved.name) || themeName(activeId);
    }
    if (save) {
      if (!state.settings) state.settings = {};
      Object.assign(state.settings, {
        theme: eff.theme,
        syntaxTheme: eff.syntaxTheme,
        accentColor: eff.accentColor,
        themeSync: eff.themeSync,
        lightThemePref: eff.lightThemePref,
        darkThemePref: eff.darkThemePref,
        customThemeJson: eff.customThemeJson
      });
      api("PUT", "/api/settings", {
        theme: eff.theme,
        syntaxTheme: eff.syntaxTheme,
        accentColor: eff.accentColor,
        themeSync: eff.themeSync,
        lightThemePref: eff.lightThemePref,
        darkThemePref: eff.darkThemePref,
        customThemeJson: eff.customThemeJson
      }).catch((err) => toast(err.message));
    }
    refreshAllEditors();
    if (cmScratch) cmScratch.refresh();
    syncThemeOverlaySelection();
    if (save && settingsView) settingsView.syncFromPayload({ values: state.settings });
    if (window.ipc && typeof window.ipc.postMessage === "function") {
      try {
        const mode = document.documentElement.getAttribute("data-theme-mode") || "dark";
        const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#111419";
        window.ipc.postMessage(JSON.stringify({ type: "theme", mode, bg }));
      } catch (_) {}
    }
  }

  function themeOverlayOpen() {
    const panel = $("theme-overlay");
    return !!(panel && !panel.hidden);
  }

  function themeFilterMode() {
    const on = document.querySelector(".theme-filter-btn.on");
    return (on && on.dataset.themeFilter) || "all";
  }

  function themesForFilter(mode) {
    const search = ($("theme-search") ? $("theme-search").value : "").trim().toLowerCase();
    const list = THEME_IDS.slice();
    const eff = activeThemeState();
    if (eff.customThemeJson) list.push("custom");
    return list.filter((id) => {
      const resolved = id === "custom"
        ? (CHROMATIC && CHROMATIC.validateCustomTheme(eff.customThemeJson).theme)
        : (CHROMATIC && CHROMATIC.THEMES[id]);
      if (!resolved) return false;
      if (mode === "light" && resolved.mode !== "light") return false;
      if (mode === "dark" && resolved.mode !== "dark") return false;
      if (search) {
        const hay = (resolved.name + " " + (resolved.tagline || "") + " " + resolved.mode).toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  function makeThemeTile(id) {
    const eff = activeThemeState();
    let def = null;
    if (id === "custom" && CHROMATIC && eff.customThemeJson) {
      def = CHROMATIC.validateCustomTheme(eff.customThemeJson).theme;
    } else if (CHROMATIC && CHROMATIC.THEMES[id]) {
      def = CHROMATIC.THEMES[id];
    }
    if (!def) return document.createElement("div");
    const appT = def.tokens.application;
    const wsT = def.tokens.workspace;
    const edT = def.tokens.editor;
    const synT = def.tokens.syntax;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-tile";
    btn.dataset.themeChoice = id;

    const preview = document.createElement("div");
    preview.className = "theme-mini-ide";
    preview.style.background = appT.windowBg;
    preview.innerHTML =
      '<div class="theme-mini-bar" style="background:' + appT.toolbarBg + ';border-bottom:1px solid ' + appT.border + '">'
      + '<div class="theme-mini-dots"><span style="background:' + appT.border + '"></span><span style="background:' + appT.border + '"></span><span style="background:' + appT.border + '"></span></div>'
      + '<span class="theme-mini-pill" style="background:' + appT.accent + ';color:' + appT.accentInk + '">Run</span>'
      + '</div>'
      + '<div class="theme-mini-body">'
      + '<div class="theme-mini-side" style="background:' + wsT.sidebarBg + ';border-right:1px solid ' + appT.borderSubtle + '">'
      + '<div class="theme-mini-row" style="width:76%;background:' + appT.fgMuted + ';opacity:0.45"></div>'
      + '<div class="theme-mini-row" style="width:88%;background:' + appT.accent + ';opacity:0.35"></div>'
      + '<div class="theme-mini-row" style="width:65%;background:' + appT.fgMuted + ';opacity:0.35"></div>'
      + '</div>'
      + '<div class="theme-mini-ed" style="background:' + edT.editorBg + ';color:' + edT.editorFg + '">'
      + '<div><span style="color:' + synT.modifier + '">public</span> <span style="color:' + synT.keyword + '">class</span> <span style="color:' + synT.classType + '">App</span> {</div>'
      + '<div>  <span style="color:' + synT.modifier + '">final</span> <span style="color:' + synT.primitive + '">int</span> <span style="color:' + synT.constant + '">MAX</span> = <span style="color:' + synT.number + '">42</span>;</div>'
      + '<div>  <span style="color:' + synT.method + '">log</span>(<span style="color:' + synT.string + '">"Chromatic"</span>);</div>'
      + '<div>  <span style="color:' + synT.comment + ';font-style:italic">// clean contrast</span></div>'
      + '</div>'
      + '</div>';

    const head = document.createElement("div");
    head.className = "theme-tile-head";
    const nameEl = document.createElement("span");
    nameEl.className = "theme-tile-name";
    nameEl.textContent = def.name;
    const badge = document.createElement("span");
    badge.className = "theme-tile-badge";
    badge.textContent = def.mode;
    head.append(nameEl, badge);

    const tag = document.createElement("span");
    tag.className = "theme-tile-tagline";
    tag.textContent = def.tagline || "Curated Chromatic workspace";

    btn.append(preview, head, tag);
    btn.addEventListener("click", () => {
      if (!themeDraft) themeDraft = activeThemeState();
      themeDraft.theme = id;
      themeDraft.themeSync = "manual";
      if ($("theme-sync-select")) $("theme-sync-select").value = "manual";
      syncThemeCustomizerUi();
      applyTheme(id, false, themeDraft);
    });
    return btn;
  }

  function populateThemeSelects() {
    if (!CHROMATIC) return;
    const synSel = $("theme-syntax-select");
    if (synSel && !synSel.options.length) {
      const mOpt = document.createElement("option");
      mOpt.value = "match";
      mOpt.textContent = "Match UI Theme";
      synSel.appendChild(mOpt);
      THEME_IDS.forEach((id) => {
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = CHROMATIC.THEMES[id].name + " Syntax";
        synSel.appendChild(opt);
      });
    }
    const lpSel = $("theme-sync-light");
    const dpSel = $("theme-sync-dark");
    if (lpSel && !lpSel.options.length) {
      THEME_IDS.filter((id) => CHROMATIC.THEMES[id].mode === "light").forEach((id) => {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = CHROMATIC.THEMES[id].name;
        lpSel.appendChild(o);
      });
    }
    if (dpSel && !dpSel.options.length) {
      THEME_IDS.filter((id) => CHROMATIC.THEMES[id].mode === "dark").forEach((id) => {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = CHROMATIC.THEMES[id].name;
        dpSel.appendChild(o);
      });
    }
    const dots = $("theme-accent-dots");
    if (dots && !dots.children.length && CHROMATIC.ACCENT_PRESETS) {
      Object.entries(CHROMATIC.ACCENT_PRESETS).forEach(([key, preset]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "accent-dot";
        b.dataset.accentChoice = key;
        b.title = preset.label;
        b.setAttribute("aria-label", "Accent: " + preset.label);
        if (preset.hex) {
          b.style.background = preset.hex;
        } else {
          b.style.background = "conic-gradient(#4EC4B4, #5E9BFF, #D595D8, #E38554, #4EC4B4)";
        }
        b.addEventListener("click", () => {
          if (!themeDraft) themeDraft = activeThemeState();
          themeDraft.accentColor = key;
          syncThemeCustomizerUi();
          applyTheme(themeDraft.theme, false, themeDraft);
        });
        dots.appendChild(b);
      });
    }
  }

  function syncThemeCustomizerUi() {
    const eff = activeThemeState();
    if ($("theme-syntax-select")) $("theme-syntax-select").value = eff.syntaxTheme || "match";
    if ($("theme-sync-select")) $("theme-sync-select").value = eff.themeSync || "manual";
    const isSys = eff.themeSync === "system";
    if ($("theme-sync-light")) {
      $("theme-sync-light").value = eff.lightThemePref || "lark-light";
      $("theme-sync-light").hidden = !isSys;
    }
    if ($("theme-sync-dark")) {
      $("theme-sync-dark").value = eff.darkThemePref || "lark-dark";
      $("theme-sync-dark").hidden = !isSys;
    }
    if ($("theme-accent-dots")) {
      $("theme-accent-dots").querySelectorAll(".accent-dot").forEach((dot) => {
        dot.classList.toggle("on", dot.dataset.accentChoice === (eff.accentColor || "match"));
      });
    }
    if ($("theme-accent-picker") && CHROMATIC) {
      const res = CHROMATIC.resolveTheme(eff);
      $("theme-accent-picker").value = (res.tokens.application.accent || "#4EC4B4").slice(0, 7);
    }
  }

  function renderThemeGrid() {
    const grid = $("theme-grid");
    if (!grid) return;
    populateThemeSelects();
    syncThemeCustomizerUi();
    const mode = themeFilterMode();
    grid.innerHTML = "";
    grid.dataset.ready = "1";
    grid.dataset.filter = mode;
    const ids = themesForFilter(mode);
    if (!ids.length) {
      const empty = document.createElement("p");
      empty.className = "path-note";
      empty.textContent = "No themes match that filter.";
      grid.appendChild(empty);
      return;
    }
    ids.forEach((id) => grid.appendChild(makeThemeTile(id)));
    syncThemeOverlaySelection();
  }

  function syncThemeOverlaySelection() {
    const grid = $("theme-grid");
    if (!grid) return;
    const eff = activeThemeState();
    const active = eff.themeSync === "system" && window.matchMedia
      ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? eff.darkThemePref : eff.lightThemePref)
      : currentThemeId();
    grid.querySelectorAll(".theme-tile").forEach((tile) => {
      const on = tile.dataset.themeChoice === active;
      tile.classList.toggle("active", on);
    });
  }

  function openThemeOverlay() {
    const panel = $("theme-overlay");
    if (!panel) return;
    closePopovers();
    closeProjectOverlay();
    themeSnapshot = activeThemeState();
    themeDraft = Object.assign({}, themeSnapshot);
    renderThemeGrid();
    panel.hidden = false;
  }

  function closeThemeOverlay(commit) {
    const panel = $("theme-overlay");
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    if (commit && themeDraft) {
      const toCommit = Object.assign({}, themeDraft);
      themeDraft = null;
      themeSnapshot = null;
      applyTheme(toCommit.theme, true, toCommit);
    } else if (themeSnapshot) {
      const restore = Object.assign({}, themeSnapshot);
      themeDraft = null;
      themeSnapshot = null;
      applyTheme(restore.theme, false, restore);
    } else {
      themeDraft = null;
    }
  }

  function bindThemeFilters() {
    document.querySelectorAll(".theme-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".theme-filter-btn").forEach((b) => {
          b.classList.remove("on");
          b.setAttribute("aria-selected", "false");
        });
        btn.classList.add("on");
        btn.setAttribute("aria-selected", "true");
        renderThemeGrid();
      });
    });
    if ($("theme-search")) {
      $("theme-search").addEventListener("input", () => renderThemeGrid());
    }
    if ($("theme-syntax-select")) {
      $("theme-syntax-select").addEventListener("change", (e) => {
        if (!themeDraft) themeDraft = activeThemeState();
        themeDraft.syntaxTheme = e.target.value;
        applyTheme(themeDraft.theme, false, themeDraft);
      });
    }
    if ($("theme-accent-picker")) {
      $("theme-accent-picker").addEventListener("input", (e) => {
        if (!themeDraft) themeDraft = activeThemeState();
        themeDraft.accentColor = e.target.value.toUpperCase();
        syncThemeCustomizerUi();
        applyTheme(themeDraft.theme, false, themeDraft);
      });
    }
    const handleSyncChange = () => {
      if (!themeDraft) themeDraft = activeThemeState();
      themeDraft.themeSync = $("theme-sync-select").value;
      themeDraft.lightThemePref = $("theme-sync-light").value;
      themeDraft.darkThemePref = $("theme-sync-dark").value;
      syncThemeCustomizerUi();
      applyTheme(themeDraft.theme, false, themeDraft);
    };
    if ($("theme-sync-select")) $("theme-sync-select").addEventListener("change", handleSyncChange);
    if ($("theme-sync-light")) $("theme-sync-light").addEventListener("change", handleSyncChange);
    if ($("theme-sync-dark")) $("theme-sync-dark").addEventListener("change", handleSyncChange);
    if ($("theme-cancel-btn")) $("theme-cancel-btn").addEventListener("click", () => closeThemeOverlay(false));
    if ($("theme-apply-btn")) $("theme-apply-btn").addEventListener("click", () => closeThemeOverlay(true));
    if ($("theme-reset-btn")) {
      $("theme-reset-btn").addEventListener("click", () => {
        themeDraft = {
          theme: "lark-dark",
          syntaxTheme: "match",
          accentColor: "match",
          themeSync: "manual",
          lightThemePref: "lark-light",
          darkThemePref: "lark-dark",
          customThemeJson: ""
        };
        syncThemeCustomizerUi();
        renderThemeGrid();
        applyTheme("lark-dark", false, themeDraft);
      });
    }
    if ($("theme-import-btn") && $("theme-import-file")) {
      $("theme-import-btn").addEventListener("click", () => $("theme-import-file").click());
      $("theme-import-file").addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        try {
          const text = await f.text();
          const check = await api("POST", "/api/chromatic/theme/validate", { raw: text });
          if (!themeDraft) themeDraft = activeThemeState();
          themeDraft.theme = "custom";
          themeDraft.themeSync = "manual";
          themeDraft.customThemeJson = JSON.stringify(check.theme);
          renderThemeGrid();
          applyTheme("custom", false, themeDraft);
          if (check.warnings && check.warnings.length) toast(check.warnings[0]);
          else toast("Previewing custom theme \"" + check.theme.name + "\". Click Apply to save.");
        } catch (err) {
          toast(err.message || "Could not import custom theme JSON.");
        }
      });
    }
    if ($("theme-export-btn") && CHROMATIC) {
      $("theme-export-btn").addEventListener("click", () => {
        const res = CHROMATIC.resolveTheme(activeThemeState());
        const out = {
          schemaVersion: 1,
          name: res.name,
          author: res.author || "Lark",
          mode: res.mode,
          tokens: res.tokens
        };
        const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (res.id || "lark-theme") + ".json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      });
    }
  }

  function cycleTheme(delta) {
    const list = themesForFilter(themeFilterMode());
    if (!list.length) return;
    if (!themeDraft) themeDraft = activeThemeState();
    const active = themeDraft.theme || currentThemeId();
    let idx = list.indexOf(active);
    if (idx < 0) idx = 0;
    const next = list[(idx + delta + list.length) % list.length];
    themeDraft.theme = next;
    themeDraft.themeSync = "manual";
    syncThemeCustomizerUi();
    applyTheme(next, false, themeDraft);
  }

  function scratchOpen() {
    const pad = $("scratch-pad");
    return !!(pad && !pad.hidden);
  }

  function scratchId() {
    return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function defaultScratchDeck() {
    const id = scratchId();
    return {
      active: id,
      order: [id],
      items: {
        [id]: { id: id, name: "bench", source: SCRATCH_STARTER, updatedAt: Date.now() }
      }
    };
  }

  function loadScratchDeck() {
    if (scratchDeck) return scratchDeck;
    try {
      const raw = localStorage.getItem(SCRATCH_DECK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.items && Array.isArray(parsed.order) && parsed.order.length) {
          scratchDeck = parsed;
          scratchDeck.order.forEach(id => {
            try {
              const recovered = JSON.parse(localStorage.getItem("lark-scratch-recovery:" + id) || "null");
              if (recovered && scratchDeck.items[id] && typeof recovered.source === "string" && recovered.updatedAt > (scratchDeck.items[id].updatedAt || 0)) {
                Object.assign(scratchDeck.items[id], recovered);
              }
            } catch (_) { /* Keep the existing deck if recovery data is invalid. */ }
          });
          if (!scratchDeck.items[scratchDeck.active]) scratchDeck.active = scratchDeck.order[0];
          return scratchDeck;
        }
      }
    } catch (e) {}
    // Migrate the old single-pad buffer once.
    let prior = null;
    try {
      prior = localStorage.getItem(SCRATCH_KEY);
    } catch (e) {}
    const deck = defaultScratchDeck();
    if (prior != null && prior !== "") {
      const id = deck.active;
      deck.items[id].source = prior;
      deck.items[id].name = "bench";
    }
    scratchDeck = deck;
    persistScratchDeck();
    return scratchDeck;
  }

  function persistScratchDeck() {
    if (!scratchDeck) return;
    try {
      localStorage.setItem(SCRATCH_DECK_KEY, JSON.stringify(scratchDeck));
    } catch (e) {}
  }

  function activeScratchItem() {
    const deck = loadScratchDeck();
    return deck.items[deck.active] || deck.items[deck.order[0]];
  }

  function restoreScratchRecovery(item) {
    if (!item) return;
    try {
      const recovered = JSON.parse(localStorage.getItem("lark-scratch-recovery:" + item.id) || "null");
      if (recovered && recovered.id === item.id && typeof recovered.source === "string" && recovered.updatedAt > (item.updatedAt || 0)) {
        Object.assign(item, recovered);
        persistScratchDeck();
      }
    } catch (_) { /* Keep the last readable deck copy. */ }
  }

  function syncEditorIntoActiveScratch() {
    if (!cmScratch || !scratchDeck || scratchSwitching) return;
    const detached = detachedScratchWindows.get(scratchDeck.active);
    if (detached && !detached.closed) return;
    const item = scratchDeck.items[scratchDeck.active];
    if (!item) return;
    item.source = cmScratch.getValue();
    item.updatedAt = Date.now();
    persistScratchDeck();
  }

  function setScratchHeading() {
    const el = $("scratch-heading");
    const item = activeScratchItem();
    if (el) el.textContent = item ? ("Scratch · " + item.name) : "Scratch";
  }

  function renderScratchDeck() {
    const nav = $("scratch-deck");
    if (!nav) return;
    const deck = loadScratchDeck();
    nav.replaceChildren();
    deck.order.forEach((id) => {
      const item = deck.items[id];
      if (!item) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scratch-deck-item" + (id === deck.active ? " active" : "");
      btn.textContent = item.name;
      btn.title = item.name;
      btn.dataset.scratchId = id;
      btn.addEventListener("click", () => selectScratch(id));
      btn.addEventListener("dblclick", () => renameScratch().catch((err) => toast(err.message)));
      nav.appendChild(btn);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "scratch-deck-item scratch-deck-add";
    add.textContent = "+";
    add.title = "New scratch";
    add.addEventListener("click", () => newScratch().catch((err) => toast(err.message)));
    nav.appendChild(add);
    setScratchHeading();
  }

  async function scratchOwnedElsewhere(id) {
    if (!navigator.locks || !navigator.locks.query) return false;
    try { const locks = await navigator.locks.query(); return locks.held.some(lock => lock.name === "lark-scratch:" + id); }
    catch (_) { return false; }
  }

  async function selectScratch(id) {
    const deck = loadScratchDeck();
    const detached = detachedScratchWindows.get(id);
    if (detached && !detached.closed) { detached.focus(); return; }
    if (await scratchOwnedElsewhere(id)) { toast("This Scratch pad is open in another window."); return; }
    if (!deck.items[id] || id === deck.active) return;
    restoreScratchRecovery(deck.items[id]);
    syncEditorIntoActiveScratch();
    deck.active = id;
    persistScratchDeck();
    const editor = ensureScratchEditor();
    if (editor) {
      scratchSwitching = true;
      editor.setValue(deck.items[id].source || "");
      scratchSwitching = false;
      editor.focus();
    }
    renderScratchDeck();
    closeScratchMenu();
  }

  async function newScratch() {
    const deck = loadScratchDeck();
    if (deck.order.length >= SCRATCH_MAX) {
      toast("Deck is full (" + SCRATCH_MAX + "). Delete one to make room.");
      return;
    }
    const values = await formDialog({
      title: "New scratch",
      ok: "Create",
      note: "A parallel pad — experiments don’t overwrite each other.",
      fields: [{ name: "name", label: "Name", value: "spike" }]
    });
    if (!values) return;
    const name = sanitizeScratchName(values.name);
    syncEditorIntoActiveScratch();
    const id = scratchId();
    deck.items[id] = { id: id, name: name, source: SCRATCH_STARTER, updatedAt: Date.now() };
    deck.order.push(id);
    deck.active = id;
    persistScratchDeck();
    const editor = ensureScratchEditor();
    if (editor) {
      scratchSwitching = true;
      editor.setValue(SCRATCH_STARTER);
      scratchSwitching = false;
      editor.focus();
    }
    renderScratchDeck();
    closeScratchMenu();
    toast("Scratch “" + name + "” ready.");
  }

  function sanitizeScratchName(raw) {
    let name = String(raw || "").trim().replace(/\s+/g, " ");
    if (!name) name = "scratch";
    if (name.length > 24) name = name.slice(0, 24);
    return name;
  }

  async function renameScratch() {
    const item = activeScratchItem();
    if (!item) return;
    const values = await formDialog({
      title: "Rename scratch",
      ok: "Rename",
      fields: [{ name: "name", label: "Name", value: item.name }]
    });
    if (!values) return;
    item.name = sanitizeScratchName(values.name);
    item.updatedAt = Date.now();
    persistScratchDeck();
    renderScratchDeck();
    closeScratchMenu();
  }

  async function duplicateScratch() {
    const deck = loadScratchDeck();
    if (deck.order.length >= SCRATCH_MAX) {
      toast("Deck is full (" + SCRATCH_MAX + "). Delete one to make room.");
      return;
    }
    syncEditorIntoActiveScratch();
    const src = activeScratchItem();
    if (!src) return;
    const id = scratchId();
    const name = sanitizeScratchName(src.name + " copy");
    deck.items[id] = { id: id, name: name, source: src.source || "", updatedAt: Date.now() };
    const idx = deck.order.indexOf(src.id);
    deck.order.splice(idx < 0 ? deck.order.length : idx + 1, 0, id);
    deck.active = id;
    persistScratchDeck();
    const editor = ensureScratchEditor();
    if (editor) {
      scratchSwitching = true;
      editor.setValue(deck.items[id].source);
      scratchSwitching = false;
      editor.focus();
    }
    renderScratchDeck();
    closeScratchMenu();
    toast("Duplicated as “" + name + "”.");
  }

  async function deleteScratch() {
    const deck = loadScratchDeck();
    if (deck.order.length <= 1) {
      toast("Keep at least one scratch on the deck.");
      return;
    }
    const item = activeScratchItem();
    if (!item) return;
    const yes = await formDialog({
      title: "Delete “" + item.name + "”?",
      ok: "Delete",
      note: "This removes that scratch from the deck. It can’t be undone."
    });
    if (!yes) return;
    const gone = item.id;
    delete deck.items[gone];
    deck.order = deck.order.filter((id) => id !== gone);
    deck.active = deck.order[0];
    persistScratchDeck();
    const editor = ensureScratchEditor();
    if (editor) {
      scratchSwitching = true;
      editor.setValue(deck.items[deck.active].source || "");
      scratchSwitching = false;
    }
    renderScratchDeck();
    closeScratchMenu();
    toast("Scratch deleted.");
  }

  function classNameFromScratchName(name) {
    const parts = String(name || "Scratch").replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/);
    let out = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
    if (!out) out = "ScratchPad";
    if (!/^[A-Za-z]/.test(out)) out = "Scratch" + out;
    return out.slice(0, 48);
  }

  /** Wrap snippet as a named class for promote (full class+main left alone). */
  function wrapScratchAsClass(raw, className) {
    const text = (raw || "").replace(/\r\n/g, "\n");
    if (!text.trim()) throw new Error("This scratch is empty.");
    const hasMain = /\b(?:public\s+)?static\s+void\s+main\s*\(\s*String\s*/.test(text);
    const classMatch = text.match(/\bpublic\s+class\s+(\w+)/) || text.match(/\bclass\s+(\w+)/);
    if (hasMain && classMatch) {
      return { source: text, mainClass: classMatch[1] };
    }
    const imports = [];
    const rest = [];
    text.split("\n").forEach((line) => {
      if (/^\s*import\s+[\w.*]+\s*;\s*$/.test(line)) imports.push(line.trim());
      else if (/^\s*package\s+/.test(line)) { /* default package */ }
      else rest.push(line);
    });
    const body = rest.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
    let source = imports.length ? imports.join("\n") + "\n\n" : "";
    const cls = className || "ScratchPad";
    if (hasMain && !classMatch) {
      source += "public class " + cls + " {\n";
      body.split("\n").forEach((l) => { source += (l ? "  " + l : "") + "\n"; });
      source += "}\n";
      return { source: source, mainClass: cls };
    }
    source += "public class " + cls + " {\n";
    source += "  public static void main(String[] args) {\n";
    if (body) body.split("\n").forEach((l) => { source += "    " + l + "\n"; });
    else source += "    // Write some Java here\n";
    source += "  }\n}\n";
    return { source: source, mainClass: cls };
  }

  async function promoteScratch() {
    if (!state.project) {
      toast("Open a project first, then promote.");
      return;
    }
    syncEditorIntoActiveScratch();
    const item = activeScratchItem();
    if (!item) return;
    const className = classNameFromScratchName(item.name);
    let wrapped;
    try {
      wrapped = wrapScratchAsClass(item.source, className);
    } catch (err) {
      toast(err.message || "This scratch is empty.");
      return;
    }
    const dir = selectedDir() || "src";
    const values = await formDialog({
      title: "Promote to project",
      ok: "Create file",
      note: "Writes a real .java from this scratch. The pad stays on your deck.",
      fields: [{
        name: "path",
        label: "Path",
        value: (dir ? dir + "/" : "") + wrapped.mainClass + ".java"
      }]
    });
    if (!values) return;
    const path = values.path.trim().replace(/^\/+/, "");
    if (!path.endsWith(".java")) {
      toast("Promote path should end in .java.");
      return;
    }
    if (fileByPath(path)) return toast("There's already a file at " + path + ".");
    let content = wrapped.source;
    const pkg = packageFor(parentDir(path));
    if (pkg && !/^\s*package\s+/.test(content)) {
      content = "package " + pkg + ";\n\n" + content;
    }
    await writeNewFile(path, content);
    closeScratchMenu();
    toast("Promoted to " + path + ".");
  }

  function closeScratchMenu() {
    const menu = $("scratch-menu");
    if (menu) menu.hidden = true;
    if ($("scratch-more")) $("scratch-more").setAttribute("aria-expanded", "false");
  }

  function toggleScratchMenu() {
    const menu = $("scratch-menu");
    if (!menu) return;
    const open = menu.hidden;
    menu.hidden = !open;
    if ($("scratch-more")) $("scratch-more").setAttribute("aria-expanded", open ? "true" : "false");
  }

  function ensureScratchEditor() {
    if (cmScratch) return cmScratch;
    const host = $("scratch-editor");
    if (!host || typeof CodeMirror === "undefined") return null;
    const item = activeScratchItem();
    const saved = item && item.source != null ? item.source : SCRATCH_STARTER;
    cmScratch = CodeMirror(host, {
      value: saved,
      mode: "text/x-java",
      theme: "lark",
      lineNumbers: !(state.settings && state.settings.lineNumbers === false),
      gutters: ["CodeMirror-linenumbers"],
      indentUnit: (state.settings && state.settings.indentSize) || 4,
      tabSize: (state.settings && state.settings.indentSize) || 4,
      indentWithTabs: !!(state.settings && state.settings.indentWithTabs),
      lineWrapping: true,
      matchBrackets: true,
      autoCloseBrackets: { pairs: "()[]{}''\"\"", explode: "" },
      styleActiveLine: true,
      extraKeys: {
        "Enter": enterBetweenBrackets,
        "Ctrl-Enter": () => { runScratch().catch((err) => toast(err.message)); },
        "Cmd-Enter": () => { runScratch().catch((err) => toast(err.message)); },
        "Esc": () => { closeScratchMenu(); closeScratch(); }
      }
    });
    cmScratch.on("change", () => {
      if (scratchSwitching) return;
      syncEditorIntoActiveScratch();
    });
    if (window.LarkChromaticEditor) window.LarkChromaticEditor.setDocument(cmScratch, "ScratchPad.java");
    return cmScratch;
  }

  function restoreScratchPos() {
    const pad = $("scratch-pad");
    if (!pad) return;
    try {
      const raw = localStorage.getItem(SCRATCH_POS_KEY);
      if (!raw) return;
      const pos = JSON.parse(raw);
      if (typeof pos.left === "number" && typeof pos.top === "number") {
        pad.style.left = Math.max(0, pos.left) + "px";
        pad.style.top = Math.max(0, pos.top) + "px";
        pad.style.right = "auto";
        pad.style.bottom = "auto";
      }
      if (typeof pos.width === "number") pad.style.width = pos.width + "px";
      if (typeof pos.height === "number") pad.style.height = pos.height + "px";
    } catch (e) {}
  }

  function saveScratchPos() {
    const pad = $("scratch-pad");
    if (!pad || pad.hidden) return;
    const rect = pad.getBoundingClientRect();
    try {
      localStorage.setItem(SCRATCH_POS_KEY, JSON.stringify({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      }));
    } catch (e) {}
  }

  function bindScratchDrag() {
    const pad = $("scratch-pad");
    const handle = $("scratch-drag") || (pad && pad.querySelector(".scratch-head"));
    if (!pad || !handle || handle._larkDrag) return;
    handle._larkDrag = true;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button != null && event.button !== 0) return;
      if (event.target.closest("button, select, input, a")) return;
      const rect = pad.getBoundingClientRect();
      scratchDrag = {
        id: event.pointerId,
        ox: event.clientX - rect.left,
        oy: event.clientY - rect.top,
        w: rect.width,
        h: rect.height
      };
      pad.classList.add("dragging");
      pad.style.left = rect.left + "px";
      pad.style.top = rect.top + "px";
      pad.style.right = "auto";
      pad.style.bottom = "auto";
      try { handle.setPointerCapture(event.pointerId); } catch (e) {}
      event.preventDefault();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!scratchDrag || scratchDrag.id !== event.pointerId) return;
      const maxX = Math.max(0, window.innerWidth - scratchDrag.w);
      const maxY = Math.max(0, window.innerHeight - scratchDrag.h);
      const left = Math.min(maxX, Math.max(0, event.clientX - scratchDrag.ox));
      const top = Math.min(maxY, Math.max(0, event.clientY - scratchDrag.oy));
      pad.style.left = left + "px";
      pad.style.top = top + "px";
    });
    const endDrag = (event) => {
      if (!scratchDrag || (event && scratchDrag.id !== event.pointerId)) return;
      scratchDrag = null;
      pad.classList.remove("dragging");
      saveScratchPos();
    };
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
  }

  function bindScratchResize() {
    const pad = $("scratch-pad");
    const handle = $("scratch-resize");
    if (!pad || !handle || handle._larkResize) return;
    handle._larkResize = true;
    const minW = 280;
    const minH = 220;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button != null && event.button !== 0) return;
      const rect = pad.getBoundingClientRect();
      scratchResize = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        w: rect.width,
        h: rect.height,
        left: rect.left,
        top: rect.top
      };
      pad.classList.add("resizing");
      pad.style.left = rect.left + "px";
      pad.style.top = rect.top + "px";
      pad.style.right = "auto";
      pad.style.bottom = "auto";
      pad.style.width = rect.width + "px";
      pad.style.height = rect.height + "px";
      try { handle.setPointerCapture(event.pointerId); } catch (e) {}
      event.preventDefault();
      event.stopPropagation();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!scratchResize || scratchResize.id !== event.pointerId) return;
      const maxW = Math.max(minW, window.innerWidth - scratchResize.left - 8);
      const maxH = Math.max(minH, window.innerHeight - scratchResize.top - 8);
      const w = Math.min(maxW, Math.max(minW, scratchResize.w + (event.clientX - scratchResize.startX)));
      const h = Math.min(maxH, Math.max(minH, scratchResize.h + (event.clientY - scratchResize.startY)));
      pad.style.width = w + "px";
      pad.style.height = h + "px";
      if (cmScratch) cmScratch.refresh();
    });
    const endResize = (event) => {
      if (!scratchResize || (event && scratchResize.id !== event.pointerId)) return;
      scratchResize = null;
      pad.classList.remove("resizing");
      saveScratchPos();
      if (cmScratch) setTimeout(() => cmScratch.refresh(), 20);
    };
    handle.addEventListener("pointerup", endResize);
    handle.addEventListener("pointercancel", endResize);
  }

  async function openScratch() {
    const pad = $("scratch-pad");
    if (!pad) return;
    loadScratchDeck();
    const detached = detachedScratchWindows.get(scratchDeck.active);
    if (detached && !detached.closed) { detached.focus(); return; }
    if (await scratchOwnedElsewhere(scratchDeck.active)) { toast("This Scratch pad is open in another window."); return; }
    restoreScratchRecovery(activeScratchItem());
    pad.hidden = false;
    document.body.classList.add("scratch-open");
    restoreScratchPos();
    bindScratchDrag();
    bindScratchResize();
    renderScratchDeck();
    const editor = ensureScratchEditor();
    if (editor) {
      applyEditorPrefs(state.settings || {}, false);
      if (cmScratch) {
        cmScratch.setOption("lineNumbers", !(state.settings && state.settings.lineNumbers === false));
        const item = activeScratchItem();
        if (item && cmScratch.getValue() !== (item.source || "")) {
          scratchSwitching = true;
          cmScratch.setValue(item.source || "");
          scratchSwitching = false;
        }
        setTimeout(() => { cmScratch.refresh(); cmScratch.focus(); }, 40);
      }
    }
  }

  function closeScratch() {
    syncEditorIntoActiveScratch();
    closeScratchMenu();
    stopScratch().catch(() => {});
    const pad = $("scratch-pad");
    if (pad) pad.hidden = true;
    document.body.classList.remove("scratch-open");
  }

  function openDetachedScratch(item) {
    const existing = detachedScratchWindows.get(item.id);
    if (existing && !existing.closed) { existing.focus(); return true; }
    const geometry = item.windowGeometry || {};
    const width = Math.max(400, Math.min(Number(geometry.width) || 840, screen.availWidth));
    const height = Math.max(300, Math.min(Number(geometry.height) || 620, screen.availHeight));
    const screenLeft = Number(screen.availLeft) || 0;
    const screenTop = Number(screen.availTop) || 0;
    const left = Math.max(screenLeft, Math.min(Number(geometry.left) || screenLeft, screenLeft + screen.availWidth - width));
    const top = Math.max(screenTop, Math.min(Number(geometry.top) || screenTop, screenTop + screen.availHeight - height));
    const popup = window.open("scratch-window.html#" + encodeURIComponent(item.id), "lark-scratch-" + item.id, `popup,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (!popup) return false;
    detachedScratchWindows.set(item.id, popup);
    item.detached = true;
    persistScratchDeck();
    return true;
  }

  function detachScratch() {
    if (!navigator.locks || !navigator.locks.query) return toast("Detaching Scratch requires browser window-lock support.");
    const editor = ensureScratchEditor();
    const item = activeScratchItem();
    if (!editor || !item) return;
    syncEditorIntoActiveScratch();
    item.editorState = { selections: editor.listSelections(), scroll: editor.getScrollInfo(), history: editor.getHistory() };
    if (!openDetachedScratch(item)) return toast("Allow pop-up windows to detach Scratch.");
    $("scratch-pad").hidden = true;
    document.body.classList.remove("scratch-open");
  }

  window.addEventListener("message", event => {
    if (event.origin !== location.origin || !event.data || event.data.kind !== "lark-scratch") return;
    const message = event.data;
    const popup = detachedScratchWindows.get(message.id);
    if (!popup || event.source !== popup) return;
    const item = loadScratchDeck().items[message.id];
    if (!item) return;
    if (message.action === "ready") {
      popup.postMessage({ kind: "lark-scratch", action: "init", id: item.id, item, theme: document.documentElement.dataset.theme }, location.origin);
    } else if (message.action === "run") {
      runDetachedScratch(message.id, popup, message.source);
    } else if (message.action === "stop") {
      const run = detachedScratchRuns.get(message.id);
      if (run) { run.cancelled = true; if (run.id) api("POST", "/api/run/" + encodeURIComponent(run.id) + "/stop", {}).catch(() => {}); }
    } else if (message.action === "insert") {
      const editor = activeCm();
      if (!state.project || !activePath() || !editor || editor.getOption("readOnly") || editor.getOption("disableInput")) {
        return toast("Open a writable source editor before inserting Scratch text.");
      }
      if (typeof message.text !== "string" || !message.text) return;
      editor.replaceSelection(message.text, "around", "+input");
      toast("Inserted Scratch selection into " + activePath() + ".");
    } else if (message.action === "update" || message.action === "dock") {
      if (typeof message.source === "string") item.source = message.source;
      if (typeof message.name === "string") item.name = sanitizeScratchName(message.name);
      if (message.editorState) item.editorState = message.editorState;
      if (message.windowGeometry) item.windowGeometry = message.windowGeometry;
      if (typeof message.alwaysOnTop === "boolean") item.alwaysOnTop = message.alwaysOnTop;
      item.updatedAt = Date.now();
      persistScratchDeck();
      if (message.action === "dock") {
        item.detached = false;
        persistScratchDeck();
        const run = detachedScratchRuns.get(message.id);
        if (run) { run.cancelled = true; if (run.id) api("POST", "/api/run/" + encodeURIComponent(run.id) + "/stop", {}).catch(() => {}); }
        detachedScratchWindows.delete(message.id);
        (async () => {
          for (let attempt = 0; attempt < 20 && await scratchOwnedElsewhere(message.id); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
          await selectScratch(message.id);
          await openScratch();
          if (cmScratch && scratchOpen() && item.editorState) {
            scratchSwitching = true; cmScratch.setValue(item.source); scratchSwitching = false;
            try { cmScratch.setHistory(item.editorState.history); cmScratch.setSelections(item.editorState.selections); cmScratch.scrollTo(item.editorState.scroll.left, item.editorState.scroll.top); } catch (_) { /* Restore available state. */ }
            cmScratch.focus();
          }
        })();
      }
      renderScratchDeck();
    }
  });

  async function runDetachedScratch(id, popup, source) {
    if (detachedScratchRuns.has(id)) return;
    const run = { id: null, cancelled: false };
    detachedScratchRuns.set(id, run);
    const send = (output, done) => {
      if (!popup.closed) popup.postMessage({ kind: "lark-scratch", action: "run-status", id, output, done }, location.origin);
    };
    try {
      const wrapped = wrapScratchSource(typeof source === "string" ? source : "");
      const result = await api("POST", "/api/scratch/run", { source: wrapped.source, mainClass: wrapped.mainClass, args: "", stdin: "" });
      run.id = result.id;
      if (run.cancelled || popup.closed) await api("POST", "/api/run/" + encodeURIComponent(run.id) + "/stop", {});
      const poll = async () => {
        try {
          const job = await api("GET", "/api/run/" + encodeURIComponent(result.id));
          send(job.output || "", job.done);
          if (job.done || popup.closed) { detachedScratchRuns.delete(id); return; }
          setTimeout(poll, 200);
        } catch (error) { detachedScratchRuns.delete(id); send(error.message, true); }
      };
      poll();
    } catch (error) { detachedScratchRuns.delete(id); send(error.message || "Scratch run failed.", true); }
  }

  function toggleScratch() {
    if (scratchOpen()) closeScratch();
    else openScratch();
  }

  function copyScratchAll() {
    const editor = ensureScratchEditor();
    if (!editor) return;
    const text = editor.getValue();
    const item = activeScratchItem();
    const label = item ? item.name : "Scratch";
    const done = () => toast(text.trim() ? ("“" + label + "” copied.") : "Scratch is empty.");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {
        editor.execCommand("selectAll");
        document.execCommand("copy");
        done();
      });
    } else {
      editor.execCommand("selectAll");
      document.execCommand("copy");
      done();
    }
  }

  function clearScratch() {
    const editor = ensureScratchEditor();
    if (!editor) return;
    editor.setValue("");
    syncEditorIntoActiveScratch();
    editor.focus();
    closeScratchMenu();
    toast("Cleared “" + (activeScratchItem() && activeScratchItem().name) + "”.");
  }

  async function scratchMenuAction(act) {
    if (act === "new") return newScratch();
    if (act === "rename") return renameScratch();
    if (act === "duplicate") return duplicateScratch();
    if (act === "promote") return promoteScratch();
    if (act === "clear") return clearScratch();
    if (act === "delete") return deleteScratch();
    if (act === "restore-setting") {
      const enabled = localStorage.getItem("lark-scratch-restore-windows") !== "1";
      localStorage.setItem("lark-scratch-restore-windows", enabled ? "1" : "0");
      closeScratchMenu(); return toast("Restore Scratch windows on startup: " + (enabled ? "on" : "off"));
    }
    if (act === "restore-windows") { closeScratchMenu(); return restoreDetachedScratchWindows(); }
  }

  async function restoreDetachedScratchWindows() {
    if (!navigator.locks || !navigator.locks.query) return toast("Scratch window restoration requires browser window-lock support.");
    const deck = loadScratchDeck();
    let blocked = false;
    for (const id of deck.order) {
      const item = deck.items[id];
      if (!item) continue;
      restoreScratchRecovery(item);
      if (!item.detached || await scratchOwnedElsewhere(id)) continue;
      if (!openDetachedScratch(item)) blocked = true;
    }
    if (blocked) toast("Allow pop-ups, then choose Restore detached windows in Scratch.");
  }

  function closeExtras() {
    const panel = $("extras-panel");
    if (panel) panel.hidden = true;
    if ($("extras-uml")) $("extras-uml").hidden = true;
    if ($("extras-assign")) $("extras-assign").hidden = true;
  }

  function syncActiveIntoFiles() {
    if (!cm || !state.active) return;
    const file = fileByPath(state.active);
    if (file) file.content = cm.getValue();
  }

  function copyText(text, okMsg) {
    const done = () => toast(okMsg || "Copied.");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        done();
      });
    } else {
      toast("Clipboard unavailable.");
    }
  }

  function refreshUml() {
    const canvas = $("uml-canvas");
    if (!canvas || !window.LarkExtras) return;
    syncActiveIntoFiles();
    const result = window.LarkExtras.buildUml(state.files || []);
    canvas._plantuml = result.plantuml || "";
    canvas._svg = result.svg || "";
    if (result.empty) {
      canvas.innerHTML = "<p class=\"uml-empty\">No classes found yet. Open a project with <code>.java</code> files, then Refresh.</p>";
      return;
    }
    canvas.innerHTML = result.svg;
  }

  function openFlow(path, preferCursor = false) {
    closeExtras();
    if (path) { focusedEditor = "a"; openPath(path); }
    window.LarkFlow.open({
      project: () => state.project?.id || "scratch",
      files: () => state.files.filter(f => f.path.endsWith(".java")).map(f => ({ path: f.path, content: docs.get(f.path)?.getValue() ?? f.content ?? "" })),
      cursor: () => ({ path: activePath(), offset: activeCm()?.indexFromPos(activeCm().getCursor()) || 0 }),
      navigate: (file, start, end) => {
        focusedEditor = "a"; openPath(file);
        if (!cm) return;
        cm.setSelection(cm.posFromIndex(start), cm.posFromIndex(end));
        cm.scrollIntoView(cm.posFromIndex(start), 60);
      },
      resize: () => requestAnimationFrame(() => { cm?.refresh(); cmB?.refresh(); })
    }, preferCursor || !!path);
  }

  function openExtras(kind) {
    if (kind === "flow") return openFlow();
    const panel = $("extras-panel");
    if (!panel) return;
    panel.hidden = false;
    if ($("extras-uml")) $("extras-uml").hidden = kind !== "uml";
    if ($("extras-assign")) $("extras-assign").hidden = kind !== "assign";
    if ($("extras-title")) {
      $("extras-title").textContent = kind === "uml" ? "UML class diagram" : "Assignment helper";
    }
    if (kind === "uml") refreshUml();
    if (kind === "assign" && $("assign-input")) {
      setTimeout(() => $("assign-input").focus(), 40);
    }
  }

  function runAssignAnalyze() {
    const out = $("assign-out");
    if (!out || !window.LarkExtras) return;
    const text = ($("assign-input") && $("assign-input").value) || "";
    const result = window.LarkExtras.analyzeAssignment(text);
    if (result.error) {
      assignSketch = "";
      out.innerHTML = "<p class=\"muted\">" + result.error + "</p>";
      return;
    }
    assignSketch = result.sketch || "";
    out.innerHTML = (result.summaryHtml || "")
      + "<h4>Starter sketch</h4><pre>" + String(assignSketch)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</pre>";
  }

  function bindExtras() {
    if ($("menu-extras")) {
      $("menu-extras").addEventListener("click", (event) => {
        const btn = event.target.closest("[data-extra]");
        const kind = btn && btn.dataset.extra;
        if (!kind) return;
        closePopovers();
        openExtras(kind);
      });
    }
    if ($("extras-close")) $("extras-close").addEventListener("click", () => closeExtras());
    if ($("extras-panel")) {
      $("extras-panel").addEventListener("click", (event) => {
        if (event.target === $("extras-panel")) closeExtras();
      });
    }
    if ($("uml-refresh")) $("uml-refresh").addEventListener("click", () => refreshUml());
    if ($("uml-copy")) {
      $("uml-copy").addEventListener("click", () => {
        const canvas = $("uml-canvas");
        const text = (canvas && canvas._plantuml) || "";
        if (!text) return toast("Nothing to copy — generate a diagram first.");
        copyText(text, "PlantUML copied.");
      });
    }
    if ($("uml-svg")) {
      $("uml-svg").addEventListener("click", () => {
        const canvas = $("uml-canvas");
        const text = (canvas && canvas._svg) || "";
        if (!text) return toast("Nothing to copy — generate a diagram first.");
        copyText(text, "SVG copied.");
      });
    }
    if ($("assign-analyze")) $("assign-analyze").addEventListener("click", () => runAssignAnalyze());
    if ($("assign-copy")) {
      $("assign-copy").addEventListener("click", () => {
        if (!assignSketch) return toast("Summarize the assignment first.");
        copyText(assignSketch, "Class sketch copied.");
      });
    }
    if ($("assign-insert")) {
      $("assign-insert").addEventListener("click", () => {
        if (!assignSketch) return toast("Summarize the assignment first.");
        if (!state.project || !state.active) {
          toast("Open a project file first, then insert.");
          return;
        }
        insertAtCursor(assignSketch);
        closeExtras();
        toast("Sketch inserted.");
      });
    }
  }

  /**
   * Turn pad text into a runnable compilation unit.
   * Statements → wrapped in ScratchPad.main; imports kept at top.
   * Full classes with main are left alone so advanced scratch still works.
   */
  function wrapScratchSource(raw) {
    const text = (raw || "").replace(/\r\n/g, "\n");
    if (!text.trim()) throw new Error("Scratch pad is empty.");
    const hasMain = /\b(?:public\s+)?static\s+void\s+main\s*\(\s*String\s*/.test(text);
    const classMatch = text.match(/\bpublic\s+class\s+(\w+)/) || text.match(/\bclass\s+(\w+)/);
    if (hasMain && classMatch) {
      return { source: text, mainClass: classMatch[1] };
    }
    const imports = [];
    const rest = [];
    text.split("\n").forEach((line) => {
      if (/^\s*import\s+[\w.*]+\s*;\s*$/.test(line)) imports.push(line.trim());
      else if (/^\s*package\s+/.test(line)) { /* default package */ }
      else rest.push(line);
    });
    const body = rest.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
    let source = imports.length ? imports.join("\n") + "\n\n" : "";
    if (hasMain && !classMatch) {
      source += "public class ScratchPad {\n";
      body.split("\n").forEach((l) => { source += (l ? "  " + l : "") + "\n"; });
      source += "}\n";
      return { source: source, mainClass: "ScratchPad" };
    }
    source += "public class ScratchPad {\n";
    source += "  public static void main(String[] args) {\n";
    if (body) body.split("\n").forEach((l) => { source += "    " + l + "\n"; });
    else source += "    // Write some Java here\n";
    source += "  }\n}\n";
    return { source: source, mainClass: "ScratchPad" };
  }

  function renderScratchOut(text) {
    const pre = $("scratch-out");
    if (!pre) return;
    const nearBottom = pre.scrollTop === 0 || (pre.scrollHeight - pre.scrollTop - pre.clientHeight) < 80;
    if (!text) {
      pre.textContent = "Run this scratch — output stays here.";
      return;
    }
    pre.textContent = text;
    if (nearBottom || text.includes("— exited ")) {
      pre.scrollTop = pre.scrollHeight;
    }
  }

  function setScratchRunning(running, acceptsInput) {
    const btn = $("scratch-run");
    if (btn) btn.textContent = running ? "Stop" : "Run";
    const reply = $("scratch-reply");
    if (!reply) return;
    const show = !!(running && acceptsInput);
    reply.hidden = !show;
    if (show) {
      const input = $("scratch-input");
      if (input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 40);
    }
  }

  async function sendScratchInput() {
    if (!state.scratchJob || state.scratchJob.done) return toast("Run this scratch first.");
    const input = $("scratch-input");
    if (!input) return;
    const text = input.value;
    input.value = "";
    try {
      await api("POST", "/api/run/" + state.scratchJob.id + "/input", { text: text });
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    } catch (err) {
      toast(err.message);
    }
  }

  async function pollScratch(id) {
    try {
      const job = await api("GET", "/api/run/" + id);
      state.scratchJob = job;
      renderScratchOut(job.output || "");
      if (job.done) {
        setScratchRunning(false, false);
        state.scratchPoll = null;
        return;
      }
      setScratchRunning(true, job.acceptsInput !== false && job.phase === "run");
      state.scratchPoll = setTimeout(() => pollScratch(id), 200);
    } catch (err) {
      setScratchRunning(false, false);
      state.scratchPoll = null;
      toast(err.message);
    }
  }

  async function stopScratch() {
    if (state.scratchPoll) {
      clearTimeout(state.scratchPoll);
      state.scratchPoll = null;
    }
    if (state.scratchJob && !state.scratchJob.done) {
      try {
        await api("POST", "/api/run/" + state.scratchJob.id + "/stop", {});
      } catch (err) {
        /* best-effort */
      }
    }
    setScratchRunning(false, false);
  }

  async function runScratch() {
    const editor = ensureScratchEditor();
    if (!editor) return;
    if (state.scratchJob && !state.scratchJob.done) {
      await stopScratch();
      return;
    }
    let wrapped;
    try {
      wrapped = wrapScratchSource(editor.getValue());
    } catch (err) {
      toast(err.message || "Scratch pad is empty.");
      return;
    }
    if (state.scratchPoll) {
      clearTimeout(state.scratchPoll);
      state.scratchPoll = null;
    }
    setScratchRunning(true, false);
    renderScratchOut("— Scratch —\n");
    try {
      const data = await api("POST", "/api/scratch/run", {
        source: wrapped.source,
        mainClass: wrapped.mainClass,
        args: ($("args") && $("args").value) || "",
        stdin: ""
      });
      state.scratchJob = { id: data.id, done: false };
      pollScratch(data.id);
    } catch (err) {
      setScratchRunning(false, false);
      toast(err.message);
    }
  }

  function editorFontPx(fontSize, zoom) {
    const base = Math.min(24, Math.max(11, Math.round(Number(fontSize) || 14)));
    const scale = Math.min(150, Math.max(80, Math.round((Number(zoom) || 100) / 5) * 5));
    return Math.min(28, Math.max(11, Math.round(base * (scale / 100))));
  }

  /** Drop CodeMirror measurement caches so the caret matches glyphs after font changes. */
  function refreshEditorMetrics(editor, px) {
    if (!editor) return;
    const wrap = editor.getWrapperElement();
    if (wrap) wrap.style.fontSize = px + "px";
    try {
      if (editor.display) {
        editor.display.cachedCharWidth = null;
        editor.display.cachedTextHeight = null;
        editor.display.maxLineChanged = true;
      }
    } catch (e) {}
    editor.refresh();
  }

  function refreshAllEditors() {
    const px = editorFontPx(
      state.settings && state.settings.fontSize,
      state.settings && state.settings.zoom
    );
    refreshEditorMetrics(cm, px);
    refreshEditorMetrics(cmB, px);
    requestAnimationFrame(() => {
      refreshEditorMetrics(cm, px);
      refreshEditorMetrics(cmB, px);
    });
  }

  function applyPanelScale(name, value) {
    const v = Math.max(80, Math.min(140, Math.round(Number(value) || 100)));
    document.documentElement.style.setProperty("--scale-" + name, String(v / 100));
    try { localStorage.setItem("lark-panel-scale-" + name, String(v)); } catch (_) {}
    if (!state.settings) state.settings = {};
    const keyMap = { files: "scaleFiles", outline: "scaleOutline", console: "scaleConsole", assist: "scaleAssist" };
    if (keyMap[name]) state.settings[keyMap[name]] = v;
  }

  function applyDisplay(opts, save) {
    if (!state.settings) state.settings = {};
    let fontSize = Number(opts && opts.fontSize != null ? opts.fontSize : state.settings.fontSize || 14);
    let zoom = Number(opts && opts.zoom != null ? opts.zoom : state.settings.zoom || 100);
    let uiFontSize = Number(opts && opts.uiFontSize != null ? opts.uiFontSize : (state.settings.uiFontSize || 16));
    if (!Number.isFinite(fontSize)) fontSize = 14;
    if (!Number.isFinite(zoom)) zoom = 100;
    if (!Number.isFinite(uiFontSize)) uiFontSize = 16;
    fontSize = Math.min(40, Math.max(10, Math.round(fontSize)));
    zoom = Math.min(150, Math.max(80, Math.round(zoom / 5) * 5));
    uiFontSize = Math.min(18, Math.max(12, Math.round(uiFontSize)));
    state.settings.fontSize = fontSize;
    state.settings.zoom = zoom;
    state.settings.uiFontSize = uiFontSize;
    // Editor scale only — never CSS zoom on #workspace (that shifted trays and misaligned the caret).
    const px = editorFontPx(fontSize, zoom);
    document.documentElement.style.setProperty("--editor-font-size", px + "px");
    document.documentElement.style.fontSize = uiFontSize + "px";
    document.documentElement.style.removeProperty("zoom");
    document.body.style.removeProperty("zoom");
    const workspace = $("workspace");
    if (workspace) {
      workspace.style.removeProperty("zoom");
      workspace.style.removeProperty("transform");
    }
    refreshAllEditors();
    if (save) {
      api("PUT", "/api/settings", { fontSize: fontSize, zoom: zoom, uiFontSize: uiFontSize }).catch((err) => toast(err.message));
      if (settingsView) settingsView.syncFromPayload({ values: state.settings });
    }
    const settingsPop = $("menu-settings");
    if (settingsPop && !settingsPop.hidden && $("settings")) placePopover(settingsPop, $("settings"));
  }

  function applyEditorPrefs(opts, save) {
    if (!state.settings) state.settings = {};
    const next = Object.assign({}, state.settings, opts || {});
    let family = next.fontFamily || "jetbrains";
    if (!FONT_STACKS[family]) family = "jetbrains";
    let indentSize = Number(next.indentSize);
    if (indentSize !== 2 && indentSize !== 4 && indentSize !== 8) indentSize = 4;
    let delay = Number(next.autoSaveDelayMs);
    if (delay !== 300 && delay !== 800 && delay !== 1500) delay = 800;
    const ligatures = next.ligatures !== false;
    const indentWithTabs = !!next.indentWithTabs;
    const lineWrapping = !!next.lineWrapping;
    const lineNumbers = next.lineNumbers !== false;
    const trayOutlines = next.trayOutlines !== false;
    const autoSave = next.autoSave !== false;
    const formatOnSave = !!next.formatOnSave;
    const breadcrumbs = next.breadcrumbs !== false;
    const restoreLastSession = next.restoreLastSession !== false;
    const uiDensity = ["compact", "comfortable", "spacious"].includes(next.uiDensity) ? next.uiDensity : "comfortable";
    const editorLineHeight = ["tight", "balanced", "relaxed"].includes(next.editorLineHeight) ? next.editorLineHeight : "balanced";
    const commentItalics = next.commentItalics !== false;
    const paramItalics = !!next.paramItalics;
    const rainbowBrackets = next.rainbowBrackets !== false;
    const indentGuides = next.indentGuides !== false;
    const stickyScroll = !!next.stickyScroll;
    const relativeLineNumbers = !!next.relativeLineNumbers;
    const whitespaceMode = ["none", "selection", "all"].includes(next.whitespaceMode) ? next.whitespaceMode : "selection";
    const simplifyCompilerOutput = !!next.simplifyCompilerOutput;
    const terminalShell = ["auto", "powershell", "pwsh", "cmd", "bash", "sh"].includes(next.terminalShell) ? next.terminalShell : "auto";
    const terminalFontSize = Math.max(11, Math.min(22, Math.round(Number(next.terminalFontSize) || 13)));
    const terminalScrollback = Math.max(500, Math.min(20000, Math.round(Number(next.terminalScrollback) || 5000)));
    const terminalPrivateDefault = !!next.terminalPrivateDefault;
    const defaultBuildMode = next.defaultBuildMode === "standard" ? "standard" : "smartbuild";
    const defaultJvmArgs = typeof next.defaultJvmArgs === "string" ? next.defaultJvmArgs : "";
    const shareDisplayName = typeof next.shareDisplayName === "string" ? next.shareDisplayName : "";
    const shareBird = typeof next.shareBird === "string" && next.shareBird ? next.shareBird : "classic";
    const shareShowPositions = next.shareShowPositions !== false;

    state.settings.fontFamily = family;
    state.settings.ligatures = ligatures;
    state.settings.indentSize = indentSize;
    state.settings.indentWithTabs = indentWithTabs;
    state.settings.lineWrapping = lineWrapping;
    state.settings.lineNumbers = lineNumbers;
    state.settings.trayOutlines = trayOutlines;
    state.settings.autoSave = autoSave;
    state.settings.autoSaveDelayMs = delay;
    state.settings.formatOnSave = formatOnSave;
    state.settings.breadcrumbs = breadcrumbs;
    state.settings.restoreLastSession = restoreLastSession;
    state.settings.uiDensity = uiDensity;
    state.settings.editorLineHeight = editorLineHeight;
    state.settings.commentItalics = commentItalics;
    state.settings.paramItalics = paramItalics;
    state.settings.rainbowBrackets = rainbowBrackets;
    state.settings.indentGuides = indentGuides;
    state.settings.stickyScroll = stickyScroll;
    state.settings.relativeLineNumbers = relativeLineNumbers;
    state.settings.whitespaceMode = whitespaceMode;
    state.settings.simplifyCompilerOutput = simplifyCompilerOutput;
    state.settings.terminalShell = terminalShell;
    state.settings.terminalFontSize = terminalFontSize;
    state.settings.terminalScrollback = terminalScrollback;
    state.settings.terminalPrivateDefault = terminalPrivateDefault;
    state.settings.defaultBuildMode = defaultBuildMode;
    state.settings.defaultJvmArgs = defaultJvmArgs;
    state.settings.shareDisplayName = shareDisplayName;
    state.settings.shareBird = shareBird;
    state.settings.shareShowPositions = shareShowPositions;
    state.settings.intelEnabled = next.intelEnabled !== false;
    state.settings.quickFixEnabled = next.quickFixEnabled !== false;
    state.settings.quickFixStrength = ["conservative", "balanced", "aggressive"].includes(next.quickFixStrength)
      ? next.quickFixStrength : "balanced";
    state.settings.intelExplainEnabled = next.intelExplainEnabled !== false;
    state.settings.intelLightbulbs = next.intelLightbulbs !== false;
    state.settings.intelInlineDiagnostics = next.intelInlineDiagnostics !== false;
    state.settings.intelPreviews = next.intelPreviews !== false;
    state.settings.intelBackgroundValidation = next.intelBackgroundValidation !== false;
    state.settings.intelQualitySuggestions = next.intelQualitySuggestions !== false;
    state.settings.intelUnusedImports = next.intelUnusedImports !== false;
    const intelDelay = Math.max(150, Math.min(2000, Number(next.intelDelayMs) || 450));
    state.settings.intelDelayMs = intelDelay;
    if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
    state.settings.minimapEnabled = !!next.minimapEnabled;
    state.settings.minimapWidth = [64, 96, 128].includes(Number(next.minimapWidth)) ? Number(next.minimapWidth) : 96;
    state.settings.minimapSide = next.minimapSide === "left" ? "left" : "right";
    state.settings.minimapSyntax = next.minimapSyntax !== false;
    state.settings.minimapMarkers = next.minimapMarkers !== false;
    for (const ed of [cm, cmB]) if (ed && ed._larkMinimap) ed._larkMinimap.configure(minimapOptions());

    document.documentElement.dataset.font = family;
    document.documentElement.style.setProperty("--mono", FONT_STACKS[family]);
    document.documentElement.style.setProperty("--font", FONT_STACKS[family]);
    document.documentElement.style.setProperty("--terminal-font-size", terminalFontSize + "px");
    document.body.classList.toggle("no-ligatures", !ligatures);
    document.body.classList.toggle("tray-outlines", trayOutlines);

    if (opts && "scaleFiles" in opts) applyPanelScale("files", opts.scaleFiles);
    if (opts && "scaleOutline" in opts) applyPanelScale("outline", opts.scaleOutline);
    if (opts && "scaleConsole" in opts) applyPanelScale("console", opts.scaleConsole);
    if (opts && "scaleAssist" in opts) applyPanelScale("assist", opts.scaleAssist);

    try {
      localStorage.setItem("lark-share-display-name", shareDisplayName);
      localStorage.setItem("lark-share-show-positions", String(shareShowPositions));
    } catch (_) {}
    if (opts && "shareBird" in opts && window.LarkBirds?.save) {
      window.LarkBirds.save(shareBird);
    }
    window.LarkShareEditing?.refreshPositions?.();

    if ($("terminal-sensitive") && opts && "terminalPrivateDefault" in opts) {
      $("terminal-sensitive").checked = terminalPrivateDefault;
      if ($("terminal-input")) $("terminal-input").type = terminalPrivateDefault ? "password" : "text";
    }
    if (CHROMATIC) {
      CHROMATIC.applyToDocument(document, activeThemeState());
    }
    if (window.LarkChromaticEditor) {
      window.LarkChromaticEditor.configure({
        rainbowBrackets,
        indentGuides,
        stickyScroll,
        relativeLineNumbers,
        whitespaceMode
      }, [cm, cmB, cmScratch]);
    }
    syncConsoleOutputMode();
    syncSmartBuildUi();
    updateEditorBreadcrumbs(isVirtualTab(state.active) ? null : state.active, activeCm());

    if (cm) {
      const spaces = indentWithTabs ? "\t" : " ".repeat(indentSize);
      cm.setOption("indentUnit", indentSize);
      cm.setOption("tabSize", indentSize);
      cm.setOption("indentWithTabs", indentWithTabs);
      cm.setOption("lineWrapping", lineWrapping);
      cm.setOption("lineNumbers", lineNumbers);
      cm.setOption("extraKeys", Object.assign({}, cm.getOption("extraKeys"), {
        Tab: function (editor) {
          if (editor.somethingSelected()) editor.indentSelection("add");
          else editor.replaceSelection(spaces, "end");
        }
      }));
    }
    if (cmB) {
      cmB.setOption("indentUnit", indentSize);
      cmB.setOption("tabSize", indentSize);
      cmB.setOption("indentWithTabs", indentWithTabs);
      cmB.setOption("lineWrapping", lineWrapping);
      cmB.setOption("lineNumbers", lineNumbers);
      cmB.setOption("extraKeys", editorExtraKeys());
    }
    if (cmScratch) {
      cmScratch.setOption("indentUnit", indentSize);
      cmScratch.setOption("tabSize", indentSize);
      cmScratch.setOption("indentWithTabs", indentWithTabs);
      cmScratch.setOption("lineNumbers", lineNumbers);
    }
    refreshAllEditors();
    if (cmScratch) cmScratch.refresh();

    if (save) {
      api("PUT", "/api/settings", {
        fontFamily: family,
        ligatures: ligatures,
        indentSize: indentSize,
        indentWithTabs: indentWithTabs,
        lineWrapping: lineWrapping,
        lineNumbers: lineNumbers,
        minimapEnabled: state.settings.minimapEnabled,
        minimapWidth: state.settings.minimapWidth,
        minimapSide: state.settings.minimapSide,
        minimapSyntax: state.settings.minimapSyntax,
        minimapMarkers: state.settings.minimapMarkers,
        trayOutlines: trayOutlines,
        autoSave: autoSave,
        autoSaveDelayMs: delay,
        formatOnSave: formatOnSave,
        breadcrumbs: breadcrumbs,
        restoreLastSession: restoreLastSession,
        uiDensity: uiDensity,
        editorLineHeight: editorLineHeight,
        commentItalics: commentItalics,
        paramItalics: paramItalics,
        rainbowBrackets: rainbowBrackets,
        indentGuides: indentGuides,
        stickyScroll: stickyScroll,
        relativeLineNumbers: relativeLineNumbers,
        whitespaceMode: whitespaceMode,
        simplifyCompilerOutput: simplifyCompilerOutput
      }).catch((err) => toast(err.message));
      if (settingsView) settingsView.syncFromPayload({ values: state.settings });
    }
  }

  function bumpZoom(delta) {
    const current = state.settings && state.settings.zoom ? state.settings.zoom : 100;
    applyDisplay({ zoom: current + delta }, true);
  }

  function bumpFont(delta) {
    const current = state.settings && state.settings.fontSize ? state.settings.fontSize : 14;
    applyDisplay({ fontSize: current + delta }, true);
  }

  function resetDisplaySize() {
    applyDisplay({ fontSize: 14, zoom: 100 }, true);
    document.documentElement.style.setProperty("--files-w", "260px");
    document.documentElement.style.setProperty("--console-h", "188px");
    document.documentElement.style.setProperty("--outline-h", "180px");
    savePanels();
    refreshAllEditors();
    toast("Font, scale, and panels reset.");
  }

  function fileByPath(path) {
    return state.files.find((file) => file.path === path);
  }

  function parsedFile(file) {
    if ((file.content || "").length > 400000) return { pkg: "", symbols: [], mains: [], warnings: [], imports: [], types: [] };
    const hit = parsedCache.get(file.path);
    if (hit && hit.source === file.content) return hit.result;
    const result = window.LarkJava.parseJava(file.content || "");
    parsedCache.set(file.path, { source: file.content, result: result });
    return result;
  }

  function modeFor(path) {
    // text/x-java is remapped to the Lua tokenizer (lark-java) when Fengari loads.
    return path.endsWith(".java") ? "text/x-java" : window.LarkExtensions.modeFor(path);
  }

  function parentDir(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i);
  }

  function selectedDir() {
    if (!state.selected) return "src";
    if (state.dirs.includes(state.selected)) return state.selected;
    return parentDir(state.selected) || "src";
  }

  function packageFor(dir) {
    if (dir === "src") return "";
    if (dir.startsWith("src/")) return dir.slice(4).replaceAll("/", ".");
    return "";
  }

  function ensureEditor() {
    if (cm) return;
    cm = CodeMirror($("editor"), {
      value: "",
      mode: "text/x-java",
      theme: "lark",
      lineNumbers: !(state.settings && state.settings.lineNumbers === false),
      gutters: ["CodeMirror-linenumbers", "breakpoints", "lark-bookmarks"],
      indentUnit: 4,
      tabSize: 4,
      indentWithTabs: false,
      lineWrapping: !!(state.settings && state.settings.lineWrapping),
      matchBrackets: true,
      // Do not auto-pair /* */ — that fights IntelliJ-style /** Javadoc expansion.
      autoCloseBrackets: { pairs: "()[]{}''\"\"", explode: "" },
      styleActiveLine: true,
      hintOptions: { completeSingle: false, closeOnUnfocus: true },
      extraKeys: editorExtraKeys()
    });
    wireEditor(cm, "a");
    if (window.LarkChromaticEditor) window.LarkChromaticEditor.attach(cm);
    cm.on("inputRead", (editor, change) => {
      if (suppress || !state.active || !change || !change.text) return;
      const typed = change.text.join("");
      // Show options while typing — never auto-insert the first match.
      if (!typed || !/[A-Za-z0-9_.$]/.test(typed)) return;
      if (editor.state.completionActive) return;
      CodeMirror.showHint(editor, completeHintSuggest, {
        completeSingle: false,
        closeOnUnfocus: true
      });
    });
    cm.on("change", (editor, change) => {
      if (suppress || !state.active) return;
      if (change.origin !== "+share") maybeExpandJavadoc(editor, change);
      const path = state.active;
      if (window.LarkIntel) window.LarkIntel.bumpVersion(path);
      const file = fileByPath(path);
      if (file) file.content = cm.getValue();
      const wasDirty = state.dirty.has(path);
      state.dirty.add(path);
      if (!wasDirty) renderTabs();
      clearMarks();
      scheduleSave(path);
      scheduleEditorAnalysis();
      scheduleCompileCheck();
      if (state.settings && state.settings.autoSave === false) setSaveStatus("Unsaved");
      else setSaveStatus("Saving…");
    });
    cm.on("cursorActivity", () => {
      const cursor = cm.getCursor();
      $("status-cursor").textContent = "Ln " + (cursor.line + 1) + ", Col " + (cursor.ch + 1);
      updateSignatureHelp();
      updateBraceGuide(cm);
      if (window.LarkQuickFixUI) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
    });
    cm.on("scroll", () => {
      if (window.LarkQuickFixUI) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
    });
    if (window.LarkQuickFixUI) {
      window.LarkQuickFixUI.bindEditorHover(cm, () => state.active, () => allProblems());
    }
  }

  function enterBetweenBrackets(editor) {
    if (editor.getOption("readOnly") || editor.getOption("disableInput")) return CodeMirror.Pass;
    const selections = editor.listSelections();
    const primary = editor.getCursor();
    const primaryIndex = Math.max(0, selections.findIndex(({ head }) =>
      head.line === primary.line && head.ch === primary.ch));
    const pairs = { "{": "}", "[": "]", "(": ")" };
    const increment = editor.getOption("indentWithTabs")
      ? "\t" : " ".repeat(editor.getOption("indentUnit"));
    const newline = editor.lineSeparator() || "\n";
    const edits = selections.map(selection => {
      if (!selection.empty()) return null;
      const cursor = selection.head;
      const line = editor.getLine(cursor.line);
      const left = line.slice(0, cursor.ch).match(/([{\[(])[ \t]*$/);
      const right = line.slice(cursor.ch).match(/^[ \t]*([}\])])/);
      if (!left || !right || pairs[left[1]] !== right[1]) return null;
      const type = editor.getTokenTypeAt(CodeMirror.Pos(cursor.line, left.index + 1)) || "";
      if (/\b(string|comment)\b/.test(type)) return null;
      const base = line.match(/^[ \t]*/)[0];
      const inner = base + increment;
      return {
        from: CodeMirror.Pos(cursor.line, left.index + 1),
        to: CodeMirror.Pos(cursor.line, cursor.ch + right[0].length - 1),
        text: newline + inner + newline + base,
        inner
      };
    });
    if (edits.some(edit => !edit)) return CodeMirror.Pass;
    editor.operation(() => {
      editor.setSelections(edits.map(edit => ({ anchor: edit.from, head: edit.to })), primaryIndex);
      editor.replaceSelections(edits.map(edit => edit.text), "end", "+input");
      editor.setSelections(editor.listSelections().map((selection, index) => {
        const position = CodeMirror.Pos(selection.head.line - 1, edits[index].inner.length);
        return { anchor: position, head: position };
      }), primaryIndex);
      editor.scrollIntoView(null, 40);
    });
  }

  function editorExtraKeys() {
    return {
      "Tab": function (editor) {
        if (editor.somethingSelected()) editor.indentSelection("add");
        else {
          const n = (state.settings && state.settings.indentSize) || 4;
          const spaces = (state.settings && state.settings.indentWithTabs) ? "\t" : " ".repeat(n);
          editor.replaceSelection(spaces, "end");
        }
      },
      "Shift-Tab": "indentLess",
      "Enter": function (editor) {
        if (tryExpandJavadoc(editor)) return;
        return enterBetweenBrackets(editor);
      },
      "Ctrl-/": "toggleComment",
      "Cmd-/": "toggleComment",
      "Ctrl-F": "find",
      "Cmd-F": "find",
      "Ctrl-H": "replace",
      "Ctrl-Space": (editor) => CodeMirror.showHint(editor, completeHintFull, {
        completeSingle: false,
        closeOnUnfocus: true
      }),
      "Cmd-Space": (editor) => CodeMirror.showHint(editor, completeHintFull, {
        completeSingle: false,
        closeOnUnfocus: true
      })
    };
  }

  function wireEditor(editor, which) {
    if (!editor || editor._larkWired) return;
    editor._larkWired = true;
    editor.on("keydown", (_ed, event) => {
      if (window.LarkCommands && window.LarkCommands.dispatchKeyEvent(event)) {
        event.codemirrorIgnore = true;
      }
    });
    editor.on("changes", () => window.LarkFlow?.changed());
    editor.on("beforeChange", (ed, change) => {
      if (suppress) return;
      const path = which === "b" ? state.activeB : state.active;
      projectBookmarks().filter(item => item.path === path).forEach(item => {
        const mark = bookmarkMarks.get(item.id);
        const position = mark && mark.find();
        const removedWholeLine = change.from.line === change.to.line && position && position.line === change.from.line &&
          change.from.ch === 0 && change.to.ch >= ed.getLine(position.line).length && change.text.join("") === "";
        if (position && (removedWholeLine || (position.line >= change.from.line && position.line < change.to.line))) {
          mark.clear(); bookmarkMarks.delete(item.id); item.status = "unresolved";
        }
      });
    });
    editor.on("changes", () => {
      const path = which === "b" ? state.activeB : state.active;
      const project = bookmarkKey();
      if (!path || !project || !projectBookmarks().some(item => item.path === path)) return;
      clearTimeout(bookmarkSaveTimers.get(editor));
      bookmarkSaveTimers.set(editor, setTimeout(() => {
        bookmarkSaveTimers.delete(editor);
        if (bookmarkKey() !== project || (which === "b" ? state.activeB : state.active) !== path) return;
        updateBookmarkPositions(path, editor);
        paintBookmarks(path, editor);
      }, 400));
    });
    editor.on("cursorActivity", () => {
      window.LarkFlow?.cursor();
      if (which === "a") updateEditorBreadcrumbs(state.active, editor);
    });
    editor.on("gutterClick", (ed, line, gutter, event) => {
      if (event && event.button !== 0) return;
      if (event && event.target && event.target.closest && event.target.closest(".bookmark-marker")) return;
      if (gutter === "lark-bookmarks") { toggleBookmark(ed, which === "b" ? state.activeB : state.active, line); return; }
      if (gutter !== "breakpoints" && gutter !== "CodeMirror-linenumbers") return;
      const path = which === "b" ? state.activeB : state.active;
      toggleBreakpoint(path, line + 1, ed);
    });
    editor.on("focus", () => { focusedEditor = which; });
    wireAssistDrop(editor);
    editor._larkMinimap = new window.LarkMinimap(editor, minimapOptions());
  }

  function minimapOptions() {
    const s = state.settings || {};
    return { enabled: !!s.minimapEnabled, width: s.minimapWidth || 96, side: s.minimapSide || "right", syntax: s.minimapSyntax !== false, markers: s.minimapMarkers !== false };
  }

  function activeCm() {
    return focusedEditor === "b" && cmB ? cmB : cm;
  }

  function activePath() {
    return focusedEditor === "b" && state.activeB ? state.activeB : state.active;
  }

  function pushRecent(path) {
    if (!path || isVirtualTab(path)) return;
    state.recent = [path].concat(state.recent.filter((p) => p !== path)).slice(0, 24);
    try { localStorage.setItem("lark-recent-files", JSON.stringify(state.recent)); } catch (e) {}
  }

  function loadRecent() {
    try {
      const raw = JSON.parse(localStorage.getItem("lark-recent-files") || "[]");
      state.recent = Array.isArray(raw) ? raw.filter((p) => typeof p === "string") : [];
    } catch (e) { state.recent = []; }
  }

  const bookmarkMarks = new Map();
  function invalidateBookmarkAnchors(path) {
    projectBookmarks().filter(item => item.path === path).forEach(item => {
      bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id); item.status = "unresolved";
    });
  }
  function repaintOpenBookmarks(path) {
    if (cm && state.active === path) paintBookmarks(path, cm);
    if (cmB && state.activeB === path) paintBookmarks(path, cmB);
    renderBookmarks();
  }
  const bookmarkSaveTimers = new Map();
  function flushBookmarkTimer(editor, path) {
    if (!editor || !bookmarkSaveTimers.has(editor)) return;
    clearTimeout(bookmarkSaveTimers.get(editor)); bookmarkSaveTimers.delete(editor);
    if (path) updateBookmarkPositions(path, editor);
  }
  window.addEventListener("beforeunload", () => {
    flushBookmarkTimer(cm, state.active);
    flushBookmarkTimer(cmB, state.activeB);
  });
  let bookmarkStorageError = false;
  function bookmarkKey() {
    return state.project && state.project.id !== "share-remote" ? "lark-bookmarks-v1:" + state.project.id : null;
  }
  function readBookmarks() {
    const key = bookmarkKey();
    if (!key) return [];
    try {
      const data = JSON.parse(localStorage.getItem(key) || '{"version":1,"items":[]}');
      if (data.version !== 1 || !Array.isArray(data.items) || data.items.some(item => !item || typeof item.path !== "string" || !item.anchor || typeof item.anchor.text !== "string")) {
        throw new Error("Invalid bookmark data");
      }
      bookmarkStorageError = false;
      return data.items;
    } catch (_) {
      bookmarkStorageError = true;
      toast("Bookmark data could not be read; it has been preserved.");
      return [];
    }
  }
  let bookmarkItems = [];
  let bookmarkProjectKey = null;
  function projectBookmarks() {
    const key = bookmarkKey();
    if (key !== bookmarkProjectKey) {
      bookmarkProjectKey = key;
      bookmarkItems = readBookmarks();
    }
    return bookmarkItems;
  }
  function saveBookmarks() {
    const key = bookmarkKey();
    if (!key || bookmarkStorageError) return;
    try { localStorage.setItem(key, JSON.stringify({ version: 1, items: projectBookmarks() })); }
    catch (_) { toast("Could not save bookmarks; check browser storage."); }
  }
  function updateBookmarkPositions(path, editor) {
    const entries = projectBookmarks().filter(item => item.path === path);
    entries.forEach(item => {
      const mark = bookmarkMarks.get(item.id);
      const position = mark && mark.find();
      if (!position) { if (mark) item.status = "unresolved"; return; }
      item.line = position.line;
      item.anchor = captureEditorAnchor(editor, position.line);
      item.status = "resolved";
    });
    if (editor._larkMinimap) editor._larkMinimap.setBookmarks(entries.filter(item => item.status === "resolved").map(item => item.line));
    saveBookmarks();
    renderBookmarks();
  }
  function captureEditorAnchor(editor, line) {
    const first = Math.max(0, line - 1);
    const last = Math.min(editor.lineCount() - 1, line + 1);
    const nearby = [];
    for (let index = first; index <= last; index++) nearby.push(editor.getLine(index));
    const anchor = window.LarkBookmarkAnchor.capture(nearby, line - first);
    anchor.line = line;
    return anchor;
  }
  function paintBookmarks(path, editor) {
    if (!editor || !path || !window.LarkBookmarkAnchor) return;
    editor.clearGutter("lark-bookmarks");
    const entries = projectBookmarks().filter(item => item.path === path);
    let lines = null, anchorIndex = null;
    entries.forEach(item => {
      let mark = bookmarkMarks.get(item.id);
      let position = mark && mark.find();
      if (!position) {
        if (!lines) {
          lines = Array.from({ length: editor.lineCount() }, (_, index) => editor.getLine(index));
          anchorIndex = window.LarkBookmarkAnchor.createIndex(lines);
        }
        const resolved = window.LarkBookmarkAnchor.resolve(lines, item.anchor, anchorIndex);
        item.status = resolved.status;
        if (resolved.status !== "resolved") return;
        item.line = resolved.line;
        mark = editor.getDoc().setBookmark({ line: item.line, ch: 0 }, { insertLeft: true });
        bookmarkMarks.set(item.id, mark);
        position = mark.find();
      }
      if (!position) return;
      const marker = document.createElement("span");
      marker.className = "bookmark-marker";
      marker.dataset.color = item.color || "blue";
      marker.textContent = ({ blue: "◆", green: "●", yellow: "▲", red: "■", purple: "★" })[item.color] || "◆";
      marker.title = (item.name || item.anchor.text || "Bookmark") + " — right-click for actions";
      marker.setAttribute("aria-label", marker.title);
      marker.addEventListener("click", event => { event.stopPropagation(); editBookmark(item); });
      marker.addEventListener("contextmenu", event => {
        event.preventDefault(); event.stopPropagation();
        showBookmarkContext(item, event.clientX, event.clientY);
      });
      editor.setGutterMarker(position.line, "lark-bookmarks", marker);
    });
    if (editor._larkMinimap) editor._larkMinimap.setBookmarks(entries.filter(item => item.status === "resolved").map(item => item.line));
    saveBookmarks();
    renderBookmarks();
  }
  async function toggleBookmark(editor, path, line) {
    if (!editor || !path || !bookmarkKey()) return toast("Open a local project file to bookmark it.");
    if (bookmarkStorageError) return toast("Bookmarks are unavailable until their stored data is repaired.");
    line = typeof line === "number" ? line : editor.getCursor().line;
    const items = projectBookmarks();
    const existing = items.find(item => item.path === path && (bookmarkMarks.get(item.id)?.find()?.line ?? item.line) === line && item.status !== "unresolved");
    if (existing) {
      bookmarkMarks.get(existing.id)?.clear();
      bookmarkMarks.delete(existing.id);
      items.splice(items.indexOf(existing), 1);
      saveBookmarks();
      paintBookmarks(path, editor);
    } else {
      const projectKey = bookmarkKey();
      const item = { id: crypto.randomUUID(), path, line, name: "", color: "blue", notes: "", group: "", anchor: captureEditorAnchor(editor, line), status: "resolved" };
      items.push(item);
      bookmarkMarks.set(item.id, editor.getDoc().setBookmark({ line, ch: 0 }, { insertLeft: true }));
      saveBookmarks();
      paintBookmarks(path, editor);
      const values = await formDialog({ title: "Name bookmark", ok: "Save", note: "Leave blank to use the code at this location.", fields: [
        { name: "name", label: "Name (optional)", value: "" }
      ] });
      if (!values || bookmarkKey() !== projectKey || !items.includes(item)) return;
      item.name = values.name.trim();
      saveBookmarks();
      if (activePath() === path && activeCm() === editor) paintBookmarks(path, editor);
      else renderBookmarks();
    }
  }
  function bookmarkGroupNames() {
    const key = bookmarkKey();
    if (!key) return [];
    try {
      const groups = JSON.parse(localStorage.getItem(key + ":groups") || "[]");
      if (!Array.isArray(groups) || groups.some(group => typeof group !== "string")) return [];
      return [...new Set(groups.concat(projectBookmarks().map(item => item.group).filter(Boolean)))].sort();
    } catch (_) { return []; }
  }
  async function editBookmark(item) {
    const key = bookmarkKey();
    const groups = bookmarkGroupNames();
    const values = await formDialog({ title: "Edit bookmark", ok: "Save", fields: [
      { name: "name", label: "Name", value: item.name || "" },
      { name: "group", label: "Group", type: "select", value: item.group || "", options: [["", "Ungrouped"], ...groups.map(group => [group, group])] },
      { name: "color", label: "Color", type: "select", value: item.color || "blue", options: ["blue", "green", "yellow", "red", "purple"] },
      { name: "notes", label: "Notes", value: item.notes || "" }
    ] });
    if (!values || bookmarkKey() !== key || !projectBookmarks().includes(item)) return;
    item.name = values.name.trim(); item.group = values.group; item.notes = values.notes.trim(); item.color = values.color;
    saveBookmarks();
    if (activePath() === item.path) paintBookmarks(item.path, activeCm()); else renderBookmarks();
  }
  function removeBookmark(item) {
    const items = projectBookmarks();
    const index = items.indexOf(item);
    if (index < 0) return;
    bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id);
    items.splice(index, 1); saveBookmarks();
    if (activePath() === item.path) paintBookmarks(item.path, activeCm()); else renderBookmarks();
  }
  async function reviewBookmark(item) {
    const key = bookmarkKey();
    const context = [item.anchor.before, item.anchor.text, item.anchor.after].filter(value => value !== null).join("\n");
    const values = await formDialog({ title: "Move bookmark", ok: "Move", note: "Saved context:\n" + (context || "(empty line)"), fields: [
      { name: "path", label: "Project file path", value: item.path },
      { name: "line", label: "Line number", value: String(item.line + 1) }
    ] });
    if (!values || bookmarkKey() !== key || !projectBookmarks().includes(item)) return;
    const file = fileByPath(values.path.trim()); const line = Number(values.line);
    if (!file || !Number.isInteger(line) || line < 1 || line > (file.content || "").split("\n").length) return toast("Choose an existing project file and line.");
    const oldPath = item.path;
    bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id);
    item.path = file.path; item.line = line - 1; item.status = "unresolved";
    if (activePath() === oldPath) paintBookmarks(oldPath, activeCm());
    openPath(file.path);
    bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id);
    item.anchor = captureEditorAnchor(cm, item.line); item.status = "resolved";
    bookmarkMarks.set(item.id, cm.getDoc().setBookmark({ line: item.line, ch: 0 }, { insertLeft: true }));
    saveBookmarks(); paintBookmarks(item.path, cm);
    cm.setCursor({ line: item.line, ch: 0 }); cm.scrollIntoView({ line: item.line, ch: 0 }, 80); cm.focus();
  }
  function showBookmarkContext(item, x, y) {
    const menu = $("bookmark-context");
    menu.hidden = false;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + "px";
    $("bookmark-context-edit").onclick = () => { menu.hidden = true; editBookmark(item); };
    $("bookmark-context-move").onclick = () => { menu.hidden = true; reviewBookmark(item); };
    $("bookmark-context-remove").onclick = () => { menu.hidden = true; removeBookmark(item); };
  }
  let bookmarkFilterProject = null;
  function bookmarkMatchesGroup(item) {
    const value = $("bookmark-group-filter")?.value || "all";
    return value === "all" || (value === "ungrouped" ? !item.group : value === "group:" + item.group);
  }
  function renderBookmarks() {
    const list = $("bookmark-list");
    if (!list) return;
    const filter = $("bookmark-group-filter"), key = bookmarkKey();
    if (filter) {
      const previous = bookmarkFilterProject === key ? filter.value : "all";
      bookmarkFilterProject = key;
      filter.replaceChildren();
      [["all", "All groups"], ["ungrouped", "Ungrouped"], ...bookmarkGroupNames().map(group => ["group:" + group, group])].forEach(([value, label]) => {
        const option = document.createElement("option"); option.value = value; option.textContent = label; filter.appendChild(option);
      });
      filter.value = [...filter.options].some(option => option.value === previous) ? previous : "all";
    }
    list.replaceChildren();
    const query = ($("bookmark-search")?.value || "").toLowerCase();
    let lastGroup = null, lastFile = null;
    const matchingBookmarks = projectBookmarks().filter(item => bookmarkMatchesGroup(item) && [item.name, item.path, item.anchor.text, item.group, item.notes].join(" ").toLowerCase().includes(query));
    if (!matchingBookmarks.length) {
      const empty = document.createElement("div");
      empty.className = "bookmark-empty";
      empty.textContent = query || (filter && filter.value !== "all") ? "No matching bookmarks" : "No bookmarks yet";
      list.appendChild(empty);
    }
    matchingBookmarks
      .slice().sort((a, b) => (a.group || "Ungrouped").localeCompare(b.group || "Ungrouped") || a.path.localeCompare(b.path) || a.line - b.line).forEach(item => {
      const group = item.group || "Ungrouped";
      if (group !== lastGroup) {
        const heading = document.createElement("div"); heading.className = "bookmark-group-heading"; heading.textContent = group;
        list.appendChild(heading); lastGroup = group; lastFile = null;
      }
      if (lastFile !== item.path) {
        const heading = document.createElement("div"); heading.className = "bookmark-file-heading";
        heading.textContent = item.path.replace(/^src\//, ""); list.appendChild(heading); lastFile = item.path;
      }
      const row = document.createElement("div");
      row.className = "bookmark-row";
      const button = document.createElement("button");
      button.type = "button";
      const displayPath = item.path.replace(/^src\//, "");
      const label = document.createElement("strong");
      const mark = document.createElement("span"); mark.className = "bookmark-marker"; mark.dataset.color = item.color || "blue";
      mark.textContent = ({ blue: "◆", green: "●", yellow: "▲", red: "■", purple: "★" })[item.color] || "◆";
      label.append(mark, document.createTextNode(" " + (item.name || item.anchor.text || item.path.split("/").pop())));
      const detail = document.createElement("small"); detail.textContent = displayPath + ":" + (item.line + 1) + (item.status !== "resolved" ? " · Location needs review" : "");
      button.append(label, detail);
      button.title = [displayPath, item.anchor.text, item.notes].filter(Boolean).join("\n");
      button.addEventListener("click", () => navigateBookmark(item));
      const edit = document.createElement("button");
      edit.type = "button"; edit.textContent = "Edit"; edit.title = "Edit bookmark";
      edit.addEventListener("click", () => editBookmark(item));
      const remove = document.createElement("button");
      remove.type = "button"; remove.textContent = "×"; remove.title = "Remove bookmark";
      remove.addEventListener("click", () => removeBookmark(item));
      if (item.status !== "resolved") {
        const relocate = document.createElement("button"); relocate.type = "button"; relocate.textContent = "Set here";
        relocate.textContent = "Review";
        relocate.title = "Review saved context and choose a new location";
        relocate.addEventListener("click", () => reviewBookmark(item));
        row.append(button, relocate, edit, remove);
      } else row.append(button, edit, remove);
      list.appendChild(row);
    });
  }
  function navigateBookmark(item) {
    if (!fileByPath(item.path)) return toast("Bookmark file is unavailable.");
    if (activePath() !== item.path) openPath(item.path);
    if (item.status !== "resolved") return toast("Bookmark location needs review.");
    const editor = activeCm();
    const doc = editor.getDoc();
    editor.setCursor({ line: item.line, ch: 0 }); editor.scrollIntoView({ line: item.line, ch: 0 }, 80); editor.focus();
    const handle = doc.addLineClass(item.line, "background", "bookmark-navigation-highlight");
    setTimeout(() => { try { doc.removeLineClass(handle, "background", "bookmark-navigation-highlight"); } catch (_) {} }, 1200);
  }
  function cycleBookmark(direction) {
    const path = activePath();
    const scope = $("bookmark-scope")?.value || "file";
    const items = projectBookmarks().filter(item => bookmarkMatchesGroup(item) && item.status === "resolved" && fileByPath(item.path) && (scope !== "file" || item.path === path)).sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    if (!items.length) return toast("No resolved bookmarks.");
    const line = activeCm()?.getCursor().line ?? 0;
    if (items.length === 1 && items[0].path === path && items[0].line === line) return;
    const next = direction > 0 ? items.find(item => item.path > path || (item.path === path && item.line > line)) : [...items].reverse().find(item => item.path < path || (item.path === path && item.line < line));
    navigateBookmark(next || (direction > 0 ? items[0] : items[items.length - 1]));
  }
  async function manageBookmarkGroups() {
    const key = bookmarkKey();
    if (!key) return toast("Open a local project first.");
    const groupKey = key + ":groups";
    while (bookmarkKey() === key) {
      let groups;
      try {
        groups = JSON.parse(localStorage.getItem(groupKey) || "[]");
        if (!Array.isArray(groups) || groups.some(group => typeof group !== "string")) throw new Error();
      } catch (_) { return toast("Bookmark groups could not be read; stored data was preserved."); }
      groups = [...new Set(groups.concat(projectBookmarks().map(item => item.group).filter(Boolean)))].sort((a, b) => a.localeCompare(b));
      const result = formDialog({ title: "Bookmark groups", ok: "Create group", note: "Deleting a group keeps its bookmarks.", fields: [
        { name: "newName", label: "New group", value: "" }
      ] });
      const list = document.createElement("div"); list.className = "bookmark-group-manager";
      if (!groups.length) {
        const empty = document.createElement("p"); empty.className = "bookmark-group-empty"; empty.textContent = "No groups yet."; list.appendChild(empty);
      }
      groups.forEach(group => {
        const row = document.createElement("div"); row.className = "bookmark-group-manager-row";
        const details = document.createElement("div"); details.className = "bookmark-group-manager-details";
        const name = document.createElement("input"); name.type = "text"; name.value = group; name.setAttribute("aria-label", "Name for " + group);
        const count = projectBookmarks().filter(item => item.group === group).length;
        const meta = document.createElement("small"); meta.textContent = count + (count === 1 ? " bookmark" : " bookmarks");
        details.append(name, meta);
        const rename = document.createElement("button"); rename.type = "button"; rename.textContent = "Rename"; rename.setAttribute("aria-label", "Rename " + group);
        rename.addEventListener("click", () => closeModal({ action: "rename", group, newName: name.value }));
        const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "Delete"; remove.setAttribute("aria-label", "Delete " + group);
        remove.addEventListener("click", () => { if (window.confirm("Delete group '" + group + "'? Its bookmarks will be kept.")) closeModal({ action: "delete", group }); });
        row.append(details, rename, remove); list.appendChild(row);
      });
      $("modal-fields").prepend(list);
      const values = await result;
      if (!values || bookmarkKey() !== key) return;
      const action = values.action || "create", group = values.group || "", next = (values.newName || "").trim();
      if (action !== "delete" && (!next || groups.includes(next))) { toast("Enter a unique group name."); continue; }
      if (action === "create") groups.push(next);
      else {
        if (!groups.includes(group)) { toast("That group does not exist."); continue; }
        groups = groups.filter(name => name !== group);
        if (action === "rename") groups.push(next);
      }
      try { localStorage.setItem(groupKey, JSON.stringify(groups)); } catch (_) { toast("Could not save bookmark groups."); continue; }
      if (action !== "create") {
        projectBookmarks().forEach(item => { if (item.group === group) item.group = action === "rename" ? next : ""; });
        saveBookmarks();
      }
      renderBookmarks();
    }
  }

  function bpSet(path) {
    if (!path) return new Set();
    if (!state.breakpoints.has(path)) state.breakpoints.set(path, new Set());
    return state.breakpoints.get(path);
  }

  function toggleBreakpoint(path, line, editor) {
    if (!path || !line) return;
    const set = bpSet(path);
    if (set.has(line)) set.delete(line);
    else set.add(line);
    paintBreakpoints(path, editor || cm);
  }

  function paintBreakpoints(path, editor) {
    if (!editor || !path) return;
    editor.operation(() => {
      editor.clearGutter("breakpoints");
      const set = state.breakpoints.get(path);
      if (!set) return;
      set.forEach((line) => {
        const el = document.createElement("div");
        el.className = "cm-breakpoint";
        el.textContent = "●";
        editor.setGutterMarker(line - 1, "breakpoints", el);
      });
    });
  }

  function collectBreakpoints() {
    const out = [];
    state.breakpoints.forEach((set, file) => {
      const source = fileByPath(file);
      const pkg = source && file.endsWith(".java") ? parsedFile(source).pkg : "";
      // jdb needs the qualified class name; a source path loses its package.
      const target = pkg ? pkg + "." + file.split("/").pop().replace(/\.java$/, "") : file;
      set.forEach((line) => out.push({ file: target, line: line }));
    });
    return out;
  }

  function javadocTriggerLine(line) {
    const trimmed = (line || "").trim();
    // Bare opener, or the broken form autoCloseBrackets sometimes leaves behind.
    return trimmed === "/**" || trimmed === "/***" || trimmed === "/**/" || trimmed === "/***/";
  }

  function signatureUnderJavadoc(editor, lineNo) {
    const following = [];
    for (let i = lineNo + 1; i < Math.min(editor.lineCount(), lineNo + 12); i++) {
      const text = (editor.getLine(i) || "").trim();
      if (!text) continue;
      if (text.startsWith("@") || text.startsWith("//") || text.startsWith("*") || text.startsWith("/**")) continue;
      following.push(text);
      if (text.includes("{") || text.includes(";")) break;
    }
    return following.join(" ");
  }

  function enclosingTypeName(editor, lineNo) {
    for (let i = lineNo; i >= 0 && i > lineNo - 80; i--) {
      const text = editor.getLine(i) || "";
      const m = text.match(/\b(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/);
      if (m) return m[1];
    }
    return "";
  }

  function buildJavadocStub(editor, lineNo, indent) {
    const signature = signatureUnderJavadoc(editor, lineNo);
    const typeName = enclosingTypeName(editor, lineNo);
    if (window.LarkJava && typeof window.LarkJava.generateJavadoc === "function") {
      return window.LarkJava.generateJavadoc(signature, indent, typeName).text;
    }
    // Fallback if java.js is old
    const lines = [indent + "/**", indent + " * "];
    lines.push(indent + " */");
    return lines.join("\n");
  }

  function expandJavadocAt(editor, lineNo) {
    const line = editor.getLine(lineNo) || "";
    if (!javadocTriggerLine(line)) return false;
    // Already a finished block on the next lines? Don't double-expand.
    const next = editor.getLine(lineNo + 1) || "";
    if (/^\s*\*\s/.test(next) || /^\s*\*\//.test(next)) return false;
    const indent = line.match(/^\s*/)[0];
    const stub = buildJavadocStub(editor, lineNo, indent);
    suppress = true;
    editor.replaceRange(stub, { line: lineNo, ch: 0 }, { line: lineNo, ch: line.length });
    // Place cursor at end of the summary line so the student can tweak wording.
    const summaryLine = lineNo + 1;
    const summaryText = editor.getLine(summaryLine) || (indent + " * ");
    editor.setCursor({ line: summaryLine, ch: summaryText.length });
    suppress = false;
    return true;
  }

  function tryExpandJavadoc(editor) {
    const cursor = editor.getCursor();
    return expandJavadocAt(editor, cursor.line);
  }

  function maybeExpandJavadoc(editor, change) {
    if (!change || !change.text || change.origin === "setValue") return;
    // Expand as soon as the opener is typed, and also when Enter inserts a newline after /**.
    const lineNo = change.from.line;
    const line = editor.getLine(lineNo) || "";
    if (javadocTriggerLine(line)) {
      // Defer so the typed character is fully in the document.
      setTimeout(() => {
        if (suppress) return;
        expandJavadocAt(editor, lineNo);
      }, 0);
      return;
    }
    if (change.text.length === 1 && change.text[0] === "" && change.from.line === change.to.line) {
      // no-op
    }
  }

  function collectNameHints(prefix) {
    const names = new Map();
    state.files.forEach((file) => {
      if (!file.path.endsWith(".java")) return;
      const parsed = parsedFile(file);
      parsed.symbols.forEach((sym) => {
        if (!names.has(sym.name)) names.set(sym.name, sym.kind + (sym.signature ? "  " + sym.signature : ""));
      });
    });
    (window.LarkJava.keywords || []).forEach((word) => {
      if (!names.has(word)) names.set(word, "keyword");
    });
    (window.LarkJava.typeWords || []).forEach((word) => {
      if (!names.has(word)) names.set(word, "type");
    });
    const lower = (prefix || "").toLowerCase();
    const list = [];
    names.forEach((kind, name) => {
      if (prefix && !name.startsWith(prefix) && !name.toLowerCase().startsWith(lower)) return;
      // Suggestion-only: insert the name, never a whole block while typing.
      list.push({ text: name, displayText: name + "  " + kind });
    });
    list.sort((a, b) => a.displayText.localeCompare(b.displayText));
    return list;
  }

  function completeHintSuggest(editor) {
    const cursor = editor.getCursor();
    const token = editor.getTokenAt(cursor);
    let prefix = token.string || "";
    let from = token.start;
    if (!/^[\w$]+$/.test(prefix)) {
      prefix = "";
      from = cursor.ch;
    }
    if (!prefix) return null;
    const list = collectNameHints(prefix).slice(0, 40);
    if (!list.length) return null;
    return {
      list: list,
      from: CodeMirror.Pos(cursor.line, from),
      to: CodeMirror.Pos(cursor.line, cursor.ch)
    };
  }

  function completeHintFull(editor) {
    const cursor = editor.getCursor();
    const token = editor.getTokenAt(cursor);
    let prefix = token.string || "";
    let from = token.start;
    if (!/^[\w$]+$/.test(prefix)) {
      prefix = "";
      from = cursor.ch;
    }
    const lower = prefix.toLowerCase();
    const list = [];
    (window.LarkJava.matchingSnippets(prefix) || []).forEach((snip) => {
      list.push({
        text: snip.text,
        displayText: snip.trigger + "  → " + snip.label,
        className: "cm-hint-snip"
      });
    });
    collectNameHints(prefix).forEach((item) => list.push(item));
    list.sort((a, b) => {
      const aSnip = (a.displayText || "").indexOf("→") >= 0 ? 0 : 1;
      const bSnip = (b.displayText || "").indexOf("→") >= 0 ? 0 : 1;
      if (aSnip !== bSnip) return aSnip - bSnip;
      return a.displayText.localeCompare(b.displayText);
    });
    if (!list.length) return null;
    return {
      list: list.slice(0, 80),
      from: CodeMirror.Pos(cursor.line, from),
      to: CodeMirror.Pos(cursor.line, cursor.ch)
    };
  }

  function updateSignatureHelp() {
    const el = $("status-sig");
    if (!el || !cm || !state.active || !state.active.endsWith(".java")) {
      if (el) el.textContent = "";
      return;
    }
    const file = fileByPath(state.active);
    if (!file) { el.textContent = ""; return; }
    const parsed = parsedFile(file);
    const line = cm.getCursor().line + 1;
    let best = null;
    parsed.symbols.forEach((sym) => {
      if ((sym.kind === "method" || sym.kind === "ctor") && sym.line <= line) best = sym;
    });
    el.textContent = best && best.signature ? best.signature : "";
  }

  function scheduleSave(path) {
    if (window.LarkShareEditing?.active(path)) { setSaveStatus("Synchronizing"); return; }
    clearTimeout(state.timers.get(path));
    scheduleRecovery();
    if (!state.settings || state.settings.autoSave === false) {
      setSaveStatus("Unsaved");
      return;
    }
    const delay = Number(state.settings.autoSaveDelayMs) || 800;
    state.timers.set(path, setTimeout(() => {
      state.timers.delete(path);
      saveFile(path, true).catch(() => {});
    }, delay));
  }

  const saveQueues = new Map();
  const watcherOwnWrites = new Map();
  let lastWatcherWritePrune = 0;
  async function saveFile(path, fromAutosave) {
    if (!path || path === "lark://settings") return;
    const projectId = state.project && state.project.id;
    if (!projectId) return;
    const key = projectId + "\0" + path;
    const previous = saveQueues.get(key) || Promise.resolve();
    const operation = previous.catch(() => {}).then(() => {
      if (!state.project || state.project.id !== projectId) return;
      return performSaveFile(path, fromAutosave);
    });
    saveQueues.set(key, operation);
    try { await operation; } finally {
      if (saveQueues.get(key) === operation) saveQueues.delete(key);
    }
  }

  async function performSaveFile(path, fromAutosave) {
    if (window.LarkShareEditing?.active(path)) { setSaveStatus("Shared document"); return; }
    const doc = docs.get(path);
    let content = doc ? doc.getValue() : (fileByPath(path) || {}).content;
    if (content == null || !state.project) return;
    const currentFile = fileByPath(path);
    const conflictVersion = currentFile?.conflictVersion || 0;
    if (currentFile?.externalConflict) {
      if (fromAutosave) { setSaveStatus("External change · save paused"); return; }
      if (!window.confirm("This file changed outside Lark. Save your editor contents over the external version?")) throw new Error("Save cancelled; your edits are still open.");
    }
    if (state.settings && state.settings.formatOnSave && content.length <= 400000 && String(path).endsWith(".java")) {
      let pretty = window.LarkJava.beautifyJava(content, {
        indentSize: (state.settings && state.settings.indentSize) || 4,
        indentWithTabs: !!(state.settings && state.settings.indentWithTabs)
      });
      // Keep the lines containing selections unchanged while typing. Formatting
      // their indentation can otherwise move or clamp the caret during autosave.
      const selections = doc ? doc.listSelections() : [];
      const originalLines = content.split("\n");
      const formattedLines = pretty.split("\n");
      if (originalLines.length === formattedLines.length) {
        selections.forEach((selection) => {
          const start = Math.min(selection.anchor.line, selection.head.line);
          const end = Math.max(selection.anchor.line, selection.head.line);
          for (let line = start; line <= end; line++) formattedLines[line] = originalLines[line];
        });
        pretty = formattedLines.join("\n");
      } else if (selections.length) {
        pretty = content;
      }
      if (pretty !== content) {
        content = pretty;
        if (doc) {
          invalidateBookmarkAnchors(path);
          suppress = true;
          const beforeLines = doc.getValue().split("\n");
          const afterLines = pretty.split("\n");
          for (let line = beforeLines.length - 1; line >= 0; line--) {
            if (beforeLines[line] !== afterLines[line]) doc.replaceRange(afterLines[line], {line, ch:0}, {line, ch:beforeLines[line].length}, "+format");
          }
          doc.setSelections(selections);
          suppress = false;
          repaintOpenBookmarks(path);
        }
      }
    }
    const ownKey = state.project.id + "\0" + path;
    let ownWrite;
    try {
      const own = watcherOwnWrites.get(ownKey) || [];
      ownWrite = { content: content, until: Date.now() + 10000, pending: true };
      if (Date.now() - lastWatcherWritePrune > 30000) {
        lastWatcherWritePrune = Date.now();
        watcherOwnWrites.forEach((entries, key) => {
          const active = entries.filter(entry => entry.until > lastWatcherWritePrune);
          if (active.length) watcherOwnWrites.set(key, active); else watcherOwnWrites.delete(key);
        });
      }
      own.push(ownWrite);
      watcherOwnWrites.set(ownKey, own.slice(-5));
      await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id) + "/file", {
        path: path,
        content: content
      });
      ownWrite.pending = false;
      const file = fileByPath(path);
      if (file && (file.conflictVersion || 0) === conflictVersion) { file.missingFromDisk = false; file.externalConflict = false; }
      // A newer edit may have arrived while this request was in flight.
      if ((!doc || doc.getValue() === content) && !file?.externalConflict) {
        if (file) file.content = content;
        state.dirty.delete(path);
      }
      renderTabs();
      renderTabsB();
      if (state.dirty.size) setSaveStatus("Saving…");
      else setSaveStatus(fromAutosave ? "Autosaved" : "Saved");
    } catch (err) {
      const own = (watcherOwnWrites.get(ownKey) || []).filter(entry => entry !== ownWrite);
      if (own.length) watcherOwnWrites.set(ownKey, own); else watcherOwnWrites.delete(ownKey);
      setSaveStatus("Not saved");
      toast(err.message);
      throw err;
    }
  }

  async function flushSaves(background = false) {
    const pending = [...state.timers.keys(), ...state.dirty];
    state.timers.forEach((timer) => clearTimeout(timer));
    state.timers.clear();
    const unique = [...new Set(pending)];
    for (const path of unique) await saveFile(path, background);
  }

  function beautifyActiveFile() {
    if (!cm || !state.active) {
      toast("Open a file first.");
      return false;
    }
    if (!state.active.endsWith(".java")) {
      toast("Beautify works on Java files.");
      return false;
    }
    const before = cm.getValue();
    if (before.length > 400000) { toast("Beautify is paused for large files to keep editing responsive."); return false; }
    const selections = cm.listSelections();
    const scroll = cm.getScrollInfo();
    let pretty = window.LarkJava.beautifyJava(before, {
      indentSize: (state.settings && state.settings.indentSize) || 4,
      indentWithTabs: !!(state.settings && state.settings.indentWithTabs)
    });
    const normalize = (s) => String(s).replace(/\s+$/g, "");
    if (normalize(pretty) === normalize(before)) {
      toast("Already tidy.");
      return false;
    }
    const oldLines = before.split("\n"), newLines = pretty.split("\n");
    if (oldLines.length !== newLines.length) { toast("Formatting would change line positions; left unchanged."); return false; }
    selections.forEach(({anchor,head}) => {
      for (let line = Math.min(anchor.line,head.line); line <= Math.max(anchor.line,head.line); line++) newLines[line] = oldLines[line];
    });
    pretty = newLines.join("\n");
    invalidateBookmarkAnchors(state.active);
    suppress = true;
    try {
      cm.operation(() => {
        for (let line = oldLines.length - 1; line >= 0; line--) {
          if (oldLines[line] !== newLines[line]) cm.replaceRange(newLines[line],{line,ch:0},{line,ch:oldLines[line].length},"+format");
        }
        cm.setSelections(selections);
        cm.scrollTo(scroll.left, scroll.top);
      });
    } finally { suppress = false; }
    repaintOpenBookmarks(state.active);
    cm.focus();
    const file = fileByPath(state.active);
    if (file) file.content = pretty;
    state.dirty.add(state.active);
    renderTabs();
    renderStructure();
    refreshLocalProblems();
    renderProblems();
    markErrors();
    scheduleSave(state.active);
    setSaveStatus(state.settings && state.settings.autoSave === false ? "Unsaved" : "Saving…");
    toast("Beautified indentation.");
    return true;
  }

  function setSaveStatus(text) {
    $("status-save").textContent = text || "";
  }

  function renderProjects() {
    const label = $("project-pick-label");
    if (label) {
      label.textContent = state.project
        ? state.project.name
        : (state.projects.length ? "Choose project" : "No project");
    }
    const btn = $("project");
    if (btn && state.project) btn.title = "Switch project — " + state.project.name;
    if (projectOverlayOpen()) renderProjectGrid();
  }

  function projectOverlayOpen() {
    const panel = $("project-overlay");
    return !!(panel && !panel.hidden);
  }

  function projectFolderSvg() {
    return '<svg viewBox="0 0 64 52" aria-hidden="true"><path fill="currentColor" opacity=".68" d="M5 5a4 4 0 0 1 4-4h14l6 7h26a4 4 0 0 1 4 4v7H5z"/><path fill="currentColor" d="M5 15a4 4 0 0 1 4-4h48a4 4 0 0 1 4 4v29a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V19a4 4 0 0 1 2-4z"/><path fill="white" opacity=".16" d="M8 16h48a3 3 0 0 1 3 3v1H5v-1a3 3 0 0 1 3-3z"/></svg>';
  }

  function makeProjectTile(project) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "project-tile";
    btn.dataset.projectId = project.id;
    const active = state.project && state.project.id === project.id;
    if (active) btn.classList.add("active");
    const preview = document.createElement("span");
    preview.className = "project-tile-preview";
    let hash = 0;
    for (const ch of String(project.id || project.name || "")) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
    preview.dataset.color = String(hash % 8);
    preview.innerHTML = projectFolderSvg();
    const name = document.createElement("span");
    name.className = "project-tile-name";
    name.textContent = project.name;
    const meta = document.createElement("span");
    meta.className = "project-tile-meta";
    meta.textContent = active ? "Open now" : "Click to open";
    btn.append(preview, name, meta);
    btn.addEventListener("click", async () => {
      try {
        await openProject(project.id);
        closeProjectOverlay();
      } catch (err) {
        toast(err.message);
      }
    });
    return btn;
  }

  function renderProjectGrid() {
    const grid = $("project-grid");
    if (!grid) return;
    grid.replaceChildren();
    if (!state.projects.length) {
      const empty = document.createElement("p");
      empty.className = "project-grid-empty path-note";
      empty.textContent = "No projects yet. Create one with New, or open a folder.";
      grid.appendChild(empty);
      return;
    }
    const sorted = state.projects.slice().sort((a, b) => {
      const aOn = state.project && state.project.id === a.id;
      const bOn = state.project && state.project.id === b.id;
      if (aOn !== bOn) return aOn ? -1 : 1;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    sorted.forEach((project) => grid.appendChild(makeProjectTile(project)));
  }

  function openProjectOverlay() {
    const panel = $("project-overlay");
    if (!panel) return;
    closePopovers();
    closeThemeOverlay();
    renderProjectGrid();
    panel.hidden = false;
    const btn = $("project");
    if (btn) btn.setAttribute("aria-expanded", "true");
  }

  function closeProjectOverlay() {
    const panel = $("project-overlay");
    if (panel) panel.hidden = true;
    const btn = $("project");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function buildTree() {
    const map = new Map();
    const root = { name: "", path: "", dir: true, children: [] };
    map.set("", root);
    function ensure(path) {
      if (map.has(path)) return map.get(path);
      const parent = ensure(parentDir(path));
      const node = { name: path.slice(path.lastIndexOf("/") + 1), path: path, dir: true, children: [] };
      parent.children.push(node);
      map.set(path, node);
      return node;
    }
    state.dirs.forEach((dir) => ensure(dir));
    state.files.forEach((file) => {
      if (file.missingFromDisk) return;
      const parent = ensure(parentDir(file.path));
      parent.children.push({ name: file.path.slice(file.path.lastIndexOf("/") + 1), path: file.path, dir: false });
    });
    function sort(node) {
      node.children.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
      node.children.forEach((child) => { if (child.dir) sort(child); });
    }
    sort(root);
    return root;
  }

  function renderTree() {
    const box = $("tree");
    box.replaceChildren();
    if ($("tray-project")) {
      $("tray-project").textContent = state.project ? state.project.name : "Project";
    }
    box.ondragover = (event) => {
      if (!state.dragPath) return;
      if (event.target.closest && event.target.closest(".tree-row")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      box.classList.add("drop-root");
    };
    box.ondragleave = (event) => {
      if (event.target === box) box.classList.remove("drop-root");
    };
    box.ondrop = (event) => {
      box.classList.remove("drop-root");
      if (event.target.closest && event.target.closest(".tree-row")) return;
      event.preventDefault();
      const from = event.dataTransfer.getData("text/lark-path") || state.dragPath;
      if (from) dropMoveToDir(from, "").catch((err) => toast(err.message));
    };
    const root = buildTree();
    if (!root.children.length) {
      const p = document.createElement("p");
      p.className = "muted pad";
      p.textContent = "This project is empty.";
      box.appendChild(p);
      return;
    }
    root.children.forEach((node, i) => {
      const el = renderNode(node, 0);
      el.style.animationDelay = Math.min(i, 12) * 18 + "ms";
      box.appendChild(el);
    });
  }

  function folderIconSvg(open) {
    // 16×16 folder glyphs — closed vs open.
    if (open) {
      return '<svg class="tree-svg" viewBox="0 0 16 16" aria-hidden="true">'
        + '<path fill="currentColor" d="M.513 1.513A1.75 1.75 0 0 1 1.75 1h3.5c.55 0 1.07.26 1.4.7l.9 1.2a.25.25 0 0 0 .2.1H13a1 1 0 0 1 1 1v.5H.75a.75.75 0 0 0 0 1.5h14.5a.75.75 0 0 1 .73.93l-1.5 6.5a1.75 1.75 0 0 1-1.7 1.32H2.75A1.75 1.75 0 0 1 1 11.25V2.75c0-.48.198-.93.513-1.237Z"/>'
        + "</svg>";
    }
    return '<svg class="tree-svg" viewBox="0 0 16 16" aria-hidden="true">'
      + '<path fill="currentColor" d="M1.75 1A1.75 1.75 0 0 0 0 2.75v10.5C0 14.216.784 15 1.75 15h12.5A1.75 1.75 0 0 0 16 13.25v-8.5A1.75 1.75 0 0 0 14.25 3H7.5a.25.25 0 0 1-.2-.1l-.9-1.2C6.18 1.26 5.84 1 5.45 1H1.75Z"/>'
      + "</svg>";
  }

  /**
   * Classic Java logo (coffee cup + steam) — Oracle brand colors
   * #5382A1 blue / #E76F00 orange, same mark used as the Java file icon.
   */
  function javaIconSvg() {
    return '<svg class="tree-svg java-logo" viewBox="0 0 32 32" aria-hidden="true">'
      + '<path fill="#5382a1" d="M12.7 23.56s-1.07.622.761.833a16 16 0 0 0 5.8-.246 10 10 0 0 0 1.539.753c-5.481 2.349-12.405-.136-8.1-1.339m-.674-3.067s-1.2.888.633 1.078a22.6 22.6 0 0 0 7.481-.359 3.3 3.3 0 0 0 1.152.7c-6.627 1.938-14.009.153-9.266-1.421"/>'
      + '<path fill="#e76f00" d="M17.673 15.294a2.05 2.05 0 0 1-.355 2.954s3.429-1.77 1.854-3.987c-1.471-2.067-2.6-3.095 3.508-6.636 0 0-9.586 2.394-5.007 7.669"/>'
      + '<path fill="#5382a1" d="M24.922 25.827s.792.652-.872 1.157c-3.164.958-13.168 1.248-15.948.038-1-.435.874-1.038 1.464-1.164a3.8 3.8 0 0 1 .966-.108c-1.111-.783-7.181 1.537-3.083 2.2 11.176 1.812 20.372-.816 17.473-2.124m-11.711-8.508s-5.089 1.209-1.8 1.648a38 38 0 0 0 6.731-.072 53 53 0 0 0 4.221-.555 9 9 0 0 0-1.28.685c-5.17 1.358-15.153.726-12.283-.665a9.6 9.6 0 0 1 4.407-1.042m9.133 5.104c5.253-2.73 2.824-5.353 1.129-5a4 4 0 0 0-.6.161.96.96 0 0 1 .449-.346c3.354-1.179 5.933 3.478-1.083 5.322a.5.5 0 0 0 .106-.138"/>'
      + '<path fill="#e76f00" d="M19.172 1.906s2.909 2.91-2.759 7.386c-4.546 3.59-1.037 5.637 0 7.975-2.653-2.394-4.6-4.5-3.294-6.463 1.917-2.879 7.229-4.275 6.056-8.9"/>'
      + '<path fill="#5382a1" d="M13.727 29.818c5.042.323 12.786-.179 12.969-2.565 0 0-.353.9-4.167 1.623a41.5 41.5 0 0 1-12.76.2s.645.533 3.959.746"/>'
      + "</svg>";
  }

  /** Document glyph for .md / .txt and other plain text. */
  function textFileIconSvg() {
    return '<svg class="tree-svg" viewBox="0 0 16 16" aria-hidden="true">'
      + '<path fill="currentColor" d="M3.75 1.5c-.69 0-1.25.56-1.25 1.25v10.5c0 .69.56 1.25 1.25 1.25h8.5c.69 0 1.25-.56 1.25-1.25V5.31c0-.33-.13-.65-.37-.88L10.07 1.87a1.25 1.25 0 0 0-.88-.37H3.75zm5.5 1.1 2.65 2.65H10a.75.75 0 0 1-.75-.75V2.6z"/>'
      + '<path fill="var(--bg-elev, #fff)" d="M5.25 8.1h5.5a.6.6 0 0 1 0 1.2h-5.5a.6.6 0 0 1 0-1.2zm0 2.35h4.1a.6.6 0 0 1 0 1.2h-4.1a.6.6 0 0 1 0-1.2z"/>'
      + "</svg>";
  }

  function fileIcon(node) {
    const icon = document.createElement("span");
    icon.className = "tree-icon";
    icon.setAttribute("aria-hidden", "true");
    if (node.dir) {
      const open = !state.collapsed.has(node.path);
      icon.classList.add("folder");
      icon.classList.toggle("open", open);
      const custom = customFolderIcons()[node.path];
      if (custom) {
        icon.classList.add("folder-custom");
        icon.textContent = custom;
      } else {
        icon.innerHTML = folderIconSvg(open);
      }
      return icon;
    }
    const lower = (node.path || "").toLowerCase();
    if (lower.endsWith(".java")) {
      icon.classList.add("java");
      icon.innerHTML = javaIconSvg();
      return icon;
    }
    if (lower.endsWith(".md") || lower.endsWith(".txt")) {
      icon.classList.add("txt");
      icon.innerHTML = textFileIconSvg();
      return icon;
    }
    icon.classList.add("txt");
    icon.innerHTML = textFileIconSvg();
    return icon;
  }

  function renderNode(node, depth) {
    const wrap = document.createElement("div");
    const line = document.createElement("div");
    line.className = "tree-line" + (node.dir ? " folder" : " file");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "tree-row" + (node.path === state.active ? " active" : "") + (node.path === state.selected ? " selected" : "") + (node.path.endsWith(".java") ? " java" : "") + (node.dir ? " folder" : " file");
    // Nesting indent lives on .tree-kids (guide gutter) — keep row chrome padding constant.
    row.style.paddingLeft = "10px";
    row.dataset.path = node.path;
    row.dataset.dir = node.dir ? "1" : "0";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = node.name;
    row.append(fileIcon(node), name);
    row.title = (node.path || node.name) + (node.dir ? " — drop files here" : " — drag to move");
    row.draggable = true;
    row.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/lark-path", node.path);
      event.dataTransfer.setData("text/plain", node.path);
      event.dataTransfer.effectAllowed = "move";
      row.classList.add("dragging");
      line.classList.add("dragging");
      state.dragPath = node.path;
    });
    row.addEventListener("dragend", () => {
      row.classList.remove("dragging");
      line.classList.remove("dragging");
      state.dragPath = null;
      document.querySelectorAll(".tree-row.drop-target").forEach((el) => el.classList.remove("drop-target"));
    });
    row.addEventListener("dragover", (event) => {
      const from = state.dragPath || event.dataTransfer.getData("text/lark-path");
      if (!from || from === node.path) return;
      // Drop onto folders, or onto a file's parent (highlight the file row as sibling target).
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      row.classList.add("drop-target");
    });
    row.addEventListener("dragleave", () => row.classList.remove("drop-target"));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      row.classList.remove("drop-target");
      const from = event.dataTransfer.getData("text/lark-path") || state.dragPath;
      if (!from) return;
      const destDir = node.dir ? node.path : parentDir(node.path);
      dropMoveToDir(from, destDir).catch((err) => toast(err.message));
    });
    row.addEventListener("click", () => {
      if (node.dir) {
        const already = state.selected === node.path;
        state.selected = node.path;
        if (state.collapsed.has(node.path)) state.collapsed.delete(node.path);
        else if (already) state.collapsed.add(node.path);
        renderTree();
      } else {
        state.selected = node.path;
        openPath(node.path);
      }
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      state.selected = node.path;
      openContext(event.clientX, event.clientY, node);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Delete") {
        event.preventDefault();
        removePath(node.path);
      }
    });
    line.appendChild(row);
    if (node.dir) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "tree-add";
      add.title = "New class or file in " + (node.path || node.name);
      add.setAttribute("aria-label", "Add to " + node.name);
      add.textContent = "+";
      add.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        state.selected = node.path;
        openFolderAddMenu(add, node.path);
      });
      line.appendChild(add);
    }
    wrap.appendChild(line);
    if (node.dir && !state.collapsed.has(node.path) && node.children && node.children.length) {
      const kids = document.createElement("div");
      kids.className = "tree-kids";
      node.children.forEach((child) => kids.appendChild(renderNode(child, depth + 1)));
      wrap.appendChild(kids);
    }
    return wrap;
  }

  async function dropMoveToDir(from, destDir) {
    if (!from || !state.project) return;
    const base = from.slice(from.lastIndexOf("/") + 1);
    const dest = destDir ? (destDir.replace(/\/+$/, "") + "/" + base) : base;
    if (dest === from) return;
    if (dest === from + "/" + base || dest.startsWith(from + "/")) {
      return toast("Can't move a folder into itself.");
    }
    await movePath(from, dest);
    toast("Moved to " + (destDir || "(project root)"));
  }

  function openSettingsTab(opts) {
    exitConsoleFullscreen();
    const options = opts || {};
    closePopovers();
    if (state.active && !isVirtualTab(state.active)) {
      lastSourceTabBeforeSettings = state.active;
    }
    flushBookmarkTimer(cm, state.active);
    hideWelcome();
    $("empty").hidden = true;
    if ($("editors-row")) $("editors-row").hidden = false;
    $("editor").hidden = true;
    for (const ed of [cm, cmB]) if (ed && ed._larkMinimap) ed._larkMinimap.cancel();
    if (!state.open.includes(SETTINGS_TAB)) {
      state.open.push(SETTINGS_TAB);
    }
    state.active = SETTINGS_TAB;
    focusedEditor = "a";
    const sv = $("settings-view");
    if (sv) sv.hidden = false;
    renderTabs();
    renderStructure();
    updateEditorBreadcrumbs(null, null);
    if ($("status-path")) $("status-path").textContent = "Settings";
    if ($("status-cursor")) $("status-cursor").textContent = "";
    document.title = state.project ? ("Lark — " + state.project.name + " · Settings") : "Lark — Settings";
    if (settingsView && sv) {
      settingsView.open(sv, {
        category: options.category,
        query: options.query,
        focusSearch: options.focusSearch !== false
      });
    }
  }

  function closeSettingsTab() {
    if (!state.open.includes(SETTINGS_TAB) && state.active !== SETTINGS_TAB) return;
    closeTab(SETTINGS_TAB);
  }

  function renderTabs() {
    const box = $("tabs");
    box.replaceChildren();
    state.open.forEach((path, index) => {
      const isSettings = isVirtualTab(path);
      const tab = document.createElement("div");
      tab.className = "tab" + (path === state.active ? " on" : "") + (isSettings ? " is-virtual" : "");
      tab.draggable = true;
      tab.dataset.path = path;
      tab.dataset.index = String(index);
      tab.title = isSettings ? "Settings" : path;
      const label = document.createElement("button");
      label.type = "button";
      label.className = "tab-name";
      if (isSettings) {
        const ico = document.createElement("span");
        ico.className = "tab-vicon";
        ico.setAttribute("aria-hidden", "true");
        ico.innerHTML = workspaceCtrl ? workspaceCtrl.iconSvg("settings") : "";
        const txt = document.createElement("span");
        txt.textContent = "Settings";
        label.append(ico, txt);
      } else {
        label.textContent = path.slice(path.lastIndexOf("/") + 1);
      }
      // The whole tab, including its padding and error marker, selects the file.
      tab.addEventListener("click", () => {
        if (isSettings) openSettingsTab({ focusSearch: false });
        else openPath(path);
      });
      if (!isSettings && state.problems.some((problem) => problem.file === path && problem.severity === "error")) {
        const dot = document.createElement("span");
        dot.className = "dot";
        label.prepend(dot);
      }
      const close = document.createElement("button");
      close.type = "button";
      close.className = "close";
      close.textContent = "×";
      close.setAttribute("aria-label", isSettings ? "Close Settings" : ("Close " + path));
      close.draggable = false;
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        closeTab(path);
      });
      close.addEventListener("mousedown", (event) => event.stopPropagation());
      tab.addEventListener("auxclick", (event) => {
        if (event.button === 1) closeTab(path);
      });
      tab.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        workspaceCtrl?.openTabContextMenu(path, event.clientX, event.clientY);
      });
      tab.addEventListener("dragstart", (event) => {
        if (event.target && event.target.closest && event.target.closest(".close")) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData("text/lark-tab", path);
        event.dataTransfer.effectAllowed = "move";
        tab.classList.add("dragging");
        state.dragTab = path;
      });
      tab.addEventListener("dragend", () => {
        tab.classList.remove("dragging");
        state.dragTab = null;
        box.querySelectorAll(".tab.drop-before, .tab.drop-after").forEach((el) => {
          el.classList.remove("drop-before", "drop-after");
        });
      });
      tab.addEventListener("dragover", (event) => {
        const from = state.dragTab || event.dataTransfer.getData("text/lark-tab");
        if (!from || from === path) return;
        event.preventDefault();
        const rect = tab.getBoundingClientRect();
        const before = event.clientX < rect.left + rect.width / 2;
        tab.classList.toggle("drop-before", before);
        tab.classList.toggle("drop-after", !before);
      });
      tab.addEventListener("dragleave", () => tab.classList.remove("drop-before", "drop-after"));
      tab.addEventListener("drop", (event) => {
        event.preventDefault();
        const from = event.dataTransfer.getData("text/lark-tab") || state.dragTab;
        tab.classList.remove("drop-before", "drop-after");
        if (!from || from === path) return;
        const rect = tab.getBoundingClientRect();
        const before = event.clientX < rect.left + rect.width / 2;
        reorderTab(from, path, before);
      });
      tab.append(label, close);
      box.appendChild(tab);
    });
    if (!box.dataset.wheelBound) {
      box.dataset.wheelBound = "1";
      box.addEventListener("wheel", (event) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && box.scrollWidth > box.clientWidth) {
          box.scrollLeft += event.deltaY;
          event.preventDefault();
        }
      }, { passive: false });
    }
    const activeTabEl = box.querySelector(".tab.on");
    if (activeTabEl && typeof activeTabEl.scrollIntoView === "function") {
      requestAnimationFrame(() => activeTabEl.scrollIntoView({ inline: "nearest", block: "nearest" }));
    }
  }

  function reorderTab(fromPath, toPath, before) {
    const from = state.open.indexOf(fromPath);
    let to = state.open.indexOf(toPath);
    if (from < 0 || to < 0 || from === to) return;
    const next = state.open.slice();
    next.splice(from, 1);
    to = next.indexOf(toPath);
    if (to < 0) return;
    next.splice(before ? to : to + 1, 0, fromPath);
    state.open = next;
    renderTabs();
  }

  function closeTab(path) {
    if (!path) return;
    if (isVirtualTab(path)) {
      if (settingsView) settingsView.flushPending();
      if ($("settings-view")) $("settings-view").hidden = true;
      state.open = state.open.filter((item) => item !== path);
      if (state.active === path) {
        const candidate = (lastSourceTabBeforeSettings && state.open.includes(lastSourceTabBeforeSettings))
          ? lastSourceTabBeforeSettings
          : (state.open[state.open.length - 1] || null);
        state.active = candidate;
        if (candidate && isVirtualTab(candidate)) openSettingsTab({ focusSearch: false });
        else if (candidate) {
          openPath(candidate);
          requestAnimationFrame(() => { if (cm) cm.focus(); });
        } else if (state.project) {
          showEmpty();
        } else {
          showWelcome();
        }
      }
      renderTabs();
      return;
    }
    saveFile(path);
    if (!state.closedTabs) state.closedTabs = [];
    if (fileByPath(path)) {
      state.closedTabs = [path, ...state.closedTabs.filter((x) => x !== path)].slice(0, 15);
    }
    state.open = state.open.filter((item) => item !== path);
    if (state.active === path) {
      state.active = state.open[state.open.length - 1] || null;
      if (state.active && isVirtualTab(state.active)) openSettingsTab({ focusSearch: false });
      else if (state.active) openPath(state.active);
      else showEmpty();
    }
    renderTabs();
  }

  function activeSymbolName(path, editor) {
    const file = path ? fileByPath(path) : null;
    if (!file || !file.path.endsWith(".java")) return "";
    const symbols = (parsedFile(file).symbols || []);
    if (!symbols.length) return "";
    const curLine = editor && editor.getCursor ? editor.getCursor().line + 1 : 1;
    let best = "";
    for (const s of symbols) {
      if (s.line <= curLine) {
        best = s.kind === "method" || s.kind === "ctor" ? s.name + "()" : s.name;
      }
    }
    return best;
  }

  function updateEditorBreadcrumbs(path, editor) {
    workspaceCtrl?.renderBreadcrumbs(path, activeSymbolName(path, editor));
  }

  function showEmpty() {
    hideWelcome();
    if ($("settings-view")) $("settings-view").hidden = true;
    $("empty").hidden = false;
    if ($("editors-row")) $("editors-row").hidden = true;
    $("editor").hidden = true;
    for (const ed of [cm, cmB]) if (ed && ed._larkMinimap) ed._larkMinimap.cancel();
    renderStructure();
    updateEditorBreadcrumbs(null, null);
    $("status-path").textContent = state.project ? state.project.name : "Lark";
  }

  function showWelcome() {
    const welcome = $("welcome");
    if (!welcome) return;
    if ($("settings-view")) $("settings-view").hidden = true;
    $("empty").hidden = true;
    if ($("editors-row")) $("editors-row").hidden = true;
    $("editor").hidden = true;
    for (const ed of [cm, cmB]) if (ed && ed._larkMinimap) ed._larkMinimap.cancel();
    welcome.hidden = false;
    state.active = null;
    setConsoleOpen(false);
    updateEditorBreadcrumbs(null, null);
    renderTabs();
    const hasProj = !!state.project;
    if ($("run")) $("run").disabled = !hasProj;
    if ($("debug")) $("debug").disabled = !hasProj;
    if (window.LarkHome && typeof window.LarkHome.renderHome === "function") {
      window.LarkHome.renderHome(welcome, {
        settings: state.settings,
        projects: state.projects,
        openProject: (id) => openProject(id).catch((err) => toast(err.message)),
        revealProject: (p) => api("POST", "/api/project/reveal", { project: typeof p === "string" ? p : p.id }).catch((err) => toast(err.message)),
        runAction: (act) => {
          if (act === "open-file") {
            window.LarkCommands?.execute("file.open");
            return;
          }
          if (act === "github") {
            // 5.0.1: the Home button used to click a non-existent #gh element, so after Home
            // re-rendered (for example after a clone) "Clone Repository…" did nothing.
            openCloneFromHome();
            return;
          }
          const btn = document.querySelector(`#menu-project [data-act="${act}"]`);
          if (btn) btn.click();
          else if (act === "new-project") newProject().catch((e) => toast(e.message));
          else if (act === "import-folder") importFolder().catch((e) => toast(e.message));
          else if (act === "import-zip") importZip().catch((e) => toast(e.message));
        },
        discoverAction: (act) => {
          if (act === "blocks") {
            if (!state.active && state.files.length) openPath(state.files[0].path);
            openBlocksLibrary();
          } else if (act === "quickFix") {
            if (!state.active && state.files.length) openPath(state.files[0].path);
            window.LarkCommands?.execute("code.quickFix");
          } else if (act === "smartExplain") {
            if (!state.active && state.files.length) openPath(state.files[0].path);
            window.LarkCommands?.execute("code.smartExplain");
          } else if (act === "flow") window.LarkCommands?.execute("tools.flow");
          else if (act === "uml") window.LarkCommands?.execute("tools.uml");
          else if (act === "assign") window.LarkCommands?.execute("tools.assign");
          else if (act === "share") $("share-open")?.click();
          else if (act === "settings") openSettingsTab();
        },
        openChangelog: () => {
          formDialog({
            title: `What's New in Lark ${state.settings?.version || "5.0.1"}`,
            ok: "Close",
            note: "5.0.1\n• Pull from GitHub: a Pull button next to Push that only fast-forwards and never overwrites uncommitted work.\n• Changed files: see Modified, New, Deleted and Renamed files, view colored diffs, stage files and commit.\n• Switch branch: see your current branch, switch to local or remote branches, or create a new one.\n• Five new colorful themes: Flamingo (pink), Kingfisher, Toucan, Peacock and Cockatiel.\n\n5.0.0\n• Design System 2.0: Single-column Project, File, Code, Tools, and Layout menus with keyboard navigation.\n• Scalable Lark Blocks Library: Two-pane category browser with search, favorites, preview, and full-area green drag preview.\n• Lark Home & Glare Removal: Calm asymmetric workspace launcher and uniform neutral surfaces across all themes.\n• Lark Share Collaboration Hub: Streamlined Host, Join, Nearby Sessions, and active session status.",
            fields: [],
          }).catch(() => {});
        },
        openAccountSettings: () => openSettingsTab("account"),
        setRestoreOnStartup: (v) => {
          state.settings.restoreLastSession = !!v;
          api("POST", "/api/settings", { restoreLastSession: !!v }).catch(() => {});
        },
      });
    } else {
      renderWelcomeRecent();
    }
    $("status-path").textContent = "Lark Home";
    document.title = "Lark";
  }

  function hideWelcome() {
    const welcome = $("welcome");
    if (welcome) welcome.hidden = true;
    if ($("editors-row")) $("editors-row").hidden = false;
    if ($("run")) $("run").disabled = !state.project;
    if ($("debug")) $("debug").disabled = !state.project;
  }

  function renderWelcomeRecent() {
    const box = $("welcome-recent");
    if (!box) return;
    box.replaceChildren();
    if (!state.projects.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No projects yet. Create one to begin.";
      box.appendChild(p);
      return;
    }
    let dismissed = [];
    try { dismissed = JSON.parse(localStorage.getItem("lark-hidden-recent-projects") || "[]"); } catch (_) {}
    if (!Array.isArray(dismissed)) dismissed = [];
    state.projects.filter((project) => !dismissed.includes(project.id)).slice(0, 8).forEach((project) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "welcome-recent-row";
      const copy = document.createElement("span");
      copy.className = "welcome-recent-copy";
      const name = document.createElement("strong");
      name.textContent = project.name;
      const meta = document.createElement("span");
      meta.textContent = project.mainClass ? "Main: " + project.mainClass : "Java project";
      copy.append(name, meta);
      const arrow = document.createElement("span");
      arrow.className = "welcome-recent-arrow";
      arrow.textContent = "→";
      btn.append(copy, arrow);
      btn.addEventListener("click", () => openProject(project.id).catch((err) => toast(err.message)));
      const row = document.createElement("div");
      const remove = document.createElement("button");
      remove.type = "button";
      const removeIcon = document.createElement("span");
      removeIcon.className = "welcome-recent-remove-icon";
      removeIcon.setAttribute("aria-hidden", "true");
      remove.appendChild(removeIcon);
      remove.title = "Delete project and files";
      remove.setAttribute("aria-label", "Delete " + project.name + " and its files");
      remove.addEventListener("click", () => deleteProject(project).catch(error => toast(error.message)));
      row.className = "welcome-recent-item";
      remove.className = "welcome-recent-remove";
      row.append(remove, btn);
      box.appendChild(row);
    });
    if (!box.children.length) box.appendChild(note("No recent projects. Use Choose project to reopen one."));
  }

  function folderIconStorageKey() {
    return "lark-folder-icons:" + (state.project && state.project.id ? state.project.id : "none");
  }

  function customFolderIcons() {
    try { return JSON.parse(localStorage.getItem(folderIconStorageKey()) || "{}"); }
    catch (e) { return {}; }
  }

  async function chooseFolderIcon(path) {
    const icons = customFolderIcons();
    const choices = [["", "Default folder"], ["★", "Favorite"], ["☕", "Java package"],
      ["◆", "Source"], ["✓", "Tests"], ["◈", "Resources"],
      ["≡", "Documentation"], ["⚙", "Configuration"]];
    const dialog = formDialog({
      title: "Folder icon", ok: "Done",
      note: "Choose an icon for this folder. Your choice is saved on this device.",
      fields: [{ name: "icon", label: "Selected icon", type: "select", value: icons[path] || "", options: choices }]
    });
    const select = $("modal-fields").querySelector('select[name="icon"]');
    const grid = document.createElement("div");
    grid.className = "folder-icon-grid";
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", "Folder icon previews");
    function apply(value) {
      select.value = value;
      if (value) icons[path] = value; else delete icons[path];
      try { localStorage.setItem(folderIconStorageKey(), JSON.stringify(icons)); } catch (e) {}
      grid.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.value === value)));
      renderTree();
    }
    choices.forEach(([value, label]) => {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.value = value;
      const preview = document.createElement("span");
      preview.className = "tree-icon folder" + (value ? " folder-custom" : "");
      if (value) preview.textContent = value; else preview.innerHTML = folderIconSvg(false);
      const caption = document.createElement("span"); caption.textContent = label;
      button.append(preview, caption);
      button.setAttribute("aria-pressed", String((icons[path] || "") === value));
      button.addEventListener("click", () => apply(value));
      grid.appendChild(button);
    });
    select.addEventListener("change", () => apply(select.value));
    $("modal-fields").appendChild(grid);
    await dialog;
  }

  let openPathRevision = 0;
  function openPath(path, opts) {
    exitConsoleFullscreen();
    if (isVirtualTab(path)) {
      openSettingsTab(opts || {});
      return;
    }
    const file = fileByPath(path);
    if (!file) return;
    const previousEditor = opts && opts.side === "b" && state.split ? cmB : cm;
    const previousPath = opts && opts.side === "b" && state.split ? state.activeB : state.active;
    flushBookmarkTimer(previousEditor, previousPath);
    if (settingsView && isVirtualTab(state.active) && !(opts && opts.side === "b" && state.split)) {
      settingsView.flushPending();
    }
    const editorWasHidden = $("editor").hidden || ($("editors-row") && $("editors-row").hidden);
    hideWelcome();
    ensureEditor();
    const intoB = opts && opts.side === "b" && state.split;
    if (!intoB && $("settings-view")) $("settings-view").hidden = true;
    if (!state.open.includes(path)) state.open.push(path);
    if (intoB) state.activeB = path;
    else {
      state.active = path;
      state.selected = path;
      focusedEditor = "a";
    }
    pushRecent(path);
    let doc = docs.get(path);
    if (!doc) {
      doc = CodeMirror.Doc(file.content || "", modeFor(path));
      docs.set(path, doc);
    }
    const target = intoB ? ensureSplitEditor() : cm;
    const other = intoB ? cm : cmB;
    // A CodeMirror Doc can only be shown in one editor — link a sibling for the split.
    let viewDoc = doc;
    if (other && other.getDoc && other.getDoc() === doc) {
      viewDoc = doc.linkedDoc({ sharedHist: true });
    }
    suppress = true;
    target.swapDoc(viewDoc);
    suppress = false;
    target.state.larkShare = null;
    target.setOption("readOnly", false);
    if (window.LarkShareEditing?.active(path)) {
      target.setOption("readOnly", true);
      window.LarkShareEditing.open(path, doc).catch(error => toast(error.message));
    }
    $("empty").hidden = true;
    if ($("editors-row")) $("editors-row").hidden = false;
    $("editor").hidden = false;
    const mode = modeFor(path);
    if (target.getOption("mode") !== mode) target.setOption("mode", mode);
    if (window.LarkChromaticEditor) window.LarkChromaticEditor.setDocument(target, path);
    if (editorWasHidden || intoB) target.refresh();
    paintBreakpoints(path, target);
    paintBookmarks(path, target);
    renderTabs();
    renderTabsB();
    const cursor = target.getCursor();
    $("status-cursor").textContent = "Ln " + (cursor.line + 1) + ", Col " + (cursor.ch + 1);
    const crumbs = path.split("/").join(" / ");
    $("status-path").textContent = crumbs;
    document.title = "Lark — " + (state.project ? state.project.name : path);
    // Let the selected tab and editor paint before rebuilding supporting panels.
    const revision = ++openPathRevision;
    const project = state.project;
    requestAnimationFrame(() => setTimeout(() => {
      if (revision !== openPathRevision || state.project !== project ||
          (intoB ? state.activeB : state.active) !== path) return;
      renderTree();
      renderStructure();
      const currentFile = fileByPath(path);
      if (!currentFile) return;
      const pkg = path.endsWith(".java") ? parsedFile(currentFile).pkg : "";
      $("status-path").textContent = (pkg ? "package " + pkg + "  ·  " : "") + crumbs;
      updateEditorBreadcrumbs(path, target);
      refreshLocalProblems();
      markErrors();
      updateSignatureHelp();
    }, 0));
  }

  function ensureSplitEditor() {
    if (cmB) return cmB;
    const host = $("editor-b");
    if (!host) return cm;
    cmB = CodeMirror(host, {
      value: "",
      mode: "text/x-java",
      theme: "lark",
      lineNumbers: !(state.settings && state.settings.lineNumbers === false),
      gutters: ["CodeMirror-linenumbers", "breakpoints", "lark-bookmarks"],
      indentUnit: (state.settings && state.settings.indentSize) || 4,
      tabSize: (state.settings && state.settings.indentSize) || 4,
      indentWithTabs: !!(state.settings && state.settings.indentWithTabs),
      lineWrapping: !!(state.settings && state.settings.lineWrapping),
      matchBrackets: true,
      autoCloseBrackets: { pairs: "()[]{}''\"\"", explode: "" },
      styleActiveLine: true,
      extraKeys: editorExtraKeys()
    });
    wireEditor(cmB, "b");
    if (window.LarkChromaticEditor) window.LarkChromaticEditor.attach(cmB);
    cmB.on("change", (editor) => {
      if (suppress || !state.activeB) return;
      const path = state.activeB;
      const file = fileByPath(path);
      if (file) file.content = editor.getValue();
      state.dirty.add(path);
      renderTabs();
      renderTabsB();
      scheduleSave(path);
    });
    cmB.on("cursorActivity", () => {
      const cursor = cmB.getCursor();
      $("status-cursor").textContent = "Ln " + (cursor.line + 1) + ", Col " + (cursor.ch + 1);
    });
    return cmB;
  }


  function clearBraceGuide() {
    (state.braceMarks || []).forEach((m) => { try { m.clear(); } catch (e) {} });
    state.braceMarks = [];
  }

  function updateBraceGuide(editor) {
    clearBraceGuide();
    if (!editor) return;
    const cur = editor.getCursor();
    const token = editor.getTokenAt(cur);
    const ch = editor.getLine(cur.line)[cur.ch] || editor.getLine(cur.line)[cur.ch - 1];
    let match = null;
    try {
      if (ch === "{" || ch === "}" || ch === "(" || ch === ")" || ch === "[" || ch === "]") {
        match = editor.findMatchingBracket(cur.ch && editor.getLine(cur.line)[cur.ch] ? cur : { line: cur.line, ch: Math.max(0, cur.ch - 1) });
      } else {
        match = editor.findMatchingBracket(cur);
      }
    } catch (e) { match = null; }
    if (match && match.match) {
      state.braceMarks.push(editor.markText(match.from, { line: match.from.line, ch: match.from.ch + 1 }, { className: "cm-brace-pair" }));
      state.braceMarks.push(editor.markText(match.to, { line: match.to.line, ch: match.to.ch + 1 }, { className: "cm-brace-pair" }));
      if (match.from.line !== match.to.line) {
        const start = Math.min(match.from.line, match.to.line);
        const end = Math.max(match.from.line, match.to.line);
        for (let line = start; line <= end; line++) {
          editor.addLineClass(line, "background", "cm-brace-block");
          state.braceMarks.push({ clear: () => editor.removeLineClass(line, "background", "cm-brace-block") });
        }
      }
    }
    // Enclosing block guide from source offset
    const text = editor.getValue();
    const offset = editor.indexFromPos(cur);
    const range = window.LarkJava.enclosingBraceRange(text, offset);
    if (range) {
      const from = editor.posFromIndex(range.from);
      const to = editor.posFromIndex(range.to);
      if (!match || match.from.line !== from.line) {
        state.braceMarks.push(editor.markText(from, { line: from.line, ch: from.ch + 1 }, { className: "cm-brace-pair" }));
        state.braceMarks.push(editor.markText(to, { line: to.line, ch: to.ch + 1 }, { className: "cm-brace-pair" }));
      }
    }
  }

  function jumpMatchingBrace() {
    const editor = activeCm();
    if (!editor) return;
    const cur = editor.getCursor();
    const match = editor.findMatchingBracket(cur) || editor.findMatchingBracket({ line: cur.line, ch: Math.max(0, cur.ch - 1) });
    if (!match || !match.match) return toast("No matching brace here.");
    editor.setCursor(match.to);
    editor.scrollIntoView(match.to, 60);
    updateBraceGuide(editor);
  }

  let editorAnalysisTimer;
  function scheduleEditorAnalysis() {
    clearTimeout(editorAnalysisTimer);
    const project = state.project;
    const path = state.active;
    editorAnalysisTimer = setTimeout(() => {
      if (state.project !== project || state.active !== path) return;
      renderStructure();
      refreshLocalProblems();
      renderProblems();
      markErrors();
    }, 250);
  }

  function collectJavaOverlays() {
    const overlays = {};
    state.files.forEach((file) => {
      if (isVirtualTab(file.path) || !file.path.endsWith(".java")) return;
      const doc = docs.get(file.path);
      const text = doc ? doc.getValue() : file.content;
      if (typeof text === "string" && text.length <= 400000) overlays[file.path] = text;
    });
    return overlays;
  }

  function scheduleCompileCheck() {
    if (sharedGuest || window.LarkShareEditing?.active(state.active)) return;
    if ((fileByPath(state.active)?.content || "").length > 400000) return;
    ++state.checkSeq;
    if (state.checkTimer) clearTimeout(state.checkTimer);
    if (window.LarkIntel && (!state.settings || state.settings.intelEnabled !== false)) {
      const delay = (state.settings && Number(state.settings.intelDelayMs)) || 450;
      window.LarkIntel.scheduleAnalyze(delay, (signal) => {
        runCompileCheck(signal).catch(() => {});
      });
      return;
    }
    state.checkTimer = setTimeout(() => {
      state.checkTimer = null;
      runCompileCheck().catch(() => {});
    }, 1100);
  }

  async function runCompileCheck(signal) {
    if (!state.project) return;
    const project = state.project.id;
    const seq = ++state.checkSeq;
    const useIntel = window.LarkIntel && (!state.settings || state.settings.intelEnabled !== false);

    if (useIntel) {
      try {
        const version = window.LarkIntel.currentVersion();
        const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
        const res = await netFetch("/api/intel/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Lark": "1" },
          body: JSON.stringify({ project, overlays: collectJavaOverlays(), version }),
          signal
        });
        const data = await res.json().catch(() => ({ ok: false, error: "Analyze response was not valid JSON." }));
        if (!res.ok || !data.ok) throw new Error(data.error || "Analyze failed");
        if (seq !== state.checkSeq || !state.project || state.project.id !== project) return;
        state.intelActive = true;
        state.compileProblems = data.problems || [];
        state.markProblems = state.compileProblems;
        state.problems = (state.problems || []).filter((p) => p.severity !== "error" && p.severity !== "warning");
        if (state.active) {
          window.LarkIntel.Dismissals.reconcileFile(project, state.active, state.compileProblems);
          window.LarkIntel.FailedFixes.reconcileFile(project, state.active, state.compileProblems);
        }
        refreshLocalProblems();
        renderProblems();
        markErrors();
        if (window.LarkChromaticEditor && Array.isArray(data.semanticLegend) && data.semanticTokens) {
          if (cm && state.active && data.semanticTokens[state.active]) {
            window.LarkChromaticEditor.applySemanticTokens(cm, state.active, version, data.semanticLegend, data.semanticTokens[state.active]);
          }
          if (cmB && state.activeB && data.semanticTokens[state.activeB]) {
            window.LarkChromaticEditor.applySemanticTokens(cmB, state.activeB, version, data.semanticLegend, data.semanticTokens[state.activeB]);
          }
        }
        if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
        const errCount = state.compileProblems.filter((p) => p.severity === "error").length;
        if ($("status-check")) {
          $("status-check").textContent = data.clean ? "Compiles" : (errCount ? errCount + " error" + (errCount === 1 ? "" : "s") : "Warnings");
          $("status-check").dataset.state = data.clean ? "ok" : (errCount ? "err" : "warn");
        }
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
        state.intelActive = false;
      }
    }

    await flushSaves(true);
    if ([...state.dirty].some(path => fileByPath(path)?.externalConflict)) return;
    if (seq !== state.checkSeq || !state.project || state.project.id !== project) return;
    try {
      const data = await api("POST", "/api/check", { project });
      if (seq !== state.checkSeq || !state.project || state.project.id !== project) return;
      state.compileProblems = data.problems || [];
      state.markProblems = state.compileProblems;
      // A newer compile supersedes errors from the last Run.
      state.problems = (state.problems || []).filter((p) => p.severity !== "error" && p.severity !== "warning");
      renderProblems();
      markErrors();
      if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
      const errCount = state.compileProblems.filter((p) => p.severity === "error").length;
      if ($("status-check")) {
        $("status-check").textContent = data.clean ? "Compiles" : (errCount ? errCount + " error" + (errCount === 1 ? "" : "s") : "Warnings");
        $("status-check").dataset.state = data.clean ? "ok" : (errCount ? "err" : "warn");
      }
    } catch (err) {
      if (seq !== state.checkSeq || !state.project || state.project.id !== project) return;
      if ($("status-check")) {
        $("status-check").textContent = "";
        delete $("status-check").dataset.state;
      }
    }
  }

  function openProjectSearch() {
    if (!$("modal").hidden) return;
    closePopovers();
    if (workspaceCtrl) {
      workspaceCtrl.setActivity("search", false);
      return;
    }
    const box = $("search-panel");
    if (!box) return openPalette("open");
    box.hidden = false;
    $("search-input").value = "";
    $("search-results").replaceChildren();
    $("search-input").focus();
    state.searchHits = [];
    state.searchIndex = 0;
  }

  function closeProjectSearch() {
    if ($("search-panel")) $("search-panel").hidden = true;
  }

  function runProjectSearch(query) {
    const q = (query || "").trim();
    const list = $("search-results");
    if (!list) return;
    list.replaceChildren();
    state.searchHits = [];
    if (!q) {
      list.appendChild(note("Type to search the project."));
      return;
    }
    const lower = q.toLowerCase();
    const searchable = state.files.filter(file => file.path.endsWith(".java") || file.path.endsWith(".txt"));
    const nativeMatches = window.LarkSearch?.matches(searchable, q);
    if (nativeMatches) {
      const lines = searchable.map(file => (file.content || "").split("\n"));
      nativeMatches.forEach(([fileIndex, lineIndex]) => {
        state.searchHits.push({ file: searchable[fileIndex].path, line: lineIndex + 1, text: lines[fileIndex][lineIndex].trim() });
      });
    } else searchable.forEach((file) => {
      const lines = (file.content || "").split("\n");
      lines.forEach((line, i) => {
        if (!line.toLowerCase().includes(lower)) return;
        state.searchHits.push({ file: file.path, line: i + 1, text: line.trim() });
      });
    });
    if (!state.searchHits.length) {
      list.appendChild(note("No matches."));
      return;
    }
    state.searchHits.slice(0, 80).forEach((hit, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-hit" + (index === state.searchIndex ? " active" : "");
      btn.innerHTML = "<strong></strong><span></span>";
      btn.querySelector("strong").textContent = hit.file + ":" + hit.line;
      btn.querySelector("span").textContent = hit.text.slice(0, 120);
      btn.addEventListener("click", () => {
        closeProjectSearch();
        jumpTo(hit.file, hit.line, 1);
      });
      list.appendChild(btn);
    });
  }

  async function introduceVarAtSelection() {
    const editor = activeCm();
    const path = activePath();
    if (!editor || !path || !path.endsWith(".java")) return toast("Select an expression in a Java file.");
    if (!editor.somethingSelected()) return toast("Select the expression first.");
    const selected = editor.getSelection();
    const values = await formDialog({
      title: "Introduce variable",
      ok: "Introduce",
      fields: [
        { name: "name", label: "Name", value: "value" },
        { name: "type", label: "Type (blank = guess)", value: "" }
      ]
    });
    if (!values) return;
    const plan = window.LarkJava.introduceVariable(editor.getValue(), selected, values.name.trim(), values.type.trim());
    if (!plan) return toast("Couldn't introduce a variable from that selection.");
    const from = editor.getCursor("from");
    suppress = true;
    editor.replaceSelection(plan.replacement);
    editor.replaceRange(plan.declaration + "\n" + (editor.getLine(from.line).match(/^\s*/) || [""])[0], { line: from.line, ch: 0 });
    suppress = false;
    let next = editor.getValue();
    if (plan.importHints && plan.importHints.length) {
      const withImp = window.LarkJava.ensureImports(next, plan.importHints);
      if (withImp) {
        updateBookmarkPositions(path, editor);
        invalidateBookmarkAnchors(path);
        suppress = true;
        editor.setValue(withImp);
        suppress = false;
        repaintOpenBookmarks(path);
        next = withImp;
      }
    }
    const file = fileByPath(path);
    if (file) file.content = next;
    state.dirty.add(path);
    afterEdit();
    toast("Introduced " + values.name.trim() + ".");
  }

  async function extractMethodAtSelection() {
    const editor = activeCm();
    const path = activePath();
    if (!editor || !path || !path.endsWith(".java")) return toast("Select statements in a Java file.");
    if (!editor.somethingSelected()) return toast("Select the code to extract first.");
    const selected = editor.getSelection();
    const values = await formDialog({
      title: "Extract method",
      ok: "Extract",
      fields: [{ name: "name", label: "Method name", value: "extracted" }]
    });
    if (!values) return;
    const methodName = values.name.trim();
    if (!/^[A-Za-z_][\w$]*$/.test(methodName) || (window.LarkJava.keywords || []).includes(methodName)) {
      return toast("Pick a valid Java method name.");
    }
    const indent = " ".repeat((state.settings && state.settings.indentSize) || 4);
    const plan = window.LarkJava.extractMethod(editor.getValue(), selected, methodName, indent);
    if (!plan) return toast("Couldn't extract that selection. Select complete statements inside a method.");
    // Replace selection with the call first, then insert the new method before the class's closing brace
    // (appending at EOF used to land outside the class — the classic "couldn't find position" failure).
    suppress = true;
    editor.replaceSelection(plan.call);
    const text = editor.getValue();
    const closeAt = window.LarkJava.classCloseIndex(text);
    if (closeAt < 0) {
      suppress = false;
      return toast("Couldn't find the class closing brace to insert the new method.");
    }
    const before = text.slice(0, closeAt);
    const insert = (before.endsWith("\n") ? "" : "\n") + plan.method + (plan.method.endsWith("\n") ? "" : "\n");
    editor.replaceRange(insert, editor.posFromIndex(closeAt), editor.posFromIndex(closeAt));
    suppress = false;
    const file = fileByPath(path);
    if (file) file.content = editor.getValue();
    state.dirty.add(path);
    afterEdit();
    toast(plan.note || ("Extracted " + methodName + "()."));
  }


  function updateSplitButton() {
    const btn = $("split-editor");
    if (!btn) return;
    btn.textContent = state.split ? "Unsplit" : "Split";
    btn.title = state.split
      ? "Close split editor (Ctrl+\\)"
      : "Split editor (Ctrl+\\)";
    btn.setAttribute("aria-pressed", state.split ? "true" : "false");
  }

  function resetSplitWidths() {
    let ratio = 50;
    try { ratio = Math.max(10, Math.min(90, Number(localStorage.getItem("lark-split-ratio")) || 50)); } catch (e) {}
    applySplitRatio(ratio);
  }

  function applySplitRatio(ratio) {
    const colA = $("editor-col-a");
    const colB = $("editor-col-b");
    if (colA) {
      colA.style.flex = "1 1 " + ratio + "%";
      colA.style.width = "";
      colA.style.maxWidth = "";
    }
    if (colB) {
      colB.style.flex = "1 1 " + (100 - ratio) + "%";
      colB.style.width = "";
      colB.style.maxWidth = "";
    }
    const bar = $("editor-split-bar");
    if (bar) bar.setAttribute("aria-valuenow", String(Math.round(ratio)));
  }

  /** keepSide: "a" keeps the left file as primary; "b" promotes the right file. */
  function setSplit(on, keepSide) {
    const want = !!on;
    if (!want && state.split) {
      const promote = keepSide === "b" ? state.activeB : null;
      state.split = false;
      state.activeB = null;
      focusedEditor = "a";
      document.body.classList.remove("split-on", "dragging-split");
      const colB = $("editor-col-b");
      const bar = $("editor-split-bar");
      if (colB) colB.hidden = true;
      if (cmB && cmB._larkMinimap) cmB._larkMinimap.cancel();
      if (bar) bar.hidden = true;
      resetSplitWidths();
      updateSplitButton();
      renderTabsB();
      if (promote && fileByPath(promote)) openPath(promote);
      else if (cm) cm.refresh();
      return;
    }
    state.split = want;
    document.body.classList.toggle("split-on", state.split);
    const colB = $("editor-col-b");
    const bar = $("editor-split-bar");
    if (colB) colB.hidden = !state.split;
    if (bar) bar.hidden = !state.split;
    if (state.split) {
      resetSplitWidths();
      ensureSplitEditor();
      if (!state.activeB && state.active) openPath(state.active, { side: "b" });
      if (cmB) cmB.refresh();
    } else {
      state.activeB = null;
      focusedEditor = "a";
      resetSplitWidths();
    }
    updateSplitButton();
    renderTabsB();
    if (cm) cm.refresh();
  }

  function toggleSplit() {
    closePopovers();
    if (state.split) setSplit(false, "a");
    else setSplit(true);
  }

  function closeSplit() {
    setSplit(false, "a");
  }

  function renderTabsB() {
    const box = $("tabs-b");
    if (!box) return;
    box.replaceChildren();
    if (!state.split) return;
    const path = state.activeB;
    if (!path) {
      const hint = document.createElement("span");
      hint.className = "muted pad";
      hint.textContent = "Open a file here";
      box.appendChild(hint);
      return;
    }
    const tab = document.createElement("div");
    tab.className = "tab on";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab-name";
    btn.textContent = path.split("/").pop();
    btn.title = path;
    btn.addEventListener("click", () => openPath(path, { side: "b" }));
    tab.appendChild(btn);
    box.appendChild(tab);
  }

  function bindEditorSplitBar() {
    const bar = $("editor-split-bar");
    const row = $("editors-row");
    const colA = $("editor-col-a");
    const colB = $("editor-col-b");
    if (!bar || !row || !colA || !colB || bar._larkBound) return;
    bar._larkBound = true;
    bar.tabIndex = 0;
    bar.setAttribute("role", "separator");
    bar.setAttribute("aria-label", "Resize editors");
    bar.setAttribute("aria-orientation", "vertical");
    bar.setAttribute("aria-valuemin", "10");
    bar.setAttribute("aria-valuemax", "90");
    bar.addEventListener("keydown", event => {
      if (!state.split || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const total = colA.clientWidth + colB.clientWidth;
      const step = (event.shiftKey ? 10 : 2) * (event.key === "ArrowLeft" ? -1 : 1);
      const ratio = Math.max(10, Math.min(90, colA.clientWidth / total * 100 + step));
      applySplitRatio(ratio);
      try { localStorage.setItem("lark-split-ratio", String(ratio)); } catch (e) {}
      refreshAllEditors();
    });
    const CLOSE_PX = 72;
    bar.addEventListener("pointerdown", (event) => {
      if (!state.split) return;
      event.preventDefault();
      bar.setPointerCapture(event.pointerId);
      document.body.classList.add("dragging", "dragging-split");
      const pointerId = event.pointerId;
      const rowRect = () => row.getBoundingClientRect();
      let raf = 0;
      let latest = null;
      const apply = () => {
        raf = 0;
        if (!latest) return;
        const rect = rowRect();
        const x = Math.min(rect.right - 4, Math.max(rect.left + 4, latest.clientX));
        let left = Math.min(rect.width - 6, Math.max(0, x - rect.left));
        const right = Math.max(0, rect.width - left - 6);
        colA.style.flex = "0 0 auto";
        colB.style.flex = "0 0 auto";
        colA.style.width = left + "px";
        colB.style.width = right + "px";
      };
      const move = (ev) => {
        if (ev.pointerId !== pointerId) return;
        latest = ev;
        if (!raf) raf = requestAnimationFrame(apply);
      };
      const up = (ev) => {
        if (ev && ev.pointerId !== pointerId) return;
        if (raf) cancelAnimationFrame(raf);
        if (latest) apply();
        try { bar.releasePointerCapture(pointerId); } catch (e) {}
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
        bar.removeEventListener("pointercancel", up);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        document.body.classList.remove("dragging", "dragging-split");
        const aW = colA.getBoundingClientRect().width;
        const bW = colB.getBoundingClientRect().width;
        // Drag divider all the way left → close left, keep right as the editor.
        if (aW < CLOSE_PX) {
          setSplit(false, "b");
          toast("Closed left pane.");
          return;
        }
        // Drag divider all the way right → close right split.
        if (bW < CLOSE_PX) {
          setSplit(false, "a");
          toast("Closed split.");
          return;
        }
        // Keep the chosen proportion through window resizing and reopening a split.
        const total = Math.max(1, aW + bW);
        const ratio = aW / total * 100;
        applySplitRatio(ratio);
        try { localStorage.setItem("lark-split-ratio", String(ratio)); } catch (e) {}
        refreshAllEditors();
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
      bar.addEventListener("pointercancel", up);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      move(event);
    });
    bar.addEventListener("dblclick", () => {
      if (!state.split) return;
      resetSplitWidths();
      if (cm) cm.refresh();
      if (cmB) cmB.refresh();
    });
  }

  function renderStructure() {
    const box = $("structure-list");
    if (!box) return;
    box.replaceChildren();
    if (isVirtualTab(state.active)) {
      box.appendChild(note("Settings tab active."));
      return;
    }
    const file = state.active ? fileByPath(state.active) : null;
    if (file && file.content.length > 400000) {
      box.appendChild(note("Large-file mode: background analysis and formatting paused."));
      return;
    }
    if (!file || !file.path.endsWith(".java")) {
      box.appendChild(note("Open a .java file."));
      return;
    }
    const symbols = parsedFile(file).symbols;
    if (!symbols.length) {
      box.appendChild(note("No members yet."));
      return;
    }
    symbols.forEach((sym) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "outline-row " + sym.kind;
      btn.style.paddingLeft = (6 + sym.indent * 10) + "px";
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent = sym.kind;
      const label = sym.kind === "method" || sym.kind === "ctor"
        ? sym.name + (sym.detail || "()")
        : (sym.kind === "field" ? sym.detail + " " + sym.name : sym.name);
      const name = document.createElement("span");
      name.className = "outline-name"; name.textContent = label;
      btn.append(name, kind);
      btn.title = sym.signature || label;
      btn.addEventListener("click", () => jumpTo(file.path, sym.line, 1));
      box.appendChild(btn);
    });
  }

  function note(text) {
    const p = document.createElement("p");
    p.className = "muted pad";
    p.textContent = text;
    return p;
  }

  function renderMains() {
    const select = $("main-class");
    const current = state.project ? (state.project.mainClass || "") : "";
    const found = [];
    state.files.forEach((file) => {
      if (!file.path.endsWith(".java")) return;
      parsedFile(file).mains.forEach((name) => {
        if (!found.includes(name)) found.push(name);
      });
    });
    if (current && !found.includes(current)) found.unshift(current);
    select.replaceChildren();
    if (!found.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No main method";
      select.appendChild(opt);
      return;
    }
    found.forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      const shortName = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : name;
      opt.textContent = shortName + ".java";
      opt.title = name;
      select.appendChild(opt);
    });
    select.value = current && found.includes(current) ? current : found[0];
    if (state.project && !current && found[0]) {
      state.project.mainClass = found[0];
      api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { mainClass: found[0] }).catch(() => {});
    }
  }

  function fileForMain(mainClass) {
    if (!mainClass) return null;
    const type = mainClass.includes(".") ? mainClass.slice(mainClass.lastIndexOf(".") + 1) : mainClass;
    const pkg = mainClass.includes(".") ? mainClass.slice(0, mainClass.lastIndexOf(".")) : "";
    const match = state.files.find((file) => {
      if (!file.path.endsWith(".java")) return false;
      const parsed = parsedFile(file);
      return parsed.pkg === pkg && parsed.symbols.some((sym) => sym.indent === 0 && sym.name === type && sym.kind !== "method" && sym.kind !== "field");
    });
    return match ? match.path : null;
  }

  let projectWatch = null;
  let projectWatchTimer = null;
  let projectMutationDepth = 0;
  function stopProjectWatch(watch = projectWatch) {
    if (!watch) return;
    if (watch === projectWatch) { projectWatch = null; clearTimeout(projectWatchTimer); }
    if (watch.id) api("DELETE", "/api/projects/" + encodeURIComponent(watch.project) + "/watch/" + encodeURIComponent(watch.id)).catch(() => {});
  }
  function ownWatcherWrite(project, path, content) {
    const key = project + "\0" + path;
    const entries = (watcherOwnWrites.get(key) || []).filter(entry => entry.until > Date.now());
    if (entries.length) watcherOwnWrites.set(key, entries); else watcherOwnWrites.delete(key);
    return entries.some(entry => entry.content === content);
  }
  function hasPendingWatcherWrite(project, changes) {
    const prefix = project + "\0";
    for (const [key, entries] of watcherOwnWrites) {
      if (!key.startsWith(prefix) || !entries.some(entry => entry.pending)) continue;
      const path = key.slice(prefix.length);
      if (!changes || changes.some(change => change.path === path || path.startsWith(change.path + "/"))) return true;
    }
    return false;
  }
  function applyProjectChanges(changes) {
    let changed = false, conflict = false, sharedConflict = false;
    const open = new Set(state.open || []);
    for (const entry of changes || []) {
      const path = entry.path;
      if (!path || !entry.type) continue;
      if (entry.type === "unavailable") {
        const file = fileByPath(path);
        if (file && (state.dirty.has(path) || open.has(path))) {
          if (!file.externalConflict) conflict = true;
          file.externalConflict = true; file.conflictVersion = (file.conflictVersion || 0) + 1;
          clearTimeout(state.timers.get(path)); state.timers.delete(path);
        }
        continue;
      }
      if (entry.type === "delete") {
        const prefix = path + "/";
        projectBookmarks().filter(item => item.path === path || item.path.startsWith(prefix)).forEach(item => {
          bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id); item.status = "unresolved";
        });
        saveBookmarks();
        const dirs = state.dirs.filter(dir => dir !== path && !dir.startsWith(prefix));
        if (dirs.length !== state.dirs.length) { state.dirs = dirs; changed = true; }
        state.files = state.files.filter(file => {
          if (file.path !== path && !file.path.startsWith(prefix)) return true;
          changed = true;
          if (state.dirty.has(file.path) || open.has(file.path) || window.LarkShareEditing?.active(file.path)) {
            if (window.LarkShareEditing?.active(file.path)) sharedConflict = true;
            if (!file.externalConflict) conflict = true;
            file.externalConflict = true; file.conflictVersion = (file.conflictVersion || 0) + 1; file.missingFromDisk = true;
            clearTimeout(state.timers.get(file.path)); state.timers.delete(file.path);
            return true;
          }
          docs.delete(file.path); parsedCache.delete(file.path);
          return false;
        });
        continue;
      }
      if (entry.type === "directory") {
        if (!state.dirs.includes(path)) { state.dirs.push(path); changed = true; }
        continue;
      }
      if (entry.type !== "file" || typeof entry.content !== "string") continue;
      let file = fileByPath(path);
      if (!file) { state.files.push({ path: path, content: entry.content }); changed = true; continue; }
      if (file.missingFromDisk) { file.missingFromDisk = false; changed = true; }
      if (entry.content === file.content || ownWatcherWrite(state.project.id, path, entry.content)) continue;
      if (state.dirty.has(path) || window.LarkShareEditing?.active(path)) {
        if (window.LarkShareEditing?.active(path)) sharedConflict = true;
        if (!file.externalConflict) conflict = true;
        file.externalConflict = true;
        file.conflictVersion = (file.conflictVersion || 0) + 1;
        clearTimeout(state.timers.get(path)); state.timers.delete(path);
        continue;
      }
      file.content = entry.content; parsedCache.delete(path); changed = true;
      const doc = docs.get(path);
      if (doc && doc.getValue() !== entry.content) {
        invalidateBookmarkAnchors(path);
        const selections = doc.listSelections();
        const views = [state.active === path ? cm : null, state.activeB === path ? cmB : null]
          .filter(Boolean).map(editor => ({ editor, scroll: editor.getScrollInfo() }));
        suppress = true;
        try { doc.replaceRange(entry.content, {line: 0, ch: 0}, doc.posFromIndex(doc.getValue().length), "+external"); doc.setSelections(selections); }
        finally { suppress = false; }
        repaintOpenBookmarks(path);
        views.forEach(({ editor, scroll }) => editor.scrollTo(scroll.left, scroll.top));
      }
    }
    if (changed) {
      const tree = $("tree"), scroll = tree ? tree.scrollTop : 0;
      renderTree(); if (tree) tree.scrollTop = scroll;
      renderTabs(); renderTabsB(); renderMains(); refreshLocalProblems(); renderProblems();
    }
    if (conflict) {
      setSaveStatus("External change · save paused");
      toast(sharedConflict ? "A shared file changed outside Lark. The shared document is preserved; end Share before choosing how to save it." : "A file changed outside Lark. Your open edits are preserved; save manually to choose whether to overwrite it.");
    }
  }
  async function reconcileProjectWatch(watch) {
    const data = await api("GET", "/api/projects/" + encodeURIComponent(watch.project));
    if (projectWatch !== watch || state.project?.id !== watch.project || projectMutationDepth || hasPendingWatcherWrite(watch.project, null)) return false;
    const incoming = data.project.files || [], dirs = data.project.dirs || [];
    const paths = new Set(incoming.map(file => file.path));
    const dirPaths = new Set(dirs);
    const changes = state.dirs.filter(path => !dirPaths.has(path)).map(path => ({ path, type: "delete" }));
    state.files.forEach(file => { if (!paths.has(file.path) && !file.missingFromDisk) changes.push({ path: file.path, type: "delete" }); });
    dirs.forEach(path => changes.push({ path, type: "directory" }));
    incoming.forEach(file => changes.push({ path: file.path, type: file.binary || file.tooBig ? "unavailable" : "file", content: file.content }));
    applyProjectChanges(changes);
    return true;
  }
  async function pollProjectWatch(watch) {
    if (projectWatch !== watch || state.project?.id !== watch.project) return;
    if (projectMutationDepth) { projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 250); return; }
    if (!watch.id) {
      try {
        const next = await api("POST", "/api/projects/" + encodeURIComponent(watch.project) + "/watch", {});
        if (projectWatch !== watch) { stopProjectWatch({ project: watch.project, id: next.id }); return; }
        watch.id = next.id; watch.cursor = next.cursor; watch.needsReconcile = true;
      } catch (_) { if (projectWatch === watch) projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 3000); return; }
    }
    try {
      if (watch.needsReconcile) {
        if (!await reconcileProjectWatch(watch)) { projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 250); return; }
        watch.needsReconcile = false;
      }
      const result = await api("GET", "/api/projects/" + encodeURIComponent(watch.project) + "/watch/" + encodeURIComponent(watch.id) + "?cursor=" + watch.cursor);
      if (projectWatch !== watch) return;
      if (projectMutationDepth) { projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 250); return; }
      if (!result.overflow && hasPendingWatcherWrite(watch.project, result.changes)) { projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 250); return; }
      if (result.overflow) {
        if (!await reconcileProjectWatch(watch)) { projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 250); return; }
      } else applyProjectChanges(result.changes);
      watch.cursor = result.cursor;
    } catch (error) {
      if (projectWatch !== watch) return;
      if (error.status !== 404) {
        projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 1500);
        return;
      }
      try {
        const next = await api("POST", "/api/projects/" + encodeURIComponent(watch.project) + "/watch", {});
        if (projectWatch !== watch) { stopProjectWatch({ project: watch.project, id: next.id }); return; }
        stopProjectWatch(watch);
        watch = { project: watch.project, id: next.id, cursor: next.cursor, needsReconcile: true };
        projectWatch = watch;
      } catch (_) { /* Retry without scanning while the connection is unavailable. */ }
    }
    if (projectWatch === watch) projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 750);
  }

  async function openProject(id) {
    if (state.project) await flushSaves();
    if (window.LarkShareEditing?.sessionActive() && (sharedGuest || (window.LarkShareEditing.project() !== id))) throw new Error("Leave or end Share before switching projects.");
    flushBookmarkTimer(cm, state.active);
    flushBookmarkTimer(cmB, state.activeB);
    window.LarkFlow?.projectChanged();
    hideWelcome();
    try { localStorage.setItem("lark-skip-welcome", "1"); } catch (e) {}
    let nextWatch = null;
    try { if (!sharedGuest) nextWatch = await api("POST", "/api/projects/" + encodeURIComponent(id) + "/watch", {}); }
    catch (_) { /* Opening a project must remain possible if watching is unavailable. */ }
    let data;
    try { data = await api("GET", "/api/projects/" + encodeURIComponent(id)); }
    catch (error) { if (nextWatch) stopProjectWatch({ project: id, id: nextWatch.id }); throw error; }
    if (state.project?.id !== id) {
      watcherOwnWrites.clear();
      const oldTerminal = state.terminal; state.terminal = null; state.terminalEpoch++; state.terminalStart = null; stopTerminalPoll();
      if (oldTerminal) { try { await api("POST", "/api/terminal/" + encodeURIComponent(oldTerminal.id) + "/stop", {}); } catch (_) { } }
      if ($("terminal-git-status")) $("terminal-git-status").textContent = "";
    }
    const localEntry = await window.LarkLocalFiles.get(id);
    if (localEntry) {
      if (nextWatch) { stopProjectWatch({ project: id, id: nextWatch.id }); nextWatch = null; }
      const selectedFiles = await window.LarkLocalFiles.read(id,localEntry);
      const selectedPaths = new Set(selectedFiles.map(file => file.path));
      for (const old of data.project.files || []) {
        if (!selectedPaths.has(old.path)) await api("DELETE", "/api/projects/" + encodeURIComponent(id) + "/file?path=" + encodeURIComponent(old.path), null, true);
      }
      for (const file of selectedFiles) await api("PUT", "/api/projects/" + encodeURIComponent(id) + "/file", file, true);
      data.project.files = selectedFiles;
      data.project.path = "Selected " + localEntry.handle.kind + ": " + localEntry.handle.name + " (changes save here)";
      data.project.singleFile = localEntry.handle.kind === "file";
    }
    try {
      const hidden = JSON.parse(localStorage.getItem("lark-hidden-recent-projects") || "[]");
      if (Array.isArray(hidden)) localStorage.setItem("lark-hidden-recent-projects", JSON.stringify(hidden.filter(item => item !== id)));
    } catch (_) {}
    state.project = data.project;
    state.files = (data.project.files || []).filter((file) => !file.binary && !file.tooBig);
    state.dirs = data.project.dirs || [];
    state.open = [];
    state.active = null;
    state.selected = null;
    if ($("settings-view")) $("settings-view").hidden = true;
    state.problems = [];
    state.markProblems = [];
    state.runConfigs = data.project.runConfigs || [];
    state.discoveredTests = [];
    state.dirty.clear();
    setSplit(false, "a");
    renderRunConfigMenu();
    if (!sharedGuest) setTimeout(() => loadGitBranches().catch(() => {}), 0);
    state.timers.forEach((timer) => clearTimeout(timer));
    state.timers.clear();
    docs.clear();
    bookmarkMarks.clear();
    parsedCache.clear();
    clearMarks();
    location.hash = encodeURIComponent(id);
    document.title = "Lark — " + data.project.name;
    $("path-note").textContent = data.project.path;
    if ($("args") && (!$("args").value || $("args").dataset.fromDefault === "1")) {
      $("args").value = (state.settings && state.settings.defaultJvmArgs) || "";
      $("args").dataset.fromDefault = "1";
    }
    syncSmartBuildUi();
    renderProjects();
    renderTree();
    renderBookmarks();
    renderMains();
    renderProblems();
    stopProjectWatch();
    if (nextWatch) {
      projectWatch = { project: id, id: nextWatch.id, cursor: nextWatch.cursor };
      const watch = projectWatch;
      projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 0);
    } else if (!sharedGuest && !localEntry) {
      toast("Automatic file updates are unavailable. Lark will retry.");
      const watch = { project: id, id: null, cursor: 0 };
      projectWatch = watch;
      projectWatchTimer = setTimeout(() => pollProjectWatch(watch), 3000);
    } else if (localEntry) {
      toast("This browser-linked copy cannot watch the original folder. Reopen it with Open folder for automatic updates.");
    }
    const file = fileForMain(data.project.mainClass) || (state.files.find((item) => item.path.endsWith(".java")) || state.files[0] || {}).path;
    if (file) openPath(file);
    else showEmpty();
    api("PUT", "/api/settings", { lastProject: id }).catch(() => {});
    if (state.consoleTab === "terminal" && !state.terminal) ensureTerminal().catch(err => toast(err.message));
  }

  async function refreshProjects(id) {
    const data = await api("GET", "/api/projects");
    state.projects = data.projects;
    renderProjects();
    if (id) await openProject(id);
    else if (!state.projects.length) {
      stopProjectWatch();
      state.project = null;
      state.files = [];
      state.dirs = [];
      showEmpty();
      renderTree();
    }
  }

  function classTemplate(kind, name, pkg) {
    const head = pkg ? "package " + pkg + ";\n\n" : "";
    if (kind === "interface") return head + "public interface " + name + " {\n}\n";
    if (kind === "record") return head + "public record " + name + "() {\n}\n";
    if (kind === "enum") return head + "public enum " + name + " {\n}\n";
    if (/^main$/i.test(String(name || "").trim())) {
      const indent = (state.settings && state.settings.indentWithTabs)
        ? "\t"
        : " ".repeat((state.settings && Number(state.settings.indentSize)) || 4);
      return head
        + "public class " + name + " {\n"
        + indent + "public static void main(String[] args) {\n"
        + indent + indent + "\n"
        + indent + "}\n"
        + "}\n";
    }
    return head + "public class " + name + " {\n}\n";
  }

  async function createClass() {
    if (!state.project) return toast("Create a project first.");
    // Pause console autofocus while the dialog is open.
    const reply = $("console-reply");
    if (reply) reply.dataset.armed = "1";
    const dir = (selectedDir() || "src").replace(/\/+$/, "") || "src";
    const values = await formDialog({
      title: "New class",
      ok: "Create",
      note: "Creates in folder: " + dir + "/",
      fields: [
        { name: "className", label: "Class name", value: "" },
        { name: "packageName", label: "Package", value: packageFor(dir) },
        { name: "kind", label: "Kind", type: "select", value: "class", options: ["class", "interface", "record", "enum"] }
      ]
    });
    if (!values) return;
    const name = values.className.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return toast("Use a Java name, like Book or Shelf.");
    const pkg = values.packageName.trim();
    if (pkg && !/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*$/.test(pkg)) return toast("Packages look like library or library.shelf.");
    // Always place the new class inside the selected explorer folder.
    const path = dir + "/" + name + ".java";
    if (fileByPath(path)) return toast("There's already a file at " + path + ".");
    const content = classTemplate(values.kind, name, pkg);
    await writeNewFile(path, content);
    toast("Created " + path);
  }

  function currentJavaParsed() {
    if (!state.active || !state.active.endsWith(".java")) return null;
    const file = fileByPath(state.active);
    return file ? parsedFile(file) : null;
  }

  function afterEdit() {
    const file = fileByPath(state.active);
    if (file) file.content = cm.getValue();
    state.dirty.add(state.active);
    scheduleSave(state.active);
    renderStructure();
    refreshLocalProblems();
    renderProblems();
    markErrors();
    scheduleCompileCheck();
  }

  /**
   * Assist Blocks — drag titles into the editor.
   * The placement controller renders ghost code without modifying the document.
   * Both statement and member snippets follow the pointer at structural line boundaries.
   */
  const ASSIST_BLOCK_GROUPS = [
    {
      label: "Inside a method",
      ids: ["sout", "scanner", "fori", "foreach", "while", "ife", "try", "switch", "arr", "list", "map"]
    },
    {
      label: "Arrays & homework",
      ids: ["matrix", "arrfill", "arrstats", "linsearch", "countocc", "matfill", "arrcopy", "arrrev", "splitloop"]
    },
    {
      label: "Menus & files",
      ids: ["menu", "sentinel", "fileio"]
    },
    {
      label: "Class members",
      ids: ["main"]
    }
  ];

  const ASSIST_MEMBER_IDS = { main: true, equalshash: true, tostring: true, javadoc: true };
  const ASSIST_IMPORTS = {
    scanner: ["java.util.Scanner"],
    tryr: ["java.util.Scanner"],
    list: ["java.util.List", "java.util.ArrayList"],
    map: ["java.util.Map", "java.util.HashMap"],
    foreach: ["java.util.List", "java.util.ArrayList"],
    while: ["java.util.Scanner"],
    dowhile: ["java.util.Scanner"],
    menu: ["java.util.Scanner"],
    sentinel: ["java.util.Scanner"],
    arrfill: ["java.util.Scanner"],
    matfill: ["java.util.Scanner"],
    equalshash: ["java.util.Objects"],
    fileio: []
  };

  let assistDragPayload = null;
  let assistDidDrag = false;

  function assistSnippetById(id) {
    const snips = (window.LarkJava && window.LarkJava.snippets) || [];
    return snips.find((s) => s.id === id) || null;
  }

  function assistBlockMeta(id) {
    const snip = assistSnippetById(id);
    if (!snip || !snip.text) return null;
    const member = !!ASSIST_MEMBER_IDS[id];
    return {
      id: snip.id,
      label: snip.label,
      code: snip.text,
      place: member ? "member" : "body",
      where: member ? "Drag to a class member boundary" : "Drag to a statement boundary inside a method",
      imports: ASSIST_IMPORTS[id] || []
    };
  }


  const assistPlacement = window.LarkAssist.controller(() => assistDragPayload, (editor, prepared, meta) => {
    if (window.LarkAssist.commit(editor, prepared, meta)) {
      assistDragPayload = null;
      afterEdit();
      closePopovers();
    }
  }, () => { assistDragPayload = null; document.body.classList.remove("assist-dragging"); });

  function clearAssistDropPreview() { assistPlacement.clear(); }

  function resolveAssistTarget(editor, pointerPos, place) {
    return { line: pointerPos.line, ch: 0, place };
  }

  function insertAssistBlock(editor, target, meta, replace) {
    const prepared = window.LarkAssist.plan(editor, target, meta);
    if (prepared.error) { toast(prepared.error); return false; }
    const changed = window.LarkAssist.commit(editor, prepared, meta, replace);
    if (changed) afterEdit();
    return changed;
  }

  function insertCodeAt(editor, pos, code) {
    if (!editor || !code) return false;
    const target = { line: (pos && pos.line) || 0, ch: 0 };
    return insertAssistBlock(editor, target, { code: code, imports: [] });
  }

  function insertAtCursor(code) {
    const editor = activeCm() || cm;
    if (!editor || !code) return;
    const cur = editor.getCursor();
    insertCodeAt(editor, cur, code);
  }

  function wireAssistDrop(editor) {
    if (!editor || editor._larkAssistDrop) return;
    editor._larkAssistDrop = true;
    assistPlacement.wire(editor);
  }

  const assistSelectedActions = new Map();
  function renderAssistBlocks() {
    const host = $("assist-blocks");
    if (!host) return;
    host.replaceChildren();
    if (!window.LarkJava || !window.LarkJava.snippets) {
      const empty = document.createElement("p");
      empty.className = "path-note";
      empty.style.gridColumn = "1 / -1";
      empty.textContent = "Open a Java file to load Assist blocks.";
      host.appendChild(empty);
      return;
    }
    ASSIST_BLOCK_GROUPS.forEach((group) => {
      const label = document.createElement("div");
      label.className = "assist-block-group-label";
      label.textContent = group.label;
      host.appendChild(label);
      group.ids.forEach((id) => {
        const meta = assistBlockMeta(id);
        if (!meta) return;
        const card = document.createElement("div");
        card.className = "assist-block";
        card.draggable = true;
        card.dataset.assistBlock = meta.id;
        card.title = meta.where + " — drag to place";
        const title = document.createElement("button");
        title.type = "button";
        title.title = "Insert at current line, or drag to place";
        title.className = "assist-block-title";
        title.textContent = meta.label;
        const where = document.createElement("span");
        where.className = "assist-block-where";
        where.textContent = meta.place === "member" ? "Class member" : "Statement block";
        const actions = document.createElement("select");
        actions.className = "assist-block-actions";
        actions.setAttribute("aria-label", "Actions for " + meta.label);
        [["", "Actions…"], ["copy", "Copy"], ["replace", "Replace selection"]].forEach(([value, label]) => {
          const option = document.createElement("option"); option.value = value; option.textContent = label; actions.append(option);
        });
        actions.value = assistSelectedActions.get(meta.id) || "";
        const editor = activeCm();
        const locked = !editor || editor.getOption("readOnly") || editor.getOption("disableInput");
        title.disabled = !!locked;
        card.draggable = !locked;
        actions.options[2].disabled = !!locked || !editor.somethingSelected() || editor.listSelections().length !== 1;
        actions.addEventListener("change", async () => {
          const action = actions.value;
          if (!action) { assistSelectedActions.delete(meta.id); }
          else if (action === "copy") {
            try { await navigator.clipboard.writeText(meta.code); assistSelectedActions.set(meta.id, action); }
            catch (err) { actions.value = assistSelectedActions.get(meta.id) || ""; toast("Clipboard unavailable: " + err.message); }
          } else if (action === "replace") {
            const ed = activeCm();
            if (!ed || !ed.somethingSelected() || !insertAssistBlock(ed, ed.getCursor("from"), meta, true)) {
              actions.value = assistSelectedActions.get(meta.id) || ""; return;
            }
            assistSelectedActions.set(meta.id, action); closePopovers();
          }
        });
        card.append(title, actions, where);

        card.addEventListener("dragstart", (event) => {
          assistDidDrag = true;
          assistDragPayload = meta;
          document.body.classList.add("assist-dragging");
          card.classList.add("is-dragging");
          try {
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData("text/lark-assist", JSON.stringify(meta));
            event.dataTransfer.setData("text/plain", meta.code);
          } catch (e) { /* ignore */ }
        });
        card.addEventListener("dragend", () => {
          card.classList.remove("is-dragging");
          clearAssistDropPreview();
          assistDragPayload = null;
          setTimeout(() => { assistDidDrag = false; }, 0);
        });
        title.addEventListener("click", () => {
          if (assistDidDrag) return;
          const editor = activeCm() || cm;
          if (!editor) return;
          const target = resolveAssistTarget(editor, editor.getCursor(), meta.place);
          clearAssistDropPreview();
          if (!target) return toast("Open a Java class first.");
          if (insertAssistBlock(editor, target, meta)) {
            closePopovers();
            toast("Inserted " + meta.label + ".");
          }
        });
        host.appendChild(card);
      });
    });
  }

  function setAssistTab(name) {
    const menu = $("menu-assist");
    if (!menu) return;
    menu.querySelectorAll(".assist-tab").forEach((tab) => {
      const on = tab.dataset.assistTab === name;
      tab.classList.toggle("is-active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    menu.querySelectorAll(".assist-pane").forEach((pane) => {
      const on = pane.dataset.assistPane === name;
      pane.classList.toggle("is-active", on);
      pane.hidden = !on;
    });
    if (name === "blocks") renderAssistBlocks();
  }

  async function insertHomeworkBlock(kind) {
    if (!window.LarkJava || !window.LarkJava.generateHomeworkBlock) return null;
    const snip = (window.LarkJava.snippets || []).find((s) => s.id === kind);
    const label = snip ? snip.label : kind;
    let options = {};
    if (kind === "arrfill") {
      const values = await formDialog({
        title: "Fill + print array",
        ok: "Insert",
        note: "Reads ints from Scanner into an array, then prints them.",
        fields: [
          { name: "name", label: "Array variable name", value: "nums" },
          { name: "size", label: "Length", value: "10" }
        ]
      });
      if (!values) return null;
      options = { name: values.name, size: values.size };
    } else if (kind === "arrstats" || kind === "arrcopy" || kind === "arrrev") {
      const values = await formDialog({
        title: label,
        ok: "Insert",
        note: "Uses an existing int[] (or rename to match yours).",
        fields: [{ name: "name", label: "Array variable name", value: "nums" }]
      });
      if (!values) return null;
      options = { name: values.name };
    } else if (kind === "linsearch") {
      const values = await formDialog({
        title: "Linear search",
        ok: "Insert",
        note: "Scans the array for a target value and reports the index.",
        fields: [
          { name: "name", label: "Array variable name", value: "nums" },
          { name: "target", label: "Target variable name", value: "target" }
        ]
      });
      if (!values) return null;
      options = { name: values.name, target: values.target };
    } else if (kind === "countocc") {
      const values = await formDialog({
        title: "Count occurrences",
        ok: "Insert",
        note: "Tally how many times a value appears in an array or a char in a String.",
        fields: [
          {
            name: "mode",
            label: "Count in",
            type: "select",
            value: "array of ints",
            options: ["array of ints", "characters in a String"]
          },
          { name: "name", label: "Array or String name", value: "nums" }
        ]
      });
      if (!values) return null;
      options = {
        mode: String(values.mode || "").indexOf("String") >= 0 ? "string" : "array",
        name: values.name
      };
    } else if (kind === "sentinel") {
      const values = await formDialog({
        title: "Read until sentinel",
        ok: "Insert",
        note: "Keeps reading from Scanner until a stop value.",
        fields: [{
          name: "mode",
          label: "Sentinel style",
          type: "select",
          value: "integers until -1",
          options: ["integers until -1", "words until quit"]
        }]
      });
      if (!values) return null;
      options = {
        mode: String(values.mode || "").indexOf("quit") >= 0 ? "string" : "int"
      };
    } else if (kind === "fileio") {
      const values = await formDialog({
        title: "File read / write",
        ok: "Insert",
        note: "try-with-resources using Scanner and/or PrintWriter.",
        fields: [{
          name: "mode",
          label: "What to insert",
          type: "select",
          value: "read and write",
          options: ["read and write", "read only", "write only"]
        }]
      });
      if (!values) return null;
      const m = String(values.mode || "");
      options = {
        mode: m.indexOf("read only") >= 0 ? "read" : m.indexOf("write only") >= 0 ? "write" : "both"
      };
    } else if (kind === "matfill") {
      const values = await formDialog({
        title: "2D array fill",
        ok: "Insert",
        note: "Nested loops that fill matrix[i][j] from Scanner. Pair with matrix print.",
        fields: [
          { name: "name", label: "Matrix variable name", value: "matrix" },
          { name: "rows", label: "Rows", value: "3" },
          { name: "cols", label: "Columns", value: "3" }
        ]
      });
      if (!values) return null;
      options = { name: values.name, rows: values.rows, cols: values.cols };
    } else if (kind === "menu" || kind === "splitloop") {
      // no options
    } else {
      return null;
    }
    const code = window.LarkJava.generateHomeworkBlock(kind, options);
    if (!code) return null;
    insertAtCursor(code);
    return label;
  }

  function insertBeforeClassClose(code) {
    const editor = activeCm() || cm;
    if (!editor || !code) return false;
    const text = editor.getValue();
    // Prefer LarkJava's brace walk that ignores strings/comments — raw `{`/`}`
    // counting used to insert in the wrong place (or look like the fix "couldn't find" its spot).
    let insertPos = -1;
    if (window.LarkJava && typeof window.LarkJava.classCloseIndex === "function") {
      insertPos = window.LarkJava.classCloseIndex(text);
    }
    if (insertPos < 0) {
      let depth = 0;
      let opened = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === "{") {
          depth++;
          opened = true;
        } else if (c === "}") {
          depth--;
          if (opened && depth === 0) {
            insertPos = i;
            break;
          }
        }
      }
    }
    if (insertPos < 0) {
      toast("Couldn't find where to insert inside the class. Check for a missing `}`.");
      return false;
    }
    const before = text.slice(0, insertPos);
    const line = editor.posFromIndex(insertPos).line;
    const insert = (before.endsWith("\n") ? "" : "\n") + "\n" + code + (code.endsWith("\n") ? "" : "\n");
    suppress = true;
    editor.replaceRange(insert, editor.posFromIndex(insertPos), editor.posFromIndex(insertPos));
    suppress = false;
    editor.setCursor({ line: line + 2, ch: 0 });
    afterEdit();
    return true;
  }

  async function pickFields(title, fields) {
    if (!fields.length) {
      toast("This class has no fields yet.");
      return null;
    }
    const box = $("modal-fields");
    $("modal-title").textContent = title;
    $("modal-note").textContent = "Choose fields, then continue.";
    $("modal-ok").textContent = "Generate";
    box.replaceChildren();
    fields.forEach((field, index) => {
      const label = document.createElement("label");
      label.className = "field-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "f" + index;
      input.checked = true;
      input.value = field.name;
      label.append(input, document.createTextNode(" " + (field.type || field.detail || "?") + " " + field.name));
      box.appendChild(label);
    });
    $("modal").hidden = false;
    box.querySelector("input")?.focus();
    return new Promise((resolve) => {
      modalResolve = (values) => {
        if (!values) return resolve(null);
        const chosen = fields.filter((_, index) => {
          const el = box.querySelector('input[name="f' + index + '"]');
          return el && el.checked;
        });
        resolve(chosen);
      };
    });
  }

  async function runAssist(act) {
    if (act === "beautify") {
      beautifyActiveFile();
      return;
    }
    if (act === "goto") { await goToDefinition(); return; }
    if (act === "usages") { await findUsagesAtCursor(); return; }
    if (act === "rename") { await renameSymbol(); return; }
    if (act === "rename-file") { renameInFileMulti(); return; }
    if (act === "extract") { await extractMethodAtSelection(); return; }
    if (act === "introduce") { await introduceVarAtSelection(); return; }
    if (act === "brace") { jumpMatchingBrace(); return; }
    if (act === "search") { openProjectSearch(); return; }
    if (act === "check") { await runCompileCheck(); toast("Compile check finished."); return; }
    const parsed = currentJavaParsed();
    if (!parsed && act !== "explain" && act !== "snippet") return toast("Open a Java class first.");
    if (act === "explain") {
      await formDialog({
        title: "Assist",
        ok: "Got it",
        note:
          window.LarkJava.explain("private") + "\n\n" +
          window.LarkJava.explain("public") + "\n\n" +
          window.LarkJava.explain("static") + "\n\n" +
          window.LarkJava.explain("this") + "\n\n" +
          window.LarkJava.explain("override") + "\n\n" +
          window.LarkJava.explain("final") + "\n\n" +
          window.LarkJava.explain("extends") + "\n\n" +
          window.LarkJava.explain("implements") + "\n\n" +
          window.LarkJava.explain("super") + "\n\n" +
          "Tip: press Ctrl+Space and type main, fori, matrix, arrfill, menu, sentinel… to autofill building blocks.",
        fields: []
      });
      return;
    }
    if (act === "snippet") {
      if (!cm) return toast("Open a file first.");
      const snips = window.LarkJava.snippets || [];
      const values = await formDialog({
        title: "Insert building block",
        ok: "Insert",
        note: "These also appear when you press Ctrl+Space and type the short name (main, fori, matrix, arrfill…).",
        fields: [{
          name: "which",
          label: "Snippet",
          type: "select",
          value: "main",
          options: snips.map((s) => s.id + " — " + s.label)
        }]
      });
      if (!values) return;
      const id = String(values.which || "").split(" — ")[0];
      const snip = snips.find((s) => s.id === id);
      if (!snip) return;
      insertAtCursor(snip.text);
      toast("Inserted " + snip.label + ".");
      return;
    }
    if (act === "main") {
      insertBeforeClassClose(window.LarkJava.generateMain());
      toast("Inserted main method.");
      return;
    }
    if (act === "matrix") {
      if (!cm) return toast("Open a file first.");
      const values = await formDialog({
        title: "Insert matrix print loops",
        ok: "Insert",
        note: "Adds a sample int[][] and nested for-loops that print each row. Rename the variable if you already have a matrix.",
        fields: [
          { name: "name", label: "Matrix variable name", value: "matrix" },
          {
            name: "mode",
            label: "What to insert",
            type: "select",
            value: "sample + nested print loops",
            options: [
              "sample + nested print loops",
              "nested print loops only"
            ]
          }
        ]
      });
      if (!values) return;
      const includeSample = String(values.mode || "").indexOf("only") < 0;
      const code = window.LarkJava.generateMatrixPrint(values.name || "matrix", includeSample);
      insertAtCursor(code);
      toast("Inserted matrix print loops.");
      return;
    }
    const homeworkIds = window.LarkJava.homeworkBlockIds || [];
    if (act === "homework" || homeworkIds.indexOf(act) >= 0) {
      if (!cm) return toast("Open a file first.");
      let kind = act === "homework" ? "" : act;
      if (!kind) {
        const pick = await formDialog({
          title: "Insert homework block",
          ok: "Next",
          note: "Common multi-line patterns for arrays, search, menus, and files. Also available via Ctrl+Space (arrfill, menu, sentinel…).",
          fields: [{
            name: "which",
            label: "Pattern",
            type: "select",
            value: "arrfill — fill + print 1D array (Scanner)",
            options: (window.LarkJava.snippets || [])
              .filter((s) => homeworkIds.indexOf(s.id) >= 0)
              .map((s) => s.id + " — " + s.label)
          }]
        });
        if (!pick) return;
        kind = String(pick.which || "").split(" — ")[0];
      }
      const inserted = await insertHomeworkBlock(kind);
      if (inserted) toast("Inserted " + inserted + ".");
      return;
    }
    if (act === "fori" || act === "foreach" || act === "try" || act === "scanner") {
      const map = { fori: "fori", foreach: "foreach", try: "try", scanner: "scanner" };
      const snip = (window.LarkJava.snippets || []).find((s) => s.id === map[act]);
      if (!snip) return;
      insertAtCursor(snip.text);
      toast("Inserted " + snip.label + ".");
      return;
    }
    const summary = window.LarkJava.classSummary(parsed);
    if (act === "summary") {
      const lines = [];
      summary.types.forEach((t) => lines.push(t.kind + " " + t.name));
      if (summary.fields.length) {
        lines.push("", "Fields:");
        summary.fields.forEach((f) => lines.push("  " + (f.mods || []).join(" ") + " " + (f.type || f.detail) + " " + f.name));
      }
      if (summary.constructors.length) {
        lines.push("", "Constructors:");
        summary.constructors.forEach((c) => lines.push("  " + (c.signature || c.name + c.detail)));
      }
      if (summary.methods.length) {
        lines.push("", "Methods:");
        summary.methods.forEach((m) => lines.push("  " + (m.signature || m.name + m.detail)));
      }
      await formDialog({ title: "Class members", ok: "Close", note: lines.join("\n") || "Nothing found.", fields: [] });
      return;
    }
    if (act === "getters") {
      const chosen = await pickFields("Generate getters / setters", summary.fields);
      if (!chosen || !chosen.length) return;
      const mode = await formDialog({
        title: "What to generate",
        ok: "Insert",
        fields: [{
          name: "which",
          label: "Generate",
          type: "select",
          value: "both",
          options: ["both", "getters", "setters"]
        }]
      });
      if (!mode) return;
      const wantGet = mode.which !== "setters";
      const wantSet = mode.which !== "getters";
      const code = window.LarkJava.generateGetterSetter(chosen, wantGet, wantSet);
      insertBeforeClassClose(code);
      toast("Inserted accessors.");
      return;
    }
    if (act === "ctor") {
      const chosen = await pickFields("Generate constructor", summary.fields);
      if (!chosen || !chosen.length) return;
      const type = summary.types.find((t) => t.kind === "class") || summary.types[0];
      if (!type) return toast("No class found in this file.");
      const code = window.LarkJava.generateConstructor(type.name, chosen);
      insertBeforeClassClose(code);
      toast("Inserted constructor.");
      return;
    }
    if (act === "import") {
      const editor = activeCm() || cm;
      if (!editor) return;
      const token = editor.getTokenAt(editor.getCursor()).string.replace(/[^\w]/g, "");
      if (!token) return toast("Put the cursor on a type name first.");
      const projectTypes = [];
      state.files.forEach((file) => {
        if (!file.path.endsWith(".java")) return;
        const p = parsedFile(file);
        p.symbols.forEach((sym) => {
          if (sym.indent === 0 && (sym.kind === "class" || sym.kind === "interface" || sym.kind === "enum" || sym.kind === "record")) {
            projectTypes.push({ name: sym.name, pkg: p.pkg });
          }
        });
      });
      const suggestions = window.LarkJava.suggestImports(token, projectTypes);
      if (!suggestions.length) return toast("No import suggestion for " + token + ".");
      const already = parsed.imports || [];
      const pick = suggestions.find((s) => !already.includes(s)) || suggestions[0];
      if (already.includes(pick)) return toast(pick + " is already imported.");
      const next = window.LarkJava.ensureImports(editor.getValue(), [pick]);
      if (!next) return toast(pick + " is already imported.");
      const cursor = editor.getCursor();
      const path = activePath() || state.active;
      invalidateBookmarkAnchors(path);
      suppress = true;
      editor.setValue(next);
      editor.setCursor(cursor);
      suppress = false;
      repaintOpenBookmarks(path);
      const file = fileByPath(path);
      if (file) file.content = next;
      state.dirty.add(path);
      afterEdit();
      toast("Added import " + pick);
      return;
    }
    if (act === "fix") {
      const missing = (parsed.accessors || []).filter((info) => {
        const mods = info.field.mods || [];
        return mods.indexOf("private") >= 0 && (!info.hasGetter || !info.hasSetter);
      });
      if (!missing.length) return toast("No missing accessors found.");
      const fields = missing.map((info) => info.field);
      const code = window.LarkJava.generateGetterSetter(fields, true, true);
      if (!insertBeforeClassClose(code)) return;
      toast("Added missing getters/setters.");
      return;
    }
    if (act === "tostring") {
      const chosen = await pickFields("Generate toString", summary.fields);
      if (!chosen) return;
      const type = summary.types.find((t) => t.kind === "class") || summary.types[0];
      if (!type) return toast("No class found in this file.");
      insertBeforeClassClose(window.LarkJava.generateToString(type.name, chosen));
      toast("Inserted toString.");
      return;
    }
    if (act === "equals") {
      const chosen = await pickFields("Generate equals / hashCode", summary.fields);
      if (!chosen) return;
      const type = summary.types.find((t) => t.kind === "class") || summary.types[0];
      if (!type) return toast("No class found in this file.");
      insertBeforeClassClose(window.LarkJava.generateEqualsHashCode(type.name, chosen));
      const editor = activeCm() || cm;
      if (editor) {
        const withImp = window.LarkJava.ensureImports(editor.getValue(), ["java.util.Objects"]);
        if (withImp) {
          const cursor = editor.getCursor();
          const path = activePath() || state.active;
          invalidateBookmarkAnchors(path);
          suppress = true;
          editor.setValue(withImp);
          editor.setCursor(cursor);
          suppress = false;
          repaintOpenBookmarks(path);
          const file = fileByPath(path);
          if (file) file.content = withImp;
          state.dirty.add(path);
          afterEdit();
        }
      }
      toast("Inserted equals and hashCode.");
      return;
    }
  }

  async function createFile() {
    if (!state.project) return toast("Create a project first.");
    const dir = (selectedDir() || "src").replace(/\/+$/, "") || "src";
    const values = await formDialog({
      title: "New file",
      ok: "Create",
      note: "Creates under: " + dir + "/",
      fields: [{ name: "path", label: "Path", value: dir + "/" }]
    });
    if (!values) return;
    const path = values.path.trim().replace(/^\/+/, "");
    if (fileByPath(path)) return toast("There's already a file at " + path + ".");
    let content = "";
    if (path.endsWith(".java")) {
      const base = path.slice(path.lastIndexOf("/") + 1, -5);
      const dir = parentDir(path);
      content = classTemplate("class", base, packageFor(dir));
    }
    await writeNewFile(path, content);
  }

  async function createFolder() {
    if (!state.project) return toast("Create a project first.");
    const values = await formDialog({
      title: "New folder",
      ok: "Create",
      fields: [{ name: "path", label: "Folder path", value: "src/" }]
    });
    if (!values) return;
    const path = values.path.trim().replace(/^\/+|\/+$/g, "");
    projectMutationDepth++;
    try {
    await api("POST", "/api/projects/" + encodeURIComponent(state.project.id) + "/mkdir", { path: path });
    if (!state.dirs.includes(path)) state.dirs.push(path);
    path.split("/").slice(0, -1).forEach((_, index, arr) => {
      const partial = path.split("/").slice(0, index + 1).join("/");
      if (partial && !state.dirs.includes(partial)) state.dirs.push(partial);
    });
    state.selected = path;
    renderTree();
    } finally { projectMutationDepth--; }
  }

  async function writeNewFile(path, content) {
    projectMutationDepth++;
    try {
    await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id) + "/file", { path: path, content: content });
    const existing = fileByPath(path);
    if (existing) { existing.content = content; existing.missingFromDisk = false; } else state.files.push({ path: path, content: content });
    const parts = path.split("/");
    parts.pop();
    let acc = "";
    parts.forEach((part) => {
      acc = acc ? acc + "/" + part : part;
      if (!state.dirs.includes(acc)) state.dirs.push(acc);
    });
    openPath(path);
    if (cm && state.active === path && typeof content === "string" && content.includes("public static void main(String[] args)")) {
      const lines = content.split("\n");
      const mainLine = lines.findIndex((ln) => ln.includes("public static void main(String[] args)"));
      if (mainLine >= 0 && mainLine + 1 < lines.length) {
        cm.setCursor({ line: mainLine + 1, ch: lines[mainLine + 1].length });
        cm.focus();
      }
    }
    renderMains();
    } finally { projectMutationDepth--; }
  }

  async function removePath(path) {
    if (!state.project || !path) return;
    const yes = await formDialog({
      title: "Delete " + path.split("/").pop(),
      ok: "Delete",
      note: "This removes it from the project folder on disk."
    });
    if (!yes) return;
    projectMutationDepth++;
    try {
    await api("DELETE", "/api/projects/" + encodeURIComponent(state.project.id) + "/file?path=" + encodeURIComponent(path));
    const prefix = path + "/";
    projectBookmarks().filter(item => item.path === path || item.path.startsWith(prefix)).forEach(item => {
      bookmarkMarks.get(item.id)?.clear(); bookmarkMarks.delete(item.id); item.status = "unresolved";
    });
    saveBookmarks(); renderBookmarks();
    state.files = state.files.filter((file) => file.path !== path && !file.path.startsWith(prefix));
    state.dirs = state.dirs.filter((dir) => dir !== path && !dir.startsWith(prefix));
    state.open.filter((item) => item === path || item.startsWith(prefix)).forEach((item) => docs.delete(item));
    state.open = state.open.filter((item) => item !== path && !item.startsWith(prefix));
    if (!state.active || state.active === path || state.active.startsWith(prefix)) {
      state.active = state.open[state.open.length - 1] || null;
      if (state.active) openPath(state.active);
      else showEmpty();
    }
    if (state.selected === path) state.selected = null;
    renderTree();
    renderTabs();
    renderMains();
    } finally { projectMutationDepth--; }
  }

  async function renamePath(path) {
    const values = await formDialog({
      title: "Rename",
      ok: "Rename",
      fields: [{ name: "path", label: "New path", value: path }]
    });
    if (!values) return;
    const to = values.path.trim().replace(/^\/+/, "");
    if (!to || to === path) return;
    await movePath(path, to);
  }

  async function movePath(from, to) {
    if (!state.project || !from || !to || from === to) return;
    flushBookmarkTimer(cm, state.active);
    flushBookmarkTimer(cmB, state.activeB);
    await flushSaves();
    projectMutationDepth++;
    try {
    await api("POST", "/api/projects/" + encodeURIComponent(state.project.id) + "/move", { from: from, to: to });
    projectBookmarks().forEach(item => {
      if (item.path === from || item.path.startsWith(from + "/")) item.path = to + item.path.slice(from.length);
    });
    saveBookmarks();
    const file = fileByPath(from);
    const wasDir = state.dirs.includes(from);
    if (file) {
      let content = file.content || "";
      content = fixPackage(from, to, content);
      file.path = to;
      file.content = content;
      const doc = docs.get(from);
      if (doc) {
        docs.delete(from);
        if (content !== doc.getValue()) {
          invalidateBookmarkAnchors(to);
          suppress = true;
          const cursor = doc.getCursor();
          doc.setValue(content);
          doc.setCursor(cursor);
          suppress = false;
          repaintOpenBookmarks(to);
        }
        docs.set(to, doc);
        await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id) + "/file", { path: to, content: content });
      }
    }
    state.dirs = state.dirs
      .map((dir) => dir === from ? to : dir.startsWith(from + "/") ? to + dir.slice(from.length) : dir)
      .filter((dir, i, arr) => arr.indexOf(dir) === i);
    if (wasDir && !state.dirs.includes(to)) state.dirs.push(to);
    const parent = parentDir(to);
    if (parent) {
      const parts = parent.split("/");
      let acc = "";
      parts.forEach((part) => {
        acc = acc ? acc + "/" + part : part;
        if (!state.dirs.includes(acc)) state.dirs.push(acc);
      });
    }
    state.files.forEach((item) => {
      if (item.path.startsWith(from + "/")) item.path = to + item.path.slice(from.length);
    });
    if (wasDir) {
      [...docs.entries()].forEach(([path, doc]) => {
        if (path.startsWith(from + "/")) { docs.delete(path); docs.set(to + path.slice(from.length), doc); }
      });
    }
    [...state.breakpoints.entries()].forEach(([path, points]) => {
      if (path === from || path.startsWith(from + "/")) {
        state.breakpoints.delete(path); state.breakpoints.set(to + path.slice(from.length), points);
      }
    });
    state.open = state.open.map((item) => item === from ? to : item.startsWith(from + "/") ? to + item.slice(from.length) : item);
    if (state.active === from || state.active?.startsWith(from + "/")) state.active = to + state.active.slice(from.length);
    if (state.activeB === from || state.activeB?.startsWith(from + "/")) state.activeB = to + state.activeB.slice(from.length);
    renderBookmarks();
    state.selected = to;
    state.collapsed.delete(from);
    if (fileByPath(to) && (state.active === to || state.open.includes(to))) openPath(to);
    else {
      renderTree();
      renderTabs();
      renderTabsB();
    }
    renderMains();
    } finally { projectMutationDepth--; }
  }

  function fixPackage(oldPath, newPath, content) {
    if (!oldPath.endsWith(".java") || !newPath.endsWith(".java")) return content;
    const oldPkg = packageFor(parentDir(oldPath));
    const newPkg = packageFor(parentDir(newPath));
    if (parentDir(oldPath).indexOf("src") !== 0 && parentDir(newPath).indexOf("src") !== 0) return content;
    if (oldPkg === newPkg) return content;
    if (!oldPkg && newPkg && !/^\s*package\s+/m.test(content)) return "package " + newPkg + ";\n\n" + content;
    if (!oldPkg) return content;
    const re = new RegExp("^(\\s*package\\s+)" + oldPkg.replace(/\./g, "\\.") + "(\\s*;)", "m");
    if (!re.test(content)) return content;
    if (!newPkg) return content.replace(re, "");
    return content.replace(re, "$1" + newPkg + "$2");
  }

  function openContext(x, y, node) {
    const menu = $("context");
    menu.replaceChildren();
    const items = [
      ...(!node.dir && node.path.endsWith(".java") ? [["Open in Lark Flow", () => openFlow(node.path)]] : []),
      ["New Class", () => { state.selected = node.dir ? node.path : parentDir(node.path); createClass(); }],
      ["New File", () => { state.selected = node.dir ? node.path : parentDir(node.path); createFile(); }],
      ...(node.dir ? [["Folder icon…", () => chooseFolderIcon(node.path)]] : []),
      ["Rename", () => renamePath(node.path)],
      ["Delete", () => removePath(node.path)]
    ];
    items.forEach(([label, action]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        menu.hidden = true;
        action();
      });
      menu.appendChild(btn);
    });
    menu.hidden = false;
    menu.style.left = Math.min(x, window.innerWidth - 200) + "px";
    menu.style.top = Math.min(y, window.innerHeight - 180) + "px";
  }

  function openFolderAddMenu(anchor, folderPath) {
    closePopovers();
    const menu = $("context");
    menu.replaceChildren();
    const head = document.createElement("p");
    head.className = "path-note";
    head.style.margin = "4px 8px 6px";
    head.textContent = "New in " + (folderPath || "folder");
    menu.appendChild(head);
    [
      ["New Class", () => { state.selected = folderPath; createClass(); }],
      ["New File", () => { state.selected = folderPath; createFile(); }]
    ].forEach(([label, action]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        menu.hidden = true;
        Promise.resolve(action()).catch((err) => toast(err.message));
      });
      menu.appendChild(btn);
    });
    menu.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const width = 168;
    let left = rect.right - 8;
    let top = rect.bottom + 4;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width + 8);
    if (top + 120 > window.innerHeight - 8) top = Math.max(8, rect.top - 120);
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    menu.style.minWidth = width + "px";
  }

  /** Explorer header: one + control → Class / File / Folder. */
  function openTrayNewMenu(anchor) {
    closePopovers();
    const btn = anchor || $("tray-new");
    if (btn) btn.setAttribute("aria-expanded", "true");
    const menu = $("context");
    menu.replaceChildren();
    const head = document.createElement("p");
    head.className = "path-note";
    head.style.margin = "4px 8px 6px";
    head.textContent = "New";
    menu.appendChild(head);
    [
      ["Class", () => createClass()],
      ["File", () => createFile()],
      ["Folder", () => createFolder()]
    ].forEach(([label, action]) => {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = label;
      item.addEventListener("click", () => {
        menu.hidden = true;
        if (btn) btn.setAttribute("aria-expanded", "false");
        Promise.resolve(action()).catch((err) => toast(err.message));
      });
      menu.appendChild(item);
    });
    menu.hidden = false;
    const rect = (btn || { getBoundingClientRect: () => ({ left: 8, right: 36, bottom: 48, top: 20 }) }).getBoundingClientRect();
    const width = 160;
    let left = rect.right - width;
    let top = rect.bottom + 6;
    if (left < 8) left = 8;
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
    if (top + 140 > window.innerHeight - 8) top = Math.max(8, rect.top - 140);
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    menu.style.minWidth = width + "px";
  }

  function formDialog({ title, ok, note, fields }) {
    $("modal-title").textContent = title;
    $("modal-ok").textContent = ok || "OK";
    $("modal-note").textContent = note || "";
    $("modal-note").hidden = !note;
    $("modal-note").style.whiteSpace = note && note.includes("\n") ? "pre-wrap" : "";
    const box = $("modal-fields");
    box.replaceChildren();
    (fields || []).forEach((field) => {
      const label = document.createElement("label");
      label.textContent = field.label;
      let input;
      if (field.type === "select") {
        input = document.createElement("select");
        field.options.forEach((option) => {
          const el = document.createElement("option");
          el.value = Array.isArray(option) ? option[0] : option;
          el.textContent = Array.isArray(option) ? option[1] : option;
          input.appendChild(el);
        });
      } else {
        input = document.createElement("input");
        input.type = "text";
        input.spellcheck = false;
      }
      input.name = field.name;
      input.value = field.value || "";
      label.appendChild(input);
      box.appendChild(label);
    });
    $("modal").hidden = false;
    const first = box.querySelector("input, select");
    if (first) first.focus();
    return new Promise((resolve) => { modalResolve = resolve; });
  }

  function closeModal(values) {
    $("modal").hidden = true;
    if (modalResolve) modalResolve(values);
    modalResolve = null;
  }

  function smartBuildMode() {
    if (state.project && (state.project.buildMode === "standard" || state.project.buildMode === "smartbuild")) {
      return state.project.buildMode;
    }
    return (state.settings && state.settings.defaultBuildMode === "standard") ? "standard" : "smartbuild";
  }

  function syncSmartBuildUi() {
    const mode = smartBuildMode();
    const isStd = mode === "standard";
    const toggleBtn = $("sb-mode-toggle");
    if (toggleBtn) {
      toggleBtn.textContent = isStd ? "Mode: Standard Java" : "Mode: Auto Build";
      toggleBtn.classList.toggle("is-active", !isStd);
    }
    const pill = $("sb-mode-pill");
    if (pill) {
      pill.textContent = isStd ? "Standard Java" : "Auto Build";
      pill.classList.toggle("is-standard", isStd);
      pill.title = isStd
        ? "Standard Java Mode (strict javac filename/package rules). Click to switch to Auto Build."
        : "Auto Build Mode (virtual normalization & safe class splitting). Click to toggle.";
    }
  }

  function hideSmartBuildNotice() {
    const bar = $("sb-notice-bar");
    if (!bar) return;
    bar.hidden = true;
    bar.classList.remove("is-error");
    if ($("sb-run-last-good")) $("sb-run-last-good").hidden = true;
    if ($("sb-verify-quick")) $("sb-verify-quick").hidden = true;
    if ($("sb-export-quick")) $("sb-export-quick").hidden = true;
  }

  function renderSmartBuildNotices({ notices = [], ok = true, category = "NONE", lastGood = null } = {}) {
    const bar = $("sb-notice-bar");
    const textEl = $("sb-notice-text");
    if (!bar || !textEl) return;
    const list = Array.isArray(notices) ? notices : [];
    const showLastGood = !ok && lastGood && lastGood.available;
    const showVerify = !ok && category && category !== "CODE_ERROR" && category !== "NONE";
    const showExport = list.length > 0;
    if (!list.length && !showLastGood && !showVerify) {
      hideSmartBuildNotice();
      return;
    }
    const parts = [];
    if (!ok && category && category !== "CODE_ERROR" && category !== "NONE") {
      parts.push("[" + category + "] Build issue is environment/configuration related.");
    }
    if (list.length) {
      parts.push(list[0].message + (list.length > 1 ? " (+" + (list.length - 1) + " more)" : ""));
    } else if (showLastGood) {
      parts.push("Current code did not compile. You can still run your previous working build manually.");
    }
    textEl.textContent = parts.join(" · ");
    bar.classList.toggle("is-error", !ok);
    bar.hidden = false;
    if ($("sb-run-last-good")) {
      $("sb-run-last-good").hidden = !showLastGood;
      $("sb-run-last-good").textContent = showLastGood && lastGood.mainClass
        ? ("Run last working (" + lastGood.mainClass + ")")
        : "Run last working build";
    }
    if ($("sb-verify-quick")) $("sb-verify-quick").hidden = !showVerify;
    if ($("sb-export-quick")) $("sb-export-quick").hidden = !showExport;
  }

  async function runSmartBuild({ clean = false, compileOnly = true, useLastGood = false } = {}) {
    if (!state.project) return toast("Open a project first.");
    renderMains();
    hideSmartBuildNotice();
    const mainClass = $("main-class") ? $("main-class").value : "";
    setRunning(true, false);
    showConsoleTab("output");
    setConsoleOpen(true);
    try {
      const data = await api("POST", "/api/run", {
        project: state.project.id,
        mainClass,
        args: $("args") ? $("args").value : "",
        stdin: $("stdin") ? $("stdin").value : "",
        overlays: collectJavaOverlays(),
        mode: smartBuildMode(),
        clean: !!clean,
        compileOnly: !!compileOnly,
        useLastGood: !!useLastGood
      });
      poll(data.id);
    } catch (err) {
      setRunning(false);
      toast(err.message);
    }
  }

  async function toggleBuildMode() {
    if (!state.project) return toast("Open a project first.");
    const next = smartBuildMode() === "smartbuild" ? "standard" : "smartbuild";
    await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { buildMode: next });
    state.project.buildMode = next;
    syncSmartBuildUi();
    toast(next === "smartbuild"
      ? "Switched project to Auto Build Mode."
      : "Switched project to Standard Java Mode (strict javac rules).");
    runCompileCheck().catch(() => {});
  }

  function closeSmartBuildModal() {
    if ($("sb-modal")) $("sb-modal").hidden = true;
  }

  function openSmartBuildModal({ title, sub, bodyEl, primaryText, onPrimary, secondaryText, onSecondary }) {
    const modal = $("sb-modal");
    if (!modal) return;
    $("sb-modal-title").textContent = title || "Lark Build";
    $("sb-modal-sub").textContent = sub || "";
    const body = $("sb-modal-body");
    body.replaceChildren();
    if (bodyEl) body.appendChild(bodyEl);
    const prim = $("sb-modal-primary");
    if (primaryText && onPrimary) {
      prim.hidden = false;
      prim.textContent = primaryText;
      prim.onclick = () => Promise.resolve(onPrimary()).catch((e) => toast(e.message));
    } else {
      prim.hidden = true;
      prim.onclick = null;
    }
    const sec = $("sb-modal-secondary");
    if (secondaryText && onSecondary) {
      sec.hidden = false;
      sec.textContent = secondaryText;
      sec.onclick = () => Promise.resolve(onSecondary()).catch((e) => toast(e.message));
    } else {
      sec.hidden = true;
      sec.onclick = null;
    }
    modal.hidden = false;
  }

  async function openVerifyModal() {
    if (!state.project) return toast("Open a project first.");
    const loading = document.createElement("p");
    loading.className = "muted";
    loading.textContent = "Running 10-stage Lark Verify diagnostics…";
    openSmartBuildModal({
      title: "Lark Verify",
      sub: state.project.name + " · " + smartBuildMode(),
      bodyEl: loading
    });
    const res = await api("POST", "/api/smartbuild/verify", {
      project: state.project.id,
      mode: smartBuildMode(),
      mainClass: $("main-class") ? $("main-class").value : "",
      overlays: collectJavaOverlays()
    });
    const rep = res.report || {};
    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.flexDirection = "column";
    wrap.style.gap = "8px";
    const summary = document.createElement("p");
    summary.style.fontWeight = "600";
    summary.textContent = rep.summary || (rep.overallOk ? "Verified cleanly." : "Verification found issues.");
    wrap.appendChild(summary);
    (rep.stages || []).forEach((st) => {
      const row = document.createElement("div");
      row.className = "sb-stage-row";
      const badge = document.createElement("span");
      badge.className = "sb-badge " + (st.ok ? "ok" : (st.skipped ? "skip" : "fail"));
      badge.textContent = st.ok ? "Pass" : (st.skipped ? "Skip" : "Fail");
      const info = document.createElement("div");
      const ttl = document.createElement("div");
      ttl.style.fontWeight = "600";
      ttl.textContent = st.title + (st.category && st.category !== "NONE" ? (" [" + st.category + "]") : "");
      const det = document.createElement("div");
      det.style.color = "var(--muted)";
      det.textContent = st.detail || "";
      info.append(ttl, det);
      if (!st.ok && st.actionHint) {
        const hint = document.createElement("div");
        hint.style.marginTop = "3px";
        hint.textContent = "Next step: " + st.actionHint;
        info.appendChild(hint);
      }
      row.append(badge, info);
      wrap.appendChild(row);
    });
    openSmartBuildModal({
      title: "Lark Verify — " + (rep.overallOk ? "Healthy" : (rep.primaryCategory || "Attention needed")),
      sub: state.project.name + " · Mode: " + (smartBuildMode() === "standard" ? "Standard Java" : "Auto Build") + " · Engine: " + (res.engine === "smartbuild" ? "Auto" : (res.engine || "Auto")),
      bodyEl: wrap,
      secondaryText: "Copy report",
      onSecondary: async () => {
        await navigator.clipboard.writeText(rep.copyableReport || rep.summary || "");
        toast("Copied redacted Lark Verify report.");
      },
      primaryText: "Re-run Verify",
      onPrimary: () => openVerifyModal()
    });
  }

  async function openExportStandardModal() {
    if (!state.project) return toast("Open a project first.");
    const preview = await api("POST", "/api/smartbuild/export", {
      project: state.project.id,
      overlays: collectJavaOverlays(),
      previewOnly: true
    });
    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.flexDirection = "column";
    wrap.style.gap = "10px";
    const intro = document.createElement("p");
    intro.className = "path-note";
    intro.textContent = "Exports a standard javac-compatible copy without altering your original project files.";
    const destLabel = document.createElement("label");
    destLabel.textContent = "Destination folder";
    destLabel.style.display = "flex";
    destLabel.style.flexDirection = "column";
    destLabel.style.gap = "4px";
    const destInput = document.createElement("input");
    destInput.type = "text";
    destInput.value = preview.destinationDir || "";
    destInput.spellcheck = false;
    destLabel.appendChild(destInput);
    wrap.append(intro, destLabel);

    const actions = preview.actions || [];
    if (actions.length) {
      const table = document.createElement("table");
      table.className = "sb-export-table";
      table.innerHTML = "<thead><tr><th>Original</th><th>Standard Export</th><th>Action</th></tr></thead><tbody></tbody>";
      const tbody = table.querySelector("tbody");
      actions.forEach((act) => {
        const tr = document.createElement("tr");
        [act.originalPath, act.exportedPath, act.action].forEach((val) => {
          const td = document.createElement("td");
          td.textContent = val || "";
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      wrap.appendChild(table);
    }

    const resultNote = document.createElement("p");
    resultNote.className = "path-note";
    wrap.appendChild(resultNote);

    openSmartBuildModal({
      title: "Export as Standard Java Project",
      sub: state.project.name,
      bodyEl: wrap,
      primaryText: "Export & Verify with javac",
      onPrimary: async () => {
        const out = await api("POST", "/api/smartbuild/export", {
          project: state.project.id,
          destinationDir: destInput.value.trim(),
          overlays: collectJavaOverlays(),
          verifyWithJavac: true,
          previewOnly: false
        });
        resultNote.textContent = (out.verifyMessage || "Export complete.") + " (" + out.destinationDir + ")";
        toast(out.cleanJavacVerified
          ? "Exported & verified clean standard javac build!"
          : "Exported standard Java copy.");
      }
    });
  }

  async function run() {
    if (!state.project) return toast("Create a project first.");
    if (state.job && !state.job.done) {
      await api("POST", "/api/run/" + state.job.id + "/stop", {});
      return;
    }
    if (sharedGuest) return runSharedCopy();
    const entry = activePath();
    if (entry && window.LarkExtensions.forFile(entry) && !entry.toLowerCase().endsWith(".java")) return runLanguageFile(entry);
    await flushSaves();
    renderMains();
    hideSmartBuildNotice();
    const mainClass = $("main-class").value;
    setRunning(true, false);
    showConsoleTab("output");
    setConsoleOpen(true);
    try {
      const data = await api("POST", "/api/run", {
        project: state.project.id,
        mainClass: mainClass,
        args: $("args").value,
        stdin: $("stdin").value,
        overlays: collectJavaOverlays(),
        mode: smartBuildMode()
      });
      poll(data.id);
    } catch (err) {
      setRunning(false);
      toast(err.message);
    }
  }

  async function runLanguageFile(entry) {
    if(sharedGuest || window.LarkShareEditing?.sessionActive()) return toast("Language runs are local-workspace only.");
    const project=state.project.id;
    try {
      await window.LarkExtensions.refresh();
      const pack=window.LarkExtensions.forFile(entry);
      if(!pack || !pack.installed){await openExtensions(pack?.name || "");return toast("Install the language extension first.");}
      if(pack.kind==="edit" || !pack.ready)return toast(pack.help);
      await flushSaves();
      if(state.project?.id!==project)return;
      if(pack.kind==="preview"){
        window.LarkExtensions.preview(entry,state.files.map(f=>({path:f.path,content:docs.get(f.path)?.getValue() ?? f.content ?? ""})));return;
      }
      hideSmartBuildNotice();setRunning(true,false);showConsoleTab("output");setConsoleOpen(true);
      const data=await api("POST","/api/run",{project,languageFile:entry,args:$("args").value,stdin:$("stdin").value});poll(data.id);
    }catch(e){setRunning(false,false);toast(e.message);}
  }
  async function openExtensions(query=""){
    try{await window.LarkExtensions.open(query,()=>{
      if(state.active&&cm)cm.setOption("mode",modeFor(state.active));
      if(state.activeB&&cmB)cmB.setOption("mode",modeFor(state.activeB));
    });}catch(e){toast(e.message);}
  }

  /** Share guests run a private copy of the host's current source on this computer. */
  let sharedRunTrusted = false;
  async function runSharedCopy() {
    // The host's code runs with this user's permissions, so make that explicit once per session.
    if (!sharedRunTrusted) {
      if (!await formDialog({title:"Run shared code?", ok:"Run code", note:"The host's code can read and change files on this computer. Only run code from people you trust."})) return;
      sharedRunTrusted = true;
    }
    setRunning(true, false);
    showConsoleTab("output");
    setConsoleOpen(true);
    try {
      if (window.LarkShareEditing?.sessionActive()) await window.LarkShareEditing.flush();
      const files = [];
      for (const file of state.files) {
        const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
        const res = await netFetch("/api/share", { method: "POST", headers: { "Content-Type": "application/json", "X-Lark": "1" }, body: JSON.stringify({ action: "source", path: file.path }) });
        const data = await res.json().catch(() => ({ ok: false }));
        if (!res.ok || !data.ok) throw new Error(data.error || "Couldn't download the shared source to run it.");
        file.content = data.content || "";
        files.push({ path: file.path, content: file.content });
      }
      parsedCache.clear();
      renderMains();
      const data = await api("POST", "/api/share/run", { files, mainClass: $("main-class").value, args: $("args").value, stdin: $("stdin").value });
      toast("Running a private copy of the shared code on your computer.");
      poll(data.id);
    } catch (err) {
      setRunning(false);
      toast(err.message);
    }
  }

  function isDialogTyping() {
    const modal = $("modal");
    if (modal && !modal.hidden) return true;
    const sbModal = $("sb-modal");
    if (sbModal && !sbModal.hidden) return true;
    const welcome = $("welcome");
    if (welcome && !welcome.hidden) return true;
    const el = document.activeElement;
    if (!el) return false;
    if (el.id === "console-input" || el.id === "console-send") return false;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  /** Stop focus/overflow from scrolling the file tray off the left edge. */
  function pinLayoutScroll() {
    ["shell", "workspace", "center", "files", "console"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      if (el.scrollLeft) el.scrollLeft = 0;
    });
    if (document.documentElement.scrollLeft) document.documentElement.scrollLeft = 0;
    if (document.body.scrollLeft) document.body.scrollLeft = 0;
  }

  function fitConsoleForReply(show) {
    const style = document.documentElement.style;
    const current = clampPanel(
      getComputedStyle(document.documentElement).getPropertyValue("--console-h"),
      72, 640, 188
    );
    if (show) {
      if (state._consoleHBeforeReply == null) state._consoleHBeforeReply = current;
      // One compact reply row needs ~48px on top of output; keep trays in place.
      const needed = Math.max(current, Math.min(280, state._consoleHBeforeReply + 56));
      const centerH = $("center") ? $("center").getBoundingClientRect().height : 0;
      const max = centerH > 0 ? Math.max(140, centerH - 96) : needed;
      style.setProperty("--console-h", Math.min(needed, max) + "px");
    } else if (state._consoleHBeforeReply != null) {
      style.setProperty("--console-h", state._consoleHBeforeReply + "px");
      delete state._consoleHBeforeReply;
    }
    pinLayoutScroll();
  }

  function focusConsoleInput() {
    const input = $("console-input");
    if (!input) return;
    try {
      input.focus({ preventScroll: true });
    } catch (e) {
      input.focus();
    }
    pinLayoutScroll();
  }

  function setRunning(running, acceptsInput) {
    const runBtn = $("run");
    const runLabel = runBtn ? runBtn.querySelector(".run-label") : null;
    if (runLabel) runLabel.textContent = running ? "Stop" : "Run";
    else if (runBtn) runBtn.textContent = running ? "Stop" : "Run";
    if (runBtn) {
      runBtn.classList.toggle("is-running", !!running);
      runBtn.title = running ? "Stop execution (F6)" : "Run project (F5)";
    }
    const reply = $("console-reply");
    if (!reply) return;
    const show = !!(running && acceptsInput);
    const wasHidden = reply.hidden;
    reply.hidden = !show;
    fitConsoleForReply(show);
    if (!show) {
      delete reply.dataset.armed;
      pinLayoutScroll();
      return;
    }
    // Only steal focus the first time the reply box appears — never while naming a class.
    // preventScroll: focusing used to scroll #workspace and shove the file tray off-screen.
    if (wasHidden || !reply.dataset.armed) {
      reply.dataset.armed = "1";
      if (!isDialogTyping()) {
        setTimeout(() => {
          if (isDialogTyping()) return;
          if (reply.hidden) return;
          focusConsoleInput();
        }, 120);
      }
    } else {
      pinLayoutScroll();
    }
  }

  async function sendConsoleInput() {
    if (!state.job || state.job.done) return toast("Run a program first.");
    const input = $("console-input");
    const text = input.value;
    input.value = "";
    try {
      await api("POST", "/api/run/" + state.job.id + "/input", { text: text });
      focusConsoleInput();
    } catch (err) {
      toast(err.message);
    }
  }

  async function poll(id) {
    try {
      const job = await api("GET", "/api/run/" + id);
      state.job = job;
      renderConsole(job.output || "");
      if(job.engine==="language"){
        if(job.done){setRunning(false,false);return;}
        setRunning(true,!!job.acceptsInput);state.poll=setTimeout(()=>poll(id),200);return;
      }
      state.problems = job.problems || [];
      const compiledCleanly = (job.phase === "run" || job.done) && !state.problems.some((problem) => problem.severity === "error");
      if (compiledCleanly && state.compileProblems.some((problem) => problem.severity === "error")) {
        // Successful compile+run means any prior live-check reds are stale.
        state.compileProblems = state.compileProblems.filter((problem) => problem.severity !== "error");
        state.markProblems = state.problems;
        markErrors();
      }
      if ((job.done || job.phase === "run") && $("status-check")) {
        const runErrCount = state.problems.filter((p) => p.severity === "error").length;
        const liveErrCount = (state.compileProblems || []).filter((p) => p.severity === "error").length;
        const errCount = runErrCount || liveErrCount;
        const warnCount = allProblems().filter((p) => p.severity !== "error").length;
        $("status-check").textContent = errCount
          ? (errCount + " error" + (errCount === 1 ? "" : "s"))
          : (warnCount ? "Warnings" : "Compiles");
        $("status-check").dataset.state = errCount ? "err" : (warnCount ? "warn" : "ok");
      }
      // Only a finished Run sets the editor marks. While a program is still
      // running, each poll would otherwise repaint its old errors over newer
      // live-check results at stale line numbers.
      if (job.done) {
        const hasErr = state.problems.some((problem) => problem.severity === "error");
        if (!hasErr) state.compileProblems = [];
        state.markProblems = state.problems;
        markErrors();
      }
      renderProblems();
      renderTabs();
      if (job.done) {
        setRunning(false, false);
        const hasErr = state.problems.some((problem) => problem.severity === "error");
        const okBuild = !hasErr && (job.exit === 0 || job.phase === "done" && job.category === "NONE");
        renderSmartBuildNotices({
          notices: job.notices || [],
          ok: okBuild && job.category === "NONE",
          category: job.category || (hasErr ? "CODE_ERROR" : "NONE"),
          lastGood: job.lastGood || null
        });
        if (hasErr) {
          showConsoleTab("problems");
          const first = state.problems.find((problem) => problem.severity === "error");
          if (first) jumpTo(first.file, first.line, first.column || 1);
        }
        return;
      }
      setRunning(true, job.acceptsInput !== false && job.phase === "run");
      state.poll = setTimeout(() => poll(id), 200);
    } catch (err) {
      setRunning(false);
      toast(err.message);
    }
  }

  function runtimeHintFor(line) {
    const lower = line.toLowerCase();
    if (lower.includes("nullpointerexception")) {
      return { plain: "Something was null when the program tried to use it.", hint: "Create or assign the object before calling a method on it." };
    }
    if (lower.includes("arrayindexoutofboundsexception")) {
      return { plain: "An array index does not exist.", hint: "Valid indexes are 0 through length - 1." };
    }
    if (lower.includes("stringindexoutofboundsexception")) {
      return { plain: "A String index was out of range.", hint: "Check length() before charAt / substring." };
    }
    if (lower.includes("inputmismatchexception")) {
      return { plain: "Scanner expected a different kind of input.", hint: "Match nextInt/nextLine to what you type in the reply box." };
    }
    if (lower.includes("nosuchelementexception")) {
      return { plain: "The program tried to read more input than was available.", hint: "Type the answer in the Output reply box, then Enter." };
    }
    if (lower.includes("arithmeticexception")) {
      return { plain: "A math error happened (often ÷ by zero).", hint: "Check the divisor before dividing." };
    }
    if (lower.includes("numberformatexception")) {
      return { plain: "Text could not be turned into a number.", hint: "Trim the string and confirm it only contains digits." };
    }
    if (lower.includes("classcastexception")) {
      return { plain: "An object was cast to the wrong type.", hint: "Check instanceof before casting." };
    }
    if (lower.includes("stackoverflowerror")) {
      return { plain: "Too many nested calls — often endless recursion.", hint: "Add a base case that stops calling itself." };
    }
    return null;
  }

  let consoleOutputModeOverride = null;

  function activeConsoleOutputMode() {
    if (consoleOutputModeOverride) return consoleOutputModeOverride;
    return (state.settings && state.settings.simplifyCompilerOutput) ? "simple" : "raw";
  }

  function syncConsoleOutputMode() {
    const mode = activeConsoleOutputMode();
    const isOutput = (state.consoleTab || "output") === "output";
    const list = allProblems();
    const hasCompilerStuff = list.length > 0 || Boolean(state.lastConsoleText && /(error:|exception|warning:|SmartBuild|javac)/i.test(state.lastConsoleText));
    const bar = $("console-mode-bar");
    const simpleView = $("console-simple-view");
    const rawView = $("console-out");
    if (bar) bar.hidden = !(isOutput && hasCompilerStuff);
    if ($("console-mode-simple")) {
      $("console-mode-simple").classList.toggle("on", mode === "simple");
      $("console-mode-simple").setAttribute("aria-selected", String(mode === "simple"));
    }
    if ($("console-mode-raw")) {
      $("console-mode-raw").classList.toggle("on", mode !== "simple");
      $("console-mode-raw").setAttribute("aria-selected", String(mode !== "simple"));
    }
    if ($("console-mode-summary")) {
      const errs = list.filter((p) => p.severity === "error").length;
      const warns = list.filter((p) => p.severity !== "error").length;
      $("console-mode-summary").textContent = list.length
        ? (`${errs} error${errs === 1 ? "" : "s"}, ${warns} warning${warns === 1 ? "" : "s"}`)
        : "Compiler & runtime output";
    }
    if (isOutput && hasCompilerStuff && mode === "simple" && simpleView && rawView) {
      rawView.hidden = true;
      simpleView.hidden = false;
      renderSimpleConsoleView();
    } else {
      if (simpleView) simpleView.hidden = true;
      if (rawView) rawView.hidden = !isOutput;
    }
  }

  function renderSimpleConsoleView() {
    const box = $("console-simple-view");
    if (!box) return;
    box.replaceChildren();
    const list = allProblems();
    if (!list.length) {
      const raw = state.lastConsoleText || "";
      const tips = [];
      raw.split(/\r?\n/).forEach((ln) => {
        const t = runtimeHintFor(ln);
        if (t && !tips.some((x) => x.plain === t.plain)) tips.push(t);
      });
      if (tips.length) {
        tips.forEach((tip) => {
          const card = document.createElement("div");
          card.className = "diag-simple-card";
          const pl = document.createElement("div");
          pl.className = "diag-simple-plain";
          pl.textContent = tip.plain;
          const ht = document.createElement("div");
          ht.className = "diag-simple-hint";
          ht.textContent = tip.hint;
          card.append(pl, ht);
          box.appendChild(card);
        });
        return;
      }
      const okMsg = document.createElement("div");
      okMsg.className = "diag-simple-hint";
      okMsg.textContent = "Build clean — switch to Raw Dump for program output lines.";
      box.appendChild(okMsg);
      return;
    }
    list.slice(0, 12).forEach((p) => {
      const card = document.createElement("div");
      card.className = "diag-simple-card" + (p.severity === "error" ? "" : " is-warning");
      const head = document.createElement("div");
      head.className = "diag-simple-head";
      const locBtn = document.createElement("button");
      locBtn.type = "button";
      locBtn.className = "diag-simple-loc";
      locBtn.textContent = (p.file || "") + ":" + (p.line || 1);
      locBtn.addEventListener("click", () => jumpTo(p.file, p.line, p.column || 1));
      const badge = document.createElement("span");
      badge.className = "theme-tile-badge";
      badge.textContent = (p.category && p.category !== "NONE") ? p.category : p.severity;
      head.append(locBtn, badge);
      const plain = document.createElement("div");
      plain.className = "diag-simple-plain";
      plain.textContent = p.plain || p.message || "";
      card.append(head, plain);
      if (p.hint) {
        const hint = document.createElement("div");
        hint.className = "diag-simple-hint";
        hint.textContent = p.hint;
        card.appendChild(hint);
      }
      box.appendChild(card);
    });
  }

  function renderConsole(text) {
    state.lastConsoleText = text || "";
    const pre = $("console-out");
    const stick = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 48;
    pre.replaceChildren();
    if (!text) {
      pre.textContent = "Run a class and the output shows up here.";
      return;
    }
    const re = /([\w./-]+\.java):(\d+)/g;
    let last = 0;
    let match;
    while ((match = re.exec(text))) {
      pre.appendChild(document.createTextNode(text.slice(last, match.index)));
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "linkish";
      btn.textContent = match[0];
      const file = match[1];
      const line = Number(match[2]);
      btn.addEventListener("click", () => jumpTo(file, line, 1));
      pre.appendChild(btn);
      last = match.index + match[0].length;
    }
    pre.appendChild(document.createTextNode(text.slice(last)));
    // Plain-English tips under common runtime crashes.
    const tips = [];
    text.split(/\r?\n/).forEach((line) => {
      const tip = runtimeHintFor(line);
      if (tip && !tips.some((t) => t.plain === tip.plain)) tips.push(tip);
    });
    tips.forEach((tip) => {
      const box = document.createElement("div");
      box.className = "runtime-hint";
      const strong = document.createElement("strong");
      strong.textContent = tip.plain;
      const span = document.createElement("span");
      span.textContent = tip.hint;
      box.append(strong, span);
      pre.appendChild(box);
    });
    if (stick) pre.scrollTop = pre.scrollHeight;
    syncConsoleOutputMode();
  }

  function renderProblems() {
    const box = $("problems");
    const all = allProblems();
    const count = all.length;
    $("tab-problems").textContent = count ? "Problems " + count : "Problems";
    if ($("status-problems-btn") && $("status-check")) {
      $("status-problems-btn").title = count ? (count + " problem(s) — click to view") : "No problems";
    }
    box.replaceChildren();

    const filter = state.problemFilter || "all";
    const projectId = state.project ? state.project.id : "";
    const dismissedCount = window.LarkIntel ? window.LarkIntel.Dismissals.listDismissed(projectId).length : 0;

    if (count > 0 || dismissedCount > 0) {
      const bar = document.createElement("div");
      bar.className = "problems-toolbar";
      const filters = document.createElement("div");
      filters.className = "problems-filters";
      [
        ["all", "All (" + count + ")"],
        ["error", "Errors (" + all.filter(p => p.severity === "error").length + ")"],
        ["warning", "Warnings (" + all.filter(p => p.severity !== "error").length + ")"],
        ["fixable", "Fixable"]
      ].forEach(([key, label]) => {
        const fb = document.createElement("button");
        fb.type = "button";
        fb.className = "problems-filter-btn" + (filter === key ? " on" : "");
        fb.textContent = label;
        fb.addEventListener("click", () => { state.problemFilter = key; renderProblems(); });
        filters.appendChild(fb);
      });
      const bulk = document.createElement("div");
      bulk.className = "problems-bulk";
      const qfOn = !state.settings || state.settings.quickFixEnabled !== false;
      if (qfOn && window.LarkQuickFixUI && state.project && count > 0) {
        const fixAllBtn = document.createElement("button");
        fixAllBtn.type = "button";
        fixAllBtn.className = "problem-act-btn";
        fixAllBtn.textContent = "Fix all safe…";
        fixAllBtn.addEventListener("click", () => window.LarkQuickFixUI.openFixAllModal(state.active || ""));
        bulk.appendChild(fixAllBtn);
      }
      if (dismissedCount > 0 && window.LarkIntel) {
        const restoreBtn = document.createElement("button");
        restoreBtn.type = "button";
        restoreBtn.className = "problem-act-btn quiet";
        restoreBtn.textContent = "Restore dismissed (" + dismissedCount + ")";
        restoreBtn.addEventListener("click", () => {
          window.LarkIntel.Dismissals.restoreForProject(projectId);
          renderProblems();
          if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
          toast("Restored dismissed Quick Fix suggestions.");
        });
        bulk.appendChild(restoreBtn);
      }
      bar.append(filters, bulk);
      box.appendChild(bar);
    }

    const problems = all.filter((p) => {
      if (filter === "error") return p.severity === "error";
      if (filter === "warning") return p.severity !== "error";
      if (filter === "fixable") {
        const dismissed = window.LarkIntel && window.LarkIntel.Dismissals.isDiagnosticDismissed(projectId, p);
        const failed = window.LarkIntel && window.LarkIntel.FailedFixes.isFailed(projectId, p);
        return !dismissed && !failed && window.LarkJava.isQuickFixable(p);
      }
      return true;
    });

    if (!problems.length) {
      box.appendChild(note(count ? "No problems match this filter." : "No problems."));
      return;
    }

    problems.forEach((problem) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "problem " + problem.severity;
      const where = document.createElement("span");
      where.className = "problem-where";
      where.textContent = problem.file + ":" + problem.line;
      const body = document.createElement("span");
      body.className = "problem-body";
      const plain = document.createElement("span");
      plain.className = "problem-plain";
      if (problem.category && problem.category !== "CODE_ERROR" && problem.category !== "NONE") {
        const cat = document.createElement("span");
        cat.className = "sb-problem-cat";
        cat.textContent = problem.category;
        plain.appendChild(cat);
      }
      if (window.LarkQuickFixUI && window.LarkQuickFixUI.renderRichText) {
        window.LarkQuickFixUI.renderRichText(plain, problem.plain || problem.message);
      } else {
        plain.appendChild(document.createTextNode(problem.plain || problem.message));
      }
      if (problem.cascading) {
        const tag = document.createElement("span");
        tag.className = "problem-cascade-tag";
        tag.textContent = "Cascading";
        plain.appendChild(tag);
      }
      body.appendChild(plain);
      if (problem.hint) {
        const hint = document.createElement("span");
        hint.className = "problem-hint";
        if (window.LarkQuickFixUI && window.LarkQuickFixUI.renderRichText) {
          window.LarkQuickFixUI.renderRichText(hint, "Fix: " + problem.hint);
        } else {
          hint.textContent = "Fix: " + problem.hint;
        }
        body.appendChild(hint);
      }
      if (problem.plain && problem.message && problem.plain !== problem.message) {
        const raw = document.createElement("span");
        raw.className = "problem-raw";
        if (window.LarkQuickFixUI && window.LarkQuickFixUI.renderRichText) {
          window.LarkQuickFixUI.renderRichText(raw, problem.message);
        } else {
          raw.textContent = problem.message;
        }
        body.appendChild(raw);
      }

      const qfOn = !state.settings || state.settings.quickFixEnabled !== false;
      const dismissed = window.LarkIntel && window.LarkIntel.Dismissals.isDiagnosticDismissed(projectId, problem);
      const failed = window.LarkIntel && window.LarkIntel.FailedFixes.isFailed(projectId, problem);
      const fixable = qfOn && !dismissed && !failed && (window.LarkJava.isQuickFixable
        ? window.LarkJava.isQuickFixable(problem)
        : false);

      const actRow = document.createElement("span");
      actRow.className = "problem-actions-row";

      if (fixable) {
        const fix = document.createElement("button");
        fix.type = "button";
        fix.className = "problem-act-btn primary";
        fix.textContent = problem.actionCount > 1 ? "Quick fix (" + problem.actionCount + ")" : "Quick fix";
        fix.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const isAccessor = problem.code === "missing-accessors" || problem.code === "missing-getter";
          if (isAccessor || (state.settings && state.settings.intelEnabled === false)) {
            applyProblemFix(problem).catch((err) => toast(err.message));
          } else if (window.LarkQuickFixUI) {
            window.LarkQuickFixUI.openPickerForDiagnostic(problem);
          }
        });
        actRow.appendChild(fix);
      } else if (dismissed) {
        const undismiss = document.createElement("button");
        undismiss.type = "button";
        undismiss.className = "problem-act-btn quiet";
        undismiss.textContent = "Suggestions dismissed · Restore";
        undismiss.addEventListener("click", (ev) => {
          ev.stopPropagation();
          window.LarkIntel.Dismissals.restoreForFile(projectId, problem.file);
          renderProblems();
          if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
        });
        actRow.appendChild(undismiss);
      }

      if ((!state.settings || state.settings.intelExplainEnabled !== false) && window.LarkQuickFixUI) {
        const explainBtn = document.createElement("button");
        explainBtn.type = "button";
        explainBtn.className = "problem-act-btn";
        explainBtn.textContent = "Explain";
        explainBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          window.LarkQuickFixUI.openExplainForDiagnostic(problem);
        });
        actRow.appendChild(explainBtn);
      }

      if (fixable && window.LarkIntel) {
        const dismissBtn = document.createElement("button");
        dismissBtn.type = "button";
        dismissBtn.className = "problem-act-btn quiet";
        dismissBtn.textContent = "Dismiss";
        dismissBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          window.LarkIntel.Dismissals.dismissDiagnostic(projectId, problem);
          renderProblems();
          if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
          toast("Dismissed Quick Fix suggestions for this diagnostic.");
        });
        actRow.appendChild(dismissBtn);
      }

      if (actRow.childNodes.length) body.appendChild(actRow);
      btn.append(where, body);
      btn.addEventListener("click", () => {
        showConsoleTab("problems");
        jumpTo(problem.file, problem.line, problem.column || 1);
      });
      box.appendChild(btn);
    });
  }

  function applyTextEditsToString(content, sortedEdits) {
    const lines = String(content || "").split(/\r?\n/);
    const eol = String(content || "").includes("\r\n") ? "\r\n" : "\n";
    sortedEdits.forEach((ed) => {
      const sLine = Math.max(0, ed.startLine - 1);
      const eLine = Math.max(sLine, ed.endLine - 1);
      const before = (lines[sLine] || "").slice(0, Math.max(0, ed.startCol - 1));
      const after = (lines[eLine] || "").slice(Math.max(0, ed.endCol - 1));
      const inserted = (before + (ed.newText || "") + after).split(/\r?\n/);
      lines.splice(sLine, eLine - sLine + 1, ...inserted);
    });
    return lines.join(eol);
  }

  async function applyIntelEditsTransaction(edits, expectedVersion, label) {
    if (!window.LarkIntel) return false;
    const res = await window.LarkIntel.applyEditsTransaction(edits, expectedVersion, {
      getContent: (path) => {
        const resolved = resolveProblemFile(path);
        const doc = docs.get(resolved);
        if (doc) return doc.getValue();
        const file = fileByPath(resolved);
        return file ? file.content : null;
      },
      applyToFile: (path, sortedEdits) => {
        const resolved = resolveProblemFile(path);
        const file = fileByPath(resolved);
        const doc = docs.get(resolved);
        if (doc) {
          const runEdits = () => {
            sortedEdits.forEach((ed) => {
              doc.replaceRange(
                ed.newText || "",
                { line: ed.startLine - 1, ch: ed.startCol - 1 },
                { line: ed.endLine - 1, ch: ed.endCol - 1 },
                "+quickfix"
              );
            });
          };
          const hostEd = typeof doc.getEditor === "function" ? doc.getEditor() : null;
          const exec = () => {
            if (typeof doc.compoundChange === "function") doc.compoundChange(runEdits);
            else runEdits();
          };
          if (hostEd && typeof hostEd.operation === "function") hostEd.operation(exec);
          else exec();
          if (file) file.content = doc.getValue();
        } else if (file) {
          file.content = applyTextEditsToString(file.content || "", sortedEdits);
        }
        if (file) {
          parsedCache.delete(resolved);
          invalidateBookmarkAnchors(resolved);
          repaintOpenBookmarks(resolved);
          state.dirty.add(resolved);
        }
      },
      restoreFile: (path, orig) => {
        const resolved = resolveProblemFile(path);
        const file = fileByPath(resolved);
        const doc = docs.get(resolved);
        if (doc) {
          suppress = true;
          doc.setValue(orig);
          suppress = false;
        }
        if (file) file.content = orig;
      },
      afterApply: async (affected) => {
        for (const p of affected) {
          await saveFile(resolveProblemFile(p));
        }
        await runCompileCheck();
        renderStructure();
      }
    });
    if (!res.ok) {
      toast(res.message || "Could not apply Quick Fix.");
      if (res.reason === "stale") runCompileCheck().catch(() => {});
      return false;
    }
    toast(label || "Quick Fix applied.");
    return true;
  }

  function diagnosticAtCursor() {
    const editor = activeCm();
    const path = activePath();
    if (!editor || !path) return null;
    const line1 = editor.getCursor().line + 1;
    const projectId = state.project ? state.project.id : "";
    const list = allProblems().filter((p) => p.file === path && (p.line || p.startLine) === line1);
    const available = list.find((p) => !(window.LarkIntel && (window.LarkIntel.Dismissals.isDiagnosticDismissed(projectId, p) || window.LarkIntel.FailedFixes.isFailed(projectId, p))));
    return available || list[0] || null;
  }

  function triggerQuickFixAtCursor() {
    if (state.settings && state.settings.quickFixEnabled === false) {
      return toast("Quick Fix is disabled in Settings.");
    }
    const diag = diagnosticAtCursor();
    if (!diag) return toast("No diagnostics on this line.");
    const isAccessor = diag.code === "missing-accessors" || diag.code === "missing-getter";
    if (isAccessor || (state.settings && state.settings.intelEnabled === false)) {
      applyProblemFix(diag).catch((e) => toast(e.message));
    } else if (window.LarkQuickFixUI) {
      window.LarkQuickFixUI.openPickerForDiagnostic(diag);
    }
  }

  function explainCurrentErrorAtCursor() {
    const diag = diagnosticAtCursor();
    if (!diag) return toast("No diagnostics on this line.");
    if (window.LarkQuickFixUI) window.LarkQuickFixUI.openExplainForDiagnostic(diag);
  }

  async function organizeActiveFileImports() {
    if (!state.project || !state.active || !state.active.endsWith(".java")) {
      return toast("Open a Java file first.");
    }
    const version = window.LarkIntel ? window.LarkIntel.currentVersion() : 1;
    const res = await api("POST", "/api/intel/organize-imports", {
      project: state.project.id,
      file: state.active,
      overlays: collectJavaOverlays(),
      version
    });
    if (!res.edits || !res.edits.length) return toast("Imports are already organized.");
    await applyIntelEditsTransaction(res.edits, version, "Organized imports.");
  }

  async function applyUpdatedFilesMap(updatedFiles, count, expectedVersion) {
    const entries = Object.entries(updatedFiles || {});
    if (!entries.length) return false;
    const edits = entries.map(([rawPath, newText]) => {
      const path = resolveProblemFile(rawPath);
      const doc = docs.get(path);
      const cur = doc ? doc.getValue() : (fileByPath(path)?.content || "");
      const lines = cur.split(/\r?\n/);
      const lastLine = Math.max(1, lines.length);
      const lastCol = (lines[lastLine - 1] || "").length + 1;
      return { file: path, startLine: 1, startCol: 1, endLine: lastLine, endCol: lastCol, newText };
    });
    const version = typeof expectedVersion === "number" ? expectedVersion : state._lastActionVersion;
    return applyIntelEditsTransaction(edits, version, "Applied " + count + " fix" + (count === 1 ? "" : "es") + ".");
  }

  function initQuickFixHost() {
    if (!window.LarkQuickFixUI) return;
    window.LarkQuickFixUI.init({
      projectId: () => (state.project ? state.project.id : ""),
      settings: () => state.settings || {},
      toast: (msg) => toast(msg),
      focusEditor: () => { if (activeCm()) activeCm().focus(); },
      fetchActions: async (diag) => {
        if (!state.project) throw new Error("Open a project first.");
        const version = window.LarkIntel ? window.LarkIntel.currentVersion() : 1;
        state._lastActionVersion = version;
        return api("POST", "/api/intel/actions", {
          project: state.project.id,
          overlays: collectJavaOverlays(),
          version,
          diagnosticId: diag.id || "",
          file: diag.file || "",
          line: diag.line || diag.startLine || 1,
          column: diag.column || diag.startCol || 1,
          code: diag.code || "",
          message: diag.message || "",
          plain: diag.plain || "",
          fingerprint: diag.fingerprint || "",
          validate: !state.settings || state.settings.intelBackgroundValidation !== false
        });
      },
      fetchExplain: async (diag) => {
        if (!state.project) throw new Error("Open a project first.");
        const version = window.LarkIntel ? window.LarkIntel.currentVersion() : 1;
        return api("POST", "/api/intel/explain", {
          project: state.project.id,
          overlays: collectJavaOverlays(),
          version,
          diagnosticId: diag.id || "",
          file: diag.file || "",
          line: diag.line || diag.startLine || 1,
          code: diag.code || "",
          message: diag.message || "",
          plain: diag.plain || "",
          fingerprint: diag.fingerprint || ""
        });
      },
      refreshProblems: () => runCompileCheck().catch(() => {}),
      fetchFixAll: async (targetFile, safeOnly) => {
        if (!state.project) throw new Error("Open a project first.");
        const version = window.LarkIntel ? window.LarkIntel.currentVersion() : 1;
        state._lastActionVersion = version;
        return api("POST", "/api/intel/fix-all", {
          project: state.project.id,
          overlays: collectJavaOverlays(),
          version,
          file: targetFile || "",
          safeOnly: !!safeOnly
        });
      },
      applyFixSelection: async (targetFile, selected) => {
        if (!state.project) throw new Error("Open a project first.");
        const version = window.LarkIntel ? window.LarkIntel.currentVersion() : 1;
        const res = await api("POST", "/api/intel/fix-apply", {
          project: state.project.id,
          overlays: collectJavaOverlays(),
          version,
          file: targetFile || "",
          selected: selected || []
        });
        const appliedCount = Number(res.count) || 0;
        if (!res.updatedFiles || !Object.keys(res.updatedFiles).length) {
          toast("Selected fixes could not be applied cleanly.");
          return 0;
        }
        const ok = await applyUpdatedFilesMap(res.updatedFiles, appliedCount, typeof res.version === "number" ? res.version : version);
        return ok ? appliedCount : 0;
      },
      applyAction: async (action, diag, expectedVersion) => {
        const version = typeof expectedVersion === "number"
          ? expectedVersion
          : (state._lastActionVersion || (window.LarkIntel ? window.LarkIntel.currentVersion() : 1));
        const projectId = state.project ? state.project.id : "";
        const ok = await applyIntelEditsTransaction(action.edits || [], version, action.title);
        if (!ok) {
          if (diag && window.LarkIntel && projectId) {
            window.LarkIntel.FailedFixes.markFailed(projectId, diag, "Apply failed");
            renderProblems();
            if (cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
          }
          return false;
        }
        // Verify that the targeted diagnostic was genuinely resolved after re-analysis.
        if (diag && window.LarkIntel && projectId) {
          const stillThere = (state.compileProblems || []).some((p) =>
            p.file === diag.file && p.code === diag.code && p.message === diag.message
            && p.line === diag.line
          );
          if (stillThere) {
            window.LarkIntel.FailedFixes.markFailed(projectId, diag, "Diagnostic remained after fix");
            renderProblems();
            if (cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
            toast("Fix did not resolve this diagnostic — Quick Fix disabled for this entry.");
            return false;
          }
        }
        return true;
      },
      applyUpdatedFiles: async (updatedFiles, count, expectedVersion) => {
        return applyUpdatedFilesMap(updatedFiles, count, expectedVersion);
      },
      dismissAction: (diag, action) => {
        if (!window.LarkIntel || !state.project) return;
        window.LarkIntel.Dismissals.dismissAction(state.project.id, diag, action);
        renderProblems();
        if (cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
      },
      dismissDiagnostic: (diag) => {
        if (!window.LarkIntel || !state.project) return;
        window.LarkIntel.Dismissals.dismissDiagnostic(state.project.id, diag);
        renderProblems();
        if (cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
      },
      restoreForFile: (file) => {
        if (!window.LarkIntel || !state.project) return;
        window.LarkIntel.Dismissals.restoreForFile(state.project.id, file);
        renderProblems();
        if (cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
      }
    });
  }

  function projectTypesForImports() {
    const projectTypes = [];
    state.files.forEach((file) => {
      if (!file.path.endsWith(".java")) return;
      const p = parsedFile(file);
      p.symbols.forEach((sym) => {
        if (sym.indent === 0 && (sym.kind === "class" || sym.kind === "interface" || sym.kind === "enum" || sym.kind === "record")) {
          projectTypes.push({ name: sym.name, pkg: p.pkg });
        }
      });
    });
    return projectTypes;
  }

  function syncFileContentFromEditor(path) {
    const file = fileByPath(path);
    if (!file) return null;
    const doc = docs.get(path);
    if (doc) file.content = doc.getValue();
    else if (cm && state.active === path) file.content = cm.getValue();
    else if (cmB && state.activeB === path) file.content = cmB.getValue();
    return file;
  }

  async function applyProblemFix(problem) {
    const path = resolveProblemFile(problem.file);
    let file = fileByPath(path);
    if (!file) return toast("File not found for that problem.");
    openPath(path);
    file = syncFileContentFromEditor(path) || file;
    const code = window.LarkJava.inferQuickFixCode
      ? window.LarkJava.inferQuickFixCode(problem)
      : (problem.code || "");

    if (code === "missing-accessors" || code === "missing-getter") {
      const parsed = parsedFile(file);
      const missing = (parsed.accessors || []).filter((info) => {
        const mods = info.field.mods || [];
        if (mods.indexOf("private") < 0) return false;
        if (problem.field && info.field.name !== problem.field) return false;
        if (code === "missing-getter") return !info.hasGetter;
        return !info.hasGetter || !info.hasSetter;
      });
      if (!missing.length) return toast("Couldn't find the field to generate accessors for.");
      const fields = missing.map((info) => info.field);
      const wantGet = true;
      const wantSet = code !== "missing-getter";
      const gen = window.LarkJava.generateGetterSetter(fields, wantGet, wantSet);
      if (!insertBeforeClassClose(gen)) return;
      await saveFile(path);
      refreshLocalProblems();
      renderProblems();
      markErrors();
      renderStructure();
      toast("Added missing " + (wantSet ? "getters/setters" : "getter") + ".");
      return;
    }

    const result = window.LarkJava.applyQuickFix(file.content || "", problem, projectTypesForImports());
    if (!result || result.source == null) {
      return toast("Couldn't apply that quick fix — the code may have moved. Try again after saving.");
    }
    // Accessor sentinel from applyQuickFix (should have been handled above).
    if (result.note === "accessors") {
      return toast("Open Assist → Quick fix to add accessors.");
    }
    const next = result.source;
    if (next === (file.content || "")) {
      return toast("That quick fix didn't change anything.");
    }
    file.content = next;
    parsedCache.delete(path);
    const doc = docs.get(path);
    invalidateBookmarkAnchors(path);
    if (doc) {
      suppress = true;
      doc.setValue(next);
      suppress = false;
    } else if (cm && state.active === path) {
      suppress = true;
      cm.setValue(next);
      suppress = false;
    }
    repaintOpenBookmarks(path);
    state.dirty.add(path);
    await saveFile(path);
    refreshLocalProblems();
    renderProblems();
    markErrors();
    renderStructure();
    toast(result.note || "Quick fix applied.");
  }

  function showConsoleTab(which) {
    state.consoleTab = which || "output";
    const output = state.consoleTab === "output";
    const problems = state.consoleTab === "problems";
    const debug = state.consoleTab === "debug";
    const tests = state.consoleTab === "tests";
    const term = state.consoleTab === "terminal";
    if ($("tab-output")) $("tab-output").classList.toggle("on", output);
    if ($("tab-problems")) $("tab-problems").classList.toggle("on", problems);
    if ($("tab-debug")) $("tab-debug").classList.toggle("on", debug);
    if ($("tab-tests")) $("tab-tests").classList.toggle("on", tests);
    if ($("tab-terminal")) $("tab-terminal").classList.toggle("on", term);
    if ($("console-out")) $("console-out").hidden = !output;
    if ($("problems")) $("problems").hidden = !problems;
    if ($("debug-pane")) $("debug-pane").hidden = !debug;
    if ($("tests-pane")) $("tests-pane").hidden = !tests;
    if ($("terminal-pane")) $("terminal-pane").hidden = !term;
    if ($("debug-bar")) $("debug-bar").hidden = !(debug || (state.debug && !state.debug.done));
    syncConsoleOutputMode();
    if (term) ensureTerminal().catch((err) => toast(err.message));
    else stopTerminalPoll();
    if (tests) refreshTests().catch((err) => toast(err.message));
  }

  function stopTerminalPoll() {
    state.termPollSequence++;
    if (state.termPoll) {
      clearTimeout(state.termPoll);
      state.termPoll = null;
    }
  }

  function renderTerminal(text) {
    const pre = $("terminal-out");
    if (!pre) return;
    const stick = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 48;
    let output = text || "";
    const maxLines = Math.max(500, Math.min(20000, Number(state.settings && state.settings.terminalScrollback) || 5000));
    if (output) {
      const lines = output.split("\n");
      if (lines.length > maxLines) {
        output = lines.slice(lines.length - maxLines).join("\n");
      }
    }
    pre.textContent = output;
    if (stick) pre.scrollTop = pre.scrollHeight;
    syncConsoleOutputMode();
  }

  async function ensureTerminal(forceRestart) {
    if (!state.project) {
      renderTerminal("Open a project first — the Terminal runs in that folder.\n");
      return;
    }
    if (forceRestart) {
      const old = state.terminal; state.terminal = null; state.terminalStart = null; state.terminalEpoch++; stopTerminalPoll();
      if (old) { try { await api("POST", "/api/terminal/" + encodeURIComponent(old.id) + "/stop", {}); } catch (_) { } }
    }
    if (!state.terminal) {
      if (!state.terminalStart) {
        const project = state.project.id, epoch = state.terminalEpoch;
        const pending = { project, epoch, promise: null };
        pending.promise = (async () => {
          const data = await api("POST", "/api/terminal", { project });
          if (state.terminalEpoch !== epoch || state.project?.id !== project) {
            try { await api("POST", "/api/terminal/" + encodeURIComponent(data.id) + "/stop", {}); } catch (_) { }
            return null;
          }
          state.terminal = data; return data;
        })().finally(() => { if (state.terminalStart === pending) state.terminalStart = null; });
        state.terminalStart = pending;
      }
      const data = await state.terminalStart.promise;
      if (!data) return;
      renderTerminal(data.output || "");
      if ($("terminal-prompt")) $("terminal-prompt").textContent = "›";
    }
    pollTerminal();
    if ($("terminal-input")) $("terminal-input").focus();
  }

  async function pollTerminal() {
    stopTerminalPoll();
    if (state.consoleTab !== "terminal" || !state.terminal) return;
    const id = state.terminal.id, sequence = state.termPollSequence;
    try {
      const data = await api("GET", "/api/terminal/" + encodeURIComponent(id));
      if (sequence !== state.termPollSequence || !state.terminal || state.terminal.id !== id) return;
      state.terminal = data;
      if ($("terminal-git-status")) $("terminal-git-status").textContent = data.gitStatus || "";
      renderTerminal(data.output || "");
      if (!data.alive) {
        renderTerminal((data.output || "") + "\n— shell stopped — click Restart —\n");
        return;
      }
    } catch (err) {
      if (sequence !== state.termPollSequence || !state.terminal || state.terminal.id !== id) return;
      renderTerminal((($("terminal-out") && $("terminal-out").textContent) || "") + "\n" + err.message + "\n");
      state.terminal = null;
      return;
    }
    state.termPoll = setTimeout(() => pollTerminal(), 250);
  }

  async function sendTerminalCommand() {
    const input = $("terminal-input");
    if (!input) return;
    const text = input.value;
    const projectId = state.project?.id;
    input.value = "";
    if (!text.trim()) return;
    // Do not put obvious credentials in Lark's history or command echo, even
    // when the user forgot to turn on private input.
    const sensitive = !!$("terminal-sensitive")?.checked || /(?:https?:\/\/[^\s/@:]+:[^\s/@]+@|(?:password|passwd|token|authorization|extraheader)\s*[=:]|--(?:password|token)(?:=|\s))/i.test(text);
    if (!sensitive) state.termHistory.push(text);
    if (state.termHistory.length > 80) state.termHistory.shift();
    state.termHistIndex = state.termHistory.length;
    await ensureTerminal(false);
    if (!state.terminal || state.project?.id !== projectId) return;
    await api("POST", "/api/terminal/" + encodeURIComponent(state.terminal.id) + "/input", { text: text, sensitive });
    pollTerminal();
  }

  function clearMarks() {
    lineMarks.forEach((mark) => {
      if (mark.text) mark.text.clear();
      // Line handles follow edits; removing by stale line numbers left old reds behind.
      else mark.doc.removeLineClass(mark.handle, "background", mark.cls);
    });
    lineMarks.length = 0;
  }

  function markErrors() {
    clearMarks();
    if (!cm && !cmB) return;
    // Red editor marks come ONLY from javac ERROR diagnostics of the most recent
    // compile (Run or live check, whichever finished last). Warnings and local
    // Assist heuristics stay in the Problems list. The minimap includes compiler warnings.
    const paint = state.markProblems || [];
    for (const [ed, path] of [[cm, state.active], [cmB, state.activeB]]) {
      if (ed && ed._larkMinimap) ed._larkMinimap.setDiagnostics(paint.filter(p => resolveProblemFile(p.file) === path));
    }
    const byLine = new Map();
    paint.forEach((problem) => {
      if (!problem || problem.severity !== "error") return;
      const resolved = resolveProblemFile(problem.file);
      const doc = docs.get(resolved);
      if (!doc) return;
      const line = Number(problem.line) - 1;
      if (!Number.isFinite(line) || line < 0 || line >= doc.lineCount()) return;
      const key = resolved + ":" + line + ":" + (Number(problem.column) || 0);
      if (!byLine.has(key)) byLine.set(key, { doc: doc, line: line, column: Number(problem.column) || 0 });
    });
    byLine.forEach((hit) => {
      const text = hit.doc.getLine(hit.line) || "";
      const range = window.LarkJava.diagnosticRange(text, hit.column);
      if (range) {
        const mark = hit.doc.markText({ line: hit.line, ch: range.start }, { line: hit.line, ch: range.end }, { className: "cm-problem-mark" });
        lineMarks.push({ doc: hit.doc, text: mark });
      }
    });
  }

  function resolveProblemFile(path) {
    if (fileByPath(path)) return path;
    const found = state.files.find((file) => file.path === path || file.path.endsWith("/" + path) || file.path.endsWith(path));
    return found ? found.path : path;
  }

  function jumpTo(path, line, column) {
    const resolved = resolveProblemFile(path);
    if (!fileByPath(resolved)) return;
    openPath(resolved);
    const l = Math.max(0, line - 1);
    const ch = Math.max(0, (column || 1) - 1);
    cm.setCursor({ line: l, ch: ch });
    cm.scrollIntoView({ line: l, ch: ch }, 80);
    cm.focus();
  }

  function openBlocksLibrary() {
    const libEl = $("blocks-library");
    if (!libEl || !window.LarkBlocksLibrary) return;
    const wasOpen = !libEl.hidden;
    closePopovers();
    if (wasOpen) return;
    if (!libEl._blocksLib) {
      libEl._blocksLib = window.LarkBlocksLibrary.createBlocksLibrary({
        getBlockMeta: (id) => assistBlockMeta(id),
        hasSelection: () => {
          const ed = activeCm() || cm;
          return !!(ed && !ed.getOption("readOnly") && ed.somethingSelected() && ed.listSelections().length === 1);
        },
        insertBlock: (idOrMeta, replace = false) => {
          const meta = typeof idOrMeta === "string" ? assistBlockMeta(idOrMeta) : idOrMeta;
          const editor = activeCm() || cm;
          if (!meta || !editor) return false;
          clearAssistDropPreview();
          if (replace) {
            if (!editor.somethingSelected()) {
              toast("Select code in the editor first.");
              return false;
            }
            if (insertAssistBlock(editor, editor.getCursor("from"), meta, true)) {
              closePopovers();
              toast("Replaced selection with " + meta.label + ".");
              return true;
            }
            return false;
          }
          const target = resolveAssistTarget(editor, editor.getCursor(), meta.place);
          if (!target) {
            toast("Open a Java class first.");
            return false;
          }
          if (insertAssistBlock(editor, target, meta, false)) {
            closePopovers();
            toast("Inserted " + meta.label + ".");
            return true;
          }
          return false;
        },
        copyBlock: async (meta) => {
          try {
            await navigator.clipboard.writeText(meta.code);
            toast("Copied " + meta.label + ".");
          } catch (err) {
            toast("Clipboard unavailable: " + err.message);
          }
        },
        customizeBlock: () => {
          closePopovers();
          runAssist("homework").catch((e) => toast(e.message));
        },
        onDragStart: (idOrMeta, event) => {
          const meta = typeof idOrMeta === "string" ? assistBlockMeta(idOrMeta) : idOrMeta;
          if (!meta) return;
          assistDidDrag = true;
          assistDragPayload = meta;
          document.body.classList.add("assist-dragging");
          try {
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData("text/lark-assist", JSON.stringify(meta));
            event.dataTransfer.setData("text/plain", meta.code);
            if (typeof event.dataTransfer.setDragImage === "function") {
              const pill = document.createElement("div");
              const lines = String(meta.code || "").replace(/\n$/, "").split("\n").length;
              pill.textContent = `${meta.label} · ${lines} line${lines === 1 ? "" : "s"}`;
              pill.style.cssText = "position:fixed;top:-9999px;left:-9999px;padding:5px 10px;border-radius:6px;background:#1e2923;color:#7ee2a8;border:1px solid #2f9e5c;font:600 12px/1.2 sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.3);";
              document.body.appendChild(pill);
              event.dataTransfer.setDragImage(pill, 12, 12);
              setTimeout(() => pill.remove(), 0);
            }
          } catch (_) {}
        },
        onDragEnd: () => {
          clearAssistDropPreview();
          assistDragPayload = null;
          document.body.classList.remove("assist-dragging");
          setTimeout(() => { assistDidDrag = false; }, 0);
        },
        onResize: () => placePopover(libEl, $("java-assist") || document.body),
        onClose: () => closePopovers(),
      });
    }
    libEl.hidden = false;
    libEl._blocksLib.mount(libEl);
    placePopover(libEl, $("java-assist") || document.body);
  }

  function closePopovers() {
    assistDragPayload = null;
    document.body.classList.remove("assist-dragging");
    document.querySelectorAll(".popover").forEach((el) => { el.hidden = true; });
    document.querySelectorAll("[data-pop]").forEach(el => el.setAttribute("aria-expanded", "false"));
    $("context").hidden = true;
    if ($("tray-new")) $("tray-new").setAttribute("aria-expanded", "false");
    clearAssistDropPreview();
  }

  function togglePopover(button) {
    const pop = button && button.dataset && button.dataset.pop ? $(button.dataset.pop) : null;
    if (!pop) return;
    const willOpen = pop.hidden;
    closePopovers();
    if (!willOpen) return;
    if (window.LarkMenuSystem && typeof window.LarkMenuSystem.collapseSubmenus === "function") {
      window.LarkMenuSystem.collapseSubmenus(pop);
    }
    if (pop.id === "menu-project") {
      if ($("proj-menu-name")) $("proj-menu-name").textContent = state.project ? state.project.name : "Project";
      if ($("proj-menu-meta")) {
        $("proj-menu-meta").textContent = state.project
          ? (state.project.mainClass ? `Main: ${state.project.mainClass}` : "Java workspace")
          : "No active workspace";
      }
    }
    if (pop.id === "menu-layout") {
      const shell = $("shell");
      const center = $("center");
      const sidebarShown = shell ? !shell.classList.contains("files-collapsed") : true;
      const termShown = center ? !center.classList.contains("console-collapsed") : false;
      const mode = workspaceCtrl?.getState?.()?.workspaceMode || "developer";
      const sbLbl = $("layout-sidebar-item")?.querySelector(".lark-menu-label");
      const termLbl = $("layout-terminal-item")?.querySelector(".lark-menu-label");
      const focusItem = $("layout-focus-item");
      const themeLbl = $("layout-theme-label");
      if (sbLbl) sbLbl.textContent = `Sidebar · ${sidebarShown ? "Shown" : "Hidden"}`;
      if (termLbl) termLbl.textContent = `Bottom Panel · ${termShown ? "Shown" : "Hidden"}`;
      if (focusItem) focusItem.classList.toggle("is-active", mode === "focus");
      if (themeLbl) {
        const activeThemeName = $("status-theme-pill")?.textContent || "Lark Dark";
        themeLbl.textContent = `Themes (${activeThemeName})…`;
      }
    }
    if (pop.id === "menu-assist") {
      const hasJava = !!(state.active && !isVirtualTab(state.active) && state.active.endsWith(".java"));
      pop.querySelectorAll("[data-cmd], [data-assist]").forEach((btn) => {
        if (btn.dataset.assist === "open-blocks-library") {
          btn.disabled = false;
          return;
        }
        btn.disabled = !hasJava;
      });
    }
    pop.hidden = false;
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-controls", pop.id);
    placePopover(pop, button);
  }

  function placePopover(pop, button) {
    if (!pop || !button) return;
    const pad = 8;
    const rect = button.getBoundingClientRect();
    // Hybrid panels keep a tighter height so they scroll instead of filling the screen.
    const viewMaxH = window.innerHeight - pad * 2;
    const viewMaxW = window.innerWidth - pad * 2;
    const panelCap = pop.classList.contains("lark-menu")
      ? 600
      : pop.classList.contains("menu-panel")
        ? (pop.classList.contains("menu-panel-assist") ? 680
          : pop.classList.contains("menu-panel-sm") ? 420 : 560)
        : viewMaxH;
    pop.style.maxWidth = viewMaxW + "px";
    pop.style.maxHeight = Math.min(panelCap, viewMaxH) + "px";
    // Measure after show; clamp so controls never leave the viewport.
    const width = Math.min(pop.offsetWidth || 280, viewMaxW);
    const height = Math.min(pop.offsetHeight || 320, Math.min(panelCap, viewMaxH));
    let top = rect.bottom + 6;
    let left = rect.left;
    if (top + height > window.innerHeight - pad) {
      top = Math.max(pad, rect.top - height - 6);
    }
    if (top < pad) top = pad;
    if (left + width > window.innerWidth - pad) left = window.innerWidth - width - pad;
    if (left < pad) left = pad;
    pop.style.top = top + "px";
    pop.style.left = left + "px";
  }

  function toggleFiles() {
    if (workspaceCtrl) {
      const collapsed = $("shell") && $("shell").classList.contains("files-collapsed");
      workspaceCtrl.setSidebarCollapsed(!collapsed, true);
      return;
    }
    if (window.innerWidth <= 760) {
      $("files").classList.toggle("open");
      return;
    }
    $("shell").classList.toggle("files-collapsed");
    if (cm) cm.refresh();
  }

  function exitConsoleFullscreen() {
    const center = $("center");
    if (!center) return;
    center.classList.remove("console-fullscreen");
    const fsBtn = $("console-fullscreen");
    if (fsBtn) {
      fsBtn.setAttribute("aria-pressed", "false");
      fsBtn.textContent = "Fullscreen";
    }
  }

  function setConsoleOpen(open) {
    if (!open) exitConsoleFullscreen();
    $("center").classList.toggle("console-collapsed", !open);
    $("console-toggle").setAttribute("aria-expanded", String(open));
    refreshAllEditors();
  }

  function refreshLocalProblems() {
    if (state.intelActive) {
      if (!state.active || !state.active.endsWith(".java")) {
        state.localProblems = [];
        return;
      }
      const file = syncFileContentFromEditor(state.active) || fileByPath(state.active);
      if (!file) { state.localProblems = []; return; }
      const warnings = (parsedFile(file).warnings || []).filter((w) => w.code === "missing-accessors" || w.code === "missing-getter");
      state.localProblems = warnings.map((item) => Object.assign({}, item, {
        file: file.path, line: item.line, column: item.column || 1,
        severity: item.severity || "warning", message: item.message,
        plain: item.plain || item.message, hint: item.hint || "", code: item.code || ""
      }));
      return;
    }
    if (!state.active || !state.active.endsWith(".java")) {
      state.localProblems = [];
      return;
    }
    const file = syncFileContentFromEditor(state.active) || fileByPath(state.active);
    if (!file) {
      state.localProblems = [];
      return;
    }
    const warnings = parsedFile(file).warnings || [];
    // Keep fix metadata (importName, field, methodName, …) — stripping it made Quick fix fail.
    state.localProblems = warnings.map((item) => Object.assign({}, item, {
      file: file.path,
      line: item.line,
      column: item.column || 1,
      severity: item.severity || "warning",
      message: item.message,
      plain: item.plain || item.message,
      hint: item.hint || "",
      code: item.code || ""
    }));
  }

  function allProblems() {
    const compile = state.problems || [];
    const live = state.compileProblems || [];
    const local = state.localProblems || [];
    // Prefer run diagnostics over live check for same file:line
    const seen = new Set();
    const out = [];
    compile.concat(live).concat(local).forEach((p) => {
      const key = (p.file || "") + ":" + p.line + ":" + (p.message || p.plain || "");
      if (seen.has(key)) return;
      seen.add(key);
      out.push(p);
    });
    return out;
  }

  function openPalette(mode) {
    if (!$("modal").hidden) return;
    closePopovers();
    paletteIndex = 0;
    state.paletteMode = mode || "open";
    $("palette").hidden = false;
    $("palette-input").value = "";
    const ph = $("palette-input");
    if (ph) {
      ph.placeholder = state.paletteMode === "commands"
        ? "Search commands…"
        : state.paletteMode === "usages"
          ? "Usages…"
          : "Open a file or class… (> commands, @ symbols)";
    }
    renderPalette("");
    $("palette-input").focus();
  }

  function paletteEntries(query, filesOnly) {
    if (state.paletteMode === "usages" && state.paletteItems && state.paletteItems.length) {
      const q = (query || "").trim().toLowerCase();
      return state.paletteItems.filter((item) => {
        const hay = ((item.label || "") + " " + (item.meta || "")).toLowerCase();
        return !q || hay.includes(q);
      }).slice(0, 60);
    }
    const q = (query || "").trim();
    const items = [];
    if (!filesOnly && state.paletteMode !== "open") {
      (window.LarkCommands ? window.LarkCommands.search(q) : []).forEach((c) => {
        items.push({
          kind: "command",
          icon: c.icon,
          label: c.title,
          meta: c.category,
          shortcut: c.shortcut,
          disabled: !c.available,
          score: c.score,
          action: () => window.LarkCommands.execute(c.id)
        });
      });
      return items.slice(0, 45);
    }
    const recentSet = new Set(state.recent);
    state.recent.forEach((path) => {
      if (!fileByPath(path)) return;
      const score = window.LarkJava.fuzzyScore(q, path) + 50;
      if (!q || score > 0) items.push({ kind: "file", icon: "file", label: path, path: path, score: score, meta: "Recent" });
    });
    state.files.forEach((file) => {
      if (recentSet.has(file.path) && q) return;
      const score = window.LarkJava.fuzzyScore(q, file.path);
      if (!q || score > 0) items.push({ kind: "file", icon: "file", label: file.path, path: file.path, score: score || 1, meta: "File" });
    });
    const index = window.LarkJava.buildIndex(state.files);
    const seen = new Set();
    index.forEach((def) => {
      if (!(def.kind === "class" || def.kind === "interface" || def.kind === "enum" || def.kind === "record" || def.kind === "type" || def.kind === "method")) return;
      const key = def.kind + ":" + def.file + ":" + def.name + ":" + def.line;
      if (seen.has(key)) return;
      seen.add(key);
      const label = (def.qualified || def.name) + (def.kind === "method" ? (def.detail || "()") : "");
      const score = Math.max(window.LarkJava.fuzzyScore(q, def.name), window.LarkJava.fuzzyScore(q, label));
      if (!q || score > 0) {
        items.push({
          kind: def.kind,
          icon: "code",
          label: label,
          path: def.file,
          line: def.line,
          score: score + (def.kind === "method" ? 0 : 20),
          meta: def.file
        });
      }
    });
    items.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    return items.slice(0, 50);
  }

  function renderPalette(query) {
    let sectionTitle = "";
    let items;
    if (workspaceCtrl && state.paletteMode !== "usages") {
      const built = workspaceCtrl.buildPaletteRows(state.paletteMode, query);
      sectionTitle = built.section || "";
      items = built.rows || [];
    } else {
      items = paletteEntries(query);
      sectionTitle = state.paletteMode === "usages" ? "References & Usages" : "Items";
    }
    state.paletteItemsView = items;
    const sec = $("palette-section");
    if (sec) {
      sec.textContent = sectionTitle;
      sec.hidden = !sectionTitle;
    }
    const list = $("palette-list");
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(note(
        state.paletteMode === "usages" ? "No usages."
          : state.paletteMode === "commands" ? "No matching commands."
          : "No matching file or symbol."
      ));
      return;
    }
    items.forEach((item, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "palette-item" + (index === paletteIndex ? " active" : "") + (item.disabled ? " is-disabled" : "");
      if (workspaceCtrl) {
        const icoWrap = document.createElement("span");
        icoWrap.className = "palette-ico";
        icoWrap.innerHTML = workspaceCtrl.iconSvg(item.icon || (item.kind === "file" ? "file" : "code"));
        btn.appendChild(icoWrap);
      }
      const label = document.createElement("span");
      label.className = "palette-title";
      label.textContent = item.label;
      btn.appendChild(label);
      if (item.meta) {
        const meta = document.createElement("span");
        meta.className = "palette-meta";
        meta.textContent = item.meta;
        btn.appendChild(meta);
      }
      if (item.shortcut) {
        const kbd = document.createElement("kbd");
        kbd.className = "palette-kbd";
        kbd.textContent = item.shortcut;
        btn.appendChild(kbd);
      }
      btn.addEventListener("click", () => pickPaletteItem(item));
      list.appendChild(btn);
    });
  }

  function pickPaletteItem(item) {
    $("palette").hidden = true;
    if (!item) return;
    if (item.action) { item.action(); return; }
    if (item.path) {
      openPath(item.path);
      if (item.line) jumpTo(item.path, item.line, item.column || 1);
    }
  }

  function paletteFiles() {
    return (state.paletteItemsView || paletteEntries($("palette-input").value)).map((item) => item.path);
  }

  function currentPaletteItems() {
    return state.paletteItemsView || paletteEntries($("palette-input").value);
  }

  function localNativePicker() {
    return !sharedGuest && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(location.hostname);
  }

  async function openExistingFolder() {
    if (!localNativePicker()) { $("import-folder").click(); return; }
    await flushSaves();
    const data = await api("POST", "/api/project/open-folder", {});
    if (!data.cancelled) await refreshProjects(data.id);
  }

  async function openSingleFile() {
    if (window.showOpenFilePicker && !localNativePicker()) {
      let handle;
      try { [handle] = await window.showOpenFilePicker({multiple:false,startIn:"documents"}); }
      catch (error) { if (error.name === "AbortError") return; throw error; }
      await flushSaves();
      const file = await handle.getFile();
      if (file.size > 20000000) throw new Error("Choose a text file up to 20 MB.");
      const content = await file.text();
      if (content.includes("\0")) throw new Error("Choose a text file, not a binary file.");
      const data = await api("POST", "/api/import", {name:file.name,files:[{path:file.name,content}]});
      await window.LarkLocalFiles.attach(data.id,handle,[]);
      await refreshProjects(data.id);
      return;
    }
    await flushSaves();
    toast("Choose a code file in the system file picker.");
    const data = await api("POST", "/api/project/open-file", {});
    if (!data.cancelled) await refreshProjects(data.id);
  }

  async function newProject() {
    let selectedFolder = null;
    if (window.showDirectoryPicker && !localNativePicker()) {
      try { selectedFolder = await window.showDirectoryPicker({mode:"readwrite",startIn:"documents"}); }
      catch (error) { if (error.name === "AbortError") return; throw error; }
      for await (const entry of selectedFolder.values()) throw new Error("Choose or create an empty folder for the new project.");
    }
    let options = ["empty", "library", "factorial", "quiz", "sorting", "recursion", "calculator", "grades"];
    try {
      const catalog = await api("GET", "/api/templates");
      if (catalog.templates && catalog.templates.length) {
        options = catalog.templates.map((t) => t.id + " — " + t.name);
      }
    } catch (_) {}
    const values = await formDialog({
      title: "New project",
      ok: "Create",
      note: selectedFolder ? "Save location: the folder you selected — " + selectedFolder.name : "Choose a preset, then select an empty folder for your project.",
      fields: [
        { name: "name", label: "Name", value: selectedFolder ? selectedFolder.name : "" },
        { name: "template", label: "Preset", type: "select", value: options[0], options: options }
      ]
    });
    if (!values || !values.name.trim()) return;
    const template = String(values.template || "empty").split(" — ")[0].trim();
    const data = await api("POST", selectedFolder ? "/api/projects" : "/api/project/create-selected", { name: values.name.trim(), template: template });
    if (data.cancelled) return;
    if (selectedFolder) {
      const initial = await api("GET", "/api/projects/" + encodeURIComponent(data.id));
      await window.LarkLocalFiles.attach(data.id, selectedFolder, initial.project.files);
    }
    await refreshProjects(data.id);
  }

  async function deleteProject(project = state.project) {
    if (!project) return;
    if (window.LarkShareEditing?.sessionActive()) throw new Error("Leave or end Share before deleting a project.");
    const detail = state.project?.id === project.id ? state.project : (await api("GET", "/api/projects/" + encodeURIComponent(project.id) + "/location")).project;
    const linked = await window.LarkLocalFiles.get(project.id);
    const location = linked ? "Selected " + linked.handle.kind + ": " + linked.handle.name : detail.path;
    const yes = await formDialog({
      title: "Delete " + project.name + "?", ok: "Delete permanently",
      note: "This permanently deletes the project and its files from your computer. This cannot be undone.\n\nLocation: " + location
    });
    if (!yes) return;
    if (state.project?.id === project.id) await flushSaves();
    await api("DELETE", "/api/projects/" + encodeURIComponent(project.id));
    state.projects = state.projects.filter(item => item.id !== project.id);
    if (state.project?.id === project.id) {
      state.project = null; state.files = []; state.dirs = []; state.open = []; state.active = null;
      state.dirty.clear(); docs.clear(); state.timers.forEach(clearTimeout); state.timers.clear();
      renderTree(); showWelcome();
    }
    renderProjects(); renderWelcomeRecent();
    toast("Deleted " + project.name + " and its files.");
  }

  async function downloadZip() {
    if (!state.project) return;
    const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
    const res = await netFetch("/api/projects/" + encodeURIComponent(state.project.id) + "/export");
    if (!res.ok) return toast("Couldn't download the project.");
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = state.project.id + ".zip";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function importFolder(fileList) {
    const files = [];
    for (const file of fileList) {
      if (file.size > 20000000) continue;
      const rel = file.webkitRelativePath || file.name;
      const path = rel.split("/").slice(1).join("/");
      if (!path || path.split("/").some((part) => part.startsWith(".") || part === "out" || part === "bin")) continue;
      files.push({ path: path, content: await file.text() });
    }
    if (!files.length) return toast("That folder didn't have any text files Lark could read.");
    const name = (fileList[0].webkitRelativePath || "Imported").split("/")[0];
    const data = await api("POST", "/api/import", { name: name, files: files });
    await refreshProjects(data.id);
  }

  async function importZip(file) {
    const name = file.name.replace(/\.zip$/i, "") || "Imported";
    const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
    const res = await netFetch("/api/import?name=" + encodeURIComponent(name), {
      method: "POST",
      headers: { "Content-Type": "application/zip", "X-Lark": "1" },
      body: file
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Couldn't read that zip." }));
    if (!res.ok || data.ok === false) throw new Error(data.error || "Couldn't read that zip.");
    await refreshProjects(data.id);
  }

  let githubPoll = 0;
  let githubRepos = [];
  let githubTarget = null;

  function rememberGithubTarget(projectId, target) {
    if (!projectId) return;
    try { localStorage.setItem("lark-github-target:" + projectId, JSON.stringify(target)); } catch (e) {}
  }

  function openDrawer() {
    githubTarget = null;
    try {
      const saved = JSON.parse(localStorage.getItem("lark-github-target:" + (state.project?.id || "")) || "null");
      if (saved && typeof saved.owner === "string" && typeof saved.repo === "string" && typeof saved.branch === "string") githubTarget = saved;
    } catch (e) {}
    closePopovers();
    const drawer = $("drawer");
    const scrim = $("scrim");
    drawer.hidden = false;
    scrim.hidden = false;
    refreshGitPanel();
    requestAnimationFrame(() => {
      drawer.classList.add("show");
      scrim.classList.add("show");
    });
    showGithub();
    if (state.settings && state.settings.tokenSet) loadRepos();
  }

  function closeDrawer() {
    $("drawer").classList.remove("show");
    $("scrim").classList.remove("show");
    setTimeout(() => {
      if ($("drawer").classList.contains("show")) return;
      $("drawer").hidden = true;
      $("scrim").hidden = true;
    }, 180);
  }

  function showGithub() {
    const signedIn = Boolean(state.settings && state.settings.tokenSet);
    $("gh-signed-out").hidden = signedIn;
    $("gh-signed-in").hidden = !signedIn;
    $("github").classList.toggle("connected", signedIn);
    if (signedIn) {
      const login = state.settings.githubLogin ? ("@" + state.settings.githubLogin) : "Connected";
      $("gh-status").textContent = login;
      $("gh-status").title = state.settings.githubLogin ? ("@" + state.settings.githubLogin) : "";
    }
    renderGithubTarget();
  }

  function renderGithubTarget() {
    const target = $("gh-target");
    if (!target) return;
    if (!githubTarget) {
      target.textContent = "Select a repository to push your current project.";
      return;
    }
    const full = githubTarget.owner + "/" + githubTarget.repo;
    target.textContent = "Pushing to " + full + " (" + (githubTarget.branch || "main") + ").";
    target.title = full;
  }

  function ghSvg(kind) {
    if (kind === "repo") {
      return '<svg class="repo-ico" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v.5c0 .276.224.5.5.5h9.5v-2Zm0-3h-9.5a.5.5 0 0 1-.5-.5V4a1 1 0 0 1 1-1h8.5Z"/></svg>';
    }
    if (kind === "lock") {
      return '<svg class="repo-lock" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M4 7V5a4 4 0 1 1 8 0v2h1.25c.69 0 1.25.56 1.25 1.25v5.5c0 .69-.56 1.25-1.25 1.25h-10.5C1.56 15 1 14.44 1 13.75v-5.5C1 7.56 1.56 7 2.25 7Zm1.5-2a2.5 2.5 0 0 1 5 0v2h-5Z"/></svg>';
    }
    return "";
  }

  async function signIn(opts) {
    const button = $("gh-oauth") || $("gh-signin");
    if (!button || button.disabled) return;
    button.disabled = true;
    const popup = window.open("", "lark-github", "width=560,height=760");
    $("gh-wait").textContent = "Opening GitHub… Sign in and approve Lark in the browser window.";
    try {
      const before = await api("GET", "/api/github/status");
      const data = await api("POST", "/api/github/login", { reset: Boolean(opts && opts.reset) });
      if (popup) {
        popup.location.href = data.url;
        try { popup.focus(); } catch (_) {}
      }
      const openLink = document.createElement("a");
      openLink.href = data.url;
      openLink.target = "lark-github";
      openLink.rel = "noopener";
      openLink.textContent = popup ? "Reopen GitHub window" : "Open GitHub sign-in";
      const resetLink = document.createElement("button");
      resetLink.type = "button";
      resetLink.className = "gh-inline-reset";
      resetLink.textContent = "Reset connection";
      resetLink.addEventListener("click", () => signIn({ reset: true }));
      $("gh-wait").replaceChildren(
        popup ? "Waiting for GitHub sign-in… " : "Browser blocked the popup. ",
        openLink,
        " · ",
        resetLink
      );
      window.clearInterval(githubPoll);
      let ticks = 0;
      githubPoll = window.setInterval(async () => {
        ticks += 1;
        if (ticks > 250) {
          window.clearInterval(githubPoll);
          $("gh-wait").textContent = "Sign-in timed out. Click Sign in with GitHub to try again.";
          return;
        }
        try {
          const status = await api("GET", "/api/github/status");
          if (status.generation !== before.generation && status.tokenSet) {
            window.clearInterval(githubPoll);
            try { if (popup && !popup.closed) popup.close(); } catch (_) {}
            state.settings.tokenSet = true;
            state.settings.githubLogin = status.login || "";
            $("gh-wait").textContent = "";
            showGithub();
            if (settingsView && isVirtualTab(state.active)) {
              settingsView.syncFromPayload({ values: state.settings });
            }
            toast("Signed in as @" + (status.login || "GitHub"));
            window.LarkAccount?.refreshStatus?.();
            loadRepos();
          }
        } catch (err) {
          // Keep waiting. The next tick tries again.
        }
      }, 600);
    } catch (err) {
      if (popup) popup.close();
      $("gh-wait").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  }

  function renderRepoList() {
    const box = $("gh-repo-list");
    const query = ($("gh-filter").value || "").trim().toLowerCase();
    box.replaceChildren();
    const rows = githubRepos.filter((repo) => !query || repo.fullName.toLowerCase().includes(query));
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = githubRepos.length
        ? "No repository matches that filter."
        : "No repositories yet. Authorize with All repositories, then sign in again.";
      box.appendChild(empty);
      return;
    }
    rows.forEach((repo) => {
      const row = document.createElement("div");
      const selected = githubTarget && githubTarget.owner === repo.owner && githubTarget.repo === repo.name;
      row.className = "repo" + (selected ? " on" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", selected ? "true" : "false");
      row.title = repo.fullName + (repo.private ? " (private)" : "");
      row.insertAdjacentHTML("beforeend", ghSvg("repo"));
      const meta = document.createElement("div");
      meta.className = "meta";
      const name = document.createElement("div");
      name.className = "name";
      const label = document.createElement("span");
      label.textContent = repo.fullName;
      name.appendChild(label);
      if (repo.private) name.insertAdjacentHTML("beforeend", ghSvg("lock"));
      const detail = document.createElement("div");
      detail.className = "detail";
      detail.appendChild(document.createTextNode((repo.private ? "Private" : "Public") + " · " + (repo.defaultBranch || "main")));
      meta.append(name, detail);
      const clone = document.createElement("button");
      clone.type = "button";
      clone.className = "clone";
      clone.textContent = "Clone";
      clone.title = "Clone " + repo.fullName;
      clone.addEventListener("click", (event) => {
        event.stopPropagation();
        cloneRepo(repo);
      });
      row.addEventListener("click", () => {
        githubTarget = { owner: repo.owner, repo: repo.name, branch: repo.defaultBranch || "main", create: false };
        rememberGithubTarget(state.project?.id, githubTarget);
        renderGithubTarget();
        renderRepoList();
      });
      row.append(meta, clone);
      box.appendChild(row);
    });
  }

  async function loadRepos() {
    const box = $("gh-repo-list");
    box.textContent = "Loading repositories…";
    try {
      const data = await api("GET", "/api/github/repos");
      githubRepos = data.repos || [];
      renderRepoList();
    } catch (err) {
      box.textContent = err.message;
    }
  }

  async function pushProject(createNew) {
    if (!state.project) return toast("Open a project first.");
    const projectId = state.project.id;
    let target = githubTarget;
    if (createNew) {
      const repo = (state.project.id || "project").toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "project";
      const choices = await formDialog({ title: "Create GitHub repository", ok: "Create and push", fields: [
        { name: "repo", label: "Repository name", value: repo },
        { name: "description", label: "Description (optional)", value: "" },
        { name: "visibility", label: "Visibility", type: "select", value: "private", options: [["private", "Private"], ["public", "Public"]] }
      ] });
      if (!choices) return;
      target = { owner: state.settings.githubLogin || "", repo: choices.repo.trim(), description: choices.description.trim(), privateRepo: choices.visibility !== "public", branch: "main", create: true };
    }
    if (!target || !target.owner || !target.repo) return toast("Choose a repository first.");
    await flushSaves();
    $("gh-result").textContent = createNew ? "Creating and pushing…" : "Pushing…";
    $("gh-push").disabled = true;
    try {
      const started = await api("POST", "/api/github/push/start", {
        project: projectId,
        owner: target.owner,
        repo: target.repo,
        branch: target.branch || "main",
        message: $("gh-message").value.trim(),
        create: Boolean(target.create), description: target.description || "", private: target.privateRepo !== false
      });
      const cancel = $("gh-cancel-push");
      cancel.hidden = false;
      cancel.disabled = false;
      cancel.onclick = async () => {
        cancel.disabled = true;
        try {
          await api("POST", "/api/github/push/cancel", { id: started.id });
          $("gh-result").textContent = "Cancelling after the current step...";
        } catch (error) { $("gh-result").textContent = error.message; }
      };
      let result;
      do {
        await new Promise(resolve => setTimeout(resolve, 500));
        result = await api("POST", "/api/github/push/status", { id: started.id });
        if (!cancel.disabled) $("gh-result").textContent = result.stage;
      } while (result.status === "running");
      if (result.status !== "done") throw new Error(result.error || "The push did not finish.");
      const data = result.result;
      $("gh-result").textContent = "";
      const link = document.createElement("a");
      link.href = data.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Pushed " + data.files + " files";
      $("gh-result").appendChild(link);
      if (data.localNote) $("gh-result").append(document.createTextNode(" "+ data.localNote));
      const published = { owner: target.owner, repo: target.repo, branch: data.branch || target.branch || "main", create: false };
      rememberGithubTarget(projectId, published);
      if (state.project?.id === projectId) githubTarget = published;
      renderGithubTarget();
      loadRepos();
    } catch (err) {
      $("gh-result").textContent = err.message;
    } finally {
      $("gh-push").disabled = false;
      $("gh-cancel-push").hidden = true;
      $("gh-cancel-push").onclick = null;
    }
  }

  let cloneBusy = false;
  async function cloneRepo(repo, name) {
    if (cloneBusy) return;
    cloneBusy = true;
    $("gh-result").textContent = "Cloning " + repo.fullName + "…";
    try {
      const data = await api("POST", "/api/github/pull", {
        owner: repo.owner,
        repo: repo.name,
        branch: repo.defaultBranch || "main",
        name: name || ""
      });
      $("gh-result").textContent = "";
      toast("Cloned " + repo.fullName + " (" + data.files + " files)");
      // 5.0.1: a real git clone has history, so Pull, Changed files and Switch branch work.
      // Without Git installed Lark falls back to a plain download and says so.
      if (data.git === false && data.note) window.setTimeout(() => toast(data.note, 12000), 600);
      closeDrawer();
      await refreshProjects(data.id);
    } catch (err) {
      if (err.status === 409) {
        cloneBusy = false;
        return resolveCloneNameClash(repo, name || repo.name, err.message);
      }
      $("gh-result").textContent = err.message;
    } finally {
      cloneBusy = false;
    }
  }

  async function resolveCloneNameClash(repo, taken, message) {
    $("gh-result").textContent = message;
    const existing = (state.projects || []).find(p => p.id === taken.toLowerCase() || p.name === taken);
    const choice = await formDialog({
      title: "Folder already exists",
      ok: "Continue",
      note: message,
      fields: [
        { name: "action", label: "What would you like to do?", type: "select", value: existing ? "open" : "rename",
          options: (existing ? [["open", "Open the existing project"]] : []).concat([["rename", "Clone into a new folder name"]]) },
        { name: "name", label: "New folder name", value: taken + "-copy" }
      ]
    });
    if (!choice) return;
    if (choice.action === "open" && existing) {
      closeDrawer();
      return openProject(existing.id).catch(e => toast(e.message));
    }
    const next = (choice.name || "").trim();
    if (!next) { $("gh-result").textContent = "Type a folder name to clone into."; return; }
    return cloneRepo(repo, next);
  }

  function openCloneFromHome() {
    openDrawer();
    showGithub();
    setTimeout(() => (state.settings?.tokenSet ? $("gh-filter") : $("gh-oauth"))?.focus(), 200);
  }


  // ---- Local Git: Pull, Changed files, Switch branch (logic lives in the Rust lark-git helper) ----
  const gitPanel = { files: [], diff: null, side: false, busy: false };

  async function gitCall(op, extra) {
    if (!state.project) throw new Error("Open a project first.");
    return api("POST", "/api/git/" + op, Object.assign({ project: state.project.id }, extra || {}));
  }

  function gitSay(message, tone) {
    const el = $("git-result");
    if (!el) return;
    el.textContent = message || "";
    el.dataset.tone = tone || "";
  }

  async function refreshAfterGitChange() {
    // The project watcher reconciles disk changes: clean editors update, unsaved ones keep
    // their text and are flagged as changed outside Lark.
    try { if (projectWatch && projectWatch.project === state.project?.id) await reconcileProjectWatch(projectWatch); } catch (_) {}
    await Promise.allSettled([loadGitChanges(), loadGitBranches()]);
  }

  function unsavedCount() {
    return state.dirty ? state.dirty.size : 0;
  }

  async function pullProject() {
    if (!state.project) return toast("Open a project first.");
    if (gitPanel.busy) return;
    const btn = $("gh-pull");
    const unsaved = unsavedCount();
    if (unsaved && !window.confirm("You have " + unsaved + " unsaved editor tab" + (unsaved === 1 ? "" : "s") + ". Pull will keep your unsaved text open, but files that change on GitHub will be marked as changed outside Lark. Continue?")) return;
    gitPanel.busy = true;
    btn.disabled = true;
    $("gh-result").textContent = "Pulling from GitHub…";
    try {
      const r = await gitCall("pull");
      $("gh-result").textContent = r.message || (r.result ? "Pulled." : "Pull didn't finish.");
      $("gh-result").dataset.tone = r.result ? "ok" : "warn";
      if (r.code === "auth" || r.signIn) showGitSignInAgain(r.message);
      if (r.code === "updated") {
        toast(r.message);
        await refreshAfterGitChange();
      } else if (r.files && r.files.length && (r.code === "dirty" || r.code === "untracked-conflict")) {
        $("gh-result").textContent += " Files: " + r.files.slice(0, 8).join(", ") + (r.files.length > 8 ? "…" : "");
      }
    } catch (err) {
      $("gh-result").textContent = err.message;
      $("gh-result").dataset.tone = "warn";
    } finally {
      gitPanel.busy = false;
      btn.disabled = false;
    }
  }

  function showGitSignInAgain(message) {
    const box = $("gh-result");
    const again = document.createElement("button");
    again.type = "button";
    again.className = "gh-btn quiet git-signin-again";
    again.textContent = "Sign in again";
    again.title = "Your GitHub sign-in expired. Reconnect to keep pulling and pushing.";
    again.addEventListener("click", () => $("gh-oauth")?.click() || startGithubSignIn());
    box.append(" ", again);
    again.focus();
  }

  // 5.0.1: the Lark Account popover signs in through the same GitHub flow as the drawer.
  window.LarkGitHubSignIn = (opts) => {
    openDrawer();
    startGithubSignIn();
    signIn(opts || {});
  };
  window.LarkGitHubSignedOut = () => {
    if (state.settings) {
      state.settings.tokenSet = false;
      state.settings.githubLogin = "";
    }
    githubRepos = [];
    githubTarget = null;
    showGithub();
  };

  function startGithubSignIn() {
    $("gh-signed-out").hidden = false;
    $("gh-signed-in").hidden = true;
    $("gh-oauth")?.focus();
  }

  const GIT_LABEL_TONE = { Modified: "modified", New: "added", Deleted: "deleted", Renamed: "renamed", Conflict: "conflict" };

  async function loadGitChanges() {
    const list = $("git-changes-list");
    if (!list) return;
    if (!state.project) { list.textContent = ""; $("git-changes-empty").hidden = true; return; }
    try {
      const r = await gitCall("changes");
      if (!r.result) {
        list.textContent = "";
        $("git-changes-empty").hidden = false;
        $("git-changes-empty").textContent = r.message;
        $("git-commit").disabled = true;
        return;
      }
      gitPanel.files = r.files || [];
      renderGitChanges();
    } catch (err) {
      list.textContent = "";
      $("git-changes-empty").hidden = false;
      $("git-changes-empty").textContent = err.message;
    }
  }

  function renderGitChanges() {
    const list = $("git-changes-list");
    list.textContent = "";
    const files = gitPanel.files;
    $("git-changes-empty").hidden = files.length > 0;
    $("git-changes-empty").textContent = "No changes since your last commit.";
    $("git-commit").disabled = !files.some(f => f.staged);
    files.forEach((f) => {
      const li = document.createElement("li");
      li.className = "git-change";
      const tone = GIT_LABEL_TONE[f.label] || "modified";
      const badge = document.createElement("span");
      badge.className = "git-badge git-" + tone;
      badge.textContent = f.label;
      badge.title = f.label === "New" ? "New file Git hasn't committed yet" : f.label === "Renamed" ? "Renamed from " + (f.origPath || "another name") : f.label + " since your last commit";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "git-change-name";
      open.textContent = f.path;
      open.title = "Show what changed in " + f.path + (f.origPath ? " (was " + f.origPath + ")" : "");
      open.setAttribute("aria-label", f.label + ": " + f.path + ". Show diff");
      open.addEventListener("click", () => openGitDiff(f, false));
      const stage = document.createElement("input");
      stage.type = "checkbox";
      stage.className = "git-stage";
      stage.checked = Boolean(f.staged && !f.unstaged);
      stage.indeterminate = Boolean(f.staged && f.unstaged);
      stage.title = stage.checked ? "Staged: will be included in the next commit. Untick to unstage." : "Tick to stage this file for the next commit.";
      stage.setAttribute("aria-label", (stage.checked ? "Unstage " : "Stage ") + f.path);
      stage.disabled = f.label === "Conflict";
      stage.addEventListener("change", async () => {
        stage.disabled = true;
        try {
          const paths = [f.path].concat(f.origPath && !stage.checked ? [f.origPath] : []);
          const r = await gitCall(stage.checked ? "stage" : "unstage", { paths });
          if (!r.result) gitSay(r.message, "warn");
        } catch (err) { gitSay(err.message, "warn"); }
        await loadGitChanges();
      });
      li.append(stage, badge, open);
      list.appendChild(li);
    });
  }

  async function commitStaged() {
    const msg = $("git-commit-message").value.trim();
    if (!msg) { gitSay("Write a short commit message first.", "warn"); $("git-commit-message").focus(); return; }
    await flushSaves();
    try {
      const r = await gitCall("commit", { message: msg });
      gitSay(r.message, r.result ? "ok" : "warn");
      if (r.result) $("git-commit-message").value = "";
    } catch (err) { gitSay(err.message, "warn"); }
    await loadGitChanges();
  }

  async function openGitDiff(file, full) {
    const overlay = $("git-diff");
    gitPanel.diff = { file, full };
    $("git-diff-title").textContent = (file.label ? file.label + ": " : "") + file.path;
    $("git-diff-body").textContent = "Loading…";
    $("git-diff-stats").textContent = "";
    $("git-diff-full").hidden = true;
    overlay.hidden = false;
    gitPanel.returnFocus = document.activeElement;
    $("git-diff-close").focus();
    try {
      let r = await gitCall("diff", { path: file.path, staged: Boolean(file.staged && !file.unstaged), full: Boolean(full) });
      gitPanel.diffData = r;
      renderGitDiff();
    } catch (err) {
      $("git-diff-body").textContent = err.message;
    }
  }

  function renderGitDiff() {
    const r = gitPanel.diffData;
    const body = $("git-diff-body");
    body.textContent = "";
    $("git-diff-mode").textContent = gitPanel.side ? "Inline" : "Side by side";
    $("git-diff-mode").setAttribute("aria-pressed", String(gitPanel.side));
    if (!r) return;
    if (!r.result) { body.textContent = r.message; return; }
    if (r.binary) {
      const p = document.createElement("p");
      p.className = "git-empty";
      p.textContent = "Binary file, no preview.";
      body.appendChild(p);
      return;
    }
    $("git-diff-stats").textContent = "+" + (r.added || 0) + " −" + (r.removed || 0);
    $("git-diff-stats").setAttribute("aria-label", (r.added || 0) + " lines added, " + (r.removed || 0) + " lines removed");
    $("git-diff-full").hidden = !r.truncated || Boolean(r.full);
    const lines = r.lines || [];
    if (!lines.length) { body.textContent = "No line changes (only file mode or name changed)."; return; }
    const table = document.createElement("table");
    table.className = "git-diff-table" + (gitPanel.side ? " side" : "");
    // Fixed column widths (table-layout: fixed would otherwise split the columns evenly
    // because the first row is a full-width hunk header).
    const colgroup = document.createElement("colgroup");
    (gitPanel.side ? ["46px", "", "46px", ""] : ["46px", "46px", "18px", ""]).forEach((w) => {
      const col = document.createElement("col");
      if (w) col.style.width = w;
      colgroup.appendChild(col);
    });
    table.appendChild(colgroup);
    // Rows go into an explicit <tbody> (a fragment can't be appended to a table directly).
    const tbody = document.createElement("tbody");
    table.appendChild(tbody);
    const frag = document.createDocumentFragment();
    const cell = (tr, cls, text) => { const td = document.createElement("td"); td.className = cls; td.textContent = text == null ? "" : String(text); tr.appendChild(td); return td; };
    // Rows are built into `frag`, which renderProgressively() moves into the table in
    // batches, so a huge "Show full diff" never blocks the page in one go.
    if (!gitPanel.side) {
      lines.forEach((l) => {
        const tr = document.createElement("tr");
        tr.className = "dl-" + l.k;
        cell(tr, "ln", l.o); cell(tr, "ln", l.n);
        cell(tr, "mk", l.k === "add" ? "+" : l.k === "del" ? "−" : "");
        fillText(cell(tr, "tx", ""), l.t);
        frag.appendChild(tr);
      });
    } else {
      // Pair removed and added runs into rows: old on the left, new on the right.
      let i = 0;
      while (i < lines.length) {
        const l = lines[i];
        if ((l.k === "del" || l.k === "add")) {
          const dels = [], adds = [];
          while (i < lines.length && lines[i].k === "del") dels.push(lines[i++]);
          while (i < lines.length && lines[i].k === "add") adds.push(lines[i++]);
          for (let j = 0; j < Math.max(dels.length, adds.length); j++) {
            const tr = document.createElement("tr");
            const d = dels[j], a = adds[j];
            cell(tr, "ln", d?.o); fillText(cell(tr, "tx " + (d ? "dl-del" : "dl-gap"), ""), d?.t);
            cell(tr, "ln", a?.n); fillText(cell(tr, "tx " + (a ? "dl-add" : "dl-gap"), ""), a?.t);
            frag.appendChild(tr);
          }
          continue;
        }
        const tr = document.createElement("tr");
        tr.className = "dl-" + l.k;
        if (l.k === "hunk" || l.k === "meta") { const td = fillText(cell(tr, "tx", ""), l.t); td.colSpan = 4; }
        else { cell(tr, "ln", l.o); fillText(cell(tr, "tx", ""), l.t); cell(tr, "ln", l.n); fillText(cell(tr, "tx", ""), l.t); }
        frag.appendChild(tr);
        i++;
      }
    }
    body.appendChild(table);
    const note = diffTruncationNote(r, lines);
    let noteEl = null;
    if (note) {
      noteEl = document.createElement("p");
      noteEl.className = "git-empty";
      noteEl.textContent = note;
      noteEl.hidden = true;
      body.appendChild(noteEl);
    }
    renderProgressively(tbody, frag, () => { if (noteEl) noteEl.hidden = false; });
  }

  /** Accurate wording for a cut-short diff: dropped lines vs. shortened long lines. */
  function diffTruncationNote(r, lines) {
    if (!r.truncated) return "";
    const shown = lines.length;
    const dropped = r.readLimited ? 0 : Math.max(0, (r.totalLines || 0) - shown);
    const shortened = r.shortenedLines || lines.filter((l) => l.s).length;
    const parts = [];
    if (dropped > 0) parts.push("the first " + shown + " of " + r.totalLines + " lines");
    if (shortened > 0) parts.push(shortened === 1 ? "1 very long line shortened" : shortened + " very long lines shortened");
    let text = parts.length ? "Showing " + parts.join(", with ") + "." : "Part of this diff is hidden.";
    if (r.readLimited) {
      text = "This diff is very large, so only the beginning is shown here" + (shortened > 0 ? ", with 1 very long line shortened" : "") + ".";
    }
    if (!gitPanel.diff?.full) text += " Use Show full diff to see everything.";
    return text;
  }

  /** A very long line (minified file) is shown as one horizontally scrolling strip of fixed-width
      pieces. Only the pieces in view are filled in, so a 40 MB line never blocks the page. */
  const DIFF_LONG_LINE_CHARS = 4000;
  const DIFF_LONG_PIECE_CHARS = 1000;
  function fillText(td, text) {
    const t = text == null ? "" : String(text);
    if (t.length <= DIFF_LONG_LINE_CHARS) { td.textContent = t; return td; }
    const strip = document.createElement("div");
    strip.className = "git-diff-longline";
    strip.setAttribute("role", "region");
    strip.setAttribute("aria-label", "Long line, " + t.length.toLocaleString() + " characters. Scroll sideways to read it.");
    strip.tabIndex = 0;
    const pieces = [];
    for (let i = 0; i < t.length;) {
      let cut = Math.min(i + DIFF_LONG_PIECE_CHARS, t.length);
      const code = t.charCodeAt(cut - 1);
      if (cut < t.length && code >= 0xd800 && code <= 0xdbff) cut++;
      const piece = document.createElement("span");
      piece.className = "git-diff-piece";
      // Size each piece from its character count so the scrollbar is right before it's filled.
      piece.style.width = ((cut - i) * 0.602) + "em";
      piece.dataset.text = t.slice(i, cut);
      pieces.push(piece);
      strip.appendChild(piece);
      i = cut;
    }
    const fill = (piece) => {
      if (piece.dataset.text != null) { piece.textContent = piece.dataset.text; delete piece.dataset.text; }
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { fill(e.target); io.unobserve(e.target); }
    }, { root: strip, rootMargin: "0px 150% 0px 150%" });
    pieces.forEach((p) => io.observe(p));
    fill(pieces[0]);
    td.classList.add("has-longline");
    td.appendChild(strip);
    return td;
  }

  /** Move rows from `frag` into the table body a batch at a time, yielding to the browser between batches. */
  function renderProgressively(tbody, frag, done) {
    const token = (gitPanel.renderToken = (gitPanel.renderToken || 0) + 1);
    const BATCH = 300;
    const step = () => {
      if (token !== gitPanel.renderToken) return; // a newer render replaced this one
      let n = 0;
      while (frag.firstChild && n < BATCH) { tbody.appendChild(frag.firstChild); n++; }
      if (frag.firstChild) window.requestAnimationFrame(step);
      else if (done) done();
    };
    step();
  }
  function closeGitDiff() {
    $("git-diff").hidden = true;
    gitPanel.diffData = null;
    if (gitPanel.returnFocus && gitPanel.returnFocus.focus) gitPanel.returnFocus.focus();
  }

  async function loadGitBranches() {
    const sel = $("git-branch-select");
    if (!sel || !state.project) return;
    try {
      const r = await gitCall("branches");
      sel.textContent = "";
      if (!r.result) {
        $("git-branch-current").textContent = "Not a Git repository";
        sel.disabled = true; $("git-branch-new").disabled = true;
        return;
      }
      sel.disabled = false; $("git-branch-new").disabled = false;
      $("git-branch-current").textContent = r.current || "(detached)";
      const statusBranch = $("status-branch");
      if (statusBranch) { statusBranch.hidden = !r.current; statusBranch.textContent = r.current ? "⎇ " + r.current : ""; }
      const placeholder = new Option("Switch branch…", "");
      placeholder.disabled = true; placeholder.selected = true;
      sel.appendChild(placeholder);
      const local = document.createElement("optgroup"); local.label = "On this computer";
      (r.local || []).forEach(b => { const o = new Option(b.name + (b.name === r.current ? " (current)" : ""), "local:" + b.name); o.disabled = b.name === r.current; local.appendChild(o); });
      sel.appendChild(local);
      const localNames = new Set((r.local || []).map(b => b.name));
      const remotes = (r.remote || []).filter(n => !localNames.has(n.split("/").slice(1).join("/")));
      if (remotes.length) {
        const rg = document.createElement("optgroup"); rg.label = "On GitHub (remote)";
        remotes.forEach(n => rg.appendChild(new Option(n, "remote:" + n)));
        sel.appendChild(rg);
      }
    } catch (err) {
      $("git-branch-current").textContent = "Unavailable";
      sel.disabled = true; $("git-branch-new").disabled = true;
      gitSay(err.message, "warn");
    }
  }

  async function switchGitBranch(name, opts) {
    const unsaved = unsavedCount();
    if (unsaved) {
      if (!window.confirm("You have " + unsaved + " unsaved editor tab" + (unsaved === 1 ? "" : "s") + ". Save them and continue? (Lark saves first; if that leaves uncommitted changes, switching is blocked so nothing is lost.)")) { await loadGitBranches(); return; }
      await flushSaves();
    }
    try {
      const r = await gitCall("switch", Object.assign({ name }, opts || {}));
      gitSay(r.message + (r.files && r.files.length ? " Files: " + r.files.slice(0, 6).join(", ") : ""), r.result ? "ok" : "warn");
      if (r.result) { toast(r.message); await refreshAfterGitChange(); }
      else await loadGitBranches();
    } catch (err) { gitSay(err.message, "warn"); await loadGitBranches(); }
  }

  function gitBranchNameProblem(name) {
    // Mirrors lark-git's rules for instant feedback; the helper re-checks with Git.
    if (!name.trim()) return "Type a branch name.";
    if (/\s/.test(name)) return "Branch names can't contain spaces. Try dashes instead, like my-feature.";
    if (/^[-./]/.test(name)) return "Branch names can't start with -, . or /.";
    if (/[/.]$/.test(name) || /\.lock$/.test(name)) return "Branch names can't end with /, . or .lock.";
    if (/\.\.|\/\/|@\{/.test(name) || name === "HEAD" || name === "@") return "That branch name isn't allowed by Git.";
    if (/[~^:?*[\\\x00-\x1f\x7f]/.test(name)) return "Branch names can't contain ~ ^ : ? * [ or \\.";
    if (name.length > 100) return "Branch names must be 100 characters or fewer.";
    return "";
  }

  async function newGitBranch() {
    if (!state.project) return toast("Open a project first.");
    const choice = await formDialog({ title: "New branch", ok: "Create and switch", note: "Use letters, numbers, dashes and slashes, like feature/login. Your current changes come with you.", fields: [{ name: "name", label: "Branch name", value: "" }] });
    if (!choice) return;
    const name = choice.name.trim();
    const problem = gitBranchNameProblem(name);
    if (problem) { gitSay(problem, "warn"); return; }
    await switchGitBranch(name, { create: true });
  }

  function refreshGitPanel() {
    if (!$("git-local")) return;
    $("git-local").hidden = !state.project;
    if (!state.project) return;
    loadGitBranches();
    loadGitChanges();
  }

  function clampPanel(value, min, max, fallback) {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return fallback;
    // True clamp — never snap back to the default when dragging past an edge.
    return Math.round(Math.min(max, Math.max(min, n)));
  }

  function filesPanelMax() {
    const workspace = $("workspace");
    const width = workspace ? workspace.getBoundingClientRect().width : window.innerWidth;
    return Math.max(280, Math.min(720, Math.floor(width * 0.55)));
  }

  function consolePanelMax(centerH) {
    const h = Number.isFinite(centerH) ? centerH : ($("center") ? $("center").getBoundingClientRect().height : 480);
    return Math.max(160, Math.floor(h - 80));
  }

  function outlinePanelMax(filesH) {
    const h = Number.isFinite(filesH) ? filesH : ($("files") ? $("files").getBoundingClientRect().height : 420);
    // Leave room for the Explorer header + a usable file tree.
    return Math.max(88, Math.floor(h - 140));
  }

  function savePanels() {
    const outlineH = clampPanel(
      getComputedStyle(document.documentElement).getPropertyValue("--outline-h"),
      88, outlinePanelMax(), 180
    );
    if (document.getElementById("shell") && document.getElementById("shell").classList.contains("files-collapsed")) {
      // Keep the last expanded width; collapse is a class, not a stored 0 width.
      const consoleH = clampPanel(
        getComputedStyle(document.documentElement).getPropertyValue("--console-h"),
        72, consolePanelMax(), 188
      );
      let filesW = 260;
      try {
        const prev = JSON.parse(localStorage.getItem("lark-panels") || "null");
        filesW = clampPanel(prev && prev.files, 160, filesPanelMax(), 260);
      } catch (e) {}
      localStorage.setItem("lark-panels", JSON.stringify({
        files: filesW + "px",
        console: consoleH + "px",
        outline: outlineH + "px"
      }));
      return;
    }
    const filesW = clampPanel(
      getComputedStyle(document.documentElement).getPropertyValue("--files-w"),
      160, filesPanelMax(), 260
    );
    const consoleH = clampPanel(
      getComputedStyle(document.documentElement).getPropertyValue("--console-h"),
      72, consolePanelMax(), 188
    );
    localStorage.setItem("lark-panels", JSON.stringify({
      files: filesW + "px",
      console: consoleH + "px",
      outline: outlineH + "px"
    }));
  }

  function restorePanels() {
    const style = document.documentElement.style;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("lark-panels") || "null"); } catch (e) { saved = null; }
    const filesW = clampPanel(saved && saved.files, 160, filesPanelMax(), 260);
    const consoleH = clampPanel(saved && saved.console, 72, consolePanelMax(), 188);
    const outlineH = clampPanel(saved && saved.outline, 88, outlinePanelMax(), 180);
    style.setProperty("--files-w", filesW + "px");
    style.setProperty("--console-h", consoleH + "px");
    style.setProperty("--outline-h", outlineH + "px");
    // Rewrite sanitized values so a prior zoomed session cannot keep poisoning widths.
    localStorage.setItem("lark-panels", JSON.stringify({
      files: filesW + "px",
      console: consoleH + "px",
      outline: outlineH + "px"
    }));
  }

  function bindSplitters() {
    const style = document.documentElement.style;
    restorePanels();

    function drag(handle, kind, onMove) {
      if (!handle) return;
      handle.tabIndex = 0;
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", kind === "col" ? "vertical" : "horizontal");
      handle.setAttribute("aria-label", "Resize " + (handle.dataset.split || "panel"));
      function updateAria() {
        const type = handle.dataset.split;
        const size = type === "console" ? $("console").getBoundingClientRect().height : type === "outline" ? $("structure").getBoundingClientRect().height : type === "bookmarks" ? $("bookmark-panel").getBoundingClientRect().height : $("files").getBoundingClientRect().width;
        const min = type === "console" ? 72 : type === "outline" ? 88 : type === "bookmarks" ? 70 : 160;
        const max = type === "console" ? consolePanelMax() : type === "outline" ? outlinePanelMax() : type === "bookmarks" ? Math.max(70, $("files").getBoundingClientRect().height * .65) : filesPanelMax();
        handle.setAttribute("aria-valuemin", String(min)); handle.setAttribute("aria-valuemax", String(Math.round(max)));
        handle.setAttribute("aria-valuenow", String(Math.round(size))); handle.setAttribute("aria-valuetext", Math.round(size) + " pixels");
      }
      updateAria();
      handle.addEventListener("keydown", event => {
        const keys = kind === "col" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const amount = (event.shiftKey ? 40 : 10) * (event.key === keys[0] ? -1 : 1);
        const files = $("files").getBoundingClientRect();
        const start = { x: 0, y: 0, files: files.width, filesH: files.height, console: $("console").getBoundingClientRect().height,
          outline: $("structure").getBoundingClientRect().height, bookmarks: $("bookmark-panel").getBoundingClientRect().height, center: $("center").getBoundingClientRect().height };
        onMove({ clientX: amount, clientY: amount }, start);
        updateAria(); savePanels(); refreshAllEditors();
      });
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        handle.setPointerCapture(event.pointerId);
        document.body.classList.add(kind === "row" ? "dragging" : "dragging-col");
        handle.classList.add("on");
        const filesBox = $("files") ? $("files").getBoundingClientRect() : { width: 260, height: 420 };
        const start = {
          x: event.clientX,
          y: event.clientY,
          files: clampPanel(filesBox.width, 160, filesPanelMax(), 260),
          filesH: filesBox.height,
          console: clampPanel($("console").getBoundingClientRect().height, 72, consolePanelMax(), 188),
          outline: clampPanel(
            ($("structure") ? $("structure").getBoundingClientRect().height : 180),
            88, outlinePanelMax(filesBox.height), 180
          ),
          bookmarks: $("bookmark-panel").getBoundingClientRect().height,
          center: $("center").getBoundingClientRect().height,
          pointerId: event.pointerId
        };
        let raf = 0;
        let latest = null;
        const apply = () => {
          raf = 0;
          if (!latest) return;
          onMove(latest, start); updateAria();
        };
        const move = (ev) => {
          if (ev.pointerId !== start.pointerId) return;
          latest = ev;
          if (!raf) raf = requestAnimationFrame(apply);
        };
        const up = (ev) => {
          if (ev && ev.pointerId !== start.pointerId) return;
          if (raf) cancelAnimationFrame(raf);
          if (latest) onMove(latest, start);
          try { handle.releasePointerCapture(start.pointerId); } catch (e) {}
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
          handle.removeEventListener("lostpointercapture", up);
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          document.body.classList.remove("dragging", "dragging-col");
          handle.classList.remove("on");
          if (latest && handle.dataset.split === "files" && start.files + latest.clientX - start.x < 80) {
            $("shell").classList.add("files-collapsed");
          }
          if (latest && handle.dataset.split === "console" && start.console - (latest.clientY - start.y) < 36) {
            setConsoleOpen(false);
          }
          savePanels();
          refreshAllEditors();
        };
        // Capture on the handle, plus window listeners so the drag never stalls.
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
        handle.addEventListener("lostpointercapture", up);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      });
    }

    const filesSplit = document.querySelector("[data-split=files]");
    drag(filesSplit, "col", (ev, start) => {
      const next = clampPanel(start.files + (ev.clientX - start.x), 160, filesPanelMax(), 260);
      style.setProperty("--files-w", next + "px");
    });
    if (filesSplit) {
      filesSplit.addEventListener("dblclick", () => {
        style.setProperty("--files-w", "260px");
        savePanels();
        refreshAllEditors();
      });
    }

    const consoleSplit = document.querySelector("[data-split=console]");
    drag(consoleSplit, "row", (ev, start) => {
      const max = consolePanelMax(start.center);
      const next = clampPanel(start.console - (ev.clientY - start.y), 72, max, 188);
      style.setProperty("--console-h", next + "px");
    });
    if (consoleSplit) {
      consoleSplit.addEventListener("dblclick", () => {
        style.setProperty("--console-h", "188px");
        savePanels();
        refreshAllEditors();
      });
    }

    const outlineSplit = document.querySelector("[data-split=outline]");
    drag(outlineSplit, "row", (ev, start) => {
      const max = outlinePanelMax(start.filesH);
      // Drag up → taller Outline; drag down → shorter.
      const next = clampPanel(start.outline - (ev.clientY - start.y), 88, max, 180);
      style.setProperty("--outline-h", next + "px");
    });
    if (outlineSplit) {
      outlineSplit.addEventListener("dblclick", () => {
        style.setProperty("--outline-h", "180px");
        savePanels();
      });
    }
    const bookmarkSplit = document.querySelector("[data-split=bookmarks]");
    try {
      const saved = Number(localStorage.getItem("lark-bookmark-height"));
      if (saved >= 70) style.setProperty("--bookmark-h", clampPanel(saved, 70, Math.max(70, $("files").getBoundingClientRect().height * .65), 160) + "px");
    } catch (_) {}
    drag(bookmarkSplit, "row", (ev, start) => {
      const next = clampPanel(start.bookmarks - (ev.clientY - start.y), 70, Math.max(70, start.filesH * .65), 160);
      style.setProperty("--bookmark-h", next + "px");
      try { localStorage.setItem("lark-bookmark-height", String(next)); } catch (_) {}
    });
  }

  function isTyping(target) {
    if (!target) return false;
    if (target.closest && target.closest(".CodeMirror")) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  }


  function wordUnderCursor() {
    const editor = activeCm();
    const path = activePath();
    if (!editor || !path) return null;
    const file = fileByPath(path);
    if (!file) return null;
    const cur = editor.getCursor();
    return Object.assign({ path: path }, window.LarkJava.wordAt(file.content || "", cur.line + 1, cur.ch + 1));
  }

  async function goToDefinition() {
    const at = wordUnderCursor();
    if (!at || !at.word) return toast("Place the cursor on a name.");
    if (window.LarkJava.keywords.includes(at.word)) return toast("That is a Java keyword.");
    const defs = window.LarkJava.findDefinitions(state.files, at.word, at.path);
    if (!defs.length) return toast("No definition for `" + at.word + "`.");
    const def = defs[0];
    jumpTo(def.file, def.line, 1);
    toast(def.kind + " " + def.name);
  }

  async function findUsagesAtCursor() {
    const at = wordUnderCursor();
    if (!at || !at.word) return toast("Place the cursor on a name.");
    const hits = window.LarkJava.findUsages(state.files, at.word);
    if (!hits.length) return toast("No usages of `" + at.word + "`.");
    state.paletteMode = "usages";
    state.paletteItems = hits.map((h) => ({
      kind: "usage",
      label: h.file + ":" + h.line,
      path: h.file,
      line: h.line,
      column: h.column,
      meta: h.text,
      score: 1
    }));
    openPalette("usages");
    toast(hits.length + " usage" + (hits.length === 1 ? "" : "s") + " of `" + at.word + "`");
  }

  async function renameSymbol() {
    const at = wordUnderCursor();
    if (!at || !at.word) return toast("Place the cursor on a name.");
    if (window.LarkJava.keywords.includes(at.word)) return toast("Can't rename a keyword.");
    await flushSaves();
    const references = window.LarkJava.findUsages(state.files, at.word);
    if (!references.length) return toast("No references found for `" + at.word + "`.");
    const files = Array.from(new Set(references.map((hit) => hit.file)));
    const preview = references.slice(0, 6).map((hit) => hit.file + ":" + hit.line).join(" · ")
      + (references.length > 6 ? " · +" + (references.length - 6) + " more" : "");
    const values = await formDialog({
      title: "Rename `" + at.word + "`",
      ok: "Rename in project",
      note: "Preview: " + references.length + " reference" + (references.length === 1 ? "" : "s")
        + " in " + files.length + " file" + (files.length === 1 ? "" : "s") + ".\n" + preview,
      fields: [{ name: "name", label: "New name", value: at.word }]
    });
    if (!values) return;
    const next = (values.name || "").trim();
    if (!next || next === at.word) return;
    if (!/^[A-Za-z_][\w$]*$/.test(next)) return toast("That isn't a valid Java identifier.");
    if ((window.LarkJava.keywords || []).includes(next)) return toast("Can't rename to a Java keyword.");
    const changes = window.LarkJava.renameAcross(state.files, at.word, next);
    if (!changes.length) return toast("Nothing matched `" + at.word + "` outside strings/comments.");
    for (const change of changes) {
      const file = fileByPath(change.path);
      if (file) file.content = change.content;
      parsedCache.delete(change.path);
      const doc = docs.get(change.path);
      if (doc) {
        invalidateBookmarkAnchors(change.path);
        suppress = true;
        doc.setValue(change.content);
        suppress = false;
        repaintOpenBookmarks(change.path);
      }
      await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id) + "/file", {
        path: change.path,
        content: change.content
      });
      state.dirty.delete(change.path);
    }
    renderTabs();
    renderStructure();
    refreshLocalProblems();
    renderProblems();
    markErrors();
    toast("Renamed `" + at.word + "` → `" + next + "` in " + changes.length + " file" + (changes.length === 1 ? "" : "s") + ".");
  }

  function renameInFileMulti() {
    const editor = activeCm();
    const path = activePath();
    if (!editor || !path) return toast("Open a file first.");
    const at = wordUnderCursor();
    if (!at || !at.word) return toast("Place the cursor on a name.");
    const content = editor.getValue();
    const hits = window.LarkJava.findUsages([{ path: path, content: content }], at.word);
    if (!hits.length) return toast("No matches in this file.");
    const sels = hits.map((h) => ({
      anchor: { line: h.line - 1, ch: h.column - 1 },
      head: { line: h.line - 1, ch: h.column - 1 + at.word.length }
    }));
    editor.setSelections(sels, 0);
    editor.focus();
    toast(sels.length + " selections — type to rename in file.");
  }

  async function startDebug() {
    if (!state.project) return toast("Open a project first.");
    if(activePath() && window.LarkExtensions.forFile(activePath()) && !activePath().toLowerCase().endsWith(".java"))return toast("Debugging for this language is not available yet.");
    await flushSaves();
    const mainClass = $("main-class").value;
    if (!mainClass) return toast("Pick a main class.");
    showConsoleTab("debug");
    if ($("debug-bar")) $("debug-bar").hidden = false;
    if ($("dbg-status")) $("dbg-status").textContent = "Starting…";
    try {
      const data = await api("POST", "/api/debug", {
        project: state.project.id,
        mainClass: mainClass,
        args: $("args").value,
        breakpoints: collectBreakpoints(),
        overlays: collectJavaOverlays(),
        mode: smartBuildMode()
      });
      state.debug = data;
      renderDebug(data);
      pollDebug(data.id);
    } catch (err) {
      toast(err.message);
      if ($("dbg-status")) $("dbg-status").textContent = "Failed";
    }
  }

  function findJavaBySimpleName(simple) {
    if (!simple) return null;
    const name = String(simple).split("$")[0];
    return state.files.find((f) => f.path.endsWith("/" + name + ".java") || f.path === name + ".java") || null;
  }

  /** Resolve a jdb class / file token to a project .java path (package-aware). */
  function findJavaForDebug(classOrFile) {
    let raw = String(classOrFile || "").trim();
    if (!raw) return null;
    raw = raw.replace(/\.java$/i, "");
    // Strip method suffix if present: pkg.Cls.method
    if (raw.includes("(")) raw = raw.slice(0, raw.indexOf("("));
    // Outer class for Outer$Inner
    const noInner = raw.split("$")[0];
    // FQN → path
    if (noInner.includes(".")) {
      const rel = noInner.replace(/\./g, "/") + ".java";
      const byPkg = state.files.find((f) =>
        f.path === rel || f.path.endsWith("/" + rel) || f.path.replace(/\\/g, "/").endsWith(rel));
      if (byPkg) return byPkg;
    }
    const simple = noInner.includes(".") ? noInner.slice(noInner.lastIndexOf(".") + 1) : noInner;
    const byName = findJavaBySimpleName(simple);
    if (byName) return byName;
    // Last resort: parse symbols for a matching type name.
    for (let i = 0; i < state.files.length; i++) {
      const file = state.files[i];
      if (!file.path.endsWith(".java")) continue;
      try {
        const parsed = parsedFile(file);
        if ((parsed.symbols || []).some((s) =>
          s.name === simple && (s.kind === "class" || s.kind === "interface" || s.kind === "enum" || s.kind === "record"))) {
          return file;
        }
      } catch (e) { /* skip */ }
    }
    return null;
  }

  function jumpDebugLocation(className, line) {
    const file = findJavaForDebug(className);
    if (!file) {
      return toast("Couldn't find source for " + (className || "that frame") + ". Open the matching .java file in this project.");
    }
    jumpTo(file.path, line || 1, 1);
  }

  function parseDebugStack(output) {
    const frames = [];
    const text = output || "";
    // jdb: [1] pkg.Cls.method (Cls.java:12)
    const re = /\[(\d+)\]\s+([\w.$]+)\s+\(([^:)]+):(\d+)\)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      frames.push({
        depth: m[1],
        method: m[2],
        file: m[3].replace(/\.java$/i, ""),
        fqn: m[2].includes(".") ? m[2].replace(/\.[^.]+$/, "") : m[3].replace(/\.java$/i, ""),
        line: Number(m[4])
      });
      if (frames.length >= 24) break;
    }
    // Breakpoint hit: "thread=main", pkg.Cls.method(), line=12 bci=0
    const br = /,\s*([\w.$]+)\.\w+\(\),\s*line=(\d+)/g;
    while ((m = br.exec(text)) !== null) {
      frames.push({
        depth: "0",
        method: m[1],
        file: m[1].includes(".") ? m[1].slice(m[1].lastIndexOf(".") + 1) : m[1],
        fqn: m[1],
        line: Number(m[2])
      });
      if (frames.length >= 24) break;
    }
    return frames;
  }

  function renderDebug(session) {
    const dbgCtx = $("top-debug-ctx");
    if (dbgCtx) dbgCtx.hidden = !(session && !session.done);
    const pre = $("debug-out");
    if (pre) {
      const stick = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 48;
      pre.textContent = (session && session.output) || "";
      if (stick) pre.scrollTop = pre.scrollHeight;
      pre.onclick = (event) => {
        const lineEl = event.target;
        if (!lineEl || lineEl !== pre) {
          // Allow selecting text; jump when user double-clicks a stack-looking line.
        }
      };
      pre.ondblclick = () => {
        const sel = (window.getSelection() || "").toString().trim();
        const hit = sel.match(/([\w.$]+)\s*\(([^:)]+):(\d+)\)/) || sel.match(/([\w.$]+):(\d+)/);
        if (!hit) return;
        if (hit.length === 4) jumpDebugLocation(hit[2].replace(/\.java$/, ""), Number(hit[3]));
        else jumpDebugLocation(hit[1], Number(hit[2]));
      };
    }
    const locals = $("debug-locals");
    if (locals) {
      locals.replaceChildren();
      const list = (session && session.locals) || [];
      if (!list.length) {
        locals.appendChild(note("Locals appear when paused — click Locals."));
      } else {
        list.forEach((line) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "debug-local";
          btn.textContent = line;
          btn.title = "Jump to paused line";
          btn.addEventListener("click", () => {
            if (session && session.currentLine) {
              jumpDebugLocation(session.currentClass, session.currentLine);
            }
          });
          locals.appendChild(btn);
        });
      }
    }
    const stack = $("debug-stack");
    if (stack) {
      stack.replaceChildren();
      const frames = parseDebugStack((session && session.output) || "");
      if (session && session.currentClass && session.currentLine) {
        frames.unshift({
          depth: "0",
          method: session.currentClass,
          file: (session.currentClass || "").split(".").pop(),
          line: session.currentLine,
          current: true
        });
      }
      const seen = new Set();
      const unique = frames.filter((f) => {
        const key = f.file + ":" + f.line + ":" + f.method;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!unique.length) {
        stack.appendChild(note("Stack frames appear when paused."));
      } else {
        unique.forEach((frame) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "debug-frame" + (frame.current ? " active" : "");
          btn.innerHTML = "<div></div><div class=\"frame-meta\"></div>";
          btn.firstChild.textContent = frame.method;
          btn.lastChild.textContent = frame.file + ".java:" + frame.line;
          btn.addEventListener("click", () => jumpDebugLocation(frame.fqn || frame.file, frame.line));
          stack.appendChild(btn);
        });
      }
    }
    if ($("dbg-status")) {
      const phase = (session && session.phase) || "idle";
      const where = session && session.currentLine
        ? (" · " + (session.currentClass || "") + ":" + session.currentLine)
        : "";
      $("dbg-status").textContent = (phase === "paused" ? "Paused here" : phase) + where;
      $("dbg-status").dataset.phase = phase;
    }
    if ($("debug-bar")) {
      $("debug-bar").classList.toggle("paused", !!(session && session.phase === "paused"));
    }
    if (state.debugLineMark && state.debugLineMark.doc) {
      state.debugLineMark.doc.removeLineClass(state.debugLineMark.line, "background", "cm-debug-line");
      state.debugLineMark = null;
    }
    if (session && session.currentLine && session.phase === "paused") {
      let file = session.currentFile ? fileByPath(session.currentFile) : null;
      if (!file) {
        const cls = session.currentClass || "";
        const simple = cls.includes(".") ? cls.slice(cls.lastIndexOf(".") + 1) : cls;
        file = findJavaBySimpleName(simple);
      }
      if (file) {
        jumpTo(file.path, session.currentLine, 1);
        const doc = docs.get(file.path);
        if (doc) {
          const line = session.currentLine - 1;
          doc.addLineClass(line, "background", "cm-debug-line");
          state.debugLineMark = { doc: doc, line: line };
        }
      }
    }
  }

  async function pollDebug(id) {
    if (state.debugPoll) clearTimeout(state.debugPoll);
    try {
      const data = await api("GET", "/api/debug/" + encodeURIComponent(id));
      state.debug = data;
      renderDebug(data);
      if (data.done) {
        if ($("dbg-status")) $("dbg-status").textContent = "Done";
        return;
      }
      state.debugPoll = setTimeout(() => pollDebug(id), 250);
    } catch (err) {
      toast(err.message);
    }
  }

  async function debugCommand(cmd) {
    if (!state.debug || !state.debug.id) return toast("Start the debugger first.");
    try {
      const data = await api("POST", "/api/debug/" + encodeURIComponent(state.debug.id) + "/command", { command: cmd });
      state.debug = data;
      renderDebug(data);
    } catch (err) {
      toast(err.message);
    }
  }

  async function stopDebug() {
    if (!state.debug || !state.debug.id) return;
    try {
      await api("POST", "/api/debug/" + encodeURIComponent(state.debug.id) + "/stop", {});
    } catch (_) {}
    if (state.debugPoll) clearTimeout(state.debugPoll);
    state.debug.done = true;
    state.debug.phase = "done";
    renderDebug(state.debug);
    if ($("dbg-status")) $("dbg-status").textContent = "Stopped";
  }

  async function refreshTests() {
    if (!state.project) {
      if ($("tests-list")) $("tests-list").replaceChildren(note("Open a project first."));
      return;
    }
    const data = await api("GET", "/api/tests/discover?project=" + encodeURIComponent(state.project.id));
    state.discoveredTests = data.tests || [];
    renderTestsList();
  }

  function renderTestsList() {
    const box = $("tests-list");
    if (!box) return;
    box.replaceChildren();
    if (!state.discoveredTests.length) {
      box.appendChild(note("No @Test methods found. Add JUnit 5 tests (downloaded automatically on first run)."));
      return;
    }
    state.discoveredTests.forEach((t) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "test-row";
      row.innerHTML = "";
      const label = document.createElement("span");
      label.textContent = t.className + "#" + t.method;
      const meta = document.createElement("span");
      meta.className = "test-meta";
      meta.textContent = t.file || "";
      row.append(label, meta);
      row.addEventListener("click", () => runTests(t.className, t.method).catch((e) => toast(e.message)));
      box.appendChild(row);
    });
  }

  async function runTests(className, method) {
    if (!state.project) return toast("Open a project first.");
    await flushSaves();
    showConsoleTab("tests");
    if ($("tests-out")) $("tests-out").textContent = "Starting tests…\n";
    const data = await api("POST", "/api/tests", {
      project: state.project.id,
      className: className || "",
      method: method || ""
    });
    state.testJob = data;
    pollTests(data.id);
  }

  async function pollTests(id) {
    if (state.testPoll) clearTimeout(state.testPoll);
    try {
      const data = await api("GET", "/api/tests/" + encodeURIComponent(id));
      state.testJob = data;
      if ($("tests-out")) $("tests-out").textContent = data.output || "";
      if (!data.done) state.testPoll = setTimeout(() => pollTests(id), 300);
    } catch (err) {
      toast(err.message);
    }
  }

  function renderRunConfigMenu() {
    const box = $("run-config-list");
    if (!box) return;
    box.replaceChildren();
    const configs = state.runConfigs || [];
    if (!configs.length) {
      const empty = document.createElement("p");
      empty.className = "path-note";
      empty.textContent = "No saved configs yet.";
      box.appendChild(empty);
      return;
    }
    configs.forEach((cfg) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const main = cfg.mainClass || "(main)";
      const args = cfg.args ? " · " + cfg.args : "";
      btn.title = (cfg.name || "Run") + " — " + main + args;
      btn.style.flexDirection = "column";
      btn.style.alignItems = "flex-start";
      btn.style.gap = "2px";
      const name = document.createElement("strong");
      name.textContent = cfg.name || "Run";
      const meta = document.createElement("span");
      meta.className = "path-note";
      meta.textContent = main + args;
      btn.appendChild(name);
      btn.appendChild(meta);
      btn.addEventListener("click", () => {
        closePopovers();
        applyRunConfig(cfg);
      });
      box.appendChild(btn);
    });
  }

  function applyRunConfig(cfg) {
    if (!cfg) return;
    if (cfg.mainClass && $("main-class")) {
      const select = $("main-class");
      if (![...select.options].some((o) => o.value === cfg.mainClass)) {
        const opt = document.createElement("option");
        opt.value = cfg.mainClass;
        opt.textContent = cfg.mainClass;
        select.appendChild(opt);
      }
      select.value = cfg.mainClass;
      if (state.project) {
        state.project.mainClass = cfg.mainClass;
        api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { mainClass: cfg.mainClass }).catch(() => {});
      }
    }
    if ($("args")) $("args").value = cfg.args || "";
    toast("Config: " + (cfg.name || "Run"));
  }

  async function saveRunConfig() {
    if (!state.project) return;
    const values = await formDialog({
      title: "Save run configuration",
      ok: "Save",
      fields: [
        { name: "name", label: "Name", value: ($("main-class").value || "Run").split(".").pop() },
        { name: "mainClass", label: "Main class", value: $("main-class").value || "" },
        { name: "args", label: "Arguments", value: $("args").value || "" }
      ]
    });
    if (!values) return;
    const cfg = {
      name: (values.name || "Run").trim(),
      mainClass: (values.mainClass || "").trim(),
      args: values.args || ""
    };
    state.runConfigs = (state.runConfigs || []).filter((c) => c.name !== cfg.name).concat([cfg]).slice(0, 20);
    await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { runConfigs: state.runConfigs });
    renderRunConfigMenu();
    toast("Saved config `" + cfg.name + "`.");
  }

  async function manageRunConfigs() {
    if (!state.project) return;
    const configs = state.runConfigs || [];
    if (!configs.length) return toast("No configs to manage.");
    const values = await formDialog({
      title: "Delete a run configuration",
      ok: "Delete",
      fields: [{
        name: "which",
        label: "Config",
        type: "select",
        value: configs[0].name,
        options: configs.map((c) => c.name)
      }]
    });
    if (!values) return;
    state.runConfigs = configs.filter((c) => c.name !== values.which);
    await api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { runConfigs: state.runConfigs });
    renderRunConfigMenu();
    toast("Deleted `" + values.which + "`.");
  }


  function setupToolbarOverflow() {
    const details = $("toolbar-more");
    const overflow = $("toolbar-overflow");
    if (!details || !overflow) return;
    const breakpoint = window.matchMedia("(max-width: 1080px)");
    const actions = ["java-assist", "extras", "layout-btn", "settings"].map((id) => $(id)).filter(Boolean).map((button) => {
      const placeholder = document.createComment("toolbar:" + button.id);
      button.before(placeholder);
      return { button, placeholder };
    });
    function update() {
      const focused = document.activeElement;
      details.open = false;
      closePopovers();
      actions.forEach(({ button, placeholder }) => {
        if (breakpoint.matches) overflow.append(button);
        else placeholder.after(button);
      });
      details.hidden = !breakpoint.matches;
      if (actions.some(({ button }) => button === focused)) {
        (breakpoint.matches ? details.querySelector("summary") : focused).focus();
      }
    }
    document.addEventListener("pointerdown", event => {
      if (!details.contains(event.target) && !event.target.closest(".popover")) details.open = false;
    });
    details.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closePopovers();
      details.open = false;
      details.querySelector("summary").focus();
    });
    overflow.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button && !button.disabled && !button.hasAttribute("data-pop")) details.open = false;
    });
    breakpoint.addEventListener("change", update);
    update();
  }

  async function exportCodeImage() {
    const editor = activeCm();
    if (!editor || !activePath()) return toast("Open a file first.");
    const options = await formDialog({
      title: "Export code image", ok: "Export",
      fields: [{ name: "scope", label: "Capture", type: "select", value: "full", options: [
        ["visible", "Visible Code"], ["full", "Full Code"], ["selected", "Selected Code"]
      ] }]
    });
    if (!options) return;
    if (options.scope === "selected" && !editor.somethingSelected()) return toast("Select code first.");
    await document.fonts.ready;
    const wrap = editor.getWrapperElement();
    const style = getComputedStyle(wrap);
    const probe = document.createElement("span");
    wrap.append(probe);
    const colors = new Map();
    const escape = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"}[c]));
    const lineHeight = Math.ceil(editor.defaultTextHeight());
    const fontSize = parseFloat(style.fontSize);
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
    const lineCount = editor.lineCount();
    const scroll = editor.getScrollInfo();
    const selectionStart = options.scope === "selected" ? editor.getCursor("from") : null;
    const selectionEnd = options.scope === "selected" ? editor.getCursor("to") : null;
    const firstLine = selectionStart ? selectionStart.line : options.scope === "visible" ? Math.max(0, editor.lineAtHeight(scroll.top, "local")) : 0;
    const lastLine = selectionEnd ? selectionEnd.line - (selectionEnd.ch === 0 && selectionEnd.line > selectionStart.line ? 1 : 0) : options.scope === "visible" ? Math.min(lineCount - 1, editor.lineAtHeight(scroll.top + scroll.clientHeight, "local")) : lineCount - 1;
    const capturedLines = lastLine - firstLine + 1;
    if (capturedLines > 10000) { probe.remove(); return toast("This image is too large. Select fewer lines and try again."); }
    const path = activePath();
    const fileName = path.split(/[\\/]/).pop();
    const outerPadding = 24;
    const headerHeight = 42;
    const lineNumberFontSize = Math.max(10, Math.round(fontSize * 0.92));
    const digitWidth = measure.measureText("0").width;
    const gutterWidth = Math.ceil(Math.max(44, String(lineCount).length * digitWidth + 30));
    const codeStart = outerPadding + gutterWidth + 16;
    let width = 0;
    let characters = 0;
    const rows = [];
    try {
      for (let line = firstLine; line <= lastLine; line++) {
        characters += editor.getLine(line).length;
        if (characters > 1000000) return toast("This image is too large. Select less code and try again.");
        let column = 0;
        let plain = "";
        const spans = editor.getLineTokens(line, true).map(token => {
          const start = selectionStart && line === firstLine ? selectionStart.ch : 0;
          const end = selectionEnd && line === selectionEnd.line ? selectionEnd.ch : Infinity;
          const tokenStart = token.start == null ? 0 : token.start;
          const fragment = token.string.slice(Math.max(0, start - tokenStart), Math.max(0, end - tokenStart));
          const text = fragment.replace(/\t|[^\t]/g, ch => {
            if (ch !== "\t") { column++; return ch; }
            const count = editor.getOption("tabSize") - column % editor.getOption("tabSize");
            column += count; return " ".repeat(count);
          });
          plain += text;
          const type = token.type || "";
          if (!colors.has(type)) {
            probe.className = type.split(/\s+/).filter(Boolean).map(t => "cm-" + t).join(" ");
            colors.set(type, getComputedStyle(probe).color);
          }
          return '<tspan fill="' + escape(colors.get(type)) + '">' + escape(text) + '</tspan>';
        }).join("");
        width = Math.max(width, measure.measureText(plain).width);
        const baseline = outerPadding + headerHeight + fontSize + (line - firstLine) * lineHeight;
        rows.push('<text class="line-number" x="' + (outerPadding + gutterWidth - 10) + '" y="' + baseline + '">' + (line + 1) + '</text>');
        rows.push('<text clip-path="url(#code-clip)" x="' + (codeStart - (options.scope === "visible" ? scroll.left : 0)) + '" y="' + baseline + '">' + spans + '</text>');
      }
    } finally { probe.remove(); }
    const visibleWidth = Math.max(1, scroll.clientWidth - gutterWidth);
    const imageWidth = Math.ceil(Math.max((options.scope === "visible" ? visibleWidth : width) + codeStart + outerPadding + 24, 420));
    const imageHeight = Math.ceil(outerPadding * 2 + headerHeight + capturedLines * lineHeight);
    if (imageWidth > 30000 || imageHeight > 30000 || imageWidth * imageHeight > 150000000) return toast("This image is too large. Select fewer lines and try again.");
    const background = style.backgroundColor;
    const foreground = style.color;
    const divider = getComputedStyle(wrap.querySelector(".CodeMirror-gutters") || wrap).borderRightColor;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + imageWidth + '" height="' + imageHeight + '" viewBox="0 0 ' + imageWidth + ' ' + imageHeight + '">' +
      '<defs><clipPath id="code-clip"><rect x="' + codeStart + '" y="0" width="' + (imageWidth - codeStart - outerPadding) + '" height="' + imageHeight + '"/></clipPath></defs>' +
      '<rect width="100%" height="100%" fill="' + escape(background) + '"/>' +
      '<rect x="' + outerPadding + '" y="' + outerPadding + '" width="' + (imageWidth - outerPadding * 2) + '" height="' + (imageHeight - outerPadding * 2) + '" rx="6" fill="' + escape(background) + '" stroke="' + escape(divider) + '"/>' +
      '<path d="M ' + outerPadding + ' ' + (outerPadding + headerHeight) + ' H ' + (imageWidth - outerPadding) + ' M ' + (outerPadding + gutterWidth) + ' ' + (outerPadding + headerHeight) + ' V ' + (imageHeight - outerPadding) + '" stroke="' + escape(divider) + '"/>' +
      '<circle cx="' + (outerPadding + 16) + '" cy="' + (outerPadding + headerHeight / 2) + '" r="5" fill="' + escape(foreground) + '" opacity=".55"/>' +
      '<text x="' + (outerPadding + 30) + '" y="' + (outerPadding + 27) + '" fill="' + escape(foreground) + '" font-family="' + escape(style.fontFamily) + '" font-size="' + Math.max(12, fontSize * .9) + '">' + escape(fileName) + '</text>' +
      '<g xml:space="preserve" font-family="' + escape(style.fontFamily) + '" font-size="' + fontSize + '">' + rows.join("") + '</g>' +
      '<style>.line-number{fill:' + escape(foreground) + ';font-size:' + lineNumberFontSize + 'px;opacity:.58;text-anchor:end}</style></svg>';
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName + ".svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Code image exported as SVG.");
  }

  function setupToolbarResize() {
    const top = $("top");
    const handle = $("top-resize");
    if (!top || !handle) return;
    let saved = 0;
    try { saved = Number(localStorage.getItem("lark-toolbar-height") || 0); } catch (e) {}
    if (saved >= 44 && saved <= 132) top.style.minHeight = saved + "px";
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = top.getBoundingClientRect().height;
      handle.setPointerCapture(event.pointerId);
      const move = (nextEvent) => {
        const height = Math.min(132, Math.max(44, Math.round(startHeight + nextEvent.clientY - startY)));
        top.style.minHeight = height + "px";
      };
      const done = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", done);
        handle.removeEventListener("pointercancel", done);
        try { localStorage.setItem("lark-toolbar-height", String(Math.round(top.getBoundingClientRect().height))); } catch (e) {}
        refreshAllEditors();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", done);
      handle.addEventListener("pointercancel", done);
    });
    handle.addEventListener("dblclick", () => {
      top.style.removeProperty("min-height");
      try { localStorage.removeItem("lark-toolbar-height"); } catch (e) {}
    });
  }

  function bind() {
    const setOutlineHidden = hidden => {
      if (workspaceCtrl) {
        workspaceCtrl.setActivity(hidden ? "explorer" : "outline", false);
        return;
      }
      $("structure").hidden = hidden;
      $("outline-show").hidden = !hidden;
      try { localStorage.setItem("lark-outline-hidden", hidden ? "1" : "0"); } catch (_) {}
    };
    try { if (!window.LarkWorkspace) setOutlineHidden(localStorage.getItem("lark-outline-hidden") === "1"); } catch (_) {}
    $("outline-hide").addEventListener("click", () => setOutlineHidden(true));
    $("outline-show").addEventListener("click", () => setOutlineHidden(false));
    $("bookmark-previous")?.addEventListener("click", () => cycleBookmark(-1));
    $("bookmark-next")?.addEventListener("click", () => cycleBookmark(1));
    try { $("bookmark-scope").value = localStorage.getItem("lark-bookmark-scope") === "project" ? "project" : "file"; } catch (_) {}
    $("bookmark-scope")?.addEventListener("change", event => { try { localStorage.setItem("lark-bookmark-scope", event.target.value); } catch (_) {} });
    document.addEventListener("pointerdown", event => {
      if ($("bookmark-context") && !event.target.closest("#bookmark-context, .bookmark-marker")) $("bookmark-context").hidden = true;
    });
    document.addEventListener("keydown", event => { if (event.key === "Escape" && $("bookmark-context")) $("bookmark-context").hidden = true; });
    [["bookmark-collapse", "bookmark-panel", "bookmark-content", "Bookmarks"], ["outline-collapse", "structure", "structure-list", "Outline"]].forEach(([buttonId, panelId, contentId, label]) => {
      const button = $(buttonId), panel = $(panelId), content = $(contentId);
      if (!button || !panel || !content) return;
      const setCollapsed = collapsed => {
        panel.classList.toggle("is-collapsed", collapsed);
        content.hidden = collapsed;
        button.setAttribute("aria-expanded", String(!collapsed));
        button.title = (collapsed ? "Expand " : "Collapse ") + label;
        button.textContent = collapsed ? "▸" : "▾";
      };
      try { setCollapsed(localStorage.getItem("lark-tray-collapsed:" + panelId) === "1"); } catch (_) { setCollapsed(false); }
      button.addEventListener("click", () => {
        const collapsed = !panel.classList.contains("is-collapsed");
        setCollapsed(collapsed);
        try { localStorage.setItem("lark-tray-collapsed:" + panelId, collapsed ? "1" : "0"); } catch (_) {}
      });
    });
    $("bookmark-toggle")?.addEventListener("click", () => toggleBookmark(activeCm(), activePath()));
    $("bookmark-search")?.addEventListener("input", renderBookmarks);
    $("bookmark-group-filter")?.addEventListener("change", renderBookmarks);
    $("bookmark-groups")?.addEventListener("click", () => manageBookmarkGroups().catch(error => toast(error.message)));
    $("code-image").addEventListener("click", () => exportCodeImage().catch(err => toast(err.message)));
    setupToolbarOverflow();
    setupToolbarResize();
    $("run").addEventListener("click", () => {
      if ($("run").textContent.includes("Stop") && state.job && !state.job.done) {
        api("POST", "/api/run/" + state.job.id + "/stop", {}).catch((err) => toast(err.message));
        return;
      }
      // Scratch has its own Run / output pane — keep the main console for project runs.
      run().catch((err) => toast(err.message));
    });
    if ($("top-dbg-continue")) $("top-dbg-continue").addEventListener("click", () => debugCommand("cont").catch((e) => toast(e.message)));
    if ($("top-dbg-next")) $("top-dbg-next").addEventListener("click", () => debugCommand("next").catch((e) => toast(e.message)));
    if ($("top-dbg-step")) $("top-dbg-step").addEventListener("click", () => debugCommand("step").catch((e) => toast(e.message)));
    if ($("top-dbg-stop")) $("top-dbg-stop").addEventListener("click", () => stopDebug().catch((e) => toast(e.message)));
    if ($("scratch")) $("scratch").addEventListener("click", () => toggleScratch());
    if ($("scratch-run")) $("scratch-run").addEventListener("click", () => runScratch().catch((err) => toast(err.message)));
    if ($("scratch-detach")) $("scratch-detach").addEventListener("click", detachScratch);
    if ($("scratch-copy")) $("scratch-copy").addEventListener("click", () => copyScratchAll());
    if ($("scratch-close")) $("scratch-close").addEventListener("click", () => closeScratch());
    if ($("scratch-out-clear")) {
      $("scratch-out-clear").addEventListener("click", () => renderScratchOut(""));
    }
    if ($("scratch-send")) {
      $("scratch-send").addEventListener("click", () => sendScratchInput().catch((err) => toast(err.message)));
    }
    if ($("scratch-input")) {
      $("scratch-input").addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          sendScratchInput().catch((err) => toast(err.message));
        }
      });
    }
    if ($("scratch-more")) {
      $("scratch-more").addEventListener("click", (event) => {
        event.stopPropagation();
        toggleScratchMenu();
      });
    }
    if ($("scratch-menu")) {
      $("scratch-menu").addEventListener("click", (event) => {
        const act = event.target && event.target.dataset && event.target.dataset.scratchAct;
        if (!act) return;
        scratchMenuAction(act).catch((err) => toast(err.message));
      });
    }
    document.addEventListener("click", (event) => {
      const menu = $("scratch-menu");
      if (!menu || menu.hidden) return;
      if (event.target.closest("#scratch-menu, #scratch-more")) return;
      closeScratchMenu();
    });
    bindScratchDrag();
    bindScratchResize();
    bindExtras();
    if ($("debug")) $("debug").addEventListener("click", () => startDebug().catch((err) => toast(err.message)));
    if ($("split-editor")) $("split-editor").addEventListener("click", () => toggleSplit());
    if ($("close-split")) $("close-split").addEventListener("click", () => closeSplit());
    bindEditorSplitBar();
    updateSplitButton();
    // Never boot into a leftover split layout.
    setSplit(false, "a");
    if ($("run-config")) $("run-config").addEventListener("click", (event) => {
      renderRunConfigMenu();
      togglePopover(event.currentTarget);
    });
    if ($("beautify")) $("beautify").addEventListener("click", () => beautifyActiveFile());
    if ($("project-search")) $("project-search").addEventListener("click", () => openProjectSearch());
    if ($("search-close")) $("search-close").addEventListener("click", () => closeProjectSearch());
    if ($("search-input")) {
      $("search-input").addEventListener("input", () => runProjectSearch($("search-input").value));
      $("search-input").addEventListener("keydown", (event) => {
        const hits = state.searchHits || [];
        if (event.key === "Escape") {
          event.preventDefault();
          closeProjectSearch();
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          state.searchIndex = Math.min(hits.length - 1, (state.searchIndex || 0) + 1);
          runProjectSearch($("search-input").value);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          state.searchIndex = Math.max(0, (state.searchIndex || 0) - 1);
          runProjectSearch($("search-input").value);
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          const hit = hits[state.searchIndex || 0];
          if (hit) {
            closeProjectSearch();
            jumpTo(hit.file, hit.line, 1);
          }
        }
      });
    }
    if ($("search-panel")) {
      $("search-panel").addEventListener("click", (event) => {
        if (event.target === $("search-panel")) closeProjectSearch();
      });
    }
    if ($("brand-home")) {
      $("brand-home").addEventListener("click", () => {
        closePopovers();
        try { localStorage.removeItem("lark-skip-welcome"); } catch (e) {}
        showWelcome();
      });
    }
    if ($("tray-new")) {
      $("tray-new").addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const open = $("context") && !$("context").hidden
          && $("tray-new").getAttribute("aria-expanded") === "true";
        if (open) {
          closePopovers();
          $("tray-new").setAttribute("aria-expanded", "false");
        } else {
          openTrayNewMenu($("tray-new"));
        }
      });
    }
    if ($("empty-new")) {
      $("empty-new").addEventListener("click", () => createClass().catch((err) => toast(err.message)));
    }
    $("files-toggle").addEventListener("click", toggleFiles);
    if ($("project")) {
      $("project").addEventListener("click", () => {
        if (projectOverlayOpen()) closeProjectOverlay();
        else openProjectOverlay();
      });
    }
    if ($("project-overlay-close")) {
      $("project-overlay-close").addEventListener("click", () => closeProjectOverlay());
    }
    if ($("project-overlay-new")) {
      $("project-overlay-new").addEventListener("click", () => {
        closeProjectOverlay();
        newProject().catch((err) => toast(err.message));
      });
    }
    if ($("project-overlay")) {
      $("project-overlay").addEventListener("click", (event) => {
        if (event.target === $("project-overlay")) closeProjectOverlay();
      });
    }
    $("main-class").addEventListener("change", () => {
      if (!state.project) return;
      state.project.mainClass = $("main-class").value;
      api("PUT", "/api/projects/" + encodeURIComponent(state.project.id), { mainClass: state.project.mainClass })
        .catch((err) => toast(err.message));
    });
    $("project-menu").addEventListener("click", (event) => togglePopover(event.currentTarget));
    if ($("java-assist")) $("java-assist").addEventListener("click", (event) => togglePopover(event.currentTarget));
    if ($("extras")) $("extras").addEventListener("click", (event) => togglePopover(event.currentTarget));
    if ($("theme")) {
      $("theme").addEventListener("click", () => {
        if (themeOverlayOpen()) closeThemeOverlay(false);
        else openThemeOverlay();
      });
    }
    if ($("status-theme-pill")) {
      $("status-theme-pill").addEventListener("click", () => {
        if (themeOverlayOpen()) closeThemeOverlay(false);
        else openThemeOverlay();
      });
    }
    if ($("theme-overlay-close")) {
      $("theme-overlay-close").addEventListener("click", () => closeThemeOverlay(false));
    }
    if ($("theme-prev")) $("theme-prev").addEventListener("click", () => cycleTheme(-1));
    if ($("theme-next")) $("theme-next").addEventListener("click", () => cycleTheme(1));
    if ($("theme-overlay")) {
      $("theme-overlay").addEventListener("click", (event) => {
        if (event.target === $("theme-overlay")) closeThemeOverlay(false);
      });
    }
    if ($("console-mode-simple")) {
      $("console-mode-simple").addEventListener("click", () => {
        consoleOutputModeOverride = "simple";
        syncConsoleOutputMode();
      });
    }
    if ($("console-mode-raw")) {
      $("console-mode-raw").addEventListener("click", () => {
        consoleOutputModeOverride = "raw";
        syncConsoleOutputMode();
      });
    }
    if (window.matchMedia) {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      mql.addEventListener("change", () => {
        if (activeThemeState().themeSync === "system") {
          applyTheme(null, false, activeThemeState());
        }
      });
    }
    bindThemeFilters();
    bindEditorContextMenu();
    window.addEventListener("beforeunload", () => {
      const payload = recoveryPayload();
      if (!payload || !payload.files.length) return;
      try {
        fetch("/api/recovery", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Lark": "1" },
          body: JSON.stringify(payload),
          keepalive: true
        });
      } catch (e) { /* ignore */ }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushRecovery(false).catch(() => {});
    });
    if ($("help")) $("help").addEventListener("click", (event) => togglePopover(event.currentTarget));
    ["files", "outline", "console", "assist"].forEach((name) => {
      let value = 100;
      try { value = localStorage.getItem("lark-panel-scale-" + name) || 100; } catch (e) {}
      applyPanelScale(name, value);
    });
    window.addEventListener("resize", () => {
      const open = document.querySelector(".popover:not([hidden])");
      if (!open) return;
      const btn = document.querySelector('[data-pop="' + open.id + '"]');
      if (btn) placePopover(open, btn);
    });
    initQuickFixHost();
    if ($("update-later")) $("update-later").addEventListener("click", () => hideUpdateBanner());
    if ($("update-skip")) $("update-skip").addEventListener("click", () => skipUpdate().catch((err) => toast(err.message)));
    if ($("update-now")) $("update-now").addEventListener("click", () => installUpdate().catch((err) => toast(err.message)));
    if ($("update-restart")) $("update-restart").addEventListener("click", () => restartAfterUpdate().catch((err) => toast(err.message)));
    if ($("update-modal-later")) $("update-modal-later").addEventListener("click", () => {
      hideUpdateBanner();
      const ed = (state.settings && state.settings.edition) || "";
      toast("You'll be prompted again next time you open " + productName(ed) + ".");
    });
    if ($("update-modal-now")) $("update-modal-now").addEventListener("click", () => installUpdate().catch((err) => toast(err.message)));
    if ($("update-modal-restart")) $("update-modal-restart").addEventListener("click", () => restartAfterUpdate().catch((err) => toast(err.message)));
    $("menu-project").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-act]");
      const act = btn && btn.dataset.act;
      if (!act) return;
      closePopovers();
      const action = {
        "new-project": newProject,
        "import-file": () => { if (!state.project) return toast("Open a project first."); $("import-file").click(); },
        "import-folder": () => $("import-folder").click(),
        "import-zip": () => $("import-zip").click(),
        download: downloadZip,
        "open-project-folder": async () => {
          if (!state.project) return toast("Open a project first.");
          await api("POST", "/api/project/reveal", { project: state.project.id });
        },
        "reveal-current-file": async () => {
          if (!state.project || !activePath()) return toast("Open a saved file first.");
          await api("POST", "/api/project/reveal", { project: state.project.id, file: activePath() });
        },
        "copy-path": async () => {
          if (!state.project) return;
          await navigator.clipboard.writeText(state.project.path);
          toast("Copied " + state.project.path);
        },
        "show-welcome": () => { showWelcome(); },
        "delete-project": deleteProject,
        "sb-build": () => runSmartBuild({ clean: false, compileOnly: true }),
        "sb-clean": () => runSmartBuild({ clean: true, compileOnly: true }),
        "sb-verify": openVerifyModal,
        "sb-export": openExportStandardModal,
        "sb-toggle-mode": toggleBuildMode
      }[act];
      if (action) Promise.resolve(action()).catch((err) => toast(err.message));
    });
    if ($("sb-mode-pill")) $("sb-mode-pill").addEventListener("click", () => toggleBuildMode().catch((e) => toast(e.message)));
    if ($("sb-notice-dismiss")) $("sb-notice-dismiss").addEventListener("click", hideSmartBuildNotice);
    if ($("sb-run-last-good")) $("sb-run-last-good").addEventListener("click", () => runSmartBuild({ useLastGood: true }).catch((e) => toast(e.message)));
    if ($("sb-verify-quick")) $("sb-verify-quick").addEventListener("click", () => openVerifyModal().catch((e) => toast(e.message)));
    if ($("sb-export-quick")) $("sb-export-quick").addEventListener("click", () => openExportStandardModal().catch((e) => toast(e.message)));
    if ($("sb-modal-close")) $("sb-modal-close").addEventListener("click", closeSmartBuildModal);
    if ($("sb-modal-done")) $("sb-modal-done").addEventListener("click", closeSmartBuildModal);
    if ($("sb-modal")) $("sb-modal").addEventListener("click", (e) => { if (e.target === $("sb-modal")) closeSmartBuildModal(); });
    if ($("menu-assist")) {
      $("menu-assist").addEventListener("click", (event) => {
        const tab = event.target.closest("[data-assist-tab]");
        if (tab) {
          setAssistTab(tab.dataset.assistTab);
          placePopover($("menu-assist"), $("java-assist"));
          return;
        }
        if (event.target.closest(".assist-block")) return;
        const btn = event.target.closest("[data-assist]");
        const act = btn && btn.dataset.assist;
        if (!act) return;
        closePopovers();
        if (act === "open-blocks-library") {
          openBlocksLibrary();
          return;
        }
        runAssist(act).catch((err) => toast(err.message));
      });
    }
    if ($("menu-run-config")) {
      $("menu-run-config").addEventListener("click", (event) => {
        const btn = event.target.closest("[data-run-cfg]");
        const act = btn && btn.dataset.runCfg;
        if (!act) return;
        closePopovers();
        if (act === "save") saveRunConfig().catch((e) => toast(e.message));
        else if (act === "manage") manageRunConfigs().catch((e) => toast(e.message));
      });
    }
    // External files are copied into the open project; never overwrite existing files.
    const fileDropHint = document.createElement("div");
    fileDropHint.className = "external-file-drop-hint";
    fileDropHint.textContent = "Drop files here";
    fileDropHint.hidden = true;
    fileDropHint.setAttribute("aria-hidden", "true");
    document.body.appendChild(fileDropHint);
    const hideFileDropHint = () => { fileDropHint.hidden = true; };
    document.addEventListener("dragover", (event) => {
      if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes("Files")) return;
      event.preventDefault();
      const tree = $("tree");
      if (!tree) return hideFileDropHint();
      const rect = tree.getBoundingClientRect();
      if (!rect.width || !rect.height) return hideFileDropHint();
      Object.assign(fileDropHint.style, { left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px" });
      fileDropHint.hidden = false;
    });
    document.addEventListener("dragleave", (event) => {
      if (!event.relatedTarget) hideFileDropHint();
    });
    document.addEventListener("dragend", hideFileDropHint);
    window.addEventListener("blur", hideFileDropHint);
    document.addEventListener("drop", async (event) => {
      hideFileDropHint();
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        if (!state.project || !$("welcome").hidden) {
          const imported = [];
          for (const file of files) {
            if (file.size > 20000000) throw new Error(file.name + " exceeds the 20 MB limit.");
            const content = await file.text();
            if (content.includes("\0")) throw new Error(file.name + " is not a text file.");
            imported.push({path:file.name,content});
          }
          await flushSaves();
          const data = await api("POST", "/api/import", {name:files[0].name,files:imported});
          await refreshProjects(data.id);
          toast("Files copied to " + state.project.path);
          return;
        }
        for (const file of files) {
          if (fileByPath(file.name)) { toast(file.name + " already exists; it was not overwritten."); continue; }
          if (file.size > 20000000) { toast(file.name + " exceeds the 20 MB limit."); continue; }
          const content = await file.text();
          if (content.includes("\0")) { toast(file.name + " is not a text file."); continue; }
          await writeNewFile(file.name, content);
        }
      } catch (err) { toast(err.message); }
    }, true);
    document.querySelectorAll("[data-welcome]").forEach((button) => {
      button.addEventListener("click", () => {
        const act = button.dataset.welcome;
        if (act === "new-project") newProject().catch((err) => toast(err.message));
        else if (act === "open-file") openSingleFile().catch((err) => toast(err.message));
        else if (act === "import-folder") openExistingFolder().catch((err) => toast(err.message));
        else if (act === "import-zip") $("import-zip").click();
        else if (act === "github") $("github").click();
      });
    });
    // Theme tiles are bound inside renderThemeGrid (overlay stays open on apply).
    $("import-file").addEventListener("change", async (event) => {
      const files = [...event.target.files];
      event.target.value = "";
      if (!files.length) return;
      if (!state.project) return toast("Open a project first.");
      const projectId = state.project.id;
      try {
        for (const file of files) {
          if (!state.project || state.project.id !== projectId) throw new Error("The project changed; import the remaining files again.");
          if (fileByPath(file.name) || state.dirs.includes(file.name)) { toast(file.name + " already exists; it was not overwritten."); continue; }
          if (file.size > 20000000) { toast(file.name + " exceeds the 20 MB limit."); continue; }
          const content = await file.text();
          if (!state.project || state.project.id !== projectId) throw new Error("The project changed; import the remaining files again.");
          if (content.includes("\0")) { toast(file.name + " is not a text file."); continue; }
          await writeNewFile(file.name, content);
          toast("Imported " + file.name + " into the project.");
        }
      } catch (err) { toast(err.message); }
    });
    $("import-folder").addEventListener("change", (event) => {
      const files = [...event.target.files];
      event.target.value = "";
      if (files.length) importFolder(files).catch((err) => toast(err.message));
    });
    $("import-zip").addEventListener("change", (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (file) importZip(file).catch((err) => toast(err.message));
    });
    $("github").addEventListener("click", openDrawer);
    $("drawer-close").addEventListener("click", closeDrawer);
    $("scrim").addEventListener("click", closeDrawer);
    const ghSignIn = $("gh-oauth") || $("gh-signin");
    if (ghSignIn) ghSignIn.addEventListener("click", () => signIn());
    $("gh-filter").addEventListener("input", renderRepoList);
    $("gh-forget").addEventListener("click", () => {
      api("POST", "/api/github/logout", {}).then(() => {
        state.settings.tokenSet = false;
        state.settings.githubLogin = "";
        githubRepos = [];
        githubTarget = null;
        showGithub();
        if (settingsView && isVirtualTab(state.active)) {
          settingsView.syncFromPayload({ values: state.settings });
        }
        toast("Signed out of GitHub.");
        window.LarkAccount?.refreshStatus?.();
      }).catch((err) => toast(err.message));
    });
    $("gh-push").addEventListener("click", () => pushProject(false));
    $("gh-pull").addEventListener("click", () => pullProject());
    $("status-branch")?.addEventListener("click", () => { $("github")?.click(); setTimeout(() => $("git-branch-select")?.focus(), 220); });
    $("git-changes-refresh").addEventListener("click", () => loadGitChanges());
    $("git-commit").addEventListener("click", () => commitStaged());
    $("git-commit-message").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitStaged(); } });
    $("git-branch-new").addEventListener("click", () => newGitBranch());
    $("git-branch-select").addEventListener("change", (e) => {
      const v = e.target.value || "";
      if (v.startsWith("local:")) switchGitBranch(v.slice(6));
      else if (v.startsWith("remote:")) switchGitBranch(v.slice(7), { remote: true });
    });
    $("git-diff-close").addEventListener("click", () => closeGitDiff());
    $("git-diff-mode").addEventListener("click", () => { gitPanel.side = !gitPanel.side; renderGitDiff(); });
    $("git-diff-full").addEventListener("click", () => gitPanel.diff && openGitDiff(gitPanel.diff.file, true));
    $("git-diff").addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closeGitDiff(); }
      if (e.key === "Tab") {
        // Keep keyboard focus inside the diff dialog.
        const items = [...$("git-diff").querySelectorAll("button:not([hidden]), [tabindex='0']")].filter(x => !x.hidden);
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    $("git-diff").addEventListener("click", (e) => { if (e.target === $("git-diff")) closeGitDiff(); });
    $("gh-new-repo").addEventListener("click", () => pushProject(true));
    $("tab-output").addEventListener("click", () => showConsoleTab("output"));
    $("tab-problems").addEventListener("click", () => showConsoleTab("problems"));
    if ($("tab-debug")) $("tab-debug").addEventListener("click", () => showConsoleTab("debug"));
    if ($("tab-tests")) $("tab-tests").addEventListener("click", () => showConsoleTab("tests"));
    if ($("tab-terminal")) $("tab-terminal").addEventListener("click", () => showConsoleTab("terminal"));
    if ($("dbg-continue")) $("dbg-continue").addEventListener("click", () => debugCommand("cont").catch((e) => toast(e.message)));
    if ($("dbg-step")) $("dbg-step").addEventListener("click", () => debugCommand("step").catch((e) => toast(e.message)));
    if ($("dbg-next")) $("dbg-next").addEventListener("click", () => debugCommand("next").catch((e) => toast(e.message)));
    if ($("dbg-step-out")) $("dbg-step-out").addEventListener("click", () => debugCommand("step up").catch((e) => toast(e.message)));
    if ($("dbg-locals")) $("dbg-locals").addEventListener("click", () => debugCommand("locals").catch((e) => toast(e.message)));
    if ($("dbg-stop")) $("dbg-stop").addEventListener("click", () => stopDebug().catch((e) => toast(e.message)));
    if ($("tests-refresh")) $("tests-refresh").addEventListener("click", () => refreshTests().catch((e) => toast(e.message)));
    if ($("tests-run-all")) $("tests-run-all").addEventListener("click", () => runTests("", "").catch((e) => toast(e.message)));
    $("clear-console").addEventListener("click", () => {
      if (state.consoleTab === "terminal") {
        ensureTerminal(true).catch((err) => toast(err.message));
        return;
      }
      if (state.consoleTab === "debug") {
        if ($("debug-out")) $("debug-out").textContent = "";
        if ($("debug-locals")) $("debug-locals").textContent = "";
        return;
      }
      if (state.consoleTab === "tests") {
        if ($("tests-out")) $("tests-out").textContent = "";
        return;
      }
      state.problems = [];
      state.compileProblems = [];
      state.markProblems = [];
      clearMarks();
      renderProblems();
      renderConsole("");
      showConsoleTab("output");
    });
    $("console-send").addEventListener("click", () => {
      sendConsoleInput().catch((err) => toast(err.message));
    });
    $("console-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendConsoleInput().catch((err) => toast(err.message));
      }
    });
    if ($("terminal-send")) {
      $("terminal-send").addEventListener("click", () => {
        sendTerminalCommand().catch((err) => toast(err.message));
      });
    }
    if ($("terminal-restart")) {
      $("terminal-restart").addEventListener("click", () => {
        ensureTerminal(true).catch((err) => toast(err.message));
      });
    }
    if ($("terminal-sensitive")) $("terminal-sensitive").addEventListener("change", () => { $("terminal-input").type = $("terminal-sensitive").checked ? "password" : "text"; $("terminal-input").focus(); });
    if ($("terminal-input")) {
      $("terminal-input").addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && event.target.selectionStart === event.target.selectionEnd) {
          event.preventDefault(); ensureTerminal(true).catch(err => toast(err.message)); return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          sendTerminalCommand().catch((err) => toast(err.message));
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          if ($("terminal-sensitive")?.checked || !state.termHistory.length) return;
          state.termHistIndex = Math.max(0, state.termHistIndex - 1);
          $("terminal-input").value = state.termHistory[state.termHistIndex] || "";
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if ($("terminal-sensitive")?.checked) return;
          state.termHistIndex = Math.min(state.termHistory.length, state.termHistIndex + 1);
          $("terminal-input").value = state.termHistIndex >= state.termHistory.length
            ? ""
            : (state.termHistory[state.termHistIndex] || "");
        }
      });
    }
    $("modal-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const values = {};
      $("modal-fields").querySelectorAll("input, select").forEach((input) => { values[input.name] = input.value; });
      closeModal(values);
    });
    $("modal-cancel").addEventListener("click", () => closeModal(null));
    $("modal").addEventListener("click", (event) => { if (event.target === $("modal")) closeModal(null); });
    $("palette").addEventListener("click", (event) => { if (event.target === $("palette")) $("palette").hidden = true; });
    $("palette-input").addEventListener("input", () => {
      paletteIndex = 0;
      renderPalette($("palette-input").value);
    });
    $("palette-input").addEventListener("keydown", (event) => {
      const items = currentPaletteItems();
      if (event.key === "ArrowDown") {
        event.preventDefault();
        paletteIndex = Math.min(items.length - 1, paletteIndex + 1);
        renderPalette($("palette-input").value);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        paletteIndex = Math.max(0, paletteIndex - 1);
        renderPalette($("palette-input").value);
      } else if (event.key === "Enter") {
        event.preventDefault();
        pickPaletteItem(items[paletteIndex]);
      } else if (event.key === "Escape") {
        $("palette").hidden = true;
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (assistDragPayload) return;
      if (event.target.closest(".popover") || event.target.closest("[data-pop]") || event.target.closest("#context")) return;
      closePopovers();
    });
    document.addEventListener("keydown", event => {
      const pop = document.querySelector(".popover:not([hidden])");
      if (!pop) return;
      const trigger = document.querySelector('[data-pop="' + pop.id + '"]');
      if (event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation();
        closePopovers(); if (trigger) trigger.focus(); return;
      }
      if (!pop.contains(event.target) && event.target !== trigger) return;
      if (event.target.matches("input, select, textarea")) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = Array.from(pop.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled)")).filter(el => el.getClientRects().length);
      if (!items.length) return;
      event.preventDefault(); event.stopPropagation();
      const index = items.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index < 0 ? (event.key === "ArrowDown" ? 0 : items.length - 1) : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    }, true);
    window.addEventListener("keyup", (event) => {
      if (event.code === "Space" || event.key === " ") spaceHeld = false;
    });
    window.addEventListener("blur", () => { spaceHeld = false; });
    function closeAllActiveOverlays() {
      assistDragPayload = null;
      clearAssistDropPreview();
      if ($("sb-modal") && !$("sb-modal").hidden) { closeSmartBuildModal(); return true; }
      if ($("tab-context") && !$("tab-context").hidden) { workspaceCtrl?.closeTabContextMenu(); return true; }
      if (projectOverlayOpen()) { closeProjectOverlay(); return true; }
      if (themeOverlayOpen()) { closeThemeOverlay(); return true; }
      if ($("extras-panel") && !$("extras-panel").hidden) { closeExtras(); return true; }
      if (scratchOpen()) { closeScratch(); return true; }
      if ($("search-panel") && !$("search-panel").hidden) { closeProjectSearch(); return true; }
      if (!$("palette").hidden) { $("palette").hidden = true; return true; }
      if (!$("modal").hidden) { closeModal(null); return true; }
      if (!$("drawer").hidden) { closeDrawer(); return true; }
      if (document.querySelector(".popover:not([hidden])")) { closePopovers(); return true; }
      return false;
    }

    function bindAllCommands() {
      if (!window.LarkCommands) return;
      const runCodeEditor = (fn) => {
        const ed = activeCm();
        if (ed) fn(ed);
      };
      window.LarkCommands.bindHandlers({
        "file.new": () => createClass().catch((e) => toast(e.message)),
        "file.open": () => openSingleFile().catch((e) => toast(e.message)),
        "file.save": () => flushSaves().catch((e) => toast(e.message)),
        "file.saveAll": () => flushSaves().catch((e) => toast(e.message)),
        "file.close": () => activePath() && closeTab(activePath()),
        "project.switch": () => openProjectOverlay(),
        "project.new": () => newProject().catch((e) => toast(e.message)),
        "project.import": () => openExistingFolder().catch((e) => toast(e.message)),
        "project.export": () => downloadZip(),
        "file.quickOpen": () => openPalette("open"),
        "file.rename": () => {
          const target = state.selected || state.active;
          if (target) renamePath(target).catch((e) => toast(e.message));
        },
        "tab.next": () => {
          if (state.open.length < 2) return;
          const idx = Math.max(0, state.open.indexOf(state.active));
          openPath(state.open[(idx + 1) % state.open.length]);
        },
        "tab.prev": () => {
          if (state.open.length < 2) return;
          const idx = Math.max(0, state.open.indexOf(state.active));
          openPath(state.open[(idx - 1 + state.open.length) % state.open.length]);
        },
        "tab.reopen": () => {
          const last = (state.closedTabs || []).shift();
          if (last && fileByPath(last)) openPath(last);
        },
        "edit.find": () => runCodeEditor((ed) => ed.execCommand("find")),
        "edit.replace": () => runCodeEditor((ed) => ed.execCommand("replace")),
        "edit.duplicateLine": () => runCodeEditor((ed) => {
          const cur = ed.getCursor();
          const line = ed.getLine(cur.line);
          ed.replaceRange("\n" + line, { line: cur.line, ch: line.length });
          ed.setCursor({ line: cur.line + 1, ch: cur.ch });
        }),
        "edit.toggleComment": () => runCodeEditor((ed) => ed.execCommand("toggleComment")),
        "edit.moveLineUp": () => runCodeEditor((ed) => {
          const cur = ed.getCursor();
          if (cur.line <= 0) return;
          const a = ed.getLine(cur.line - 1);
          const b = ed.getLine(cur.line);
          ed.operation(() => {
            ed.replaceRange(b + "\n" + a, { line: cur.line - 1, ch: 0 }, { line: cur.line, ch: b.length });
            ed.setCursor({ line: cur.line - 1, ch: cur.ch });
          });
        }),
        "edit.moveLineDown": () => runCodeEditor((ed) => {
          const cur = ed.getCursor();
          if (cur.line >= ed.lineCount() - 1) return;
          const a = ed.getLine(cur.line);
          const b = ed.getLine(cur.line + 1);
          ed.operation(() => {
            ed.replaceRange(b + "\n" + a, { line: cur.line, ch: 0 }, { line: cur.line + 1, ch: b.length });
            ed.setCursor({ line: cur.line + 1, ch: cur.ch });
          });
        }),
        "edit.beautify": () => beautifyActiveFile(),
        "edit.goToLine": () => runCodeEditor((ed) => ed.execCommand("jumpToLine")),
        "edit.deleteLine": () => runCodeEditor((ed) => ed.execCommand("deleteLine")),
        "edit.findNext": () => runCodeEditor((ed) => ed.execCommand("findNext")),
        "edit.findPrev": () => runCodeEditor((ed) => ed.execCommand("findPrev")),
        "code.quickFix": () => triggerQuickFixAtCursor(),
        "code.quickFixAll": () => window.LarkQuickFixUI && window.LarkQuickFixUI.openFixAllModal(state.active || ""),
        "code.smartExplain": () => explainCurrentErrorAtCursor(),
        "code.autocomplete": () => runCodeEditor((ed) => CodeMirror.showHint(ed, completeHintFull, { completeSingle: false, closeOnUnfocus: true })),
        "code.goToDefinition": () => goToDefinition().catch((e) => toast(e.message)),
        "code.renameSymbol": () => renameSymbol().catch((e) => toast(e.message)),
        "code.findReferences": () => findUsagesAtCursor().catch((e) => toast(e.message)),
        "code.viewDocs": () => runAssist("explain").catch((e) => toast(e.message)),
        "code.nextDiagnostic": () => {
          const list = allProblems();
          if (!list.length) return;
          const idx = ((state._probIdx || 0)) % list.length;
          state._probIdx = idx + 1;
          jumpTo(list[idx].file, list[idx].line, list[idx].column || 1);
        },
        "code.prevDiagnostic": () => {
          const list = allProblems();
          if (!list.length) return;
          const idx = ((state._probIdx || 0) - 1 + list.length) % list.length;
          state._probIdx = idx;
          jumpTo(list[idx].file, list[idx].line, list[idx].column || 1);
        },
        "code.organizeImports": () => organizeActiveFileImports().catch((e) => toast(e.message)),
        "code.extractMethod": () => extractMethodAtSelection().catch((e) => toast(e.message)),
        "code.introduceVar": () => introduceVarAtSelection().catch((e) => toast(e.message)),
        "code.matchingBrace": () => jumpMatchingBrace(),
        "code.restartIntel": () => api("POST", "/api/intel/restart", {}).then(() => {
          toast("Java language engine restarted.");
          return runCompileCheck();
        }).catch((e) => toast(e.message)),
        "code.restoreDismissed": () => {
          if (window.LarkIntel && state.project) {
            window.LarkIntel.Dismissals.restoreForProject(state.project.id);
            window.LarkIntel.FailedFixes.clearAll();
            renderProblems();
            if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
            toast("Restored dismissed suggestions.");
          }
        },
        "run.start": {
          when: () => !($("run") && $("run").textContent.includes("Stop")),
          run: () => (scratchOpen() ? runScratch() : run()).catch((e) => toast(e.message))
        },
        "run.stop": {
          when: () => $("run") && $("run").textContent.includes("Stop") && state.job && !state.job.done,
          run: () => api("POST", "/api/run/" + state.job.id + "/stop", {}).catch((e) => toast(e.message))
        },
        "build.compile": () => runSmartBuild({ clean: false, compileOnly: true }).catch((e) => toast(e.message)),
        "build.cleanRebuild": () => runSmartBuild({ clean: true, compileOnly: true }).catch((e) => toast(e.message)),
        "build.verify": () => openVerifyModal().catch((e) => toast(e.message)),
        "build.exportStandard": () => openExportStandardModal().catch((e) => toast(e.message)),
        "build.toggleMode": () => toggleBuildMode().catch((e) => toast(e.message)),
        "build.runLastGood": () => runSmartBuild({ useLastGood: true }).catch((e) => toast(e.message)),
        "debug.start": () => startDebug().catch((e) => toast(e.message)),
        "debug.toggleBreakpoint": () => runCodeEditor((ed) => toggleBreakpoint(activePath(), ed.getCursor().line + 1, ed)),
        "debug.stepOver": () => debugCommand("next").catch((e) => toast(e.message)),
        "debug.stepInto": () => debugCommand("step").catch((e) => toast(e.message)),
        "debug.stepOut": () => debugCommand("step up").catch((e) => toast(e.message)),
        "debug.continue": () => debugCommand("cont").catch((e) => toast(e.message)),
        "workbench.commandPalette": () => openPalette("commands"),
        "view.explorer": () => workspaceCtrl?.toggleActivity("explorer"),
        "view.search": () => workspaceCtrl?.toggleActivity("search"),
        "view.bookmarks": () => workspaceCtrl?.toggleActivity("bookmarks"),
        "view.outline": () => workspaceCtrl?.toggleActivity("outline"),
        "view.blocks": () => openBlocksLibrary(),
        "view.toggleSidebar": () => toggleFiles(),
        "bookmarks.toggle": () => toggleBookmark(activeCm(), activePath()),
        "view.toggleTerminal": () => {
          const collapsed = $("center").classList.contains("console-collapsed");
          if (collapsed) {
            showConsoleTab("terminal");
            setConsoleOpen(true);
          } else {
            setConsoleOpen(false);
          }
        },
        "view.splitEditor": () => toggleSplit(),
        "view.focusMode": () => {
          if (!workspaceCtrl) return;
          const cur = workspaceCtrl.getState().workspaceMode;
          workspaceCtrl.applyMode(cur === "focus" ? "developer" : "focus", true);
        },
        "view.modeEssential": () => workspaceCtrl?.applyMode("essential", true),
        "view.modeDeveloper": () => workspaceCtrl?.applyMode("developer", true),
        "view.fullscreen": () => $("console-fullscreen")?.click(),
        "view.resetLayout": () => $("layout-reset-btn")?.click(),
        "workbench.closePopup": () => closeAllActiveOverlays(),
        "tools.github": () => openDrawer(),
        "tools.share": () => $("share-open")?.click(),
        "tools.scratch": () => toggleScratch(),
        "tools.uml": () => document.querySelector('[data-extra="uml"]')?.click(),
        "tools.flow": () => openFlow(null, true),
        "tools.assign": () => document.querySelector('[data-extra="assign"]')?.click(),
        "tools.codeImage": () => exportCodeImage().catch((e) => toast(e.message)),
        "workbench.settings": () => openSettingsTab({ focusSearch: true }),
        "workbench.themes": () => (themeOverlayOpen() ? closeThemeOverlay() : openThemeOverlay()),
        "workbench.help": () => $("help")?.click()
      }, {
        isDebugActive: () => Boolean(state.debug && !state.debug.done),
        isModalOpen: () => Boolean($("modal") && !$("modal").hidden),
        isPaletteOpen: () => Boolean($("palette") && !$("palette").hidden),
        isSettingsOpen: () => isVirtualTab(state.active)
      });
    }

    if (window.LarkWorkspace) {
      workspaceCtrl = window.LarkWorkspace.createWorkspaceController({
        api,
        toast,
        closePopovers,
        togglePopover,
        setConsoleOpen,
        showConsoleTab,
        jumpTo,
        legacyPaletteEntries: paletteEntries,
        getProject: () => state.project,
        getFiles: () => state.files,
        getActivePath: () => state.active,
        areBreadcrumbsEnabled: () => !state.settings || state.settings.breadcrumbs !== false,
        openSettingsTab,
        closeSettingsTab,
        isSettingsTabActive: () => isVirtualTab(state.active),
        onWorkspaceModeChange: () => {
          if (settingsView && isVirtualTab(state.active)) settingsView.syncFromPayload({ values: state.settings });
        },
        getOutlineItems: () => {
          const f = state.active && !isVirtualTab(state.active) ? fileByPath(state.active) : null;
          return f && f.path.endsWith(".java") ? (parsedFile(f).symbols || []) : [];
        },
        refreshEditors: refreshAllEditors,
        resetPanels: () => {
          localStorage.removeItem("lark-panels");
          restorePanels();
          setSplit(false, "a");
          setConsoleOpen(false);
        },
        onTabAction: (act, path) => {
          if (act === "close") closeTab(path);
          else if (act === "close-others") {
            state.open.filter((p) => p !== path).forEach((p) => closeTab(p));
            openPath(path);
          } else if (act === "close-saved") {
            state.open.filter((p) => !isVirtualTab(p) && !state.dirty.has(p)).forEach((p) => closeTab(p));
          } else if (isVirtualTab(path)) {
            return;
          } else if (act === "copy-path") {
            navigator.clipboard?.writeText(path).then(() => toast("Copied " + path));
          } else if (act === "reveal" && state.project) {
            api("POST", "/api/project/reveal", { project: state.project.id, file: path }).catch((e) => toast(e.message));
          } else if (act === "split") {
            if (!state.split) setSplit(true);
            openPath(path, { side: "b" });
          }
        }
      });
      bindAllCommands();
    }

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (closeAllActiveOverlays()) return;
        if (workspaceCtrl && workspaceCtrl.getState().workspaceMode === "focus") {
          workspaceCtrl.applyMode("developer", true);
          return;
        }
      }
      if (themeOverlayOpen() && !event.ctrlKey && !event.metaKey && !event.altKey
          && !(event.target && event.target.matches && event.target.matches("input, select, textarea"))) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          cycleTheme(-1);
          return;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          cycleTheme(1);
          return;
        }
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "=" || event.key === "+" || event.code === "Equal")) {
        event.preventDefault();
        bumpZoom(5);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "-" || event.code === "Minus")) {
        event.preventDefault();
        bumpZoom(-5);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "0" || event.code === "Digit0")) {
        event.preventDefault();
        if (event.shiftKey) resetDisplaySize();
        else applyDisplay({ zoom: 100 }, true);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === "Enter" && scratchOpen() && $("modal").hidden) {
        if (!event.target.matches("input, select, #stdin")) {
          event.preventDefault();
          runScratch().catch((err) => toast(err.message));
          return;
        }
      }
      if (event.code === "Space" || event.key === " ") spaceHeld = true;
      if (spaceHeld && (event.key === "." || event.code === "Period")
          && !event.ctrlKey && !event.metaKey && !event.altKey && $("modal").hidden) {
        if (!(event.target && event.target.matches && event.target.matches("input, select, #stdin"))) {
          event.preventDefault();
          toggleScratch();
          return;
        }
      }
      if (window.LarkCommands && window.LarkCommands.dispatchKeyEvent(event)) {
        return;
      }
    });
    window.addEventListener("resize", () => {
      const consoleH = clampPanel(
        getComputedStyle(document.documentElement).getPropertyValue("--console-h"),
        72, 640, 188
      );
      const center = $("center") ? $("center").getBoundingClientRect().height : 0;
      if (center > 0) {
        const max = Math.max(140, center - 96);
        if (consoleH > max) {
          document.documentElement.style.setProperty("--console-h", max + "px");
          savePanels();
        }
      }
      const filesW = clampPanel(
        getComputedStyle(document.documentElement).getPropertyValue("--files-w"),
        160, 420, 260
      );
      if (!$("shell").classList.contains("files-collapsed")) {
        document.documentElement.style.setProperty("--files-w", filesW + "px");
      }
      const outlineH = clampPanel(
        getComputedStyle(document.documentElement).getPropertyValue("--outline-h"),
        88, outlinePanelMax(), 180
      );
      document.documentElement.style.setProperty("--outline-h", outlineH + "px");
      refreshAllEditors();
    });
    bindSplitters();
    $("console-toggle").addEventListener("click", () => {
      const opening = $("center").classList.contains("console-collapsed");
      if (opening) showConsoleTab("output");
      setConsoleOpen(opening);
    });
    $("console-fullscreen").addEventListener("click", () => {
      const on = $("center").classList.toggle("console-fullscreen");
      $("console-fullscreen").setAttribute("aria-pressed", String(on));
      $("console-fullscreen").textContent = on ? "Exit fullscreen" : "Fullscreen";
      setConsoleOpen(true);
    });
    $("close-console").addEventListener("click", () => setConsoleOpen(false));
    $("console-toggle").setAttribute("aria-expanded", "true");
    ["shell", "workspace", "center"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("scroll", () => {
        if (el.scrollLeft !== 0) el.scrollLeft = 0;
      }, { passive: true });
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => refreshAllEditors()).catch(() => {});
    }
  }

  function productName(edition) {
    if (edition === "desktop") return "Lark Desktop";
    if (edition === "mobile") return "Lark Mobile";
    if (edition === "executable") return "Lark Executable";
    return "Lark";
  }

  function isDesktopEdition(info) {
    const edition = (info && info.edition) || (state.settings && state.settings.edition) || "";
    return edition === "desktop" || !!(info && (info.prompt || info.required));
  }

  function hideUpdateBanner() {
    const banner = $("update-banner");
    if (banner) banner.hidden = true;
    const modal = $("update-modal");
    if (modal) modal.hidden = true;
  }

  function showUpdateBanner(info) {
    state.updateInfo = info;
    const desktop = isDesktopEdition(info);
    const edition = (info && info.edition) || (state.settings && state.settings.edition) || "";
    const latest = info.latest || "";
    const title = latest
      ? ("Lark " + latest + " is ready")
      : (productName(edition) + " update is ready");
    const notes = info.notes || info.message
      || ("You're on " + (info.current || "an older build") + ". Updating keeps things smooth and safe.");

    if (desktop && $("update-modal")) {
      $("update-modal-title").textContent = title;
      $("update-modal-notes").textContent = notes;
      const eyebrow = $("update-modal-eyebrow");
      if (eyebrow) eyebrow.textContent = "A newer Lark is available";
      const nowBtn = $("update-modal-now");
      const laterBtn = $("update-modal-later");
      const restartBtn = $("update-modal-restart");
      if (nowBtn) {
        nowBtn.hidden = false;
        nowBtn.disabled = false;
        nowBtn.textContent = "Update now";
      }
      if (laterBtn) laterBtn.hidden = false;
      if (restartBtn) restartBtn.hidden = true;
      $("update-modal").hidden = false;
      if ($("update-banner")) $("update-banner").hidden = true;
      return;
    }

    const banner = $("update-banner");
    if (!banner) return;
    $("update-title").textContent = title;
    $("update-notes").textContent = notes;
    const skip = $("update-skip");
    if (skip) skip.hidden = !!desktop;
    banner.hidden = false;
  }

  async function checkUpdates(manual) {
    const statusEl = $("settings-view") ? $("settings-view").querySelector(".sv-update-status") : null;
    try {
      const info = await api("GET", "/api/update/check");
      lastUpdateStatusText = info.message || "Lark is up to date.";
      if (statusEl) statusEl.textContent = lastUpdateStatusText;
      if (info.available) showUpdateBanner(info);
      else {
        hideUpdateBanner();
        if (manual) toast(info.message || "No updates.");
      }
      return info;
    } catch (err) {
      lastUpdateStatusText = err.message || "Update check failed.";
      if (statusEl) statusEl.textContent = lastUpdateStatusText;
      if (manual) toast(err.message);
      return null;
    }
  }

  async function skipUpdate() {
    const info = state.updateInfo;
    if (!info || !info.latest) return hideUpdateBanner();
    if (isDesktopEdition(info)) {
      // Desktop: Later only hides for this session; next launch prompts again.
      hideUpdateBanner();
      const ed = (info && info.edition) || (state.settings && state.settings.edition) || "";
      toast("No worries — we'll ask again next time you open " + productName(ed) + ".");
      return;
    }
    await api("POST", "/api/update/skip", { version: info.latest });
    hideUpdateBanner();
    toast("Okay — skipped Lark " + info.latest + " for now.");
  }

  async function installUpdate() {
    const info = state.updateInfo || {};
    const desktop = isDesktopEdition(info);
    const ed = (info && info.edition) || (state.settings && state.settings.edition) || "";
    const nowBtn = $("update-modal-now");
    const bannerNow = $("update-now");
    if (nowBtn) {
      nowBtn.disabled = true;
      nowBtn.textContent = "Downloading…";
    }
    if (bannerNow) bannerNow.disabled = true;
    if (desktop && $("update-modal")) {
      $("update-modal").hidden = false;
      $("update-modal-title").textContent = "Downloading update…";
      $("update-modal-notes").textContent = "Fetching " + productName(ed) + ". Keep this window open.";
    }
    toast("Downloading the update…");
    try {
      const result = await api("POST", "/api/update/install", { download: info.download || "" });
      toast(result.message || "Almost there — restart Lark to finish.");
      if (result.canRestart) {
        if (desktop && $("update-modal")) {
          $("update-modal").hidden = false;
          $("update-modal-title").textContent = "You're ready to restart";
          $("update-modal-notes").textContent = result.message
            || ("Restart " + productName(ed) + " and you'll be on the new version.");
          if (nowBtn) {
            nowBtn.hidden = true;
            nowBtn.disabled = false;
            nowBtn.textContent = "Update now";
          }
          if ($("update-modal-later")) $("update-modal-later").hidden = true;
          if ($("update-modal-restart")) $("update-modal-restart").hidden = false;
          return;
        }
        if ($("update-banner")) $("update-banner").hidden = false;
        if ($("update-restart")) $("update-restart").hidden = false;
        if (bannerNow) {
          bannerNow.hidden = true;
          bannerNow.disabled = false;
        }
        $("update-title").textContent = "Ready to restart";
        $("update-notes").textContent = result.message || "Restart Lark to finish the update.";
      } else {
        hideUpdateBanner();
      }
    } catch (err) {
      if (nowBtn) {
        nowBtn.disabled = false;
        nowBtn.textContent = "Update now";
        nowBtn.hidden = false;
      }
      if (bannerNow) bannerNow.disabled = false;
      if (desktop && $("update-modal")) {
        $("update-modal-title").textContent = "Couldn't finish the update";
        $("update-modal-notes").textContent = err.message || "Something went wrong. Try again in a moment.";
      }
      throw err;
    }
  }

  function compareVersionsUi(a, b) {
    const parts = (v) => {
      const clean = String(v || "").replace(/^v/i, "").trim();
      const bits = clean.split(/[^0-9]+/).filter(Boolean).map((n) => Number(n) || 0);
      while (bits.length < 4) bits.push(0);
      return bits.slice(0, 4);
    };
    const left = parts(a);
    const right = parts(b);
    for (let i = 0; i < 4; i++) {
      if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
    }
    return 0;
  }

  let instanceWatchTimers = [];
  let tabMarkedOutdated = false;

  function writeInstanceClaim(version, force) {
    if (tabMarkedOutdated && !force) return;
    try {
      const existing = readInstanceClaim();
      // Never clobber a newer Lark's claim — that keeps old tabs from fighting updates.
      if (existing && existing.bootId !== BOOT_ID) {
        const peerNewer = compareVersionsUi(existing.version, version) > 0
          || Number(existing.t || 0) > BOOT_STARTED_AT;
        if (peerNewer && !force) return;
      }
      const payload = encodeURIComponent(JSON.stringify({
        bootId: BOOT_ID,
        version: version || "",
        t: Date.now()
      }));
      // Host cookie (no port) so a new Lark on another port can supersede this tab.
      document.cookie = INSTANCE_COOKIE + "=" + payload + "; path=/; max-age=604800; SameSite=Lax";
    } catch (e) { /* ignore */ }
  }

  function clearInstanceClaimIfOurs() {
    try {
      const claim = readInstanceClaim();
      if (claim && claim.bootId === BOOT_ID) {
        document.cookie = INSTANCE_COOKIE + "=; path=/; max-age=0; SameSite=Lax";
      }
    } catch (e) { /* ignore */ }
  }

  function readInstanceClaim() {
    try {
      const match = document.cookie.match(/(?:^|; )lark_instance=([^;]*)/);
      if (!match) return null;
      return JSON.parse(decodeURIComponent(match[1]));
    } catch (e) {
      return null;
    }
  }

  function showOutdatedBanner() {
    const banner = $("outdated-banner");
    if (banner) banner.hidden = false;
  }

  function stopInstanceWatch() {
    tabMarkedOutdated = true;
    instanceWatchTimers.forEach((id) => clearInterval(id));
    instanceWatchTimers = [];
    clearInstanceClaimIfOurs();
    try { localStorage.removeItem("lark-close-after-update"); } catch (e) {}
  }

  /** Browsers block window.close() unless they opened the window — fall back to a dead page. */
  function retireOutdatedPage() {
    const html = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">"
      + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
      + "<title>Lark — closed</title>"
      + "<style>"
      + "html,body{margin:0;height:100%;background:#1e2227;color:#c5ced8;"
      + "font:15px/1.45 \"Segoe UI\",system-ui,sans-serif;display:grid;place-items:center}"
      + "main{text-align:center;padding:28px;max-width:28rem}"
      + "p{margin:0 0 10px;color:#8b96a3} strong{color:#c5ced8;font-size:16px}"
      + "button{margin-top:14px;height:34px;padding:0 14px;border-radius:4px;border:0;"
      + "background:#3aa8b5;color:#0f1418;font:inherit;font-weight:600;cursor:pointer}"
      + "kbd{font:12px ui-monospace,monospace;background:#2a2e33;padding:2px 6px;border-radius:3px}"
      + "</style></head><body><main>"
      + "<strong>This Lark window is done.</strong>"
      + "<p>A newer Lark is already running. You can close this window.</p>"
      + "<button type=\"button\" id=\"bye\">Close window</button>"
      + "<p style=\"margin-top:16px;font-size:12px\">If nothing happens, press <kbd>Ctrl</kbd>+<kbd>W</kbd>"
      + " (Mac: <kbd>⌘</kbd>+<kbd>W</kbd>).</p>"
      + "</main><script>"
      + "document.getElementById('bye').onclick=function(){"
      + "try{window.open('','_self');}catch(e){}"
      + "try{window.close();}catch(e){}"
      + "};"
      + "try{window.open('','_self');window.close();}catch(e){}"
      + "</script></body></html>";
    try {
      document.open();
      document.write(html);
      document.close();
    } catch (e) {
      try { location.replace("about:blank"); } catch (e2) { /* ignore */ }
    }
  }

  function tryCloseOutdatedTab() {
    stopInstanceWatch();
    document.title = "Lark (outdated) — safe to close";
    showOutdatedBanner();
    const btn = $("outdated-close");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Closing…";
    }
    // Chromium --app windows sometimes accept close after reclaiming the browsing context.
    try { window.open("", "_self"); } catch (e) { /* ignore */ }
    try { window.close(); } catch (e) { /* browser may block */ }
    setTimeout(() => {
      try { window.close(); } catch (e) { /* ignore */ }
      // Still here? Replace the page so the old IDE cannot keep running.
      retireOutdatedPage();
    }, 180);
  }

  function bringWindowForward() {
    try { window.focus(); } catch (e) { /* ignore */ }
    try {
      if (typeof window.top !== "undefined" && window.top) window.top.focus();
    } catch (e) { /* ignore */ }
    try {
      const base = document.title.replace(/^\u25CF\s*/, "");
      document.title = "\u25CF " + base;
      setTimeout(() => {
        if (document.title.indexOf("\u25CF ") === 0) {
          document.title = base;
        }
      }, 1200);
    } catch (e) { /* ignore */ }
  }

  let lastFocusSeq = 0;
  function watchFocusRequests() {
    const tick = async () => {
      if (tabMarkedOutdated) return;
      try {
        const data = await api("GET", "/api/focus");
        const seq = Number(data && data.focus) || 0;
        if (lastFocusSeq && seq > lastFocusSeq) bringWindowForward();
        lastFocusSeq = seq || lastFocusSeq;
      } catch (e) { /* server may be restarting */ }
    };
    tick();
    instanceWatchTimers.push(setInterval(tick, 900));
  }

  function claimAndWatchInstance(version) {
    writeInstanceClaim(version);
    try {
      localStorage.setItem("lark-instance", JSON.stringify({
        bootId: BOOT_ID,
        version: version || "",
        t: BOOT_STARTED_AT
      }));
    } catch (e) { /* ignore */ }
    const check = () => {
      if (tabMarkedOutdated) return;
      const claim = readInstanceClaim();
      if (!claim || claim.bootId === BOOT_ID) return;
      const newer = compareVersionsUi(claim.version, version) > 0;
      const peerAfterUs = Number(claim.t || 0) > BOOT_STARTED_AT;
      let pendingRestart = false;
      try { pendingRestart = localStorage.getItem("lark-close-after-update") === "1"; } catch (e) {}
      if (newer || (pendingRestart && peerAfterUs)) {
        try { localStorage.removeItem("lark-close-after-update"); } catch (e) {}
        tryCloseOutdatedTab();
      }
    };
    instanceWatchTimers.push(setInterval(check, 700));
    window.addEventListener("storage", (event) => {
      if (event.key === "lark-instance" || event.key === "lark-close-after-update") check();
    });
    // Re-assert only while we are still the live tab — never overwrite a newer claim.
    instanceWatchTimers.push(setInterval(() => writeInstanceClaim(version), 12000));
    watchFocusRequests();
  }

  async function restartAfterUpdate() {
    toast("Restarting Lark — hang tight…");
    try { localStorage.setItem("lark-close-after-update", "1"); } catch (e) {}
    try { await flushRecovery(true); } catch (e) { /* best-effort */ }
    await api("POST", "/api/update/restart", {});
    // New process reclaims the same port; retire this previous-version tab shortly after.
    setTimeout(() => tryCloseOutdatedTab(), 1600);
    setTimeout(() => tryCloseOutdatedTab(), 3500);
  }

  function recoveryPayload() {
    if (!state.project) return null;
    const unique = new Map();
    const put = (path, content) => {
      if (!path) return;
      unique.set(path, { path: path, content: content == null ? "" : String(content) });
    };
    state.dirty.forEach((path) => {
      if (state.active === path && cm) put(path, cm.getValue());
      else if (state.activeB === path && cmB) put(path, cmB.getValue());
      else put(path, docs.get(path));
    });
    if (state.active && cm && state.dirty.has(state.active)) put(state.active, cm.getValue());
    if (state.activeB && cmB && state.dirty.has(state.activeB)) put(state.activeB, cmB.getValue());
    return {
      projectId: state.project.id,
      active: state.active || "",
      activeB: state.activeB || "",
      open: state.open.slice(),
      files: [...unique.values()]
    };
  }

  let recoveryTimer = null;
  async function flushRecovery(force) {
    const payload = recoveryPayload();
    if (!payload) return;
    if (!force && !payload.files.length && !state.dirty.size) return;
    try {
      await api("PUT", "/api/recovery", payload);
    } catch (e) {
      if (force) throw e;
    }
  }

  function scheduleRecovery() {
    if (window.LarkShareEditing?.sessionActive()) return;
    if (recoveryTimer) clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(() => {
      flushRecovery(false).catch(() => {});
    }, 900);
  }

  async function maybeRestoreRecovery() {
    let snap;
    try {
      snap = await api("GET", "/api/recovery");
    } catch (e) {
      return false;
    }
    if (!snap || !snap.present || !snap.projectId) return false;
    const known = (id) => state.projects.some((p) => p.id === id);
    if (!known(snap.projectId)) {
      await api("DELETE", "/api/recovery").catch(() => {});
      return false;
    }
    toast("Restoring what you were working on…");
    try {
      const applied = await api("POST", "/api/recovery/apply", { projectId: snap.projectId });
      await openProject(snap.projectId);
      const openPaths = (snap.open && snap.open.length) ? snap.open : (applied.paths || []);
      for (const path of openPaths) {
        try { await openFile(path); } catch (e) { /* skip missing */ }
      }
      if (snap.active) {
        try { await openFile(snap.active); } catch (e) { /* skip */ }
      }
      await api("DELETE", "/api/recovery").catch(() => {});
      toast("Welcome back — your editors are restored.");
      return true;
    } catch (err) {
      toast(err.message || "Couldn't restore the last session.");
      return false;
    }
  }

  function bindEditorContextMenu() {
    let bookmarkContext = null;
    const menu = $("editor-context");
    if (!menu) return;
    const hide = () => { menu.hidden = true; };
    const showAt = (x, y) => {
      menu.hidden = false;
      const pad = 8;
      const w = menu.offsetWidth || 140;
      const h = menu.offsetHeight || 80;
      menu.style.left = Math.min(window.innerWidth - w - pad, Math.max(pad, x)) + "px";
      menu.style.top = Math.min(window.innerHeight - h - pad, Math.max(pad, y)) + "px";
    };
    document.addEventListener("contextmenu", (event) => {
      const inEditor = event.target.closest && event.target.closest(".CodeMirror, #scratch-editor, #console-out, #terminal-out, textarea, input");
      const gutter = event.target.closest && event.target.closest("#editor .CodeMirror-gutters, #editor-b .CodeMirror-gutters");
      const contextEditor = gutter && gutter.closest("#editor-b") ? cmB : cm;
      bookmarkContext = gutter && contextEditor ? { editor: contextEditor, path: contextEditor === cmB ? state.activeB : state.active, line: contextEditor.coordsChar({ left: event.clientX, top: event.clientY }, "window").line } : null;
      if ($("ctx-bookmark")) $("ctx-bookmark").hidden = !bookmarkContext;
      if ($("ctx-flow")) $("ctx-flow").hidden = !event.target.closest("#editor, #editor-b");
      event.preventDefault();
      if (!inEditor) {
        hide();
        return;
      }
      showAt(event.clientX, event.clientY);
    });
    document.addEventListener("click", hide);
    if ($("ctx-bookmark")) $("ctx-bookmark").addEventListener("click", () => {
      if (bookmarkContext) toggleBookmark(bookmarkContext.editor, bookmarkContext.path, bookmarkContext.line);
      hide();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
    });
    if ($("ctx-flow")) $("ctx-flow").addEventListener("click", () => { hide(); openFlow(null, true); });
    if ($("ctx-copy")) {
      $("ctx-copy").addEventListener("click", async () => {
        hide();
        try {
          const text = window.getSelection ? String(window.getSelection()) : "";
          if (text) await navigator.clipboard.writeText(text);
          else if (cm) {
            const sel = cm.getSelection();
            if (sel) await navigator.clipboard.writeText(sel);
          }
          toast(text || (cm && cm.getSelection()) ? "Copied." : "Nothing selected.");
        } catch (e) {
          toast("Couldn't copy.");
        }
      });
    }
    if ($("ctx-paste")) {
      $("ctx-paste").addEventListener("click", async () => {
        hide();
        try {
          const text = await navigator.clipboard.readText();
          if (cmScratch && document.activeElement && document.activeElement.closest("#scratch-pad")) {
            cmScratch.replaceSelection(text);
          } else if (cm) {
            cm.replaceSelection(text);
          }
        } catch (e) {
          toast("Couldn't paste — allow clipboard access, or use Ctrl+V.");
        }
      });
    }
  }

  function applyAllPanelScalesFromSettings() {
    if (!state.settings) return;
    const map = [
      ["files", "scaleFiles"],
      ["outline", "scaleOutline"],
      ["console", "scaleConsole"],
      ["assist", "scaleAssist"]
    ];
    map.forEach(([panel, key]) => {
      if (state.settings[key] != null) applyPanelScale(panel, state.settings[key]);
    });
  }

  function applySingleSettingImmediate(key, val, allValues) {
    if (!state.settings) state.settings = {};
    state.settings[key] = val;
    if (key === "fontSize" || key === "zoom" || key === "uiFontSize") {
      applyDisplay({ [key]: val }, false);
      return;
    }
    if (key === "scaleFiles" || key === "scaleOutline" || key === "scaleConsole" || key === "scaleAssist") {
      const panelMap = { scaleFiles: "files", scaleOutline: "outline", scaleConsole: "console", scaleAssist: "assist" };
      applyPanelScale(panelMap[key], val);
      refreshAllEditors();
      return;
    }
    if (["theme", "syntaxTheme", "accentColor", "themeSync", "lightThemePref", "darkThemePref"].includes(key)) {
      themeDraft = null;
      applyTheme(key === "theme" ? val : (state.settings.theme || "lark-dark"), false, allValues || state.settings);
      return;
    }
    if (key === "simplifyCompilerOutput") {
      consoleOutputModeOverride = null;
      applyEditorPrefs({ simplifyCompilerOutput: !!val }, false);
      return;
    }
    if (key === "defaultJvmArgs") {
      state.settings.defaultJvmArgs = val || "";
      if ($("args") && (!$("args").value || $("args").dataset.fromDefault === "1")) {
        $("args").value = val || "";
        $("args").dataset.fromDefault = "1";
      }
      return;
    }
    if (key === "defaultBuildMode") {
      state.settings.defaultBuildMode = val === "standard" ? "standard" : "smartbuild";
      syncSmartBuildUi();
      runCompileCheck().catch(() => {});
      return;
    }
    if (key === "terminalShell") {
      state.settings.terminalShell = val || "auto";
      if (state.terminal) toast("Shell preference updated — click Restart in Terminal to use it.");
      return;
    }
    if (key === "terminalPrivateDefault") {
      state.settings.terminalPrivateDefault = !!val;
      if ($("terminal-sensitive")) $("terminal-sensitive").checked = !!val;
      if ($("terminal-input")) $("terminal-input").type = val ? "password" : "text";
      return;
    }
    applyEditorPrefs(Object.assign({}, allValues || state.settings, { [key]: val }), false);
    if (["intelEnabled", "quickFixEnabled", "quickFixStrength", "intelQualitySuggestions", "intelUnusedImports"].includes(key)) {
      setTimeout(() => {
        renderProblems();
        if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
        runCompileCheck().catch(() => {});
      }, 40);
    }
  }

  function createSettingsHost() {
    return {
      getWorkspaceValue: (key) => (key === "workspaceMode" && workspaceCtrl ? workspaceCtrl.getState().workspaceMode : undefined),
      applyWorkspaceValue: (key, val) => { if (key === "workspaceMode" && workspaceCtrl) workspaceCtrl.applyMode(val, true); },
      applySettingImmediate: applySingleSettingImmediate,
      applyAllSettings: (allValues) => {
        if (!state.settings) state.settings = {};
        Object.assign(state.settings, allValues || {});
        applyTheme(state.settings.theme || "lark-dark", false, state.settings);
        applyDisplay(state.settings, false);
        applyAllPanelScalesFromSettings();
        applyEditorPrefs(state.settings, false);
      },
      saveSettingsPatch: async (batch) => {
        const res = await api("PUT", "/api/settings", batch);
        if (res && res.values) {
          if (!state.settings) state.settings = {};
          Object.assign(state.settings, res.values);
        }
        return res;
      },
      resetSettings: async (scope, target) => {
        const res = await api("POST", "/api/settings/reset", { scope, target });
        if (res && res.values) {
          if (!state.settings) state.settings = {};
          Object.assign(state.settings, res.values);
        }
        return res;
      },
      confirmAction: async ({ title, note, ok }) => Boolean(await formDialog({
        title: title || "Confirm",
        note: note || "",
        ok: ok || "Confirm",
        fields: []
      })),
      toast,
      openChromaticStudio: () => openThemeOverlay(),
      resetWorkspaceLayout: () => { if ($("layout-reset-btn")) $("layout-reset-btn").click(); },
      openWelcome: () => showWelcome(),
      getJavaProjectSummary: () => ({
        projectName: state.project ? state.project.name : "",
        buildMode: smartBuildMode(),
        mainClass: state.project ? (state.project.mainClass || "") : "",
        javaVersion: state.settings ? state.settings.javaVersion : "",
        javaHome: state.settings ? state.settings.javaHome : ""
      }),
      toggleProjectBuildMode: async () => {
        await toggleBuildMode();
        if (settingsView && isVirtualTab(state.active)) {
          settingsView.syncFromPayload({ values: state.settings });
        }
      },
      verifyProject: () => openVerifyModal().catch((e) => toast(e.message)),
      exportStandardJava: () => openExportStandardModal().catch((e) => toast(e.message)),
      clearDismissedFixes: () => {
        if (window.LarkIntel) {
          window.LarkIntel.Dismissals.clearAll();
          window.LarkIntel.FailedFixes.clearAll();
        }
        renderProblems();
        if (window.LarkQuickFixUI && cm) window.LarkQuickFixUI.updateLightbulb(cm, state.active, allProblems());
        toast("Cleared all dismissed and failed Quick Fix entries.");
      },
      restartIntelEngine: async () => {
        await api("POST", "/api/intel/restart", {});
        toast("Java intelligence engine restarted.");
        await runCompileCheck();
      },
      getGithubSummary: () => ({
        signedIn: Boolean(state.settings && state.settings.tokenSet),
        login: state.settings?.githubLogin || "",
        target: githubTarget ? `${githubTarget.owner}/${githubTarget.repo} (${githubTarget.branch || "main"})` : ""
      }),
      openGithubConnect: () => openDrawer(),
      getUpdateStatus: () => lastUpdateStatusText || "Click Check now to inspect release feed.",
      checkUpdates: () => checkUpdates(true),
      fetchNativeStatus: () => api("GET", "/api/native/status"),
      clearCaches: async (target) => {
        const res = await api("POST", "/api/cache/clear", { target: target || "all" });
        toast("Cleared cached project builds.");
        return res;
      },
      getRecordingCmdId: () => workspaceCtrl?.getRecordingCmdId?.() || null,
      toggleRecordShortcut: (cmdId, cb) => workspaceCtrl?.toggleRecordShortcut?.(cmdId, cb) || false,
      setCustomShortcut: (cmdId, chord, cb) => workspaceCtrl?.setCustomShortcut?.(cmdId, chord, cb),
      resetShortcut: (cmdId) => workspaceCtrl?.resetShortcut?.(cmdId),
      resetAllShortcuts: () => workspaceCtrl?.resetAllShortcuts?.(),
      persistShortcuts: () => workspaceCtrl?.persistShortcuts?.()
    };
  }

  async function boot() {
    await window.LarkBookmarkAnchor.ready;
    try {
      ensureEditor();
      bind();
      if ($("args")) {
        $("args").addEventListener("input", () => { $("args").dataset.fromDefault = "0"; });
      }
      if ($("outdated-close")) {
        $("outdated-close").addEventListener("click", () => tryCloseOutdatedTab());
      }
      let larkVer = "";
      try {
        const health = await api("GET", "/api/health");
        larkVer = health.version || "";
      } catch (_) { /* optional */ }
      claimAndWatchInstance(larkVer);
      state.settings = await api("GET", "/api/settings");
      const edition = state.settings.edition || "portable";
      document.body.classList.toggle("edition-desktop", edition === "desktop");
      document.body.classList.toggle("edition-executable", edition === "executable");
      document.body.classList.toggle("edition-mobile", edition === "mobile");
      applyTheme(state.settings.theme || "lark-dark", false, state.settings);
      applyDisplay({
        fontSize: state.settings.fontSize || 14,
        zoom: state.settings.zoom || 100,
        uiFontSize: state.settings.uiFontSize || 16
      }, false);
      applyAllPanelScalesFromSettings();
      loadRecent();
      applyEditorPrefs(state.settings, false);
      if (state.settings.shareBird && window.LarkBirds?.save) {
        window.LarkBirds.save(state.settings.shareBird);
      }
      if ($("args") && !$("args").value && state.settings.defaultJvmArgs) {
        $("args").value = state.settings.defaultJvmArgs;
        $("args").dataset.fromDefault = "1";
      }
      if ($("terminal-sensitive") && state.settings.terminalPrivateDefault) {
        $("terminal-sensitive").checked = true;
        if ($("terminal-input")) $("terminal-input").type = "password";
      }
      if (window.LarkSettingsView && $("settings-view")) {
        settingsView = window.LarkSettingsView.createSettingsView(createSettingsHost());
        settingsView.mount($("settings-view"), state.settings);
      }
      showGithub();
      const version = (state.settings.javaVersion || "").split(".")[0];
      const bits = [];
      if (larkVer) bits.push(productName(edition) + " " + larkVer);
      if (version) bits.push("Java " + version);
      $("status-java").textContent = bits.join(" · ");
      if ($("status-path") && larkVer) {
        $("status-path").textContent = productName(edition) + " " + larkVer;
      }
      const data = await api("GET", "/api/projects");
      state.projects = data.projects;
      renderProjects();
      const hash = decodeURIComponent((location.hash || "").replace(/^#/, ""));
      const known = (id) => state.projects.some((project) => project.id === id);
      const skipWelcome = (() => {
        try { return localStorage.getItem("lark-skip-welcome") === "1"; } catch (e) { return false; }
      })();
      const restoreLast = !state.settings || state.settings.restoreLastSession !== false;
      const id = known(hash) ? hash : (restoreLast && skipWelcome && known(state.settings.lastProject) ? state.settings.lastProject : "");
      $("boot").hidden = true;
      const restored = await maybeRestoreRecovery();
      if (!restored) {
        if (id) {
          try { localStorage.setItem("lark-skip-welcome", "1"); } catch (e) {}
          await openProject(id);
        } else if (restoreLast && state.projects.length && known(state.settings.lastProject) && skipWelcome) {
          await openProject(state.settings.lastProject);
        } else {
          showWelcome();
        }
      }
      if (cm && state.active) {
        cm.refresh();
        cm.focus();
      }
      if (workspaceCtrl) {
        await workspaceCtrl.init();
      }
      window.LarkEditorReady = true;
      document.dispatchEvent(new Event("lark-editor-ready"));
      try { if (localStorage.getItem("lark-scratch-restore-windows") === "1") restoreDetachedScratchWindows(); } catch (_) { /* Storage unavailable. */ }
      checkUpdates(false).catch(() => {});
    } catch (err) {
      $("boot").textContent = err.message || "Lark couldn't open.";
    }
  }

  window.LarkEditorShare = {
    editor: () => cm,
    current: () => ({ path: state.active, doc: docs.get(state.active), project: state.project?.id }),
    notice: toast,
    flush: flushSaves,
    async saveCopy(name, files) {
      if (!files.length) throw new Error("There are no shared files to save.");
      const result = await api("POST", "/api/import", {name: name + " copy", files});
      toast("Saved a project copy. You can open it from Choose project.");
      return result.id;
    },
    async prepareHost(id) { if (state.project?.id !== id) await openProject(id); setSplit(false, "a"); },
    async guest(name, files) {
      await flushSaves(); sharePreviousProject = state.project?.id; sharedGuest = true; sharedRunTrusted = false;
      state.project = { id: "share-remote", name: "Share · " + name, mainClass: "", path: "Encrypted LAN session" };
      state.files = files.map(file => ({ path: file.path, content: "" })); state.dirs = [];
      state.open = []; state.active = null; state.selected = null; state.dirty.clear();
      state.timers.forEach(clearTimeout); state.timers.clear(); docs.clear(); parsedCache.clear();
      setSplit(false, "a"); hideWelcome(); renderTree(); renderMains(); renderTabs();
      if (state.files.length) openPath(state.files[0].path);
    },
    async leave() {
      state.dirty.clear();
      if (sharedGuest) {
        sharedGuest = false;
        const prior = sharePreviousProject; sharePreviousProject = null;
        state.project = null; state.active = null; state.files = []; docs.clear();
        if (prior) await openProject(prior); else { showWelcome(); renderTree(); }
      } else if (state.project) {
        const id = state.project.id;
        state.active = null;
        await openProject(id);
      }
    },
    openCopy: id => refreshProjects(id),
    open: path => openPath(path),
    updated(path, text) { const file = fileByPath(path); if (file) file.content = text; state.dirty.delete(path); renderTabs(); setSaveStatus("Shared · synchronized"); }
  };
  window.LarkDesktopHost = {
    async onCloseRequested() {
      try {
        if (settingsView && typeof settingsView.flushPending === "function") {
          await settingsView.flushPending();
        }
        await flushSaves();
        if (state.dirty && state.dirty.size > 0) {
          const names = Array.from(state.dirty).slice(0, 4).map((p) => p.split("/").pop()).join(", ");
          const saveAndQuit = window.confirm(`Save changes to ${names} before closing Lark?`);
          if (saveAndQuit) {
            await flushSaves();
          }
        }
      } catch (_) {}
      if (window.ipc && typeof window.ipc.postMessage === "function") {
        window.ipc.postMessage(JSON.stringify({ type: "closeApproved" }));
      }
    }
  };
  window.addEventListener("beforeunload", () => {
    try {
      if (settingsView && typeof settingsView.flushPending === "function") {
        settingsView.flushPending();
      }
      if (state.settings) {
        fetch("/api/settings", {
          method: "PUT",
          keepalive: true,
          headers: { "Content-Type": "application/json", "X-Lark": "1" },
          body: JSON.stringify(state.settings),
        }).catch(() => {});
      }
    } catch (_) {}
  });
  $("extensions-open")?.addEventListener("click",()=>openExtensions());
  window.LarkExtensions.refresh().then(()=>{if(state.active&&cm)cm.setOption("mode",modeFor(state.active));if(state.activeB&&cmB)cmB.setOption("mode",modeFor(state.activeB));}).catch(()=>{});
  boot();
})();
