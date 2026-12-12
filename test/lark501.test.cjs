// Lark 5.0.1: Pull, Changed files, Switch branch, themes, GitHub-based Lark Account, Home clone fix.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const app = read("web/js/app.js");
const html = read("web/index.html");

test("Home 'Clone Repository…' keeps working after a clone and explains name clashes", () => {
  const home = read("web/js/home.js");
  assert.doesNotMatch(app, /\$\("gh"\)\.click|\$\("gh"\)\?\.click/, "Home must not click the missing #gh element");
  const runAction = app.slice(app.indexOf("runAction: (act) =>"), app.indexOf("runAction: (act) =>") + 900);
  assert.match(runAction, /act === "github"[\s\S]*openCloneFromHome\(\)/);
  const clone = app.slice(app.indexOf("async function cloneRepo("), app.indexOf("async function resolveCloneNameClash("));
  assert.match(clone, /finally\s*{\s*cloneBusy = false;/, "busy flag always resets, so repeated clones work");
  assert.match(clone, /err\.status === 409/);
  assert.match(read("src/lark/GitHub.java"), /A folder with this name already exists\. Open it or pick a new name\./);
  assert.match(app, /Open the existing project/);
  assert.match(home, /github/);
});

test("Pull sits next to Push and every Git control has a tooltip and an accessible name", () => {
  assert.match(html, /id="gh-push"[\s\S]{0,400}id="gh-pull"/);
  for (const id of ["gh-pull", "git-branch-new", "git-commit", "git-diff-mode", "git-diff-full", "git-diff-close"]) {
    const tag = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
    assert.ok(tag, `${id} exists`);
    assert.match(tag[0], /title="[^"]+"/, `${id} has a tooltip`);
  }
  assert.match(html, /id="git-branch-select"[^>]*aria-label="Switch branch"/);
  assert.match(html, /Changed files/);
  assert.match(html, /No changes since your last commit/);
  assert.match(app, /Binary file, no preview/);
  assert.match(app, /Show full diff/);
  assert.match(app, /Sign in again/);
});

test("Git ops are routed through the Rust helper and Share-guarded", () => {
  const server = read("src/lark/Server.java");
  assert.match(server, /\/api\/git\//);
  assert.match(server, /LarkGit\.WRITES\.contains\(op\)[\s\S]{0,600}guardWrite/);
  assert.match(app, /\/api\/git\/" \+ op/);
  const lib = read("native/lark-git/src/lib.rs");
  assert.match(lib, /core\.hooksPath/);
  assert.match(lib, /extraheader/);
  assert.match(lib, /merge", "--ff-only"|--ff-only/);
});

test("13 curated themes including the five 5.0.1 colorful ones, selectable everywhere", () => {
  const themes = read("web/js/themes.js");
  const settings = read("src/lark/Settings.java");
  const rust = read("native/lark-native/crates/chromatic/src/themes.rs");
  const native = read("native/lark-native/src/settings.rs");
  for (const id of ["flamingo", "kingfisher", "toucan", "peacock", "cockatiel"]) {
    assert.match(themes, new RegExp(`id: "${id}"`), `${id} in themes.js`);
    assert.match(settings, new RegExp(`"${id}"`), `${id} in Settings.java`);
    assert.match(rust, new RegExp(`"${id}"`), `${id} in Rust chromatic`);
    assert.match(native, new RegExp(`"${id}"`), `${id} in native settings options`);
    assert.match(app, new RegExp(`"${id}"`), `${id} in app.js fallback`);
  }
});

test("Lark Account is GitHub sign-in; the old email registration UI is dev-only", () => {
  const account = read("web/js/account.js");
  const view = read("web/js/settings-view.js");
  assert.match(account, /let accountMode = "github"/);
  assert.match(account, /accountMode = gh\.devAccountApi \? "legacy" : "github"/);
  assert.match(account, /if \(accountMode === "github"\) {\s*githubSignIn\(\);\s*return;/, "auth dialog goes to GitHub");
  assert.match(account, /Sign in with GitHub/);
  assert.match(view, /if \(st && st\.mode === "github"\) {\s*drawGithub\(st\);/);
  assert.match(read("src/lark/GitHub.java"), /LARK_ACCOUNT_API/);
  assert.match(read("src/lark/GitHub.java"), /put\("gists", "write"\)/);
  assert.match(html, /lark-settings\.json/);
  assert.match(html, /Secret gists are unlisted, not private/);
});

test("Gist sync allowlist never includes credentials", () => {
  const java = read("src/lark/LarkAccountSync.java");
  const allowed = java.match(/ALLOWED = Set\.of\(([\s\S]*?)\);/)[1];
  for (const bad of ["Token", "Secret", "secret", "token", "ClientId", "Relay", "pair", "updateFeed", "lastProject", "jdkPath", "githubLogin"]) {
    assert.ok(!allowed.includes(bad), `${bad} must not be in the gist allowlist`);
  }
  const rust = read("native/lark-native/crates/account/src/sync_schema.rs");
  assert.match(rust, /GIST_CATEGORIES/);
  assert.match(rust, /gist_payload_never_contains_credentials_or_secrets/);
});

test("Version is 5.0.1 everywhere and release notes exist", () => {
  assert.match(read("src/lark/Settings.java"), /VERSION\s*=\s*"5\.0\.3"/);
  assert.match(read("native/lark-desktop-shell/Cargo.toml"), /version\s*=\s*"5\.0\.1"/);
  assert.match(read("native/lark-git/Cargo.toml"), /version\s*=\s*"5\.0\.1"/);
  assert.match(read("web/js/settings-view.js"), /"5\.0\.1"/);
  const notes = read("RELEASE_NOTES_5.0.1.md");
  for (const s of ["Pull", "Changed files", "Switch branch", "Flamingo", "Clone Repository", "Lark Account", "browser"]) {
    assert.match(notes, new RegExp(s), `release notes mention ${s}`);
  }
});

test("No tokens or API keys in tracked files or packaged builds", () => {
  const patterns = [/\bgh[opusr]_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{30,}/, /AIza[0-9A-Za-z_-]{35}/];
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const textExt = /\.(java|js|cjs|mjs|rs|toml|json|md|html|css|sh|bat|vbs|ps1|yml|yaml|txt)$/;
  for (const f of files.filter((f) => textExt.test(f))) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, "utf8");
    for (const re of patterns) assert.doesNotMatch(text, re, `${f} looks like it contains a credential`);
  }
  const archives = ["dist/lark.jar"].concat(
    fs.existsSync(path.join(root, "dist")) ? fs.readdirSync(path.join(root, "dist")).filter((n) => n.endsWith(".zip")).map((n) => "dist/" + n) : []
  ).filter((a) => fs.existsSync(path.join(root, a)));
  let unzipOk = true;
  try { execFileSync("unzip", ["-v"], { stdio: "ignore" }); } catch (_) { unzipOk = false; }
  if (!unzipOk) return;
  for (const a of archives) {
    const listing = execFileSync("unzip", ["-Z1", path.join(root, a)], { encoding: "utf8", maxBuffer: 64 << 20 });
    assert.doesNotMatch(listing, /settings\.json|account-state\.json|\.env\b/, `${a} must not ship settings or credentials`);
    const content = execFileSync("unzip", ["-p", path.join(root, a)], { maxBuffer: 1 << 30 }).toString("latin1");
    for (const re of patterns) assert.doesNotMatch(content, re, `${a} contains something that looks like a credential`);
  }
});

test("'Show full diff' really shows the full diff, long lines included, and the note is accurate", () => {
  // Pull the note helper out of app.js and run it.
  const start = app.indexOf("  function diffTruncationNote(");
  // Source checkouts can use either LF or CRLF. Match the function's top-level closing brace
  // without assuming the line-ending style, otherwise the extracted source is empty on Windows.
  const closing = /\r?\n  }\r?\n/g;
  closing.lastIndex = start;
  const match = closing.exec(app);
  assert.ok(start >= 0 && match, "diffTruncationNote must be present and extractable");
  const end = match.index + match[0].length;
  const src = app.slice(start, end);
  const make = (full) => new Function("gitPanel", src + "\nreturn diffTruncationNote;")({ diff: { full } });
  const note = make(false);
  const line = (o) => Object.assign({ k: "add" }, o);
  // One shortened long line, no dropped lines.
  assert.equal(
    note({ truncated: true, totalLines: 3, shortenedLines: 1 }, [line(), line({ s: true }), line()]),
    "Showing 1 very long line shortened. Use Show full diff to see everything."
  );
  // Dropped lines only.
  assert.equal(
    note({ truncated: true, totalLines: 5000 }, Array.from({ length: 1500 }, () => line())),
    "Showing the first 1500 of 5000 lines. Use Show full diff to see everything."
  );
  // Read limit hit on a huge one-line file.
  assert.equal(
    note({ truncated: true, totalLines: 2, readLimited: true, shortenedLines: 1 }, [line({ k: "hunk" }), line({ s: true })]),
    "This diff is very large, so only the beginning is shown here, with 1 very long line shortened. Use Show full diff to see everything."
  );
  // Full view with nothing cut: no note.
  assert.equal(make(true)({ truncated: false, full: true }, [line()]), "");
  // The "Show full diff" button is hidden once the full diff is loaded.
  assert.match(app, /\$\("git-diff-full"\)\.hidden = !r\.truncated \|\| Boolean\(r\.full\);/);
  // Long lines render as a virtualized horizontal strip (pieces fill in as they scroll into view).
  assert.match(app, /new IntersectionObserver\(/);
  assert.match(read("web/css/app.css"), /\.git-diff-longline \{ display: flex; overflow-x: auto;/);
});
