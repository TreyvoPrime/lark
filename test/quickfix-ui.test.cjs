const test = require("node:test");
const assert = require("node:assert/strict");
const LarkIntel = require("../web/js/intel-client.js");

test("Dismissals persist per diagnostic/action and auto-reconcile on syntax change", () => {
  LarkIntel.Dismissals.clearAll();
  const diag = {
    file: "Main.java",
    code: "lark.string.eq",
    line: 5,
    fingerprint: "abc123",
    plain: "String =="
  };
  const act1 = { id: "string-objects-equals:1", title: "Objects.equals" };
  const act2 = { id: "string-equals:1", title: ".equals" };

  // Dismiss single action
  LarkIntel.Dismissals.dismissAction("proj1", diag, act1);
  let filtered = LarkIntel.Dismissals.filterActions("proj1", diag, [act1, act2]);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, act2.id);

  // Dismiss whole diagnostic (does not hide diagnostic itself, only its suggestions)
  LarkIntel.Dismissals.dismissDiagnostic("proj1", diag);
  assert.equal(LarkIntel.Dismissals.isDiagnosticDismissed("proj1", diag), true);
  assert.equal(LarkIntel.Dismissals.filterActions("proj1", diag, [act1, act2]).length, 0);

  // When code changes so fingerprint changes, reconciliation restores automatically
  const changed = LarkIntel.Dismissals.reconcileFile("proj1", "Main.java", [
    { file: "Main.java", code: "lark.string.eq", fingerprint: "xyz999" }
  ]);
  assert.equal(changed, true);
  assert.equal(LarkIntel.Dismissals.isDiagnosticDismissed("proj1", diag), false);

  // Manual restore for project
  LarkIntel.Dismissals.dismissDiagnostic("proj1", diag);
  assert.equal(LarkIntel.Dismissals.restoreForProject("proj1"), 1);
  assert.equal(LarkIntel.Dismissals.isDiagnosticDismissed("proj1", diag), false);

  // FailedFixes stops offering quick fix until line fingerprint changes
  LarkIntel.FailedFixes.clearAll();
  LarkIntel.FailedFixes.markFailed("proj1", diag, "did not resolve");
  assert.equal(LarkIntel.FailedFixes.isFailed("proj1", diag), true);
  LarkIntel.FailedFixes.reconcileFile("proj1", "Main.java", [
    { file: "Main.java", code: "lark.string.eq", fingerprint: "changed-fp" }
  ]);
  assert.equal(LarkIntel.FailedFixes.isFailed("proj1", diag), false);
});

test("renderRichText supports both (node, text) and (tag, className, text) without throwing", () => {
  const made = [];
  globalThis.document = {
    createElement: (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        appendChild(child) { this.children.push(child); return child; }
      };
      made.push(node);
      return node;
    },
    createTextNode: (t) => ({ nodeType: 3, textContent: t })
  };
  const qf = require("../web/js/quickfix-ui.js");
  const target = globalThis.document.createElement("span");
  qf.renderRichText(target, "Use `.equals()` cleanly");
  assert.equal(target.children.length, 3);
  assert.equal(target.children[1].tagName, "CODE");
  assert.equal(target.children[1].textContent, ".equals()");

  const created = qf.renderRichText("div", "qf-hover-msg", "Missing `;`");
  assert.equal(created.tagName, "DIV");
  assert.equal(created.className, "qf-hover-msg");
  assert.equal(created.children[1].textContent, ";");
});

test("Transactional edit applier rejects stale versions and overlaps, and rolls back on failure", async () => {
  const v = LarkIntel.bumpVersion("Main.java");
  const files = new Map([["Main.java", "int a = 1\nint b = 2\n"]]);

  // 1. Reject stale version
  const staleRes = await LarkIntel.applyEditsTransaction(
    [{ file: "Main.java", startLine: 1, startCol: 10, endLine: 1, endCol: 10, newText: ";" }],
    v - 1,
    {
      getContent: (p) => files.get(p),
      applyToFile: () => { throw new Error("should not apply"); },
      restoreFile: () => {}
    }
  );
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.reason, "stale");

  // 2. Reject overlapping edits
  const overlapRes = await LarkIntel.applyEditsTransaction(
    [
      { file: "Main.java", startLine: 1, startCol: 1, endLine: 1, endCol: 5, newText: "x" },
      { file: "Main.java", startLine: 1, startCol: 3, endLine: 1, endCol: 8, newText: "y" }
    ],
    v,
    {
      getContent: (p) => files.get(p),
      applyToFile: () => { throw new Error("should not apply"); },
      restoreFile: () => {}
    }
  );
  assert.equal(overlapRes.ok, false);
  assert.equal(overlapRes.reason, "overlap");

  // 3. Rollback on afterApply failure
  const rollbackRes = await LarkIntel.applyEditsTransaction(
    [{ file: "Main.java", startLine: 1, startCol: 10, endLine: 1, endCol: 10, newText: ";" }],
    v,
    {
      getContent: (p) => files.get(p),
      applyToFile: (p) => { files.set(p, "MUTATED"); },
      restoreFile: (p, orig) => { files.set(p, orig); },
      afterApply: async () => { throw new Error("disk error"); }
    }
  );
  assert.equal(rollbackRes.ok, false);
  assert.equal(files.get("Main.java"), "int a = 1\nint b = 2\n");
});

test("openPickerForDiagnostic reports resolved state and refreshes Problems when server returns resolved=true", async () => {
  const nodesById = new Map();
  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      id: "",
      className: "",
      textContent: "",
      hidden: false,
      disabled: false,
      type: "",
      title: "",
      tabIndex: 0,
      dataset: {},
      children: [],
      listeners: {},
      classList: { toggle() {} },
      setAttribute() {},
      addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      append(...items) { items.forEach((i) => this.appendChild(i)); },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...items) { this.children = [...items]; },
      querySelectorAll() { return []; },
      closest() { return null; },
      scrollIntoView() {}
    };
    return node;
  }
  const bodyEl = makeNode("div");
  globalThis.document = {
    body: bodyEl,
    createElement(tag) {
      const n = makeNode(tag);
      return n;
    },
    createTextNode(t) { return { nodeType: 3, textContent: t }; },
    addEventListener() {}
  };

  delete require.cache[require.resolve("../web/js/quickfix-ui.js")];
  const qf = require("../web/js/quickfix-ui.js");
  let refreshed = 0;
  qf.init({
    projectId: () => "proj1",
    settings: () => ({ intelPreviews: true }),
    toast: () => {},
    focusEditor: () => {},
    fetchActions: async () => ({ ok: true, diagnostics: [], actions: [], resolved: true }),
    refreshProblems: () => { refreshed++; }
  });
  await qf.openPickerForDiagnostic({ file: "Main.java", line: 3, column: 1, message: "Unused import `java.util.List`" });
  assert.equal(refreshed, 1);
  const flatText = JSON.stringify(bodyEl.children);
  assert.match(flatText, /already appears resolved/i);
});

test("openFixAllModal provides Select all, Safe only, Clear, and calls applyFixSelection for partial selection", async () => {
  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      id: "",
      className: "",
      textContent: "",
      hidden: false,
      disabled: false,
      checked: false,
      type: "",
      title: "",
      tabIndex: 0,
      dataset: {},
      children: [],
      listeners: {},
      classList: { toggle() {} },
      setAttribute() {},
      addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      append(...items) { items.forEach((i) => this.appendChild(i)); },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...items) { this.children = [...items]; },
      querySelectorAll() { return []; },
      closest() { return null; },
      scrollIntoView() {}
    };
    return node;
  }
  const bodyEl = makeNode("div");
  const allCreated = [];
  globalThis.document = {
    body: bodyEl,
    createElement(tag) {
      const n = makeNode(tag);
      allCreated.push(n);
      return n;
    },
    createTextNode(t) { return { nodeType: 3, textContent: t }; },
    addEventListener() {}
  };

  delete require.cache[require.resolve("../web/js/quickfix-ui.js")];
  const qf = require("../web/js/quickfix-ui.js");
  let sentSelection = null;
  qf.init({
    projectId: () => "proj1",
    settings: () => ({ quickFixEnabled: true }),
    toast: () => {},
    focusEditor: () => {},
    fetchFixAll: async () => ({
      ok: true,
      version: 7,
      actions: [
        { id: "a1", title: "Add semicolon", safety: "safe", affectedFiles: ["Main.java"] },
        { id: "a2", title: "Import java.util.List", safety: "review", affectedFiles: ["Main.java"] }
      ],
      updatedFiles: { "Main.java": "safe-only-output" }
    }),
    applyFixSelection: async (file, specs, version) => {
      sentSelection = { file, specs, version };
      return specs.length;
    }
  });

  await qf.openFixAllModal("Main.java");
  const checkboxes = allCreated.filter((n) => n.tagName === "INPUT" && n.type === "checkbox");
  assert.equal(checkboxes.length, 2);
  assert.equal(checkboxes[0].checked, true);
  assert.equal(checkboxes[1].checked, false);

  const btn = (labelPrefix) => allCreated.find((n) => n.tagName === "BUTTON" && String(n.textContent).startsWith(labelPrefix));
  // Click "Select all" -> both become checked, Apply button updates to "(2)"
  btn("Select all").listeners.click[0]();
  assert.equal(checkboxes[0].checked, true);
  assert.equal(checkboxes[1].checked, true);
  assert.equal(btn("Apply Selected").textContent, "Apply Selected (2)");

  // Click "Clear" -> disables Apply Selected
  btn("Clear").listeners.click[0]();
  assert.equal(checkboxes[0].checked, false);
  assert.equal(btn("Apply Selected").disabled, true);

  // Click "Safe only" -> selects only safe item (checkbox 0)
  btn("Safe only").listeners.click[0]();
  assert.equal(checkboxes[0].checked, true);
  assert.equal(checkboxes[1].checked, false);

  // Applying partial selection sends specs to applyFixSelection
  await btn("Apply Selected").listeners.click[0]();
  assert.equal(sentSelection.file, "Main.java");
  assert.equal(sentSelection.version, 7);
  assert.equal(sentSelection.specs.length, 1);
  assert.equal(sentSelection.specs[0].id, "a1");
});
