/* Lark 4.9 Chromatic Editor Enhancement Engine
 * Orchestrates Rust Incremental CST Syntax + Rainbow Brackets + Fold/StickyScroll,
 * Compiler Semantic Tokens (Stage 3), Viewport Indentation Guides, Whitespace Indicators,
 * and Relative Line Numbers without flicker or stale-version overwrite.
 */
(function (root) {
  "use strict";

  const prefs = {
    rainbowBrackets: true,
    indentGuides: true,
    stickyScroll: false,
    relativeLineNumbers: false,
    whitespaceMode: "selection" // "none" | "selection" | "all"
  };

  const docs = new WeakMap();

  function getDocState(cm) {
    let st = docs.get(cm);
    if (!st) {
      st = {
        docId: "",
        version: Date.now(),
        rustMarks: [],
        bracketMarks: [],
        semanticMarks: [],
        guideMarks: [],
        wsMarks: [],
        lastRust: null,
        lastSemantic: null,
        rustTimer: null,
        viewTimer: null,
        stickyEl: null,
        stickyKey: ""
      };
      docs.set(cm, st);
    }
    return st;
  }

  function clearGroup(cm, arr) {
    if (!arr || !arr.length) return;
    cm.operation(() => {
      for (let i = 0; i < arr.length; i++) {
        try { arr[i].clear(); } catch (_) {}
      }
    });
    arr.length = 0;
  }

  function ensureStickyContainer(cm) {
    const st = getDocState(cm);
    if (st.stickyEl && st.stickyEl.isConnected) return st.stickyEl;
    const wrap = cm.getWrapperElement();
    const host = wrap && wrap.parentElement;
    if (!host) return null;
    const bar = document.createElement("div");
    bar.className = "chr-sticky-scroll";
    bar.hidden = true;
    bar.setAttribute("aria-label", "Sticky declaration headers");
    host.insertBefore(bar, wrap);
    st.stickyEl = bar;
    return bar;
  }

  function updateStickyScroll(cm) {
    const st = getDocState(cm);
    const bar = ensureStickyContainer(cm);
    if (!bar) return;
    if (!prefs.stickyScroll || !st.lastRust || !Array.isArray(st.lastRust.stickyHeaders)) {
      bar.hidden = true;
      return;
    }
    const headers = st.lastRust.stickyHeaders;
    if (!headers.length) {
      bar.hidden = true;
      return;
    }
    const info = cm.getScrollInfo();
    const topLine = cm.lineAtHeight(info.top + 4, "local");
    if (topLine <= 0) {
      bar.hidden = true;
      return;
    }
    const active = headers.filter((h) => topLine > h.startLine && topLine <= h.endLine);
    if (!active.length) {
      bar.hidden = true;
      return;
    }
    // Keep at most top 3 nested scopes for calm vertical compactness
    const shown = active.slice(-3);
    const key = shown.map((h) => h.startLine + ":" + h.label).join("|");
    bar.hidden = false;
    if (st.stickyKey === key) return;
    st.stickyKey = key;
    bar.replaceChildren();
    shown.forEach((h, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chr-sticky-row";
      btn.style.paddingLeft = (idx * 12) + "px";
      const txt = document.createElement("span");
      txt.textContent = h.label;
      btn.appendChild(txt);
      btn.addEventListener("click", () => {
        cm.setCursor({ line: h.startLine, ch: 0 });
        cm.scrollIntoView({ line: h.startLine, ch: 0 }, 80);
        cm.focus();
      });
      bar.appendChild(btn);
    });
  }

  function applyRustMarks(cm, data) {
    const st = getDocState(cm);
    if (!data || data.version !== st.version) return;
    st.lastRust = data;

    const nextRust = [];
    const nextBkts = [];
    const tokens = Array.isArray(data.tokens) ? data.tokens : [];
    const brackets = Array.isArray(data.brackets) ? data.brackets : [];

    // Refine contextual tokens + distinct classes that Lua Stage-1 doesn't disambiguate cleanly
    const RUST_REFINE = new Set([
      "interface-type",
      "enum-type",
      "record-type",
      "class-type",
      "constructor",
      "static-method",
      "enum-constant",
      "doc-tag"
    ]);

    cm.operation(() => {
      for (let i = 0; i < st.rustMarks.length; i++) {
        try { st.rustMarks[i].clear(); } catch (_) {}
      }
      st.rustMarks.length = 0;

      for (let i = 0; i < st.bracketMarks.length; i++) {
        try { st.bracketMarks[i].clear(); } catch (_) {}
      }
      st.bracketMarks.length = 0;

      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const line = t[0], ch = t[1], len = t[2], kind = t[3];
        if (!RUST_REFINE.has(kind) && kind !== "variable") continue;
        // For "variable", explicitly override Lua misclassifications of contextual keywords (var/record/yield/sealed)
        if (kind === "variable") {
          const lineTxt = cm.getLine(line) || "";
          const word = lineTxt.slice(ch, ch + len);
          if (word !== "var" && word !== "record" && word !== "yield" && word !== "sealed" && word !== "permits") {
            continue;
          }
        }
        const cls = "cm-chr-" + (kind === "variable" ? "local-var" : kind);
        try {
          nextRust.push(cm.markText({ line, ch }, { line, ch: ch + len }, { className: cls }));
        } catch (_) {}
      }

      if (prefs.rainbowBrackets) {
        for (let i = 0; i < brackets.length; i++) {
          const b = brackets[i];
          const line = b[0], ch = b[1], depth = b[2], bad = b[3];
          const cls = bad ? "cm-chr-bracket-bad" : ("cm-chr-b" + (depth % 6));
          try {
            nextBkts.push(cm.markText({ line, ch }, { line, ch: ch + 1 }, { className: cls }));
          } catch (_) {}
        }
      }
    });

    st.rustMarks = nextRust;
    st.bracketMarks = nextBkts;
    updateStickyScroll(cm);
  }

  async function requestRustAnalysis(cm, changedFromLine, resetDoc) {
    const st = getDocState(cm);
    const docId = st.docId || "untitled.java";
    if (!docId.endsWith(".java")) return;
    const version = st.version;
    const text = cm.getValue();
    try {
      const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
      const res = await netFetch("/api/chromatic/syntax", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Lark": "1" },
        body: JSON.stringify({
          docId,
          version,
          text,
          changedFromLine: typeof changedFromLine === "number" ? changedFromLine : null,
          reset: Boolean(resetDoc)
        }),
        retries: 1
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.ok) return;
      // Guard: discard if document changed while in flight
      if (getDocState(cm).version !== version || getDocState(cm).docId !== docId) return;
      applyRustMarks(cm, data);
    } catch (_) {}
  }

  function applySemanticTokens(cm, path, version, legend, tokens) {
    if (!cm || !Array.isArray(legend) || !Array.isArray(tokens)) return;
    const st = getDocState(cm);
    if (st.docId !== path) return;
    const curIntelVer = root.LarkIntel && typeof root.LarkIntel.currentVersion === "function"
      ? root.LarkIntel.currentVersion()
      : version;
    if (typeof version === "number" && typeof curIntelVer === "number" && version !== curIntelVer) return;
    st.lastSemantic = { version, legend, tokens };

    const next = [];
    cm.operation(() => {
      for (let i = 0; i < st.semanticMarks.length; i++) {
        try { st.semanticMarks[i].clear(); } catch (_) {}
      }
      st.semanticMarks.length = 0;

      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const line = t[0], ch = t[1], len = t[2], tid = t[3], mods = t[4] || 0;
        const kind = legend[tid];
        if (!kind) continue;
        let cls = "cm-chr-" + kind;
        if (mods & 4) cls += " cm-chr-deprecated";
        if (mods & 8) cls += " cm-chr-declaration";
        try {
          next.push(cm.markText({ line, ch }, { line, ch: ch + len }, { className: cls }));
        } catch (_) {}
      }
    });
    st.semanticMarks = next;
  }

  function renderViewportGuidesAndWhitespace(cm) {
    const st = getDocState(cm);
    const vp = cm.getViewport();
    const from = Math.max(0, vp.from);
    const to = Math.min(cm.lineCount(), vp.to);
    const indentUnit = cm.getOption("indentUnit") || 4;
    const curLine = cm.getCursor().line;

    // Determine active indent level cleanly around cursor
    let activeDepth = -1;
    if (prefs.indentGuides) {
      const txt = cm.getLine(curLine) || "";
      const lead = txt.match(/^[ \t]*/)[0];
      const cols = lead.replace(/\t/g, " ".repeat(indentUnit)).length;
      if (cols >= indentUnit) activeDepth = Math.floor(cols / indentUnit) - 1;
    }

    const selRanges = prefs.whitespaceMode === "selection" ? cm.listSelections() : null;
    const nextGuides = [];
    const nextWs = [];

    cm.operation(() => {
      for (let i = 0; i < st.guideMarks.length; i++) {
        try { st.guideMarks[i].clear(); } catch (_) {}
      }
      st.guideMarks.length = 0;
      for (let i = 0; i < st.wsMarks.length; i++) {
        try { st.wsMarks[i].clear(); } catch (_) {}
      }
      st.wsMarks.length = 0;

      if (!prefs.indentGuides && prefs.whitespaceMode === "none") return;

      for (let ln = from; ln < to; ln++) {
        const line = cm.getLine(ln) || "";
        if (!line.length) continue;

        if (prefs.indentGuides) {
          let spaces = 0;
          let idx = 0;
          while (idx < line.length && (line[idx] === " " || line[idx] === "\t")) {
            if (line[idx] === "\t") {
              const lvl = Math.floor(spaces / indentUnit);
              const cls = "cm-chr-guide" + (lvl === activeDepth ? " cm-chr-guide-active" : "");
              try { nextGuides.push(cm.markText({ line: ln, ch: idx }, { line: ln, ch: idx + 1 }, { className: cls })); } catch (_) {}
              spaces += indentUnit;
            } else {
              if (spaces % indentUnit === 0) {
                const lvl = Math.floor(spaces / indentUnit);
                const cls = "cm-chr-guide" + (lvl === activeDepth ? " cm-chr-guide-active" : "");
                try { nextGuides.push(cm.markText({ line: ln, ch: idx }, { line: ln, ch: idx + 1 }, { className: cls })); } catch (_) {}
              }
              spaces += 1;
            }
            idx++;
          }
        }

        if (prefs.whitespaceMode === "all" || (prefs.whitespaceMode === "selection" && selRanges && selRanges.some((r) => !r.empty() && ln >= Math.min(r.anchor.line, r.head.line) && ln <= Math.max(r.anchor.line, r.head.line)))) {
          for (let c = 0; c < line.length && c < 240; c++) {
            const ch = line[c];
            if (ch !== " " && ch !== "\t") continue;
            if (prefs.whitespaceMode === "selection" && selRanges) {
              const inside = selRanges.some((r) => {
                if (r.empty()) return false;
                const s = (r.anchor.line < r.head.line || (r.anchor.line === r.head.line && r.anchor.ch <= r.head.ch)) ? r.anchor : r.head;
                const e = s === r.anchor ? r.head : r.anchor;
                if (ln < s.line || ln > e.line) return false;
                if (ln === s.line && c < s.ch) return false;
                if (ln === e.line && c >= e.ch) return false;
                return true;
              });
              if (!inside) continue;
            }
            const glyph = document.createElement("span");
            glyph.className = "cm-chr-ws";
            glyph.textContent = ch === "\t" ? "→" : "·";
            try {
              nextWs.push(cm.markText({ line: ln, ch: c }, { line: ln, ch: c + 1 }, { replacedWith: glyph, handleMouseEvents: true }));
            } catch (_) {}
          }
        }
      }
    });

    st.guideMarks = nextGuides;
    st.wsMarks = nextWs;
  }

  function scheduleViewportRefresh(cm) {
    const st = getDocState(cm);
    if (st.viewTimer) clearTimeout(st.viewTimer);
    st.viewTimer = setTimeout(() => {
      st.viewTimer = null;
      renderViewportGuidesAndWhitespace(cm);
      updateStickyScroll(cm);
    }, 30);
  }

  function applyLineNumberFormatter(cm) {
    if (!cm) return;
    if (prefs.relativeLineNumbers) {
      cm.setOption("lineNumberFormatter", (lineNum) => {
        const cur = (cm.getCursor().line || 0) + 1;
        return lineNum === cur ? String(lineNum) : String(Math.abs(lineNum - cur));
      });
    } else {
      cm.setOption("lineNumberFormatter", (lineNum) => String(lineNum));
    }
  }

  function attach(cm) {
    if (!cm || cm._chrAttached) return;
    cm._chrAttached = true;
    getDocState(cm);
    applyLineNumberFormatter(cm);

    cm.on("change", (_inst, change) => {
      const st = getDocState(cm);
      st.version += 1;
      if (st.rustTimer) clearTimeout(st.rustTimer);
      const fromLine = change && change.from ? change.from.line : 0;
      st.rustTimer = setTimeout(() => {
        st.rustTimer = null;
        requestRustAnalysis(cm, fromLine);
      }, 35);
      scheduleViewportRefresh(cm);
    });

    cm.on("viewportChange", () => scheduleViewportRefresh(cm));
    cm.on("scroll", () => updateStickyScroll(cm));
    cm.on("cursorActivity", () => {
      if (prefs.relativeLineNumbers) applyLineNumberFormatter(cm);
      scheduleViewportRefresh(cm);
    });
  }

  function setDocument(cm, docId, explicitVersion) {
    if (!cm) return;
    attach(cm);
    const st = getDocState(cm);
    const prevDoc = st.docId;
    if (prevDoc && prevDoc !== docId && prevDoc.endsWith(".java")) {
      const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
      netFetch("/api/chromatic/syntax/close", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Lark": "1" },
        body: JSON.stringify({ docId: prevDoc }),
        retries: 0
      }).catch(() => {});
    }
    st.docId = docId || "";
    st.version = typeof explicitVersion === "number" ? explicitVersion : Math.max(Date.now(), st.version + 1);
    st.lastRust = null;
    st.lastSemantic = null;
    st.stickyKey = "";
    clearGroup(cm, st.rustMarks);
    clearGroup(cm, st.bracketMarks);
    clearGroup(cm, st.semanticMarks);
    requestRustAnalysis(cm, 0, true);
    scheduleViewportRefresh(cm);
  }

  function syncVersion(cm, docId, version) {
    if (!cm) return;
    const st = getDocState(cm);
    if (st.docId === docId && typeof version === "number") {
      st.version = version;
    }
  }

  function configure(next, editors) {
    if (next) {
      if (typeof next.rainbowBrackets === "boolean") prefs.rainbowBrackets = next.rainbowBrackets;
      if (typeof next.indentGuides === "boolean") prefs.indentGuides = next.indentGuides;
      if (typeof next.stickyScroll === "boolean") prefs.stickyScroll = next.stickyScroll;
      if (typeof next.relativeLineNumbers === "boolean") prefs.relativeLineNumbers = next.relativeLineNumbers;
      if (typeof next.whitespaceMode === "string") prefs.whitespaceMode = next.whitespaceMode;
    }
    (editors || []).forEach((cm) => {
      if (!cm) return;
      const st = getDocState(cm);
      applyLineNumberFormatter(cm);
      if (st.lastRust) applyRustMarks(cm, st.lastRust);
      else clearGroup(cm, st.bracketMarks);
      scheduleViewportRefresh(cm);
    });
  }

  root.LarkChromaticEditor = {
    attach,
    setDocument,
    syncVersion,
    requestRustAnalysis,
    applySemanticTokens,
    configure,
    getState: (cm) => docs.get(cm) || null
  };
})(typeof window !== "undefined" ? window : globalThis);
