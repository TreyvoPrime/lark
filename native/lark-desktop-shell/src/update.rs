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

fn u16le(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}

fn u32le(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

fn read_at(f: &mut fs::File, offset: u64, len: usize) -> std::io::Result<Vec<u8>> {
    use std::io::{Seek, SeekFrom};
    f.seek(SeekFrom::Start(offset))?;
    let mut buf = vec![0u8; len];
    f.read_exact(&mut buf)?;
    Ok(buf)
}

/// Zip/jar: the end-of-central-directory record must be present at the end and point at a
/// central directory inside the file. A truncated archive fails.
fn valid_zip(f: &mut fs::File, size: u64) -> bool {
    if size < 22 {
        return false;
    }
    let tail_len = size.min(22 + 65535) as usize;
    let Ok(t) = read_at(f, size - tail_len as u64, tail_len) else {
        return false;
    };
    let mut eocd = None;
    for i in (0..=t.len() - 22).rev() {
        if t[i..i + 4] == [b'P', b'K', 5, 6] {
            let comment = u16le(&t, i + 20) as usize;
            if i + 22 + comment == t.len() {
                eocd = Some(i);
                break;
            }
        }
    }
    let Some(i) = eocd else {
        return false;
    };
    let cd_size = u32le(&t, i + 12) as u64;
    let cd_offset = u32le(&t, i + 16) as u64;
    let eocd_pos = size - tail_len as u64 + i as u64;
    if cd_offset + cd_size > eocd_pos || u16le(&t, i + 10) == 0 {
        return false;
    }
    cd_size == 0 || matches!(read_at(f, cd_offset, 4), Ok(sig) if sig == [b'P', b'K', 1, 2])
}

/// PE: DOS header, PE signature, section table present, and every section's raw data inside the file.
fn valid_pe(f: &mut fs::File, size: u64) -> bool {
    if size < 88 {
        return false;
    }
    let Ok(dos) = read_at(f, 0, 64) else {
        return false;
    };
    if dos[0] != b'M' || dos[1] != b'Z' {
        return false;
    }
    let pe = u32le(&dos, 0x3C) as u64;
    if pe < 64 || pe + 24 > size {
        return false;
    }
    let Ok(head) = read_at(f, pe, 24) else {
        return false;
    };
    if head[..4] != [b'P', b'E', 0, 0] {
        return false;
    }
    let sections = u16le(&head, 6) as u64;
    let opt_size = u16le(&head, 20) as u64;
    if sections == 0 || sections > 96 {
        return false;
    }
    let table = pe + 24 + opt_size;
    if table + 40 * sections > size {
        return false;
    }
    for n in 0..sections {
        let Ok(sec) = read_at(f, table + 40 * n, 40) else {
            return false;
        };
        let raw_size = u32le(&sec, 16) as u64;
        let raw_ptr = u32le(&sec, 20) as u64;
        if raw_size > 0 && raw_ptr + raw_size > size {
            return false;
        }
    }
    true
}

/// True when `file` is complete and structurally valid for its kind, so a truncated or
/// half-written file is never swapped in. Files still being written use a `.part` name and
/// are never looked at here. If a `<file>.sha256` sidecar exists, it must match too.
pub fn looks_valid(rel: &str, file: &Path) -> bool {
    if file.to_string_lossy().ends_with(".part") {
        return false;
    }
    let Ok(mut f) = fs::File::open(file) else {
        return false;
    };
    let Ok(size) = f.metadata().map(|m| m.len()) else {
        return false;
    };
    let ok = if rel.ends_with(".jar") {
        valid_zip(&mut f, size)
    } else if rel.ends_with(".exe") {
        valid_pe(&mut f, size)
    } else {
        size >= 4
            && matches!(read_at(&mut f, 0, 4), Ok(h) if h[..4] == [0x7f, b'E', b'L', b'F']
                || matches!(u32::from_be_bytes([h[0], h[1], h[2], h[3]]),
                    0xFEED_FACE | 0xFEED_FACF | 0xCEFA_EDFE | 0xCFFA_EDFE | 0xCAFE_BABE | 0xBEBA_FECA))
    };
    if !ok {
        return false;
    }
    let sidecar = sibling(file, ".sha256");
    if sidecar.is_file() {
        let want = fs::read_to_string(&sidecar).unwrap_or_default();
        let want = want.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        return sha256_file(file).map(|got| got == want).unwrap_or(false);
    }
    true
}

/// SHA-256 of a file, hex, for the optional sidecar check.
pub fn sha256_file(file: &Path) -> Option<String> {
    // Minimal SHA-256 so the shell needs no extra dependency.
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let data = fs::read(file).ok()?;
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data;
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *x = x.wrapping_add(y);
        }
    }
    Some(h.iter().map(|x| format!("{x:08x}")).collect())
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

    fn zip_stub(marker: u8) -> Vec<u8> {
        // Smallest valid zip: one stored empty file "a", then the central directory and end record.
        let mut v = Vec::new();
        v.extend_from_slice(&[b'P', b'K', 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
        v.push(marker);
        let cd = v.len() as u32;
        v.extend_from_slice(&[b'P', b'K', 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        v.push(marker);
        let cd_size = v.len() as u32 - cd;
        v.extend_from_slice(&[b'P', b'K', 5, 6, 0, 0, 0, 0, 1, 0, 1, 0]);
        v.extend_from_slice(&cd_size.to_le_bytes());
        v.extend_from_slice(&cd.to_le_bytes());
        v.extend_from_slice(&[0, 0]);
        v
    }

    #[test]
    fn applies_jar_and_shell_and_keeps_backups() {
        let root = tmp("apply");
        fs::write(root.join("app/lark.jar"), zip_stub(1)).unwrap();
        fs::write(root.join("app/lark.jar.pending"), zip_stub(2)).unwrap();
        fs::write(root.join("Lark Desktop.exe"), pe_stub(300, 300)).unwrap();
        fs::write(root.join("Lark Desktop.exe.pending"), pe_stub(400, 400)).unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), zip_stub(2));
        assert_eq!(fs::read(root.join("app/lark.jar.bak")).unwrap(), zip_stub(1));
        assert_eq!(fs::read(root.join("Lark Desktop.exe")).unwrap(), pe_stub(400, 400));
        assert!(!root.join("app/lark.jar.pending").exists());
        assert!(r.swapped_shell());
        assert!(r.left.is_empty());
    }

    #[test]
    fn refuses_damaged_pending_files() {
        let root = tmp("damaged");
        fs::write(root.join("app/lark.jar"), zip_stub(1)).unwrap();
        fs::write(root.join("app/lark.jar.pending"), b"<html>").unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), zip_stub(1));
        assert!(root.join("app/lark.jar.pending").exists(), "never deletes the staged file");
        assert_eq!(r.left, vec!["app/lark.jar".to_string()]);
    }

    #[test]
    fn busy_backup_does_not_block_the_swap() {
        let root = tmp("bak");
        fs::write(root.join("app/lark.jar"), zip_stub(2)).unwrap();
        fs::write(root.join("app/lark.jar.pending"), zip_stub(3)).unwrap();
        // A directory where .bak should go can't be removed with remove_file, like a
        // still-running old .exe on Windows.
        fs::create_dir_all(root.join("app/lark.jar.bak")).unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), zip_stub(3));
        assert_eq!(r.applied, vec!["app/lark.jar".to_string()]);
    }

    fn pe_stub(total: usize, declared_end: u32) -> Vec<u8> {
        // DOS header with e_lfanew = 64, PE header with one section whose raw data ends at declared_end.
        let mut v = vec![0u8; total];
        v[0] = b'M'; v[1] = b'Z';
        v[0x3C] = 64;
        v[64..68].copy_from_slice(b"PE\0\0");
        v[70..72].copy_from_slice(&1u16.to_le_bytes()); // sections
        v[84..86].copy_from_slice(&0u16.to_le_bytes()); // optional header size
        let sec = 88;
        v[sec + 16..sec + 20].copy_from_slice(&(declared_end - 128).to_le_bytes());
        v[sec + 20..sec + 24].copy_from_slice(&128u32.to_le_bytes());
        v
    }

    #[test]
    fn truncated_files_are_not_swapped_in() {
        let root = tmp("truncated");
        // Jar cut off half-way: starts with PK but has no end record.
        let mut jar = Vec::new();
        {
            use std::io::Write as _;
            let mut w = Vec::new();
            w.extend_from_slice(b"PK\x03\x04");
            jar = w;
        }
        jar.extend(vec![7u8; 5000]);
        fs::write(root.join("app/lark.jar"), b"PK-old").unwrap();
        fs::write(root.join("app/lark.jar.pending"), &jar).unwrap();
        // Exe whose section data runs past the end of the file.
        fs::write(root.join("Lark Desktop.exe"), b"MZ-old").unwrap();
        fs::write(root.join("Lark Desktop.exe.pending"), pe_stub(200, 5000)).unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(fs::read(root.join("app/lark.jar")).unwrap(), b"PK-old");
        assert_eq!(fs::read(root.join("Lark Desktop.exe")).unwrap(), b"MZ-old");
        assert_eq!(r.left.len(), 2);
    }

    #[test]
    fn part_files_are_ignored_and_complete_files_apply() {
        let root = tmp("part");
        fs::write(root.join("Lark Desktop.exe"), b"MZ-old").unwrap();
        fs::write(root.join("Lark Desktop.exe.pending.part"), pe_stub(300, 300)).unwrap();
        let mut log = Vec::new();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert!(r.applied.is_empty());
        assert_eq!(fs::read(root.join("Lark Desktop.exe")).unwrap(), b"MZ-old");
        fs::write(root.join("Lark Desktop.exe.pending"), pe_stub(300, 300)).unwrap();
        let r = apply_pending_files(&root, Duration::from_millis(10), &mut log);
        assert_eq!(r.applied, vec!["Lark Desktop.exe".to_string()]);
    }

    #[test]
    fn sha256_matches_known_vectors_and_sidecar_is_checked() {
        let root = tmp("sha");
        let f = root.join("x");
        fs::write(&f, b"abc").unwrap();
        assert_eq!(sha256_file(&f).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        fs::write(&f, b"").unwrap();
        assert_eq!(sha256_file(&f).unwrap(), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        let p = root.join("Lark Desktop.exe.pending");
        fs::write(&p, pe_stub(300, 300)).unwrap();
        fs::write(root.join("Lark Desktop.exe.pending.sha256"), b"00").unwrap();
        assert!(!looks_valid("Lark Desktop.exe", &p));
        let good = sha256_file(&p).unwrap();
        fs::write(root.join("Lark Desktop.exe.pending.sha256"), good).unwrap();
        assert!(looks_valid("Lark Desktop.exe", &p));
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
        fs::write(root.join("app/lark.jar"), zip_stub(9)).unwrap();
        let run_dir = root.join("run");
        fs::create_dir_all(&run_dir).unwrap();
        fs::write(run_dir.join("lark-1-1.jar"), b"PK-stale").unwrap();
        let copy = stage_run_jar(&root.join("app/lark.jar"), &run_dir).unwrap();
        assert_ne!(copy, root.join("app/lark.jar"));
        assert_eq!(fs::read(&copy).unwrap(), zip_stub(9));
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
