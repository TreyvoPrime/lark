use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;
use std::time::Instant;

use crate::json_lite::JsonValue;

const SKIP_DIRS: [&str; 8] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    "out",
    "build",
    ".venv",
    ".cache",
];
const SKIP_EXTS: [&str; 17] = [
    "exe", "dll", "so", "dylib", "jar", "zip", "wasm", "png", "jpg", "jpeg", "gif", "ico", "pdf",
    "class", "lib", "pdb", "bin",
];
const MAX_SEARCH_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_RESULTS: usize = 300;

fn should_skip_dir(name: &str) -> bool {
    name.starts_with('.') || SKIP_DIRS.contains(&name)
}

fn is_binary_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| SKIP_EXTS.iter().any(|b| b.eq_ignore_ascii_case(ext)))
}

fn collect_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, std::path::PathBuf)>,
) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return Ok(()),
    };
    let mut sorted: Vec<std::path::PathBuf> =
        entries.filter_map(Result::ok).map(|e| e.path()).collect();
    sorted.sort();
    for path in sorted {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        if meta.is_dir() {
            if !should_skip_dir(name) {
                collect_files(root, &path, out)?;
            }
        } else if meta.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel_slash = rel.to_string_lossy().replace('\\', "/");
                out.push((rel_slash, path));
            }
        }
    }
    Ok(())
}

pub fn list_project_files(root: &Path) -> io::Result<JsonValue> {
    let start = Instant::now();
    let mut files = Vec::new();
    collect_files(root, root, &mut files)?;
    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;

    let mut obj = BTreeMap::new();
    obj.insert("count".to_owned(), JsonValue::Num(files.len() as f64));
    obj.insert("elapsedMs".to_owned(), JsonValue::Num(elapsed_ms));
    obj.insert(
        "files".to_owned(),
        JsonValue::Arr(
            files
                .into_iter()
                .map(|(rel, _)| JsonValue::Str(rel))
                .collect(),
        ),
    );
    Ok(JsonValue::Obj(obj))
}

pub fn search_project(root: &Path, query: &str, case_sensitive: bool) -> io::Result<JsonValue> {
    let start = Instant::now();
    let mut files = Vec::new();
    collect_files(root, root, &mut files)?;

    let mut matches = Vec::new();
    let mut scanned = 0usize;
    let mut skipped = 0usize;
    let q_cmp = if case_sensitive {
        query.to_owned()
    } else {
        query.to_lowercase()
    };

    if !q_cmp.is_empty() {
        let mut line_scratch = String::new();
        'outer: for (rel, path) in &files {
            if is_binary_ext(path) {
                skipped += 1;
                continue;
            }
            let Ok(meta) = fs::metadata(path) else {
                skipped += 1;
                continue;
            };
            if meta.len() > MAX_SEARCH_FILE_BYTES {
                skipped += 1;
                continue;
            }
            let Ok(bytes) = fs::read(path) else {
                skipped += 1;
                continue;
            };
            if bytes.get(..512).unwrap_or(&bytes).contains(&0) {
                skipped += 1;
                continue;
            }
            let Ok(text) = std::str::from_utf8(&bytes) else {
                skipped += 1;
                continue;
            };
            // Fast whole-file skip before splitting into lines
            if case_sensitive && !text.contains(&q_cmp) {
                scanned += 1;
                continue;
            }
            scanned += 1;
            for (idx, line) in text.lines().enumerate() {
                let col_opt = if case_sensitive {
                    line.find(&q_cmp)
                } else {
                    line_scratch.clear();
                    for ch in line.chars() {
                        for lc in ch.to_lowercase() {
                            line_scratch.push(lc);
                        }
                    }
                    line_scratch.find(&q_cmp)
                };
                if let Some(byte_col) = col_opt {
                    let preview: String = line.trim().chars().take(180).collect();
                    let mut m = BTreeMap::new();
                    m.insert("path".to_owned(), JsonValue::Str(rel.clone()));
                    m.insert("line".to_owned(), JsonValue::Num((idx + 1) as f64));
                    m.insert("column".to_owned(), JsonValue::Num((byte_col + 1) as f64));
                    m.insert("preview".to_owned(), JsonValue::Str(preview));
                    matches.push(JsonValue::Obj(m));
                    if matches.len() >= MAX_RESULTS {
                        break 'outer;
                    }
                }
            }
        }
    }

    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    let mut out = BTreeMap::new();
    out.insert("matches".to_owned(), JsonValue::Arr(matches));
    out.insert("totalFiles".to_owned(), JsonValue::Num(files.len() as f64));
    out.insert("scannedFiles".to_owned(), JsonValue::Num(scanned as f64));
    out.insert("skippedFiles".to_owned(), JsonValue::Num(skipped as f64));
    out.insert("elapsedMs".to_owned(), JsonValue::Num(elapsed_ms));
    Ok(JsonValue::Obj(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_utf8_files_and_skips_binary() {
        let root = std::env::temp_dir().join(format!("lark-search-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("src/Main.java"),
            "public class Main {\n  int score = 42;\n}\n",
        )
        .unwrap();
        fs::write(root.join("icon.bin"), b"\x00\x01\x02score").unwrap();

        let res = search_project(&root, "SCORE", false).unwrap();
        let hits = res.get("matches").and_then(JsonValue::as_arr).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(
            hits[0].get("path").and_then(JsonValue::as_str),
            Some("src/Main.java")
        );
        let _ = fs::remove_dir_all(&root);
    }
}
