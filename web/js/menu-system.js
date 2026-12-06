/* Universal Lark Menu System — Single-column menus, submenus, keyboard nav, viewport clamping */
(function (root) {
  "use strict";

  function itemsOf(menuEl) {
    if (!menuEl) return [];
    return Array.from(menuEl.querySelectorAll(".lark-menu-item, .layout-mode-card")).filter((el) => {
      if (el.hidden || el.disabled) return false;
      const sub = el.closest(".lark-submenu-list");
      if (sub && sub.hidden) return false;
      return el.offsetParent !== null || menuEl.hidden === false;
    });
  }

  function clearFocus(menuEl) {
    if (!menuEl) return;
    menuEl.querySelectorAll(".is-focused").forEach((el) => el.classList.remove("is-focused"));
  }

  function focusItem(menuEl, idx) {
    const list = itemsOf(menuEl);
    if (!list.length) return;
    const clamped = ((idx % list.length) + list.length) % list.length;
    clearFocus(menuEl);
    const target = list[clamped];
    target.classList.add("is-focused");
    target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "nearest" });
    }
  }

  function setupMenu(menuEl, onClose) {
    if (!menuEl || menuEl.dataset.dsMenuBound) return;
    menuEl.dataset.dsMenuBound = "1";
    menuEl.setAttribute("role", "menu");

    // Wire collapsible submenus cleanly
    menuEl.querySelectorAll("[data-submenu-toggle]").forEach((trigger) => {
      trigger.setAttribute("aria-haspopup", "menu");
      trigger.setAttribute("aria-expanded", "false");
      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = trigger.getAttribute("data-submenu-toggle");
        const list = menuEl.querySelector(`[data-submenu="${id}"]`);
        if (!list) return;
        const willOpen = list.hidden;
        // Close sibling submenus
        menuEl.querySelectorAll("[data-submenu]").forEach((other) => {
          if (other !== list) other.hidden = true;
        });
        menuEl.querySelectorAll("[data-submenu-toggle]").forEach((btn) => {
          if (btn !== trigger) btn.setAttribute("aria-expanded", "false");
        });
        list.hidden = !willOpen;
        trigger.setAttribute("aria-expanded", String(willOpen));
      });
    });

    menuEl.addEventListener("keydown", (e) => {
      const list = itemsOf(menuEl);
      const curIdx = list.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        focusItem(menuEl, curIdx < 0 ? 0 : curIdx + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        focusItem(menuEl, curIdx < 0 ? list.length - 1 : curIdx - 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        focusItem(menuEl, 0);
      } else if (e.key === "End") {
        e.preventDefault();
        focusItem(menuEl, list.length - 1);
      } else if (e.key === "ArrowRight") {
        const cur = list[curIdx];
        const subId = cur && cur.getAttribute("data-submenu-toggle");
        if (subId) {
          e.preventDefault();
          const sub = menuEl.querySelector(`[data-submenu="${subId}"]`);
          if (sub && sub.hidden) cur.click();
          const firstChild = sub && sub.querySelector(".lark-menu-item:not(:disabled)");
          if (firstChild) firstChild.focus();
        }
      } else if (e.key === "ArrowLeft") {
        const sub = document.activeElement && document.activeElement.closest("[data-submenu]");
        if (sub) {
          e.preventDefault();
          const subId = sub.getAttribute("data-submenu");
          sub.hidden = true;
          const toggle = menuEl.querySelector(`[data-submenu-toggle="${subId}"]`);
          if (toggle) {
            toggle.setAttribute("aria-expanded", "false");
            toggle.focus();
          }
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (typeof onClose === "function") onClose();
      }
    });
  }

  root.LarkMenuSystem = {
    setupMenu,
    focusFirst(menuEl) {
      focusItem(menuEl, 0);
    },
    collapseSubmenus(menuEl) {
      if (!menuEl) return;
      menuEl.querySelectorAll("[data-submenu]").forEach((s) => { s.hidden = true; });
      menuEl.querySelectorAll("[data-submenu-toggle]").forEach((b) => b.setAttribute("aria-expanded", "false"));
      clearFocus(menuEl);
    },
  };
})(typeof window !== "undefined" ? window : globalThis);
