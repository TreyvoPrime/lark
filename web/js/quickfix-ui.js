(function (root) {
  "use strict";

  let overlayEl = null;
  let lightbulbEl = null;
  let hoverEl = null;
  let hoverTimer = null;
  let hostApi = null;
  let activeActions = [];
  let activeDiag = null;
  let selectedIndex = 0;

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = el("div", "qf-overlay");
    overlayEl.id = "qf-overlay";
    overlayEl.hidden = true;
    overlayEl.addEventListener("click", (e) => {
      if (e.target === overlayEl) closeOverlay();
    });
    document.addEventListener("keydown", (e) => {
      if (overlayEl.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeOverlay();
      } else if (e.key === "ArrowDown" && activeActions.length) {
        e.preventDefault();
        selectedIndex = (selectedIndex + 1) % activeActions.length;
        updateSelectedCard();
      } else if (e.key === "ArrowUp" && activeActions.length) {
        e.preventDefault();
        selectedIndex = (selectedIndex - 1 + activeActions.length) % activeActions.length;
        updateSelectedCard();
      } else if (e.key === "Enter" && activeActions.length && !e.target.closest("button")) {
        e.preventDefault();
        const chosen = activeActions[selectedIndex];
        if (chosen) applyAction(chosen, activeDiag);
      }
    }, true);
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function closeOverlay() {
    if (overlayEl) {
      overlayEl.hidden = true;
      overlayEl.replaceChildren();
    }
    if (hoverEl) hoverEl.hidden = true;
    activeActions = [];
    activeDiag = null;
    if (hostApi && hostApi.focusEditor) hostApi.focusEditor();
  }

  function updateSelectedCard() {
    if (!overlayEl) return;
    const cards = overlayEl.querySelectorAll(".qf-action");
    cards.forEach((c, i) => {
      c.classList.toggle("is-selected", i === selectedIndex);
      if (i === selectedIndex) c.scrollIntoView({ block: "nearest" });
    });
  }

  function renderRichText(nodeOrTag, textOrCls, maybeText) {
    let node = nodeOrTag;
    let text = textOrCls;
    if (typeof nodeOrTag === "string") {
      node = el(nodeOrTag, textOrCls || "");
      text = maybeText;
    }
    const str = String(text || "");
    const parts = str.split(/(`[^`]+`)/g);
    parts.forEach((p) => {
      if (p.startsWith("`") && p.endsWith("`") && p.length >= 2) {
        const code = document.createElement("code");
        code.className = "qf-inline-code";
        code.textContent = p.slice(1, -1);
        node.appendChild(code);
      } else if (p) {
        node.appendChild(document.createTextNode(p));
      }
    });
    return node;
  }

  function renderDiff(preview) {
    const pre = el("pre", "qf-diff");
    const lines = String(preview || "").split("\n");
    lines.forEach((line) => {
      const span = el("span", "qf-diff-line");
      if (line.startsWith("+ ")) span.classList.add("qf-diff-add");
      else if (line.startsWith("- ")) span.classList.add("qf-diff-del");
      else if (line.startsWith("--- ") || line.startsWith("@@ ")) span.classList.add("qf-diff-hdr");
      else span.classList.add("qf-diff-ctx");
      span.textContent = line;
      pre.appendChild(span);
    });
    return pre;
  }

  function safetyLabel(safety) {
    if (safety === "safe") return "Safe";
    if (safety === "review") return "Review recommended";
    return "Complex";
  }

  async function applyAction(action, diag, expectedVersion) {
    if (!hostApi || !action) return;
    closeOverlay();
    await hostApi.applyAction(action, diag, expectedVersion);
  }

  async function openPickerForDiagnostic(diag) {
    if (!hostApi || !diag) return;
    const ov = ensureOverlay();
    ov.hidden = false;
    ov.replaceChildren();

    const card = el("div", "qf-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const head = el("div", "qf-head");
    const titleWrap = el("div");
    titleWrap.appendChild(el("h2", "qf-head-title", "Quick Fix"));
    titleWrap.appendChild(el("div", "qf-head-meta", (diag.file || "") + " — Line " + (diag.line || diag.startLine || 1) + ", Column " + (diag.column || diag.startCol || 1)));
    const closeBtn = el("button", "qf-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.addEventListener("click", closeOverlay);
    head.append(titleWrap, closeBtn);

    const banner = el("div", "qf-diag-banner " + (diag.severity || "error"));
    banner.appendChild(renderRichText(el("div", "qf-diag-plain"), diag.plain || diag.message || "Diagnostic"));
    if (diag.message && diag.message !== diag.plain) {
      banner.appendChild(el("div", "qf-diag-raw", diag.message));
    }

    const body = el("div", "qf-body");
    body.appendChild(el("div", "qf-action-desc", "Analyzing and validating possible corrections…"));

    const foot = el("div", "qf-foot");
    const footLeft = el("div", "qf-foot-left");
    const footRight = el("div", "qf-foot-right");

    const dismissDiagBtn = el("button", "qf-btn quiet", "Dismiss all for this error");
    dismissDiagBtn.type = "button";
    dismissDiagBtn.addEventListener("click", () => {
      hostApi.dismissDiagnostic(diag);
      closeOverlay();
    });

    const explainBtn = el("button", "qf-btn", "Explain");
    explainBtn.type = "button";
    explainBtn.addEventListener("click", () => openExplainForDiagnostic(diag));

    const cancelBtn = el("button", "qf-btn", "Close");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeOverlay);

    footLeft.append(dismissDiagBtn, explainBtn);
    footRight.append(cancelBtn);
    foot.append(footLeft, footRight);
    card.append(head, banner, body, foot);
    ov.appendChild(card);

    if (typeof hostApi.projectId === "function" && !hostApi.projectId()) {
      body.replaceChildren(el("div", "qf-action-desc", "Open a project first to run Quick Fix."));
      return;
    }

    try {
      const result = await hostApi.fetchActions(diag);
      const resultVersion = result && typeof result.version === "number" ? result.version : undefined;
      const rawActions = (result && result.actions) || [];
      const resolvedDiag = (result && result.diagnostics && result.diagnostics[0]) || diag;
      const visible = root.LarkIntel
        ? root.LarkIntel.Dismissals.filterActions(hostApi.projectId(), resolvedDiag, rawActions)
        : rawActions;

      activeActions = visible;
      activeDiag = resolvedDiag;
      selectedIndex = 0;
      body.replaceChildren();

      if (!visible.length) {
        if (result && result.resolved) {
          body.appendChild(el("div", "qf-action-desc", "This diagnostic already appears resolved in the current file. Problems has been refreshed."));
          if (hostApi && hostApi.refreshProblems) hostApi.refreshProblems();
          return;
        }
        const msg = rawActions.length
          ? "All suggested fixes for this diagnostic were dismissed."
          : "No automatic Quick Fix is available for this diagnostic — use Explain to see how to fix it manually.";
        body.appendChild(el("div", "qf-action-desc", msg));
        if (rawActions.length) {
          const restoreBtn = el("button", "qf-btn", "Restore dismissed suggestions");
          restoreBtn.type = "button";
          restoreBtn.addEventListener("click", () => {
            hostApi.restoreForFile(resolvedDiag.file);
            openPickerForDiagnostic(resolvedDiag);
          });
          body.appendChild(restoreBtn);
        }
        return;
      }

      const showPreviews = hostApi.settings().intelPreviews !== false;
      visible.forEach((action, idx) => {
        const item = el("div", "qf-action" + (idx === 0 ? " is-selected" : ""));
        item.tabIndex = 0;
        item.addEventListener("click", () => {
          selectedIndex = idx;
          updateSelectedCard();
        });

        const top = el("div", "qf-action-top");
        top.appendChild(renderRichText(el("span", "qf-action-title"), action.title));
        const badges = el("div", "qf-badges");
        badges.appendChild(el("span", "qf-badge " + (action.safety || "review"), safetyLabel(action.safety)));
        if (action.validated) {
          const valBadge = el("span", "qf-badge " + (action.resolvedTarget && action.introducedErrors === 0 ? "validated" : "complex"),
            action.resolvedTarget && action.introducedErrors === 0
              ? "Validated"
              : (action.validationNote || "Validation warning"));
          badges.appendChild(valBadge);
        } else {
          badges.appendChild(el("span", "qf-badge unverified", "Unverified"));
        }
        top.appendChild(badges);
        item.appendChild(top);

        if (action.description) item.appendChild(renderRichText(el("div", "qf-action-desc"), action.description));
        if (action.consequence) item.appendChild(renderRichText(el("div", "qf-action-conseq"), "Impact: " + action.consequence));
        if (showPreviews && action.preview) item.appendChild(renderDiff(action.preview));

        const btns = el("div", "qf-action-btns");
        const applyBtn = el("button", "qf-btn primary", "Apply Fix");
        applyBtn.type = "button";
        applyBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          applyAction(action, resolvedDiag, resultVersion);
        });
        const dismissBtn = el("button", "qf-btn quiet", "Dismiss");
        dismissBtn.type = "button";
        dismissBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          hostApi.dismissAction(resolvedDiag, action);
          openPickerForDiagnostic(resolvedDiag);
        });
        btns.append(applyBtn, dismissBtn);
        item.appendChild(btns);
        body.appendChild(item);
      });
    } catch (err) {
      body.replaceChildren();
      body.appendChild(el("div", "qf-action-desc", "Could not load quick fixes: " + ((err && err.message) || err)));
      const retryBtn = el("button", "qf-btn", "Retry");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", () => openPickerForDiagnostic(diag));
      body.appendChild(retryBtn);
    }
  }

  async function openExplainForDiagnostic(diag) {
    if (!hostApi || !diag) return;
    const ov = ensureOverlay();
    ov.hidden = false;
    ov.replaceChildren();
    activeActions = [];

    const card = el("div", "qf-card");
    const head = el("div", "qf-head");
    const titleWrap = el("div");
    titleWrap.appendChild(el("h2", "qf-head-title", "Lark Smart Explain"));
    titleWrap.appendChild(el("div", "qf-head-meta", (diag.file || "") + ":" + (diag.line || diag.startLine || 1)));
    const closeBtn = el("button", "qf-close", "×");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeOverlay);
    head.append(titleWrap, closeBtn);

    const body = el("div", "qf-body");
    body.appendChild(el("div", "qf-action-desc", "Preparing explanation…"));

    const foot = el("div", "qf-foot");
    const fixBtn = el("button", "qf-btn primary", "Quick Fix");
    fixBtn.type = "button";
    fixBtn.addEventListener("click", () => openPickerForDiagnostic(diag));
    const closeFoot = el("button", "qf-btn", "Close");
    closeFoot.type = "button";
    closeFoot.addEventListener("click", closeOverlay);
    foot.append(el("div", "qf-foot-left", ""), (() => { const r = el("div", "qf-foot-right"); r.append(fixBtn, closeFoot); return r; })());

    card.append(head, body, foot);
    ov.appendChild(card);

    try {
      const info = await hostApi.fetchExplain(diag);
      body.replaceChildren();
      if (info.concept) body.appendChild(el("span", "qf-explain-concept", info.concept));

      const what = el("div", "qf-explain-block");
      what.appendChild(el("div", "qf-explain-label", "What is wrong"));
      what.appendChild(renderRichText(el("div", "qf-explain-text"), info.whatWrong || diag.plain || diag.message));
      body.appendChild(what);

      const why = el("div", "qf-explain-block");
      why.appendChild(el("div", "qf-explain-label", "Why Java says this"));
      why.appendChild(renderRichText(el("div", "qf-explain-text"), info.whyJava || ""));
      if (info.detail) {
        const det = document.createElement("details");
        const sum = el("summary", "qf-action-conseq", "Learn more");
        sum.style.cursor = "pointer";
        det.append(sum, renderRichText(el("div", "qf-explain-text"), info.detail));
        why.appendChild(det);
      }
      body.appendChild(why);

      if (Array.isArray(info.possibleFixes) && info.possibleFixes.length) {
        const fixes = el("div", "qf-explain-block");
        fixes.appendChild(el("div", "qf-explain-label", "Possible corrections"));
        info.possibleFixes.forEach((f) => {
          const row = renderRichText(el("div", "qf-action-desc"), "• " + f.title + (f.consequence ? " — " + f.consequence : ""));
          fixes.appendChild(row);
        });
        body.appendChild(fixes);
      }
    } catch (err) {
      body.replaceChildren();
      body.appendChild(el("div", "qf-action-desc", diag.plain || diag.message || "Could not load detailed explanation."));
    }
  }

  async function openFixAllModal(targetFile) {
    if (!hostApi) return;
    const ov = ensureOverlay();
    ov.hidden = false;
    ov.replaceChildren();
    activeActions = [];

    const card = el("div", "qf-card");
    const head = el("div", "qf-head");
    const titleWrap = el("div");
    titleWrap.appendChild(el("h2", "qf-head-title", "Quick Fix All" + (targetFile ? " — " + targetFile : " — Project")));
    titleWrap.appendChild(el("div", "qf-head-meta", "Safe, validated fixes are selected by default."));
    const closeBtn = el("button", "qf-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.addEventListener("click", closeOverlay);
    head.append(titleWrap, closeBtn);

    const body = el("div", "qf-body");
    body.appendChild(el("div", "qf-action-desc", "Scanning for safe fixes…"));

    const foot = el("div", "qf-foot");
    const footLeft = el("div", "qf-foot-left");
    const selectAllBtn = el("button", "qf-btn quiet", "Select all");
    selectAllBtn.type = "button";
    selectAllBtn.disabled = true;
    const selectSafeBtn = el("button", "qf-btn quiet", "Safe only");
    selectSafeBtn.type = "button";
    selectSafeBtn.disabled = true;
    const clearAllBtn = el("button", "qf-btn quiet", "Clear");
    clearAllBtn.type = "button";
    clearAllBtn.disabled = true;
    footLeft.append(selectAllBtn, selectSafeBtn, clearAllBtn);

    const applyBtn = el("button", "qf-btn primary", "Apply Selected");
    applyBtn.type = "button";
    applyBtn.disabled = true;
    const cancelBtn = el("button", "qf-btn", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeOverlay);
    const right = el("div", "qf-foot-right");
    right.append(cancelBtn, applyBtn);
    foot.append(footLeft, right);

    card.append(head, body, foot);
    ov.appendChild(card);

    if (typeof hostApi.projectId === "function" && !hostApi.projectId()) {
      body.replaceChildren(el("div", "qf-action-desc", "Open a project first to run Quick Fix All."));
      return;
    }

    try {
      const plan = await hostApi.fetchFixAll(targetFile, false);
      const actions = (plan && plan.actions) || [];
      body.replaceChildren();
      if (!actions.length) {
        body.appendChild(el("div", "qf-action-desc", "No automatic fixes found."));
        return;
      }
      const checkboxes = [];
      let applying = false;
      function syncSelectionState() {
        const count = checkboxes.filter((c) => c.cb.checked).length;
        applyBtn.textContent = count > 0 ? ("Apply Selected (" + count + ")") : "Apply Selected";
        applyBtn.disabled = applying || count === 0;
      }

      actions.forEach((a) => {
        const row = el("label", "qf-fixall-item");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = a.safety === "safe";
        cb.addEventListener("change", syncSelectionState);
        checkboxes.push({ cb, action: a });
        const info = el("div");
        info.appendChild(el("div", "qf-action-title", a.title + " (" + (a.affectedFiles || []).join(", ") + ")"));
        if (a.description) info.appendChild(el("div", "qf-action-desc", a.description));
        if (a.preview) info.appendChild(renderDiff(a.preview));
        row.append(cb, info);
        body.appendChild(row);
      });

      selectAllBtn.disabled = false;
      selectSafeBtn.disabled = false;
      clearAllBtn.disabled = false;
      selectAllBtn.addEventListener("click", () => {
        checkboxes.forEach((c) => { c.cb.checked = true; });
        syncSelectionState();
      });
      selectSafeBtn.addEventListener("click", () => {
        checkboxes.forEach((c) => { c.cb.checked = (c.action.safety === "safe"); });
        syncSelectionState();
      });
      clearAllBtn.addEventListener("click", () => {
        checkboxes.forEach((c) => { c.cb.checked = false; });
        syncSelectionState();
      });
      syncSelectionState();

      applyBtn.addEventListener("click", async () => {
        if (applying) return;
        const selected = checkboxes.filter((c) => c.cb.checked);
        if (!selected.length) return;
        applying = true;
        applyBtn.disabled = true;
        applyBtn.textContent = "Applying…";

        const allIncluded = selected.length === checkboxes.length;
        try {
          if (allIncluded && plan.updatedFiles && Object.keys(plan.updatedFiles).length) {
            closeOverlay();
            await hostApi.applyUpdatedFiles(plan.updatedFiles, actions.length, plan.version);
            return;
          }
          if (typeof hostApi.applyFixSelection === "function") {
            const specs = selected.map((c) => ({
              id: c.action.id || "",
              title: c.action.title || "",
              file: (c.action.affectedFiles && c.action.affectedFiles[0]) || targetFile || ""
            }));
            closeOverlay();
            await hostApi.applyFixSelection(targetFile, specs, plan.version);
            return;
          }
          closeOverlay();
          let applied = 0;
          for (const item of selected) {
            const ok = await hostApi.applyAction(item.action, null, plan.version);
            if (ok) applied++;
          }
          if (hostApi.toast) hostApi.toast("Applied " + applied + " fix" + (applied === 1 ? "" : "es") + ".");
        } catch (err) {
          if (hostApi.toast) hostApi.toast("Fix All failed: " + ((err && err.message) || err));
        } finally {
          applying = false;
        }
      });
    } catch (err) {
      body.replaceChildren();
      body.appendChild(el("div", "qf-action-desc", "Fix All failed: " + ((err && err.message) || err)));
      const retryBtn = el("button", "qf-btn", "Retry");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", () => openFixAllModal(targetFile));
      body.appendChild(retryBtn);
    }
  }

  function updateLightbulb(cm, path, problems) {
    if (!cm || !hostApi || hostApi.settings().quickFixEnabled === false || hostApi.settings().intelLightbulbs === false) {
      if (lightbulbEl) lightbulbEl.hidden = true;
      return;
    }
    const wrap = cm.getWrapperElement();
    if (!wrap) return;
    if (!lightbulbEl || lightbulbEl.parentElement !== wrap) {
      if (lightbulbEl) lightbulbEl.remove();
      lightbulbEl = el("button", "qf-lightbulb", "💡 Fix");
      lightbulbEl.type = "button";
      lightbulbEl.hidden = true;
      lightbulbEl.title = "Quick Fix (Ctrl+.)";
      lightbulbEl.addEventListener("mousedown", (e) => e.preventDefault());
      lightbulbEl.addEventListener("click", () => {
        const diag = lightbulbEl._diag;
        if (diag) openPickerForDiagnostic(diag);
      });
      wrap.appendChild(lightbulbEl);
    }
    const line1 = cm.getCursor().line + 1;
    const match = (problems || []).find((p) => {
      if (!p || p.file !== path) return false;
      if ((p.line || p.startLine) !== line1) return false;
      if (root.LarkIntel && root.LarkIntel.Dismissals.isDiagnosticDismissed(hostApi.projectId(), p)) return false;
      if (root.LarkIntel && root.LarkIntel.FailedFixes && root.LarkIntel.FailedFixes.isFailed(hostApi.projectId(), p)) return false;
      return typeof p.actionCount === "number" ? p.actionCount > 0 : (root.LarkJava && root.LarkJava.isQuickFixable && root.LarkJava.isQuickFixable(p));
    });
    if (!match) {
      lightbulbEl.hidden = true;
      lightbulbEl._diag = null;
      return;
    }
    lightbulbEl._diag = match;
    const coords = cm.charCoords({ line: line1 - 1, ch: 0 }, "local");
    const scroll = cm.getScrollInfo();
    const top = Math.max(4, coords.top - scroll.top);
    const right = 18;
    lightbulbEl.style.top = top + "px";
    lightbulbEl.style.right = right + "px";
    lightbulbEl.hidden = false;
  }

  function ensureHoverTip() {
    if (hoverEl) return hoverEl;
    hoverEl = el("div", "qf-hover-tip");
    hoverEl.hidden = true;
    hoverEl.addEventListener("mouseenter", () => { if (hoverTimer) clearTimeout(hoverTimer); });
    hoverEl.addEventListener("mouseleave", () => { hoverTimer = setTimeout(() => { hoverEl.hidden = true; }, 180); });
    document.body.appendChild(hoverEl);
    return hoverEl;
  }

  function bindEditorHover(cm, getPath, getProblems) {
    if (!cm || cm._qfHoverBound) return;
    cm._qfHoverBound = true;
    const wrap = cm.getWrapperElement();
    wrap.addEventListener("mousemove", (e) => {
      if (!hostApi || hostApi.settings().intelInlineDiagnostics === false) return;
      const mark = e.target.closest(".cm-problem-mark");
      if (!mark) {
        if (hoverEl && !hoverEl.hidden) {
          hoverTimer = setTimeout(() => { if (hoverEl) hoverEl.hidden = true; }, 220);
        }
        return;
      }
      if (hoverTimer) clearTimeout(hoverTimer);
      const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, "window");
      const path = getPath();
      const line1 = pos.line + 1;
      const diag = (getProblems() || []).find((p) => p.file === path && (p.line || p.startLine) === line1);
      if (!diag) return;

      const tip = ensureHoverTip();
      tip.replaceChildren();
      tip.appendChild(renderRichText("div", "qf-hover-msg", diag.plain || diag.message));
      if (diag.hint) tip.appendChild(renderRichText("div", "qf-hover-hint", diag.hint));
      const acts = el("div", "qf-hover-actions");
      if (hostApi.settings().quickFixEnabled !== false) {
        const fixBtn = el("button", "problem-act-btn primary", "Quick fix");
        fixBtn.type = "button";
        fixBtn.addEventListener("click", () => { tip.hidden = true; openPickerForDiagnostic(diag); });
        acts.appendChild(fixBtn);
      }
      const expBtn = el("button", "problem-act-btn", "Explain");
      expBtn.type = "button";
      expBtn.addEventListener("click", () => { tip.hidden = true; openExplainForDiagnostic(diag); });
      acts.appendChild(expBtn);
      if (hostApi.settings().quickFixEnabled !== false) {
        const disBtn = el("button", "problem-act-btn quiet", "Dismiss");
        disBtn.type = "button";
        disBtn.addEventListener("click", () => { tip.hidden = true; hostApi.dismissDiagnostic(diag); });
        acts.appendChild(disBtn);
      }
      tip.appendChild(acts);
      tip.style.left = Math.min(window.innerWidth - 460, Math.max(8, e.clientX)) + "px";
      tip.style.top = Math.min(window.innerHeight - 160, e.clientY + 14) + "px";
      tip.hidden = false;
    });
  }

  function init(api) {
    hostApi = api;
  }

  const exported = {
    init,
    openPickerForDiagnostic,
    openExplainForDiagnostic,
    openFixAllModal,
    updateLightbulb,
    bindEditorHover,
    closeOverlay,
    renderRichText
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.LarkQuickFixUI = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
