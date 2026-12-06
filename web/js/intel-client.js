(function (root) {
  "use strict";

  const DISMISS_KEY = "lark-intel-dismissals-v1";
  const FAILED_KEY = "lark-intel-failed-v1";

  function createMemoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    };
  }

  function storage() {
    try {
      if (typeof localStorage !== "undefined" && localStorage) return localStorage;
    } catch (e) {}
    return memoryStorage;
  }
  const memoryStorage = createMemoryStorage();

  /**
   * Manages dismissed Quick Fix suggestions with persistent fingerprints
   * and automatic restoration when surrounding syntax changes.
   */
  const Dismissals = {
    _load() {
      try {
        const raw = storage().getItem(DISMISS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    },
    _save(list) {
      try {
        storage().setItem(DISMISS_KEY, JSON.stringify(list));
      } catch (e) {}
    },
    _matchBase(entry, projectId, diag) {
      return entry.projectId === (projectId || "")
        && entry.file === (diag.file || "")
        && entry.code === (diag.code || "")
        && entry.fingerprint === (diag.fingerprint || "");
    },
    isDiagnosticDismissed(projectId, diag) {
      if (!diag) return false;
      return this._load().some((e) => this._matchBase(e, projectId, diag) && e.actionId === "*");
    },
    isActionDismissed(projectId, diag, action) {
      if (!diag || !action) return false;
      const list = this._load();
      return list.some((e) =>
        this._matchBase(e, projectId, diag)
        && (e.actionId === "*" || e.actionId === action.id || (e.actionPrefix && action.id && action.id.startsWith(e.actionPrefix)))
      );
    },
    filterActions(projectId, diag, actions) {
      if (!Array.isArray(actions)) return [];
      return actions.filter((a) => !this.isActionDismissed(projectId, diag, a));
    },
    dismissAction(projectId, diag, action) {
      if (!diag || !action) return;
      const list = this._load();
      const prefix = action.id ? action.id.split(":")[0] + ":" : "";
      const exists = list.some((e) => this._matchBase(e, projectId, diag) && e.actionId === action.id);
      if (!exists) {
        list.push({
          projectId: projectId || "",
          file: diag.file || "",
          code: diag.code || "",
          fingerprint: diag.fingerprint || "",
          actionId: action.id || "",
          actionPrefix: prefix,
          title: action.title || "",
          line: diag.line || diag.startLine || 1,
          ts: Date.now()
        });
        this._save(list);
      }
    },
    dismissDiagnostic(projectId, diag) {
      if (!diag) return;
      const list = this._load().filter((e) => !this._matchBase(e, projectId, diag));
      list.push({
        projectId: projectId || "",
        file: diag.file || "",
        code: diag.code || "",
        fingerprint: diag.fingerprint || "",
        actionId: "*",
        actionPrefix: "*",
        title: diag.plain || diag.message || "All suggestions",
        line: diag.line || diag.startLine || 1,
        ts: Date.now()
      });
      this._save(list);
    },
    /** Prune dismissals for a file whose syntax fingerprint no longer matches any active diagnostic. */
    reconcileFile(projectId, file, activeDiagnostics) {
      if (!file) return false;
      const activeFps = new Set(
        (activeDiagnostics || [])
          .filter((d) => d.file === file && d.fingerprint)
          .map((d) => d.code + "\0" + d.fingerprint)
      );
      const list = this._load();
      const next = list.filter((e) => {
        if (e.projectId !== (projectId || "") || e.file !== file) return true;
        return activeFps.has(e.code + "\0" + e.fingerprint);
      });
      if (next.length !== list.length) {
        this._save(next);
        return true;
      }
      return false;
    },
    listDismissed(projectId, fileFilter) {
      return this._load().filter((e) =>
        e.projectId === (projectId || "") && (!fileFilter || e.file === fileFilter)
      );
    },
    restoreForFile(projectId, file) {
      const list = this._load();
      const next = list.filter((e) => !(e.projectId === (projectId || "") && e.file === file));
      this._save(next);
      return list.length - next.length;
    },
    restoreForProject(projectId) {
      const list = this._load();
      const next = list.filter((e) => e.projectId !== (projectId || ""));
      this._save(next);
      return list.length - next.length;
    },
    clearAll() {
      this._save([]);
    }
  };

  /**
   * Tracks diagnostics where a Quick Fix failed or left the diagnostic unresolved,
   * so Lark stops offering Quick Fix for that entry until the relevant line changes.
   */
  const FailedFixes = {
    _load() {
      try {
        const raw = storage().getItem(FAILED_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    },
    _save(list) {
      try { storage().setItem(FAILED_KEY, JSON.stringify(list)); } catch (e) {}
    },
    _match(entry, projectId, diag) {
      return entry.projectId === (projectId || "")
        && entry.file === (diag.file || "")
        && entry.code === (diag.code || "")
        && entry.fingerprint === (diag.fingerprint || "");
    },
    isFailed(projectId, diag) {
      if (!diag) return false;
      return this._load().some((e) => this._match(e, projectId, diag));
    },
    markFailed(projectId, diag, reason) {
      if (!diag) return;
      const list = this._load();
      if (!list.some((e) => this._match(e, projectId, diag))) {
        list.push({
          projectId: projectId || "",
          file: diag.file || "",
          code: diag.code || "",
          fingerprint: diag.fingerprint || "",
          reason: reason || "",
          ts: Date.now()
        });
        this._save(list);
      }
    },
    reconcileFile(projectId, file, activeDiagnostics) {
      if (!file) return;
      const activeFps = new Set(
        (activeDiagnostics || [])
          .filter((d) => d.file === file && d.fingerprint)
          .map((d) => d.code + "\0" + d.fingerprint)
      );
      const list = this._load();
      const next = list.filter((e) => {
        if (e.projectId !== (projectId || "") || e.file !== file) return true;
        return activeFps.has(e.code + "\0" + e.fingerprint);
      });
      if (next.length !== list.length) this._save(next);
    },
    clearAll() {
      this._save([]);
    }
  };

  // Document version tracking + transactional edit application
  let globalVersion = 1;
  const fileVersions = new Map();
  let analyzeAbort = null;
  let analyzeTimer = null;

  function bumpVersion(path) {
    globalVersion++;
    if (path) fileVersions.set(path, (fileVersions.get(path) || 0) + 1);
    return globalVersion;
  }

  function currentVersion() {
    return globalVersion;
  }

  /**
   * Apply TextEdits transactionally to CodeMirror docs and/or file records.
   * Rejects stale versions and overlapping edits; uses a single CodeMirror operation per file
   * so Ctrl+Z / Ctrl+Y reverts/reapplies the whole correction atomically.
   */
  async function applyEditsTransaction(edits, expectedVersion, ctx) {
    if (!Array.isArray(edits) || !edits.length) {
      return { ok: false, reason: "no-edits", message: "No edits to apply." };
    }
    if (expectedVersion != null && Number(expectedVersion) !== globalVersion) {
      return { ok: false, reason: "stale", message: "The file changed since this fix was generated. Refreshing diagnostics..." };
    }

    const byFile = new Map();
    for (const e of edits) {
      if (!e || !e.file) return { ok: false, reason: "invalid-edit", message: "Edit missing target file." };
      if (!byFile.has(e.file)) byFile.set(e.file, []);
      byFile.get(e.file).push(e);
    }

    // Validate bounds and overlaps across all files before mutating anything.
    const snapshots = new Map();
    for (const [path, fileEdits] of byFile.entries()) {
      const content = ctx.getContent(path);
      if (content == null) {
        return { ok: false, reason: "missing-file", message: "Target file is not available: " + path };
      }
      snapshots.set(path, content);
      const lines = content.split(/\r?\n/);

      // Sort descending by start position and verify no overlaps.
      const sorted = fileEdits.slice().sort((a, b) => {
        if (a.startLine !== b.startLine) return b.startLine - a.startLine;
        return b.startCol - a.startCol;
      });
      let prevStartLine = Infinity;
      let prevStartCol = Infinity;
      for (const ed of sorted) {
        if (ed.startLine < 1 || ed.endLine < ed.startLine || ed.endLine > lines.length + 1) {
          return { ok: false, reason: "out-of-bounds", message: "Edit range out of bounds in " + path };
        }
        if (ed.startLine === ed.endLine && ed.endCol < ed.startCol) {
          return { ok: false, reason: "invalid-range", message: "Invalid edit range in " + path };
        }
        if (ed.endLine > prevStartLine || (ed.endLine === prevStartLine && ed.endCol > prevStartCol)) {
          return { ok: false, reason: "overlap", message: "Overlapping edits detected in " + path };
        }
        prevStartLine = ed.startLine;
        prevStartCol = ed.startCol;
      }
      byFile.set(path, sorted);
    }

    const affected = [...byFile.keys()];
    try {
      for (const [path, sortedEdits] of byFile.entries()) {
        ctx.applyToFile(path, sortedEdits);
      }
      if (ctx.afterApply) {
        await ctx.afterApply(affected);
      }
      return { ok: true, affectedFiles: affected };
    } catch (err) {
      // Rollback all files if multi-file application or save failed.
      for (const [path, orig] of snapshots.entries()) {
        try { ctx.restoreFile(path, orig); } catch (e) {}
      }
      return { ok: false, reason: "error", message: err && err.message ? err.message : "Failed to apply edits." };
    }
  }

  function scheduleAnalyze(delayMs, fn) {
    if (analyzeTimer) clearTimeout(analyzeTimer);
    if (analyzeAbort) {
      try { analyzeAbort.abort(); } catch (e) {}
      analyzeAbort = null;
    }
    analyzeTimer = setTimeout(() => {
      analyzeTimer = null;
      analyzeAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
      fn(analyzeAbort ? analyzeAbort.signal : undefined);
    }, Math.max(150, Number(delayMs) || 450));
  }

  function cancelPendingAnalyze() {
    if (analyzeTimer) { clearTimeout(analyzeTimer); analyzeTimer = null; }
    if (analyzeAbort) { try { analyzeAbort.abort(); } catch (e) {} analyzeAbort = null; }
  }

  const exported = {
    Dismissals,
    FailedFixes,
    bumpVersion,
    currentVersion,
    applyEditsTransaction,
    scheduleAnalyze,
    cancelPendingAnalyze
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else {
    root.LarkIntel = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
