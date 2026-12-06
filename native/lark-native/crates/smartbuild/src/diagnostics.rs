//! Structured javac diagnostic parser, bidirectional SourceMap remapping, and error classification.

use std::path::Path;

use crate::model::{BuildMode, Diagnostic, ErrorCategory, SourceMap};

fn parse_diag_header(line: &str) -> Option<(&str, usize, usize, &str, &str)> {
    // Matches "<path>.java:<line>[:<col>]: <error|warning|note>: <msg>"
    // Handles Windows paths like "C:\dir\Foo.java:12: error: ..." cleanly!
    let java_idx = line.find(".java:")?;
    let file_part = &line[..java_idx + 5];
    let rest = &line[java_idx + 6..];

    let mut split_iter = rest.splitn(2, ':');
    let line_str = split_iter.next()?.trim();
    let line_num: usize = line_str.parse().ok()?;
    let after_line = split_iter.next()?.trim_start();

    let (col_num, after_col) = if let Some((maybe_col, rem)) = after_line.split_once(':') {
        if let Ok(c) = maybe_col.trim().parse::<usize>() {
            (c, rem.trim_start())
        } else {
            (0, after_line)
        }
    } else {
        (0, after_line)
    };

    for sev in ["error", "warning", "note"] {
        if let Some(after_sev) = after_col.strip_prefix(sev) {
            if let Some(msg) = after_sev.strip_prefix(':') {
                return Some((file_part, line_num, col_num, sev, msg.trim()));
            }
        }
    }
    None
}

fn is_caret_line(line: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    let mut seen_space = true;
    for (idx, &b) in bytes.iter().enumerate() {
        if b == b'^' {
            return Some(idx + 1);
        }
        if b != b' ' && b != b'\t' {
            seen_space = false;
            break;
        }
    }
    let _ = seen_space;
    None
}

fn normalize_javac_path(raw: &str, vsrc_root: &Path, project_root: &Path) -> String {
    let clean = raw.trim().replace('\\', "/");
    let vsrc_prefix = vsrc_root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_owned();
    let proj_prefix = project_root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_owned();

    if !vsrc_prefix.is_empty() {
        if let Some(stripped) = clean.strip_prefix(&format!("{vsrc_prefix}/")) {
            return stripped.to_owned();
        }
    }
    if !proj_prefix.is_empty() {
        if let Some(stripped) = clean.strip_prefix(&format!("{proj_prefix}/")) {
            return stripped.to_owned();
        }
    }
    if let Some(idx) = clean.rfind("/vsrc/") {
        return clean[idx + "/vsrc/".len()..].to_owned();
    }
    clean
}

pub fn explain_compile_error(message: &str) -> (String, String) {
    let low = message.to_ascii_lowercase();
    if low.contains("is public, should be declared in a file named") {
        return (
            "A public class name does not match its .java filename.".to_owned(),
            "In Standard Java Mode, rename the file or switch to SmartBuild Mode.".to_owned(),
        );
    }
    if low.contains("';' expected") {
        return (
            "Java expected a semicolon (`;`) near this line.".to_owned(),
            "Add `;` at the end of the statement or check the line above for missing punctuation."
                .to_owned(),
        );
    }
    if low.contains("reached end of file while parsing") {
        return (
            "The file ended while Java was still expecting more code (usually a closing `}`)."
                .to_owned(),
            "Count your `{` and `}` braces — every `{` needs a matching `}`.".to_owned(),
        );
    }
    if low.contains("illegal start of") {
        return (
            "Java encountered an unexpected token before finishing the previous construct."
                .to_owned(),
            "Check the previous line for a missing `;`, `)`, or `}` or misplaced modifier."
                .to_owned(),
        );
    }
    if low.contains("cannot find symbol") {
        return (
            "Java cannot find a variable, method, or class used here.".to_owned(),
            "Check spelling/capitalization, declare the identifier, or add its `import`."
                .to_owned(),
        );
    }
    if low.contains("incompatible types") {
        return (
            "The expression type does not match what Java expects here.".to_owned(),
            "Adjust the variable/return type or convert the value cleanly.".to_owned(),
        );
    }
    if low.contains("non-static") && low.contains("cannot be referenced from a static context") {
        return (
            "A static method (like `main`) tried to use an instance variable or method without an object.".to_owned(),
            "Create an instance with `new ...()`, or mark the helper `static`.".to_owned(),
        );
    }
    if low.contains("package") && low.contains("does not exist") {
        return (
            "Java could not find the imported package or library.".to_owned(),
            "Check the package spelling or verify required `.jar` libraries exist in the project."
                .to_owned(),
        );
    }
    if low.contains("missing return statement") {
        return (
            "A non-`void` method might finish without returning a value.".to_owned(),
            "Ensure every branch returns a value of the declared return type.".to_owned(),
        );
    }
    if low.contains("unreported exception") {
        return (
            "This call can throw a checked exception that isn't caught or declared.".to_owned(),
            "Wrap it in `try { ... } catch (...)` or add `throws ...` to the method.".to_owned(),
        );
    }
    (
        message.to_owned(),
        "Inspect the marked line and follow javac's symbol or type hint.".to_owned(),
    )
}

pub fn classify_javac_diagnostic(message: &str, mode: BuildMode) -> ErrorCategory {
    let low = message.to_ascii_lowercase();
    if mode == BuildMode::SmartBuild
        && low.contains("is public, should be declared in a file named")
    {
        // SmartBuild should always have normalized public class filenames!
        return ErrorCategory::SmartBuildTransformationError;
    }
    if low.contains("cannot access") && low.contains("bad class file") {
        return ErrorCategory::DependencyError;
    }
    if low.contains("error reading") && low.contains(".jar") {
        return ErrorCategory::DependencyError;
    }
    if low.contains("release version") && low.contains("not supported") {
        return ErrorCategory::JavaEnvironmentError;
    }
    ErrorCategory::CodeError
}

pub fn parse_javac_diagnostics(
    output: &str,
    vsrc_root: &Path,
    project_root: &Path,
    source_map: &SourceMap,
    mode: BuildMode,
) -> Vec<Diagnostic> {
    let mut list = Vec::new();
    let lines: Vec<&str> = output.lines().collect();
    let mut i = 0usize;
    while i < lines.len() {
        let trimmed = lines[i].trim();
        let Some((raw_file, vline, mut vcol, sev, head_msg)) = parse_diag_header(trimmed) else {
            i += 1;
            continue;
        };
        let mut msg = head_msg.to_owned();
        let mut j = i + 1;
        let mut seen_source_line = false;
        while j < lines.len() && j <= i + 6 {
            let next_trimmed = lines[j].trim();
            if parse_diag_header(next_trimmed).is_some() {
                break;
            }
            if vcol == 0 {
                if let Some(c) = is_caret_line(lines[j]) {
                    vcol = c;
                    i = j;
                    j += 1;
                    continue;
                }
            }
            if next_trimmed.starts_with("symbol:")
                || next_trimmed.starts_with("location:")
                || next_trimmed.starts_with("required:")
                || next_trimmed.starts_with("found:")
                || next_trimmed.starts_with("reason:")
                || next_trimmed.starts_with("where:")
            {
                msg.push(' ');
                msg.push_str(next_trimmed);
                i = j;
                j += 1;
                continue;
            }
            if next_trimmed.starts_with('^') || next_trimmed.is_empty() {
                j += 1;
                continue;
            }
            // Allow skipping javac's echoed source snippet line before its caret line
            if !seen_source_line {
                seen_source_line = true;
                j += 1;
                continue;
            }
            break;
        }

        let vrel = normalize_javac_path(raw_file, vsrc_root, project_root);
        let (orig_file, orig_line, orig_col, mapped) =
            source_map.map_virtual_to_original(&vrel, vline, vcol);
        let category = if sev == "error" {
            classify_javac_diagnostic(&msg, mode)
        } else {
            ErrorCategory::None
        };
        let (plain, hint) = explain_compile_error(&msg);

        list.push(Diagnostic {
            file: orig_file,
            virtual_file: vrel,
            line: orig_line,
            column: orig_col,
            virtual_line: vline,
            virtual_column: vcol,
            severity: sev.to_owned(),
            category,
            message: msg,
            plain,
            hint,
            stage: "compiler".to_owned(),
            mapped,
        });
        i += 1;
    }
    list
}

pub fn rewrite_javac_output_paths(
    output: &str,
    vsrc_root: &Path,
    source_map: &SourceMap,
) -> String {
    let mut out = String::with_capacity(output.len());
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some((raw_file, vline, vcol, sev, rest)) = parse_diag_header(trimmed) {
            let vrel = normalize_javac_path(raw_file, vsrc_root, vsrc_root);
            let (orig_file, orig_line, orig_col, _) =
                source_map.map_virtual_to_original(&vrel, vline, vcol);
            if orig_col > 0 {
                out.push_str(&format!(
                    "{orig_file}:{orig_line}:{orig_col}: {sev}: {rest}\n"
                ));
            } else {
                out.push_str(&format!("{orig_file}:{orig_line}: {sev}: {rest}\n"));
            }
        } else {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{SourceSegment, VirtualUnitMapping};

    #[test]
    fn maps_virtual_errors_back_to_original_file_and_line() {
        let mut sm = SourceMap::default();
        sm.add_unit(VirtualUnitMapping {
            virtual_file: "demo/Second.java".to_owned(),
            original_file: "Main.java".to_owned(),
            qualified_name: "demo.Second".to_owned(),
            identity: false,
            segments: vec![SourceSegment {
                virtual_start_line: 3,
                virtual_end_line: 9,
                original_file: "Main.java".to_owned(),
                original_start_line: 11,
                original_end_line: 17,
                col_offset: 0,
            }],
        });

        let log = "\
C:\\proj\\.lark-smartbuild\\vsrc\\demo\\Second.java:6: error: ';' expected
        return 42
                 ^
";
        let diags = parse_javac_diagnostics(
            log,
            Path::new("C:\\proj\\.lark-smartbuild\\vsrc"),
            Path::new("C:\\proj"),
            &sm,
            BuildMode::SmartBuild,
        );
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].file, "Main.java");
        assert_eq!(diags[0].line, 14);
        assert_eq!(diags[0].column, 18);
        assert_eq!(diags[0].category, ErrorCategory::CodeError);
        assert!(diags[0].mapped);
    }
}
