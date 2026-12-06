const test = require("node:test");
const assert = require("node:assert/strict");
const LarkCommands = require("../web/js/commands.js");

test("Every default command complies with the 2-key maximum rule", () => {
  const all = LarkCommands.all();
  assert.ok(all.length >= 40, "Expected rich built-in command catalog");
  for (const cmd of all) {
    if (!cmd.defaultShortcut) continue;
    const res = LarkCommands.validateTwoKeyShortcut(cmd.defaultShortcut);
    assert.equal(res.ok, true, `Command ${cmd.id} failed 2-key rule: ${cmd.defaultShortcut} (${res.reason})`);
    assert.ok(res.keyCount <= 2, `Command ${cmd.id} exceeded 2 keys: ${cmd.defaultShortcut}`);
  }
});

test("validateTwoKeyShortcut enforces 2-key maximum and normalizes chords", () => {
  assert.deepEqual(LarkCommands.validateTwoKeyShortcut("ctrl + shift + p").ok, false);
  assert.deepEqual(LarkCommands.validateTwoKeyShortcut("Ctrl+Alt+S").ok, false);
  assert.deepEqual(LarkCommands.validateTwoKeyShortcut("Ctrl+K Ctrl+S").ok, false);
  assert.deepEqual(LarkCommands.validateTwoKeyShortcut("Shift+A").ok, false);
  assert.deepEqual(LarkCommands.validateTwoKeyShortcut("Ctrl").ok, false);

  const okCtrl = LarkCommands.validateTwoKeyShortcut(" control + . ");
  assert.equal(okCtrl.ok, true);
  assert.equal(okCtrl.normalized, "Ctrl+.");
  assert.equal(okCtrl.keyCount, 2);

  const okFn = LarkCommands.validateTwoKeyShortcut("f12");
  assert.equal(okFn.ok, true);
  assert.equal(okFn.normalized, "F12");
  assert.equal(okFn.keyCount, 1);
});

test("Context-aware conflict detection allows non-overlapping F2 scopes and flags global overlaps", () => {
  const reg = LarkCommands.createRegistry();
  // No built-in command may conflict with another built-in command
  for (const cmd of reg.all()) {
    if (cmd.native || !cmd.shortcut) continue;
    assert.deepEqual(reg.findConflicts(cmd.id, cmd.shortcut), [], `Default conflict on ${cmd.id} (${cmd.shortcut})`);
  }
  // F2 is bound to code.renameSymbol (editor) and file.rename (explorer) with zero conflict
  assert.deepEqual(reg.findConflicts("code.renameSymbol", "F2"), []);
  assert.deepEqual(reg.findConflicts("file.rename", "F2"), []);

  // Setting a global shortcut to Ctrl+S conflicts with file.save
  const res = reg.setBinding("tools.scratch", "Ctrl+S");
  assert.equal(res.ok, true);
  assert.ok(res.conflicts.some((c) => c.id === "file.save"));

  // Rejecting 3-key custom binding
  const bad = reg.setBinding("tools.scratch", "Ctrl+Shift+N");
  assert.equal(bad.ok, false);
});

test("dispatchKeyEvent respects terminal, input, editor, explorer, and debugger priority", () => {
  const reg = LarkCommands.createRegistry();
  const called = [];
  let debugActive = false;

  reg.bindHandlers({
    "run.start": () => called.push("run.start"),
    "debug.continue": () => called.push("debug.continue"),
    "code.renameSymbol": () => called.push("code.renameSymbol"),
    "file.rename": () => called.push("file.rename"),
    "view.toggleTerminal": () => called.push("view.toggleTerminal"),
    "workbench.commandPalette": () => called.push("workbench.commandPalette")
  }, {
    isDebugActive: () => debugActive,
    isModalOpen: () => false,
    isPaletteOpen: () => false,
    isSettingsOpen: () => false
  });

  const makeEl = (matched) => ({
    closest: (sel) => (matched.includes(sel) ? {} : null),
    matches: (sel) => matched.includes(sel),
    isContentEditable: false
  });

  const makeEvt = (key, code, mods, target) => {
    let prevented = false;
    let stopped = false;
    return {
      key,
      code,
      ctrlKey: !!mods.ctrl,
      metaKey: false,
      altKey: !!mods.alt,
      shiftKey: !!mods.shift,
      target,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
      get prevented() { return prevented; },
      get stopped() { return stopped; }
    };
  };

  // Terminal must NOT intercept Ctrl+C
  const termEl = makeEl(["#terminal-pane"]);
  assert.equal(reg.dispatchKeyEvent(makeEvt("c", "KeyC", { ctrl: true }, termEl)), false);
  // Terminal DOES allow Ctrl+J to toggle terminal
  assert.equal(reg.dispatchKeyEvent(makeEvt("j", "KeyJ", { ctrl: true }, termEl)), "view.toggleTerminal");

  // Regular text input must NOT intercept normal shortcuts
  const inputEl = makeEl(["input, textarea, select"]);
  assert.equal(reg.dispatchKeyEvent(makeEvt("F5", "F5", {}, inputEl)), false);
  // Regular input DOES allow Ctrl+K palette
  assert.equal(reg.dispatchKeyEvent(makeEvt("k", "KeyK", { ctrl: true }, inputEl)), "workbench.commandPalette");

  // F2 dispatches based on explorer vs editor focus
  assert.equal(reg.dispatchKeyEvent(makeEvt("F2", "F2", {}, makeEl([".CodeMirror"]))), "code.renameSymbol");
  assert.equal(reg.dispatchKeyEvent(makeEvt("F2", "F2", {}, makeEl(["#files"]))), "file.rename");

  // F5 dispatches run.start normally, and debug.continue when debugging is active
  debugActive = false;
  assert.equal(reg.dispatchKeyEvent(makeEvt("F5", "F5", {}, makeEl([".CodeMirror"]))), "run.start");
  debugActive = true;
  assert.equal(reg.dispatchKeyEvent(makeEvt("F5", "F5", {}, makeEl([".CodeMirror"]))), "debug.continue");

  assert.deepEqual(called, [
    "view.toggleTerminal",
    "workbench.commandPalette",
    "code.renameSymbol",
    "file.rename",
    "run.start",
    "debug.continue"
  ]);
});

test("Settings workspace tab allows Ctrl+W and global tab shortcuts without hijacking text typing", () => {
  const closed = [];
  const reg = LarkCommands.createRegistry();
  reg.bindHandlers({
    "file.close": () => closed.push("closed"),
    "tab.next": () => closed.push("next")
  }, {
    isDebugActive: () => false,
    isModalOpen: () => false,
    isPaletteOpen: () => false,
    isSettingsOpen: () => true
  });

  const makeEvt = (key, code, mods, target) => ({
    key,
    code,
    ctrlKey: !!mods.ctrl,
    altKey: !!mods.alt,
    shiftKey: !!mods.shift,
    metaKey: false,
    preventDefault() {},
    stopPropagation() {},
    target
  });
  const settingsBtn = { closest: (sel) => (sel === "#settings-view" ? {} : null), matches: () => false };
  const settingsSearch = {
    closest: (sel) => (sel === "#settings-view" ? {} : null),
    matches: (sel) => sel === "input, textarea, select"
  };

  assert.equal(reg.dispatchKeyEvent(makeEvt("w", "KeyW", { ctrl: true }, settingsBtn)), "file.close");
  assert.equal(reg.dispatchKeyEvent(makeEvt("w", "KeyW", { ctrl: true }, settingsSearch)), "file.close");
  assert.equal(reg.dispatchKeyEvent(makeEvt("Tab", "Tab", { ctrl: true }, settingsBtn)), "tab.next");
  assert.equal(reg.dispatchKeyEvent(makeEvt("f", "KeyF", { ctrl: true }, settingsSearch)), false);
  assert.deepEqual(closed, ["closed", "closed", "next"]);
});

test("Command search ranks exact/prefix/fuzzy matches and prioritizes recent executions", async () => {
  const reg = LarkCommands.createRegistry();
  reg.bindHandlers({
    "code.quickFixAll": () => {}
  });
  await reg.execute("code.quickFixAll");

  const emptyQuery = reg.search("");
  assert.equal(emptyQuery[0].id, "code.quickFixAll");

  const qf = reg.search("quick fix");
  assert.ok(qf.length >= 2);
  assert.ok(qf.some((r) => r.id === "code.quickFix"));
});

test("Compiled Rust WASM lark-search.wasm loads and scores commands / validates 2-key policy", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const LarkSearch = require("../web/js/lark-search.js");
  const bytes = fs.readFileSync(path.join(__dirname, "..", "web", "js", "lark-search.wasm"));
  const inst = await WebAssembly.instantiate(bytes);
  const helpers = LarkSearch.createHelpers(inst.instance.exports);

  const exact = helpers.scoreCommand("quick fix", "quick fix\0code intelligence repair");
  const fuzzy = helpers.scoreCommand("qf", "quick fix\0code intelligence repair");
  const miss = helpers.scoreCommand("zzz", "quick fix\0code intelligence repair");
  assert.ok(exact > fuzzy);
  assert.ok(fuzzy > 0);
  assert.equal(miss, 0);

  assert.equal(helpers.validateShortcut("Ctrl+S"), true);
  assert.equal(helpers.validateShortcut("F12"), true);
  assert.equal(helpers.validateShortcut("Ctrl+Shift+P"), false);
  assert.equal(helpers.validateShortcut("Ctrl+K Ctrl+S"), false);
});
