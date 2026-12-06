//! "Lark Verify" — 10-stage transparent project & compilation health verification.

use std::env;
use std::fs;
use std::path::Path;
use std::time::Instant;

use crate::cache::{build_root, classes_dir, main_class_exists, vsrc_dir};
use crate::compiler::{execute_compile_once, BuildResult};
use crate::dependencies::resolve_dependencies;
use crate::discovery::discover_workspace;
use crate::java_runtime::{check_java_launch, discover_jdk};
use crate::json::{obj, JsonValue};
use crate::model::{BuildRequest, ErrorCategory, VerifyStage};
use crate::packages::validate_symbols;
use crate::symbols::SymbolIndex;

#[derive(Debug, Clone)]
pub struct VerifyReport {
    pub overall_ok: bool,
    pub summary: String,
    pub primary_category: ErrorCategory,
    pub stages: Vec<VerifyStage>,
    pub build_result: Option<BuildResult>,
    pub copyable_report: String,
}

impl VerifyReport {
    pub fn to_json(&self) -> JsonValue {
        let stages_json = self.stages.iter().map(|s| s.to_json()).collect();
        obj(vec![
            ("ok", JsonValue::Bool(self.overall_ok)),
            ("overallOk", JsonValue::Bool(self.overall_ok)),
            ("summary", JsonValue::Str(self.summary.clone())),
            (
                "primaryCategory",
                JsonValue::Str(self.primary_category.as_str().to_owned()),
            ),
            ("stages", JsonValue::Arr(stages_json)),
            (
                "build",
                self.build_result
                    .as_ref()
                    .map(|b| b.to_json())
                    .unwrap_or(JsonValue::Null),
            ),
            (
                "copyableReport",
                JsonValue::Str(self.copyable_report.clone()),
            ),
        ])
    }
}

fn redact_path(raw: &str, project_dir: &Path) -> String {
    let norm = raw.replace('\\', "/");
    let proj = project_dir.to_string_lossy().replace('\\', "/");
    let mut s = norm.replace(&proj, "<project>");
    if let Ok(home) = env::var("USERPROFILE").or_else(|_| env::var("HOME")) {
        let h = home.replace('\\', "/");
        if !h.is_empty() {
            s = s.replace(&h, "~");
        }
    }
    s
}

pub fn run_verification(req: &BuildRequest) -> VerifyReport {
    let mut stages: Vec<VerifyStage> = Vec::with_capacity(10);
    let mut build_result: Option<BuildResult> = None;

    // Stage 1: Workspace Access Check
    let t1 = Instant::now();
    let access_ok = req.project_dir.is_dir() && fs::read_dir(&req.project_dir).is_ok();
    stages.push(VerifyStage {
        id: "workspace_access".to_owned(),
        title: "1. Workspace access".to_owned(),
        ok: access_ok,
        skipped: false,
        category: if access_ok {
            ErrorCategory::None
        } else {
            ErrorCategory::ProjectConfigurationError
        },
        duration_ms: t1.elapsed().as_secs_f64() * 1000.0,
        detail: if access_ok {
            "Project directory exists and is readable.".to_owned()
        } else {
            "Project directory is missing or unreadable.".to_owned()
        },
        action_hint: if access_ok {
            String::new()
        } else {
            "Open a valid project directory with read/write permissions.".to_owned()
        },
    });

    // Stage 2 & 3: Project Structure + File Discovery
    let t2 = Instant::now();
    let disc_res = discover_workspace(&req.project_dir, &req.overlays);
    let disc_ms = t2.elapsed().as_secs_f64() * 1000.0;
    let discovery = match disc_res {
        Ok(d) => {
            let mut struct_note = format!(
                "Roots: [{}]",
                if d.detected_source_roots.is_empty() {
                    "none".to_owned()
                } else {
                    d.detected_source_roots.join(", ")
                }
            );
            if d.has_pom_xml {
                struct_note.push_str(" · Maven pom.xml detected");
            }
            if d.has_gradle {
                struct_note.push_str(" · Gradle build script detected");
            }
            if !d.skipped_symlinks.is_empty() {
                struct_note.push_str(&format!(
                    " · skipped {} symlink(s)",
                    d.skipped_symlinks.len()
                ));
            }
            stages.push(VerifyStage {
                id: "project_structure".to_owned(),
                title: "2. Project structure".to_owned(),
                ok: d.unreadable_files.is_empty(),
                skipped: false,
                category: if d.unreadable_files.is_empty() {
                    ErrorCategory::None
                } else {
                    ErrorCategory::ProjectConfigurationError
                },
                duration_ms: disc_ms * 0.5,
                detail: struct_note,
                action_hint: String::new(),
            });

            let has_java = !d.sources.is_empty();
            stages.push(VerifyStage {
                id: "file_discovery".to_owned(),
                title: "3. File discovery".to_owned(),
                ok: has_java,
                skipped: false,
                category: if has_java {
                    ErrorCategory::None
                } else {
                    ErrorCategory::ProjectConfigurationError
                },
                duration_ms: disc_ms * 0.5,
                detail: format!(
                    "Discovered {} Java file(s) and {} JAR library(s).",
                    d.sources.len(),
                    d.jar_files.len()
                ),
                action_hint: if has_java {
                    String::new()
                } else {
                    "Add at least one .java source file.".to_owned()
                },
            });
            Some(d)
        }
        Err(msg) => {
            stages.push(VerifyStage {
                id: "project_structure".to_owned(),
                title: "2. Project structure".to_owned(),
                ok: false,
                skipped: false,
                category: ErrorCategory::ProjectConfigurationError,
                duration_ms: disc_ms,
                detail: redact_path(&msg, &req.project_dir),
                action_hint: "Check folder structure and file permissions.".to_owned(),
            });
            stages.push(VerifyStage {
                id: "file_discovery".to_owned(),
                title: "3. File discovery".to_owned(),
                ok: false,
                skipped: true,
                category: ErrorCategory::ProjectConfigurationError,
                duration_ms: 0.0,
                detail: "Skipped because workspace scan failed.".to_owned(),
                action_hint: String::new(),
            });
            None
        }
    };

    // Stage 4: Syntax & Package Scan
    let t4 = Instant::now();
    let symbols = discovery
        .as_ref()
        .map(|d| SymbolIndex::build(&d.sources, None));
    let mut pkg_ok = false;
    let mut pkg_detail = "Skipped (no sources)".to_owned();
    let mut pkg_cat = ErrorCategory::ProjectConfigurationError;
    let mut pkg_hint = String::new();
    if let (Some(d), Some(sym)) = (&discovery, &symbols) {
        let pval = validate_symbols(sym);
        let unclosed: Vec<String> = sym
            .units
            .values()
            .filter_map(|u| {
                u.unclosed_literal
                    .as_ref()
                    .map(|msg| format!("{}: {msg}", u.rel_path))
            })
            .collect();
        if !pval.blocking_errors.is_empty() {
            pkg_ok = false;
            pkg_cat = ErrorCategory::CodeError;
            pkg_detail = pval.blocking_errors[0].message.clone();
            pkg_hint = pval.blocking_errors[0].hint.clone();
        } else if !unclosed.is_empty() {
            pkg_ok = false;
            pkg_cat = ErrorCategory::CodeError;
            pkg_detail = unclosed[0].clone();
            pkg_hint = "Close the open quote or comment before compiling.".to_owned();
        } else {
            pkg_ok = true;
            pkg_cat = ErrorCategory::None;
            pkg_detail = format!(
                "Parsed {} file(s), {} type(s), {} entry point(s), {} normalization notice(s).",
                d.sources.len(),
                sym.types_by_qualified.len(),
                sym.entry_points.len(),
                pval.notices.len()
            );
        }
    }
    stages.push(VerifyStage {
        id: "syntax_package_scan".to_owned(),
        title: "4. Syntax & package scan".to_owned(),
        ok: pkg_ok,
        skipped: discovery.is_none(),
        category: pkg_cat,
        duration_ms: t4.elapsed().as_secs_f64() * 1000.0,
        detail: pkg_detail,
        action_hint: pkg_hint,
    });

    // Stage 5: Java Installation Check
    let t5 = Instant::now();
    let rt_res = discover_jdk(req.jdk_override.as_deref());
    let runtime = match &rt_res {
        Ok(rt) => {
            stages.push(VerifyStage {
                id: "java_installation".to_owned(),
                title: "5. Java installation (JDK)".to_owned(),
                ok: true,
                skipped: false,
                category: ErrorCategory::None,
                duration_ms: t5.elapsed().as_secs_f64() * 1000.0,
                detail: format!(
                    "{} (major {}, via {})",
                    rt.version_string, rt.major_version, rt.source_desc
                ),
                action_hint: String::new(),
            });
            Some(rt.clone())
        }
        Err(err) => {
            stages.push(VerifyStage {
                id: "java_installation".to_owned(),
                title: "5. Java installation (JDK)".to_owned(),
                ok: false,
                skipped: false,
                category: err.category,
                duration_ms: t5.elapsed().as_secs_f64() * 1000.0,
                detail: redact_path(&err.message, &req.project_dir),
                action_hint: err.hint.clone(),
            });
            None
        }
    };

    // Stage 6: Build Directory Permissions Check
    let t6 = Instant::now();
    let broot = build_root(&req.project_dir);
    let write_ok = if access_ok {
        let probe = broot.join(".verify-write-probe");
        let created = fs::create_dir_all(&broot).is_ok()
            && fs::write(&probe, b"ok").is_ok()
            && fs::remove_file(&probe).is_ok();
        created
    } else {
        false
    };
    stages.push(VerifyStage {
        id: "build_permissions".to_owned(),
        title: "6. Build directory permissions".to_owned(),
        ok: write_ok,
        skipped: !access_ok,
        category: if write_ok {
            ErrorCategory::None
        } else {
            ErrorCategory::ProjectConfigurationError
        },
        duration_ms: t6.elapsed().as_secs_f64() * 1000.0,
        detail: if write_ok {
            ".lark-smartbuild/ is writable.".to_owned()
        } else {
            "Cannot write to .lark-smartbuild/ inside the project directory.".to_owned()
        },
        action_hint: if write_ok {
            String::new()
        } else {
            "Check folder permissions or move the project out of a read-only location.".to_owned()
        },
    });

    // Stage 7: Classpath & Dependencies Check
    let t7 = Instant::now();
    let deps = discovery
        .as_ref()
        .map(|d| resolve_dependencies(&d.jar_files, &req.extra_jars, true));
    let (dep_ok, dep_detail, dep_hint) = match &deps {
        Some(dep) if dep.issues.is_empty() => (
            true,
            format!(
                "{} valid JAR(s) on classpath{}.",
                dep.classpath_entries.len(),
                if dep.junit_jar.is_some() {
                    " (includes JUnit)"
                } else {
                    ""
                }
            ),
            String::new(),
        ),
        Some(dep) => (
            false,
            dep.issues[0].message.clone(),
            dep.issues[0].hint.clone(),
        ),
        None => (false, "Skipped dependency check.".to_owned(), String::new()),
    };
    stages.push(VerifyStage {
        id: "dependencies".to_owned(),
        title: "7. Classpath & dependencies".to_owned(),
        ok: dep_ok,
        skipped: deps.is_none(),
        category: if dep_ok {
            ErrorCategory::None
        } else {
            ErrorCategory::DependencyError
        },
        duration_ms: t7.elapsed().as_secs_f64() * 1000.0,
        detail: redact_path(&dep_detail, &req.project_dir),
        action_hint: dep_hint,
    });

    // Stage 8 & 9: Virtual Workspace Generation + Compiler Execution
    if access_ok
        && write_ok
        && runtime.is_some()
        && dep_ok
        && discovery.as_ref().is_some_and(|d| !d.sources.is_empty())
    {
        let mut verify_req = req.clone();
        verify_req.clean_rebuild = true;
        let res = execute_compile_once(&verify_req);

        let vsrc_exists = vsrc_dir(&req.project_dir).is_dir()
            || res.ok
            || !res.source_map.by_virtual_file.is_empty();
        stages.push(VerifyStage {
            id: "virtual_workspace".to_owned(),
            title: "8. Virtual workspace generation".to_owned(),
            ok: vsrc_exists && res.primary_category != ErrorCategory::SmartBuildTransformationError,
            skipped: false,
            category: if res.primary_category == ErrorCategory::SmartBuildTransformationError {
                ErrorCategory::SmartBuildTransformationError
            } else {
                ErrorCategory::None
            },
            duration_ms: res.materialize_ms,
            detail: format!(
                "Prepared {} compilation unit(s) ({} notice(s)). Original files untouched.",
                res.source_map.by_virtual_file.len().max(1),
                res.notices.len()
            ),
            action_hint: String::new(),
        });

        stages.push(VerifyStage {
            id: "compiler_execution".to_owned(),
            title: "9. Official javac execution".to_owned(),
            ok: res.ok,
            skipped: false,
            category: res.primary_category,
            duration_ms: res.compile_ms,
            detail: if res.ok {
                format!("javac succeeded ({}ms).", res.compile_ms.round())
            } else {
                redact_path(&res.summary_message, &req.project_dir)
            },
            action_hint: res
                .diagnostics
                .first()
                .map(|d| d.hint.clone())
                .unwrap_or_default(),
        });

        // Stage 10: Runtime Readiness Check
        let t10 = Instant::now();
        let java_ok = runtime.as_ref().and_then(|rt| check_java_launch(rt).ok());
        let cls_ready =
            res.ok && main_class_exists(&classes_dir(&req.project_dir), &res.selected_main);
        let ready = res.ok && java_ok.is_some() && cls_ready;
        stages.push(VerifyStage {
            id: "runtime_readiness".to_owned(),
            title: "10. Runtime readiness".to_owned(),
            ok: ready,
            skipped: !res.ok,
            category: if ready {
                ErrorCategory::None
            } else if java_ok.is_none() {
                ErrorCategory::JavaEnvironmentError
            } else if !res.ok {
                res.primary_category
            } else {
                ErrorCategory::ProjectConfigurationError
            },
            duration_ms: t10.elapsed().as_secs_f64() * 1000.0,
            detail: if ready {
                if res.selected_main.is_empty() {
                    "JVM healthy and compiled classes present (no main class picked).".to_owned()
                } else {
                    format!(
                        "JVM healthy and class '{}' ready to run.",
                        res.selected_main
                    )
                }
            } else if !res.ok {
                "Waiting for compilation to succeed before runtime check.".to_owned()
            } else {
                "Compiled main class was not found in output folder.".to_owned()
            },
            action_hint: if ready {
                String::new()
            } else {
                "Resolve compilation issues above or select a valid main class.".to_owned()
            },
        });

        build_result = Some(res);
    } else {
        for (id, title) in [
            ("virtual_workspace", "8. Virtual workspace generation"),
            ("compiler_execution", "9. Official javac execution"),
            ("runtime_readiness", "10. Runtime readiness"),
        ] {
            stages.push(VerifyStage {
                id: id.to_owned(),
                title: title.to_owned(),
                ok: false,
                skipped: true,
                category: ErrorCategory::ProjectConfigurationError,
                duration_ms: 0.0,
                detail: "Skipped due to earlier failure.".to_owned(),
                action_hint: String::new(),
            });
        }
    }

    let first_fail = stages.iter().find(|s| !s.ok && !s.skipped);
    let overall_ok = first_fail.is_none();
    let primary_category = first_fail
        .map(|s| s.category)
        .unwrap_or(ErrorCategory::None);
    let summary = if overall_ok {
        "All 10 Lark Verify checks passed. SmartBuild & JDK are healthy.".to_owned()
    } else if let Some(f) = first_fail {
        format!("[{}] {}: {}", f.category.as_str(), f.title, f.detail)
    } else {
        "Verification failed.".to_owned()
    };

    let mut report = String::new();
    report.push_str("=== Lark SmartBuild Verify Report ===\n");
    report.push_str(&format!(
        "OS: {} ({})\n",
        env::consts::OS,
        env::consts::ARCH
    ));
    report.push_str(&format!("Mode: {}\n", req.mode.as_str()));
    report.push_str(&format!(
        "Overall: {} ({})\n",
        if overall_ok { "PASS" } else { "FAIL" },
        primary_category.as_str()
    ));
    if let Some(rt) = &runtime {
        report.push_str(&format!(
            "JDK: {} (major {}, {})\n",
            rt.version_string, rt.major_version, rt.source_desc
        ));
    }
    report.push('\n');
    for st in &stages {
        let status = if st.ok {
            "PASS"
        } else if st.skipped {
            "SKIP"
        } else {
            "FAIL"
        };
        report.push_str(&format!(
            "[{status}] {} ({:.1}ms) — {}\n",
            st.title, st.duration_ms, st.detail
        ));
        if !st.action_hint.is_empty() && !st.ok {
            report.push_str(&format!("       Hint: {}\n", st.action_hint));
        }
    }

    VerifyReport {
        overall_ok,
        summary,
        primary_category,
        stages,
        build_result,
        copyable_report: redact_path(&report, &req.project_dir),
    }
}
