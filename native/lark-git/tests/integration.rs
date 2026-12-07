//! End-to-end checks against throwaway local repositories (a bare "GitHub" remote and clones).
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn git(dir: &Path, args: &[&str]) -> String {
    let o = Command::new("git").arg("-C").arg(dir).args(args).env("GIT_TERMINAL_PROMPT", "0").output().expect("git");
    assert!(o.status.success(), "git {:?} failed: {}", args, String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).trim().to_owned()
}

struct Fixture {
    root: PathBuf,
    bare: PathBuf,
}

impl Fixture {
    fn new(name: &str) -> Fixture {
        let root = std::env::temp_dir().join(format!("lark-git-it-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let bare = root.join("remote.git");
        git(&root, &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
        let seed = root.join("seed");
        git(&root, &["init", "-q", "-b", "main", seed.to_str().unwrap()]);
        identity(&seed);
        std::fs::write(seed.join("Main.java"), "class Main {}\n").unwrap();
        git(&seed, &["add", "."]);
        git(&seed, &["commit", "-q", "-m", "first"]);
        git(&seed, &["remote", "add", "origin", bare.to_str().unwrap()]);
        git(&seed, &["push", "-q", "-u", "origin", "main"]);
        Fixture { root, bare }
    }
    fn clone(&self, name: &str) -> PathBuf {
        let p = self.root.join(name);
        git(&self.root, &["clone", "-q", self.bare.to_str().unwrap(), p.to_str().unwrap()]);
        identity(&p);
        p
    }
    /// Another collaborator pushes a commit to the remote.
    fn push_upstream(&self, file: &str, body: &str) {
        let other = self.root.join(format!("other-{}", file.replace('/', "_")));
        if !other.exists() {
            git(&self.root, &["clone", "-q", self.bare.to_str().unwrap(), other.to_str().unwrap()]);
            identity(&other);
        }
        git(&other, &["pull", "-q", "--ff-only"]);
        std::fs::write(other.join(file), body).unwrap();
        git(&other, &["add", "."]);
        git(&other, &["commit", "-q", "-m", &format!("upstream {file}")]);
        git(&other, &["push", "-q"]);
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn identity(p: &Path) {
    git(p, &["config", "user.name", "Lark Test"]);
    git(p, &["config", "user.email", "lark@example.invalid"]);
    git(p, &["config", "commit.gpgsign", "false"]);
}

fn call(req: Value) -> Value {
    // Exercise the real binary and its JSON-lines protocol.
    let mut child = Command::new(env!("CARGO_BIN_EXE_lark-git"))
        .arg("once")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(child.stdin.take().unwrap(), "{req}").unwrap();
    let o = child.wait_with_output().unwrap();
    serde_json::from_slice(&o.stdout).expect("json reply")
}

fn pull(dir: &Path) -> Value {
    call(serde_json::json!({"id": 1, "op": "pull", "dir": dir}))
}

#[test]
fn clean_fast_forward_pull() {
    let f = Fixture::new("ff");
    let me = f.clone("me");
    assert_eq!(pull(&me)["code"], "up-to-date");
    f.push_upstream("Util.java", "class Util {}\n");
    let r = pull(&me);
    assert_eq!(r["code"], "updated", "{r}");
    assert_eq!(r["ok"], true);
    assert_eq!(r["commits"], 1);
    assert_eq!(r["files"][0], "Util.java");
    assert!(me.join("Util.java").is_file());
    // fast-forward only: no merge commit was created
    assert_eq!(git(&me, &["rev-list", "--merges", "--count", "HEAD"]), "0");
}

#[test]
fn diverged_history_is_refused_without_merge() {
    let f = Fixture::new("div");
    let me = f.clone("me");
    std::fs::write(me.join("Mine.java"), "class Mine {}\n").unwrap();
    git(&me, &["add", "."]);
    git(&me, &["commit", "-q", "-m", "mine"]);
    let before = git(&me, &["rev-parse", "HEAD"]);
    f.push_upstream("Theirs.java", "class Theirs {}\n");
    let r = pull(&me);
    assert_eq!(r["code"], "diverged", "{r}");
    assert_eq!(r["ok"], false);
    assert_eq!(r["ahead"], 1);
    assert_eq!(r["behind"], 1);
    assert!(r["message"].as_str().unwrap().contains("git pull --rebase"));
    assert_eq!(git(&me, &["rev-parse", "HEAD"]), before, "HEAD must not move");
    assert!(!me.join("Theirs.java").exists());
}

#[test]
fn ahead_only_reports_push() {
    let f = Fixture::new("ahead");
    let me = f.clone("me");
    std::fs::write(me.join("Mine.java"), "class Mine {}\n").unwrap();
    git(&me, &["add", "."]);
    git(&me, &["commit", "-q", "-m", "mine"]);
    let r = pull(&me);
    assert_eq!(r["code"], "ahead");
    assert_eq!(r["ahead"], 1);
}

#[test]
fn dirty_tree_is_never_overwritten() {
    let f = Fixture::new("dirty");
    let me = f.clone("me");
    f.push_upstream("Main.java", "class Main { int upstream; }\n");
    std::fs::write(me.join("Main.java"), "class Main { int mine; }\n").unwrap();
    let r = pull(&me);
    assert_eq!(r["code"], "dirty", "{r}");
    assert_eq!(r["files"][0], "Main.java");
    assert_eq!(std::fs::read_to_string(me.join("Main.java")).unwrap(), "class Main { int mine; }\n");
}

#[test]
fn untracked_file_in_the_way_is_reported() {
    let f = Fixture::new("untracked");
    let me = f.clone("me");
    f.push_upstream("Notes.txt", "from github\n");
    std::fs::write(me.join("Notes.txt"), "my local notes\n").unwrap();
    let r = pull(&me);
    assert_eq!(r["code"], "untracked-conflict", "{r}");
    assert_eq!(std::fs::read_to_string(me.join("Notes.txt")).unwrap(), "my local notes\n");
}

#[test]
fn no_remote_and_not_a_repo() {
    let f = Fixture::new("noremote");
    let lone = f.root.join("lone");
    git(&f.root, &["init", "-q", "-b", "main", lone.to_str().unwrap()]);
    identity(&lone);
    std::fs::write(lone.join("A.java"), "class A {}\n").unwrap();
    git(&lone, &["add", "."]);
    git(&lone, &["commit", "-q", "-m", "a"]);
    let r = pull(&lone);
    assert_eq!(r["code"], "no-remote", "{r}");
    let plain = f.root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    // GIT_CEILING_DIRECTORIES isn't inherited, but temp dirs are never inside a repo here.
    let r = pull(&plain);
    assert!(r["code"] == "not-repo", "{r}");
}

#[test]
fn network_error_is_classified() {
    let f = Fixture::new("net");
    let me = f.clone("me");
    git(&me, &["remote", "set-url", "origin", "https://lark-unreachable.invalid/a/b.git"]);
    let r = pull(&me);
    assert_eq!(r["code"], "network", "{r}");
}

#[test]
fn hooks_never_run_during_pull() {
    let f = Fixture::new("hooks");
    let me = f.clone("me");
    let marker = f.root.join("hook-ran");
    let hook = me.join(".git/hooks/post-merge");
    std::fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    f.push_upstream("B.java", "class B {}\n");
    assert_eq!(pull(&me)["code"], "updated");
    assert!(!marker.exists(), "post-merge hook must not execute");
}

#[test]
fn changes_diff_stage_commit_flow() {
    let f = Fixture::new("changes");
    let me = f.clone("me");
    let empty = call(serde_json::json!({"op": "changes", "dir": me}));
    assert_eq!(empty["files"].as_array().unwrap().len(), 0);
    assert_eq!(empty["message"], "No changes since your last commit.");
    std::fs::write(me.join("Main.java"), "class Main { int x; }\n").unwrap();
    std::fs::write(me.join("New.java"), "class New {}\n").unwrap();
    std::fs::write(me.join("logo.bin"), [0u8, 159, 146, 150, 0, 1, 2]).unwrap();
    git(&me, &["mv", "Main.java", "Renamed.java"]);
    let c = call(serde_json::json!({"op": "changes", "dir": me}));
    let files = c["files"].as_array().unwrap();
    let label = |p: &str| files.iter().find(|f| f["path"] == p).map(|f| f["label"].as_str().unwrap().to_owned());
    assert_eq!(label("Renamed.java").as_deref(), Some("Renamed"));
    assert_eq!(label("New.java").as_deref(), Some("New"));
    assert_eq!(label("logo.bin").as_deref(), Some("New"));
    let d = call(serde_json::json!({"op": "diff", "dir": me, "path": "New.java"}));
    assert_eq!(d["added"], 1);
    assert_eq!(d["lines"][1]["k"], "add");
    let b = call(serde_json::json!({"op": "diff", "dir": me, "path": "logo.bin"}));
    assert_eq!(b["binary"], true);
    assert_eq!(b["message"], "Binary file, no preview.");
    let s = call(serde_json::json!({"op": "stage", "dir": me, "paths": ["New.java"]}));
    assert_eq!(s["ok"], true);
    let c = call(serde_json::json!({"op": "changes", "dir": me}));
    assert!(c["files"].as_array().unwrap().iter().any(|f| f["path"] == "New.java" && f["staged"] == true));
    let u = call(serde_json::json!({"op": "unstage", "dir": me, "paths": ["New.java"]}));
    assert_eq!(u["ok"], true);
    call(serde_json::json!({"op": "stage", "dir": me, "paths": ["New.java"]}));
    let nomsg = call(serde_json::json!({"op": "commit", "dir": me, "message": "  "}));
    assert_eq!(nomsg["ok"], false);
    let done = call(serde_json::json!({"op": "commit", "dir": me, "message": "Add New"}));
    assert_eq!(done["ok"], true, "{done}");
    assert_eq!(git(&me, &["log", "-1", "--format=%s"]), "Add New");
    let deleted = std::fs::remove_file(me.join("Renamed.java"));
    assert!(deleted.is_ok());
    let c = call(serde_json::json!({"op": "changes", "dir": me}));
    assert!(c["files"].as_array().unwrap().iter().any(|f| f["label"] == "Deleted" || f["label"] == "Renamed"));
    let outside = call(serde_json::json!({"op": "diff", "dir": me, "path": "../remote.git/config"}));
    assert_eq!(outside["code"], "bad-request");
}

#[test]
fn large_diff_is_truncated_until_full_requested() {
    let f = Fixture::new("bigdiff");
    let me = f.clone("me");
    let body: String = (0..5000).map(|i| format!("line {i}\n")).collect();
    std::fs::write(me.join("big.txt"), body).unwrap();
    let d = call(serde_json::json!({"op": "diff", "dir": me, "path": "big.txt"}));
    assert_eq!(d["truncated"], true);
    assert!(d["lines"].as_array().unwrap().len() <= 1500);
    let full = call(serde_json::json!({"op": "diff", "dir": me, "path": "big.txt", "full": true}));
    assert_eq!(full["truncated"], false);
    assert_eq!(full["added"], 5000);
}

#[test]
fn branch_switch_create_and_dirty_guard() {
    let f = Fixture::new("branches");
    let me = f.clone("me");
    f.push_upstream("Remote.java", "class Remote {}\n");
    git(&me, &["fetch", "-q"]);
    // a remote-only branch
    let other = f.root.join("other-Remote.java");
    git(&other, &["switch", "-q", "-c", "feature/remote"]);
    git(&other, &["push", "-q", "-u", "origin", "feature/remote"]);
    git(&me, &["fetch", "-q"]);
    let b = call(serde_json::json!({"op": "branches", "dir": me}));
    assert_eq!(b["current"], "main");
    assert!(b["remote"].as_array().unwrap().iter().any(|r| r == "origin/feature/remote"));
    let bad = call(serde_json::json!({"op": "switch", "dir": me, "name": "bad name", "create": true}));
    assert_eq!(bad["ok"], false);
    assert!(bad["message"].as_str().unwrap().contains("spaces"));
    let made = call(serde_json::json!({"op": "switch", "dir": me, "name": "my-work", "create": true}));
    assert_eq!(made["branch"], "my-work", "{made}");
    let dup = call(serde_json::json!({"op": "switch", "dir": me, "name": "my-work", "create": true}));
    assert_eq!(dup["ok"], false);
    // dirty tracked file blocks switching and is left untouched
    std::fs::write(me.join("Main.java"), "class Main { int dirty; }\n").unwrap();
    let blocked = call(serde_json::json!({"op": "switch", "dir": me, "name": "main"}));
    assert_eq!(blocked["code"], "dirty", "{blocked}");
    assert_eq!(git(&me, &["branch", "--show-current"]), "my-work");
    assert_eq!(std::fs::read_to_string(me.join("Main.java")).unwrap(), "class Main { int dirty; }\n");
    git(&me, &["checkout", "--", "Main.java"]);
    let back = call(serde_json::json!({"op": "switch", "dir": me, "name": "main"}));
    assert_eq!(back["branch"], "main", "{back}");
    let tracked = call(serde_json::json!({"op": "switch", "dir": me, "name": "origin/feature/remote", "remote": true}));
    assert_eq!(tracked["branch"], "feature/remote", "{tracked}");
}

#[test]
fn rejected_login_is_classified_as_auth() {
    // A tiny HTTP server that answers every Git request with 401, like GitHub does for an
    // expired token on a private repository.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().take(8) {
            let Ok(mut s) = stream else { continue };
            let mut buf = [0u8; 4096];
            let _ = std::io::Read::read(&mut s, &mut buf);
            let _ = s.write_all(b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"GitHub\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        }
    });
    let f = Fixture::new("auth");
    let me = f.clone("me");
    git(&me, &["remote", "set-url", "origin", &format!("http://127.0.0.1:{port}/private.git")]);
    let r = call(serde_json::json!({"op": "pull", "dir": me, "token": "gho_expiredToken123"}));
    assert_eq!(r["code"], "auth", "{r}");
    // the token is never echoed back
    assert!(!r.to_string().contains("gho_expiredToken123"));
}

fn clone_req(parent: &Path, url: &str, branch: &str, target: &Path, extra: &str) -> Value {
    let req = format!(
        r#"{{"id":9,"op":"clone","dir":{},"url":{},"branch":{},"target":{}{}}}"#,
        serde_json::to_string(&parent.to_string_lossy()).unwrap(),
        serde_json::to_string(url).unwrap(),
        serde_json::to_string(branch).unwrap(),
        serde_json::to_string(&target.to_string_lossy()).unwrap(),
        extra
    );
    serde_json::from_str(&lark_git::handle_line(&req)).unwrap()
}

#[test]
fn clone_creates_a_real_repository_with_history_and_branch() {
    let f = Fixture::new("clone");
    std::env::set_var("LARK_GIT_TEST_LOCAL_REMOTES", "1");
    let target = f.root.join("projects").join("space-game");
    std::fs::create_dir_all(target.parent().unwrap()).unwrap();
    let r = clone_req(&f.root, f.bare.to_str().unwrap(), "main", &target, "");
    assert_eq!(r["code"], "cloned", "{r}");
    assert_eq!(r["git"], true);
    assert!(target.join(".git").is_dir(), "clone has a .git folder");
    assert!(target.join("Main.java").is_file());
    assert_eq!(git(&target, &["rev-parse", "--abbrev-ref", "HEAD"]), "main");
    // The Git panel works on the clone (this was "not a Git repository" before).
    let c: Value = serde_json::from_str(&lark_git::handle_line(&format!(
        r#"{{"op":"changes","dir":{}}}"#,
        serde_json::to_string(&target.to_string_lossy()).unwrap()
    )))
    .unwrap();
    assert_eq!(c["ok"], true, "{c}");
}

#[test]
fn clone_refuses_existing_folder_and_foreign_urls() {
    let f = Fixture::new("clone-exists");
    std::env::set_var("LARK_GIT_TEST_LOCAL_REMOTES", "1");
    let target = f.root.join("taken");
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("keep.txt"), "keep").unwrap();
    let r = clone_req(&f.root, f.bare.to_str().unwrap(), "", &target, "");
    assert_eq!(r["code"], "exists", "{r}");
    assert_eq!(r["message"], "A folder with this name already exists. Open it or pick a new name.");
    assert!(target.join("keep.txt").is_file(), "existing folder untouched");

    for bad in ["https://evil.example/a/b.git", "https://github.com/a/b/c", "https://x:y@github.com/a/b", "ext::sh -c evil", "-u"] {
        let t = f.root.join("bad");
        let r = clone_req(&f.root, bad, "", &t, "");
        assert_eq!(r["code"], "bad-request", "{bad}: {r}");
        assert!(!t.exists());
    }
}

#[test]
fn clone_token_never_lands_in_config_or_reply() {
    let f = Fixture::new("clone-token");
    std::env::set_var("LARK_GIT_TEST_LOCAL_REMOTES", "1");
    let target = f.root.join("with-token");
    let token = format!("ghu_{}", "Q".repeat(36));
    let r = clone_req(&f.root, f.bare.to_str().unwrap(), "", &target, &format!(r#","token":"{token}""#));
    assert_eq!(r["code"], "cloned", "{r}");
    assert!(!r.to_string().contains(&token));
    let cfg = std::fs::read_to_string(target.join(".git").join("config")).unwrap();
    assert!(!cfg.contains(&token), "token written to .git/config");
    assert!(!cfg.to_lowercase().contains("extraheader"), "auth header persisted");
}

#[test]
fn show_full_diff_returns_a_40mb_one_line_file_whole_and_shortened_view_stays_small() {
    let f = Fixture::new("oneline");
    let me = f.clone("me");
    let line = "x".repeat(40 * 1024 * 1024) + "END";
    std::fs::write(me.join("bundle.min.js"), format!("{line}\n")).unwrap();
    let short = call(serde_json::json!({"op": "diff", "dir": me, "path": "bundle.min.js"}));
    assert_eq!(short["truncated"], true);
    assert_eq!(short["full"], false);
    assert_eq!(short["shortenedLines"], 1);
    let short_len: usize = short["lines"].as_array().unwrap().iter().map(|l| l["t"].as_str().unwrap().len()).sum();
    assert!(short_len < 10_000, "shortened view is small: {short_len}");
    let started = std::time::Instant::now();
    let full = call(serde_json::json!({"op": "diff", "dir": me, "path": "bundle.min.js", "full": true}));
    assert_eq!(full["ok"], true, "{full}");
    assert_eq!(full["truncated"], false);
    assert_eq!(full["full"], true);
    let texts: Vec<&str> = full["lines"].as_array().unwrap().iter().map(|l| l["t"].as_str().unwrap()).collect();
    let joined = texts.concat();
    assert!(joined.ends_with("END"), "full diff includes the end of the long line");
    assert!(joined.len() >= 40 * 1024 * 1024, "full diff is the whole line: {}", joined.len());
    assert!(!joined.contains("line shortened"));
    eprintln!("full 40 MB one-line diff took {:?}", started.elapsed());
}
