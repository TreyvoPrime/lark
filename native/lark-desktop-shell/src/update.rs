//! 5.0.3: finishing in-app updates.
//!
//! The Java updater downloads a release and stages files it can't replace while Lark runs as
//! `<file>.pending`. Before 5.0.3 this shell tried a single `rename` at the instant it started,
//! while the previous Java backend usually still held `app/lark.jar`, ignored the error, and
//! never tried again. It also never looked at the top-level `Lark Desktop.exe.pending`. So
//! installs stayed on the old version with the new files sitting right beside them.
//!
//! This module has no GUI dependencies so it can be unit-tested on any OS.

use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// Files under the install root that an update may stage as `.pending`.
pub const PENDING_FILES: &[&str] = &[
    "app/lark.jar",
    "app/lark-native.exe",
    "app/lark-git.exe",
    "app/lark-git",
    "app/lark-git-linux",
    "app/lark-git-mac",
    "app/lark-bluetooth.exe",
    "app/lark-desktop-shell.exe",
    "Lark Desktop.exe",
];

/// The shell's own launcher, relative to the install root.
pub const SHELL_EXE: &str = "Lark Desktop.exe";

/// Exit code the Java backend uses to ask the shell to finish an update and relaunch.
pub const UPDATE_EXIT_CODE: i32 = 75;

/// Update protocol version passed to Java as `-Dlark.shellUpdate`.
pub const SHELL_UPDATE_PROTOCOL: u32 = 2;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ApplyReport {
    /// Relative paths swapped in.
    pub applied: Vec<String>,
    /// Relative paths still pending (locked after every retry, or damaged).
    pub left: Vec<String>,
}

impl ApplyReport {
    pub fn swapped_shell(&self) -> bool {
        self.applied.iter().any(|p| p == SHELL_EXE)
    }
}

fn pending_path(target: &Path) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(".pending");
    target.with_file_name(name)
}

fn sibling(target: &Path, suffix: &str) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    target.with_file_name(name)
}

/// True when `file` starts with the signature this kind of file must have, so a truncated or
/// half-written download is never swapped in.
pub fn looks_valid(rel: &str, file: &Path) -> bool {
    let mut head = [0u8; 4];
    let Ok(mut f) = fs::File::open(file) else {
        return false;
    };
    let Ok(n) = f.read(&mut head) else {
        return false;
    };
    if n < 2 {
        return false;
    }
    if rel.ends_with(".jar") {
        head[0] == b'P' && head[1] == b'K'
    } else if rel.ends_with(".exe") {
        head[0] == b'M' && head[1] == b'Z'
    } else {
        n >= 4 // Linux/Mac helpers: ELF or Mach-O, just make sure it isn't empty.
    }
}

/// One attempt: rename the old file aside (allowed on Windows even for a running .exe), then
/// rename the new one in. The previous version is kept as `.bak`. If an older `.bak` is
/// itself still in use, the old file goes to `.bak.<time>` instead.
pub fn swap_once(pending: &Path, target: &Path) -> std::io::Result<()> {
    let bak = sibling(target, ".bak");
    let mut aside = bak.clone();
    if bak.exists() && fs::remove_file(&bak).is_err() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        aside = sibling(target, &format!(".bak.{stamp}"));
    }
    let moved_aside = if target.is_file() {
        fs::rename(target, &aside)?;
        true
    } else {
        false
    };
    if let Err(e) = fs::rename(pending, target) {
        if moved_aside && !target.exists() {
            let _ = fs::rename(&aside, target);
        }
        return Err(e);
    }
    Ok(())
}

/// Applies every pending file, retrying locked ones until `deadline` passes.
pub fn apply_pending_files(root: &Path, wait: Duration, log: &mut dyn Write) -> ApplyReport {
    let start = Instant::now();
    let mut report = ApplyReport::default();
    let mut todo: Vec<&str> = PENDING_FILES
        .iter()
        .copied()
        .filter(|rel| pending_path(&root.join(rel)).is_file())
        .collect();
    let mut tries = 0u32;
    while !todo.is_empty() {
        tries += 1;
        let mut still = Vec::new();
        for rel in todo {
            let target = root.join(rel);
            let pending = pending_path(&target);
            if !pending.is_file() {
                continue;
            }
            if !looks_valid(rel, &pending) {
                let _ = writeln!(log, "update: {rel}.pending looks damaged; leaving it alone");
                report.left.push(rel.to_string());
                continue;
            }
            match swap_once(&pending, &target) {
                Ok(()) => {
                    #[cfg(unix)]
                    if !rel.ends_with(".jar") {
                        use std::os::unix::fs::PermissionsExt;
                        let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o755));
                    }
                    let _ = writeln!(log, "update: applied {rel} (try {tries})");
                    report.applied.push(rel.to_string());
                }
                Err(e) => {
                    if start.elapsed() >= wait {
                        let _ = writeln!(log, "update: {rel} is still in use ({e}); will retry next launch");
                        report.left.push(rel.to_string());
                    } else {
                        still.push(rel);
                    }
                }
            }
        }
        todo = still;
        if !todo.is_empty() {
            thread::sleep(Duration::from_millis(250));
        }
    }
    report
}

/// True when an update is staged for the jar.
pub fn has_pending_jar(root: &Path) -> bool {
    pending_path(&root.join("app/lark.jar")).is_file()
}

/// Copies the install jar to a per-launch file under `run_dir` and returns its path, so the
/// running JVM never locks `app/lark.jar` and the Java updater can replace it in place
/// (the 4.x launchers did this; the 4.9.1-5.0.2 shell ran the install jar directly).
/// Older run copies that are no longer in use are removed.
pub fn stage_run_jar(jar: &Path, run_dir: &Path) -> std::io::Result<PathBuf> {
    fs::create_dir_all(run_dir)?;
    if let Ok(entries) = fs::read_dir(run_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("lark-") && name.ends_with(".jar") {
                let _ = fs::remove_file(entry.path()); // fails harmlessly while in use
            }
        }
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let dest = run_dir.join(format!("lark-{}-{stamp}.jar", std::process::id()));
    fs::copy(jar, &dest)?;
    if !looks_valid("lark.jar", &dest) {
        let _ = fs::remove_file(&dest);
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "run copy is not a jar"));
    }
    Ok(dest)
}

/// True when the restart marker Java writes before an update restart is recent.
pub fn restart_marker_fresh(instance_dir: &Path, max_age: Duration) -> bool {
    fs::metadata(instance_dir.join("desktop.restart"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .map(|age| age <= max_age)
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "lark-shell-update-{name}-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(dir.join("app")).unwrap();
        dir
    }

    #[test]
    fn applies_jar_and_shell_and_keeps_backups() {
        let root = tmp("apply");
        fs::write(root.join("app/lark.jar"), b"PK-old").unwrap();
        fs::write(root.join("app/lark.jar.pending"), b"PK-new").unwrap();
        fs::write(root.join("Lark Desktop.exe"), b"MZ-old").unwrap();
        fs::write(root.join("Lark Desktop.exe.pending"), b"MZ-new").unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), b"PK-new");
        assert_eq!(fs::read(root.join("app/lark.jar.bak")).unwrap(), b"PK-old");
        assert_eq!(fs::read(root.join("Lark Desktop.exe")).unwrap(), b"MZ-new");
        assert!(!root.join("app/lark.jar.pending").exists());
        assert!(r.swapped_shell());
        assert!(r.left.is_empty());
    }

    #[test]
    fn refuses_damaged_pending_files() {
        let root = tmp("damaged");
        fs::write(root.join("app/lark.jar"), b"PK-old").unwrap();
        fs::write(root.join("app/lark.jar.pending"), b"<html>").unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), b"PK-old");
        assert!(root.join("app/lark.jar.pending").exists(), "never deletes the staged file");
        assert_eq!(r.left, vec!["app/lark.jar".to_string()]);
    }

    #[test]
    fn busy_backup_does_not_block_the_swap() {
        let root = tmp("bak");
        fs::write(root.join("app/lark.jar"), b"PK-2").unwrap();
        fs::write(root.join("app/lark.jar.pending"), b"PK-3").unwrap();
        // A directory where .bak should go can't be removed with remove_file, like a
        // still-running old .exe on Windows.
        fs::create_dir_all(root.join("app/lark.jar.bak")).unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), b"PK-3");
        assert_eq!(r.applied, vec!["app/lark.jar".to_string()]);
    }

    #[test]
    fn nothing_pending_is_a_no_op() {
        let root = tmp("none");
        fs::write(root.join("app/lark.jar"), b"PK").unwrap();
        let mut log = Vec::new();
        assert_eq!(apply_pending_files(&root, Duration::from_millis(10), &mut log), ApplyReport::default());
    }

    #[test]
    fn run_copy_is_separate_from_install_jar() {
        let root = tmp("run");
        fs::write(root.join("app/lark.jar"), b"PK-jar").unwrap();
        let run_dir = root.join("run");
        fs::create_dir_all(&run_dir).unwrap();
        fs::write(run_dir.join("lark-1-1.jar"), b"PK-stale").unwrap();
        let copy = stage_run_jar(&root.join("app/lark.jar"), &run_dir).unwrap();
        assert_ne!(copy, root.join("app/lark.jar"));
        assert_eq!(fs::read(&copy).unwrap(), b"PK-jar");
        assert!(!run_dir.join("lark-1-1.jar").exists(), "stale copies are cleaned");
    }

    #[test]
    fn restart_marker_age() {
        let root = tmp("marker");
        assert!(!restart_marker_fresh(&root, Duration::from_secs(60)));
        fs::write(root.join("desktop.restart"), b"port=1").unwrap();
        assert!(restart_marker_fresh(&root, Duration::from_secs(60)));
    }
}
