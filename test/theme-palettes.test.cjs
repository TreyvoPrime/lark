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

// 5.0.1: the five new themes must meet WCAG AA (4.5:1) for text, including faint/muted text,
// line numbers, comments, placeholders and Git badges (drawn on a 12% tint of their own colour).
test("5.0.1 themes meet WCAG AA 4.5:1 for faint, muted, line numbers, comments, placeholders and Git badges", () => {
  const NEW = ["flamingo", "kingfisher", "toucan", "peacock", "cockatiel"];
  const AA = 4.5;
  const isHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.replace("#", "").slice(i, i + 2), 16));
  const mix = (base, over, t) =>
    "#" + rgb(base).map((v, i) => Math.round(v + (rgb(over)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  const ratio = (a, b) => Chromatic.contrastRatio(a, b);

  const polish = fs.readFileSync(path.join(root, "web", "css", "ide-polish.css"), "utf8");
  const phRule = polish.match(/input::placeholder[^{]*\{([^}]*)\}/);
  assert.ok(phRule, "placeholder rule exists");
  assert.match(phRule[1], /opacity:\s*var\(--placeholder-opacity/, "placeholder opacity is theme-controlled");

  for (const id of NEW) {
    const resolved = Chromatic.resolveTheme({ theme: id });
    const vars = Chromatic.themeToCssVars(resolved);
    const t = resolved.tokens;
    const A = t.application, W = t.workspace, E = t.editor;
    const appBgs = Object.entries({ ...A, ...W, ...t.interaction })
      .filter(([k, v]) => /Bg$/.test(k) && isHex(v));
    const worst = (fg, bgs) => Math.min(...bgs.map(([, bg]) => ratio(fg, bg)));
    const atLeast = (label, r) => assert.ok(r >= AA, `${id} ${label}: ${r.toFixed(2)} < ${AA}`);

    // Faint / muted text on every app surface (incl. hover/active control rows, menus, modals).
    atLeast("faint text (fgMuted)", worst(A.fgMuted, appBgs));
    atLeast("muted text (fgSecondary)", worst(A.fgSecondary, appBgs));
    assert.equal(vars["--faint"], A.fgMuted);

    // Accent links / text (Cockatiel's orange accent).
    atLeast("accent text/links", worst(A.accent, appBgs));

    // Line numbers.
    atLeast("line numbers (gutterFg)", Math.min(ratio(E.gutterFg, E.gutterBg), ratio(E.gutterFg, E.editorBg)));

    // Comments (on the editor and on the current-line highlight).
    for (const k of ["comment", "docComment"]) {
      atLeast(`syntax.${k}`, Math.min(ratio(t.syntax[k], E.editorBg), ratio(t.syntax[k], E.lineHighlight)));
    }

    // Placeholder: --muted at the theme's placeholder opacity, over input surfaces.
    const op = Number(vars["--placeholder-opacity"]);
    assert.equal(op, 1, `${id} placeholder opacity`);
    const phColor = vars["--muted"];
    const inputBgs = [["controlBg", t.interaction.controlBg], ["panelBg", W.panelBg], ["modalBg", W.modalBg], ["windowBg", A.windowBg]].filter(([, v]) => isHex(v));
    atLeast("placeholder text", Math.min(...inputBgs.map(([, bg]) => ratio(mix(bg, phColor, op), bg))));

    // Git badges: colour on a 12% tint of itself over the Changes panel / sidebar / window.
    const badgeSurfaces = [W.panelBg, W.sidebarBg, A.windowBg].filter(isHex);
    for (const [k, c] of Object.entries(t.git)) {
      if (!isHex(c)) continue;
      atLeast(`git badge ${k}`, Math.min(...badgeSurfaces.map((s) => ratio(c, mix(s, c, 0.12)))));
      atLeast(`git ${k} text`, Math.min(...badgeSurfaces.map((s) => ratio(c, s))));
    }
  }
});

test("Older themes keep their shared Git palette and 0.7 placeholder opacity", () => {
  const vars = Chromatic.themeToCssVars(Chromatic.resolveTheme({ theme: "lark-dark" }));
  assert.equal(vars["--placeholder-opacity"], ".7");
  assert.equal(Chromatic.themeToCssVars(Chromatic.resolveTheme({ theme: "midnight" }))["--git-ignored"], "#687385");
});

test("5.0.1 themes: terminal and ANSI colours meet WCAG AA 4.5:1 on the terminal background", () => {
  const NEW = ["flamingo", "kingfisher", "toucan", "peacock", "cockatiel"];
  // black / brightBlack are the ANSI "black", used for dark backgrounds and dim styling, not body text.
  const skip = new Set(["bg", "black", "brightBlack", "selection", "cursorAccent"]);
  const isHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  for (const id of NEW) {
    const tm = Chromatic.resolveTheme({ theme: id }).tokens.terminal;
    assert.ok(isHex(tm.bg), `${id} terminal bg`);
    const vars = Chromatic.themeToCssVars(Chromatic.resolveTheme({ theme: id }));
    for (const [k, c] of Object.entries(tm)) {
      if (skip.has(k) || !isHex(c)) continue;
      const r = Chromatic.contrastRatio(c, tm.bg);
      assert.ok(r >= 4.5, `${id} terminal.${k} ${c} on ${tm.bg}: ${r.toFixed(2)} < 4.5`);
    }
    assert.equal(vars["--term-cursor"], tm.cursor);
  }
});

test("5.0.1 themes: every Git/diff colour meets WCAG AA on dialog, panel and tinted badge/diff-line backgrounds", () => {
  const NEW = ["flamingo", "kingfisher", "toucan", "peacock", "cockatiel"];
  const AA = 4.5;
  const isHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.replace("#", "").slice(i, i + 2), 16));
  const mix = (base, over, t) =>
    "#" + rgb(base).map((v, i) => Math.round(v + (rgb(over)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  const bgVals = (o) => Object.entries(o || {}).filter(([k, v]) => /Bg$/.test(k) && isHex(v));
  for (const id of NEW) {
    const t = Chromatic.resolveTheme({ theme: id }).tokens;
    const surfaces = [...bgVals(t.application), ...bgVals(t.workspace), ...bgVals(t.interaction)];
    // Must include dialogs (modal/dropdown) and panels.
    for (const need of ["modalBg", "panelBg"]) {
      assert.ok(surfaces.some(([k]) => k === need), `${id} has ${need}`);
    }
    const editorBg = t.editor.editorBg;
    // Diff line backgrounds: 18% of the added/deleted colour over the diff (editor) background.
    const diffLines = [["diff added line", mix(editorBg, t.git.added, 0.18)], ["diff deleted line", mix(editorBg, t.git.deleted, 0.18)]];
    for (const [k, c] of Object.entries(t.git)) {
      if (!isHex(c)) continue;
      for (const [sn, sv] of surfaces) {
        const plain = Chromatic.contrastRatio(c, sv);
        assert.ok(plain >= AA, `${id} git.${k} ${c} on ${sn} ${sv}: ${plain.toFixed(2)} < ${AA}`);
        // Git badges: text on a 12% tint of their own colour over that surface.
        const badge = Chromatic.contrastRatio(c, mix(sv, c, 0.12));
        assert.ok(badge >= AA, `${id} git badge ${k} ${c} on 12% tint over ${sn} ${sv}: ${badge.toFixed(2)} < ${AA}`);
      }
      // Diff markers (+ / −) and text on added/deleted diff lines.
      for (const [dn, dv] of diffLines) {
        const r = Chromatic.contrastRatio(c, dv);
        assert.ok(r >= AA, `${id} git.${k} ${c} on ${dn} ${dv}: ${r.toFixed(2)} < ${AA}`);
      }
    }
  }
});
