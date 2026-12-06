use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use lark_smartbuild::build_project;
use lark_smartbuild::cache::{
    classes_dir, count_class_files, last_good_classes_dir, read_last_good_info,
};
use lark_smartbuild::model::{BuildIntent, BuildMode, BuildRequest, ErrorCategory};

fn reg_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lark-sb-reg-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn req(dir: PathBuf) -> BuildRequest {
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
        debug_info: true,
        lint: false,
        include_tests: false,
        timeout_secs: 45,
        jvm_classpath_out: None,
    }
}

#[test]
fn stale_class_cleanup_removes_deleted_type_bytecode_and_never_auto_runs_last_good_on_error() {
    let dir = reg_dir("stale-classes");
    fs::write(
        dir.join("Main.java"),
        "public class Main { public static void main(String[] a) { Extra.say(); } }\n",
    )
    .unwrap();
    fs::write(
        dir.join("Extra.java"),
        "public class Extra { public static void say() {} }\n",
    )
    .unwrap();

    let first = build_project(&req(dir.clone()));
    assert!(first.ok);
    let classes = classes_dir(&dir);
    assert!(classes.join("Extra.class").is_file());
    assert_eq!(count_class_files(&classes), 2);
    assert_eq!(
        read_last_good_info(&dir)
            .get("available")
            .and_then(|v| v.as_bool()),
        Some(true)
    );
    assert!(last_good_classes_dir(&dir).join("Extra.class").is_file());

    // Delete Extra.java and replace Main.java cleanly -> Extra.class must be cleaned up!
    fs::remove_file(dir.join("Extra.java")).unwrap();
    fs::write(
        dir.join("Main.java"),
        "public class Main { public static void main(String[] a) { System.out.println(1); } }\n",
    )
    .unwrap();
    let second = build_project(&req(dir.clone()));
    assert!(second.ok);
    assert!(!second.cache_hit);
    assert!(!classes.join("Extra.class").is_file());
    assert_eq!(count_class_files(&classes), 1);

    // Introduce a real student code error -> build MUST fail immediately (never claim success, never hide error!)
    fs::write(
        dir.join("Main.java"),
        "public class Main {\n  public static void main(String[] a) {\n    brokenSymbol();\n  }\n}\n",
    )
    .unwrap();
    let broken = build_project(&req(dir.clone()));
    assert!(!broken.ok);
    assert!(!broken.recovered_from_infra);
    assert_eq!(broken.primary_category, ErrorCategory::CodeError);
    assert!(!broken.diagnostics.is_empty());
    assert_eq!(broken.diagnostics[0].file, "Main.java");
    assert_eq!(broken.diagnostics[0].line, 3);

    // Last good remains queryable ONLY for explicit manual action
    assert_eq!(
        read_last_good_info(&dir)
            .get("available")
            .and_then(|v| v.as_bool()),
        Some(true)
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn remaps_breakpoint_and_error_locations_inside_split_multi_public_class_file() {
    let dir = reg_dir("sourcemap-diag");
    fs::write(
        dir.join("Combined.java"),
        "\
package school;

public class Main {
    public static void main(String[] args) {
        System.out.println(Helper.value());
    }
}

public class Helper {
    public static int value() {
        int bad = \"wrong_type\";
        return bad;
    }
}
",
    )
    .unwrap();

    let res = build_project(&req(dir.clone()));
    assert!(!res.ok);
    assert_eq!(res.primary_category, ErrorCategory::CodeError);
    let err = res
        .diagnostics
        .iter()
        .find(|d| d.severity == "error")
        .expect("expected mapped compile error");
    assert_eq!(err.file, "Combined.java");
    assert_eq!(err.line, 11, "diagnostic={err:?}");
    assert!(err.mapped);

    // Fix the error and confirm breakpoint on line 11 maps to school.Helper virtual line!
    fs::write(
        dir.join("Combined.java"),
        "\
package school;

public class Main {
    public static void main(String[] args) {
        System.out.println(Helper.value());
    }
}

public class Helper {
    public static int value() {
        int good = 7;
        return good;
    }
}
",
    )
    .unwrap();
    let ok_res = build_project(&req(dir.clone()));
    assert!(ok_res.ok, "ok_res={}", ok_res.summary_message);
    let (cls, vline, vfile) = ok_res
        .source_map
        .map_breakpoint_to_virtual("Combined.java", 11)
        .expect("breakpoint should resolve to Helper");
    assert_eq!(cls, "school.Helper");
    assert!(vfile.ends_with("school/Helper.java"));
    assert!(vline >= 2 && vline <= 6);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn detects_duplicate_public_classes_across_files_cleanly() {
    let dir = reg_dir("dup-class");
    fs::write(dir.join("One.java"), "public class Player {}\n").unwrap();
    fs::write(dir.join("Two.java"), "public class Player {}\n").unwrap();

    let res = build_project(&req(dir.clone()));
    assert!(!res.ok);
    assert_eq!(res.primary_category, ErrorCategory::CodeError);
    assert!(res.summary_message.contains("Duplicate type 'Player'"));

    let _ = fs::remove_dir_all(&dir);
}
