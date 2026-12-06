//! Dependency JAR validation, classpath construction, and build-tool metadata detection.

use std::env;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::hash::Sha256;
use crate::model::{Diagnostic, ErrorCategory};

#[derive(Debug, Clone)]
pub struct ResolvedDependencies {
    pub classpath_entries: Vec<PathBuf>,
    pub classpath_string: String,
    pub classpath_fingerprint: String,
    pub junit_jar: Option<PathBuf>,
    pub issues: Vec<Diagnostic>,
}

fn lark_home() -> PathBuf {
    if let Ok(over) = env::var("LARK_HOME") {
        if !over.trim().is_empty() {
            return PathBuf::from(over);
        }
    }
    let home = env::var("USERPROFILE")
        .or_else(|_| env::var("HOME"))
        .unwrap_or_else(|_| ".".to_owned());
    PathBuf::from(home).join(".lark")
}

pub fn default_junit_jar() -> Option<PathBuf> {
    let jar = lark_home()
        .join("lib")
        .join("junit-platform-console-standalone-1.10.2.jar");
    match std::fs::metadata(&jar) {
        Ok(m) if m.is_file() && m.len() > 1_000_000 => Some(jar),
        _ => None,
    }
}

pub fn validate_jar_file(path: &Path) -> Result<u64, String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("Cannot read JAR '{}': {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!(
            "Dependency '{}' is not a regular file.",
            path.display()
        ));
    }
    if meta.len() < 22 {
        return Err(format!(
            "Dependency JAR '{}' is empty or truncated ({} bytes).",
            path.display(),
            meta.len()
        ));
    }
    let mut f =
        File::open(path).map_err(|e| format!("Cannot open JAR '{}': {e}", path.display()))?;
    let mut magic = [0u8; 4];
    f.read_exact(&mut magic)
        .map_err(|e| format!("Failed reading header of JAR '{}': {e}", path.display()))?;
    if magic != [0x50, 0x4b, 0x03, 0x04] && magic != [0x50, 0x4b, 0x05, 0x06] {
        return Err(format!(
            "Dependency '{}' does not have a valid ZIP/JAR signature.",
            path.display()
        ));
    }
    Ok(meta.len())
}

pub fn resolve_dependencies(
    project_jars: &[PathBuf],
    extra_jars: &[PathBuf],
    include_junit: bool,
) -> ResolvedDependencies {
    let mut entries = Vec::new();
    let mut issues = Vec::new();
    let mut fp = Sha256::new();

    let junit = if include_junit {
        default_junit_jar()
    } else {
        None
    };
    if let Some(j) = &junit {
        if let Ok(sz) = validate_jar_file(j) {
            fp.update_str(&j.to_string_lossy());
            fp.update(&sz.to_le_bytes());
            entries.push(j.clone());
        }
    }

    for jar in project_jars.iter().chain(extra_jars.iter()) {
        if entries.iter().any(|existing| existing == jar) {
            continue;
        }
        match validate_jar_file(jar) {
            Ok(sz) => {
                fp.update_str(&jar.to_string_lossy());
                fp.update(&sz.to_le_bytes());
                entries.push(jar.clone());
            }
            Err(msg) => {
                let rel_name = jar
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("library.jar")
                    .to_owned();
                issues.push(Diagnostic {
                    file: rel_name,
                    virtual_file: String::new(),
                    line: 1,
                    column: 1,
                    virtual_line: 1,
                    virtual_column: 1,
                    severity: "error".to_owned(),
                    category: ErrorCategory::DependencyError,
                    message: msg,
                    plain: "A project library (.jar) could not be read or appears corrupted."
                        .to_owned(),
                    hint:
                        "Re-download the .jar library or remove the broken file from the project."
                            .to_owned(),
                    stage: "dependencies".to_owned(),
                    mapped: false,
                });
            }
        }
    }

    let sep = if cfg!(windows) { ";" } else { ":" };
    let classpath_string = entries
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(sep);

    ResolvedDependencies {
        classpath_entries: entries,
        classpath_string,
        classpath_fingerprint: fp.finalize_hex(),
        junit_jar: junit,
        issues,
    }
}
