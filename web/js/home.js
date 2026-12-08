/* Lark Home — Personal Coding Workspace Launcher */
(function (root) {
  "use strict";

  const PINS_KEY = "lark-pinned-projects";
  const HIDDEN_KEY = "lark-hidden-recent-projects";
  const DISCOVER_DISMISSED_KEY = "lark-home-discover-hidden";

  function readJsonArray(key) {
    try {
      const val = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(val) ? val : [];
    } catch (_) {
      return [];
    }
  }

  function writeJsonArray(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch (_) {}
  }

  function canonicalKey(p) {
    const rawPath = String(p.path || p.dir || "").trim().toLowerCase().replace(/\\/g, "/");
    if (rawPath) return "path:" + rawPath;
    return "name:" + String(p.name || p.id || "").trim().toLowerCase();
  }

  function svgIcon(pathD, size = 15) {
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

  const DISCOVER_ITEMS = [
    { act: "blocks", title: "Lark Blocks Library", kbd: "Alt+5", desc: "Drag-and-drop 35+ Java templates with full green multiline previews and automatic imports.", icon: "M2.5 2.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zm6.5 0h4.5v4.5H9z" },
    { act: "quickFix", title: "Quick Fix", kbd: "Ctrl+.", desc: "Apply deterministic fixes and batch repairs for compiler errors directly at cursor.", icon: "M9.5 2.5L4.5 9h4l-1.5 4.5L12 7H8z" },
    { act: "smartExplain", title: "Smart Explain", kbd: "Alt+E", desc: "Understand compiler diagnostics with clear, beginner-friendly explanations.", icon: "M8 2.5a4 4 0 0 1 2.2 7.3V11H5.8V9.8A4 4 0 0 1 8 2.5zM6 13h4" },
    { act: "flow", title: "Lark Flow", kbd: "Alt+L", desc: "Visualize loops, conditionals, and method execution paths interactively.", icon: "M3 4h4v3H3zm6 5h4v3H9zM7 5.5h3v3.5" },
    { act: "uml", title: "UML Diagrams", kbd: "Alt+U", desc: "Inspect class structures, fields, methods, and inheritance relationships.", icon: "M3 3h10v3H3zm0 5h4.5v5H3zm5.5 0H13v5H8.5z" },
    { act: "assign", title: "Assignments", kbd: "Alt+A", desc: "Review assignment checklists, requirements, and starter code patterns.", icon: "M3.5 3.5h9v9h-9zm2 3h5m-5 3h3.5" },
    { act: "share", title: "Lark Share", kbd: "Alt+H", desc: "Collaborate in real time over LAN or Lark Relay with live cursors and bird avatars.", icon: "M5 8a2 2 0 1 0-2-2 2 2 0 0 0 2 2zm6-3a2 2 0 1 0 2 2m-2 4a2 2 0 1 0 2 2M6.8 7l2.5-1.2M6.8 9l2.5 1.2" },
    { act: "settings", title: "Settings & Chromatic Themes", kbd: "Ctrl+,", desc: "Customize palettes, keybindings, fonts, and optional cross-device sync.", icon: "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 2v1.5m0 9V14M2 8h1.5m9 0H14" },
  ];

  function openDiscoverModal(ctx) {
    const prev = document.getElementById("home-discover-modal");
    if (prev) prev.remove();

    const backdrop = el("div", "home-discover-backdrop");
    backdrop.id = "home-discover-modal";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "Discover Lark Features");

    const dialog = el("div", "home-discover-dialog");
    const head = el("div", "home-discover-head");
    const titleWrap = el("div");
    titleWrap.append(
      el("strong", "home-discover-title", "Discover Lark"),
      el("p", "home-discover-sub", "Built-in Java tools designed for fast, distraction-free coding.")
    );
    const closeBtn = el("button", "bl-hdr-btn", "×");
    closeBtn.type = "button";
    closeBtn.title = "Close (Esc)";
    head.append(titleWrap, closeBtn);

    const grid = el("div", "home-discover-grid");
    const close = () => {
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    closeBtn.onclick = close;
    backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

    DISCOVER_ITEMS.forEach((item) => {
      const card = el("button", "home-discover-card");
      card.type = "button";
      const top = el("div", "home-discover-card-top");
      const left = el("span", "home-discover-card-name");
      left.append(svgIcon(item.icon, 15), el("strong", null, item.title));
      top.append(left, el("kbd", "menu-kbd", item.kbd));
      card.append(top, el("span", "home-discover-card-desc", item.desc));
      card.onclick = () => {
        close();
        ctx.discoverAction && ctx.discoverAction(item.act);
      };
      grid.appendChild(card);
    });

    dialog.append(head, grid);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    closeBtn.focus();
  }

  const ICONS = {
    "new-project": "M8 3v10M3 8h10",
    "import-folder": "M2 4.5h4.5l1.5 1.5H14v7.5H2z",
    github: "M5 3.5v9M5 7c0 2 6 1 6 3.5M11 5a1.5 1.5 0 1 0 0 .01",
    project: "M2.5 4h4l1.2 1.5H13.5v7H2.5z",
    arrowRight: "M3 8h10M9 4l4 4-4 4",
    compass: "M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4zm2.4 3.8L9 9l-3.4 1.4L7 7z",
  };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderHome(container, ctx) {
    if (!container) return;
    container.replaceChildren();

    const version = (ctx.settings && ctx.settings.version) || "5.0.2";
    const projects = Array.isArray(ctx.projects) ? ctx.projects : [];
    const hidden = new Set(readJsonArray(HIDDEN_KEY));
    const pins = new Set(readJsonArray(PINS_KEY));

    const seen = new Set();
    const visibleProjects = [];
    for (const p of projects) {
      if (hidden.has(p.id)) continue;
      const key = canonicalKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      visibleProjects.push(p);
    }
    visibleProjects.sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));

    const lastProjectId = ctx.settings && ctx.settings.lastProject;
    const lastProject = visibleProjects.find((p) => p.id === lastProjectId) || visibleProjects[0] || null;

    const wrap = el("div", "lark-home");

    // 1. Clean Editorial Header
    const header = el("header", "home-header");
    const brand = el("div", "home-brand");
    const img = document.createElement("img");
    img.src = "favicon.png";
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    const brandText = el("div");
    const titleRow = el("div", "home-title-row");
    titleRow.append(el("h1", null, "Lark"), el("span", "home-ver-pill", `v${version}`));
    brandText.append(titleRow, el("p", "home-tagline", "A little space for big ideas."));
    brand.append(img, brandText);

    const headerRight = el("div", "home-header-right");
    const discoverBtn = el("button", "home-discover-trigger");
    discoverBtn.type = "button";
    discoverBtn.append(svgIcon(ICONS.compass, 14), el("span", null, "Discover Features"));
    discoverBtn.onclick = () => openDiscoverModal(ctx);
    headerRight.appendChild(discoverBtn);

    const accSt = root.LarkAccount && root.LarkAccount.getStatus ? root.LarkAccount.getStatus() : null;
    if (accSt && accSt.signedIn && accSt.profile) {
      const chip = el("button", "home-account-chip");
      chip.type = "button";
      if (accSt.mode === "github" && root.LarkAccount.avatarNode) chip.appendChild(root.LarkAccount.avatarNode(accSt, 18));
      else if (root.LarkBirds) chip.appendChild(root.LarkBirds.make(accSt.profile.birdAvatar || "classic", 18));
      chip.appendChild(el("span", null, `${accSt.profile.displayName || accSt.profile.username} · ${accSt.syncStatusLabel || "Synced"}`));
      chip.onclick = () => ctx.openAccountSettings && ctx.openAccountSettings();
      headerRight.appendChild(chip);
    }
    header.append(brand, headerRight);
    wrap.appendChild(header);

    // 2. Two-Column Asymmetric Workspace Body
    const workspace = el("div", "home-workspace-cols");

    // Left Rail: Continue Working + Start + Release Notes
    const leftCol = el("div", "home-left-col");

    if (lastProject) {
      const cont = el("section", "home-continue-card");
      const kicker = el("span", "home-kicker", "Resume last workspace");
      const title = el("strong", "home-continue-title", lastProject.name);
      const sub = el("span", "home-continue-sub", `${lastProject.mainClass ? `Main: ${lastProject.mainClass} · ` : ""}${lastProject.path || "Local Java project"}`);
      const btnRow = el("div", "home-continue-actions");
      const contBtn = el("button", "primary home-resume-btn");
      contBtn.type = "button";
      contBtn.append(el("span", null, "Continue Working"), svgIcon(ICONS.arrowRight, 14));
      contBtn.onclick = () => ctx.openProject(lastProject.id);
      const revLastBtn = el("button", "home-link-btn", "Open Folder");
      revLastBtn.type = "button";
      revLastBtn.onclick = () => ctx.revealProject && ctx.revealProject(lastProject);
      btnRow.append(contBtn, revLastBtn);
      cont.append(kicker, title, sub, btnRow);
      leftCol.appendChild(cont);
    }

    const startSec = el("section", "home-section");
    const startHead = el("div", "home-section-head");
    startHead.appendChild(el("h2", null, "Start"));
    startSec.appendChild(startHead);

    const primaryList = el("div", "home-start-primary");
    [
      ["new-project", "New Project…", "Create a Java project with a clean template"],
      ["import-folder", "Open Project or Folder…", "Work directly in an existing directory"],
      ["github", "Clone Repository…", "Clone from your connected GitHub account"],
    ].forEach(([act, label, title]) => {
      const btn = el("button", "home-action-btn");
      btn.type = "button";
      btn.title = title;
      btn.dataset.welcome = act;
      btn.append(svgIcon(ICONS[act]), el("span", null, label));
      btn.onclick = () => ctx.runAction(act);
      primaryList.appendChild(btn);
    });
    startSec.appendChild(primaryList);

    const secLinks = el("div", "home-secondary-links");
    [
      ["open-file", "Open individual file…"],
      ["import-zip", "Import ZIP project…"],
    ].forEach(([act, label]) => {
      const b = el("button", "home-link-btn", label);
      b.type = "button";
      b.dataset.welcome = act;
      b.onclick = () => ctx.runAction(act);
      secLinks.appendChild(b);
    });
    startSec.appendChild(secLinks);
    leftCol.appendChild(startSec);

    const newsSec = el("section", "home-section");
    const newsHead = el("div", "home-section-head");
    newsHead.appendChild(el("h2", null, `Release ${version}`));
    const changelogBtn = el("button", "home-link-btn", "Full release notes →");
    changelogBtn.type = "button";
    changelogBtn.onclick = () => ctx.openChangelog && ctx.openChangelog(version);
    newsHead.appendChild(changelogBtn);
    newsSec.appendChild(newsHead);

    const newsSummary = el("p", "home-news-summary", "Pull from GitHub, a Changed files panel, branch switching, five colourful themes, and Sign in with GitHub as your Lark Account.");
    newsSec.appendChild(newsSummary);
    leftCol.appendChild(newsSec);

    // Right Column: Recent Projects Library + Compact Discover Strip
    const rightCol = el("div", "home-right-col");

    const recentSec = el("section", "home-section home-recent-section");
    const recentHead = el("div", "home-section-head");
    recentHead.appendChild(el("h2", null, `Recent Projects (${visibleProjects.length})`));
    const searchIn = el("input", "home-recent-search");
    searchIn.type = "search";
    searchIn.placeholder = "Filter projects…";
    searchIn.setAttribute("aria-label", "Filter recent projects");
    recentHead.appendChild(searchIn);
    recentSec.appendChild(recentHead);

    const listBox = el("div", "home-recent-list");
    listBox.id = "welcome-recent";
    recentSec.appendChild(listBox);

    function drawRecent(filterText) {
      listBox.replaceChildren();
      const q = String(filterText || "").trim().toLowerCase();
      const items = visibleProjects.filter((p) => {
        if (!q) return true;
        return String(p.name || "").toLowerCase().includes(q) || String(p.path || "").toLowerCase().includes(q);
      });
      if (!items.length) {
        listBox.appendChild(el("p", "path-note", visibleProjects.length ? "No matching projects." : "No recent projects yet. Create or open a project to begin."));
        return;
      }
      items.slice(0, 60).forEach((p) => {
        const row = el("div", "home-recent-row");
        const isPinned = pins.has(p.id);
        const left = el("div", "home-recent-left");
        left.appendChild(svgIcon(ICONS.project, 16));
        const info = el("div", "home-recent-info");
        const nameRow = el("div", "home-recent-name-row");
        nameRow.appendChild(el("strong", null, p.name));
        if (isPinned) nameRow.appendChild(el("span", "home-pin-badge", "Pinned"));
        info.append(
          nameRow,
          el("span", "home-recent-path", p.path || (p.mainClass ? `Main: ${p.mainClass}` : "Local Java workspace"))
        );
        left.appendChild(info);

        const btns = el("div", "home-recent-btns");
        const pinBtn = el("button", "block-icon-btn" + (isPinned ? " is-fav" : ""), isPinned ? "★" : "☆");
        pinBtn.type = "button";
        pinBtn.title = isPinned ? "Unpin project" : "Pin project";
        pinBtn.onclick = (e) => {
          e.stopPropagation();
          if (pins.has(p.id)) pins.delete(p.id);
          else pins.add(p.id);
          writeJsonArray(PINS_KEY, Array.from(pins));
          renderHome(container, ctx);
        };
        const revBtn = el("button", "block-icon-btn", "↗");
        revBtn.type = "button";
        revBtn.title = "Reveal in File Explorer";
        revBtn.onclick = (e) => {
          e.stopPropagation();
          ctx.revealProject && ctx.revealProject(p);
        };
        const remBtn = el("button", "block-icon-btn", "×");
        remBtn.type = "button";
        remBtn.title = "Remove from recent history (keeps files on disk)";
        remBtn.onclick = (e) => {
          e.stopPropagation();
          hidden.add(p.id);
          writeJsonArray(HIDDEN_KEY, Array.from(hidden));
          renderHome(container, ctx);
        };
        btns.append(pinBtn, revBtn, remBtn);
        row.append(left, btns);
        row.onclick = () => ctx.openProject(p.id);
        listBox.appendChild(row);
      });
    }
    searchIn.addEventListener("input", () => drawRecent(searchIn.value));
    drawRecent("");
    rightCol.appendChild(recentSec);

    workspace.append(leftCol, rightCol);
    wrap.appendChild(workspace);

    // 3. Startup preference footer
    const foot = el("footer", "home-footer");
    const startupWrap = el("label", "home-startup-toggle");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = !(ctx.settings && ctx.settings.restoreLastSession === false);
    chk.onchange = () => ctx.setRestoreOnStartup && ctx.setRestoreOnStartup(chk.checked);
    startupWrap.append(chk, document.createTextNode("Restore previous workspace on startup"));
    foot.append(startupWrap, el("span", null, `Lark ${version} · Local-first Java IDE`));
    wrap.appendChild(foot);

    container.appendChild(wrap);
  }

  root.LarkHome = { renderHome };
})(typeof window !== "undefined" ? window : globalThis);
