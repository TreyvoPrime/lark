//! Package path normalization checks and duplicate top-level type collision detection.

use std::collections::BTreeMap;

use crate::model::{Diagnostic, ErrorCategory, Notice};
use crate::symbols::SymbolIndex;

#[derive(Debug, Clone, Default)]
pub struct PackageValidation {
    pub blocking_errors: Vec<Diagnostic>,
    pub notices: Vec<Notice>,
}

pub fn expected_package_dir(pkg_name: &str) -> String {
    if pkg_name.trim().is_empty() {
        String::new()
    } else {
        pkg_name.trim().replace('.', "/")
    }
}

pub fn expected_virtual_path(pkg_name: &str, type_name: &str) -> String {
    let dir = expected_package_dir(pkg_name);
    if dir.is_empty() {
        format!("{type_name}.java")
    } else {
        format!("{dir}/{type_name}.java")
    }
}

pub fn dir_matches_package(rel_path: &str, pkg_name: &str) -> bool {
    let norm = rel_path.replace('\\', "/");
    let dir_part = match norm.rsplit_once('/') {
        Some((d, _)) => d,
        None => "",
    };
    if pkg_name.is_empty() {
        // Default package at project root OR directly under src/ OR src/main/java/
        return dir_part.is_empty() || dir_part == "src" || dir_part == "src/main/java";
    }
    let expected = expected_package_dir(pkg_name);
    dir_part == expected
        || dir_part == format!("src/{expected}")
        || dir_part == format!("src/main/java/{expected}")
}

pub fn validate_symbols(index: &SymbolIndex) -> PackageValidation {
    let mut out = PackageValidation::default();

    // Detect duplicate top-level public types sharing the exact same qualified name across different files
    for (qname, defs) in &index.types_by_qualified {
        if defs.len() > 1 {
            let public_defs: Vec<_> = defs.iter().filter(|(_, t)| t.is_public).collect();
            let target_defs = if public_defs.len() > 1 {
                public_defs
            } else {
                defs.iter().collect()
            };
            if target_defs.len() > 1 {
                let first = &target_defs[0];
                let second = &target_defs[1];
                out.blocking_errors.push(Diagnostic {
                    file: second.0.clone(),
                    virtual_file: String::new(),
                    line: second.1.line,
                    column: second.1.col,
                    virtual_line: second.1.line,
                    virtual_column: second.1.col,
                    severity: "error".to_owned(),
                    category: ErrorCategory::CodeError,
                    message: format!(
                        "Duplicate type '{}' is declared in both '{}' (line {}) and '{}' (line {}).",
                        qname, first.0, first.1.line, second.0, second.1.line
                    ),
                    plain: format!(
                        "Two files define the same class `{}` (`{}` and `{}`).",
                        qname, first.0, second.0
                    ),
                    hint: "Rename one of the classes or remove the duplicate file so Java knows which one to use."
                        .to_owned(),
                    stage: "packages".to_owned(),
                    mapped: false,
                });
            }
        }
    }

    // Also check if two public classes in the same virtual file or virtual collision would occur
    let mut virtual_paths: BTreeMap<String, String> = BTreeMap::new();
    for unit in index.units.values() {
        let pkg = unit.package.as_ref().map(|p| p.name.as_str()).unwrap_or("");
        for ty in &unit.types {
            if ty.is_public {
                let vp = expected_virtual_path(pkg, &ty.name);
                if let Some(prev_file) = virtual_paths.insert(vp.clone(), unit.rel_path.clone()) {
                    if prev_file != unit.rel_path {
                        out.notices.push(Notice {
                            code: "duplicate-virtual-unit".to_owned(),
                            file: unit.rel_path.clone(),
                            message: format!(
                                "Class '{}' in '{}' collides with '{}'.",
                                ty.qualified_name, unit.rel_path, prev_file
                            ),
                            hint: "Keep one public class per qualified name.".to_owned(),
                        });
                    }
                }
            }
        }
    }

    out
}
