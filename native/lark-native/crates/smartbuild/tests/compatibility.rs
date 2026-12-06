use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use lark_smartbuild::build_project;
use lark_smartbuild::model::{BuildIntent, BuildMode, BuildRequest, ErrorCategory};

fn compat_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lark-sb-compat-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_req(dir: PathBuf) -> BuildRequest {
    BuildRequest {
        project_dir: dir,
        overlays: BTreeMap::new(),
        mode: BuildMode::SmartBuild,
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
fn handles_spaces_unicode_paths_package_relocation_and_multi_public_classes() {
    let dir = compat_dir("Space Name é Alpha");
    fs::write(
        dir.join("StudentWork.java"),
        r#"/* Fake class in comment: public class Fake {} */
package edu.lab;

public class MainApp {
    public static void main(String[] args) {
        String s = "public class FakeStr {}";
        HelperObj h = new HelperObj("é");
        System.out.println(h.greet() + " " + s.length());
    }
}

@SuppressWarnings("all")
public class HelperObj {
    private final String prefix;
    public HelperObj(String p) { this.prefix = p; }
    public String greet() { return prefix + "_OK"; }
}
"#,
    )
    .unwrap();

    let res = build_project(&make_req(dir.clone()));
    assert!(res.ok, "build failed: {}", res.summary_message);
    assert_eq!(res.selected_main, "edu.lab.MainApp");

    let run = Command::new(&res.runtime.as_ref().unwrap().java_path)
        .arg("-Dfile.encoding=UTF-8")
        .arg("-cp")
        .arg(&res.classes_dir)
        .arg(&res.selected_main)
        .output()
        .unwrap();
    assert!(run.status.success());
    let stdout = String::from_utf8_lossy(&run.stdout);
    assert!(stdout.contains("OK"), "stdout={stdout}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn compiles_with_valid_jar_and_classifies_corrupt_jar_as_dependency_error() {
    let jar_src = compat_dir("jar-src");
    let jar_out = jar_src.join("out");
    fs::create_dir_all(jar_out.clone()).unwrap();
    fs::create_dir_all(jar_src.join("mylib")).unwrap();
    fs::write(
        jar_src.join("mylib/LibMath.java"),
        "package mylib; public class LibMath { public static int twice(int x) { return x * 2; } }\n",
    )
    .unwrap();

    let probe = build_project(&make_req(jar_src.clone()));
    assert!(probe.ok);
    let rt = probe.runtime.unwrap();
    let jar_exe = rt
        .javac_path
        .with_file_name(if cfg!(windows) { "jar.exe" } else { "jar" });

    let proj = compat_dir("uses-jar");
    fs::create_dir_all(proj.join("libs")).unwrap();
    let jar_file = proj.join("libs/mylib.jar");
    let jar_status = Command::new(jar_exe)
        .arg("--create")
        .arg("--file")
        .arg(&jar_file)
        .arg("-C")
        .arg(&probe.classes_dir)
        .arg(".")
        .status()
        .unwrap();
    assert!(jar_status.success());

    fs::write(
        proj.join("App.java"),
        "import mylib.LibMath; public class App { public static void main(String[] a) { System.out.println(LibMath.twice(21)); } }\n",
    )
    .unwrap();

    let res = build_project(&make_req(proj.clone()));
    assert!(res.ok, "jar build failed: {}", res.summary_message);

    // Corrupt JAR must cleanly classify as DEPENDENCY_ERROR, not generic student error!
    fs::write(proj.join("libs/broken.jar"), b"not-a-zip-file-at-all").unwrap();
    let bad = build_project(&make_req(proj.clone()));
    assert!(!bad.ok);
    assert_eq!(bad.primary_category, ErrorCategory::DependencyError);

    let _ = fs::remove_dir_all(&jar_src);
    let _ = fs::remove_dir_all(&proj);
}

#[test]
fn classifies_missing_jdk_override_as_java_environment_error() {
    let dir = compat_dir("bad-jdk");
    fs::write(
        dir.join("Main.java"),
        "public class Main { public static void main(String[] a) {} }\n",
    )
    .unwrap();
    let mut req = make_req(dir.clone());
    req.jdk_override = Some(dir.join("nonexistent-jdk-folder"));
    let res = build_project(&req);
    assert!(!res.ok);
    assert_eq!(res.primary_category, ErrorCategory::JavaEnvironmentError);
    let _ = fs::remove_dir_all(&dir);
}
