use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use lark_smartbuild::model::{BuildIntent, BuildMode, BuildRequest, ErrorCategory};
use lark_smartbuild::{build_project, export_project, verify_project};

fn temp_proj(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lark-sb-int-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn default_req(dir: PathBuf, mode: BuildMode) -> BuildRequest {
    BuildRequest {
        project_dir: dir,
        overlays: BTreeMap::new(),
        mode,
        intent: BuildIntent::Compile,
        main_class: String::new(),
        jdk_override: None,
        extra_jars: Vec::new(),
        release_target: None,
        clean_rebuild: false,
        debug_info: false,
        lint: false,
        include_tests: false,
        timeout_secs: 45,
        jvm_classpath_out: None,
    }
}

#[test]
fn compiles_and_executes_real_java_project_and_verifies_all_10_stages() {
    let dir = temp_proj("hello");
    fs::create_dir_all(dir.join("src/app")).unwrap();
    fs::write(
        dir.join("src/app/Main.java"),
        r#"package app;
public class Main {
    public static void main(String[] args) {
        System.out.println("SMARTBUILD_HELLO_" + Helper.num());
    }
}
"#,
    )
    .unwrap();
    fs::write(
        dir.join("src/app/Helper.java"),
        r#"package app;
public class Helper {
    public static int num() { return 42; }
}
"#,
    )
    .unwrap();

    let req = default_req(dir.clone(), BuildMode::SmartBuild);
    let build = build_project(&req);
    assert!(build.ok, "build failed: {}", build.summary_message);
    assert!(!build.cache_hit);
    assert_eq!(build.selected_main, "app.Main");

    // Run real JVM with built output
    let java_exe = &build.runtime.as_ref().unwrap().java_path;
    let out = Command::new(java_exe)
        .arg("-cp")
        .arg(&build.classes_dir)
        .arg(&build.selected_main)
        .output()
        .unwrap();
    assert!(out.status.success());
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.contains("SMARTBUILD_HELLO_42"), "stdout={stdout}");

    // Warm cache hit on identical second build
    let second = build_project(&req);
    assert!(second.ok);
    assert!(second.cache_hit);

    // 10-stage Lark Verify passes completely
    let verify = verify_project(&req);
    assert!(
        verify.overall_ok,
        "verify failed: {}",
        verify.copyable_report
    );
    assert_eq!(verify.stages.len(), 10);
    assert!(verify.stages.iter().all(|s| s.ok));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn supports_unsaved_overlays_without_touching_disk_and_exports_standard_java() {
    let dir = temp_proj("overlay-export");
    fs::write(
        dir.join("DiscDisk.java"),
        r#"package demo;
public class Greeter {
    public static void main(String[] args) {
        System.out.println("OLD_DISK_VALUE");
    }
}
public class ExtraPublic {
    public static String tag() { return "TAG"; }
}
"#,
    )
    .unwrap();

    let mut req = default_req(dir.clone(), BuildMode::SmartBuild);
    req.overlays.insert(
        "DiscDisk.java".to_owned(),
        r#"package demo;
public class Greeter {
    public static void main(String[] args) {
        System.out.println("OVERLAY_" + ExtraPublic.tag());
    }
}
public class ExtraPublic {
    public static String tag() { return "LIVE"; }
}
"#
        .to_owned(),
    );

    let build = build_project(&req);
    assert!(build.ok, "overlay build failed: {}", build.summary_message);
    assert_eq!(build.selected_main, "demo.Greeter");
    assert!(!build.notices.is_empty());

    // Ensure disk file remained completely untouched!
    let disk_after = fs::read_to_string(dir.join("DiscDisk.java")).unwrap();
    assert!(disk_after.contains("OLD_DISK_VALUE"));

    let java_exe = &build.runtime.as_ref().unwrap().java_path;
    let run = Command::new(java_exe)
        .arg("-cp")
        .arg(&build.classes_dir)
        .arg(&build.selected_main)
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&run.stdout).contains("OVERLAY_LIVE"));

    // Standard Java export writes clean folder & verifies with real StandardJava javac
    let export_dest = temp_proj("exported-std");
    let _ = fs::remove_dir_all(&export_dest);
    let exp = export_project(&dir, Some(&export_dest), &req.overlays, true, false).unwrap();
    assert_eq!(
        exp.get("cleanJavacVerified").and_then(|v| v.as_bool()),
        Some(true),
        "export verify failed: {}",
        exp.to_json_string()
    );
    assert!(export_dest.join("src/demo/Greeter.java").is_file());
    assert!(export_dest.join("src/demo/ExtraPublic.java").is_file());

    let _ = fs::remove_dir_all(&dir);
    let _ = fs::remove_dir_all(&export_dest);
}

#[test]
fn rejects_standard_java_mode_on_mismatched_filename_as_code_error() {
    let dir = temp_proj("std-strict");
    fs::write(
        dir.join("WrongName.java"),
        "public class RightName { public static void main(String[] a) {} }\n",
    )
    .unwrap();

    // StandardJava must strictly enforce standard javac rule (CODE_ERROR)
    let std_req = default_req(dir.clone(), BuildMode::StandardJava);
    let std_res = build_project(&std_req);
    assert!(!std_res.ok);
    assert_eq!(std_res.primary_category, ErrorCategory::CodeError);

    // SmartBuild mode handles the exact same project cleanly without touching disk!
    let sb_req = default_req(dir.clone(), BuildMode::SmartBuild);
    let sb_res = build_project(&sb_req);
    assert!(sb_res.ok, "smartbuild failed: {}", sb_res.summary_message);
    assert!(!sb_res.notices.is_empty());

    let _ = fs::remove_dir_all(&dir);
}
