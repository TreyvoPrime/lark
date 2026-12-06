//! Cross-platform JDK, javac, java, and jdb discovery and capability probing.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::model::{ErrorCategory, JavaRuntimeInfo};

#[derive(Debug, Clone)]
pub struct JavaEnvError {
    pub category: ErrorCategory,
    pub message: String,
    pub hint: String,
}

fn exe_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base.to_owned()
    }
}

fn is_exec_file(p: &Path) -> bool {
    fs::metadata(p).map(|m| m.is_file()).unwrap_or(false)
}

fn probe_bin_dir(dir: &Path, source_desc: &str) -> Option<JavaRuntimeInfo> {
    let javac = dir.join(exe_name("javac"));
    let java = dir.join(exe_name("java"));
    if !is_exec_file(&java) || !is_exec_file(&javac) {
        return None;
    }
    let jdb_candidate = dir.join(exe_name("jdb"));
    let jdb_path = if is_exec_file(&jdb_candidate) {
        Some(jdb_candidate)
    } else {
        None
    };
    let java_home = dir.parent().unwrap_or(dir).to_path_buf();
    let (version_string, major_version) = probe_javac_version(&javac)?;
    Some(JavaRuntimeInfo {
        java_home,
        javac_path: javac,
        java_path: java,
        jdb_path,
        version_string,
        major_version,
        source_desc: source_desc.to_owned(),
    })
}

fn probe_jdk_home(home: &Path, source_desc: &str) -> Option<JavaRuntimeInfo> {
    if !home.is_dir() {
        return None;
    }
    if let Some(info) = probe_bin_dir(&home.join("bin"), source_desc) {
        return Some(info);
    }
    if let Some(parent) = home.parent() {
        if let Some(info) = probe_bin_dir(&parent.join("bin"), source_desc) {
            return Some(info);
        }
    }
    // macOS bundle layout: <jdk>/Contents/Home/bin
    let mac_home = home.join("Contents").join("Home");
    if mac_home.is_dir() {
        if let Some(info) = probe_bin_dir(&mac_home.join("bin"), source_desc) {
            return Some(info);
        }
    }
    None
}

pub fn probe_javac_version(javac: &Path) -> Option<(String, u32)> {
    let out = Command::new(javac)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let combined = if stdout.trim().is_empty() {
        stderr.trim().to_owned()
    } else {
        stdout.trim().to_owned()
    };
    if !out.status.success() || combined.is_empty() {
        return None;
    }
    let major = parse_java_major(&combined).unwrap_or(17);
    Some((combined, major))
}

pub fn parse_java_major(version_text: &str) -> Option<u32> {
    // Handles "javac 17.0.10", "javac 21.0.2", "javac 1.8.0_392", "openjdk version \"21.0.1\""
    for tok in version_text.split(|c: char| !c.is_ascii_digit() && c != '.') {
        if tok.is_empty() {
            continue;
        }
        let mut parts = tok.split('.');
        let first: u32 = match parts.next().and_then(|p| p.parse().ok()) {
            Some(n) => n,
            None => continue,
        };
        if first == 1 {
            if let Some(second) = parts.next().and_then(|p| p.parse::<u32>().ok()) {
                if second >= 6 {
                    return Some(second);
                }
            }
        } else if (8..=40).contains(&first) {
            return Some(first);
        }
    }
    None
}

fn find_on_path(tool: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    let exe = exe_name(tool);
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(&exe);
        if is_exec_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn collect_standard_jdk_dirs() -> Vec<(PathBuf, &'static str)> {
    let mut dirs = Vec::new();
    if let Some(exe) = env::current_exe().ok() {
        for ancestor in exe.ancestors().take(5) {
            dirs.push((ancestor.join("jdk"), "bundled-jdk"));
            dirs.push((ancestor.join("app").join("jdk"), "bundled-jdk"));
        }
    }
    #[cfg(windows)]
    {
        for env_key in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Ok(base) = env::var(env_key) {
                let p = PathBuf::from(base);
                for vendor in [
                    "Java",
                    "Eclipse Adoptium",
                    "Microsoft",
                    "Amazon Corretto",
                    "Zulu",
                    "BellSoft",
                    "Temurin",
                    "Programs\\Eclipse Adoptium",
                ] {
                    let vdir = p.join(vendor);
                    if let Ok(entries) = fs::read_dir(&vdir) {
                        for entry in entries.flatten() {
                            if entry.path().is_dir() {
                                dirs.push((entry.path(), "system-jdk"));
                            }
                        }
                    }
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let jvm_root = PathBuf::from("/Library/Java/JavaVirtualMachines");
        if let Ok(entries) = fs::read_dir(&jvm_root) {
            for entry in entries.flatten() {
                dirs.push((entry.path(), "system-jdk"));
            }
        }
        dirs.push((PathBuf::from("/opt/homebrew/opt/openjdk"), "homebrew-jdk"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for root in ["/usr/lib/jvm", "/usr/java", "/opt/java"] {
            if let Ok(entries) = fs::read_dir(root) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        dirs.push((entry.path(), "system-jdk"));
                    }
                }
            }
        }
    }
    dirs
}

pub fn discover_jdk(jdk_override: Option<&Path>) -> Result<JavaRuntimeInfo, JavaEnvError> {
    // 1. Explicit override from request
    if let Some(ov) = jdk_override {
        if let Some(info) = probe_jdk_home(ov, "override-jdk") {
            return Ok(info);
        }
        if ov.is_dir() && is_exec_file(&ov.join("bin").join(exe_name("java"))) {
            return Err(JavaEnvError {
                category: ErrorCategory::JavaEnvironmentError,
                message: format!(
                    "Configured Java path '{}' has 'java' (JRE only) but is missing 'javac' (JDK compiler).",
                    ov.display()
                ),
                hint: "Install a full Java Development Kit (JDK 17 or newer) or clear the custom JDK path in Settings.".to_owned(),
            });
        }
        return Err(JavaEnvError {
            category: ErrorCategory::JavaEnvironmentError,
            message: format!(
                "Configured JDK directory '{}' does not contain bin/javac.",
                ov.display()
            ),
            hint: "Choose a valid JDK folder containing bin/javac, or reset to auto-detect."
                .to_owned(),
        });
    }

    // 2. LARK_JDK_HOME / JAVA_HOME
    for env_key in ["LARK_JDK_HOME", "JAVA_HOME"] {
        if let Ok(val) = env::var(env_key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                if let Some(info) = probe_jdk_home(Path::new(trimmed), env_key) {
                    return Ok(info);
                }
            }
        }
    }

    // 3. javac directly on PATH
    if let Some(javac_on_path) = find_on_path("javac") {
        if let Some(bin_dir) = javac_on_path.parent() {
            if let Some(info) = probe_bin_dir(bin_dir, "PATH") {
                return Ok(info);
            }
        }
    }

    // 4. Bundled JDK or OS standard locations (prefer highest major version >= 17)
    let mut found: Vec<JavaRuntimeInfo> = Vec::new();
    for (dir, label) in collect_standard_jdk_dirs() {
        if let Some(info) = probe_jdk_home(&dir, label) {
            found.push(info);
        }
    }
    found.sort_by(|a, b| b.major_version.cmp(&a.major_version));
    if let Some(best) = found.into_iter().next() {
        return Ok(best);
    }

    // Check if only a JRE is on PATH so we can give a crystal-clear educational error
    if let Some(java_only) = find_on_path("java") {
        return Err(JavaEnvError {
            category: ErrorCategory::JavaEnvironmentError,
            message: format!(
                "Found '{}' (Java runtime) on PATH, but 'javac' (Java compiler) is missing. A JDK is required, not a JRE-only install.",
                java_only.display()
            ),
            hint: "Install JDK 17+ (e.g., Eclipse Temurin) or bundle Lark's portable JDK alongside Lark.".to_owned(),
        });
    }

    Err(JavaEnvError {
        category: ErrorCategory::JavaEnvironmentError,
        message: "No Java Development Kit (JDK) was found on this computer (could not locate javac).".to_owned(),
        hint: "Install JDK 17 or newer, set JAVA_HOME to your JDK folder, or use Lark's bundled JDK distribution.".to_owned(),
    })
}

pub fn check_java_launch(rt: &JavaRuntimeInfo) -> Result<String, JavaEnvError> {
    let out = Command::new(&rt.java_path)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| JavaEnvError {
            category: ErrorCategory::JavaEnvironmentError,
            message: format!("Failed to execute '{}': {e}", rt.java_path.display()),
            hint: "Verify file permissions and reinstall the JDK if binaries appear corrupted."
                .to_owned(),
        })?;
    if !out.status.success() {
        return Err(JavaEnvError {
            category: ErrorCategory::JavaEnvironmentError,
            message: format!(
                "'{} -version' exited with status {}. The JDK installation may be incomplete.",
                rt.java_path.display(),
                out.status
            ),
            hint: "Reinstall JDK 17+ or check Lark Verify details.".to_owned(),
        });
    }
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    Ok(if !stderr.is_empty() { stderr } else { stdout })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_various_jdk_versions() {
        assert_eq!(parse_java_major("javac 17.0.10"), Some(17));
        assert_eq!(parse_java_major("javac 21.0.4"), Some(21));
        assert_eq!(parse_java_major("javac 1.8.0_392"), Some(8));
        assert_eq!(parse_java_major("javac 23"), Some(23));
    }
}
