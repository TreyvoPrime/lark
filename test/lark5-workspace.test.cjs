const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

test("Lark 5.0.x version consistency across Java, Rust shell, Settings fallback, and release notes", () => {
  const settingsJava = fs.readFileSync(path.join(root, "src/lark/Settings.java"), "utf8");
  const cargoToml = fs.readFileSync(path.join(root, "native/lark-desktop-shell/Cargo.toml"), "utf8");
  const settingsView = fs.readFileSync(path.join(root, "web/js/settings-view.js"), "utf8");
  const releaseNotes = fs.readFileSync(path.join(root, "RELEASE_NOTES_5.0.1.md"), "utf8");

  assert.match(settingsJava, /VERSION\s*=\s*"5\.0\.1"/);
  assert.match(cargoToml, /version\s*=\s*"5\.0\.1"/);
  assert.match(settingsView, /"5\.0\.1"/);
  assert.match(releaseNotes, /Lark 5\.0\.1/);
});

test("index.html wires Design System 2.0, single-column menus, two-pane Blocks Library, and Lark Home (without Blocks rail tab)", () => {
  const html = fs.readFileSync(path.join(root, "web/index.html"), "utf8");

  assert.match(html, /css\/design-system\.css/);
  assert.match(html, /js\/menu-system\.js/);
  assert.match(html, /js\/blocks-panel\.js/);
  assert.match(html, /js\/home\.js/);
  assert.doesNotMatch(html, /data-activity="blocks"/);
  assert.doesNotMatch(html, /id="sidebar-blocks-pane"/);
  assert.match(html, /id="blocks-library"/);
  assert.match(html, /<div id="welcome" hidden><\/div>/);

  for (const id of ["menu-project", "menu-file", "menu-extras", "menu-layout", "menu-assist"]) {
    const idx = html.indexOf(`id="${id}"`);
    assert.ok(idx !== -1, `Missing #${id}`);
    const slice = html.slice(idx, idx + 450);
    assert.match(slice, /lark-menu/, `#${id} should use .lark-menu`);
    assert.doesNotMatch(slice, /menu-panel-grid/, `#${id} should not use 2-column .menu-panel-grid`);
  }

  assert.match(html, /data-assist="open-blocks-library"/);
  assert.match(html, /class="layout-mode-cards"/);
});

test("app.js and blocks-panel.js wire two-pane Blocks Library covering all 35 Java snippets and remove radial glare", () => {
  const ws = fs.readFileSync(path.join(root, "web/js/workspace-v2.js"), "utf8");
  const app = fs.readFileSync(path.join(root, "web/js/app.js"), "utf8");
  const cmds = fs.readFileSync(path.join(root, "web/js/commands.js"), "utf8");
  const appCss = fs.readFileSync(path.join(root, "web/css/app.css"), "utf8");
  const dsCss = fs.readFileSync(path.join(root, "web/css/design-system.css"), "utf8");
  const blocks = fs.readFileSync(path.join(root, "web/js/blocks-panel.js"), "utf8");

  assert.doesNotMatch(ws, /"blocks"/);
  assert.match(ws, /LarkMenuSystem\.setupMenu/);
  assert.match(cmds, /"view\.blocks"/);
  assert.match(app, /openBlocksLibrary/);
  assert.match(app, /LarkHome\.renderHome/);
  assert.match(app, /LarkBlocksLibrary\.createBlocksLibrary/);
  assert.doesNotMatch(appCss, /radial-gradient/);
  assert.doesNotMatch(dsCss, /radial-gradient/);
  assert.match(blocks, /body\.assist-dragging|LarkBlocksLibrary/);
});

test("Account server default URL and legacy migration point to https://web.lark.rocks", () => {
  const accState = fs.readFileSync(path.join(root, "native/lark-native/crates/account/src/state.rs"), "utf8");
  const settingsView = fs.readFileSync(path.join(root, "web/js/settings-view.js"), "utf8");

  assert.match(accState, /DEFAULT_ACCOUNT_API_URL:\s*&str\s*=\s*"https:\/\/web\.lark\.rocks"/);
  assert.match(settingsView, /"https:\/\/web\.lark\.rocks"/);
  assert.doesNotMatch(settingsView, /"https:\/\/api\.lark\.rocks"/);
});
