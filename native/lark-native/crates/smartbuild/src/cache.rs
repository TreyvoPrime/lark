//! Content-addressed build cache and explicit last-successful-build snapshot tracking.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::hash::Sha256;
use crate::json::{obj, parse, JsonValue};
use crate::model::{BuildMode, JavaRuntimeInfo};

#[derive(Debug, Clone)]
pub struct CacheFingerprintInput<'a> {
    pub runtime: &'a JavaRuntimeInfo,
    pub mode: BuildMode,
    pub release_target: u32,
    pub debug_info: bool,
    pub lint: bool,
    pub include_tests: bool,
    pub classpath_fingerprint: &'a str,
    pub vsrc_fingerprint: &'a str,
}

impl<'a> CacheFingerprintInput<'a> {
    pub fn digest(&self) -> String {
        let mut h = Sha256::new();
        h.update_str(&self.runtime.javac_path.to_string_lossy());
        h.update_str(&self.runtime.version_string);
        h.update_str(self.mode.as_str());
        h.update(&self.release_target.to_le_bytes());
        h.update(&[
            self.debug_info as u8,
            self.lint as u8,
            self.include_tests as u8,
        ]);
        h.update_str(self.classpath_fingerprint);
        h.update_str(self.vsrc_fingerprint);
        h.finalize_hex()
    }
}

pub fn build_root(project_dir: &Path) -> PathBuf {
    project_dir.join(".lark-smartbuild")
}

pub fn classes_dir(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("classes")
}

pub fn vsrc_dir(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("vsrc")
}

pub fn args_dir(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("args")
}

pub fn cache_state_file(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("build-state.json")
}

pub fn last_good_classes_dir(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("last-good-classes")
}

pub fn last_good_meta_file(project_dir: &Path) -> PathBuf {
    build_root(project_dir).join("last-good.json")
}

pub fn count_class_files(dir: &Path) -> usize {
    fn walk(d: &Path, count: &mut usize) {
        let Ok(rd) = fs::read_dir(d) else {
            return;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                walk(&p, count);
            } else if p.extension().and_then(|e| e.to_str()) == Some("class") {
                *count += 1;
            }
        }
    }
    let mut c = 0;
    walk(dir, &mut c);
    c
}

pub fn main_class_exists(classes: &Path, qualified_main: &str) -> bool {
    if qualified_main.trim().is_empty() {
        return count_class_files(classes) > 0;
    }
    let rel = format!("{}.class", qualified_main.replace('.', "/"));
    classes.join(rel).is_file()
}

pub fn check_warm_cache_hit(
    project_dir: &Path,
    expected_fingerprint: &str,
    main_class: &str,
) -> bool {
    let classes = classes_dir(project_dir);
    let state_file = cache_state_file(project_dir);
    if !classes.is_dir() || !state_file.is_file() {
        return false;
    }
    let Ok(raw) = fs::read_to_string(&state_file) else {
        return false;
    };
    let Ok(parsed) = parse(&raw) else {
        return false;
    };
    let stored_fp = parsed
        .get("fingerprint")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let stored_ok = parsed
        .get("success")
        .and_then(JsonValue::as_bool)
        .unwrap_or(false);
    stored_ok && stored_fp == expected_fingerprint && main_class_exists(&classes, main_class)
}

pub fn save_cache_state(
    project_dir: &Path,
    fingerprint: &str,
    success: bool,
    main_class: &str,
    classpath: &str,
) {
    let root = build_root(project_dir);
    let _ = fs::create_dir_all(&root);
    let payload = obj(vec![
        ("fingerprint", JsonValue::Str(fingerprint.to_owned())),
        ("success", JsonValue::Bool(success)),
        ("mainClass", JsonValue::Str(main_class.to_owned())),
        ("classpath", JsonValue::Str(classpath.to_owned())),
        (
            "classFiles",
            JsonValue::Num(count_class_files(&classes_dir(project_dir)) as f64),
        ),
    ]);
    let state_file = cache_state_file(project_dir);
    let tmp = state_file.with_extension("json.tmp");
    if fs::write(&tmp, payload.to_json_string()).is_ok() {
        let _ = fs::rename(&tmp, &state_file);
    }
}

pub fn save_last_good_snapshot(project_dir: &Path, main_class: &str, classpath: &str) {
    let classes = classes_dir(project_dir);
    let dst = last_good_classes_dir(project_dir);
    if !classes.is_dir() {
        return;
    }
    let _ = fs::remove_dir_all(&dst);
    if copy_tree(&classes, &dst).is_ok() {
        let meta = obj(vec![
            ("available", JsonValue::Bool(true)),
            ("mainClass", JsonValue::Str(main_class.to_owned())),
            ("classpath", JsonValue::Str(classpath.to_owned())),
            (
                "classesDir",
                JsonValue::Str(dst.to_string_lossy().into_owned()),
            ),
        ]);
        let _ = fs::write(last_good_meta_file(project_dir), meta.to_json_string());
    }
}

pub fn read_last_good_info(project_dir: &Path) -> JsonValue {
    let meta_file = last_good_meta_file(project_dir);
    let dst = last_good_classes_dir(project_dir);
    if meta_file.is_file() && dst.is_dir() && count_class_files(&dst) > 0 {
        if let Ok(raw) = fs::read_to_string(&meta_file) {
            if let Ok(v) = parse(&raw) {
                return v;
            }
        }
    }
    let mut map = BTreeMap::new();
    map.insert("available".to_owned(), JsonValue::Bool(false));
    JsonValue::Obj(map)
}

pub fn invalidate_build_dir(project_dir: &Path) {
    for sub in ["classes", "vsrc", "args"] {
        let p = build_root(project_dir).join(sub);
        if p.exists() {
            let _ = fs::remove_dir_all(&p);
        }
    }
    let _ = fs::remove_file(cache_state_file(project_dir));
}

pub fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_tree(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target)?;
        }
    }
    Ok(())
}
