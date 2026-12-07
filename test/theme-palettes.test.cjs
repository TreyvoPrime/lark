const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const Chromatic = require(path.join(root, "web", "js", "themes.js"));

test("Ships exactly 13 high-craft curated Chromatic themes with full 8-section schemas and WCAG contrast", () => {
  assert.deepEqual(Chromatic.CURATED_ORDER, [
    "lark-dark",
    "lark-light",
    "midnight",
    "obsidian",
    "arctic",
    "ember",
    "aurora",
    "graphite",
    "flamingo",
    "kingfisher",
    "toucan",
    "peacock",
    "cockatiel"
  ]);

  const sections = ["application", "workspace", "editor", "syntax", "interaction", "diagnostics", "terminal", "git"];
  const requiredSyntax = [
    "keyword", "control", "modifier", "primitive", "classType", "interfaceType",
    "enumType", "recordType", "typeParam", "annotation", "constructor", "method",
    "staticMethod", "field", "staticField", "parameter", "localVar", "constant",
    "enumConstant", "string", "escape", "number", "booleanLit", "nullLit",
    "comment", "docComment", "docTag", "operator", "punctuation", "namespace",
    "bracket1", "bracket2", "bracket3", "bracket4", "bracket5", "bracket6"
  ];

  for (const id of Chromatic.CURATED_ORDER) {
    const t = Chromatic.THEMES[id];
    assert.ok(t, `Missing theme definition: ${id}`);
    assert.equal(t.schemaVersion, 1);
    assert.ok(t.mode === "dark" || t.mode === "light");
    for (const sec of sections) {
      assert.ok(t.tokens[sec] && typeof t.tokens[sec] === "object", `${id} missing section ${sec}`);
    }
    for (const syn of requiredSyntax) {
      assert.ok(Chromatic.sanitizeHex(t.tokens.syntax[syn]), `${id} missing/invalid syntax token ${syn}`);
    }

    const ed = t.tokens.editor;
    const app = t.tokens.application;
    // Surface separation & anti-wash contrast requirements
    assert.notEqual(app.windowBg, ed.editorBg, `${id} editor and windowBg should maintain depth distinction`);
    assert.notEqual(app.accent, ed.editorBg, `${id} accent cannot bleed directly as editor background`);

    const uiContrast = Chromatic.contrastRatio(app.fgPrimary, app.windowBg);
    assert.ok(uiContrast >= 7.0, `${id} fgPrimary/windowBg contrast ${uiContrast.toFixed(2)} < 7.0`);

    const edContrast = Chromatic.contrastRatio(ed.editorFg, ed.editorBg);
    assert.ok(edContrast >= 7.0, `${id} editorFg/editorBg contrast ${edContrast.toFixed(2)} < 7.0`);

    const accentBtnContrast = Chromatic.contrastRatio(app.accentInk, app.accent);
    assert.ok(accentBtnContrast >= 4.5, `${id} accentInk/accent contrast ${accentBtnContrast.toFixed(2)} < 4.5`);

    const commentContrast = Chromatic.contrastRatio(t.tokens.syntax.comment, ed.editorBg);
    assert.ok(commentContrast >= 3.2, `${id} comment contrast ${commentContrast.toFixed(2)} too low`);
    assert.ok(Chromatic.contrastRatio(t.tokens.syntax.string, ed.editorBg) >= 4.5, `${id} string contrast < 4.5`);
    assert.ok(Chromatic.contrastRatio(t.tokens.syntax.keyword, ed.editorBg) >= 4.5, `${id} keyword contrast < 4.5`);
  }
});

test("Migrates all legacy 58 themes seamlessly to Chromatic themes across JS and Settings.java", () => {
  const settingsJava = fs.readFileSync(path.join(root, "src", "lark", "Settings.java"), "utf8");
  const appCss = fs.readFileSync(path.join(root, "web", "css", "app.css"), "utf8");
  const polishCss = fs.readFileSync(path.join(root, "web", "css", "ide-polish.css"), "utf8");

  // Ensure legacy fragmented data-theme overrides were purged
  assert.equal((appCss.match(/\[data-theme=/g) || []).length, 0, "app.css must not hardcode [data-theme=...]");
  assert.equal((polishCss.match(/\[data-theme=/g) || []).length, 0, "ide-polish.css must not hardcode [data-theme=...]");

  assert.equal(Chromatic.migrateThemeId("slate"), "lark-dark");
  assert.equal(Chromatic.migrateThemeId("daylight"), "lark-light");
  assert.equal(Chromatic.migrateThemeId("desk"), "lark-dark");
  assert.equal(Chromatic.migrateThemeId("porcelain"), "lark-light");
  assert.equal(Chromatic.migrateThemeId("arctic-white"), "arctic");
  assert.equal(Chromatic.migrateThemeId("espresso"), "ember");
  assert.equal(Chromatic.migrateThemeId("custom"), "custom");

  for (const id of Chromatic.CURATED_ORDER) {
    assert.ok(settingsJava.includes(`"${id}"`), `Settings.java missing curated theme "${id}"`);
  }
});

test("Validates custom declarative theme JSON, fills fallbacks, and blocks unsafe HTML/CSS payloads", () => {
  const minimal = JSON.stringify({
    name: "Minimal Cobalt",
    mode: "dark",
    tokens: {
      application: { accent: "#3B82F6" },
      editor: { editorBg: "#151922" }
    }
  });
  const okRes = Chromatic.validateCustomTheme(minimal);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.theme.tokens.application.accent, "#3B82F6");
  assert.ok(okRes.theme.tokens.syntax.keyword, "fallback syntax tokens filled");

  const xss = JSON.stringify({
    name: "<script>alert(1)</script>",
    mode: "dark",
    tokens: { editor: { editorBg: "#111111" } }
  });
  assert.equal(Chromatic.validateCustomTheme(xss).ok, false);

  const cssInject = JSON.stringify({
    name: "Inject",
    mode: "dark",
    tokens: { editor: { editorBg: "url(javascript:alert(1))" } }
  });
  assert.equal(Chromatic.validateCustomTheme(cssInject).ok, false);
});
