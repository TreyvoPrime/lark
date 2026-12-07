/* Early Chromatic restore — keep external so CSP script-src 'self' holds. */
(function () {
  try {
    var root = document.documentElement;
    var cachedRaw = localStorage.getItem("lark-chromatic-cache");
    if (cachedRaw) {
      var cached = JSON.parse(cachedRaw);
      if (cached && cached.vars && typeof cached.vars === "object") {
        for (var k in cached.vars) {
          if (Object.prototype.hasOwnProperty.call(cached.vars, k)) {
            root.style.setProperty(k, cached.vars[k]);
          }
        }
        if (cached.theme) root.setAttribute("data-theme", cached.theme);
        if (cached.mode) {
          root.setAttribute("data-theme-mode", cached.mode);
          root.style.colorScheme = cached.mode;
        }
        if (cached.density) root.setAttribute("data-density", cached.density);
        if (cached.lh) root.style.setProperty("--editor-line-height", cached.lh);
        root.classList.toggle("chr-italic-comments", cached.commentItalics !== false);
        root.classList.toggle("chr-italic-params", Boolean(cached.paramItalics));
        return;
      }
    }
    var saved = (localStorage.getItem("lark-theme") || "lark-dark").toLowerCase();
    var map = {
      slate: "lark-dark", desk: "lark-dark", studio: "lark-dark", ink: "lark-dark",
      daylight: "lark-light", paper: "lark-light", fog: "lark-light", chalk: "lark-light",
      "lark-paper": "lark-light", porcelain: "lark-light",
      navy: "midnight", "lark-twilight": "midnight", ocean: "midnight",
      "arctic-white": "arctic", glacier: "arctic", "lark-snowfall": "arctic",
      copper: "ember", hearth: "ember", espresso: "ember",
      moss: "aurora", tide: "aurora", lagoon: "aurora"
    };
    var resolved = map[saved] || saved || "lark-dark";
    root.setAttribute("data-theme", resolved);
    var isLight = resolved === "lark-light" || resolved === "arctic" || resolved === "cockatiel";
    root.setAttribute("data-theme-mode", isLight ? "light" : "dark");
    root.style.colorScheme = isLight ? "light" : "dark";
  } catch (e) { /* private mode */ }
})();
