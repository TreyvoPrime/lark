/* Lark Blocks Library — Scalable two-pane drag-and-drop Java template library */
(function (root) {
  "use strict";

  const DISPLAY_NAMES = {
    sout: "Print Line (println)",
    souf: "Formatted Print (printf)",
    serr: "Error Print (System.err)",
    scanner: "Scanner Input",
    menu: "Console Menu Loop",
    sentinel: "Sentinel Input Loop",
    if: "If Statement",
    ife: "If / Else Branch",
    switch: "Switch Statement",
    fori: "For Loop",
    foreach: "For-Each Loop",
    while: "While Loop",
    dowhile: "Do-While Loop",
    arr: "Int Array",
    matrix: "2D Matrix & Loops",
    matblock: "2D Nested Loops",
    arrfill: "Fill Array from Input",
    arrstats: "Array Statistics",
    arrcopy: "Copy Array",
    arrrev: "Reverse Array",
    matfill: "Fill 2D Matrix",
    linsearch: "Linear Search",
    countocc: "Count Occurrences",
    splitloop: "Split Input Loop",
    list: "ArrayList",
    map: "HashMap",
    try: "Try / Catch",
    tryr: "Try-with-Resources",
    fileio: "File Read / Write",
    main: "Main Method",
    class: "Class Declaration",
    record: "Java Record",
    tostring: "toString Method",
    equalshash: "Equals + HashCode",
    javadoc: "Javadoc Comment",
  };

  const DESCRIPTIONS = {
    sout: "Print text or a variable followed by a newline.",
    souf: "Print formatted output with placeholders like %s and %d.",
    serr: "Write error output to System.err.",
    scanner: "Read keyboard lines safely from System.in.",
    menu: "Interactive do-while console menu with switch cases.",
    sentinel: "Read values in a loop until a stop value is entered.",
    if: "Run a block only when a condition is true.",
    ife: "Branch between two paths with if and else.",
    switch: "Match a discrete value across multiple cases.",
    fori: "Index-based loop over a counted range or array.",
    foreach: "Iterate cleanly over every element in a list or array.",
    while: "Repeat while a boolean condition stays true.",
    dowhile: "Execute once, then repeat while the condition holds.",
    arr: "Declare and initialize a 1D integer array.",
    matrix: "Declare a 2D array and print rows with nested loops.",
    matblock: "Traverse an existing 2D matrix with nested loops.",
    arrfill: "Read values into an array using Scanner and print them.",
    arrstats: "Compute sum, average, min, and max of an array.",
    arrcopy: "Allocate and copy elements into a new array.",
    arrrev: "Swap elements from both ends to reverse an array.",
    matfill: "Fill rows and columns of a 2D array from input.",
    linsearch: "Scan an array to find the index of a target value.",
    countocc: "Count how many times a target value appears.",
    splitloop: "Split a line on whitespace and process tokens.",
    list: "Create a dynamically sized List backed by ArrayList.",
    map: "Create a key-value Map backed by HashMap.",
    try: "Catch and handle runtime exceptions cleanly.",
    tryr: "Automatically close resources like Scanner after use.",
    fileio: "Read or write text files safely with Java I/O.",
    main: "Add a standard public static void main entry point.",
    class: "Define a new public Java class.",
    record: "Define an immutable Java data record.",
    tostring: "Generate a readable @Override toString() method.",
    equalshash: "Generate @Override equals() and hashCode() methods.",
    javadoc: "Insert a structured /** ... */ Javadoc header.",
  };

  const HOMEWORK_IDS = new Set([
    "arrfill", "arrstats", "linsearch", "countocc", "sentinel",
    "menu", "fileio", "splitloop", "matfill", "arrcopy", "arrrev",
  ]);

  const ICON_PATHS = {
    favs: "M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.5l4-.6z",
    recent: "M8 2.5a5.5 5.5 0 1 0 5.5 5.5A5.5 5.5 0 0 0 8 2.5zm0 2.5v3.2l2.3 1.3",
    all: "M2.5 2.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zm6.5 0h4.5v4.5H9z",
    io: "M3 4.5h10M3 8h7M3 11.5h5",
    conditions: "M4 4h4v3.5L12 11M8 7.5L4 11",
    loops: "M12 6a4.5 4.5 0 1 0-1.1 5M12 3.5V6H9.5",
    arrays: "M4.5 3.5H3v9h1.5M11.5 3.5H13v9h-1.5M6 6.5h4M6 9.5h4",
    algorithms: "M3 11.5l3-3 2.5 2.5L13 5",
    collections: "M3 4h10v2.5H3zm0 4h10v2.5H3zm0 4h10v2.5H3z",
    exceptions: "M8 3L2.5 13h11L8 3zm0 4v2.8M8 11.5v.2",
    members: "M4 3.5h5l3 3v6H4z",
    other: "M3.5 8h9M8 3.5v9",
  };

  const CATEGORIES = [
    { id: "io", label: "Input & Output", icon: "io", ids: ["sout", "souf", "serr", "scanner", "menu", "sentinel"] },
    { id: "conditions", label: "Conditions", icon: "conditions", ids: ["if", "ife", "switch"] },
    { id: "loops", label: "Loops", icon: "loops", ids: ["fori", "foreach", "while", "dowhile"] },
    { id: "arrays", label: "Arrays & Matrices", icon: "arrays", ids: ["arr", "matrix", "matblock", "arrfill", "arrstats", "arrcopy", "arrrev", "matfill"] },
    { id: "algorithms", label: "Algorithms", icon: "algorithms", ids: ["linsearch", "countocc", "splitloop"] },
    { id: "collections", label: "Collections", icon: "collections", ids: ["list", "map"] },
    { id: "exceptions", label: "Files & Exceptions", icon: "exceptions", ids: ["try", "tryr", "fileio"] },
    { id: "members", label: "Classes & Methods", icon: "members", ids: ["main", "class", "record", "tostring", "equalshash", "javadoc"] },
  ];

  function svgIcon(pathD, size = 14) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 16 16");
    s.setAttribute("width", String(size));
    s.setAttribute("height", String(size));
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "1.45");
    s.setAttribute("stroke-linecap", "round");
    s.setAttribute("stroke-linejoin", "round");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", pathD);
    s.appendChild(p);
    return s;
  }

  function readList(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (_) {
      return [];
    }
  }

  function writeList(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr.slice(0, 24))); } catch (_) {}
  }

  function createBlocksLibrary(hostApi) {
    let container = null;
    let searchEl = null;
    let catListEl = null;
    let itemsPaneEl = null;
    let expandBtn = null;
    let query = "";
    let selectedCat = (() => {
      try { return localStorage.getItem("lark-blocks-cat") || "io"; } catch (_) { return "io"; }
    })();
    let isExpanded = (() => {
      try { return localStorage.getItem("lark-blocks-expanded") === "1"; } catch (_) { return false; }
    })();
    const openPreviews = new Set();

    function allSnippetIds() {
      const snips = (root.LarkJava && Array.isArray(root.LarkJava.snippets)) ? root.LarkJava.snippets : [];
      return snips.map((s) => s.id).filter((id) => !!hostApi.getBlockMeta(id));
    }

    function recordRecent(id) {
      const cur = readList("lark-blocks-recent").filter((x) => x !== id);
      cur.unshift(id);
      writeList("lark-blocks-recent", cur);
    }

    function isFavorite(id) {
      return readList("lark-blocks-favs").includes(id);
    }

    function toggleFavorite(id) {
      const favs = readList("lark-blocks-favs");
      const next = favs.includes(id) ? favs.filter((x) => x !== id) : [id, ...favs];
      writeList("lark-blocks-favs", next);
      render();
    }

    function buildRow(id) {
      const metaRaw = hostApi.getBlockMeta(id);
      if (!metaRaw) return null;
      const displayLabel = DISPLAY_NAMES[metaRaw.id] || metaRaw.label;
      const meta = { ...metaRaw, label: displayLabel };
      const lineCount = String(meta.code || "").replace(/\n$/, "").split("\n").length;
      const desc = DESCRIPTIONS[meta.id] || meta.where || "Java code template";
      const fav = isFavorite(meta.id);
      const previewOpen = openPreviews.has(meta.id);

      const wrap = document.createElement("div");
      wrap.className = "bl-item-wrap";

      const row = document.createElement("div");
      row.className = "bl-row";
      row.draggable = true;
      row.dataset.assistBlock = meta.id;
      row.title = `${displayLabel} — Drag onto editor (green preview shows exact lines) or click Insert`;

      const grip = document.createElement("span");
      grip.className = "bl-grip";
      grip.setAttribute("aria-hidden", "true");
      grip.textContent = "⋮⋮";

      const main = document.createElement("div");
      main.className = "bl-row-main";
      const top = document.createElement("div");
      top.className = "bl-row-top";
      const title = document.createElement("span");
      title.className = "bl-row-title";
      title.textContent = displayLabel;
      const badge = document.createElement("span");
      badge.className = "bl-line-pill";
      badge.textContent = `${lineCount} line${lineCount === 1 ? "" : "s"}`;
      top.append(title, badge);
      const sub = document.createElement("div");
      sub.className = "bl-row-desc";
      sub.textContent = desc;
      main.append(top, sub);

      const actions = document.createElement("div");
      actions.className = "bl-row-actions";

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "bl-act-btn" + (previewOpen ? " is-active" : "");
      prevBtn.title = previewOpen ? "Hide code preview" : "Preview code";
      prevBtn.setAttribute("aria-expanded", String(previewOpen));
      prevBtn.appendChild(svgIcon("M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4zm6.5 1.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z", 13));
      prevBtn.onclick = (e) => {
        e.stopPropagation();
        if (openPreviews.has(meta.id)) openPreviews.delete(meta.id);
        else openPreviews.add(meta.id);
        renderRight();
      };

      const favBtn = document.createElement("button");
      favBtn.type = "button";
      favBtn.className = "bl-act-btn" + (fav ? " is-fav" : "");
      favBtn.title = fav ? "Unpin template" : "Pin to Favorites";
      favBtn.textContent = fav ? "★" : "☆";
      favBtn.onclick = (e) => {
        e.stopPropagation();
        toggleFavorite(meta.id);
      };

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "bl-act-btn";
      copyBtn.title = "Copy code snippet";
      copyBtn.textContent = "Copy";
      copyBtn.onclick = (e) => {
        e.stopPropagation();
        if (hostApi.copyBlock) hostApi.copyBlock(meta);
      };

      actions.append(prevBtn, favBtn, copyBtn);

      if (hostApi.hasSelection && hostApi.hasSelection()) {
        const repBtn = document.createElement("button");
        repBtn.type = "button";
        repBtn.className = "bl-act-btn";
        repBtn.title = "Replace current editor selection";
        repBtn.textContent = "Replace";
        repBtn.onclick = (e) => {
          e.stopPropagation();
          if (hostApi.insertBlock(meta, true)) {
            recordRecent(meta.id);
            render();
          }
        };
        actions.appendChild(repBtn);
      }

      if (HOMEWORK_IDS.has(meta.id) && hostApi.customizeBlock) {
        const custBtn = document.createElement("button");
        custBtn.type = "button";
        custBtn.className = "bl-act-btn";
        custBtn.title = "Customize variable names & options";
        custBtn.textContent = "Customize";
        custBtn.onclick = (e) => {
          e.stopPropagation();
          hostApi.customizeBlock(meta);
        };
        actions.appendChild(custBtn);
      }

      const insBtn = document.createElement("button");
      insBtn.type = "button";
      insBtn.className = "bl-insert-btn";
      insBtn.title = "Insert at cursor";
      insBtn.textContent = "Insert";
      insBtn.onclick = (e) => {
        e.stopPropagation();
        if (hostApi.insertBlock(meta, false)) {
          recordRecent(meta.id);
          render();
        }
      };
      actions.appendChild(insBtn);

      row.append(grip, main, actions);
      wrap.appendChild(row);

      if (previewOpen) {
        const pre = document.createElement("pre");
        pre.className = "bl-preview-code";
        pre.textContent = meta.code;
        if (meta.imports && meta.imports.length) {
          const imp = document.createElement("div");
          imp.className = "bl-preview-imports";
          imp.textContent = "Auto-imports: " + meta.imports.join(", ");
          pre.prepend(imp);
        }
        wrap.appendChild(pre);
      }

      row.addEventListener("dragstart", (event) => {
        row.classList.add("is-dragging");
        hostApi.onDragStart(meta, event);
        recordRecent(meta.id);
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("is-dragging");
        hostApi.onDragEnd();
      });
      return wrap;
    }

    function resolvedCategories() {
      const all = allSnippetIds();
      const validSet = new Set(all);
      const favIds = readList("lark-blocks-favs").filter((id) => validSet.has(id));
      const recIds = readList("lark-blocks-recent").filter((id) => validSet.has(id));
      const covered = new Set();
      const cats = [
        { id: "__favs", label: "Pinned", icon: "favs", ids: favIds },
        { id: "__recent", label: "Recent", icon: "recent", ids: recIds },
        { id: "__all", label: "All Blocks", icon: "all", ids: all },
      ];
      CATEGORIES.forEach((c) => {
        const present = c.ids.filter((id) => validSet.has(id));
        present.forEach((id) => covered.add(id));
        if (present.length) cats.push({ id: c.id, label: c.label, icon: c.icon, ids: present });
      });
      const extras = all.filter((id) => !covered.has(id));
      if (extras.length) cats.push({ id: "other", label: "Additional", icon: "other", ids: extras });
      return cats;
    }

    function renderLeft(cats) {
      if (!catListEl) return;
      catListEl.replaceChildren();
      const q = query.trim();
      cats.forEach((c) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "bl-cat-btn" + (!q && c.id === selectedCat ? " is-active" : "");
        btn.dataset.catId = c.id;
        btn.append(
          svgIcon(ICON_PATHS[c.icon] || ICON_PATHS.all, 14),
          Object.assign(document.createElement("span"), { className: "bl-cat-label", textContent: c.label }),
          Object.assign(document.createElement("span"), { className: "bl-cat-count", textContent: String(c.ids.length) })
        );
        btn.onclick = () => {
          query = "";
          if (searchEl) searchEl.value = "";
          selectedCat = c.id;
          try { localStorage.setItem("lark-blocks-cat", selectedCat); } catch (_) {}
          render();
        };
        catListEl.appendChild(btn);
      });
    }

    function renderRight(catsOpt) {
      if (!itemsPaneEl) return;
      const cats = catsOpt || resolvedCategories();
      itemsPaneEl.replaceChildren();

      const q = query.trim().toLowerCase();
      let titleText = "";
      let targetIds = [];
      if (q) {
        const all = allSnippetIds();
        targetIds = all.filter((id) => {
          const m = hostApi.getBlockMeta(id);
          if (!m) return false;
          const label = (DISPLAY_NAMES[id] || m.label || "").toLowerCase();
          const desc = (DESCRIPTIONS[id] || "").toLowerCase();
          return label.includes(q) || id.toLowerCase().includes(q) || desc.includes(q);
        });
        titleText = `Search results (${targetIds.length})`;
      } else {
        const active = cats.find((c) => c.id === selectedCat) || cats.find((c) => c.id === "io") || cats[0];
        if (active) {
          selectedCat = active.id;
          titleText = `${active.label} · ${active.ids.length}`;
          targetIds = active.ids;
        }
      }

      const head = document.createElement("div");
      head.className = "bl-right-head";
      head.appendChild(Object.assign(document.createElement("span"), { className: "bl-right-title", textContent: titleText }));
      head.appendChild(Object.assign(document.createElement("span"), { className: "bl-right-hint", textContent: "Drag onto editor or Insert" }));
      itemsPaneEl.appendChild(head);

      const list = document.createElement("div");
      list.className = "bl-items-scroll";
      if (!targetIds.length) {
        const empty = document.createElement("p");
        empty.className = "path-note";
        empty.style.padding = "18px 12px";
        empty.textContent = q
          ? `No Java templates match "${query.trim()}".`
          : (selectedCat === "__favs" ? "Pin any template with ☆ to keep it here." : "No blocks yet.");
        list.appendChild(empty);
      } else {
        targetIds.forEach((id) => {
          const row = buildRow(id);
          if (row) list.appendChild(row);
        });
      }
      itemsPaneEl.appendChild(list);
    }

    function render() {
      if (!container) return;
      container.classList.toggle("is-expanded", isExpanded);
      if (expandBtn) {
        expandBtn.title = isExpanded ? "Compact Library View" : "Expand Library View";
        expandBtn.setAttribute("aria-pressed", String(isExpanded));
      }
      const cats = resolvedCategories();
      renderLeft(cats);
      renderRight(cats);
    }

    function mount(el) {
      container = el;
      if (!container) return;
      if (!container.dataset.built) {
        container.dataset.built = "1";
        container.replaceChildren();

        const header = document.createElement("div");
        header.className = "bl-header";
        const brand = document.createElement("div");
        brand.className = "bl-header-title";
        brand.append(svgIcon(ICON_PATHS.all, 15), Object.assign(document.createElement("strong"), { textContent: "Lark Blocks Library" }));

        searchEl = document.createElement("input");
        searchEl.type = "search";
        searchEl.id = "blocks-search-input";
        searchEl.className = "bl-search";
        searchEl.placeholder = "Search all Java blocks…";
        searchEl.setAttribute("aria-label", "Search all Java blocks");
        searchEl.addEventListener("input", () => {
          query = searchEl.value || "";
          render();
        });

        const winCtrls = document.createElement("div");
        winCtrls.className = "bl-header-ctrls";
        expandBtn = document.createElement("button");
        expandBtn.type = "button";
        expandBtn.className = "bl-hdr-btn";
        expandBtn.textContent = "⤢";
        expandBtn.onclick = () => {
          isExpanded = !isExpanded;
          try { localStorage.setItem("lark-blocks-expanded", isExpanded ? "1" : "0"); } catch (_) {}
          render();
          if (hostApi.onResize) hostApi.onResize();
        };
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "bl-hdr-btn";
        closeBtn.title = "Close Blocks Library (Esc)";
        closeBtn.textContent = "×";
        closeBtn.onclick = () => hostApi.onClose && hostApi.onClose();
        winCtrls.append(expandBtn, closeBtn);
        header.append(brand, searchEl, winCtrls);

        const body = document.createElement("div");
        body.className = "bl-body";
        catListEl = document.createElement("nav");
        catListEl.className = "bl-cats";
        catListEl.setAttribute("aria-label", "Block categories");
        itemsPaneEl = document.createElement("div");
        itemsPaneEl.className = "bl-right";
        body.append(catListEl, itemsPaneEl);

        container.append(header, body);
      }
      render();
      setTimeout(() => { if (searchEl && !container.hidden) searchEl.focus(); }, 15);
    }

    return { mount, render };
  }

  root.LarkBlocksLibrary = { createBlocksLibrary, CATEGORIES, DISPLAY_NAMES };
  // Backwards-compatible alias if any caller inspects LarkBlocksPanel
  root.LarkBlocksPanel = { createBlocksPanel: createBlocksLibrary };
})(typeof window !== "undefined" ? window : globalThis);
