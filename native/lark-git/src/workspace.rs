//! Changed files, diffs, staging, commits and branches for the Git panel.
use crate::{code, fail_run, first_line, inspect_repo_root, listed, out, Git};
use serde_json::{json, Map, Value};
use std::path::Path;

/// Lines shown before a diff is truncated (the UI offers "Show full diff").
pub const DIFF_PREVIEW_LINES: usize = 1500;
pub const DIFF_FULL_LINES: usize = usize::MAX; // "Show full diff": bounded by DIFF_FULL_MAX_BYTES instead
/// Longest single line sent to the shortened (first) view; minified files can be one 40 MB line.
/// "Show full diff" sends long lines whole (in pieces the UI renders progressively).
pub const DIFF_MAX_LINE_CHARS: usize = 2_000;
/// Total text budget for the shortened view, so a huge file can't freeze the UI.
pub const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
/// Hard safety limit for "Show full diff": beyond this the diff can't be shown in the app.
pub const DIFF_FULL_MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    pub orig_path: Option<String>,
    /// Modified | New | Deleted | Renamed | Conflict | TypeChange
    pub label: &'static str,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
}

fn label_for(c: u8) -> Option<&'static str> {
    match c {
        b'M' => Some("Modified"),
        b'A' => Some("New"),
        b'D' => Some("Deleted"),
        b'R' => Some("Renamed"),
        b'C' => Some("New"),
        b'T' => Some("Modified"),
        b'U' => Some("Conflict"),
        _ => None,
    }
}

/// Parse `git status --porcelain=v1 -z --untracked-files=all`.
pub fn parse_status_z(raw: &str) -> Vec<Change> {
    let mut out = Vec::new();
    let mut parts = raw.split('\0').filter(|p| !p.is_empty());
    while let Some(entry) = parts.next() {
        let b = entry.as_bytes();
        if b.len() < 4 {
            continue;
        }
        let (x, y) = (b[0], b[1]);
        let path = entry[3..].to_owned();
        if x == b'!' {
            continue;
        }
        if x == b'?' {
            out.push(Change { path, orig_path: None, label: "New", staged: false, unstaged: true, untracked: true });
            continue;
        }
        let orig_path = if x == b'R' || x == b'C' || y == b'R' || y == b'C' { parts.next().map(str::to_owned) } else { None };
        let conflict = x == b'U' || y == b'U' || (x == b'A' && y == b'A') || (x == b'D' && y == b'D');
        let label = if conflict {
            "Conflict"
        } else {
            label_for(x).or_else(|| label_for(y)).unwrap_or("Modified")
        };
        out.push(Change {
            path,
            orig_path,
            label,
            staged: x != b' ' && x != b'?' && !conflict,
            unstaged: y != b' ',
            untracked: false,
        });
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiffLine {
    /// "add" | "del" | "ctx" | "hunk" | "meta"
    pub kind: &'static str,
    pub old: Option<u32>,
    pub new: Option<u32>,
    pub text: String,
    /// This text was cut short (shortened view only).
    pub shortened: bool,
}

#[derive(Debug, Default)]
pub struct ParsedDiff {
    pub lines: Vec<DiffLine>,
    pub binary: bool,
    pub truncated: bool,
    pub total_lines: usize,
    pub added: u32,
    pub removed: u32,
    /// Lines whose text was cut short in the shortened view.
    pub shortened_lines: usize,
    /// git's output passed the read limit, so the diff is incomplete.
    pub read_limited: bool,
}

fn hunk_starts(h: &str) -> Option<(u32, u32)> {
    // @@ -12,7 +12,8 @@ optional section
    let rest = h.strip_prefix("@@ ")?;
    let mut it = rest.split_whitespace();
    let old = it.next()?.strip_prefix('-')?;
    let new = it.next()?.strip_prefix('+')?;
    let o = old.split(',').next()?.parse().ok()?;
    let n = new.split(',').next()?.parse().ok()?;
    Some((o, n))
}

/// Parse unified diff text into display lines, keeping at most `limit` body lines.
/// This is the shortened view: long lines and the total size are capped.
pub fn parse_unified_diff(raw: &str, limit: usize) -> ParsedDiff {
    parse_diff(raw, limit, false)
}

/// `full` = "Show full diff": no line-length or byte caps. The UI renders rows in batches.
pub fn parse_diff(raw: &str, limit: usize, full: bool) -> ParsedDiff {
    let mut d = ParsedDiff::default();
    let (mut old, mut new) = (0u32, 0u32);
    let mut in_hunk = false;
    let mut bytes = 0usize;
    for line in raw.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.starts_with("Binary files ") || line == "GIT binary patch" {
            d.binary = true;
            continue;
        }
        if line.starts_with("diff --git ") {
            in_hunk = false;
            continue;
        }
        if !in_hunk {
            if let Some((o, n)) = hunk_starts(line) {
                in_hunk = true;
                old = o;
                new = n;
                d.total_lines += 1;
                if d.lines.len() < limit {
                    d.lines.push(DiffLine { kind: "hunk", old: None, new: None, text: line.to_owned(), shortened: false });
                } else {
                    d.truncated = true;
                }
            }
            continue;
        }
        let (kind, text) = if let Some(t) = line.strip_prefix('+') {
            ("add", t)
        } else if let Some(t) = line.strip_prefix('-') {
            ("del", t)
        } else if let Some(t) = line.strip_prefix(' ') {
            ("ctx", t)
        } else if line.starts_with("@@ ") {
            if let Some((o, n)) = hunk_starts(line) {
                old = o;
                new = n;
            }
            ("hunk", line)
        } else if line.starts_with('\\') {
            ("meta", line)
        } else if line.is_empty() {
            continue;
        } else {
            in_hunk = false;
            continue;
        };
        d.total_lines += 1;
        let (o, n) = match kind {
            "add" => {
                d.added += 1;
                new += 1;
                (None, Some(new - 1))
            }
            "del" => {
                d.removed += 1;
                old += 1;
                (Some(old - 1), None)
            }
            "ctx" => {
                old += 1;
                new += 1;
                (Some(old - 1), Some(new - 1))
            }
            _ => (None, None),
        };
        if full || (d.lines.len() < limit && bytes < DIFF_MAX_BYTES) {
            if full && d.lines.len() >= limit {
                d.truncated = true;
                continue;
            }
            let (shown, shortened) = if !full && text.chars().count() > DIFF_MAX_LINE_CHARS {
                d.truncated = true;
                d.shortened_lines += 1;
                (text.chars().take(DIFF_MAX_LINE_CHARS).chain("… (line shortened)".chars()).collect(), true)
            } else {
                (text.to_owned(), false)
            };
            bytes += shown.len();
            d.lines.push(DiffLine { kind, old: o, new: n, text: shown, shortened });
        } else {
            d.truncated = true;
        }
    }
    d
}

/// Branch names Lark will create. Git's own `check-ref-format` runs too; this gives
/// friendly messages first.
pub fn branch_name_problem(name: &str) -> Option<&'static str> {
    let n = name;
    if n.trim().is_empty() {
        return Some("Type a branch name.");
    }
    if n.len() > 100 {
        return Some("Branch names must be 100 characters or fewer.");
    }
    if n.chars().any(|c| c.is_whitespace()) {
        return Some("Branch names can't contain spaces. Try dashes instead, like my-feature.");
    }
    if n.starts_with('-') || n.starts_with('.') || n.starts_with('/') {
        return Some("Branch names can't start with -, . or /.");
    }
    if n.ends_with('/') || n.ends_with('.') || n.ends_with(".lock") {
        return Some("Branch names can't end with /, . or .lock.");
    }
    if n.contains("..") || n.contains("//") || n.contains("@{") || n == "@" || n == "HEAD" {
        return Some("That branch name isn't allowed by Git (no \"..\", \"//\", \"@{\" or HEAD).");
    }
    if n.chars().any(|c| c.is_control() || "~^:?*[\\".contains(c)) {
        return Some("Branch names can't contain ~ ^ : ? * [ or \\.");
    }
    None
}

fn repo<'a>(dir: &Path, token: Option<String>) -> Result<Git, Map<String, Value>> {
    let git = Git::new(dir, token);
    inspect_repo_root(&git)?;
    Ok(git)
}

fn safe_rel(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.starts_with('\\')
        && !path.contains('\0')
        && !path.split(['/', '\\']).any(|p| p == "..")
        && !(path.len() > 1 && path.as_bytes()[1] == b':')
}

fn current_branch(git: &Git) -> Option<String> {
    let o = git.run(["symbolic-ref", "-q", "--short", "HEAD"], false, crate::LOCAL_TIMEOUT).ok()?;
    if o.code == 0 { Some(o.stdout.trim().to_owned()) } else { None }
}

fn has_head(git: &Git) -> bool {
    git.run(["rev-parse", "--verify", "-q", "HEAD^{commit}"], false, crate::LOCAL_TIMEOUT).map(|o| o.code == 0).unwrap_or(false)
}

pub fn changes(dir: &Path) -> Map<String, Value> {
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let st = match git.run(["status", "--porcelain=v1", "-z", "--untracked-files=all"], false, crate::LOCAL_TIMEOUT) {
        Ok(o) => o,
        Err(e) => return fail_run(e),
    };
    if st.code != 0 {
        return out(code::ERROR, false, format!("Git couldn't list changes: {}", first_line(&st.stderr)));
    }
    let list = parse_status_z(&st.stdout);
    let mut m = out("changes", true, if list.is_empty() { "No changes since your last commit." } else { "" });
    m.insert("branch".into(), json!(current_branch(&git).unwrap_or_default()));
    m.insert(
        "files".into(),
        Value::Array(
            list.iter()
                .take(2000)
                .map(|c| {
                    json!({"path": c.path, "origPath": c.orig_path, "label": c.label,
                           "staged": c.staged, "unstaged": c.unstaged, "untracked": c.untracked})
                })
                .collect(),
        ),
    );
    m.insert("truncated".into(), json!(list.len() > 2000));
    m
}

pub fn diff(dir: &Path, path: &str, staged: bool, full: bool) -> Map<String, Value> {
    if !safe_rel(path) {
        return out(code::BAD_REQUEST, false, "That file path isn't inside the project.");
    }
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let tracked = git
        .run(["ls-files", "--error-unmatch", "--", path], false, crate::LOCAL_TIMEOUT)
        .map(|o| o.code == 0)
        .unwrap_or(false);
    let mut args: Vec<String> = vec!["diff".into(), "--no-color".into(), "--no-ext-diff".into(), "--no-textconv".into(), "-M".into()];
    let untracked = !tracked && !staged;
    if untracked {
        args.extend(["--no-index".into(), "--".into(), "/dev/null".into(), path.into()]);
    } else {
        if staged {
            args.push("--cached".into());
        }
        args.extend(["--".into(), path.into()]);
    }
    // Shortened view: stop reading git's output a little past the size budget instead of
    // buffering a huge file. Full view: read up to a hard safety limit.
    let read_limit = if full { DIFF_FULL_MAX_BYTES } else { DIFF_MAX_BYTES + 256 * 1024 };
    let (o, read_limited) = match git.run_limited(&args, false, crate::LOCAL_TIMEOUT, Some(read_limit)) {
        Ok(x) => x,
        Err(e) => return fail_run(e),
    };
    if full && read_limited {
        return out(
            code::ERROR,
            false,
            "This diff is larger than 64 MB, so Lark can't show it. Use the Terminal (for example: git diff -- <file>).",
        );
    }
    // --no-index exits 1 when files differ.
    if !read_limited && o.code != 0 && !(untracked && o.code == 1) {
        return out(code::ERROR, false, format!("Git couldn't show this diff: {}", first_line(&o.stderr)));
    }
    let limit = if full { DIFF_FULL_LINES } else { DIFF_PREVIEW_LINES };
    let mut raw: &str = &o.stdout;
    if raw.ends_with('\u{FFFD}') {
        // The read limit fell inside a multi-byte character; drop the partial one.
        raw = raw.trim_end_matches('\u{FFFD}');
    }
    if read_limited {
        // The last line may be cut mid-way. A huge one-line file has no newline inside the
        // part we read, so keep what we have: the shortened view cuts that line anyway.
        if let Some(i) = raw.rfind('\n') {
            if raw.len() - i < DIFF_MAX_LINE_CHARS {
                raw = &raw[..i];
            }
        }
    }
    let mut d = parse_diff(raw, limit, full);
    if read_limited {
        d.truncated = true;
        d.read_limited = true;
    }
    let mut m = out("diff", true, if d.binary { "Binary file, no preview." } else { "" });
    m.insert("path".into(), json!(path));
    m.insert("staged".into(), json!(staged));
    m.insert("binary".into(), json!(d.binary));
    m.insert("truncated".into(), json!(d.truncated));
    m.insert("full".into(), json!(full));
    m.insert("shortenedLines".into(), json!(d.shortened_lines));
    m.insert("readLimited".into(), json!(d.read_limited));
    m.insert("totalLines".into(), json!(d.total_lines));
    m.insert("added".into(), json!(d.added));
    m.insert("removed".into(), json!(d.removed));
    m.insert(
        "lines".into(),
        Value::Array(
            d.lines
                .into_iter()
                .map(|l| {
                    let mut v = json!({"k": l.kind, "o": l.old, "n": l.new, "t": l.text});
                    if l.shortened {
                        v["s"] = json!(true);
                    }
                    v
                })
                .collect(),
        ),
    );
    m
}

pub fn stage(dir: &Path, paths: &[String], on: bool) -> Map<String, Value> {
    if paths.is_empty() || paths.iter().any(|p| !safe_rel(p)) {
        return out(code::BAD_REQUEST, false, "Pick files inside the project.");
    }
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let mut args: Vec<String> = if on {
        vec!["add".into(), "-A".into(), "--".into()]
    } else if has_head(&git) {
        vec!["restore".into(), "--staged".into(), "--".into()]
    } else {
        vec!["rm".into(), "--cached".into(), "-q".into(), "-r".into(), "--".into()]
    };
    args.extend(paths.iter().cloned());
    match git.run(&args, false, crate::LOCAL_TIMEOUT) {
        Ok(o) if o.code == 0 => out(if on { "staged" } else { "unstaged" }, true, ""),
        Ok(o) => out(code::ERROR, false, format!("Git couldn't {} that file: {}", if on { "stage" } else { "unstage" }, first_line(&o.stderr))),
        Err(e) => fail_run(e),
    }
}

pub fn commit(dir: &Path, message: &str, author_name: &str, author_email: &str) -> Map<String, Value> {
    let msg = message.trim();
    if msg.is_empty() {
        return out(code::BAD_REQUEST, false, "Write a short commit message describing your change.");
    }
    if msg.len() > 5000 {
        return out(code::BAD_REQUEST, false, "That commit message is too long.");
    }
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let staged = git.run(["diff", "--cached", "--quiet"], false, crate::LOCAL_TIMEOUT).map(|o| o.code).unwrap_or(1);
    if staged == 0 && has_head(&git) {
        return out(code::BAD_REQUEST, false, "Nothing is staged yet. Tick Stage on the files you want in this commit.");
    }
    let mut args: Vec<String> = Vec::new();
    // Only supply an identity when the user hasn't configured one.
    let configured = |k: &str| git.run(["config", "--get", k], false, crate::LOCAL_TIMEOUT).map(|o| o.code == 0 && !o.stdout.trim().is_empty()).unwrap_or(false);
    let clean = |s: &str| s.chars().filter(|c| !c.is_control() && *c != '<' && *c != '>').collect::<String>();
    if !configured("user.name") && !author_name.trim().is_empty() {
        args.extend(["-c".into(), format!("user.name={}", clean(author_name))]);
    }
    if !configured("user.email") && !author_email.trim().is_empty() {
        args.extend(["-c".into(), format!("user.email={}", clean(author_email))]);
    }
    args.extend(["commit".into(), "-q".into(), "-m".into(), msg.into()]);
    match git.run(&args, false, crate::LOCAL_TIMEOUT) {
        Ok(o) if o.code == 0 => {
            let sha = git.run(["rev-parse", "--short", "HEAD"], false, crate::LOCAL_TIMEOUT).map(|o| o.stdout.trim().to_owned()).unwrap_or_default();
            let mut m = out("committed", true, format!("Committed {sha}."));
            m.insert("sha".into(), json!(sha));
            m
        }
        Ok(o) => {
            let e = o.stderr.to_ascii_lowercase();
            if e.contains("tell me who you are") || e.contains("user.email") {
                out(code::ERROR, false, "Git doesn't know your name and email yet. Sign in with GitHub, or run git config --global user.name \"Your Name\" and git config --global user.email you@example.com in the Terminal.")
            } else {
                out(code::ERROR, false, format!("Git couldn't commit: {}", first_line(&o.stderr)))
            }
        }
        Err(e) => fail_run(e),
    }
}

pub fn branches(dir: &Path) -> Map<String, Value> {
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let fmt = "--format=%(refname)%00%(upstream:short)";
    let o = match git.run(["for-each-ref", fmt, "refs/heads", "refs/remotes"], false, crate::LOCAL_TIMEOUT) {
        Ok(o) => o,
        Err(e) => return fail_run(e),
    };
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for line in o.stdout.lines() {
        let mut it = line.split('\0');
        let r = it.next().unwrap_or("");
        let up = it.next().unwrap_or("");
        if let Some(n) = r.strip_prefix("refs/heads/") {
            local.push(json!({"name": n, "upstream": up}));
        } else if let Some(n) = r.strip_prefix("refs/remotes/") {
            if !n.ends_with("/HEAD") {
                remote.push(json!(n));
            }
        }
    }
    let mut m = out("branches", true, "");
    let cur = current_branch(&git);
    m.insert("current".into(), json!(cur.clone().unwrap_or_default()));
    m.insert("detached".into(), json!(cur.is_none()));
    m.insert("local".into(), Value::Array(local));
    m.insert("remote".into(), Value::Array(remote));
    m
}

/// Switch (or create) a branch. Refuses when tracked files have uncommitted changes.
pub fn switch(dir: &Path, name: &str, create: bool, from_remote: bool) -> Map<String, Value> {
    if let Some(p) = branch_name_problem(name) {
        return out(code::BAD_REQUEST, false, p);
    }
    let git = match repo(dir, None) {
        Ok(g) => g,
        Err(m) => return m,
    };
    let refname = if from_remote { format!("refs/remotes/{name}") } else { format!("refs/heads/{name}") };
    let ok_format = git.run(["check-ref-format", refname.as_str()], false, crate::LOCAL_TIMEOUT).map(|o| o.code == 0).unwrap_or(false);
    if !ok_format {
        return out(code::BAD_REQUEST, false, "Git doesn't allow that branch name. Use letters, numbers, dashes and slashes, like feature/login.");
    }
    let st = match git.run(["status", "--porcelain=v1", "-z", "--untracked-files=no"], false, crate::LOCAL_TIMEOUT) {
        Ok(o) => o,
        Err(e) => return fail_run(e),
    };
    let dirty: Vec<String> = parse_status_z(&st.stdout).into_iter().map(|c| c.path).collect();
    if !dirty.is_empty() && !create {
        let mut m = out(
            code::DIRTY,
            false,
            format!(
                "You have {} not committed yet. Commit them (or stash them in the Terminal) before switching branches so nothing is lost. Lark didn't switch.",
                crate::plural(dirty.len() as u64, "changed file")
            ),
        );
        m.insert("files".into(), listed(dirty));
        return m;
    }
    let exists = |r: &str| git.run(["rev-parse", "--verify", "-q", r], false, crate::LOCAL_TIMEOUT).map(|o| o.code == 0).unwrap_or(false);
    let args: Vec<String> = if create {
        if exists(&format!("refs/heads/{name}")) {
            return out(code::BAD_REQUEST, false, format!("A branch called {name} already exists. Pick it from Switch branch instead."));
        }
        vec!["switch".into(), "-c".into(), name.into()]
    } else if from_remote {
        if !exists(&refname) {
            return out(code::BAD_REQUEST, false, format!("The remote branch {name} wasn't found. Pull or fetch first."));
        }
        let short = name.split_once('/').map(|(_, b)| b).unwrap_or(name);
        if exists(&format!("refs/heads/{short}")) {
            vec!["switch".into(), short.into()]
        } else {
            vec!["switch".into(), "--track".into(), name.into()]
        }
    } else {
        if !exists(&refname) {
            return out(code::BAD_REQUEST, false, format!("There's no branch called {name}."));
        }
        vec!["switch".into(), name.into()]
    };
    match git.run(&args, false, crate::LOCAL_TIMEOUT) {
        Ok(o) if o.code == 0 => {
            let now = current_branch(&git).unwrap_or_default();
            let mut m = out("switched", true, if create { format!("Created and switched to {now}.") } else { format!("Switched to {now}.") });
            m.insert("branch".into(), json!(now));
            m
        }
        Ok(o) => {
            let e = o.stderr.to_ascii_lowercase();
            if e.contains("would be overwritten") {
                out(code::UNTRACKED_CONFLICT, false, "Switching would overwrite files that aren't committed. Lark didn't switch. Commit, move or delete those files first.")
            } else {
                out(code::ERROR, false, format!("Git couldn't switch branches: {}", first_line(&o.stderr)))
            }
        }
        Err(e) => fail_run(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_labels_new_deleted_renamed_untracked_and_staged() {
        let raw = "M  src/A.java\0 M b.txt\0?? new.txt\0D  gone.txt\0R  newname.txt\0oldname.txt\0UU both.txt\0A  added.java\0";
        let c = parse_status_z(raw);
        assert_eq!(c.len(), 7);
        assert_eq!((c[0].label, c[0].staged, c[0].unstaged), ("Modified", true, false));
        assert_eq!((c[1].label, c[1].staged, c[1].unstaged), ("Modified", false, true));
        assert_eq!((c[2].label, c[2].untracked), ("New", true));
        assert_eq!(c[3].label, "Deleted");
        assert_eq!((c[4].label, c[4].path.as_str(), c[4].orig_path.as_deref()), ("Renamed", "newname.txt", Some("oldname.txt")));
        assert_eq!((c[5].label, c[5].staged), ("Conflict", false));
        assert_eq!(c[6].label, "New");
    }

    #[test]
    fn diff_parser_tracks_line_numbers_and_counts() {
        let raw = "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@ class X\n keep\n-old\n+new\n+more\n end\n\\ No newline at end of file\n";
        let d = parse_unified_diff(raw, 100);
        assert!(!d.binary && !d.truncated);
        assert_eq!((d.added, d.removed), (2, 1));
        let kinds: Vec<_> = d.lines.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, ["hunk", "ctx", "del", "add", "add", "ctx", "meta"]);
        assert_eq!((d.lines[1].old, d.lines[1].new), (Some(1), Some(1)));
        assert_eq!((d.lines[2].old, d.lines[2].new), (Some(2), None));
        assert_eq!((d.lines[3].old, d.lines[3].new), (None, Some(2)));
        assert_eq!((d.lines[5].old, d.lines[5].new), (Some(3), Some(4)));
        // header lines like "--- a/x" are never shown as removals
        assert!(d.lines.iter().all(|l| l.text != "-- a/x"));
    }

    #[test]
    fn diff_parser_detects_binary_and_truncates_large_diffs() {
        let bin = "diff --git a/i.png b/i.png\nnew file mode 100644\nBinary files /dev/null and b/i.png differ\n";
        assert!(parse_unified_diff(bin, 10).binary);
        let mut big = String::from("@@ -0,0 +1,5000 @@\n");
        for i in 0..5000 {
            big.push_str(&format!("+line {i}\n"));
        }
        let d = parse_unified_diff(&big, 100);
        assert!(d.truncated);
        assert_eq!(d.lines.len(), 100);
        assert_eq!(d.total_lines, 5001);
        assert_eq!(d.added, 5000);
    }

    #[test]
    fn diff_parser_caps_single_huge_line() {
        let raw = format!("@@ -0,0 +1 @@\n+{}\n", "x".repeat(5_000_000));
        let d = parse_unified_diff(&raw, 1500);
        assert!(d.truncated);
        assert!(d.lines[1].text.len() < DIFF_MAX_LINE_CHARS + 64);
    }

    #[test]
    fn diff_parser_handles_multiple_hunks_and_crlf() {
        let raw = "@@ -1 +1 @@\r\n-a\r\n+b\r\n@@ -10,2 +10,2 @@\n x\n-y\n+z\n";
        let d = parse_unified_diff(raw, 100);
        assert_eq!(d.lines[1].text, "a");
        let second = d.lines.iter().position(|l| l.kind == "hunk" && l.text.starts_with("@@ -10")).unwrap();
        assert_eq!(d.lines[second + 1].old, Some(10));
    }

    #[test]
    fn friendly_branch_name_rules() {
        for good in ["feature/login", "fix-42", "Treyvon_dev", "v5.0.1"] {
            assert_eq!(branch_name_problem(good), None, "{good}");
        }
        for bad in ["", "has space", "-x", ".hidden", "a..b", "end/", "x.lock", "a:b", "a~1", "what?", "HEAD", "a//b", "a@{1}"] {
            assert!(branch_name_problem(bad).is_some(), "{bad}");
        }
    }

    #[test]
    fn rejects_paths_outside_project() {
        assert!(safe_rel("src/A.java"));
        assert!(!safe_rel("../etc/passwd"));
        assert!(!safe_rel("/etc/passwd"));
        assert!(!safe_rel("C:\\Windows"));
        assert!(!safe_rel("a/../../b"));
    }
}
