# Lark 5.0.1 — Pull, Changes, Branches and Colour

A small follow-up to 5.0.0. Everything new is local-first, and none of it changes how your projects are stored.

## New

- **Pull button next to Push.** Pull brings in new commits from GitHub for projects that have a local Git folder.
  - It only fast-forwards. If your branch and GitHub's have both moved on, Lark stops and explains, and never makes a surprise merge.
  - It refuses to run with uncommitted changes, and tells you when the project has no remote, when you're offline, or when your GitHub sign-in expired (with a **Sign in again** button).
  - Files that changed on disk refresh in the file tree and open editors. Editors with unsaved typing are never overwritten; Lark flags them instead.
  - Share guests can't pull.
- **Changed files panel.** In the GitHub drawer you'll see your files labelled **Modified**, **New**, **Deleted** or **Renamed**.
  - Click a file to see its diff, inline or side by side, coloured by your theme. Binary files say "Binary file, no preview". Very large diffs, and files with very long lines such as minified code, start with a shortened view and a **Show full diff** button. Show full diff shows everything, including the whole of a very long line, which you read by scrolling sideways. It stays responsive even for a 40 MB one-line file. The note under a shortened diff says exactly what's hidden, for example "Showing 1 very long line shortened".
  - Stage or unstage each file, write a message and commit. When there's nothing to commit it says "No changes since your last commit".
- **Switch branch.** The branch you're on shows in the status bar and the drawer.
  - Pick any local or GitHub branch from the dropdown, or make a **New branch** (Lark explains what's wrong with a name before Git ever sees it).
  - Lark won't switch with uncommitted changes, and warns about unsaved editors first.
  - Every button has a tooltip, keyboard access, a visible focus ring and AA contrast.
- **Five colourful themes:** **Flamingo** (pink), **Kingfisher**, **Toucan**, **Peacock** and **Cockatiel** (light). All pass WCAG AA for text and code, and you can choose them anywhere themes are chosen.
  - Faint and muted text, line numbers, comments, placeholder text, Cockatiel's accent links, the Git badges (including in dialogs and on the coloured diff lines), and the terminal cursor and ANSI colours are tuned to at least 4.5:1. An automated check in `test/theme-palettes.test.cjs` keeps them there.
- **Lark Account is now your GitHub account.** The old email sign-up pointed at a server that doesn't exist, so it always failed.
  - **Sign in with GitHub** is now the Lark Account. Your name and picture come from GitHub, and everything still works offline with your local profile.
  - **Back up settings** and **Restore settings** keep your themes and editor preferences in one secret gist called `lark-settings.json`.
  - Only an allowlist of look-and-feel and editor settings is synced. Tokens, passwords, keys, Share secrets, pair tokens and project paths never leave your computer. Secret gists are unlisted, not private.
  - Lark now asks GitHub for gist access when you sign in, and explains why. If it's missing, sync stays off with a clear message and a **Reconnect with sync** button.
  - Add friends by GitHub username; Lark checks the name with GitHub. Presence and Share invites between friends are coming later.
  - **Sign out** removes the GitHub token and the sync and friends state from this computer.

## Fixed

- **Home › Clone Repository… works every time.** It used to stop responding after your first clone, because the button pointed at a control that no longer existed. Repeated clones now work. If the folder name is taken you'll see "A folder with this name already exists. Open it or pick a new name", and you can open the existing project or pick a new name.
- **Cloned projects are real Git repositories.** When Git is installed, Clone Repository now runs a real `git clone`, so the project has its Git history and Pull, Changed files and Switch branch work straight away. Before, Lark downloaded the files through the GitHub API without a `.git` folder, and those features said "not a Git repository".
  - Your GitHub token goes to Git only in an environment-scoped header. It's never in the URL, the command line, `.git/config` or a log.
  - If Git isn't installed, Lark still downloads the files the old way and tells you that Pull, Changed files and Switch branch need Git.
  - Lark's own `.lark.json` (and its build folders) are added to the clone's `.git/info/exclude`, so they don't show up as new files in Changed files.
- **Lark opens as its own window more often.** On Windows, Lark now finds Microsoft Edge in both Program Files folders, in your user folder, and through the Windows registry. It also finds Chrome, Brave, Chromium and Vivaldi, plus the usual macOS and Linux install locations. If none is installed, Lark tells you how to fix it instead of quietly opening a browser tab (you can still choose to open the tab).

## Under the hood

- New Rust helper **`lark-git`** does all Git work over JSON lines.
  - It runs Git with hooks, fsmonitor and credential helpers turned off.
  - The GitHub token goes to Git only in an environment-scoped header for `https://github.com/` remotes. It's never put in a URL, the command line, `.git/config` or a log.
- Gist settings filtering lives in Rust (`lark-account`). Java has a fallback with the same allowlist, plus a last check that refuses to upload anything that looks like a credential.
- The updater can now install `lark-git` alongside `lark-native`.
  - The update feed sends `lark-desktop-update.zip` to every OS, so that zip now also carries the Linux Git helper as `app/lark-git-linux`, and the Mac one as `app/lark-git-mac` when it has been built. On Linux and Mac, Lark uses the suffixed helper from the update first and falls back to the plain `app/lark-git` from the install zip. Windows ignores these files.

## Known issues

- Your GitHub token is still stored in plain text in `~/.lark/settings.json`, as in earlier versions (owner-only permissions on macOS and Linux). Moving it to the OS keychain is planned.
- macOS builds of `lark-git` need a macOS CI runner. Without one, Pull, Changed files and Switch branch on macOS show a clear "Git helper isn't installed" message. Use the Terminal there in the meantime.
- A built-in native window (Tauri/WebView2) for every platform is deferred to the Rust plan. 5.0.1 only improves browser detection.
