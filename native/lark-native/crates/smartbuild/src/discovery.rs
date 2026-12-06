//! Safe workspace scanning, build system boundary detection, and overlay merging.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::hash::sha256_hex;

#[derive(Debug, Clone)]
pub struct DiscoveredSource {
    pub rel_path: String,
    pub abs_path: Option<PathBuf>,
    pub content: String,
    pub content_hash: String,
    pub from_overlay: bool,
    pub is_test_candidate: bool,
}

#[derive(Debug, Clone)]
pub struct WorkspaceDiscovery {
    pub root: PathBuf,
    pub canonical_root: PathBuf,
    pub sources: Vec<DiscoveredSource>,
    pub jar_files: Vec<PathBuf>,
    pub has_pom_xml: bool,
    pub has_gradle: bool,
    pub has_gradlew: bool,
    pub has_mvnw: bool,
    pub detected_source_roots: Vec<String>,
    pub skipped_symlinks: Vec<String>,
    pub unreadable_files: Vec<(String, String)>,
}

const EXCLUDED_DIRS: [&str; 14] = [
    ".git",
    ".lark-out",
    ".lark-check",
    ".lark-smartbuild",
    ".idea",
    ".vscode",
    ".gradle",
    ".mvn",
    "node_modules",
    "target",
    "build",
    "out",
    "bin",
    "dist",
];

fn should_exclude_dir(name: &str) -> bool {
    if EXCLUDED_DIRS.contains(&name) {
        return true;
    }
    name.starts_with('.')
}

pub fn normalize_rel_path(rel: &str) -> Option<String> {
    let norm = rel.trim().replace('\\', "/");
    if norm.is_empty() || norm.starts_with('/') || norm.contains('\0') || norm.contains(':') {
        return None;
    }
    let mut clean_parts = Vec::new();
    for part in norm.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        clean_parts.push(part);
    }
    Some(clean_parts.join("/"))
}

fn looks_like_test_file(rel: &str, content: &str) -> bool {
    let file_name = rel.rsplit('/').next().unwrap_or(rel);
    if file_name.ends_with("Test.java")
        || file_name.ends_with("Tests.java")
        || rel.starts_with("src/test/")
        || rel.starts_with("test/")
        || rel.starts_with("tests/")
    {
        return true;
    }
    content.contains("org.junit")
}

pub fn discover_workspace(
    project_dir: &Path,
    overlays: &BTreeMap<String, String>,
) -> Result<WorkspaceDiscovery, String> {
    if !project_dir.is_dir() {
        return Err(format!(
            "Project directory '{}' does not exist or is not a folder.",
            project_dir.display()
        ));
    }
    let canonical_root = fs::canonicalize(project_dir).map_err(|e| {
        format!(
            "Failed to resolve project directory '{}': {e}",
            project_dir.display()
        )
    })?;

    let mut disk_java: BTreeMap<String, (PathBuf, String)> = BTreeMap::new();
    let mut jar_files = Vec::new();
    let mut skipped_symlinks = Vec::new();
    let mut unreadable_files = Vec::new();
    let mut has_pom_xml = false;
    let mut has_gradle = false;
    let mut has_gradlew = false;
    let mut has_mvnw = false;
    let mut source_roots = BTreeSet::new();

    walk_dir(
        &canonical_root,
        &canonical_root,
        0,
        &mut disk_java,
        &mut jar_files,
        &mut skipped_symlinks,
        &mut unreadable_files,
        &mut has_pom_xml,
        &mut has_gradle,
        &mut has_gradlew,
        &mut has_mvnw,
    )?;

    let mut merged: Vec<DiscoveredSource> = Vec::new();
    let mut seen_rel = BTreeSet::new();

    for (rel, (abs, disk_content)) in disk_java {
        seen_rel.insert(rel.clone());
        let (content, from_overlay) = if let Some(ov) = overlays.get(&rel) {
            (ov.clone(), true)
        } else {
            (disk_content, false)
        };
        note_source_root(&rel, &mut source_roots);
        let hash = sha256_hex(content.as_bytes());
        let is_test = looks_like_test_file(&rel, &content);
        merged.push(DiscoveredSource {
            rel_path: rel,
            abs_path: Some(abs),
            content,
            content_hash: hash,
            from_overlay,
            is_test_candidate: is_test,
        });
    }

    // Also include unsaved overlays for brand-new unsaved files not yet written to disk!
    for (raw_rel, ov_content) in overlays {
        if let Some(rel) = normalize_rel_path(raw_rel) {
            if rel.ends_with(".java") && !seen_rel.contains(&rel) {
                note_source_root(&rel, &mut source_roots);
                let hash = sha256_hex(ov_content.as_bytes());
                let is_test = looks_like_test_file(&rel, ov_content);
                merged.push(DiscoveredSource {
                    rel_path: rel,
                    abs_path: None,
                    content: ov_content.clone(),
                    content_hash: hash,
                    from_overlay: true,
                    is_test_candidate: is_test,
                });
            }
        }
    }

    merged.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    jar_files.sort();

    Ok(WorkspaceDiscovery {
        root: project_dir.to_path_buf(),
        canonical_root,
        sources: merged,
        jar_files,
        has_pom_xml,
        has_gradle,
        has_gradlew,
        has_mvnw,
        detected_source_roots: source_roots.into_iter().collect(),
        skipped_symlinks,
        unreadable_files,
    })
}

fn note_source_root(rel: &str, roots: &mut BTreeSet<String>) {
    if rel.starts_with("src/main/java/") {
        roots.insert("src/main/java".to_owned());
    } else if rel.starts_with("src/") {
        roots.insert("src".to_owned());
    } else {
        roots.insert(".".to_owned());
    }
}

#[allow(clippy::too_many_arguments)]
fn walk_dir(
    canonical_root: &Path,
    dir: &Path,
    depth: usize,
    java_out: &mut BTreeMap<String, (PathBuf, String)>,
    jars_out: &mut Vec<PathBuf>,
    skipped_symlinks: &mut Vec<String>,
    unreadable: &mut Vec<(String, String)>,
    has_pom: &mut bool,
    has_gradle: &mut bool,
    has_gradlew: &mut bool,
    has_mvnw: &mut bool,
) -> Result<(), String> {
    if depth > 48 {
        return Ok(());
    }
    let rd = match fs::read_dir(dir) {
        Ok(r) => r,
        Err(e) => {
            let rel = dir
                .strip_prefix(canonical_root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| ".".to_owned());
            unreadable.push((rel, e.to_string()));
            return Ok(());
        }
    };
    let mut entries: Vec<PathBuf> = rd.filter_map(Result::ok).map(|e| e.path()).collect();
    entries.sort();

    for path in entries {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        let rel = match path.strip_prefix(canonical_root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            // Never traverse out-of-workspace symlinks or circular links during discovery.
            skipped_symlinks.push(rel);
            continue;
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();

        if meta.is_dir() {
            if should_exclude_dir(name) {
                continue;
            }
            walk_dir(
                canonical_root,
                &path,
                depth + 1,
                java_out,
                jars_out,
                skipped_symlinks,
                unreadable,
                has_pom,
                has_gradle,
                has_gradlew,
                has_mvnw,
            )?;
        } else if meta.is_file() {
            if rel == "pom.xml" {
                *has_pom = true;
            } else if rel == "build.gradle" || rel == "build.gradle.kts" {
                *has_gradle = true;
            } else if rel == "gradlew" || rel == "gradlew.bat" {
                *has_gradlew = true;
            } else if rel == "mvnw" || rel == "mvnw.cmd" {
                *has_mvnw = true;
            } else if name.ends_with(".jar") {
                jars_out.push(path);
            } else if name.ends_with(".java") {
                match fs::read(&path) {
                    Ok(bytes) => {
                        let text = String::from_utf8_lossy(&bytes)
                            .trim_start_matches('\u{feff}')
                            .to_owned();
                        java_out.insert(rel, (path, text));
                    }
                    Err(e) => unreadable.push((rel, e.to_string())),
                }
            }
        }
    }
    Ok(())
}
