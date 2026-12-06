//! Response @argfile generation, javac process management, timeout/cancellation, and result building.

use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::cache::{
    args_dir, check_warm_cache_hit, classes_dir, save_cache_state, save_last_good_snapshot,
    CacheFingerprintInput,
};
use crate::dependencies::resolve_dependencies;
use crate::diagnostics::{parse_javac_diagnostics, rewrite_javac_output_paths};
use crate::discovery::discover_workspace;
use crate::java_runtime::discover_jdk;
use crate::json::{obj, JsonValue};
use crate::model::{
    BuildIntent, BuildMode, BuildRequest, Diagnostic, EntryPoint, ErrorCategory, JavaRuntimeInfo,
    Notice, SourceMap,
};
use crate::packages::validate_symbols;
use crate::symbols::SymbolIndex;
use crate::virtual_sources::materialize_workspace;

#[derive(Debug, Clone)]
pub struct BuildResult {
    pub ok: bool,
    pub cache_hit: bool,
    pub exit_code: i32,
    pub mode: BuildMode,
    pub intent: BuildIntent,
    pub primary_category: ErrorCategory,
    pub summary_message: String,
    pub runtime: Option<JavaRuntimeInfo>,
    pub selected_main: String,
    pub entry_points: Vec<EntryPoint>,
    pub diagnostics: Vec<Diagnostic>,
    pub notices: Vec<Notice>,
    pub source_map: SourceMap,
    pub classes_dir: String,
    pub vsrc_dir: String,
    pub classpath: String,
    pub argfile_path: String,
    pub mapped_compiler_output: String,
    pub raw_compiler_output: String,
    pub discovery_ms: f64,
    pub parse_ms: f64,
    pub materialize_ms: f64,
    pub compile_ms: f64,
    pub total_ms: f64,
    pub recovered_from_infra: bool,
}

impl BuildResult {
    pub fn to_json(&self) -> JsonValue {
        let diags = self.diagnostics.iter().map(|d| d.to_json()).collect();
        let notices = self.notices.iter().map(|n| n.to_json()).collect();
        let entries = self.entry_points.iter().map(|e| e.to_json()).collect();
        obj(vec![
            ("ok", JsonValue::Bool(self.ok)),
            ("cacheHit", JsonValue::Bool(self.cache_hit)),
            ("exitCode", JsonValue::Num(self.exit_code as f64)),
            ("mode", JsonValue::Str(self.mode.as_str().to_owned())),
            ("intent", JsonValue::Str(self.intent.as_str().to_owned())),
            (
                "category",
                JsonValue::Str(self.primary_category.as_str().to_owned()),
            ),
            ("summary", JsonValue::Str(self.summary_message.clone())),
            (
                "runtime",
                self.runtime
                    .as_ref()
                    .map(|r| r.to_json())
                    .unwrap_or(JsonValue::Null),
            ),
            ("selectedMain", JsonValue::Str(self.selected_main.clone())),
            ("entryPoints", JsonValue::Arr(entries)),
            ("diagnostics", JsonValue::Arr(diags)),
            ("notices", JsonValue::Arr(notices)),
            ("sourceMap", self.source_map.to_json()),
            ("classesDir", JsonValue::Str(self.classes_dir.clone())),
            ("vsrcDir", JsonValue::Str(self.vsrc_dir.clone())),
            ("classpath", JsonValue::Str(self.classpath.clone())),
            ("argfilePath", JsonValue::Str(self.argfile_path.clone())),
            (
                "compilerOutput",
                JsonValue::Str(self.mapped_compiler_output.clone()),
            ),
            (
                "rawCompilerOutput",
                JsonValue::Str(self.raw_compiler_output.clone()),
            ),
            (
                "recoveredFromInfra",
                JsonValue::Bool(self.recovered_from_infra),
            ),
            (
                "timingsMs",
                obj(vec![
                    ("discovery", JsonValue::Num(self.discovery_ms)),
                    ("parse", JsonValue::Num(self.parse_ms)),
                    ("materialize", JsonValue::Num(self.materialize_ms)),
                    ("compile", JsonValue::Num(self.compile_ms)),
                    ("total", JsonValue::Num(self.total_ms)),
                ]),
            ),
        ])
    }
}

fn quote_argfile_item(s: &str) -> String {
    let escaped = s.replace('\\', "\\\\").replace('"', "\\\"");
    if s.contains(' ') || s.contains('\t') || s.contains('"') || s.contains('#') || s.contains('\\')
    {
        format!("\"{escaped}\"")
    } else {
        s.to_owned()
    }
}

fn write_javac_argfile(
    args_dir: &Path,
    release_target: u32,
    classes_out: &Path,
    classpath: &str,
    debug_info: bool,
    lint: bool,
    source_files: &[std::path::PathBuf],
) -> Result<std::path::PathBuf, String> {
    fs::create_dir_all(args_dir).map_err(|e| {
        format!(
            "Cannot create SmartBuild args folder '{}': {e}",
            args_dir.display()
        )
    })?;
    let mut lines = Vec::new();
    lines.push("-encoding".to_owned());
    lines.push("UTF-8".to_owned());
    lines.push("--release".to_owned());
    lines.push(release_target.to_string());
    lines.push("-Xmaxerrs".to_owned());
    lines.push("50".to_owned());
    if debug_info {
        lines.push("-g".to_owned());
    }
    if lint {
        lines.push("-Xlint:unchecked".to_owned());
        lines.push("-Xlint:deprecation".to_owned());
    }
    if !classpath.is_empty() {
        lines.push("-cp".to_owned());
        lines.push(quote_argfile_item(classpath));
    }
    lines.push("-d".to_owned());
    lines.push(quote_argfile_item(&classes_out.to_string_lossy()));
    for src in source_files {
        lines.push(quote_argfile_item(&src.to_string_lossy()));
    }
    let argfile_path = args_dir.join("javac.args");
    fs::write(&argfile_path, lines.join("\n")).map_err(|e| {
        format!(
            "Failed writing javac argfile '{}': {e}",
            argfile_path.display()
        )
    })?;
    Ok(argfile_path)
}

fn run_javac_with_timeout(
    javac_path: &Path,
    work_dir: &Path,
    argfile_path: &Path,
    timeout_secs: u64,
) -> Result<(i32, String, bool), String> {
    let mut cmd = Command::new(javac_path);
    cmd.current_dir(work_dir)
        .arg("-J-Duser.language=en")
        .arg("-J-Duser.country=US")
        .arg(format!("@{}", argfile_path.to_string_lossy()))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start javac: {e}"))?;
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stdout_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });
    let err_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stderr_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(5));
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                thread::sleep(Duration::from_millis(15));
            }
            Err(e) => return Err(format!("Waiting for javac failed: {e}")),
        }
    };

    let out_str = out_handle.join().unwrap_or_default();
    let err_str = err_handle.join().unwrap_or_default();
    let combined = if out_str.is_empty() {
        err_str
    } else if err_str.is_empty() {
        out_str
    } else {
        format!("{out_str}\n{err_str}")
    };
    let exit_code = status
        .and_then(|s| s.code())
        .unwrap_or(if timed_out { 124 } else { 1 });
    Ok((exit_code, combined, timed_out))
}

pub fn execute_compile_once(req: &BuildRequest) -> BuildResult {
    let t_total = Instant::now();
    let out_classes = req
        .jvm_classpath_out
        .clone()
        .unwrap_or_else(|| classes_dir(&req.project_dir));

    // 1. Discover JDK
    let runtime = match discover_jdk(req.jdk_override.as_deref()) {
        Ok(rt) => rt,
        Err(env_err) => {
            return BuildResult {
                ok: false,
                cache_hit: false,
                exit_code: 127,
                mode: req.mode,
                intent: req.intent,
                primary_category: env_err.category,
                summary_message: env_err.message.clone(),
                runtime: None,
                selected_main: String::new(),
                entry_points: Vec::new(),
                diagnostics: vec![Diagnostic {
                    file: String::new(),
                    virtual_file: String::new(),
                    line: 1,
                    column: 1,
                    virtual_line: 1,
                    virtual_column: 1,
                    severity: "error".to_owned(),
                    category: env_err.category,
                    message: env_err.message,
                    plain: "Java compiler toolchain (JDK) is missing or incomplete.".to_owned(),
                    hint: env_err.hint,
                    stage: "java_runtime".to_owned(),
                    mapped: false,
                }],
                notices: Vec::new(),
                source_map: SourceMap::default(),
                classes_dir: out_classes.to_string_lossy().into_owned(),
                vsrc_dir: String::new(),
                classpath: String::new(),
                argfile_path: String::new(),
                mapped_compiler_output: String::new(),
                raw_compiler_output: String::new(),
                discovery_ms: 0.0,
                parse_ms: 0.0,
                materialize_ms: 0.0,
                compile_ms: 0.0,
                total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
                recovered_from_infra: false,
            };
        }
    };

    let release_target = req.release_target.unwrap_or(runtime.major_version);

    // 2. Discover workspace
    let t_disc = Instant::now();
    let discovery = match discover_workspace(&req.project_dir, &req.overlays) {
        Ok(d) => d,
        Err(msg) => {
            return error_result(
                req,
                Some(runtime),
                &out_classes,
                ErrorCategory::ProjectConfigurationError,
                msg,
                "Verify the project directory exists and is readable.".to_owned(),
                "discovery",
                t_total,
            );
        }
    };
    let discovery_ms = t_disc.elapsed().as_secs_f64() * 1000.0;

    if discovery.sources.is_empty() {
        return error_result(
            req,
            Some(runtime),
            &out_classes,
            ErrorCategory::ProjectConfigurationError,
            "This project has no .java source files yet.".to_owned(),
            "Create a Java class with a main method to build and run.".to_owned(),
            "discovery",
            t_total,
        );
    }

    // 3. Parse & Build Symbol Index
    let t_parse = Instant::now();
    let symbols = SymbolIndex::build(&discovery.sources, None);
    let parse_ms = t_parse.elapsed().as_secs_f64() * 1000.0;

    // 4. Dependencies & JAR classpath (include JUnit when requested or referenced by sources)
    let needs_junit = req.include_tests
        || req.intent == BuildIntent::TestCompile
        || symbols.units.values().any(|u| u.has_junit);
    let deps = resolve_dependencies(&discovery.jar_files, &req.extra_jars, needs_junit);
    if !deps.issues.is_empty() {
        return BuildResult {
            ok: false,
            cache_hit: false,
            exit_code: 1,
            mode: req.mode,
            intent: req.intent,
            primary_category: ErrorCategory::DependencyError,
            summary_message: deps.issues[0].message.clone(),
            runtime: Some(runtime),
            selected_main: String::new(),
            entry_points: symbols.entry_points,
            diagnostics: deps.issues,
            notices: Vec::new(),
            source_map: SourceMap::default(),
            classes_dir: out_classes.to_string_lossy().into_owned(),
            vsrc_dir: String::new(),
            classpath: deps.classpath_string,
            argfile_path: String::new(),
            mapped_compiler_output: String::new(),
            raw_compiler_output: String::new(),
            discovery_ms,
            parse_ms,
            materialize_ms: 0.0,
            compile_ms: 0.0,
            total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
            recovered_from_infra: false,
        };
    }

    // 5. Resolve Entry Point if compile intent runs / debugs
    let selected_main = match symbols.resolve_main_class(&req.main_class, runtime.major_version) {
        Ok(Some(ep)) => ep.qualified_name,
        Ok(None) => String::new(),
        Err(msg) => {
            if matches!(req.intent, BuildIntent::Check | BuildIntent::TestCompile) {
                req.main_class.clone()
            } else {
                return BuildResult {
                    ok: false,
                    cache_hit: false,
                    exit_code: 1,
                    mode: req.mode,
                    intent: req.intent,
                    primary_category: ErrorCategory::ProjectConfigurationError,
                    summary_message: msg.clone(),
                    runtime: Some(runtime),
                    selected_main: req.main_class.clone(),
                    entry_points: symbols.entry_points,
                    diagnostics: vec![Diagnostic {
                        file: String::new(),
                        virtual_file: String::new(),
                        line: 1,
                        column: 1,
                        virtual_line: 1,
                        virtual_column: 1,
                        severity: "error".to_owned(),
                        category: ErrorCategory::ProjectConfigurationError,
                        message: msg,
                        plain: "No matching Java main class was found to run.".to_owned(),
                        hint: "Add `public static void main(String[] args)` or pick an entry point in the Run menu.".to_owned(),
                        stage: "entry_point".to_owned(),
                        mapped: false,
                    }],
                    notices: Vec::new(),
                    source_map: SourceMap::default(),
                    classes_dir: out_classes.to_string_lossy().into_owned(),
                    vsrc_dir: String::new(),
                    classpath: deps.classpath_string,
                    argfile_path: String::new(),
                    mapped_compiler_output: String::new(),
                    raw_compiler_output: String::new(),
                    discovery_ms,
                    parse_ms,
                    materialize_ms: 0.0,
                    compile_ms: 0.0,
                    total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
                    recovered_from_infra: false,
                };
            }
        }
    };

    // 6. Validate package / duplicate type collisions in SmartBuild Mode
    let pkg_val = validate_symbols(&symbols);
    let mut all_notices = pkg_val.notices;
    if req.mode == BuildMode::SmartBuild && !pkg_val.blocking_errors.is_empty() {
        return BuildResult {
            ok: false,
            cache_hit: false,
            exit_code: 1,
            mode: req.mode,
            intent: req.intent,
            primary_category: ErrorCategory::CodeError,
            summary_message: pkg_val.blocking_errors[0].message.clone(),
            runtime: Some(runtime),
            selected_main,
            entry_points: symbols.entry_points,
            diagnostics: pkg_val.blocking_errors,
            notices: all_notices,
            source_map: SourceMap::default(),
            classes_dir: out_classes.to_string_lossy().into_owned(),
            vsrc_dir: String::new(),
            classpath: deps.classpath_string,
            argfile_path: String::new(),
            mapped_compiler_output: String::new(),
            raw_compiler_output: String::new(),
            discovery_ms,
            parse_ms,
            materialize_ms: 0.0,
            compile_ms: 0.0,
            total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
            recovered_from_infra: false,
        };
    }

    // 7. Materialize virtual workspace (or direct paths in StandardJava Mode)
    let t_mat = Instant::now();
    let vsrc_root = crate::cache::vsrc_dir(&req.project_dir);
    let materialized = match materialize_workspace(
        &req.project_dir,
        &vsrc_root,
        &discovery.sources,
        &symbols,
        req.mode,
        req.include_tests,
        deps.junit_jar.is_some(),
        &selected_main,
    ) {
        Ok(m) => m,
        Err(msg) => {
            return error_result(
                req,
                Some(runtime),
                &out_classes,
                ErrorCategory::SmartBuildTransformationError,
                msg,
                "Try Clean & Rebuild or inspect file permissions in the project directory."
                    .to_owned(),
                "virtual_sources",
                t_total,
            );
        }
    };
    let materialize_ms = t_mat.elapsed().as_secs_f64() * 1000.0;
    all_notices.extend(materialized.notices.clone());

    if !materialized.issues.is_empty() {
        return BuildResult {
            ok: false,
            cache_hit: false,
            exit_code: 1,
            mode: req.mode,
            intent: req.intent,
            primary_category: ErrorCategory::CodeError,
            summary_message: materialized.issues[0].message.clone(),
            runtime: Some(runtime),
            selected_main,
            entry_points: symbols.entry_points,
            diagnostics: materialized.issues,
            notices: all_notices,
            source_map: materialized.source_map,
            classes_dir: out_classes.to_string_lossy().into_owned(),
            vsrc_dir: materialized.vsrc_root.to_string_lossy().into_owned(),
            classpath: deps.classpath_string,
            argfile_path: String::new(),
            mapped_compiler_output: String::new(),
            raw_compiler_output: String::new(),
            discovery_ms,
            parse_ms,
            materialize_ms,
            compile_ms: 0.0,
            total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
            recovered_from_infra: false,
        };
    }

    // 8. Check content-addressed cache when custom out_dir is not forced & !clean_rebuild
    let fp_input = CacheFingerprintInput {
        runtime: &runtime,
        mode: req.mode,
        release_target,
        debug_info: req.debug_info,
        lint: req.lint,
        include_tests: req.include_tests,
        classpath_fingerprint: &deps.classpath_fingerprint,
        vsrc_fingerprint: &materialized.vsrc_fingerprint,
    };
    let fingerprint = fp_input.digest();
    let allow_cache = req.jvm_classpath_out.is_none() && !req.clean_rebuild;
    if allow_cache && check_warm_cache_hit(&req.project_dir, &fingerprint, &selected_main) {
        return BuildResult {
            ok: true,
            cache_hit: true,
            exit_code: 0,
            mode: req.mode,
            intent: req.intent,
            primary_category: ErrorCategory::None,
            summary_message: "Build up to date (SmartBuild cache hit).".to_owned(),
            runtime: Some(runtime),
            selected_main,
            entry_points: symbols.entry_points,
            diagnostics: Vec::new(),
            notices: all_notices,
            source_map: materialized.source_map,
            classes_dir: out_classes.to_string_lossy().into_owned(),
            vsrc_dir: materialized.vsrc_root.to_string_lossy().into_owned(),
            classpath: deps.classpath_string,
            argfile_path: String::new(),
            mapped_compiler_output: String::new(),
            raw_compiler_output: String::new(),
            discovery_ms,
            parse_ms,
            materialize_ms,
            compile_ms: 0.0,
            total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
            recovered_from_infra: false,
        };
    }

    // 9. Clean stale classes in output dir before javac
    if out_classes.exists() {
        let _ = fs::remove_dir_all(&out_classes);
    }
    if let Err(e) = fs::create_dir_all(&out_classes) {
        return error_result(
            req,
            Some(runtime),
            &out_classes,
            ErrorCategory::ProjectConfigurationError,
            format!(
                "Cannot create build output directory '{}': {e}",
                out_classes.display()
            ),
            "Verify write permissions inside the project folder.".to_owned(),
            "output_dir",
            t_total,
        );
    }

    // 10. Generate @argfile and invoke javac
    let arg_dir = args_dir(&req.project_dir);
    let argfile_path = match write_javac_argfile(
        &arg_dir,
        release_target,
        &out_classes,
        &deps.classpath_string,
        req.debug_info,
        req.lint,
        &materialized.virtual_files,
    ) {
        Ok(p) => p,
        Err(msg) => {
            return error_result(
                req,
                Some(runtime),
                &out_classes,
                ErrorCategory::LarkInternalError,
                msg,
                "Try Clean & Rebuild.".to_owned(),
                "argfile",
                t_total,
            );
        }
    };

    let t_cmp = Instant::now();
    let (exit_code, raw_out, timed_out) = match run_javac_with_timeout(
        &runtime.javac_path,
        &req.project_dir,
        &argfile_path,
        req.timeout_secs,
    ) {
        Ok(res) => res,
        Err(msg) => {
            return error_result(
                req,
                Some(runtime),
                &out_classes,
                ErrorCategory::LarkInternalError,
                msg,
                "Run Lark Verify to inspect javac execution.".to_owned(),
                "compiler",
                t_total,
            );
        }
    };
    let compile_ms = t_cmp.elapsed().as_secs_f64() * 1000.0;

    if timed_out {
        return BuildResult {
            ok: false,
            cache_hit: false,
            exit_code: 124,
            mode: req.mode,
            intent: req.intent,
            primary_category: ErrorCategory::BuildTimeout,
            summary_message: format!("Compilation timed out after {} seconds.", req.timeout_secs),
            runtime: Some(runtime),
            selected_main,
            entry_points: symbols.entry_points,
            diagnostics: Vec::new(),
            notices: all_notices,
            source_map: materialized.source_map,
            classes_dir: out_classes.to_string_lossy().into_owned(),
            vsrc_dir: materialized.vsrc_root.to_string_lossy().into_owned(),
            classpath: deps.classpath_string,
            argfile_path: argfile_path.to_string_lossy().into_owned(),
            mapped_compiler_output: format!("Compilation timed out after {}s.\n", req.timeout_secs),
            raw_compiler_output: raw_out,
            discovery_ms,
            parse_ms,
            materialize_ms,
            compile_ms,
            total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
            recovered_from_infra: false,
        };
    }

    let parsed_diags = parse_javac_diagnostics(
        &raw_out,
        &materialized.vsrc_root,
        &req.project_dir,
        &materialized.source_map,
        req.mode,
    );
    let mapped_out =
        rewrite_javac_output_paths(&raw_out, &materialized.vsrc_root, &materialized.source_map);

    let has_errors = parsed_diags.iter().any(|d| d.severity == "error");
    let ok = exit_code == 0 && !has_errors;
    let primary_category = if ok {
        ErrorCategory::None
    } else if let Some(first_err) = parsed_diags.iter().find(|d| d.severity == "error") {
        first_err.category
    } else {
        ErrorCategory::CodeError
    };

    if ok && req.jvm_classpath_out.is_none() {
        save_cache_state(
            &req.project_dir,
            &fingerprint,
            true,
            &selected_main,
            &deps.classpath_string,
        );
        save_last_good_snapshot(&req.project_dir, &selected_main, &deps.classpath_string);
    } else if req.jvm_classpath_out.is_none() {
        save_cache_state(
            &req.project_dir,
            &fingerprint,
            false,
            &selected_main,
            &deps.classpath_string,
        );
    }

    let summary_message = if ok {
        format!(
            "Compiled {} source unit(s) cleanly.",
            materialized.virtual_files.len()
        )
    } else if let Some(first_err) = parsed_diags.iter().find(|d| d.severity == "error") {
        first_err.message.clone()
    } else {
        "Compilation failed.".to_owned()
    };

    BuildResult {
        ok,
        cache_hit: false,
        exit_code,
        mode: req.mode,
        intent: req.intent,
        primary_category,
        summary_message,
        runtime: Some(runtime),
        selected_main,
        entry_points: symbols.entry_points,
        diagnostics: parsed_diags,
        notices: all_notices,
        source_map: materialized.source_map,
        classes_dir: out_classes.to_string_lossy().into_owned(),
        vsrc_dir: materialized.vsrc_root.to_string_lossy().into_owned(),
        classpath: deps.classpath_string,
        argfile_path: argfile_path.to_string_lossy().into_owned(),
        mapped_compiler_output: mapped_out,
        raw_compiler_output: raw_out,
        discovery_ms,
        parse_ms,
        materialize_ms,
        compile_ms,
        total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
        recovered_from_infra: false,
    }
}

#[allow(clippy::too_many_arguments)]
fn error_result(
    req: &BuildRequest,
    runtime: Option<JavaRuntimeInfo>,
    out_classes: &Path,
    category: ErrorCategory,
    message: String,
    hint: String,
    stage: &str,
    t_total: Instant,
) -> BuildResult {
    BuildResult {
        ok: false,
        cache_hit: false,
        exit_code: 1,
        mode: req.mode,
        intent: req.intent,
        primary_category: category,
        summary_message: message.clone(),
        runtime,
        selected_main: req.main_class.clone(),
        entry_points: Vec::new(),
        diagnostics: vec![Diagnostic {
            file: String::new(),
            virtual_file: String::new(),
            line: 1,
            column: 1,
            virtual_line: 1,
            virtual_column: 1,
            severity: "error".to_owned(),
            category,
            message: message.clone(),
            plain: message,
            hint,
            stage: stage.to_owned(),
            mapped: false,
        }],
        notices: Vec::new(),
        source_map: SourceMap::default(),
        classes_dir: out_classes.to_string_lossy().into_owned(),
        vsrc_dir: String::new(),
        classpath: String::new(),
        argfile_path: String::new(),
        mapped_compiler_output: String::new(),
        raw_compiler_output: String::new(),
        discovery_ms: 0.0,
        parse_ms: 0.0,
        materialize_ms: 0.0,
        compile_ms: 0.0,
        total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
        recovered_from_infra: false,
    }
}
