//! Core normalized SmartBuild domain models and JSON serialization.

use std::collections::BTreeMap;
use std::path::PathBuf;

use crate::json::{obj, JsonValue};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BuildMode {
    SmartBuild,
    StandardJava,
}

impl BuildMode {
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "standard" | "standard_java" | "standard-java" | "standardjava" => Self::StandardJava,
            _ => Self::SmartBuild,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SmartBuild => "smartbuild",
            Self::StandardJava => "standard",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BuildIntent {
    Compile,
    Check,
    DebugCompile,
    TestCompile,
}

impl BuildIntent {
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "check" => Self::Check,
            "debug" | "debug_compile" => Self::DebugCompile,
            "test" | "test_compile" => Self::TestCompile,
            _ => Self::Compile,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Compile => "compile",
            Self::Check => "check",
            Self::DebugCompile => "debug",
            Self::TestCompile => "test",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCategory {
    None,
    CodeError,
    ProjectConfigurationError,
    DependencyError,
    JavaEnvironmentError,
    SmartBuildTransformationError,
    LarkInternalError,
    BuildCancelled,
    BuildTimeout,
}

impl ErrorCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::None => "NONE",
            Self::CodeError => "CODE_ERROR",
            Self::ProjectConfigurationError => "PROJECT_CONFIGURATION_ERROR",
            Self::DependencyError => "DEPENDENCY_ERROR",
            Self::JavaEnvironmentError => "JAVA_ENVIRONMENT_ERROR",
            Self::SmartBuildTransformationError => "SMARTBUILD_TRANSFORMATION_ERROR",
            Self::LarkInternalError => "LARK_INTERNAL_ERROR",
            Self::BuildCancelled => "BUILD_CANCELLED",
            Self::BuildTimeout => "BUILD_TIMEOUT",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnostic {
    pub file: String,
    pub virtual_file: String,
    pub line: usize,
    pub column: usize,
    pub virtual_line: usize,
    pub virtual_column: usize,
    pub severity: String,
    pub category: ErrorCategory,
    pub message: String,
    pub plain: String,
    pub hint: String,
    pub stage: String,
    pub mapped: bool,
}

impl Diagnostic {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("file", JsonValue::Str(self.file.clone())),
            ("virtualFile", JsonValue::Str(self.virtual_file.clone())),
            ("line", JsonValue::Num(self.line as f64)),
            ("column", JsonValue::Num(self.column as f64)),
            ("virtualLine", JsonValue::Num(self.virtual_line as f64)),
            ("virtualColumn", JsonValue::Num(self.virtual_column as f64)),
            ("severity", JsonValue::Str(self.severity.clone())),
            (
                "category",
                JsonValue::Str(self.category.as_str().to_owned()),
            ),
            ("message", JsonValue::Str(self.message.clone())),
            ("plain", JsonValue::Str(self.plain.clone())),
            ("hint", JsonValue::Str(self.hint.clone())),
            ("stage", JsonValue::Str(self.stage.clone())),
            ("mapped", JsonValue::Bool(self.mapped)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub code: String,
    pub file: String,
    pub message: String,
    pub hint: String,
}

impl Notice {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("code", JsonValue::Str(self.code.clone())),
            ("file", JsonValue::Str(self.file.clone())),
            ("message", JsonValue::Str(self.message.clone())),
            ("hint", JsonValue::Str(self.hint.clone())),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EntryPoint {
    pub class_name: String,
    pub qualified_name: String,
    pub file: String,
    pub line: usize,
    pub signature: String,
    pub is_named_main: bool,
    pub java21_compact_main: bool,
}

impl EntryPoint {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("className", JsonValue::Str(self.class_name.clone())),
            ("qualifiedName", JsonValue::Str(self.qualified_name.clone())),
            ("file", JsonValue::Str(self.file.clone())),
            ("line", JsonValue::Num(self.line as f64)),
            ("signature", JsonValue::Str(self.signature.clone())),
            ("isNamedMain", JsonValue::Bool(self.is_named_main)),
            (
                "java21CompactMain",
                JsonValue::Bool(self.java21_compact_main),
            ),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JavaTypeSummary {
    pub name: String,
    pub qualified_name: String,
    pub kind: String,
    pub is_public: bool,
    pub is_abstract: bool,
    pub line: usize,
    pub col: usize,
    pub start_byte: usize,
    pub end_byte: usize,
    pub decl_start_byte: usize,
    pub extends_names: Vec<String>,
    pub implements_names: Vec<String>,
    pub has_main: bool,
    pub main_line: usize,
    pub java21_compact_main: bool,
    pub top_level: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportDecl {
    pub path: String,
    pub is_static: bool,
    pub is_wildcard: bool,
    pub line: usize,
    pub start_byte: usize,
    pub end_byte: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageDecl {
    pub name: String,
    pub line: usize,
    pub start_byte: usize,
    pub end_byte: usize,
}

#[derive(Debug, Clone)]
pub struct ParsedUnit {
    pub rel_path: String,
    pub content_hash: String,
    pub package: Option<PackageDecl>,
    pub imports: Vec<ImportDecl>,
    pub types: Vec<JavaTypeSummary>,
    pub is_module_info: bool,
    pub has_junit: bool,
    pub brace_balance: i32,
    pub unclosed_literal: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceSegment {
    pub virtual_start_line: usize,
    pub virtual_end_line: usize,
    pub original_file: String,
    pub original_start_line: usize,
    pub original_end_line: usize,
    pub col_offset: isize,
}

#[derive(Debug, Clone)]
pub struct VirtualUnitMapping {
    pub virtual_file: String,
    pub original_file: String,
    pub qualified_name: String,
    pub identity: bool,
    pub segments: Vec<SourceSegment>,
}

#[derive(Debug, Clone, Default)]
pub struct SourceMap {
    pub by_virtual_file: BTreeMap<String, VirtualUnitMapping>,
    pub by_original_file: BTreeMap<String, Vec<String>>,
    pub class_to_original_file: BTreeMap<String, String>,
    pub class_to_virtual_file: BTreeMap<String, String>,
}

#[derive(Debug, Clone)]
pub struct JavaRuntimeInfo {
    pub java_home: PathBuf,
    pub javac_path: PathBuf,
    pub java_path: PathBuf,
    pub jdb_path: Option<PathBuf>,
    pub version_string: String,
    pub major_version: u32,
    pub source_desc: String,
}

impl JavaRuntimeInfo {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            (
                "javaHome",
                JsonValue::Str(self.java_home.to_string_lossy().into_owned()),
            ),
            (
                "javacPath",
                JsonValue::Str(self.javac_path.to_string_lossy().into_owned()),
            ),
            (
                "javaPath",
                JsonValue::Str(self.java_path.to_string_lossy().into_owned()),
            ),
            (
                "jdbPath",
                JsonValue::Str(
                    self.jdb_path
                        .as_ref()
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                ),
            ),
            ("version", JsonValue::Str(self.version_string.clone())),
            ("majorVersion", JsonValue::Num(self.major_version as f64)),
            ("source", JsonValue::Str(self.source_desc.clone())),
        ])
    }
}

#[derive(Debug, Clone)]
pub struct BuildRequest {
    pub project_dir: PathBuf,
    pub overlays: BTreeMap<String, String>,
    pub mode: BuildMode,
    pub intent: BuildIntent,
    pub main_class: String,
    pub jdk_override: Option<PathBuf>,
    pub extra_jars: Vec<PathBuf>,
    pub release_target: Option<u32>,
    pub clean_rebuild: bool,
    pub debug_info: bool,
    pub lint: bool,
    pub include_tests: bool,
    pub timeout_secs: u64,
    pub jvm_classpath_out: Option<PathBuf>,
}

impl BuildRequest {
    pub fn from_json(v: &JsonValue) -> Result<Self, String> {
        let project_str = v
            .get("projectDir")
            .and_then(JsonValue::as_str)
            .ok_or_else(|| "missing projectDir".to_owned())?;
        let mut overlays = BTreeMap::new();
        if let Some(ov) = v.get("overlays").and_then(JsonValue::as_obj) {
            for (k, val) in ov {
                if let Some(text) = val.as_str() {
                    overlays.insert(k.replace('\\', "/"), text.to_owned());
                }
            }
        }
        let mut extra_jars = Vec::new();
        if let Some(jars) = v.get("extraJars").and_then(JsonValue::as_arr) {
            for j in jars {
                if let Some(s) = j.as_str() {
                    if !s.trim().is_empty() {
                        extra_jars.push(PathBuf::from(s));
                    }
                }
            }
        }
        let jdk_override = v
            .get("jdkOverride")
            .and_then(JsonValue::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from);
        let release_target = v
            .get("releaseTarget")
            .and_then(JsonValue::as_u64)
            .filter(|&n| (8..=30).contains(&n))
            .map(|n| n as u32);
        let mode = v
            .get("mode")
            .and_then(JsonValue::as_str)
            .map(BuildMode::from_str)
            .unwrap_or(BuildMode::SmartBuild);
        let intent = v
            .get("intent")
            .and_then(JsonValue::as_str)
            .map(BuildIntent::from_str)
            .unwrap_or(BuildIntent::Compile);
        let timeout_secs = v
            .get("timeoutSecs")
            .and_then(JsonValue::as_u64)
            .filter(|&t| t > 0 && t <= 600)
            .unwrap_or(45);
        let out_dir = v
            .get("outputDir")
            .and_then(JsonValue::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from);

        Ok(Self {
            project_dir: PathBuf::from(project_str),
            overlays,
            mode,
            intent,
            main_class: v
                .get("mainClass")
                .and_then(JsonValue::as_str)
                .unwrap_or("")
                .trim()
                .to_owned(),
            jdk_override,
            extra_jars,
            release_target,
            clean_rebuild: v.get("clean").and_then(JsonValue::as_bool).unwrap_or(false),
            debug_info: v
                .get("debugInfo")
                .and_then(JsonValue::as_bool)
                .unwrap_or(matches!(intent, BuildIntent::DebugCompile)),
            lint: v
                .get("lint")
                .and_then(JsonValue::as_bool)
                .unwrap_or(matches!(intent, BuildIntent::Check)),
            include_tests: v
                .get("includeTests")
                .and_then(JsonValue::as_bool)
                .unwrap_or(matches!(intent, BuildIntent::TestCompile)),
            timeout_secs,
            jvm_classpath_out: out_dir,
        })
    }
}

#[derive(Debug, Clone)]
pub struct VerifyStage {
    pub id: String,
    pub title: String,
    pub ok: bool,
    pub skipped: bool,
    pub category: ErrorCategory,
    pub duration_ms: f64,
    pub detail: String,
    pub action_hint: String,
}

impl VerifyStage {
    pub fn to_json(&self) -> JsonValue {
        obj(vec![
            ("id", JsonValue::Str(self.id.clone())),
            ("title", JsonValue::Str(self.title.clone())),
            ("ok", JsonValue::Bool(self.ok)),
            ("skipped", JsonValue::Bool(self.skipped)),
            (
                "category",
                JsonValue::Str(self.category.as_str().to_owned()),
            ),
            ("durationMs", JsonValue::Num(self.duration_ms)),
            ("detail", JsonValue::Str(self.detail.clone())),
            ("actionHint", JsonValue::Str(self.action_hint.clone())),
        ])
    }
}
