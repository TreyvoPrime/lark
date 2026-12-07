//! Lark's Git helper.
//!
//! Java starts `lark-git` and exchanges one JSON object per line over stdin/stdout.
//! The helper owns every Git decision for Pull: it inspects the project, fetches with the
//! signed-in GitHub token (handed over on stdin, passed to Git only through environment
//! configuration — never argv, never `.git/config`), and only ever fast-forwards.
//! It never creates merge commits, never touches uncommitted work and never runs hooks.

use serde_json::{json, Map, Value};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

pub mod workspace;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_LISTED_FILES: usize = 200;
pub(crate) const NETWORK_TIMEOUT: Duration = Duration::from_secs(120);
pub(crate) const LOCAL_TIMEOUT: Duration = Duration::from_secs(30);

/// Outcome codes shared with the Java bridge and the UI.
pub mod code {
    pub const UPDATED: &str = "updated";
    pub const UP_TO_DATE: &str = "up-to-date";
    pub const AHEAD: &str = "ahead";
    pub const DIVERGED: &str = "diverged";
    pub const DIRTY: &str = "dirty";
    pub const UNTRACKED_CONFLICT: &str = "untracked-conflict";
    pub const NOT_REPO: &str = "not-repo";
    pub const NO_REMOTE: &str = "no-remote";
    pub const NO_REMOTE_BRANCH: &str = "no-remote-branch";
    pub const NO_COMMITS: &str = "no-commits";
    pub const DETACHED: &str = "detached";
    pub const BUSY: &str = "busy";
    pub const AUTH: &str = "auth";
    pub const NETWORK: &str = "network";
    pub const GIT_MISSING: &str = "git-missing";
    pub const GIT_TOO_OLD: &str = "git-too-old";
    pub const BAD_REQUEST: &str = "bad-request";
    pub const ERROR: &str = "error";
    pub const EXISTS: &str = "exists";
}

#[derive(Debug)]
pub struct Out {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug)]
pub enum RunError {
    Missing,
    Timeout,
    Io(String),
}

/// Stop a child process we started (the handle lives in the waiting thread, so signal by pid).
fn kill_pid(pid: u32) {
    #[cfg(unix)]
    let _ = Command::new("kill").args(["-9", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    #[cfg(not(unix))]
    let _ = Command::new("taskkill").args(["/F", "/PID", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// One Git invocation context. The token lives only in this struct and in the
/// environment of child `git` processes that talk to https://github.com/.
pub struct Git {
    dir: PathBuf,
    git_bin: PathBuf,
    token: Option<String>,
    hooks_dir: PathBuf,
}

static HOOK_SEQ: AtomicU64 = AtomicU64::new(0);

impl Git {
    pub fn new(dir: &Path, token: Option<String>) -> Git {
        let git_bin = std::env::var_os("LARK_GIT_BIN")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("git"));
        let hooks_dir = std::env::temp_dir().join(format!(
            "lark-git-nohooks-{}-{}",
            std::process::id(),
            HOOK_SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::create_dir_all(&hooks_dir);
        Git { dir: dir.to_path_buf(), git_bin, token: token.filter(|t| !t.is_empty()), hooks_dir }
    }

    /// Run git in the project. `auth` adds the GitHub Authorization header (only ever
    /// scoped to https://github.com/ by Git's own URL matching).
    pub fn run<I, S>(&self, args: I, auth: bool, timeout: Duration) -> Result<Out, RunError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        self.run_limited(args, auth, timeout, None).map(|(o, _)| o)
    }

    /// Like `run`, but keeps at most `stdout_limit` bytes of stdout. Once the limit is passed,
    /// git is stopped and the second value is true, so a huge diff isn't fully buffered.
    pub fn run_limited<I, S>(&self, args: I, auth: bool, timeout: Duration, stdout_limit: Option<usize>) -> Result<(Out, bool), RunError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        use std::io::Read;
        let mut cmd = Command::new(&self.git_bin);
        cmd.arg("--no-optional-locks").arg("--literal-pathspecs").arg("-C").arg(&self.dir);
        for a in args {
            cmd.arg(a);
        }
        // Never inherit GIT_DIR / GIT_WORK_TREE / GIT_CONFIG_* from Lark's environment.
        let inherited: Vec<_> = std::env::vars_os()
            .filter(|(k, _)| k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_"))
            .map(|(k, _)| k)
            .collect();
        for k in inherited {
            cmd.env_remove(k);
        }
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "Never")
            .env("LC_ALL", "C")
            .env("LANGUAGE", "C");
        let mut config: Vec<(String, String)> = vec![
            // Pulled or local hooks never run: a pull must not execute repository code.
            ("core.hooksPath".into(), self.hooks_dir.to_string_lossy().into_owned()),
            ("core.fsmonitor".into(), "false".into()),
            // Reset credential helpers: no OS credential popups, and the token is never stored.
            ("credential.helper".into(), String::new()),
            ("advice.detachedHead".into(), "false".into()),
        ];
        if auth {
            if let Some(token) = &self.token {
                let basic = base64(format!("x-access-token:{token}").as_bytes());
                config.push((
                    "http.https://github.com/.extraheader".into(),
                    format!("Authorization: Basic {basic}"),
                ));
            }
        }
        cmd.env("GIT_CONFIG_COUNT", config.len().to_string());
        for (i, (k, v)) in config.iter().enumerate() {
            cmd.env(format!("GIT_CONFIG_KEY_{i}"), k);
            cmd.env(format!("GIT_CONFIG_VALUE_{i}"), v);
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(RunError::Missing),
            Err(e) => return Err(RunError::Io(e.to_string())),
        };
        let mut so = child.stdout.take().expect("stdout");
        let mut se = child.stderr.take().expect("stderr");
        let pid = child.id();
        let over_limit = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let over_limit_reader = over_limit.clone();
        let t1 = thread::spawn(move || {
            let mut b = Vec::new();
            match stdout_limit {
                None => {
                    let _ = so.read_to_end(&mut b);
                }
                Some(limit) => {
                    let mut buf = [0u8; 64 * 1024];
                    loop {
                        match so.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                b.extend_from_slice(&buf[..n]);
                                if b.len() > limit {
                                    over_limit_reader.store(true, Ordering::SeqCst);
                                    kill_pid(pid);
                                    // Stop here: don't keep buffering the rest of a huge output.
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            b
        });
        let t2 = thread::spawn(move || {
            let mut b = Vec::new();
            let _ = se.read_to_end(&mut b);
            b
        });
        let start = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break s,
                Ok(None) => {
                    if start.elapsed() > timeout {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(RunError::Timeout);
                    }
                    thread::sleep(Duration::from_millis(15));
                }
                Err(e) => return Err(RunError::Io(e.to_string())),
            }
        };
        let raw_stdout = t1.join().unwrap_or_default();
        let stdout = String::from_utf8_lossy(&raw_stdout).into_owned();
        let stderr = self.redact(&String::from_utf8_lossy(&t2.join().unwrap_or_default()));
        let limited = over_limit.load(Ordering::SeqCst);
        Ok((Out { code: status.code().unwrap_or(-1), stdout, stderr }, limited))
    }

    fn local<I, S>(&self, args: I) -> Result<Out, RunError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        self.run(args, false, LOCAL_TIMEOUT)
    }

    fn redact(&self, s: &str) -> String {
        match &self.token {
            Some(t) if !t.is_empty() => s.replace(t.as_str(), "***"),
            _ => s.to_owned(),
        }
    }
}

impl Drop for Git {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.hooks_dir);
    }
}

pub fn base64(input: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Tokens are opaque GitHub strings; anything else (spaces, newlines) is refused so it
/// can never inject an extra HTTP header.
pub fn token_is_safe(t: &str) -> bool {
    !t.is_empty() && t.len() <= 512 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

/// Only plain https://github.com/ remotes ever receive the token.
pub fn is_github_https(url: &str) -> bool {
    let u = url.trim();
    u.len() > "https://github.com/".len()
        && u[..19].eq_ignore_ascii_case("https://github.com/")
        && !u.contains(char::is_whitespace)
}

/// Parse `git version 2.43.0` (also `2.39.3 (Apple Git-146)` / `2.45.1.windows.1`).
pub fn parse_git_version(s: &str) -> Option<(u32, u32)> {
    let v = s.trim().strip_prefix("git version ")?;
    let mut it = v.split(|c: char| c == '.' || c == ' ');
    let major = it.next()?.parse().ok()?;
    let minor = it.next()?.parse().ok()?;
    Some((major, minor))
}

#[derive(Debug, PartialEq, Eq)]
pub enum FetchProblem {
    Auth,
    Network,
    MissingBranch,
    Other,
}

pub fn classify_fetch_error(stderr: &str) -> FetchProblem {
    let s = stderr.to_ascii_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|n| s.contains(n));
    if any(&["couldn't find remote ref", "could not find remote ref"]) {
        return FetchProblem::MissingBranch;
    }
    if any(&[
        "authentication failed",
        "could not read username",
        "could not read password",
        "invalid username or password",
        "returned error: 401",
        "returned error: 403",
        "permission denied (publickey)",
        "repository not found",
        "terminal prompts disabled",
        "bad credentials",
        "write access to repository not granted",
    ]) {
        return FetchProblem::Auth;
    }
    if any(&[
        "could not resolve host",
        "failed to connect",
        "connection timed out",
        "connection refused",
        "network is unreachable",
        "operation timed out",
        "timed out after",
        "unable to access",
        "ssl",
        "tls",
        "early eof",
        "remote end hung up",
        "could not resolve proxy",
        "no route to host",
        "temporary failure in name resolution",
    ]) {
        return FetchProblem::Network;
    }
    FetchProblem::Other
}

pub(crate) fn out(code_: &str, ok: bool, message: impl Into<String>) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("ok".into(), Value::Bool(ok));
    m.insert("code".into(), Value::String(code_.into()));
    m.insert("message".into(), Value::String(message.into()));
    m
}

pub(crate) fn fail_run(e: RunError) -> Map<String, Value> {
    match e {
        RunError::Missing => out(
            code::GIT_MISSING,
            false,
            "Git isn't installed (or isn't on PATH), so Lark can't pull. Install Git from https://git-scm.com/downloads and restart Lark.",
        ),
        RunError::Timeout => out(code::NETWORK, false, "Git took too long to answer. Check your internet connection and try Pull again."),
        RunError::Io(m) => out(code::ERROR, false, format!("Lark couldn't start Git: {m}")),
    }
}

fn lines_z(s: &str) -> Vec<String> {
    s.split('\0').filter(|p| !p.is_empty()).map(str::to_owned).collect()
}

pub(crate) fn listed(files: Vec<String>) -> Value {
    Value::Array(files.into_iter().take(MAX_LISTED_FILES).map(Value::String).collect())
}

pub(crate) fn plural(n: u64, word: &str) -> String {
    if n == 1 { format!("1 {word}") } else { format!("{n} {word}s") }
}

/// Facts about the project's branch and upstream, gathered without any network access.
#[derive(Debug, Default)]
pub struct RepoInfo {
    pub branch: String,
    pub remote: String,
    pub remote_url: String,
    pub merge_ref: String,
    pub dirty: Vec<String>,
}

fn same_dir(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// Inspect the project. Err holds a finished response for anything that blocks a pull.
pub fn inspect(git: &Git) -> Result<RepoInfo, Map<String, Value>> {
    inspect_repo_root(git)?;
    let git_dir = git.local(["rev-parse", "--absolute-git-dir"]).map_err(fail_run)?;
    let gd = PathBuf::from(git_dir.stdout.trim());
    for busy in ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD"] {
        if gd.join(busy).exists() {
            return Err(out(
                code::BUSY,
                false,
                "A merge or rebase is already in progress in this project. Finish or abort it in the Terminal (git merge --abort / git rebase --abort) before pulling.",
            ));
        }
    }
    inspect_branch(git)
}

/// Git version + "this folder is its own repository" checks shared by every operation.
pub(crate) fn inspect_repo_root(git: &Git) -> Result<(), Map<String, Value>> {
    let ver = git.local(["version"]).map_err(fail_run)?;
    match parse_git_version(&ver.stdout) {
        // GIT_CONFIG_COUNT (how hooks are disabled and the token is passed) needs Git 2.31+.
        Some((maj, min)) if (maj, min) >= (2, 31) => {}
        _ => {
            return Err(out(
                code::GIT_TOO_OLD,
                false,
                format!(
                    "Lark needs Git 2.31 or newer for its Git tools (found \"{}\"). Update Git from https://git-scm.com/downloads.",
                    ver.stdout.trim()
                ),
            ))
        }
    }
    if !git.dir.is_dir() {
        return Err(out(code::NOT_REPO, false, "The project folder doesn't exist anymore."));
    }
    let top = git.local(["rev-parse", "--show-toplevel"]).map_err(fail_run)?;
    if top.code != 0 {
        return Err(out(
            code::NOT_REPO,
            false,
            "This project isn't a Git repository yet, so there's nothing to pull and no changes to list. Push it to GitHub once to set one up, or use Home › Clone Repository… to clone one.",
        ));
    }
    let top_path = PathBuf::from(top.stdout.trim());
    if !same_dir(&top_path, &git.dir) {
        return Err(out(
            code::NOT_REPO,
            false,
            format!(
                "This project lives inside another Git repository ({}). Lark's Git tools only work on projects that are their own repository; use a terminal in that folder instead.",
                top_path.display()
            ),
        ));
    }
    Ok(())
}

fn inspect_branch(git: &Git) -> Result<RepoInfo, Map<String, Value>> {
    let head = git.local(["symbolic-ref", "-q", "--short", "HEAD"]).map_err(fail_run)?;
    if head.code != 0 {
        return Err(out(
            code::DETACHED,
            false,
            "This project isn't on a branch right now (detached HEAD). Switch to a branch in the Terminal (for example: git switch main) and try again.",
        ));
    }
    let branch = head.stdout.trim().to_owned();
    let cfg = |key: String| -> Result<String, Map<String, Value>> {
        let o = git.local(["config", "--get", key.as_str()]).map_err(fail_run)?;
        Ok(if o.code == 0 { o.stdout.trim().to_owned() } else { String::new() })
    };
    let mut remote = cfg(format!("branch.{branch}.remote"))?;
    let mut merge_ref = cfg(format!("branch.{branch}.merge"))?;
    if remote.is_empty() || remote == "." {
        let remotes = git.local(["remote"]).map_err(fail_run)?;
        let names: Vec<&str> = remotes.stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        remote = if names.contains(&"origin") {
            "origin".into()
        } else if names.len() == 1 {
            names[0].to_owned()
        } else if names.is_empty() {
            return Err(out(
                code::NO_REMOTE,
                false,
                "This project has no GitHub remote set, so Lark doesn't know where to pull from. Push it to a GitHub repository once (that sets the remote), or run: git remote add origin https://github.com/OWNER/REPO.git",
            ));
        } else {
            return Err(out(
                code::NO_REMOTE,
                false,
                format!("This branch doesn't track a remote and the project has several ({}). Set one in the Terminal: git branch --set-upstream-to=<remote>/{branch}", names.join(", ")),
            ));
        };
        merge_ref = String::new();
    }
    if merge_ref.is_empty() {
        merge_ref = format!("refs/heads/{branch}");
    }
    if !merge_ref.starts_with("refs/heads/") || merge_ref.contains("..") || merge_ref.contains(char::is_whitespace) {
        return Err(out(code::ERROR, false, format!("The upstream branch name \"{merge_ref}\" isn't supported by Lark's Pull.")));
    }
    let remote_url = cfg(format!("remote.{remote}.url"))?;
    if remote_url.is_empty() {
        return Err(out(
            code::NO_REMOTE,
            false,
            format!("The remote \"{remote}\" has no URL. Push the project to GitHub again or fix it with: git remote set-url {remote} https://github.com/OWNER/REPO.git"),
        ));
    }
    let st = git.local(["status", "--porcelain=v1", "-z", "--untracked-files=no"]).map_err(fail_run)?;
    if st.code != 0 {
        return Err(out(code::ERROR, false, format!("Git couldn't read the project status: {}", first_line(&st.stderr))));
    }
    // Reuse the -z parser so a rename ("R  new\0old\0") counts once and the old name isn't mangled.
    let dirty = workspace::parse_status_z(&st.stdout).into_iter().map(|c| c.path).collect();
    Ok(RepoInfo { branch, remote, remote_url, merge_ref, dirty })
}

pub(crate) fn first_line(s: &str) -> String {
    s.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("unknown error")
        .trim_start_matches("fatal: ")
        .trim_start_matches("error: ")
        .chars()
        .take(300)
        .collect()
}

fn base_fields(m: &mut Map<String, Value>, info: &RepoInfo) {
    m.insert("branch".into(), json!(info.branch));
    m.insert("remote".into(), json!(info.remote));
    m.insert("upstream".into(), json!(format!("{}/{}", info.remote, info.merge_ref.trim_start_matches("refs/heads/"))));
    m.insert("github".into(), json!(is_github_https(&info.remote_url)));
}

/// Read-only summary for the UI (no network).
pub fn status(dir: &Path) -> Map<String, Value> {
    let git = Git::new(dir, None);
    match inspect(&git) {
        Err(m) => m,
        Ok(info) => {
            let mut m = out("ready", true, "");
            base_fields(&mut m, &info);
            m.insert("dirty".into(), listed(info.dirty));
            m
        }
    }
}

/// Fetch from the upstream and fast-forward if — and only if — that is safe.
pub fn pull(dir: &Path, token: Option<String>) -> Map<String, Value> {
    if let Some(t) = &token {
        if !t.is_empty() && !token_is_safe(t) {
            return out(code::BAD_REQUEST, false, "The GitHub sign-in token looks malformed. Sign in with GitHub again.");
        }
    }
    let git = Git::new(dir, token);
    let info = match inspect(&git) {
        Ok(i) => i,
        Err(m) => return m,
    };
    if !info.dirty.is_empty() {
        let n = info.dirty.len() as u64;
        let mut m = out(
            code::DIRTY,
            false,
            format!(
                "You have {} not committed yet. Lark won't pull over uncommitted work. Push (to commit and publish) or commit/stash it in the Terminal, then pull again.",
                plural(n, "changed file")
            ),
        );
        base_fields(&mut m, &info);
        m.insert("files".into(), listed(info.dirty));
        return m;
    }
    let send_token = git.token.is_some() && is_github_https(&info.remote_url);
    let fetch = match git.run(
        ["fetch", "--no-tags", "--no-recurse-submodules", "--quiet", info.remote.as_str(), info.merge_ref.as_str()],
        send_token,
        NETWORK_TIMEOUT,
    ) {
        Ok(o) => o,
        Err(e) => return fail_run(e),
    };
    if fetch.code != 0 {
        let short = first_line(&fetch.stderr);
        let mut m = match classify_fetch_error(&fetch.stderr) {
            FetchProblem::Auth => {
                let mut m = out(
                    code::AUTH,
                    false,
                    if send_token {
                        "GitHub didn't accept your sign-in for this repository — it may have expired or lost access. Click Sign in with GitHub to reconnect, then pull again.".to_owned()
                    } else if is_github_https(&info.remote_url) {
                        "GitHub needs you to sign in to pull this repository. Click Sign in with GitHub, then pull again.".to_owned()
                    } else {
                        format!("The remote refused access ({short}). Check your Git credentials for {} and try again.", info.remote_url)
                    },
                );
                m.insert("signIn".into(), json!(is_github_https(&info.remote_url)));
                m
            }
            FetchProblem::Network => out(
                code::NETWORK,
                false,
                format!("Lark couldn't reach GitHub ({short}). Check your internet connection and try again."),
            ),
            FetchProblem::MissingBranch => out(
                code::NO_REMOTE_BRANCH,
                false,
                format!(
                    "The branch {} doesn't exist on {} yet. Push first to publish it.",
                    info.merge_ref.trim_start_matches("refs/heads/"),
                    info.remote
                ),
            ),
            FetchProblem::Other => out(code::ERROR, false, format!("Git couldn't fetch from {}: {short}", info.remote)),
        };
        base_fields(&mut m, &info);
        return m;
    }
    let rev = |r: &str| -> Option<String> {
        let o = git.local(["rev-parse", "--verify", "-q", r]).ok()?;
        if o.code == 0 { Some(o.stdout.trim().to_owned()) } else { None }
    };
    let Some(theirs) = rev("FETCH_HEAD^{commit}") else {
        return out(code::ERROR, false, "Git fetched, but didn't report the remote commit.");
    };
    let Some(ours) = rev("HEAD^{commit}") else {
        let mut m = out(
            code::NO_COMMITS,
            false,
            "This project has no commits yet, so there's nothing to fast-forward. Push it first, or use Home › Clone Repository… to clone it again into a new folder.",
        );
        base_fields(&mut m, &info);
        return m;
    };
    let mut m;
    if ours == theirs {
        m = out(code::UP_TO_DATE, true, format!("Already up to date with {}.", info.remote));
    } else if is_ancestor(&git, &ours, &theirs) {
        let count = rev_count(&git, &format!("{ours}..{theirs}"));
        let files = git
            .local(["diff", "--name-only", "-z", "--no-renames", ours.as_str(), theirs.as_str()])
            .map(|o| lines_z(&o.stdout))
            .unwrap_or_default();
        let merged = match git.local(["merge", "--ff-only", "--no-stat", "--no-edit", "-q", theirs.as_str()]) {
            Ok(o) => o,
            Err(e) => return fail_run(e),
        };
        if merged.code != 0 {
            let err = merged.stderr.to_ascii_lowercase();
            m = if err.contains("untracked working tree files would be overwritten") {
                let mut x = out(
                    code::UNTRACKED_CONFLICT,
                    false,
                    "Some files that aren't tracked by Git would be overwritten by the pull. Lark left everything unchanged. Move or delete those files (or add and commit them), then pull again.",
                );
                x.insert("files".into(), listed(overwritten_files(&merged.stderr)));
                x
            } else if err.contains("local changes") && err.contains("overwritten") {
                out(code::DIRTY, false, "Your local changes would be overwritten by the pull. Commit or stash them first. Nothing was changed.")
            } else {
                out(code::ERROR, false, format!("Git couldn't fast-forward: {}", first_line(&merged.stderr)))
            };
            base_fields(&mut m, &info);
            return m;
        }
        m = out(
            code::UPDATED,
            true,
            format!("Pulled {} from {} ({} updated).", plural(count, "commit"), info.remote, plural(files.len() as u64, "file")),
        );
        m.insert("commits".into(), json!(count));
        m.insert("files".into(), listed(files));
    } else if is_ancestor(&git, &theirs, &ours) {
        let ahead = rev_count(&git, &format!("{theirs}..{ours}"));
        m = out(
            code::AHEAD,
            true,
            format!("Nothing new on {}. You're {} ahead — push to publish them.", info.remote, plural(ahead, "commit")),
        );
        m.insert("ahead".into(), json!(ahead));
    } else {
        let ahead = rev_count(&git, &format!("{theirs}..{ours}"));
        let behind = rev_count(&git, &format!("{ours}..{theirs}"));
        m = out(
            code::DIVERGED,
            false,
            format!(
                "Your branch and {} both have new commits (you're {} ahead and {} behind), so a fast-forward isn't possible. Lark didn't change anything and won't make a surprise merge commit. To combine them, open the Terminal and run \"git pull --rebase\" (replays your commits on top) or \"git pull --no-rebase\" (creates a merge commit), then resolve any conflicts.",
                info.remote,
                plural(ahead, "commit"),
                plural(behind, "commit")
            ),
        );
        m.insert("ahead".into(), json!(ahead));
        m.insert("behind".into(), json!(behind));
    }
    m.insert("from".into(), json!(ours));
    m.insert("to".into(), json!(theirs));
    base_fields(&mut m, &info);
    m
}

fn is_ancestor(git: &Git, a: &str, b: &str) -> bool {
    git.local(["merge-base", "--is-ancestor", a, b]).map(|o| o.code == 0).unwrap_or(false)
}

fn rev_count(git: &Git, range: &str) -> u64 {
    git.local(["rev-list", "--count", range]).ok().and_then(|o| o.stdout.trim().parse().ok()).unwrap_or(0)
}

fn overwritten_files(stderr: &str) -> Vec<String> {
    stderr
        .lines()
        .filter(|l| l.starts_with('\t'))
        .map(|l| l.trim().to_owned())
        .collect()
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn bool_of(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}


/// True for a plain https://github.com/<owner>/<repo>[.git] URL (no credentials, no query).
pub fn is_github_clone_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://github.com/") else { return false };
    if rest.contains('@') || rest.contains('?') || rest.contains('#') || rest.contains("..") {
        return false;
    }
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let parts: Vec<&str> = rest.split('/').collect();
    parts.len() == 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && p.len() <= 100
                && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
}

fn is_test_local_remote(url: &str) -> bool {
    std::env::var("LARK_GIT_TEST_LOCAL_REMOTES").as_deref() == Ok("1")
        && (Path::new(url).is_absolute() || url.starts_with("file://"))
}

fn remove_partial(target: &Path) {
    if target.is_dir() {
        let _ = std::fs::remove_dir_all(target);
    }
}

/// Clone `url` into `target` (which must not exist). The GitHub token travels only in the
/// environment-scoped `http.https://github.com/.extraheader` config of the git child.
pub fn clone_repo(parent: &Path, url: &str, branch: &str, target: &Path, token: Option<String>) -> Map<String, Value> {
    let local_ok = is_test_local_remote(url);
    if !is_github_clone_url(url) && !local_ok {
        return out(code::BAD_REQUEST, false, "Lark only clones repositories from https://github.com/.");
    }
    if !target.is_absolute() {
        return out(code::BAD_REQUEST, false, "The clone folder must be an absolute path.");
    }
    if target.exists() {
        let mut m = out(code::EXISTS, false, "A folder with this name already exists. Open it or pick a new name.");
        m.insert("exists".into(), json!(true));
        return m;
    }
    if !branch.is_empty() && workspace::branch_name_problem(branch).is_some() {
        return out(code::BAD_REQUEST, false, "That branch name isn't valid.");
    }
    let git = Git::new(parent, token);
    if let Err(e) = inspect_repo_root_version(&git) {
        return e;
    }
    let mut args: Vec<String> = vec!["clone".into(), "--no-recurse-submodules".into()];
    if !branch.is_empty() {
        args.push("--branch".into());
        args.push(branch.into());
    }
    args.push("--".into());
    args.push(url.into());
    args.push(target.to_string_lossy().into_owned());
    let o = match git.run(&args, is_github_https(url), NETWORK_TIMEOUT) {
        Ok(o) => o,
        Err(e) => {
            remove_partial(target);
            return fail_run(e);
        }
    };
    if o.code != 0 {
        remove_partial(target);
        return match classify_fetch_error(&o.stderr) {
            FetchProblem::MissingBranch => out(code::NO_REMOTE_BRANCH, false, "GitHub doesn't have that branch in this repository."),
            FetchProblem::Auth => {
                let mut m = out(code::AUTH, false, "GitHub didn't accept your sign-in for this repository. Sign in again, or check that you can see the repository.");
                m.insert("signIn".into(), json!(true));
                m
            }
            FetchProblem::Network => out(code::NETWORK, false, "Lark couldn't reach GitHub. Check your internet connection and try again."),
            FetchProblem::Other => out(code::ERROR, false, format!("Git couldn't clone this repository: {}", first_line(&o.stderr))),
        };
    }
    let files = count_files(target);
    let mut m = out("cloned", true, "Cloned.");
    m.insert("files".into(), json!(files));
    m.insert("git".into(), json!(true));
    m
}

fn count_files(root: &Path) -> usize {
    fn walk(dir: &Path, n: &mut usize) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.file_name().map(|f| f == ".git").unwrap_or(false) {
                continue;
            }
            if p.is_dir() {
                walk(&p, n);
            } else {
                *n += 1;
            }
        }
    }
    let mut n = 0;
    walk(root, &mut n);
    n
}

/// Git availability/version check without requiring a repository.
fn inspect_repo_root_version(git: &Git) -> Result<(), Map<String, Value>> {
    let ver = git.local(["version"]).map_err(fail_run)?;
    match parse_git_version(&ver.stdout) {
        Some((maj, min)) if (maj, min) >= (2, 31) => Ok(()),
        _ => Err(out(
            code::GIT_TOO_OLD,
            false,
            format!(
                "Lark needs Git 2.31 or newer for its Git tools (found \"{}\"). Update Git from https://git-scm.com/downloads.",
                ver.stdout.trim()
            ),
        )),
    }
}

/// Handle one JSON request line and return one JSON response line (no trailing newline).
pub fn handle_line(line: &str) -> String {
    let req: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return Value::Object(out(code::BAD_REQUEST, false, "Malformed request.")).to_string(),
    };
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let op = req.get("op").and_then(Value::as_str).unwrap_or("");
    let dir = req.get("dir").and_then(Value::as_str).map(PathBuf::from);
    let token = req.get("token").and_then(Value::as_str).map(str::to_owned);
    let mut res = match (op, dir) {
        ("version", _) => {
            let mut m = out("version", true, "");
            m.insert("version".into(), json!(VERSION));
            m
        }
        ("clone", Some(d)) => clone_repo(
            &d,
            str_of(&req, "url"),
            str_of(&req, "branch"),
            Path::new(str_of(&req, "target")),
            token,
        ),
        ("status", Some(d)) => status(&d),
        ("pull", Some(d)) => pull(&d, token),
        ("changes", Some(d)) => workspace::changes(&d),
        ("diff", Some(d)) => workspace::diff(&d, str_of(&req, "path"), bool_of(&req, "staged"), bool_of(&req, "full")),
        ("stage", Some(d)) | ("unstage", Some(d)) => {
            let paths: Vec<String> = req
                .get("paths")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default();
            workspace::stage(&d, &paths, op == "stage")
        }
        ("commit", Some(d)) => workspace::commit(&d, str_of(&req, "message"), str_of(&req, "authorName"), str_of(&req, "authorEmail")),
        ("branches", Some(d)) => workspace::branches(&d),
        ("switch", Some(d)) => workspace::switch(&d, str_of(&req, "name"), bool_of(&req, "create"), bool_of(&req, "remote")),
        _ => out(code::BAD_REQUEST, false, "Unknown request."),
    };
    res.insert("id".into(), id);
    res.insert("engine".into(), json!("lark-git"));
    Value::Object(res).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_rfc4648() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"x-access-token:abc"), "eC1hY2Nlc3MtdG9rZW46YWJj");
    }

    #[test]
    fn token_must_be_header_safe() {
        assert!(token_is_safe("gho_ABCdef123"));
        assert!(token_is_safe("github_pat_11AA.bb-cc"));
        assert!(!token_is_safe(""));
        assert!(!token_is_safe("abc\r\nX-Evil: 1"));
        assert!(!token_is_safe("has space"));
    }

    #[test]
    fn only_github_https_gets_token() {
        assert!(is_github_https("https://github.com/TreyvoPrime/lark.git"));
        assert!(is_github_https("HTTPS://GitHub.com/a/b"));
        assert!(!is_github_https("https://github.com.evil.example/a/b"));
        assert!(!is_github_https("https://user@github.com/a/b"));
        assert!(!is_github_https("git@github.com:a/b.git"));
        assert!(!is_github_https("http://github.com/a/b"));
        assert!(!is_github_https("https://gitlab.com/a/b"));
        assert!(!is_github_https("https://github.com/"));
    }

    #[test]
    fn parses_git_versions() {
        assert_eq!(parse_git_version("git version 2.43.0\n"), Some((2, 43)));
        assert_eq!(parse_git_version("git version 2.39.3 (Apple Git-146)"), Some((2, 39)));
        assert_eq!(parse_git_version("git version 2.45.1.windows.1"), Some((2, 45)));
        assert_eq!(parse_git_version("nonsense"), None);
    }

    #[test]
    fn classifies_fetch_failures() {
        use FetchProblem::*;
        assert_eq!(classify_fetch_error("remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/a/b.git/'"), Auth);
        assert_eq!(classify_fetch_error("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), Auth);
        assert_eq!(classify_fetch_error("remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found"), Auth);
        assert_eq!(classify_fetch_error("fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com"), Network);
        assert_eq!(classify_fetch_error("fatal: unable to access 'x': Failed to connect to github.com port 443"), Network);
        assert_eq!(classify_fetch_error("fatal: couldn't find remote ref refs/heads/nope"), MissingBranch);
        assert_eq!(classify_fetch_error("fatal: something odd"), Other);
    }

    #[test]
    fn redacts_token_from_git_output() {
        let g = Git::new(Path::new("."), Some("gho_secret123".into()));
        assert_eq!(g.redact("oops gho_secret123 leaked"), "oops *** leaked");
    }

    #[test]
    fn malformed_and_unknown_requests_are_answered() {
        let r: Value = serde_json::from_str(&handle_line("not json")).unwrap();
        assert_eq!(r["code"], "bad-request");
        let r: Value = serde_json::from_str(&handle_line(r#"{"id":7,"op":"version"}"#)).unwrap();
        assert_eq!(r["id"], 7);
        assert_eq!(r["version"], VERSION);
        let r: Value = serde_json::from_str(&handle_line(r#"{"id":8,"op":"rm -rf"}"#)).unwrap();
        assert_eq!(r["ok"], false);
    }

    #[test]
    fn rejects_header_injection_tokens_before_running_git() {
        let r = pull(Path::new("."), Some("bad\ntoken".into()));
        assert_eq!(r["code"], "bad-request");
    }

    #[test]
    fn clone_url_must_be_plain_github_https() {
        assert!(is_github_clone_url("https://github.com/TreyvoPrime/lark.git"));
        assert!(is_github_clone_url("https://github.com/TreyvoPrime/lark"));
        for bad in ["http://github.com/a/b", "https://github.com.evil/a/b", "https://evil/github.com/a/b",
                    "https://u:p@github.com/a/b", "https://github.com/a", "https://github.com/a/b/c",
                    "https://github.com/a/../b", "git@github.com:a/b.git", "file:///tmp/x", "--upload-pack=x"] {
            assert!(!is_github_clone_url(bad), "{bad}");
        }
    }
}
