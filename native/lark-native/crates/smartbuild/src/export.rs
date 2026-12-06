//! "Export as Standard Java Project" — produces a clean javac-compatible copy without touching the original.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::compiler::execute_compile_once;
use crate::discovery::discover_workspace;
use crate::json::{obj, JsonValue};
use crate::model::{BuildIntent, BuildMode, BuildRequest};
use crate::packages::expected_virtual_path;
use crate::symbols::SymbolIndex;
use crate::virtual_sources::materialize_workspace;

#[derive(Debug, Clone)]
pub struct ExportFileAction {
    pub action: String,
    pub original_path: String,
    pub exported_path: String,
    pub reason: String,
}

impl ExportFileAction {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("action", JsonValue::Str(self.action.clone())),
            ("originalPath", JsonValue::Str(self.original_path.clone())),
            ("exportedPath", JsonValue::Str(self.exported_path.clone())),
            ("reason", JsonValue::Str(self.reason.clone())),
        ])
    }
}

#[derive(Debug, Clone)]
pub struct ExportResult {
    pub ok: bool,
    pub destination_dir: String,
    pub actions: Vec<ExportFileAction>,
    pub non_java_copied: usize,
    pub clean_javac_verified: bool,
    pub verify_message: String,
}

impl ExportResult {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("ok", JsonValue::Bool(self.ok)),
            (
                "destinationDir",
                JsonValue::Str(self.destination_dir.clone()),
            ),
            (
                "actions",
                JsonValue::Arr(self.actions.iter().map(|a| a.to_json()).collect()),
            ),
            ("nonJavaCopied", JsonValue::Num(self.non_java_copied as f64)),
            (
                "cleanJavacVerified",
                JsonValue::Bool(self.clean_javac_verified),
            ),
            ("verifyMessage", JsonValue::Str(self.verify_message.clone())),
        ])
    }
}

fn copy_non_java_assets(
    src_root: &Path,
    dir: &Path,
    dst_root: &Path,
    count: &mut usize,
) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Read dir failed: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.')
            || matches!(
                name_str.as_ref(),
                "out" | "bin" | "target" | "build" | "dist" | "node_modules"
            )
        {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            copy_non_java_assets(src_root, &p, dst_root, count)?;
        } else if meta.is_file() && !name_str.ends_with(".java") && !name_str.ends_with(".class") {
            let rel = p.strip_prefix(src_root).map_err(|e| e.to_string())?;
            let target = dst_root.join(rel);
            if let Some(par) = target.parent() {
                fs::create_dir_all(par).map_err(|e| e.to_string())?;
            }
            fs::copy(&p, &target)
                .map_err(|e| format!("Copy failed '{}': {e}", target.display()))?;
            *count += 1;
        }
    }
    Ok(())
}

pub fn export_standard_project(
    project_dir: &Path,
    destination: Option<&Path>,
    overlays: &BTreeMap<String, String>,
    verify_with_javac: bool,
    preview_only: bool,
) -> Result<ExportResult, String> {
    let discovery = discover_workspace(project_dir, overlays)?;
    let symbols = SymbolIndex::build(&discovery.sources, None);

    let default_dest = {
        let name = project_dir
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("project");
        project_dir
            .parent()
            .unwrap_or(project_dir)
            .join(format!("{name}-standard"))
    };
    let dest_dir: PathBuf = destination.map(|p| p.to_path_buf()).unwrap_or(default_dest);

    let canonical_src = fs::canonicalize(project_dir).unwrap_or_else(|_| project_dir.to_path_buf());
    if dest_dir == canonical_src || dest_dir == project_dir {
        return Err("Export destination must be a new folder so the original workspace is never overwritten.".to_owned());
    }

    // Use a temporary staging area inside build root so materialize_workspace prepares clean standard layout
    let stage_vsrc = crate::cache::build_root(project_dir).join("export-stage-vsrc");
    let mat = materialize_workspace(
        project_dir,
        &stage_vsrc,
        &discovery.sources,
        &symbols,
        BuildMode::SmartBuild,
        true,
        true,
        "",
    )?;

    let mut actions = Vec::new();
    for vrel in &mat.virtual_rel_paths {
        let orig = mat
            .source_map
            .by_virtual_file
            .get(vrel)
            .map(|u| u.original_file.clone())
            .unwrap_or_else(|| vrel.clone());
        let exported_rel = format!("src/{vrel}");
        let pkg = symbols
            .units
            .get(&orig)
            .and_then(|u| u.package.as_ref())
            .map(|p| p.name.as_str())
            .unwrap_or("");
        let public_count = symbols
            .units
            .get(&orig)
            .map(|u| u.types.iter().filter(|t| t.is_public).count())
            .unwrap_or(0);
        let action_kind = if public_count > 1 {
            "split-public-class"
        } else if expected_virtual_path(
            pkg,
            orig.rsplit('/')
                .next()
                .unwrap_or(&orig)
                .strip_suffix(".java")
                .unwrap_or(&orig),
        ) != *vrel
        {
            "rename-or-relocate"
        } else if orig != exported_rel {
            "move-to-src"
        } else {
            "keep"
        };
        actions.push(ExportFileAction {
            action: action_kind.to_owned(),
            original_path: orig,
            exported_path: exported_rel,
            reason: "Matches javac filename and package hierarchy rules".to_owned(),
        });
    }

    if preview_only {
        let _ = fs::remove_dir_all(&stage_vsrc);
        return Ok(ExportResult {
            ok: true,
            destination_dir: dest_dir.to_string_lossy().into_owned(),
            actions,
            non_java_copied: 0,
            clean_javac_verified: false,
            verify_message: "Preview ready (no files written yet).".to_owned(),
        });
    }

    if dest_dir.exists() {
        fs::remove_dir_all(&dest_dir).map_err(|e| {
            format!(
                "Cannot replace existing export folder '{}': {e}",
                dest_dir.display()
            )
        })?;
    }
    fs::create_dir_all(dest_dir.join("src")).map_err(|e| {
        format!(
            "Cannot create export src directory '{}': {e}",
            dest_dir.display()
        )
    })?;

    for vrel in &mat.virtual_rel_paths {
        let src_file = stage_vsrc.join(vrel);
        let dst_file = dest_dir.join("src").join(vrel);
        if let Some(p) = dst_file.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::copy(&src_file, &dst_file)
            .map_err(|e| format!("Failed copying '{}': {e}", dst_file.display()))?;
    }
    let _ = fs::remove_dir_all(&stage_vsrc);

    let mut non_java_copied = 0usize;
    copy_non_java_assets(project_dir, project_dir, &dest_dir, &mut non_java_copied)?;

    let mut verified = false;
    let mut verify_msg = "Exported without javac verification.".to_owned();
    if verify_with_javac {
        let check_req = BuildRequest {
            project_dir: dest_dir.clone(),
            overlays: BTreeMap::new(),
            mode: BuildMode::StandardJava,
            intent: BuildIntent::Compile,
            main_class: String::new(),
            jdk_override: None,
            extra_jars: Vec::new(),
            release_target: None,
            clean_rebuild: true,
            debug_info: false,
            lint: false,
            include_tests: false,
            timeout_secs: 45,
            jvm_classpath_out: Some(dest_dir.join("out")),
        };
        let res = execute_compile_once(&check_req);
        verified = res.ok;
        verify_msg = if res.ok {
            "Verified: standard javac compiles the exported project cleanly in Standard Java Mode."
                .to_owned()
        } else {
            format!(
                "Exported files compiled with issues: {}",
                res.summary_message
            )
        };
    }

    Ok(ExportResult {
        ok: true,
        destination_dir: dest_dir.to_string_lossy().into_owned(),
        actions,
        non_java_copied,
        clean_javac_verified: verified,
        verify_message: verify_msg,
    })
}
