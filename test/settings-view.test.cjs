const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function makeDomEnv() {
  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...cls) { cls.forEach((c) => { if (c) this.set.add(c); }); }
    remove(...cls) { cls.forEach((c) => this.set.delete(c)); }
    toggle(c, force) {
      if (force === true) { this.set.add(c); return true; }
      if (force === false) { this.set.delete(c); return false; }
      if (this.set.has(c)) { this.set.delete(c); return false; }
      this.set.add(c); return true;
    }
    contains(c) { return this.set.has(c); }
    toString() { return Array.from(this.set).join(" "); }
  }

  class FakeEl {
    constructor(tagName) {
      this.tagName = String(tagName || "div").toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.classList = new FakeClassList(this);
      this.dataset = {};
      this.style = {
        props: new Map(),
        setProperty(k, v) { this.props.set(k, String(v)); },
        getPropertyValue(k) { return this.props.get(k) || ""; },
        removeProperty(k) { this.props.delete(k); }
      };
      this.attributes = new Map();
      this.listeners = new Map();
      this._id = "";
      this._textContent = "";
      this._value = "";
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.scrollTop = 0;
      this.type = "";
      this.tabIndex = 0;
    }
    get id() { return this._id; }
    set id(v) { this._id = String(v || ""); }
    get className() { return this.classList.toString(); }
    set className(v) {
      this.classList.set.clear();
      String(v || "").split(/\s+/).filter(Boolean).forEach((c) => this.classList.set.add(c));
    }
    get value() {
      if (this.tagName === "SELECT" && !this._value && this.children.length) {
        return this.children[0].value;
      }
      return this._value;
    }
    set value(v) { this._value = v == null ? "" : String(v); }
    get textContent() {
      if (this._innerHTML != null && !this.children.length) {
        return this._innerHTML.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      }
      if (!this.children.length) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.children = [];
      this._innerHTML = null;
      this._textContent = v == null ? "" : String(v);
    }
    get innerHTML() { return this._innerHTML || ""; }
    set innerHTML(v) {
      this.children = [];
      this._innerHTML = v == null ? "" : String(v);
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "id") this.id = v;
      if (k === "class") this.className = v;
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...nodes) {
      nodes.forEach((n) => {
        if (typeof n === "string") {
          const t = new FakeEl("#text");
          t._textContent = n;
          this.children.push(t);
        } else if (n) {
          n.parentElement = this;
          this.children.push(n);
        }
      });
    }
    appendChild(n) { this.append(n); return n; }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(evt) {
      const ev = typeof evt === "string" ? { type: evt } : evt;
      ev.target = ev.target || this;
      ev.currentTarget = this;
      ev.preventDefault = ev.preventDefault || (() => {});
      const list = this.listeners.get(ev.type) || [];
      list.forEach((fn) => fn(ev));
      return true;
    }
    click() {
      if (this.disabled) return;
      if (this.tagName === "INPUT" && this.type === "checkbox") {
        this.checked = !this.checked;
      }
      if (this.attributes.get("role") === "switch") {
        const next = this.attributes.get("aria-checked") !== "true";
        this.setAttribute("aria-checked", String(next));
      }
      this.dispatchEvent({ type: "click" });
    }
    focus() { doc.activeElement = this; }
    scrollIntoView() {}
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  function matches(node, selector) {
    return selector.split(",").some((part) => {
      const s = part.trim();
      if (!s) return false;
      if (s.startsWith("#")) return node.id === s.slice(1);
      if (s.startsWith(".")) {
        const parts = s.slice(1).split(".");
        return parts.every((c) => node.classList.contains(c));
      }
      const attrMatch = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
      if (attrMatch) {
        const [, k, v] = attrMatch;
        if (k.startsWith("data-")) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          return node.dataset[camel] === v || node.getAttribute(k) === v;
        }
        return node.getAttribute(k) === v;
      }
      return node.tagName.toLowerCase() === s.toLowerCase();
    });
  }

  const doc = {
    activeElement: null,
    createElement(tag) { return new FakeEl(tag); },
    createTextNode(txt) {
      const t = new FakeEl("#text");
      t._textContent = String(txt ?? "");
      return t;
    }
  };
  return doc;
}

function loadRegistryFixture() {
  const nativeExe = path.join(__dirname, "..", "native", "lark-native", "target", "release", "lark-native.exe");
  if (fs.existsSync(nativeExe)) {
    const raw = execFileSync(nativeExe, ["settings-registry"], { encoding: "utf8" });
    return JSON.parse(raw);
  }
  throw new Error("Expected native lark-native.exe binary to verify authoritative settings registry");
}

test("Authoritative Rust Settings Registry exposes 10 clean categories without 'Advanced & Rust'", () => {
  const reg = loadRegistryFixture();
  assert.equal(Array.isArray(reg.categories), true);
  assert.equal(reg.categories.length, 10);
  const labels = reg.categories.map((c) => c.label);
  assert.deepEqual(labels, [
    "General",
    "Appearance",
    "Editor",
    "Java",
    "Code Intelligence",
    "Keyboard Shortcuts",
    "Terminal",
    "Collaboration",
    "Save & Updates",
    "Advanced"
  ]);
  assert.ok(!JSON.stringify(reg).includes("Advanced & Rust"));
  assert.ok(reg.settings.length >= 40);
});

test("LarkSettingsView renders flat preferences rows, validates ranges, tracks modifications, searches, and emits events", async () => {
  const doc = makeDomEnv();
  const prevDoc = global.document;
  const prevWindow = global.window;
  global.document = doc;

  const LarkCommands = require("../web/js/commands.js");
  const LarkThemes = require("../web/js/themes.js");
  global.LarkCommands = LarkCommands;
  global.LarkThemes = LarkThemes;
  global.LarkBirds = {
    LIST: [["classic", "Classic"], ["cardinal", "Cardinal"]],
    make: () => {
      const s = doc.createElement("span");
      s.className = "fake-bird";
      return s;
    }
  };
  global.window = global;

  const { createSettingsView, scoreMatch } = require("../web/js/settings-view.js");
  const reg = loadRegistryFixture();
  const savedBatches = [];
  const resetCalls = [];
  const appliedImmediate = [];
  let wsMode = "developer";

  const values = {};
  reg.settings.forEach((s) => { values[s.key] = s.default; });
  values.theme = "lark-dark";
  values.fontSize = 14;
  values.quickFixEnabled = true;

  const view = createSettingsView({
    getWorkspaceValue: (k) => (k === "workspaceMode" ? wsMode : undefined),
    applyWorkspaceValue: (k, v) => { if (k === "workspaceMode") wsMode = v; },
    applySettingImmediate: (k, v) => { appliedImmediate.push([k, v]); values[k] = v; },
    applyAllSettings: (all) => { Object.assign(values, all); },
    saveSettingsPatch: async (batch) => {
      savedBatches.push(batch);
      return { values: Object.assign({}, values, batch), modifiedKeys: ["fontSize"] };
    },
    resetSettings: async (scope, target) => {
      resetCalls.push([scope, target]);
      if (scope === "single" && target === "fontSize") values.fontSize = 14;
      if (scope === "all") {
        reg.settings.forEach((s) => { values[s.key] = s.default; });
      }
      return { values, modifiedKeys: [] };
    },
    confirmAction: async () => true,
    toast: () => {}
  });

  const events = [];
  view.on("settings.changed", (d) => events.push(["settings", d.key, d.value]));
  view.on("theme.changed", (d) => events.push(["theme", d.key, d.value]));
  view.on("editor.preferences.changed", (d) => events.push(["editor", d.key, d.value]));

  const rootEl = doc.createElement("div");
  view.mount(rootEl, { values, registry: reg, modifiedKeys: [], warnings: [] });

  try {
    // 1. Sidebar categories rendered without card clutter or "& Rust"
    const navItems = rootEl.querySelectorAll(".sv-nav-btn");
    assert.equal(navItems.length, 11);
    assert.ok(rootEl.textContent.includes("Account & Sync"));
    assert.ok(!rootEl.textContent.includes("Advanced & Rust"));
    assert.equal(rootEl.querySelectorAll(".settings-card-grid").length, 0);

    // 2. Fuzzy scoring ranks exact key/label matches cleanly above weak matches
    const fontMeta = reg.settings.find((s) => s.key === "fontSize");
    const termFontMeta = reg.settings.find((s) => s.key === "terminalFontSize");
    assert.ok(scoreMatch(fontMeta.label, ["font", "size"]) >=
      scoreMatch(termFontMeta.label, ["font", "size"]));
    assert.ok(scoreMatch("font size", ["font", "size"]) > scoreMatch("terminal font size", ["font", "size"]));

    // 3. Appearance category includes Chromatic quick studio cards + live slider validation
    view.selectCategory("appearance");
    assert.equal(view.getActiveCategory(), "appearance");
    assert.ok(rootEl.querySelectorAll(".sv-theme-swatch").length >= 8);

    // Numeric clamping for fontSize (max 40, min 10)
    view.updateSetting(fontMeta, 999);
    assert.equal(view.getValues().fontSize, 40);
    assert.ok(events.some((e) => e[0] === "editor" && e[1] === "fontSize" && e[2] === 40));

    // Flush debounced persistence
    await view.flushPending();
    assert.equal(savedBatches.length, 1);
    assert.equal(savedBatches[0].fontSize, 40);

    // 4. Live Java code preview in Editor category reacts to settings
    view.selectCategory("editor");
    assert.ok(rootEl.querySelector(".sv-preview-box"));
    assert.ok(rootEl.querySelector(".sv-preview-code").textContent.includes("Player"));

    // 5. Reset single setting & reset all
    await view.resetSingle(fontMeta);
    assert.ok(resetCalls.some((c) => c[0] === "single" && c[1] === "fontSize"));
    await view.resetAllPreferences();
    assert.ok(resetCalls.some((c) => c[0] === "all"));

    // 6. Scroll position persistence across open()
    const content = rootEl.querySelector(".sv-content");
    content.scrollTop = 180;
    content.dispatchEvent({ type: "scroll" });
    view.open(rootEl, { focusSearch: false });
    assert.equal(rootEl.querySelector(".sv-content").scrollTop, 180);

    // 7. Search groups matches cleanly & restores previous category when cleared
    const searchInp = rootEl.querySelector("#sv-search");
    searchInp.value = "quick fix";
    searchInp.dispatchEvent({ type: "input" });
    const searchGroups = rootEl.querySelectorAll(".sv-group");
    assert.ok(searchGroups.length >= 1);
    searchInp.value = "";
    searchInp.dispatchEvent({ type: "input" });
    assert.equal(view.getActiveCategory(), "editor");

    // 8. Theme change triggers theme.changed event
    const themeMeta = reg.settings.find((s) => s.key === "theme");
    view.updateSetting(themeMeta, "obsidian", { immediate: true });
    assert.ok(events.some((e) => e[0] === "theme" && e[2] === "obsidian"));
  } finally {
    global.document = prevDoc;
    global.window = prevWindow;
  }
});
