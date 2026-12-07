/* Lark Account, Sync, First-Time Sync, Presence, and Discreet Notifications */
(function (root) {
  "use strict";

  const DEFAULT_USER_SVG =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.5" r="2.7" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M2.8 13.5c.7-2.4 2.7-3.7 5.2-3.7s4.5 1.3 5.2 3.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>';

  let currentStatus = null;
  let popoverEl = null;
  let toastStack = null;
  let eventsTimer = null;
  const seenEventIds = new Set();

  async function api(action, body = {}) {
    const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
    const res = await netFetch("/api/account", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Lark": "1" },
      body: JSON.stringify({ ...body, action }),
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Invalid server response." }));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Account request failed.");
    }
    return data;
  }

  // ---- Lark 5.0.1: the Lark Account is your GitHub sign-in --------------------------------
  // There is no hosted Lark account server (web.lark.rocks has no /v1 API). The old email/username
  // registration UI below only appears when LARK_ACCOUNT_API is set for development.
  let accountMode = "github";

  async function ghAccount(op, body = {}) {
    const netFetch = root.LarkNet ? root.LarkNet.fetch : fetch;
    const res = await netFetch("/api/lark-account", op
      ? { method: "POST", headers: { "Content-Type": "application/json", "X-Lark": "1" }, body: JSON.stringify({ ...body, op }) }
      : { method: "GET", headers: { "X-Lark": "1" } });
    const data = await res.json().catch(() => ({ ok: false, error: "Invalid server response." }));
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || "Account request failed.");
      err.status = res.status;
      throw err;
    }
    return normalizeGithub(data);
  }

  function normalizeGithub(data) {
    const syncLabel = data.syncProblem === "gist-permission"
      ? "Sync off: gist permission needed"
      : data.syncAt ? "Settings backed up " + new Date(data.syncAt).toLocaleString() : "Settings not backed up yet";
    return {
      ...data,
      mode: "github",
      syncStatusLabel: data.signedIn ? syncLabel : "Not signed in",
      profile: data.signedIn ? {
        username: data.login,
        displayName: data.displayName || data.login,
        avatar: data.avatar || "",
        birdAvatar: data.bird || "classic",
      } : null,
    };
  }

  function avatarNode(st, size) {
    const wrap = el("span", "account-gh-avatar");
    wrap.style.width = wrap.style.height = size + "px";
    if (st.profile && st.profile.avatar && /^data:image\/(png|jpeg|gif|webp);base64,/.test(st.profile.avatar)) {
      const img = document.createElement("img");
      img.src = st.profile.avatar;
      img.alt = "";
      img.width = img.height = size;
      wrap.appendChild(img);
    } else {
      wrap.textContent = ((st.profile && st.profile.username) || "?").slice(0, 1).toUpperCase();
    }
    return wrap;
  }

  function githubSignIn(opts) {
    closePopover();
    if (typeof root.LarkGitHubSignIn === "function") root.LarkGitHubSignIn(opts || {});
    else document.getElementById("github")?.click();
  }

  function renderGithubPopover() {
    const st = currentStatus || { signedIn: false };
    const head = el("div", "account-pop-head");
    if (!st.signedIn) {
      const info = el("div", null);
      info.appendChild(el("div", "account-pop-title", st.signInAgain ? "Sign in again" : "Lark Account"));
      info.appendChild(el("div", "account-pop-sub", st.signInAgain
        ? "Your GitHub sign-in expired. Sign in again to keep syncing, pulling and pushing."
        : "Your Lark Account is your GitHub account. Sign in to back up your themes and editor settings and add friends."));
      head.appendChild(info);
      popoverEl.appendChild(head);
      const row = el("div", "account-pop-row-btns");
      const signInBtn = el("button", "primary", st.signInAgain ? "Sign in again" : "Sign in with GitHub");
      signInBtn.type = "button";
      signInBtn.title = "Opens GitHub to connect your account. Lark never sees your password.";
      signInBtn.onclick = () => githubSignIn();
      row.appendChild(signInBtn);
      popoverEl.appendChild(row);
      popoverEl.appendChild(el("p", "account-pop-note", "Everything in Lark works offline without signing in. Your local profile (name and bird) stays on this computer."));
      return;
    }
    head.appendChild(avatarNode(st, 30));
    const info = el("div", null);
    info.appendChild(el("div", "account-pop-title", st.profile.displayName));
    info.appendChild(el("div", "account-pop-sub", "@" + st.profile.username + " on GitHub"));
    head.appendChild(info);
    popoverEl.appendChild(head);
    popoverEl.appendChild(el("div", "account-pop-status", st.syncStatusLabel));
    const actions = el("div", "account-pop-actions");
    const backup = el("button", null, "Back up settings");
    backup.type = "button";
    backup.title = "Save your themes and editor preferences to a secret gist (lark-settings.json) on GitHub";
    backup.onclick = () => runSync("syncPush", backup);
    const restore = el("button", null, "Restore settings");
    restore.type = "button";
    restore.title = "Load themes and editor preferences from your lark-settings.json gist";
    restore.onclick = () => runSync("syncPull", restore);
    const manage = el("button", null, "Account & friends");
    manage.type = "button";
    manage.title = "Open Settings › Account";
    manage.onclick = () => { closePopover(); openAccountSettings(); };
    const out = el("button", null, "Sign out");
    out.type = "button";
    out.title = "Sign out of GitHub on this computer and forget the sync and friends state";
    out.onclick = () => signOutGithub();
    actions.append(backup, restore, manage, out);
    popoverEl.appendChild(actions);
    const msg = el("p", "account-pop-note", "");
    msg.id = "account-pop-msg";
    msg.setAttribute("role", "status");
    popoverEl.appendChild(msg);
  }

  async function runSync(op, btn) {
    const msg = document.getElementById("account-pop-msg") || document.getElementById("sv-account-msg");
    if (btn) btn.disabled = true;
    try {
      currentStatus = await ghAccount(op);
      if (msg) msg.textContent = op === "syncPush"
        ? `Backed up ${currentStatus.synced || 0} preferences to your secret gist.`
        : `Restored ${currentStatus.restored || 0} preferences from GitHub.`;
      if (op === "syncPull" && typeof root.reloadSettingsFromServer === "function") root.reloadSettingsFromServer();
      updateToolbarIcon();
      notifySubscribers();
    } catch (err) {
      if (err.status === 401) {
        currentStatus = { ...(currentStatus || {}), signedIn: false, signInAgain: true };
        updateToolbarIcon();
        notifySubscribers();
      }
      if (msg) msg.textContent = err.message;
      if (err.status === 403 && msg && !msg.querySelector("button")) {
        const re = el("button", "primary", "Reconnect with sync");
        re.type = "button";
        re.title = "Sign in again with a fresh Lark GitHub app that can create your settings gist";
        re.onclick = () => githubSignIn({ reset: true });
        msg.append(" ", re);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function signOutGithub() {
    try {
      currentStatus = await ghAccount("signOut");
    } catch (_) {
      currentStatus = { signedIn: false, mode: "github" };
    }
    if (root.LarkGitHubSignedOut) root.LarkGitHubSignedOut();
    updateToolbarIcon();
    closePopover();
    notifySubscribers();
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function updateToolbarIcon() {
    const btn = document.getElementById("account-btn");
    if (!btn) return;
    const avatarWrap = btn.querySelector(".account-btn-avatar");
    if (!avatarWrap) return;
    avatarWrap.replaceChildren();
    if (accountMode === "github" && currentStatus && currentStatus.signedIn && currentStatus.profile) {
      avatarWrap.appendChild(avatarNode(currentStatus, 18));
      btn.title = `@${currentStatus.profile.username} · ${currentStatus.syncStatusLabel}`;
    } else if (accountMode === "github" && currentStatus && currentStatus.signInAgain) {
      avatarWrap.innerHTML = DEFAULT_USER_SVG;
      btn.title = "Lark Account · Sign in again";
    } else if (currentStatus && currentStatus.signedIn && currentStatus.profile && root.LarkBirds) {
      avatarWrap.appendChild(root.LarkBirds.make(currentStatus.profile.birdAvatar || "classic", 18));
      btn.title = `${currentStatus.profile.displayName || currentStatus.profile.username} · ${currentStatus.syncStatusLabel || "Lark Account"}`;
    } else {
      avatarWrap.innerHTML = DEFAULT_USER_SVG;
      btn.title = "Lark Account";
    }
  }

  function renderPopover() {
    if (!popoverEl) return;
    popoverEl.replaceChildren();
    if (accountMode === "github") {
      renderGithubPopover();
      return;
    }
    const st = currentStatus || { signedIn: false };

    if (!st.signedIn || !st.profile) {
      const head = el("div", "account-pop-head");
      const info = el("div", null);
      info.appendChild(el("div", "account-pop-title", "Lark Account"));
      info.appendChild(el("div", "account-pop-sub", "Sync your Lark preferences across devices."));
      head.appendChild(info);
      popoverEl.appendChild(head);

      const row = el("div", "account-pop-row-btns");
      const signInBtn = el("button", "primary", "Sign in");
      signInBtn.type = "button";
      signInBtn.onclick = () => {
        closePopover();
        openAuthDialog("login");
      };
      const createBtn = el("button", null, "Create account");
      createBtn.type = "button";
      createBtn.onclick = () => {
        closePopover();
        openAuthDialog("register");
      };
      row.append(signInBtn, createBtn);
      popoverEl.appendChild(row);
      return;
    }

    const head = el("div", "account-pop-head");
    if (root.LarkBirds) {
      head.appendChild(root.LarkBirds.make(st.profile.birdAvatar || "classic", 30));
    }
    const info = el("div", null);
    info.appendChild(el("div", "account-pop-title", st.profile.displayName || st.profile.username));
    info.appendChild(el("div", "account-pop-sub", "@" + st.profile.username));
    head.appendChild(info);
    popoverEl.appendChild(head);

    const statusRow = el("div", "account-pop-status");
    statusRow.appendChild(el("span", null, st.syncStatusLabel || "All settings synced"));
    const presSel = el("select", null);
    presSel.setAttribute("aria-label", "Presence status");
    presSel.style.cssText = "background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:5px;padding:2px 6px;font-size:11.5px;";
    [
      ["online", "Online"],
      ["away", "Away"],
      ["dnd", "Do Not Disturb"],
      ["invisible", "Invisible"],
      ["offline", "Offline"],
    ].forEach(([val, label]) => {
      const o = el("option", null, label);
      o.value = val;
      if ((st.presence || "online") === val) o.selected = true;
      presSel.appendChild(o);
    });
    presSel.onchange = async () => {
      try {
        currentStatus = await api("account.presenceSet", { presence: presSel.value });
        renderPopover();
      } catch (_) {}
    };
    statusRow.appendChild(presSel);
    popoverEl.appendChild(statusRow);

    const actions = el("div", "account-pop-actions");
    const manageSync = el("button", null, "Manage synchronization");
    manageSync.type = "button";
    manageSync.onclick = () => {
      closePopover();
      openAccountSettings();
    };
    const manageAcc = el("button", null, "Manage account");
    manageAcc.type = "button";
    manageAcc.onclick = () => {
      closePopover();
      openAccountSettings();
    };
    const signOutBtn = el("button", null, "Sign out");
    signOutBtn.type = "button";
    signOutBtn.onclick = async () => {
      currentStatus = await api("account.logout");
      updateToolbarIcon();
      closePopover();
      notifySubscribers();
    };
    actions.append(manageSync, manageAcc, signOutBtn);
    popoverEl.appendChild(actions);
  }

  function openAccountSettings() {
    if (typeof root.openSettingsTab === "function") {
      root.openSettingsTab("account");
    } else {
      const btn = document.getElementById("settings");
      if (btn) btn.click();
    }
  }

  function closePopover() {
    if (!popoverEl) return;
    popoverEl.hidden = true;
    const btn = document.getElementById("account-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function togglePopover() {
    if (!popoverEl) return;
    const willOpen = popoverEl.hidden;
    if (willOpen) {
      refreshStatus().then(() => {
        renderPopover();
        popoverEl.hidden = false;
        const btn = document.getElementById("account-btn");
        if (btn) btn.setAttribute("aria-expanded", "true");
      });
    } else {
      closePopover();
    }
  }

  function openAuthDialog(mode = "login") {
    if (accountMode === "github") {
      githubSignIn();
      return;
    }
    const dialog = document.createElement("dialog");
    dialog.className = "account-dialog";
    let currentMode = mode;

    function draw() {
      dialog.replaceChildren();
      const isReg = currentMode === "register";
      dialog.appendChild(el("h2", null, isReg ? "Create Lark Account" : "Sign in to Lark Account"));
      dialog.appendChild(
        el(
          "p",
          null,
          isReg
            ? "Optional account for syncing your personal Lark preferences and collaborating with friends."
            : "Sign in to restore and synchronize your Lark preferences across devices."
        )
      );

      const form = document.createElement("form");
      let emailInput, identInput, usernameInput, displayInput, birdSelect;

      if (isReg) {
        const ew = el("label", "account-field", "Email");
        emailInput = document.createElement("input");
        emailInput.type = "email";
        emailInput.required = true;
        ew.appendChild(emailInput);

        const uw = el("label", "account-field", "Lark username (3-24 characters)");
        usernameInput = document.createElement("input");
        usernameInput.required = true;
        usernameInput.pattern = "[A-Za-z0-9_\\-]{3,24}";
        uw.appendChild(usernameInput);

        const dw = el("label", "account-field", "Display name");
        displayInput = document.createElement("input");
        dw.appendChild(displayInput);

        const bw = el("label", "account-field", "Bird avatar");
        birdSelect = document.createElement("select");
        const birds = (root.LarkBirds && root.LarkBirds.birds) || [["classic", "Classic Lark"]];
        birds.forEach(([id, label]) => {
          const o = el("option", null, label);
          o.value = id;
          birdSelect.appendChild(o);
        });
        bw.appendChild(birdSelect);

        form.append(ew, uw, dw, bw);
      } else {
        const iw = el("label", "account-field", "Email or Lark username");
        identInput = document.createElement("input");
        identInput.required = true;
        iw.appendChild(identInput);
        form.appendChild(iw);
      }

      const pw = el("label", "account-field", "Password");
      const passInput = document.createElement("input");
      passInput.type = "password";
      passInput.required = true;
      passInput.minLength = 8;
      pw.appendChild(passInput);
      form.appendChild(pw);

      const errEl = el("p", "account-error", "");
      form.appendChild(errEl);

      const actions = el("div", "account-dialog-actions");
      const switchBtn = el("button", null, isReg ? "Have an account? Sign in" : "Create account");
      switchBtn.type = "button";
      switchBtn.onclick = () => {
        currentMode = isReg ? "login" : "register";
        draw();
      };

      let oauthActive = false;
      let oauthPollTimer = null;

      const cancelOAuthIfActive = async () => {
        if (oauthPollTimer) {
          clearInterval(oauthPollTimer);
          oauthPollTimer = null;
        }
        if (oauthActive) {
          oauthActive = false;
          try { await api("account.oauthCancel"); } catch (_) {}
        }
      };

      const browserBtn = el("button", null, "Sign in with browser");
      browserBtn.type = "button";
      browserBtn.onclick = async () => {
        if (oauthActive) return;
        errEl.textContent = "";
        browserBtn.disabled = true;
        try {
          await api("account.oauthBrowser", { provider: "email" });
          oauthActive = true;
          errEl.textContent = "Browser opened — finish signing in there, or click Cancel.";
          oauthPollTimer = setInterval(async () => {
            if (!oauthActive) return;
            try {
              const pollRes = await api("account.oauthPoll");
              if (pollRes.pending) return;
              clearInterval(oauthPollTimer);
              oauthPollTimer = null;
              oauthActive = false;
              browserBtn.disabled = false;
              currentStatus = pollRes;
              dialog.close();
              dialog.remove();
              onPostAuth(pollRes);
            } catch (pollErr) {
              clearInterval(oauthPollTimer);
              oauthPollTimer = null;
              oauthActive = false;
              browserBtn.disabled = false;
              errEl.textContent = pollErr.message || "Browser sign-in did not complete.";
            }
          }, 600);
        } catch (err) {
          oauthActive = false;
          browserBtn.disabled = false;
          errEl.textContent = err.message || "Could not start browser sign-in.";
        }
      };

      const cancelBtn = el("button", null, "Cancel");
      cancelBtn.type = "button";
      cancelBtn.onclick = async () => {
        await cancelOAuthIfActive();
        dialog.close();
        dialog.remove();
      };
      dialog.addEventListener("cancel", () => { cancelOAuthIfActive(); });

      const submitBtn = el("button", "primary", isReg ? "Create account" : "Sign in");
      submitBtn.type = "submit";

      actions.append(switchBtn, browserBtn, cancelBtn, submitBtn);
      form.appendChild(actions);

      form.onsubmit = async (ev) => {
        ev.preventDefault();
        errEl.textContent = "";
        submitBtn.disabled = true;
        try {
          let res;
          if (isReg) {
            res = await api("account.register", {
              email: emailInput.value,
              password: passInput.value,
              username: usernameInput.value,
              displayName: displayInput.value || usernameInput.value,
              birdAvatar: birdSelect.value,
            });
          } else {
            res = await api("account.login", {
              identifier: identInput.value,
              password: passInput.value,
            });
          }
          currentStatus = res;
          dialog.close();
          dialog.remove();
          onPostAuth(res);
        } catch (err) {
          errEl.textContent = err.message;
        } finally {
          submitBtn.disabled = false;
        }
      };

      dialog.appendChild(form);
    }

    draw();
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  function onPostAuth(res) {
    updateToolbarIcon();
    notifySubscribers();
    if (res && res.firstTimeChoicePending) {
      openFirstTimeSyncDialog();
    }
  }

  function openFirstTimeSyncDialog() {
    const dialog = document.createElement("dialog");
    dialog.className = "account-dialog";
    dialog.appendChild(el("h2", null, "Synced preferences found"));
    dialog.appendChild(
      el(
        "p",
        null,
        "Your Lark Account already has synchronized preferences. Choose how to set up this computer. A local backup of your current settings will be saved first."
      )
    );
    const errEl = el("p", "account-error", "");

    const list = el("div", "account-choice-list");
    const choices = [
      [
        "use_synced",
        "Use synced settings",
        "Restore themes, fonts, shortcuts, and editor preferences from your account.",
      ],
      [
        "keep_local",
        "Keep local settings",
        "Keep this computer's preferences and make them your new account baseline.",
      ],
      [
        "merge",
        "Merge settings",
        "Combine compatible preferences while keeping recoverable copies of conflicting themes or shortcuts.",
      ],
    ];

    choices.forEach(([strategy, title, desc]) => {
      const btn = el("button", "account-choice-btn");
      btn.type = "button";
      btn.appendChild(el("strong", null, title));
      btn.appendChild(el("span", null, desc));
      btn.onclick = async () => {
        errEl.textContent = "";
        try {
          const res = await api("account.syncFirstTime", { strategy });
          currentStatus = res;
          dialog.close();
          dialog.remove();
          if (res.appliedSettings && typeof root.reloadSettingsFromServer === "function") {
            await root.reloadSettingsFromServer();
          }
          notifySubscribers();
        } catch (err) {
          errEl.textContent = err.message;
        }
      };
      list.appendChild(btn);
    });

    dialog.append(list, errEl);
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  async function refreshStatus() {
    try {
      const gh = await ghAccount("");
      accountMode = gh.devAccountApi ? "legacy" : "github";
      if (accountMode === "github") {
        currentStatus = gh;
        updateToolbarIcon();
        notifySubscribers();
        return currentStatus;
      }
    } catch (_) {
      // Older server without /api/lark-account: fall back to the legacy account RPC.
    }
    try {
      currentStatus = await api("account.status");
      updateToolbarIcon();
      return currentStatus;
    } catch (_) {
      return currentStatus;
    }
  }

  function showToast(evt) {
    if (!toastStack) return;
    if (
      currentStatus &&
      currentStatus.presence === "dnd" &&
      currentStatus.privacy &&
      currentStatus.privacy.dndSuppressNotifications
    ) {
      return;
    }
    const toast = el("div", "account-toast");
    const title =
      evt.type === "invite"
        ? `${evt.fromDisplayName || evt.fromUsername} invited you to Lark Share (${evt.sessionName || "Session"})`
        : `${evt.fromDisplayName || evt.fromUsername} requested to join your Share session`;
    toast.appendChild(el("div", null, title));
    const btns = el("div", "account-toast-actions");
    if (evt.type === "invite") {
      const acc = el("button", "primary", "Accept");
      acc.type = "button";
      acc.onclick = async () => {
        try {
          const res = await api("friends.shareRespond", { inviteId: evt.inviteId, accept: true });
          toast.remove();
          if (res.invitation && root.LarkShareJoinWithInvitation) {
            root.LarkShareJoinWithInvitation(res.invitation);
          }
        } catch (_) {
          toast.remove();
        }
      };
      const dec = el("button", null, "Decline");
      dec.type = "button";
      dec.onclick = async () => {
        try { await api("friends.shareRespond", { inviteId: evt.inviteId, accept: false }); } catch (_) {}
        toast.remove();
      };
      btns.append(acc, dec);
    } else {
      const dismiss = el("button", null, "Dismiss");
      dismiss.type = "button";
      dismiss.onclick = () => toast.remove();
      btns.appendChild(dismiss);
    }
    toast.appendChild(btns);
    toastStack.appendChild(toast);
  }

  async function pollEvents() {
    if (accountMode === "github" || !currentStatus || !currentStatus.signedIn) return;
    try {
      const res = await api("account.events");
      (res.events || []).forEach((evt) => {
        if (!evt.inviteId || seenEventIds.has(evt.inviteId)) return;
        seenEventIds.add(evt.inviteId);
        showToast(evt);
      });
    } catch (_) {}
  }

  const subscribers = new Set();
  function notifySubscribers() {
    subscribers.forEach((fn) => {
      try { fn(currentStatus); } catch (_) {}
    });
  }

  function init() {
    const btn = document.getElementById("account-btn");
    if (btn) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePopover();
      });
    }
    popoverEl = el("div", "account-popover");
    popoverEl.hidden = true;
    popoverEl.setAttribute("role", "dialog");
    popoverEl.setAttribute("aria-label", "Lark Account");
    document.body.appendChild(popoverEl);

    toastStack = el("div", "account-toast-stack");
    document.body.appendChild(toastStack);

    document.addEventListener("click", (e) => {
      if (!popoverEl || popoverEl.hidden) return;
      if (popoverEl.contains(e.target) || (btn && btn.contains(e.target))) return;
      closePopover();
    });

    // Initialize asynchronously so IDE startup and typing are never blocked.
    setTimeout(() => {
      refreshStatus().then(() => {
        if (accountMode === "github") {
          if (currentStatus && currentStatus.signedIn) ghAccount("refresh").then((st) => { currentStatus = st; updateToolbarIcon(); notifySubscribers(); }).catch(() => {});
          return;
        }
        if (currentStatus && currentStatus.signedIn && currentStatus.syncEnabled) {
          api("account.syncNow").then((res) => {
            currentStatus = res;
            updateToolbarIcon();
            if (res.appliedSettings && typeof root.reloadSettingsFromServer === "function") {
              root.reloadSettingsFromServer();
            }
          }).catch(() => {});
        }
      });
      eventsTimer = setInterval(pollEvents, 15000);
    }, 600);
  }

  root.LarkAccount = {
    api,
    github: ghAccount,
    mode: () => accountMode,
    signIn: githubSignIn,
    signOut: signOutGithub,
    runSync,
    avatarNode,
    refreshStatus,
    getStatus: () => currentStatus,
    openAuthDialog,
    openFirstTimeSyncDialog,
    subscribe: (fn) => { subscribers.add(fn); return () => subscribers.delete(fn); },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
