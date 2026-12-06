//! Lark SmartBuild — Rust-powered Java compilation engine and virtual project infrastructure.

pub mod cache;
pub mod compiler;
pub mod dependencies;
pub mod diagnostics;
pub mod discovery;
pub mod export;
pub mod hash;
pub mod java_runtime;
pub mod json;
pub mod model;
pub mod packages;
pub mod parser;
pub mod recovery;
pub mod source_map;
pub mod symbols;
pub mod verification;
pub mod virtual_sources;

use std::collections::BTreeMap;
use std::path::Path;

use crate::cache::read_last_good_info;
use crate::compiler::BuildResult;
use crate::discovery::discover_workspace;
use crate::export::export_standard_project;
use crate::java_runtime::discover_jdk;
use crate::json::{obj, JsonValue};
use crate::model::{BuildRequest, SourceMap};
use crate::recovery::compile_with_bounded_recovery;
use crate::symbols::SymbolIndex;
use crate::verification::{run_verification, VerifyReport};

pub fn build_project(req: &BuildRequest) -> BuildResult {
    compile_with_bounded_recovery(req)
}

pub fn verify_project(req: &BuildRequest) -> VerifyReport {
    run_verification(req)
}

pub fn plan_symbols(
    project_dir: &Path,
    overlays: &BTreeMap<String, String>,
) -> Result<JsonValue, String> {
    let disc = discover_workspace(project_dir, overlays)?;
    let sym = SymbolIndex::build(&disc.sources, None);
    let rt_json = discover_jdk(None)
        .map(|rt| rt.to_json())
        .unwrap_or(JsonValue::Null);
    let last_good = read_last_good_info(project_dir);
    Ok(obj(vec![
        ("ok", JsonValue::Bool(true)),
        ("symbols", sym.to_json()),
        ("runtime", rt_json),
        ("hasPomXml", JsonValue::Bool(disc.has_pom_xml)),
        ("hasGradle", JsonValue::Bool(disc.has_gradle)),
        ("jarCount", JsonValue::Num(disc.jar_files.len() as f64)),
        (
            "sourceRoots",
            JsonValue::Arr(
                disc.detected_source_roots
                    .into_iter()
                    .map(JsonValue::Str)
                    .collect(),
            ),
        ),
        ("lastGood", last_good),
    ]))
}

pub fn export_project(
    project_dir: &Path,
    destination: Option<&Path>,
    overlays: &BTreeMap<String, String>,
    verify_with_javac: bool,
    preview_only: bool,
) -> Result<JsonValue, String> {
    export_standard_project(
        project_dir,
        destination,
        overlays,
        verify_with_javac,
        preview_only,
    )
    .map(|res| res.to_json())
}

pub fn last_good_status(project_dir: &Path) -> JsonValue {
    read_last_good_info(project_dir)
}

pub fn map_source_location(
    sm: &SourceMap,
    virtual_file: &str,
    line: usize,
    col: usize,
) -> (String, usize, usize, bool) {
    sm.map_virtual_to_original(virtual_file, line, col)
}
