const test = require("node:test");
const assert = require("node:assert/strict");
const LarkCommands = require("../web/js/commands.js");
const LarkWorkspace = require("../web/js/workspace-v2.js");

test("WorkspaceV2 separates Ctrl+K command palette from Ctrl+P quick file open", () => {
  globalThis.LarkCommands = LarkCommands;
  const ctrl = LarkWorkspace.createWorkspaceController({
    legacyPaletteEntries: (q) => [{ kind: "file", label: "Main.java", path: "src/Main.java" }],
    getOutlineItems: () => [{ kind: "method", name: "main", line: 3 }],
    getActivePath: () => "src/Main.java"
  });

  const cmdPalette = ctrl.buildPaletteRows("commands", "quick fix");
  assert.match(cmdPalette.section, /^Commands/);
  assert.ok(cmdPalette.rows.some((r) => r.label === "Quick Fix" && r.shortcut === "Ctrl+."));

  const quickOpen = ctrl.buildPaletteRows("open", "Main");
  assert.match(quickOpen.section, /^Files & Symbols/);
  assert.equal(quickOpen.rows[0].path, "src/Main.java");

  // Typing '>' inside Ctrl+P switches seamlessly to commands
  const prefixedCmd = ctrl.buildPaletteRows("open", ">beautify");
  assert.match(prefixedCmd.section, /^Commands/);
  assert.ok(prefixedCmd.rows.some((r) => r.label.includes("Beautify")));

  // Typing '@' inside Ctrl+P filters current-file outline symbols
  const outlineJump = ctrl.buildPaletteRows("open", "@main");
  assert.match(outlineJump.section, /^Symbols/);
  assert.equal(outlineJump.rows[0].line, 3);
});

test("Settings modal and Activity Rail index.html wiring preserve critical DOM contracts", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "..", "web", "index.html"), "utf8");

  // Three top zones & required top controls
  assert.ok(html.includes('id="top-left"'));
  assert.ok(html.includes('id="top-center"'));
  assert.ok(html.includes('id="top-right"'));
  assert.ok(html.includes('id="project-menu"'));
  assert.ok(html.includes('id="file-menu-btn"'));
  assert.ok(html.includes('id="github"'));
  assert.ok(html.includes('id="share-open"'));
  assert.ok(html.includes('id="java-assist"'));
  assert.ok(html.includes('id="extras"'));
  assert.ok(html.includes('id="layout-btn"'));
  assert.ok(html.includes('id="settings"'));

  // Activity rail + single-view panes + breadcrumbs + integrated settings view
  assert.ok(html.includes('id="activity-rail"'));
  assert.ok(html.includes('data-activity="explorer"'));
  assert.ok(html.includes('data-activity="search"'));
  assert.ok(html.includes('data-activity="bookmarks"'));
  assert.ok(html.includes('data-activity="outline"'));
  assert.ok(html.includes('id="editor-breadcrumbs"'));
  assert.ok(html.includes('id="settings-view"'));
  assert.ok(html.includes('css/settings.css'));
  assert.ok(html.includes('js/settings-view.js'));
  assert.ok(!html.includes('id="settings-modal"'));
  assert.ok(!html.includes('id="rust-status-card"'));
  assert.ok(!html.includes('id="rust-bench-btn"'));

  const settingsJs = fs.readFileSync(path.join(__dirname, "..", "web", "js", "settings-view.js"), "utf8");
  const settingsRs = fs.readFileSync(path.join(__dirname, "..", "native", "lark-native", "src", "settings.rs"), "utf8");
  assert.ok(settingsJs.includes("LarkSettingsView"));
  assert.ok(settingsJs.includes("renderCategoryPane"));
  assert.ok(settingsRs.includes('"quickFixEnabled"'));
  assert.ok(settingsRs.includes('"quickFixStrength"'));
  assert.ok(!settingsJs.includes("Advanced & Rust"));
  assert.ok(!settingsRs.includes("Advanced & Rust"));

  // Simplified segmented execution pill (no redundant "Main" label) + contextual debug controls
  assert.ok(!html.includes('<span>Main</span>'));
  assert.ok(html.includes('class="top-zone top-group-run exec-pill"'));
  assert.ok(html.includes('id="top-debug-ctx"'));
  assert.ok(html.includes('id="top-dbg-continue"'));

  const css = fs.readFileSync(path.join(__dirname, "..", "web", "css", "workspace-v2.css"), "utf8");
  assert.ok(css.includes("font-size: 16px;"));
  assert.ok(css.includes("--surface-rail:"));
  assert.ok(css.includes("--surface-panel:"));
  assert.ok(css.includes("--surface-editor:"));
});
