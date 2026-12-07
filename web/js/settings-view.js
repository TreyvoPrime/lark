/* Lark Integrated Settings Workspace — Registry-Driven Desktop Preferences */
(function (root) {
  "use strict";

  const CATEGORY_ICONS = {
    general: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2 3.5A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-9Zm1.5-.2a.3.3 0 0 0-.3.3v2.4h9.6V3.5a.3.3 0 0 0-.3-.3h-9Zm9.3 3.9H3.2v5.3a.3.3 0 0 0 .3.3h9a.3.3 0 0 0 .3-.3V7.2Z"/></svg>',
    appearance: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.5a6.5 6.5 0 1 0 3.25 12.13c.72-.42.73-1.41.18-1.97-.39-.4-.25-1.16.32-1.16H13a1.5 1.5 0 0 0 1.5-1.5A6.5 6.5 0 0 0 8 1.5Zm-3 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm2-3a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm3 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm2 3a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>',
    editor: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M5.2 4.3a.7.7 0 0 1 0 1L2.6 8l2.6 2.7a.7.7 0 1 1-1 1L1 8.5a.7.7 0 0 1 0-1l3.2-3.2a.7.7 0 0 1 1 0Zm5.6 0a.7.7 0 0 1 1 0L15 7.5a.7.7 0 0 1 0 1l-3.2 3.2a.7.7 0 1 1-1-1L13.4 8l-2.6-2.7a.7.7 0 0 1 0-1Zm-1.4-.9a.7.7 0 0 1 .4.9l-2.2 7.8a.7.7 0 1 1-1.3-.4l2.2-7.8a.7.7 0 0 1 .9-.5Z"/></svg>',
    java: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3.2 6h8.1a2.5 2.5 0 0 1 0 5H10v1.2A2.3 2.3 0 0 1 7.7 14H5.3A2.3 2.3 0 0 1 3 11.7V6.2c0-.1.1-.2.2-.2Zm8.1 3.7a1.2 1.2 0 1 0 0-2.4H10v2.4h1.3ZM5.6 1.6c.8.8.4 1.8-.3 2.5-.5.5-.6.9-.1 1.4h-1c-.7-.8-.5-1.6.1-2.2.5-.5.7-1 .2-1.7h1.1Zm3 0c.8.8.4 1.8-.3 2.5-.5.5-.6.9-.1 1.4h-1c-.7-.8-.5-1.6.1-2.2.5-.5.7-1 .2-1.7h1.1Z"/></svg>',
    intel: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.5a4.5 4.5 0 0 0-2.7 8.1c.4.3.7.8.7 1.3v.6h4v-.6c0-.5.3-1 .7-1.3A4.5 4.5 0 0 0 8 1.5ZM6.2 12.7h3.6v.8a1.2 1.2 0 0 1-1.2 1.2H7.4a1.2 1.2 0 0 1-1.2-1.2v-.8Z"/></svg>',
    shortcuts: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2 3.5A1.5 1.5 0 0 0 .5 5v6A1.5 1.5 0 0 0 2 12.5h12A1.5 1.5 0 0 0 15.5 11V5A1.5 1.5 0 0 0 14 3.5H2ZM3 6h1.5v1.5H3V6Zm2.5 0H7v1.5H5.5V6Zm2.5 0h1.5v1.5H8V6Zm2.5 0H13v1.5h-2.5V6ZM3 9h2v1.5H3V9Zm3 0h4v1.5H6V9Zm5 0h2v1.5h-2V9Z"/></svg>',
    terminal: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2 3a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 2 13h12a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 14 3H2Zm2.3 2.5L7 8 4.3 10.5l-.9-.9L5.1 8 3.4 6.4l.9-.9ZM8 10h4v1.2H8V10Z"/></svg>',
    collab: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M5.5 7.5a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5Zm5.5 0a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM1.8 12.6C2.1 10.6 3.7 9.5 5.5 9.5s3.4 1.1 3.7 3.1a.4.4 0 0 1-.4.4H2.2a.4.4 0 0 1-.4-.4Zm8.6.4a4.2 4.2 0 0 0-.5-2c.3-.3.8-.5 1.4-.5 1.3 0 2.5.8 2.8 2.1a.35.35 0 0 1-.35.4H10.4Z"/></svg>',
    account: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.2" r="2.6" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M2.8 13.5c.7-2.4 2.7-3.7 5.2-3.7s4.5 1.3 5.2 3.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>',
    save: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M2.5 2A1.5 1.5 0 0 0 1 3.5v9A1.5 1.5 0 0 0 2.5 14h11a1.5 1.5 0 0 0 1.5-1.5V5.2a1.5 1.5 0 0 0-.44-1.06l-1.7-1.7A1.5 1.5 0 0 0 11.8 2H2.5Zm1.7 1.2h5.6V6H4.2V3.2Zm.8 5.6h6v4H5v-4Z"/></svg>',
    advanced: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M9.4 1.7a1 1 0 0 0-1.8 0l-.5 1.1a4.7 4.7 0 0 0-1.4.6l-1.1-.4a1 1 0 0 0-1.3.7l-.4 1.1a1 1 0 0 0 .5 1.2l1 .6a5 5 0 0 0 0 1.4l-1 .6a1 1 0 0 0-.5 1.2l.4 1.1a1 1 0 0 0 1.3.7l1.1-.4c.4.3.9.5 1.4.6l.5 1.1a1 1 0 0 0 1.8 0l.5-1.1c.5-.1 1-.3 1.4-.6l1.1.4a1 1 0 0 0 1.3-.7l.4-1.1a1 1 0 0 0-.5-1.2l-1-.6a5 5 0 0 0 0-1.4l1-.6a1 1 0 0 0 .5-1.2l-.4-1.1a1 1 0 0 0-1.3-.7l-1.1.4a4.7 4.7 0 0 0-1.4-.6l-.5-1.1ZM8.5 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z"/></svg>'
  };

  const FONT_PREVIEW_STACKS = {
    jetbrains: '"JetBrains Mono", "Cascadia Mono", ui-monospace, monospace',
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
    cascadia: '"Cascadia Code", "JetBrains Mono", ui-monospace, monospace',
    aptos: '"Aptos Mono", "JetBrains Mono", ui-monospace, monospace',
    lucida: '"Lucida Console", "Courier New", monospace',
    consolas: 'Consolas, Menlo, Monaco, "Courier New", monospace',
    system: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
  };

  const LINE_HEIGHT_NUMS = { tight: "1.45", balanced: "1.6", relaxed: "1.78" };

  /** Pure-JS fuzzy matcher returning a numeric relevance score (> 0 means match). */
  function scoreMatch(text, queryTokens) {
    if (!queryTokens.length) return 1;
    const hay = String(text || "").toLowerCase();
    let total = 0;
    for (const tok of queryTokens) {
      if (!tok) continue;
      if (hay === tok) {
        total += 120;
        continue;
      }
      const idx = hay.indexOf(tok);
      if (idx === 0) {
        total += 90;
        continue;
      }
      if (idx > 0) {
        const boundary = /[\s._-]/.test(hay[idx - 1]);
        total += boundary ? 70 : 45;
        continue;
      }
      // Subsequence fuzzy fallback for typos/abbreviations
      let qi = 0;
      let run = 0;
      let subScore = 0;
      for (let i = 0; i < hay.length && qi < tok.length; i++) {
        if (hay[i] === tok[qi]) {
          qi++;
          run++;
          subScore += run * 2;
        } else {
          run = 0;
        }
      }
      if (qi < tok.length) return 0;
      total += Math.min(35, subScore);
    }
    return total;
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function createSettingsView(hostApi) {
    const host = hostApi || {};
    let container = null;
    let registry = { categories: [], settings: [] };
    let values = {};
    let envMeta = {};
    let activeCategory = "general";
    let categoryBeforeSearch = null;
    let searchQuery = "";
    let themeModeFilter = "all";
    let shortcutCategoryFilter = "all";
    let pendingPatch = {};
    let persistTimer = null;
    let scrollPositions = Object.create(null);
    let highlightKeyTimer = null;
    let cachedNativeStatus = null;

    const listeners = new Map();
    function on(eventName, fn) {
      if (!listeners.has(eventName)) listeners.set(eventName, new Set());
      listeners.get(eventName).add(fn);
      return () => listeners.get(eventName)?.delete(fn);
    }
    function emit(eventName, detail) {
      const set = listeners.get(eventName);
      if (set) {
        set.forEach((fn) => {
          try { fn(detail); } catch (_) {}
        });
      }
    }

    function readEffectiveValue(meta) {
      if (!meta) return undefined;
      if (meta.scope === "workspace" && typeof host.getWorkspaceValue === "function") {
        const v = host.getWorkspaceValue(meta.key);
        if (v !== undefined) return v;
      }
      if (Object.prototype.hasOwnProperty.call(values, meta.key)) return values[meta.key];
      return meta.default;
    }

    function isModified(meta) {
      if (!meta) return false;
      const cur = readEffectiveValue(meta);
      if (meta.kind === "select" || meta.kind === "theme") {
        return String(cur ?? "") !== String(meta.default ?? "");
      }
      if (meta.kind === "number" || meta.kind === "slider") {
        return Number(cur) !== Number(meta.default);
      }
      if (meta.kind === "toggle") {
        return Boolean(cur) !== Boolean(meta.default);
      }
      return String(cur ?? "") !== String(meta.default ?? "");
    }

    function countCategoryModified(catId) {
      let n = 0;
      for (const m of registry.settings) {
        if (m.category === catId && isModified(m)) n++;
      }
      if (catId === "shortcuts" && root.LarkCommands && typeof root.LarkCommands.all === "function") {
        for (const cmd of root.LarkCommands.all()) {
          if (!cmd.native && cmd.modified) n++;
        }
      }
      return n;
    }

    function validateLocally(meta, rawVal) {
      if (!meta) return rawVal;
      if (meta.kind === "toggle") return Boolean(rawVal);
      if (meta.kind === "number" || meta.kind === "slider") {
        const parsed = Number(rawVal);
        if (!Number.isFinite(parsed)) return Number(meta.default);
        const min = Number.isFinite(meta.min) ? meta.min : parsed;
        const max = Number.isFinite(meta.max) ? meta.max : parsed;
        return Math.max(min, Math.min(max, Math.round(parsed)));
      }
      if (meta.kind === "select" && Array.isArray(meta.options) && meta.options.length) {
        const str = String(rawVal ?? "");
        const hit = meta.options.find((o) => String(o.value) === str);
        if (!hit) return meta.default;
        return typeof meta.default === "number" ? Number(hit.value) : hit.value;
      }
      return rawVal;
    }

    function flushPending() {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      const keys = Object.keys(pendingPatch);
      if (!keys.length) return Promise.resolve();
      const batch = pendingPatch;
      pendingPatch = {};
      if (typeof host.saveSettingsPatch === "function") {
        return Promise.resolve(host.saveSettingsPatch(batch)).then((res) => {
          if (res && res.values) Object.assign(values, res.values);
          refreshModifiedIndicators();
          return res;
        }).catch((err) => {
          if (typeof host.toast === "function") host.toast(err.message || "Failed to save settings.");
        });
      }
      return Promise.resolve();
    }

    function schedulePersist(patch, debounceMs) {
      Object.assign(pendingPatch, patch);
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = setTimeout(() => {
        flushPending();
      }, typeof debounceMs === "number" ? debounceMs : 120);
    }

    function updateSetting(meta, newValue, opts) {
      const options = opts || {};
      const validVal = validateLocally(meta, newValue);
      if (meta.scope === "workspace") {
        if (typeof host.applyWorkspaceValue === "function") {
          host.applyWorkspaceValue(meta.key, validVal);
        }
        emit("workspace.layout.changed", { key: meta.key, value: validVal });
      } else {
        values[meta.key] = validVal;
        if (typeof host.applySettingImmediate === "function") {
          host.applySettingImmediate(meta.key, validVal, Object.assign({}, values));
        }
        if (options.persist !== false) {
          schedulePersist({ [meta.key]: validVal }, options.debounceMs ?? 0);
        }
        emit("settings.changed", { key: meta.key, value: validVal, values: Object.assign({}, values) });
        if (["theme", "syntaxTheme", "accentColor", "themeSync", "lightThemePref", "darkThemePref", "uiDensity", "uiFontSize"].includes(meta.key)) {
          emit("theme.changed", { key: meta.key, value: validVal });
        }
        if (meta.category === "editor" || meta.key === "zoom") {
          emit("editor.preferences.changed", { key: meta.key, value: validVal });
        }
      }
      updateLivePreviews();
      syncControlElement(meta.key, validVal);
      refreshModifiedIndicators();
    }

    async function resetSingle(meta) {
      if (!meta) return;
      if (meta.scope === "workspace") {
        updateSetting(meta, meta.default);
        return;
      }
      if (typeof host.resetSettings === "function") {
        try {
          const res = await host.resetSettings("single", meta.key);
          if (res && res.values) values = Object.assign({}, values, res.values);
          if (typeof host.applySettingImmediate === "function") {
            host.applySettingImmediate(meta.key, readEffectiveValue(meta), Object.assign({}, values));
          }
          emit("settings.changed", { key: meta.key, value: readEffectiveValue(meta), reset: true });
          renderBody();
          refreshModifiedIndicators();
          return;
        } catch (_) {}
      }
      updateSetting(meta, meta.default, { debounceMs: 0 });
      renderBody();
    }

    async function resetCategory(catId) {
      if (!catId) return;
      if (catId === "shortcuts") {
        if (typeof host.resetAllShortcuts === "function") {
          host.resetAllShortcuts();
          emit("keybindings.changed", {});
          renderBody();
          refreshModifiedIndicators();
        }
        return;
      }
      if (typeof host.resetSettings === "function") {
        try {
          const res = await host.resetSettings("category", catId);
          if (res && res.values) values = Object.assign({}, values, res.values);
        } catch (_) {}
      } else {
        for (const m of registry.settings) {
          if (m.category === catId && m.scope === "global") values[m.key] = m.default;
        }
      }
      if (catId === "general" && typeof host.applyWorkspaceValue === "function") {
        host.applyWorkspaceValue("workspaceMode", "developer");
      }
      if (typeof host.applyAllSettings === "function") {
        host.applyAllSettings(Object.assign({}, values));
      }
      emit("settings.changed", { category: catId, reset: true, values: Object.assign({}, values) });
      renderBody();
      refreshModifiedIndicators();
    }

    async function resetAllPreferences() {
      const ok = typeof host.confirmAction === "function"
        ? await host.confirmAction({
            title: "Reset all preferences?",
            note: "Restores all IDE, editor, theme, Java, terminal, collaboration, and save settings to defaults. Your projects, source files, GitHub sign-in, and Recent list will not be deleted.",
            ok: "Reset Preferences"
          })
        : true;
      if (!ok) return;
      if (typeof host.resetSettings === "function") {
        try {
          const res = await host.resetSettings("all", "");
          if (res && res.values) values = Object.assign({}, values, res.values);
        } catch (_) {}
      } else {
        for (const m of registry.settings) {
          if (m.scope === "global") values[m.key] = m.default;
        }
      }
      if (typeof host.applyAllSettings === "function") {
        host.applyAllSettings(Object.assign({}, values));
      }
      emit("settings.changed", { reset: "all", values: Object.assign({}, values) });
      renderBody();
      refreshModifiedIndicators();
      if (typeof host.toast === "function") host.toast("Preferences restored to defaults.");
    }

    function syncControlElement(key, val) {
      if (!container) return;
      container.querySelectorAll(`[data-setting-key="${key}"]`).forEach((row) => {
        const mod = isModified(registry.settings.find((m) => m.key === key));
        row.classList.toggle("is-modified", mod);
        const resetBtn = row.querySelector(".sv-row-reset");
        if (resetBtn) {
          resetBtn.hidden = !mod;
          resetBtn.tabIndex = mod ? 0 : -1;
        }
        const ctrl = row.querySelector("[data-sv-control]");
        if (!ctrl) return;
        const kind = ctrl.dataset.svControl;
        if (kind === "toggle") {
          const on = Boolean(val);
          ctrl.setAttribute("aria-checked", on ? "true" : "false");
          ctrl.classList.toggle("is-on", on);
        } else if (kind === "select" || kind === "text") {
          if (ctrl.value !== String(val ?? "")) ctrl.value = String(val ?? "");
        } else if (kind === "number") {
          const numInp = ctrl.querySelector(".sv-stepper-input");
          if (numInp && document.activeElement !== numInp) numInp.value = String(val ?? "");
        } else if (kind === "slider") {
          const range = ctrl.querySelector(".sv-range");
          const out = ctrl.querySelector(".sv-slider-val");
          const meta = registry.settings.find((m) => m.key === key);
          if (range && range.value !== String(val ?? "")) range.value = String(val ?? "");
          if (range && meta) updateSliderFill(range, Number(val), meta.min, meta.max);
          if (out && meta) out.textContent = String(val) + (meta.unit || "");
        } else if (kind === "accent") {
          syncAccentControl(ctrl, String(val || "match"));
        }
      });
    }

    function updateSliderFill(range, val, min, max) {
      const span = Math.max(1, (max || 100) - (min || 0));
      const pct = Math.max(0, Math.min(100, (((val || 0) - (min || 0)) / span) * 100));
      range.style.setProperty("--sv-pct", pct + "%");
    }

    function syncAccentControl(ctrl, accentVal) {
      ctrl.querySelectorAll(".sv-accent-swatch").forEach((sw) => {
        const on = sw.dataset.accent === accentVal;
        sw.classList.toggle("is-active", on);
        sw.setAttribute("aria-pressed", on ? "true" : "false");
      });
      const picker = ctrl.querySelector(".sv-accent-picker");
      if (picker && (root.LarkThemes || root.LarkChromatic)) {
        const eff = Object.assign({}, values, { accentColor: accentVal });
        const resolved = (root.LarkThemes || root.LarkChromatic).resolveTheme(eff);
        const hex = (resolved && resolved.tokens && resolved.tokens.application && resolved.tokens.application.accent) || "#4EC4B4";
        picker.value = hex.slice(0, 7);
      }
    }

    function buildControl(meta) {
      const cur = readEffectiveValue(meta);
      if (meta.kind === "toggle") {
        const btn = el("button", "sv-switch" + (cur ? " is-on" : ""));
        btn.type = "button";
        btn.setAttribute("role", "switch");
        btn.setAttribute("aria-checked", cur ? "true" : "false");
        btn.setAttribute("aria-label", meta.label);
        btn.dataset.svControl = "toggle";
        const track = el("span", "sv-switch-track");
        track.innerHTML = '<span class="sv-switch-check" aria-hidden="true">✓</span><span class="sv-switch-thumb" aria-hidden="true"></span>';
        btn.appendChild(track);
        btn.addEventListener("click", () => {
          const next = btn.getAttribute("aria-checked") !== "true";
          updateSetting(meta, next);
        });
        return btn;
      }
      if (meta.kind === "select" || meta.kind === "theme") {
        const wrap = el("div", "sv-select-wrap");
        const sel = document.createElement("select");
        sel.className = "sv-select";
        sel.setAttribute("aria-label", meta.label);
        sel.dataset.svControl = "select";
        (meta.options || []).forEach((opt) => {
          const o = document.createElement("option");
          o.value = String(opt.value);
          o.textContent = opt.label;
          sel.appendChild(o);
        });
        sel.value = String(cur ?? meta.default ?? "");
        sel.addEventListener("change", () => {
          updateSetting(meta, sel.value);
          if (meta.key === "theme") syncThemeGallerySelection();
        });
        wrap.appendChild(sel);
        return wrap;
      }
      if (meta.kind === "number") {
        const box = el("div", "sv-stepper");
        box.dataset.svControl = "number";
        const step = meta.step || 1;
        const min = Number.isFinite(meta.min) ? meta.min : 0;
        const max = Number.isFinite(meta.max) ? meta.max : 99999;

        const minus = el("button", "sv-stepper-btn", "−");
        minus.type = "button";
        minus.setAttribute("aria-label", "Decrease " + meta.label);

        const inp = document.createElement("input");
        inp.type = "number";
        inp.className = "sv-stepper-input";
        inp.min = String(min);
        inp.max = String(max);
        inp.step = String(step);
        inp.value = String(cur ?? meta.default ?? 0);
        inp.setAttribute("aria-label", meta.label);

        const plus = el("button", "sv-stepper-btn", "+");
        plus.type = "button";
        plus.setAttribute("aria-label", "Increase " + meta.label);

        minus.addEventListener("click", () => {
          const curVal = Number(readEffectiveValue(meta)) || Number(meta.default);
          updateSetting(meta, Math.max(min, curVal - step));
        });
        plus.addEventListener("click", () => {
          const curVal = Number(readEffectiveValue(meta)) || Number(meta.default);
          updateSetting(meta, Math.min(max, curVal + step));
        });
        inp.addEventListener("change", () => {
          updateSetting(meta, Number(inp.value));
        });

        box.append(minus, inp);
        if (meta.unit) box.appendChild(el("span", "sv-stepper-unit", meta.unit));
        box.appendChild(plus);
        return box;
      }
      if (meta.kind === "slider") {
        const box = el("div", "sv-slider");
        box.dataset.svControl = "slider";
        const min = Number.isFinite(meta.min) ? meta.min : 0;
        const max = Number.isFinite(meta.max) ? meta.max : 100;
        const step = meta.step || 1;

        const range = document.createElement("input");
        range.type = "range";
        range.className = "sv-range";
        range.min = String(min);
        range.max = String(max);
        range.step = String(step);
        range.value = String(cur ?? meta.default ?? min);
        range.setAttribute("aria-label", meta.label);
        updateSliderFill(range, Number(range.value), min, max);

        const out = el("span", "sv-slider-val", range.value + (meta.unit || ""));

        range.addEventListener("input", () => {
          const n = Number(range.value);
          updateSliderFill(range, n, min, max);
          out.textContent = String(n) + (meta.unit || "");
          updateSetting(meta, n, { persist: false });
        });
        range.addEventListener("change", () => {
          updateSetting(meta, Number(range.value), { debounceMs: 80 });
        });
        box.append(range, out);
        return box;
      }
      if (meta.kind === "accent") {
        const box = el("div", "sv-accent-group");
        box.dataset.svControl = "accent";
        const presets = ((root.LarkThemes || root.LarkChromatic) && (root.LarkThemes || root.LarkChromatic).ACCENT_PRESETS) || {
          match: { label: "Theme Default", hex: null },
          teal: { label: "Teal", hex: "#43BEB0" },
          blue: { label: "Blue", hex: "#3B82F6" },
          violet: { label: "Violet", hex: "#8B5CF6" },
          emerald: { label: "Emerald", hex: "#10B981" },
          rose: { label: "Rose", hex: "#E11D48" },
          amber: { label: "Amber", hex: "#D97706" },
          neutral: { label: "Steel", hex: "#64748B" }
        };
        Object.entries(presets).forEach(([key, preset]) => {
          const sw = el("button", "sv-accent-swatch");
          sw.type = "button";
          sw.dataset.accent = key;
          sw.title = preset.label;
          sw.setAttribute("aria-label", "Accent: " + preset.label);
          sw.style.background = preset.hex
            ? preset.hex
            : "conic-gradient(#4EC4B4, #5E9BFF, #D595D8, #E38554, #4EC4B4)";
          sw.addEventListener("click", () => updateSetting(meta, key));
          box.appendChild(sw);
        });
        const picker = document.createElement("input");
        picker.type = "color";
        picker.className = "sv-accent-picker";
        picker.title = "Custom accent color";
        picker.setAttribute("aria-label", "Custom accent color");
        picker.addEventListener("input", () => {
          updateSetting(meta, picker.value.toUpperCase(), { debounceMs: 180 });
        });
        box.appendChild(picker);
        syncAccentControl(box, String(cur || "match"));
        return box;
      }
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "sv-text-input";
      inp.spellcheck = false;
      inp.autocomplete = "off";
      inp.value = String(cur ?? meta.default ?? "");
      inp.setAttribute("aria-label", meta.label);
      inp.dataset.svControl = "text";
      inp.placeholder = meta.key === "shareDisplayName" ? "Your name"
        : meta.key === "defaultJvmArgs" ? "e.g. --enable-preview"
        : meta.key === "updateFeed" ? "https://.../update.json" : "";
      inp.addEventListener("change", () => {
        updateSetting(meta, inp.value.trim(), { debounceMs: 0 });
      });
      return inp;
    }

    function createSettingRow(meta, opts) {
      const options = opts || {};
      const row = el("div", "sv-row");
      row.dataset.settingKey = meta.key;
      row.dataset.settingId = meta.id;
      const mod = isModified(meta);
      if (mod) row.classList.add("is-modified");

      const info = el("div", "sv-row-info");
      const titleLine = el("div", "sv-row-title-line");
      titleLine.appendChild(el("span", "sv-row-label", meta.label));
      const modDot = el("span", "sv-mod-dot");
      modDot.title = "Modified from default";
      modDot.setAttribute("aria-label", "Modified from default");
      titleLine.appendChild(modDot);
      if (meta.requiresRestart) {
        titleLine.appendChild(el("span", "sv-restart-pill", "Restart required"));
      }
      info.appendChild(titleLine);
      if (meta.description) {
        info.appendChild(el("p", "sv-row-desc", meta.description));
      }

      const right = el("div", "sv-row-control");
      right.appendChild(buildControl(meta));

      const resetBtn = el("button", "sv-row-reset", "↺");
      resetBtn.type = "button";
      resetBtn.title = "Reset to default";
      resetBtn.setAttribute("aria-label", "Reset " + meta.label + " to default");
      resetBtn.hidden = !mod;
      resetBtn.tabIndex = mod ? 0 : -1;
      resetBtn.addEventListener("click", () => resetSingle(meta));
      right.appendChild(resetBtn);

      if (options.searchJump) {
        const jumpBtn = el("button", "sv-jump-btn", "Show");
        jumpBtn.type = "button";
        jumpBtn.title = "Jump to " + meta.category;
        jumpBtn.addEventListener("click", () => jumpToSetting(meta.category, meta.key));
        right.appendChild(jumpBtn);
      }

      row.append(info, right);
      return row;
    }

    function jumpToSetting(catId, settingKey) {
      searchQuery = "";
      const searchEl = container ? container.querySelector("#sv-search") : null;
      if (searchEl) searchEl.value = "";
      categoryBeforeSearch = null;
      selectCategory(catId);
      requestAnimationFrame(() => {
        if (!container) return;
        const target = container.querySelector(`.sv-row[data-setting-key="${settingKey}"]`);
        if (!target) return;
        const body = container.querySelector(".sv-content");
        if (body && typeof body.scrollTo === "function") {
          const top = Math.max(0, (target.offsetTop || 0) - Math.max(40, (body.clientHeight || 400) * 0.25));
          body.scrollTo({ top, behavior: "smooth" });
        } else if (typeof target.scrollIntoView === "function") {
          target.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        target.classList.add("is-search-hit");
        if (highlightKeyTimer) clearTimeout(highlightKeyTimer);
        highlightKeyTimer = setTimeout(() => {
          target.classList.remove("is-search-hit");
        }, 1800);
      });
    }

    function buildLivePreview(titleText) {
      const card = el("div", "sv-preview-box");
      const bar = el("div", "sv-preview-bar");
      bar.appendChild(el("span", "sv-preview-title", titleText || "Player.java — Live Preview"));
      bar.appendChild(el("span", "sv-preview-meta", ""));
      const code = el("pre", "sv-preview-code");
      card.append(bar, code);
      renderPreviewCode(card);
      return card;
    }

    function renderPreviewCode(card) {
      if (!card) return;
      const code = card.querySelector(".sv-preview-code");
      const metaEl = card.querySelector(".sv-preview-meta");
      if (!code) return;
      const effTheme = (root.LarkThemes || root.LarkChromatic) ? (root.LarkThemes || root.LarkChromatic).resolveTheme(values) : null;
      const edT = effTheme && effTheme.tokens ? effTheme.tokens.editor : null;
      const synT = effTheme && effTheme.tokens ? effTheme.tokens.syntax : null;
      const family = FONT_PREVIEW_STACKS[values.fontFamily] || FONT_PREVIEW_STACKS.jetbrains;
      const size = Math.max(10, Math.min(28, Number(values.fontSize) || 14));
      const lh = LINE_HEIGHT_NUMS[values.editorLineHeight] || "1.6";
      const italicComments = values.commentItalics !== false ? "italic" : "normal";
      const italicParams = values.paramItalics ? "italic" : "normal";
      const indentCols = Number(values.indentSize) || 4;
      const guides = values.indentGuides !== false;
      const rainbow = values.rainbowBrackets !== false;

      if (edT) {
        code.style.background = edT.editorBg;
        code.style.color = edT.editorFg;
      }
      code.style.fontFamily = family;
      code.style.fontSize = size + "px";
      code.style.lineHeight = lh;
      code.style.fontVariantLigatures = values.ligatures !== false ? "normal" : "none";

      if (metaEl) {
        const tName = (effTheme && effTheme.name) || (values.theme || "Lark Dark");
        metaEl.textContent = `${tName} · ${size}px`;
      }

      const c = (key, fallback) => (synT && synT[key]) || fallback;
      const b = (depth, ch) => {
        if (!rainbow) return ch;
        const col = c("bracket" + (((depth - 1) % 6) + 1), "#E5C07B");
        return `<span style="color:${col};font-weight:600">${ch}</span>`;
      };
      const indentUnit = guides
        ? `<span class="sv-guide-col" style="border-left:1px solid ${(edT && edT.indentGuide) || "rgba(130,145,170,0.22)"}">${" ".repeat(indentCols)}</span>`
        : " ".repeat(indentCols);

      const lines = [
        `<span style="color:${c("comment", "#6e788a")};font-style:${italicComments}">// Live Java typography &amp; syntax preview</span>`,
        `<span style="color:${c("modifier", "#e09768")}">public</span> <span style="color:${c("keyword", "#c996e8")}">class</span> <span style="color:${c("classType", "#e6c17a")}">Player</span> ${b(1, "{")}`,
        `${indentUnit}<span style="color:${c("modifier", "#e09768")}">private</span> <span style="color:${c("primitive", "#56b6c2")}">int</span> <span style="color:${c("field", "#e07b7b")}">score</span> <span style="color:${c("operator", "#90c8d4")}">=</span> <span style="color:${c("number", "#e09e6b")}">10</span>;`,
        ``,
        `${indentUnit}<span style="color:${c("modifier", "#e09768")}">public</span> <span style="color:${c("primitive", "#56b6c2")}">void</span> <span style="color:${c("method", "#6eb4fa")}">play</span>${b(2, "(")}<span style="color:${c("primitive", "#56b6c2")}">int</span> <span style="color:${c("parameter", "#dfb07c")};font-style:${italicParams}">bonus</span>${b(2, ")")} ${b(2, "{")}`,
        `${indentUnit}${indentUnit}<span style="color:${c("control", "#df7d98")}">if</span> ${b(3, "(")}<span style="color:${c("field", "#e07b7b")}">score</span> <span style="color:${c("operator", "#90c8d4")}">&gt;=</span> <span style="color:${c("number", "#e09e6b")}">10</span>${b(3, ")")} ${b(3, "{")}`,
        `${indentUnit}${indentUnit}${indentUnit}<span style="color:${c("classType", "#e6c17a")}">System</span>.<span style="color:${c("staticField", "#ec8c74")}">out</span>.<span style="color:${c("method", "#6eb4fa")}">println</span>${b(4, "(")}<span style="color:${c("string", "#96cc78")}">"You win! -> "</span> <span style="color:${c("operator", "#90c8d4")}">+</span> <span style="color:${c("parameter", "#dfb07c")};font-style:${italicParams}">bonus</span>${b(4, ")")};`,
        `${indentUnit}${indentUnit}${b(3, "}")}`,
        `${indentUnit}${b(2, "}")}`,
        `${b(1, "}")}`
      ];
      code.innerHTML = lines.map((ln, idx) =>
        `<div class="sv-preview-line">${values.lineNumbers !== false ? `<span class="sv-preview-ln">${idx + 1}</span>` : ""}<span class="sv-preview-src">${ln || " "}</span></div>`
      ).join("");
    }

    function updateLivePreviews() {
      if (!container) return;
      container.querySelectorAll(".sv-preview-box").forEach((card) => renderPreviewCode(card));
    }

    function buildThemeBrowserCard() {
      const wrap = el("div", "sv-theme-browser");
      const top = el("div", "sv-theme-browser-head");
      const filterBar = el("div", "sv-segmented");
      ["all", "dark", "light"].forEach((mode) => {
        const b = el("button", "sv-seg-btn" + (themeModeFilter === mode ? " is-active" : ""),
          mode === "all" ? "All" : mode === "dark" ? "Dark" : "Light");
        b.type = "button";
        b.addEventListener("click", () => {
          themeModeFilter = mode;
          renderBody();
        });
        filterBar.appendChild(b);
      });
      const studioBtn = el("button", "sv-btn", "Open Chromatic Studio…");
      studioBtn.type = "button";
      studioBtn.addEventListener("click", () => {
        if (typeof host.openChromaticStudio === "function") host.openChromaticStudio();
      });
      top.append(filterBar, studioBtn);

      const grid = el("div", "sv-theme-strip");
      const chrom = (root.LarkThemes || root.LarkChromatic);
      if (chrom && chrom.THEMES) {
        const ids = (chrom.CURATED_ORDER || Object.keys(chrom.THEMES)).slice();
        if (values.customThemeJson) ids.push("custom");
        const themeMeta = registry.settings.find((m) => m.key === "theme");
        ids.forEach((id) => {
          const def = id === "custom"
            ? (chrom.validateCustomTheme(values.customThemeJson).theme)
            : chrom.THEMES[id];
          if (!def) return;
          if (themeModeFilter !== "all" && def.mode !== themeModeFilter) return;
          const appT = def.tokens.application;
          const wsT = def.tokens.workspace;
          const edT = def.tokens.editor;
          const synT = def.tokens.syntax;

          const tile = el("button", "sv-theme-swatch" + (values.theme === id ? " is-active" : ""));
          tile.type = "button";
          tile.dataset.svTheme = id;

          const mini = el("div", "sv-theme-mini");
          mini.style.background = appT.windowBg;
          mini.innerHTML =
            `<span class="sv-theme-mini-side" style="background:${wsT.sidebarBg};border-right:1px solid ${appT.borderSubtle}"></span>` +
            `<span class="sv-theme-mini-ed" style="background:${edT.editorBg}">` +
            `<i style="background:${synT.keyword}"></i><i style="background:${synT.classType}"></i><i style="background:${synT.string}"></i>` +
            `<b style="background:${appT.accent}"></b>` +
            `</span>`;

          const caption = el("span", "sv-theme-swatch-name", def.name);
          const badge = el("span", "sv-theme-swatch-mode", def.mode);
          tile.append(mini, caption, badge);
          tile.addEventListener("click", () => {
            if (themeMeta) {
              updateSetting(themeMeta, id);
              syncThemeGallerySelection();
            }
          });
          grid.appendChild(tile);
        });
      }
      wrap.append(top, grid);
      return wrap;
    }

    function syncThemeGallerySelection() {
      if (!container) return;
      container.querySelectorAll(".sv-theme-swatch").forEach((sw) => {
        sw.classList.toggle("is-active", sw.dataset.svTheme === values.theme);
      });
    }

    function buildShortcutsCategoryPane(filterText) {
      const box = el("div", "sv-shortcuts-wrap");
      const toolbar = el("div", "sv-shortcuts-bar");

      const filterInp = document.createElement("input");
      filterInp.type = "search";
      filterInp.className = "sv-text-input";
      filterInp.placeholder = "Filter commands or shortcuts…";
      filterInp.value = filterText || "";
      filterInp.setAttribute("aria-label", "Filter keyboard shortcuts");

      const catSel = document.createElement("select");
      catSel.className = "sv-select sv-shortcuts-cat-sel";
      catSel.setAttribute("aria-label", "Filter shortcuts by category");
      const cmdsAll = root.LarkCommands ? root.LarkCommands.all().filter((c) => !c.native) : [];
      const catNames = ["all", ...new Set(cmdsAll.map((c) => c.category).filter(Boolean))];
      catNames.forEach((cn) => {
        const o = document.createElement("option");
        o.value = cn;
        o.textContent = cn === "all" ? "All Categories" : cn;
        catSel.appendChild(o);
      });
      catSel.value = catNames.includes(shortcutCategoryFilter) ? shortcutCategoryFilter : "all";

      const importBtn = el("button", "sv-btn", "Import JSON");
      importBtn.type = "button";
      const importFile = document.createElement("input");
      importFile.type = "file";
      importFile.accept = ".json,application/json";
      importFile.hidden = true;

      const exportBtn = el("button", "sv-btn", "Export JSON");
      exportBtn.type = "button";

      const resetAllBtn = el("button", "sv-btn", "Reset All");
      resetAllBtn.type = "button";

      toolbar.append(filterInp, catSel, importBtn, importFile, exportBtn, resetAllBtn);

      const feedback = el("div", "sv-shortcut-feedback");
      feedback.hidden = true;
      feedback.setAttribute("aria-live", "polite");

      const table = el("div", "sv-shortcuts-table");
      table.setAttribute("role", "table");
      const head = el("div", "sv-shortcuts-row is-head");
      head.append(
        el("span", "", "Command"),
        el("span", "", "Keybinding"),
        el("span", "", "Context"),
        el("span", "", "Category"),
        el("span", "", "Actions")
      );
      table.appendChild(head);

      const rowsHost = el("div", "sv-shortcuts-rows");
      table.appendChild(rowsHost);

      const setFeedback = (txt, kind) => {
        feedback.textContent = txt || "";
        feedback.hidden = !txt;
        feedback.className = "sv-shortcut-feedback" + (kind ? " is-" + kind : "");
      };

      const renderRows = () => {
        rowsHost.replaceChildren();
        const qTokens = String(filterInp.value || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
        const recId = typeof host.getRecordingCmdId === "function" ? host.getRecordingCmdId() : null;
        const list = cmdsAll.filter((c) => {
          if (shortcutCategoryFilter !== "all" && c.category !== shortcutCategoryFilter) return false;
          if (!qTokens.length) return true;
          const hay = `${c.title} ${c.id} ${c.category} ${c.context} ${c.shortcut} ${(c.aliases || []).join(" ")}`;
          return scoreMatch(hay, qTokens) > 0;
        });

        if (!list.length) {
          rowsHost.appendChild(el("div", "sv-empty-note", "No matching commands or keybindings."));
          return;
        }

        list.forEach((cmd) => {
          const r = el("div", "sv-shortcuts-row" + (cmd.modified ? " is-modified" : ""));
          r.dataset.cmdId = cmd.id;

          const nameCell = el("div", "sv-sc-name");
          nameCell.appendChild(el("span", "sv-sc-title", cmd.title));

          const kbdCell = el("div", "sv-sc-kbd-cell");
          const isRec = recId === cmd.id;
          const kbd = el("span", "sv-kbd" + (isRec ? " is-recording" : (!cmd.shortcut ? " is-empty" : "")),
            isRec ? "Press keys…" : (cmd.shortcut || "Unbound"));
          kbdCell.appendChild(kbd);

          const ctxCell = el("span", "sv-sc-ctx", cmd.context || "global");
          const catCell = el("span", "sv-sc-cat", cmd.category || "");

          const actCell = el("div", "sv-sc-actions");
          const recBtn = el("button", "sv-mini-btn", isRec ? "Cancel" : "Record");
          recBtn.type = "button";
          recBtn.addEventListener("click", () => {
            if (typeof host.toggleRecordShortcut === "function") {
              const nowRec = host.toggleRecordShortcut(cmd.id, (msg, kind) => {
                setFeedback(msg, kind);
                renderRows();
              });
              if (nowRec) setFeedback(`Press up to 2 keys for "${cmd.title}" (Esc cancels, Backspace clears).`, "");
              else setFeedback("", "");
              renderRows();
            }
          });

          const clrBtn = el("button", "sv-mini-btn", "Clear");
          clrBtn.type = "button";
          clrBtn.disabled = !cmd.shortcut;
          clrBtn.addEventListener("click", async () => {
            if (typeof host.setCustomShortcut === "function") {
              await host.setCustomShortcut(cmd.id, "", setFeedback);
              emit("keybindings.changed", { id: cmd.id, shortcut: "" });
              renderRows();
              refreshModifiedIndicators();
            }
          });

          const rstBtn = el("button", "sv-mini-btn", "↺");
          rstBtn.type = "button";
          rstBtn.title = "Restore default shortcut";
          rstBtn.disabled = !cmd.modified;
          rstBtn.addEventListener("click", () => {
            if (typeof host.resetShortcut === "function") {
              host.resetShortcut(cmd.id);
              setFeedback(`Restored default shortcut for "${cmd.title}".`, "");
              emit("keybindings.changed", { id: cmd.id, reset: true });
              renderRows();
              refreshModifiedIndicators();
            }
          });

          actCell.append(recBtn, clrBtn, rstBtn);
          r.append(nameCell, kbdCell, ctxCell, catCell, actCell);
          rowsHost.appendChild(r);
        });
      };

      filterInp.addEventListener("input", renderRows);
      catSel.addEventListener("change", () => {
        shortcutCategoryFilter = catSel.value;
        renderRows();
      });
      exportBtn.addEventListener("click", () => {
        const json = JSON.stringify(root.LarkCommands ? root.LarkCommands.exportBindings() : {}, null, 2);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(json).then(() => setFeedback("Copied custom keybindings JSON to clipboard.", ""));
        } else if (typeof host.toast === "function") {
          host.toast("Clipboard unavailable; export failed.");
        }
      });
      importBtn.addEventListener("click", () => importFile.click());
      importFile.addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f || !root.LarkCommands) return;
        try {
          const parsed = JSON.parse(await f.text());
          let applied = 0;
          let rejected = 0;
          for (const [cmdId, chord] of Object.entries(parsed || {})) {
            if (typeof chord !== "string") continue;
            const res = root.LarkCommands.setBinding(cmdId, chord);
            if (res.ok) applied++;
            else rejected++;
          }
          if (typeof host.persistShortcuts === "function") host.persistShortcuts();
          emit("keybindings.changed", { imported: applied });
          setFeedback(`Imported ${applied} shortcut(s)${rejected ? ` (${rejected} skipped by 2-key policy)` : ""}.`, rejected ? "warn" : "");
          renderRows();
          refreshModifiedIndicators();
        } catch (_) {
          setFeedback("Could not parse keybindings JSON file.", "error");
        }
      });
      resetAllBtn.addEventListener("click", () => {
        if (typeof host.resetAllShortcuts === "function") {
          host.resetAllShortcuts();
          emit("keybindings.changed", { reset: "all" });
          setFeedback("All keyboard shortcuts reset to built-in 2-key defaults.", "");
          renderRows();
          refreshModifiedIndicators();
        }
      });

      renderRows();
      box.append(toolbar, feedback, table);
      return box;
    }

    function buildSpecialCategoryBlocks(catId) {
      const blocks = [];
      if (catId === "general") {
        const row = el("div", "sv-info-banner");
        const txt = el("div", "sv-info-copy");
        txt.append(
          el("strong", "", "Workspace Layout & Home"),
          el("span", "", "Restore default sidebar widths, bottom panel sizing, or return to the Welcome screen.")
        );
        const btns = el("div", "sv-inline-actions");
        const rstLayout = el("button", "sv-btn", "Reset layout");
        rstLayout.type = "button";
        rstLayout.addEventListener("click", () => {
          if (typeof host.resetWorkspaceLayout === "function") host.resetWorkspaceLayout();
        });
        const showWelc = el("button", "sv-btn", "Open Welcome");
        showWelc.type = "button";
        showWelc.addEventListener("click", () => {
          if (typeof host.openWelcome === "function") host.openWelcome();
        });
        btns.append(rstLayout, showWelc);
        row.append(txt, btns);
        blocks.push({ position: "bottom", el: row });
      } else if (catId === "appearance") {
        blocks.push({ position: "top", el: buildThemeBrowserCard() });
        blocks.push({ position: "top", el: buildLivePreview("Appearance & Theme — Live Java Preview") });
      } else if (catId === "editor") {
        blocks.push({ position: "top", el: buildLivePreview("Editor Typography & Brackets — Live Java Preview") });
      } else if (catId === "java") {
        const projInfo = typeof host.getJavaProjectSummary === "function" ? host.getJavaProjectSummary() : null;
        const card = el("div", "sv-summary-card");
        const facts = el("div", "sv-summary-grid");
        facts.append(
          el("div", "sv-summary-item", `JDK Runtime: Java ${envMeta.javaVersion || "installed"}`),
          el("div", "sv-summary-item", `JDK Path: ${envMeta.javaHome || "(system)"}`),
          el("div", "sv-summary-item", `Projects Folder: ${envMeta.projectsDir || ""}`)
        );
        card.appendChild(facts);
        if (projInfo && projInfo.projectName) {
          const projBar = el("div", "sv-summary-actions");
          projBar.appendChild(el("span", "sv-summary-note", `Active project "${projInfo.projectName}" uses ${projInfo.buildMode === "standard" ? "Standard Java" : "Auto Build"}.`));
          const toggleMode = el("button", "sv-btn", projInfo.buildMode === "standard" ? "Switch to Auto Build" : "Switch to Standard Java");
          toggleMode.type = "button";
          toggleMode.addEventListener("click", async () => {
            if (typeof host.toggleProjectBuildMode === "function") {
              await host.toggleProjectBuildMode();
              renderBody();
            }
          });
          const verifyBtn = el("button", "sv-btn", "Verify Build…");
          verifyBtn.type = "button";
          verifyBtn.addEventListener("click", () => {
            if (typeof host.verifyProject === "function") host.verifyProject();
          });
          const exportBtn = el("button", "sv-btn", "Export Standard Java…");
          exportBtn.type = "button";
          exportBtn.addEventListener("click", () => {
            if (typeof host.exportStandardJava === "function") host.exportStandardJava();
          });
          projBar.append(toggleMode, verifyBtn, exportBtn);
          card.appendChild(projBar);
        }
        blocks.push({ position: "top", el: card });
      } else if (catId === "intel") {
        const bar = el("div", "sv-info-banner");
        const copy = el("div", "sv-info-copy");
        copy.append(
          el("strong", "", "Engine & Quick Fix History"),
          el("span", "", "Clear dismissed suggestions or restart the live Java analysis worker.")
        );
        const btns = el("div", "sv-inline-actions");
        const clrBtn = el("button", "sv-btn", "Clear dismissed fixes");
        clrBtn.type = "button";
        clrBtn.addEventListener("click", () => {
          if (typeof host.clearDismissedFixes === "function") host.clearDismissedFixes();
        });
        const rstEngineBtn = el("button", "sv-btn", "Restart analysis engine");
        rstEngineBtn.type = "button";
        rstEngineBtn.addEventListener("click", () => {
          if (typeof host.restartIntelEngine === "function") host.restartIntelEngine();
        });
        btns.append(clrBtn, rstEngineBtn);
        bar.append(copy, btns);
        blocks.push({ position: "bottom", el: bar });
      } else if (catId === "collab") {
        const gh = typeof host.getGithubSummary === "function" ? host.getGithubSummary() : null;
        const ghBar = el("div", "sv-info-banner");
        const ghCopy = el("div", "sv-info-copy");
        ghCopy.append(
          el("strong", "", "GitHub Connection"),
          el("span", "", gh && gh.connected ? `Connected as @${gh.login || "github"}` : "Not signed in to GitHub.")
        );
        const ghBtn = el("button", "sv-btn", gh && gh.connected ? "Manage GitHub…" : "Connect GitHub…");
        ghBtn.type = "button";
        ghBtn.addEventListener("click", () => {
          if (typeof host.openGithubConnect === "function") host.openGithubConnect();
        });
        ghBar.append(ghCopy, ghBtn);
        blocks.push({ position: "top", el: ghBar });

        if (root.LarkBirds && typeof root.LarkBirds.make === "function") {
          const previewRow = el("div", "sv-info-banner sv-bird-banner");
          const avatarWrap = el("div", "sv-bird-preview");
          avatarWrap.appendChild(root.LarkBirds.make(values.shareBird || "classic", 36));
          const birdCopy = el("div", "sv-info-copy");
          birdCopy.append(
            el("strong", "", "Selected Collaboration Bird"),
            el("span", "", "Displayed in Lark Share invitations and live team cursor indicators.")
          );
          previewRow.append(avatarWrap, birdCopy);
          blocks.push({ position: "bottom", el: previewRow });
        }
      } else if (catId === "save") {
        const bar = el("div", "sv-info-banner");
        const copy = el("div", "sv-info-copy");
        const statusEl = el("span", "sv-update-status", typeof host.getUpdateStatus === "function" ? host.getUpdateStatus() : "Check for available releases.");
        statusEl.id = "setting-update-status";
        copy.append(el("strong", "", "Application Updates"), statusEl);
        const chkBtn = el("button", "sv-btn", "Check for updates");
        chkBtn.type = "button";
        chkBtn.addEventListener("click", () => {
          if (typeof host.checkUpdates === "function") host.checkUpdates();
        });
        bar.append(copy, chkBtn);
        blocks.push({ position: "bottom", el: bar });
      } else if (catId === "advanced") {
        const sysCard = el("div", "sv-summary-card");
        const head = el("div", "sv-summary-head");
        head.appendChild(el("strong", "", "Environment & Native Services"));
        const refBtn = el("button", "sv-btn", "Refresh Status");
        refBtn.type = "button";
        const statusBox = el("div", "sv-summary-grid");

        const renderSys = (nativeStatus) => {
          statusBox.replaceChildren();
          const st = (nativeStatus && nativeStatus.rustBridge) || {};
          const wasmOn = Boolean(root.LarkSearch && root.LarkSearch.wasmLoaded);
          statusBox.append(
            el("div", "sv-summary-item", `Lark Version: ${envMeta.version || "5.0.1"} (${envMeta.edition || "desktop"})`),
            el("div", "sv-summary-item", `Settings Core: ${envMeta.settingsEngine === "rust" || !envMeta.settingsEngine ? "Local" : envMeta.settingsEngine}`),
            el("div", "sv-summary-item", st.alive ? `Native Worker: Active (PID ${st.pid}, avg ${st.avgLatencyMs}ms, ${st.nativeCalls} calls)` : `Native Worker: ${st.available ? "Standby" : "Java Fallback"}`),
            el("div", "sv-summary-item", `WASM Accelerator: ${wasmOn ? "Loaded" : "JS Fallback"}`)
          );
        };

        const loadStatus = async () => {
          if (typeof host.fetchNativeStatus === "function") {
            try {
              cachedNativeStatus = await host.fetchNativeStatus();
            } catch (_) {}
          }
          renderSys(cachedNativeStatus);
        };
        renderSys(cachedNativeStatus);
        if (!cachedNativeStatus) loadStatus();
        refBtn.addEventListener("click", loadStatus);
        const diagBtn = el("button", "sv-btn", "Export Diagnostics");
        diagBtn.type = "button";
        diagBtn.addEventListener("click", async () => {
          try {
            const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
            const res = await netFetch("/api/diagnostics/export");
            const data = await res.json();
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "lark-diagnostics.json";
            a.click();
          } catch (e) {
            if (typeof host.toast === "function") host.toast(e.message || "Could not export diagnostics.");
          }
        });
        const headBtns = el("div", "sv-inline-actions");
        headBtns.append(refBtn, diagBtn);
        head.appendChild(headBtns);
        sysCard.append(head, statusBox);
        blocks.push({ position: "top", el: sysCard });

        const maint = el("div", "sv-info-banner");
        const mCopy = el("div", "sv-info-copy");
        mCopy.append(
          el("strong", "", "Caches & Full Reset"),
          el("span", "", "Clear compiled build caches or restore all Settings preferences to factory defaults.")
        );
        const mBtns = el("div", "sv-inline-actions");
        const clrSbBtn = el("button", "sv-btn", "Clear Build Caches");
        clrSbBtn.type = "button";
        clrSbBtn.addEventListener("click", () => {
          if (typeof host.clearCaches === "function") host.clearCaches("all");
        });
        const rstAllBtn = el("button", "sv-btn sv-btn-danger", "Reset All Settings…");
        rstAllBtn.type = "button";
        rstAllBtn.addEventListener("click", resetAllPreferences);
        mBtns.append(clrSbBtn, rstAllBtn);
        maint.append(mCopy, mBtns);
        blocks.push({ position: "bottom", el: maint });
      }
      return blocks;
    }

    function buildAccountCategoryPane() {
      const box = el("div", "sv-account-pane");
      const acc = root.LarkAccount;
      if (!acc) {
        box.appendChild(el("p", "sv-pane-desc", "Account service is initializing."));
        return box;
      }

      const makeRow = (label, desc, controlEl) => {
        const row = el("div", "sv-row");
        const meta = el("div", "sv-row-meta");
        meta.appendChild(el("div", "sv-row-label", label));
        if (desc) meta.appendChild(el("div", "sv-row-desc", desc));
        const ctrl = el("div", "sv-row-control");
        ctrl.appendChild(controlEl);
        row.append(meta, ctrl);
        return row;
      };

      const makeToggle = (checked, onChange) => {
        const btn = el("button", "sv-toggle" + (checked ? " is-on" : ""));
        btn.type = "button";
        btn.setAttribute("role", "switch");
        btn.setAttribute("aria-checked", checked ? "true" : "false");
        btn.innerHTML = '<span class="sv-toggle-thumb"></span>';
        btn.onclick = () => onChange(!checked);
        return btn;
      };

      const drawGithub = (st) => {
        box.replaceChildren();
        const sec = el("section", "sv-group");
        sec.appendChild(el("h3", "sv-group-title", "Lark Account"));
        const list = el("div", "sv-row-list");
        const msg = el("p", "sv-row-desc", "");
        msg.id = "sv-account-msg";
        msg.setAttribute("role", "status");
        msg.setAttribute("aria-live", "polite");
        if (!st.signedIn) {
          const signIn = el("button", "sv-btn sv-btn-primary", st.signInAgain ? "Sign in again" : "Sign in with GitHub");
          signIn.type = "button";
          signIn.title = "Opens GitHub to connect your account. Lark never sees your password.";
          signIn.onclick = () => acc.signIn();
          list.appendChild(makeRow(
            st.signInAgain ? "Your GitHub sign-in expired" : "Your Lark Account is your GitHub account",
            st.signInAgain
              ? "Sign in again to keep syncing settings, pulling and pushing."
              : "Sign in with GitHub to back up themes and editor settings to a secret gist and add friends by GitHub username. Everything else works offline without an account.",
            signIn));
          list.appendChild(makeRow("Local profile", "Your Share name and bird stay on this computer and work offline.",
            el("span", "sv-row-desc", st.displayName || "Set your name in Settings › Share")));
          sec.appendChild(list);
          box.appendChild(sec);
          return;
        }
        const who = el("div", "sv-account-who");
        who.append(acc.avatarNode(st, 40), el("strong", null, st.profile.displayName), el("span", "sv-row-desc", " @" + st.profile.username));
        const out = el("button", "sv-btn", "Sign out");
        out.type = "button";
        out.title = "Remove the GitHub sign-in from this computer and forget the sync and friends state";
        out.onclick = async () => { await acc.signOut(); draw(); };
        list.appendChild(makeRow("Signed in with GitHub", "Name and picture come from your GitHub profile.", (() => { const w = el("div", "sv-inline-actions"); w.append(who, out); return w; })()));

        const syncBtns = el("div", "sv-inline-actions");
        const push = el("button", "sv-btn sv-btn-primary", "Back up settings");
        push.type = "button";
        push.title = "Save your themes and editor preferences to the secret gist lark-settings.json";
        push.onclick = async () => { await acc.runSync("syncPush", push); draw(); };
        const pull = el("button", "sv-btn", "Restore settings");
        pull.type = "button";
        pull.title = "Load themes and editor preferences from lark-settings.json";
        pull.onclick = async () => { await acc.runSync("syncPull", pull); };
        syncBtns.append(push, pull);
        list.appendChild(makeRow("Settings sync",
          st.syncProblem === "gist-permission"
            ? "Sync is off: Lark's GitHub app doesn't have gist permission yet. Click Back up settings, then Reconnect with sync."
            : `${st.syncStatusLabel}. Only themes and editor preferences (${st.syncKeys} settings) are synced. Tokens, passwords, keys, Share secrets and project paths never leave this computer. Secret gists are unlisted but not private.`,
          syncBtns));

        const fr = el("div", "sv-friends");
        const add = el("form", "sv-inline-actions");
        const input = el("input", "sv-input");
        input.placeholder = "GitHub username";
        input.setAttribute("aria-label", "Friend's GitHub username");
        input.autocomplete = "off";
        input.spellcheck = false;
        const addBtn = el("button", "sv-btn", "Add friend");
        addBtn.type = "submit";
        addBtn.title = "Check the username on GitHub and save it to your friends list";
        add.append(input, addBtn);
        add.onsubmit = async (ev) => {
          ev.preventDefault();
          addBtn.disabled = true;
          try {
            await acc.github("friendAdd", { login: input.value });
            draw();
          } catch (e) {
            msg.textContent = e.message;
          } finally {
            addBtn.disabled = false;
          }
        };
        const ul = el("ul", "sv-friend-list");
        (st.friends || []).forEach((f) => {
          const li = el("li", null);
          const link = el("a", null, "@" + f.login);
          link.href = f.profileUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          const rm = el("button", "sv-btn sv-btn-quiet", "Remove");
          rm.type = "button";
          rm.title = "Remove @" + f.login + " from your friends";
          rm.setAttribute("aria-label", "Remove @" + f.login);
          rm.onclick = async () => { await acc.github("friendRemove", { login: f.login }); draw(); };
          li.append(acc.avatarNode({ profile: { avatar: f.avatar, username: f.login } }, 22), link, rm);
          ul.appendChild(li);
        });
        if (!(st.friends || []).length) ul.appendChild(el("li", "sv-row-desc", "No friends yet. Add someone by their GitHub username."));
        fr.append(add, ul);
        list.appendChild(makeRow("Friends", "Saved on this computer and verified with GitHub. Presence and Share invites between friends are coming later.", fr));
        sec.appendChild(list);
        sec.appendChild(msg);
        box.appendChild(sec);
      };

      const draw = async () => {
        const st = await acc.refreshStatus();
        if (st && st.mode === "github") {
          drawGithub(st);
          return;
        }
        box.replaceChildren();
        if (!st || !st.signedIn || !st.profile) {
          const sec = el("section", "sv-group");
          sec.appendChild(el("h3", "sv-group-title", "Lark Account"));
          const list = el("div", "sv-row-list");
          const btns = el("div", "sv-inline-actions");
          btns.style.cssText = "display:flex;gap:8px;";
          const signIn = el("button", "sv-btn sv-btn-primary", "Sign in");
          signIn.type = "button";
          signIn.onclick = () => acc.openAuthDialog("login");
          const create = el("button", "sv-btn", "Create account");
          create.type = "button";
          create.onclick = () => acc.openAuthDialog("register");
          btns.append(signIn, create);
          list.appendChild(
            makeRow(
              "Sync your Lark preferences across devices",
              "Optional. Every core Lark feature works locally without an account.",
              btns
            )
          );
          const srvCtrl = el("div");
          srvCtrl.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap;";
          const srvIn = el("input", "sv-input");
          srvIn.value = (st && st.apiUrl) || "https://web.lark.rocks";
          srvIn.placeholder = "https://web.lark.rocks";
          srvIn.style.minWidth = "210px";
          const srvStatus = el("span", "sv-row-desc", "");
          const srvSave = el("button", "sv-btn", "Save & Check");
          srvSave.type = "button";
          srvSave.onclick = async () => {
            srvSave.disabled = true;
            srvStatus.textContent = "Checking…";
            try {
              await acc.api("account.setApiUrl", { apiUrl: srvIn.value });
              await acc.api("account.checkHealth");
              srvStatus.textContent = "Connected";
            } catch (e) {
              srvStatus.textContent = e.message || "Unreachable";
            } finally {
              srvSave.disabled = false;
            }
          };
          srvCtrl.append(srvIn, srvSave, srvStatus);
          list.appendChild(
            makeRow(
              "Account Server",
              "HTTPS endpoint for Lark Account & Sync (or http://127.0.0.1:43210 for local server).",
              srvCtrl
            )
          );
          sec.appendChild(list);
          box.appendChild(sec);
          return;
        }

        // 1. Account Information
        const accSec = el("section", "sv-group");
        accSec.appendChild(el("h3", "sv-group-title", "Account Information"));
        const accList = el("div", "sv-row-list");

        const profileCtrl = el("div");
        profileCtrl.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
        const birdSel = el("select", "sv-select");
        const birds = (root.LarkBirds && root.LarkBirds.birds) || [["classic", "Classic Lark"]];
        birds.forEach(([id, label]) => {
          const o = el("option", null, label);
          o.value = id;
          if (st.profile.birdAvatar === id) o.selected = true;
          birdSel.appendChild(o);
        });
        const dnIn = el("input", "sv-input");
        dnIn.value = st.profile.displayName || "";
        dnIn.placeholder = "Display name";
        const unIn = el("input", "sv-input");
        unIn.value = st.profile.username || "";
        unIn.placeholder = "Username";
        const saveProf = el("button", "sv-btn", "Save");
        saveProf.type = "button";
        saveProf.onclick = async () => {
          saveProf.disabled = true;
          try {
            await acc.api("account.profileUpdate", {
              displayName: dnIn.value,
              username: unIn.value,
              birdAvatar: birdSel.value,
            });
            await draw();
          } finally {
            saveProf.disabled = false;
          }
        };
        if (root.LarkBirds) profileCtrl.appendChild(root.LarkBirds.make(st.profile.birdAvatar || "classic", 26));
        profileCtrl.append(birdSel, dnIn, unIn, saveProf);
        accList.appendChild(
          makeRow(
            `@${st.profile.username}`,
            st.profile.emailMasked ? `Private email: ${st.profile.emailMasked}` : "Lark Account",
            profileCtrl
          )
        );

        const sessionBtns = el("div");
        sessionBtns.style.cssText = "display:flex;gap:8px;";
        const signOutBtn = el("button", "sv-btn", "Sign out");
        signOutBtn.type = "button";
        signOutBtn.onclick = async () => {
          await acc.api("account.logout");
          await draw();
        };
        const delAccBtn = el("button", "sv-btn", "Delete account");
        delAccBtn.type = "button";
        delAccBtn.onclick = async () => {
          const confirm = root.prompt(`Type your exact username (${st.profile.username}) to permanently delete your Lark Account and synced data:`);
          if (confirm !== st.profile.username) return;
          await acc.api("account.delete", { confirmUsername: confirm });
          await draw();
        };
        sessionBtns.append(signOutBtn, delAccBtn);
        accList.appendChild(makeRow("Session & Account", "Signing out preserves all local settings and projects.", sessionBtns));
        accSec.appendChild(accList);
        box.appendChild(accSec);

        // 2. Synchronization
        const syncSec = el("section", "sv-group");
        syncSec.appendChild(el("h3", "sv-group-title", "Synchronization"));
        const syncList = el("div", "sv-row-list");
        syncList.appendChild(
          makeRow(
            "Enable synchronization",
            st.syncStatusLabel || "All settings synced",
            makeToggle(!!st.syncEnabled, async (next) => {
              await acc.api("account.syncConfig", { syncEnabled: next });
              await draw();
            })
          )
        );
        const lastText = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString() : "Never";
        const syncActions = el("div");
        syncActions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
        const syncNowBtn = el("button", "sv-btn sv-btn-primary", "Sync now");
        syncNowBtn.type = "button";
        syncNowBtn.onclick = async () => {
          syncNowBtn.disabled = true;
          try {
            const res = await acc.api("account.syncNow");
            if (res.appliedSettings && typeof root.reloadSettingsFromServer === "function") {
              await root.reloadSettingsFromServer();
            }
            await draw();
          } finally {
            syncNowBtn.disabled = false;
          }
        };
        syncActions.appendChild(syncNowBtn);
        if (st.hasLocalBackup) {
          const restBtn = el("button", "sv-btn", "Restore previous settings");
          restBtn.type = "button";
          restBtn.onclick = async () => {
            await acc.api("account.syncRestoreBackup");
            if (typeof root.reloadSettingsFromServer === "function") await root.reloadSettingsFromServer();
            await draw();
          };
          syncActions.appendChild(restBtn);
        }
        const expBtn = el("button", "sv-btn", "Export");
        expBtn.type = "button";
        expBtn.onclick = async () => {
          const res = await acc.api("account.syncExport");
          const blob = new Blob([JSON.stringify(res.exported, null, 2)], { type: "application/json" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "lark-sync-preferences.json";
          a.click();
        };
        const delSyncBtn = el("button", "sv-btn", "Delete synced data");
        delSyncBtn.type = "button";
        delSyncBtn.onclick = async () => {
          if (!root.confirm("Delete your synchronized preferences from the server? Local settings stay intact.")) return;
          await acc.api("account.syncDeleteRemote");
          await draw();
        };
        syncActions.append(expBtn, delSyncBtn);
        syncList.appendChild(makeRow("Last successful synchronization", lastText, syncActions));
        syncSec.appendChild(syncList);
        box.appendChild(syncSec);

        // 3. Synchronization Categories
        const catSec = el("section", "sv-group");
        catSec.appendChild(el("h3", "sv-group-title", "Synchronization Categories"));
        const catList = el("div", "sv-row-list");
        (st.categories || []).forEach((c) => {
          catList.appendChild(
            makeRow(
              c.label,
              c.description,
              makeToggle(!!c.enabled, async (next) => {
                await acc.api("account.syncConfig", { categories: { [c.id]: next } });
                await draw();
              })
            )
          );
        });
        catSec.appendChild(catList);
        box.appendChild(catSec);

        // 4. Connected Devices
        const devSec = el("section", "sv-group");
        devSec.appendChild(el("h3", "sv-group-title", "Connected Devices"));
        const devList = el("div", "sv-row-list");
        try {
          const devRes = await acc.api("account.devices");
          const devices = devRes.devices || [];
          if (!devices.length) {
            devList.appendChild(makeRow("No connected devices", "", el("span")));
          } else {
            devices.forEach((d) => {
              const badgeOrBtn = d.isCurrent
                ? el("span", "sv-row-desc", "Current device")
                : (() => {
                    const rb = el("button", "sv-btn", "Revoke");
                    rb.type = "button";
                    rb.onclick = async () => {
                      await acc.api("account.deviceRevoke", { deviceId: d.deviceId });
                      await draw();
                    };
                    return rb;
                  })();
              const lastDev = d.lastSyncAt ? `Last sync: ${new Date(d.lastSyncAt).toLocaleString()}` : "Not yet synced";
              devList.appendChild(makeRow(`${d.deviceName} (${d.deviceOs})`, lastDev, badgeOrBtn));
            });
          }
        } catch (_) {
          devList.appendChild(makeRow("Devices unavailable offline", "", el("span")));
        }
        devSec.appendChild(devList);
        box.appendChild(devSec);

        // 5. Privacy & Safety
        const privSec = el("section", "sv-group");
        privSec.appendChild(el("h3", "sv-group-title", "Privacy & Safety"));
        const privList = el("div", "sv-row-list");
        const priv = Object.assign({}, st.privacy || {});
        const privItems = [
          ["allowFriendRequests", "Allow friend requests", "Let other Lark users send you friend requests by username."],
          ["sharePresence", "Share online presence with friends", "Off by default. Only accepted friends can see your availability."],
          ["allowCollabInvites", "Allow collaboration invitations from friends", "Receive direct Lark Share invitations from accepted friends."],
          ["allowJoinRequests", "Allow friends to request session access", "Friends can ask to join your hosted Share session (still requires approval)."],
          ["dndSuppressNotifications", "Suppress notifications in Do Not Disturb", "Silence nonessential friend and invitation notifications while in DND."],
        ];
        privItems.forEach(([key, label, desc]) => {
          privList.appendChild(
            makeRow(
              label,
              desc,
              makeToggle(!!priv[key], async (next) => {
                priv[key] = next;
                await acc.api("account.privacyUpdate", { privacy: priv });
                await draw();
              })
            )
          );
        });
        privSec.appendChild(privList);
        box.appendChild(privSec);
      };

      draw();
      if (typeof acc.subscribe === "function") {
        acc.subscribe(() => { if (box.isConnected) draw(); });
      }
      return box;
    }

    function renderCategoryPane(catId) {
      const cat = registry.categories.find((c) => c.id === catId) || registry.categories[0];
      if (!cat) return el("div");
      const wrap = el("div", "sv-pane");

      const head = el("div", "sv-pane-head");
      const titleBox = el("div");
      titleBox.append(el("h2", "sv-pane-title", cat.label), el("p", "sv-pane-desc", cat.description || ""));
      head.appendChild(titleBox);
      if (cat.id !== "advanced" && cat.id !== "account") {
        const modCount = countCategoryModified(cat.id);
        const rstCatBtn = el("button", "sv-btn sv-reset-cat-btn", "Reset " + cat.label);
        rstCatBtn.type = "button";
        rstCatBtn.hidden = modCount === 0;
        rstCatBtn.addEventListener("click", () => resetCategory(cat.id));
        head.appendChild(rstCatBtn);
      }
      wrap.appendChild(head);

      const specials = buildSpecialCategoryBlocks(cat.id);
      specials.filter((s) => s.position === "top").forEach((s) => wrap.appendChild(s.el));

      if (cat.id === "shortcuts") {
        wrap.appendChild(buildShortcutsCategoryPane(""));
        return wrap;
      }
      if (cat.id === "account") {
        wrap.appendChild(buildAccountCategoryPane());
        return wrap;
      }

      const items = registry.settings.filter((m) => m.category === cat.id);
      const bySection = new Map();
      items.forEach((m) => {
        const sec = m.section || "General";
        if (!bySection.has(sec)) bySection.set(sec, []);
        bySection.get(sec).push(m);
      });
      bySection.forEach((secItems, secName) => {
        const sec = el("section", "sv-group");
        sec.appendChild(el("h3", "sv-group-title", secName));
        const list = el("div", "sv-row-list");
        secItems.forEach((meta) => list.appendChild(createSettingRow(meta)));
        sec.appendChild(list);
        wrap.appendChild(sec);
      });

      specials.filter((s) => s.position === "bottom").forEach((s) => wrap.appendChild(s.el));
      return wrap;
    }

    function renderSearchResultsPane(query) {
      const wrap = el("div", "sv-pane");
      const tokens = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
      const scored = [];
      for (const meta of registry.settings) {
        const catObj = registry.categories.find((c) => c.id === meta.category);
        const catName = catObj ? catObj.label : meta.category;
        const labelScore = scoreMatch(meta.label, tokens) * 2;
        const aliasScore = scoreMatch(meta.aliases, tokens) * 1.4;
        const descScore = scoreMatch(meta.description, tokens);
        const catScore = scoreMatch(catName + " " + (meta.section || ""), tokens) * 0.8;
        const best = Math.max(labelScore, aliasScore, descScore, catScore);
        if (best > 0) scored.push({ meta, score: best });
      }
      scored.sort((a, b) => b.score - a.score);

      const shortcutHits = [];
      if (root.LarkCommands && typeof root.LarkCommands.all === "function") {
        for (const cmd of root.LarkCommands.all()) {
          if (cmd.native) continue;
          const sc = scoreMatch(`${cmd.title} ${cmd.shortcut} ${(cmd.aliases || []).join(" ")}`, tokens);
          if (sc > 0) shortcutHits.push({ cmd, score: sc });
        }
        shortcutHits.sort((a, b) => b.score - a.score);
      }

      const head = el("div", "sv-pane-head");
      const total = scored.length + shortcutHits.length;
      const headCopy = el("div");
      headCopy.append(
        el("h2", "sv-pane-title", `Search results`),
        el("p", "sv-pane-desc", `${total} matching setting${total === 1 ? "" : "s"} for "${query}"`)
      );
      const clrBtn = el("button", "sv-btn", "Clear search");
      clrBtn.type = "button";
      clrBtn.addEventListener("click", () => {
        searchQuery = "";
        const searchEl = container ? container.querySelector("#sv-search") : null;
        if (searchEl) searchEl.value = "";
        if (categoryBeforeSearch) {
          activeCategory = categoryBeforeSearch;
          categoryBeforeSearch = null;
        }
        renderSidebar();
        renderBody();
      });
      head.append(headCopy, clrBtn);
      wrap.appendChild(head);

      if (!total) {
        const empty = el("div", "sv-empty-state");
        empty.append(
          el("p", "sv-empty-title", `No settings matched "${query}".`),
          el("p", "sv-empty-note", "Try searching for terms such as font, zoom, theme, brackets, autosave, Java, Quick Fix, terminal, GitHub, or keyboard.")
        );
        wrap.appendChild(empty);
        return wrap;
      }

      const grouped = new Map();
      scored.forEach(({ meta }) => {
        if (!grouped.has(meta.category)) grouped.set(meta.category, []);
        grouped.get(meta.category).push(meta);
      });

      registry.categories.forEach((cat) => {
        const list = grouped.get(cat.id);
        if (!list || !list.length) return;
        const sec = el("section", "sv-group");
        sec.appendChild(el("h3", "sv-group-title", cat.label));
        const rows = el("div", "sv-row-list");
        list.forEach((meta) => rows.appendChild(createSettingRow(meta, { searchJump: true })));
        sec.appendChild(rows);
        wrap.appendChild(sec);
      });

      if (shortcutHits.length) {
        const sec = el("section", "sv-group");
        sec.appendChild(el("h3", "sv-group-title", "Keyboard Shortcuts"));
        const list = el("div", "sv-row-list");
        shortcutHits.slice(0, 12).forEach(({ cmd }) => {
          const row = el("div", "sv-row");
          const info = el("div", "sv-row-info");
          info.append(
            el("span", "sv-row-label", cmd.title),
            el("p", "sv-row-desc", `${cmd.category} · Context: ${cmd.context}`)
          );
          const right = el("div", "sv-row-control");
          right.appendChild(el("span", "sv-kbd" + (!cmd.shortcut ? " is-empty" : ""), cmd.shortcut || "Unbound"));
          const go = el("button", "sv-jump-btn", "Edit");
          go.type = "button";
          go.addEventListener("click", () => {
            searchQuery = "";
            const searchEl = container ? container.querySelector("#sv-search") : null;
            if (searchEl) searchEl.value = "";
            categoryBeforeSearch = null;
            selectCategory("shortcuts");
          });
          right.appendChild(go);
          row.append(info, right);
          list.appendChild(row);
        });
        sec.appendChild(list);
        wrap.appendChild(sec);
      }

      return wrap;
    }

    function renderSidebar() {
      if (!container) return;
      const nav = container.querySelector(".sv-nav");
      if (!nav) return;
      nav.replaceChildren();
      registry.categories.forEach((cat) => {
        const btn = el("button", "sv-nav-btn" + (!searchQuery && activeCategory === cat.id ? " is-active" : ""));
        btn.type = "button";
        btn.dataset.settingsCat = cat.id;
        btn.setAttribute("aria-current", !searchQuery && activeCategory === cat.id ? "page" : "false");

        const icon = el("span", "sv-nav-icon");
        icon.innerHTML = CATEGORY_ICONS[cat.id] || CATEGORY_ICONS.general;
        const label = el("span", "sv-nav-label", cat.label);
        const mod = countCategoryModified(cat.id);
        const badge = el("span", "sv-nav-badge", mod > 0 ? String(mod) : "");
        badge.hidden = mod === 0;

        btn.append(icon, label, badge);
        btn.addEventListener("click", () => selectCategory(cat.id));
        nav.appendChild(btn);
      });
    }

    function refreshModifiedIndicators() {
      if (!container) return;
      registry.categories.forEach((cat) => {
        const btn = container.querySelector(`.sv-nav-btn[data-settings-cat="${cat.id}"]`);
        if (!btn) return;
        const mod = countCategoryModified(cat.id);
        const badge = btn.querySelector(".sv-nav-badge");
        if (badge) {
          badge.textContent = mod > 0 ? String(mod) : "";
          badge.hidden = mod === 0;
        }
      });
      const catBtn = container.querySelector(".sv-reset-cat-btn");
      if (catBtn && !searchQuery) {
        catBtn.hidden = countCategoryModified(activeCategory) === 0;
      }
      if (activeCategory === "collab") {
        const avatarHost = container.querySelector(".sv-bird-preview");
        if (avatarHost && root.LarkBirds && typeof root.LarkBirds.make === "function") {
          avatarHost.replaceChildren(root.LarkBirds.make(values.shareBird || "classic", 36));
        }
      }
    }

    function selectCategory(catId) {
      const body = container ? container.querySelector(".sv-content") : null;
      if (body && !searchQuery) {
        scrollPositions[activeCategory] = body.scrollTop;
      }
      searchQuery = "";
      categoryBeforeSearch = null;
      const searchInp = container ? container.querySelector("#sv-search") : null;
      if (searchInp && searchInp.value) searchInp.value = "";
      activeCategory = registry.categories.some((c) => c.id === catId) ? catId : (registry.categories[0]?.id || "general");
      renderSidebar();
      renderBody();
      if (body) {
        body.scrollTop = scrollPositions[activeCategory] || 0;
      }
    }

    function renderBody() {
      if (!container) return;
      const body = container.querySelector(".sv-content");
      if (!body) return;
      const prevTop = body.scrollTop;
      body.replaceChildren(
        searchQuery.trim()
          ? renderSearchResultsPane(searchQuery)
          : renderCategoryPane(activeCategory)
      );
      body.scrollTop = prevTop;
    }

    function ensureShell(targetEl) {
      container = targetEl;
      if (!container || container.dataset.svBuilt === "1") return;
      container.dataset.svBuilt = "1";
      container.replaceChildren();

      const header = el("div", "sv-header");
      const titleRow = el("div", "sv-header-top");
      titleRow.append(el("h1", "sv-title", "Settings"), el("span", "sv-subtitle", "Preferences, shortcuts, and workspace behavior"));
      const searchWrap = el("div", "sv-search-wrap");
      searchWrap.innerHTML = '<svg class="sv-search-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="10.4" y1="10.4" x2="13.5" y2="13.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
      const searchInp = document.createElement("input");
      searchInp.id = "sv-search";
      searchInp.className = "sv-search-input";
      searchInp.type = "search";
      searchInp.placeholder = "Search settings, preferences, and shortcuts…";
      searchInp.spellcheck = false;
      searchInp.autocomplete = "off";
      searchInp.setAttribute("aria-label", "Search settings");
      searchInp.addEventListener("input", () => {
        const nextQ = searchInp.value;
        if (nextQ.trim() && !searchQuery.trim()) {
          categoryBeforeSearch = activeCategory;
        }
        searchQuery = nextQ;
        if (!nextQ.trim() && categoryBeforeSearch) {
          activeCategory = categoryBeforeSearch;
          categoryBeforeSearch = null;
        }
        renderSidebar();
        renderBody();
      });
      searchInp.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && (searchInp.value || searchQuery)) {
          event.preventDefault();
          event.stopPropagation();
          searchInp.value = "";
          searchQuery = "";
          if (categoryBeforeSearch) {
            activeCategory = categoryBeforeSearch;
            categoryBeforeSearch = null;
          }
          renderSidebar();
          renderBody();
        }
      });
      searchWrap.appendChild(searchInp);
      header.append(titleRow, searchWrap);

      const shell = el("div", "sv-shell");
      const nav = el("nav", "sv-nav");
      nav.setAttribute("aria-label", "Settings categories");
      const content = el("div", "sv-content");
      content.addEventListener("scroll", () => {
        if (!searchQuery && container && !container.hidden) scrollPositions[activeCategory] = content.scrollTop;
      });
      shell.append(nav, content);
      container.append(header, shell);
    }

    function mount(targetEl, settingsPayload) {
      ensureShell(targetEl);
      syncFromPayload(settingsPayload);
      renderSidebar();
      renderBody();
    }

    function syncFromPayload(settingsPayload) {
      if (!settingsPayload) return;
      if (settingsPayload.registry && Array.isArray(settingsPayload.registry.settings) && settingsPayload.registry.settings.length) {
        registry = settingsPayload.registry;
      } else if (!registry.settings.length) {
        registry = host.fallbackRegistry || { categories: [], settings: [] };
      }
      if (registry.categories && registry.categories.length && !registry.categories.some((c) => c.id === "account")) {
        const idx = registry.categories.findIndex((c) => c.id === "collab");
        const accCat = {
          id: "account",
          label: "Account & Sync",
          description: "Optional Lark Account, preference synchronization, connected devices, and privacy.",
        };
        if (idx >= 0) registry.categories.splice(idx + 1, 0, accCat);
        else registry.categories.push(accCat);
      }
      const nextVals = settingsPayload.values || settingsPayload;
      values = Object.assign({}, nextVals);
      envMeta = {
        version: settingsPayload.version || envMeta.version || "5.0.1",
        edition: settingsPayload.edition || envMeta.edition || "desktop",
        javaVersion: settingsPayload.javaVersion || envMeta.javaVersion || "",
        javaHome: settingsPayload.javaHome || envMeta.javaHome || "",
        projectsDir: settingsPayload.projectsDir || envMeta.projectsDir || "",
        settingsEngine: settingsPayload.settingsEngine || envMeta.settingsEngine || "rust"
      };
      if (container && container.dataset.svBuilt === "1" && !container.hidden) {
        refreshModifiedIndicators();
        updateLivePreviews();
      }
    }

    function open(targetEl, opts) {
      const options = opts || {};
      ensureShell(targetEl);
      if (options.category && registry.categories.some((c) => c.id === options.category)) {
        activeCategory = options.category;
        searchQuery = "";
        categoryBeforeSearch = null;
      }
      if (typeof options.query === "string") {
        searchQuery = options.query;
      }
      renderSidebar();
      renderBody();
      const body = container ? container.querySelector(".sv-content") : null;
      if (body && !searchQuery) {
        body.scrollTop = scrollPositions[activeCategory] || 0;
      }
      const searchInp = container ? container.querySelector("#sv-search") : null;
      if (searchInp) {
        if (searchInp.value !== searchQuery) searchInp.value = searchQuery;
        if (options.focusSearch !== false) setTimeout(() => searchInp.focus(), 20);
      }
    }

    return {
      mount,
      open,
      syncFromPayload,
      selectCategory,
      jumpToSetting,
      updateSetting,
      resetSingle,
      resetCategory,
      resetAllPreferences,
      flushPending,
      on,
      emit,
      getActiveCategory: () => activeCategory,
      getValues: () => Object.assign({}, values),
      getRegistry: () => registry,
      scoreMatch
    };
  }

  const exported = { createSettingsView, scoreMatch };
  root.LarkSettingsView = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
