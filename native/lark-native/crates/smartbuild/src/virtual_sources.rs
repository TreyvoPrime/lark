//! Virtual compilation workspace materializer and safe multi-public-class splitter.
//! NEVER modifies original student files on disk.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::discovery::DiscoveredSource;
use crate::hash::Sha256;
use crate::model::{
    BuildMode, Diagnostic, ErrorCategory, JavaTypeSummary, Notice, ParsedUnit, SourceMap,
    SourceSegment, VirtualUnitMapping,
};
use crate::packages::{dir_matches_package, expected_virtual_path};
use crate::source_map::make_identity_segment;
use crate::symbols::SymbolIndex;

#[derive(Debug, Clone)]
pub struct MaterializedWorkspace {
    pub vsrc_root: PathBuf,
    pub virtual_files: Vec<PathBuf>,
    pub virtual_rel_paths: Vec<String>,
    pub source_map: SourceMap,
    pub notices: Vec<Notice>,
    pub issues: Vec<Diagnostic>,
    pub vsrc_fingerprint: String,
    pub uses_direct_project_files: bool,
}

fn line_number_at_byte(src: &str, byte_idx: usize) -> usize {
    let clamped = byte_idx.min(src.len());
    src[..clamped].bytes().filter(|&b| b == b'\n').count() + 1
}

fn count_lines(src: &str) -> usize {
    let n = src.bytes().filter(|&b| b == b'\n').count() + 1;
    n.max(1)
}

fn blank_byte_ranges_preserving_lines(src: &str, ranges: &[(usize, usize)]) -> String {
    if ranges.is_empty() {
        return src.to_owned();
    }
    let mut sorted = ranges.to_vec();
    sorted.sort_by_key(|r| r.0);

    let bytes = src.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut pos = 0usize;
    for (start, end) in sorted {
        let s = start.min(bytes.len());
        let e = end.min(bytes.len());
        if s > pos {
            out.extend_from_slice(&bytes[pos..s]);
        }
        if e > s {
            for &b in &bytes[s..e] {
                if b == b'\n' || b == b'\r' {
                    out.push(b);
                } else {
                    out.push(b' ');
                }
            }
            pos = e;
        }
    }
    if pos < bytes.len() {
        out.extend_from_slice(&bytes[pos..]);
    }
    String::from_utf8(out).unwrap_or_else(|_| src.to_owned())
}

fn stem_of(rel_path: &str) -> &str {
    let file = rel_path.rsplit('/').next().unwrap_or(rel_path);
    file.strip_suffix(".java").unwrap_or(file)
}

pub fn materialize_workspace(
    project_dir: &Path,
    vsrc_root: &Path,
    sources: &[DiscoveredSource],
    symbols: &SymbolIndex,
    mode: BuildMode,
    include_tests: bool,
    junit_available: bool,
    preferred_main: &str,
) -> Result<MaterializedWorkspace, String> {
    let filtered: Vec<&DiscoveredSource> = sources
        .iter()
        .filter(|s| include_tests || junit_available || !s.is_test_candidate)
        .collect();

    let mut source_map = SourceMap::default();
    let mut notices = Vec::new();
    let mut issues = Vec::new();
    let mut hasher = Sha256::new();
    hasher.update_str(mode.as_str());

    let any_overlay = filtered.iter().any(|s| s.from_overlay);
    let any_missing_disk = filtered.iter().any(|s| s.abs_path.is_none());

    // In StandardJava mode with zero overlays and all files on disk, compile original workspace files directly!
    if mode == BuildMode::StandardJava && !any_overlay && !any_missing_disk {
        let mut virtual_files = Vec::with_capacity(filtered.len());
        let mut virtual_rel_paths = Vec::with_capacity(filtered.len());
        for src in &filtered {
            let abs = src
                .abs_path
                .clone()
                .unwrap_or_else(|| project_dir.join(&src.rel_path));
            hasher.update_str(&src.rel_path);
            hasher.update_str(&src.content_hash);
            if let Some(unit) = symbols.units.get(&src.rel_path) {
                let lc = count_lines(&src.content);
                for ty in &unit.types {
                    source_map.add_unit(VirtualUnitMapping {
                        virtual_file: src.rel_path.clone(),
                        original_file: src.rel_path.clone(),
                        qualified_name: ty.qualified_name.clone(),
                        identity: true,
                        segments: make_identity_segment(&src.rel_path, lc),
                    });
                }
                if unit.types.is_empty() {
                    source_map.add_unit(VirtualUnitMapping {
                        virtual_file: src.rel_path.clone(),
                        original_file: src.rel_path.clone(),
                        qualified_name: stem_of(&src.rel_path).to_owned(),
                        identity: true,
                        segments: make_identity_segment(&src.rel_path, lc),
                    });
                }
            }
            virtual_files.push(abs);
            virtual_rel_paths.push(src.rel_path.clone());
        }
        return Ok(MaterializedWorkspace {
            vsrc_root: project_dir.to_path_buf(),
            virtual_files,
            virtual_rel_paths,
            source_map,
            notices,
            issues,
            vsrc_fingerprint: hasher.finalize_hex(),
            uses_direct_project_files: true,
        });
    }

    // Prepare clean vsrc staging directory
    if vsrc_root.exists() {
        fs::remove_dir_all(vsrc_root).map_err(|e| {
            format!(
                "Cannot clean virtual source directory '{}': {e}",
                vsrc_root.display()
            )
        })?;
    }
    fs::create_dir_all(vsrc_root).map_err(|e| {
        format!(
            "Cannot create virtual source directory '{}': {e}",
            vsrc_root.display()
        )
    })?;

    let mut staged_units: BTreeMap<String, (String, VirtualUnitMapping)> = BTreeMap::new();

    for src in filtered {
        let unit = match symbols.units.get(&src.rel_path) {
            Some(u) => u,
            None => continue,
        };

        if mode == BuildMode::StandardJava || unit.is_module_info {
            let vrel = src.rel_path.clone();
            let lc = count_lines(&src.content);
            let qname = unit
                .types
                .first()
                .map(|t| t.qualified_name.clone())
                .unwrap_or_else(|| stem_of(&src.rel_path).to_owned());
            staged_units.insert(
                vrel.clone(),
                (
                    src.content.clone(),
                    VirtualUnitMapping {
                        virtual_file: vrel,
                        original_file: src.rel_path.clone(),
                        qualified_name: qname,
                        identity: true,
                        segments: make_identity_segment(&src.rel_path, lc),
                    },
                ),
            );
            continue;
        }

        // SmartBuild Mode: analyze public types, package placement, and multi-public-class layout
        build_smart_units_for_source(
            src,
            unit,
            preferred_main,
            &mut staged_units,
            &mut notices,
            &mut issues,
        );
    }

    let mut virtual_files = Vec::with_capacity(staged_units.len());
    let mut virtual_rel_paths = Vec::with_capacity(staged_units.len());

    for (vrel, (text, mapping)) in staged_units {
        hasher.update_str(&vrel);
        hasher.update_str(text.as_str());

        let out_path = vsrc_root.join(&vrel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed creating virtual package folder '{}': {e}",
                    parent.display()
                )
            })?;
        }
        fs::write(&out_path, text.as_bytes()).map_err(|e| {
            format!(
                "Failed writing virtual source '{}': {e}",
                out_path.display()
            )
        })?;
        source_map.add_unit(mapping);
        virtual_files.push(out_path);
        virtual_rel_paths.push(vrel);
    }

    Ok(MaterializedWorkspace {
        vsrc_root: vsrc_root.to_path_buf(),
        virtual_files,
        virtual_rel_paths,
        source_map,
        notices,
        issues,
        vsrc_fingerprint: hasher.finalize_hex(),
        uses_direct_project_files: false,
    })
}

fn pick_primary_public_index(
    public_types: &[&JavaTypeSummary],
    orig_stem: &str,
    preferred_main: &str,
) -> usize {
    if !preferred_main.is_empty() {
        if let Some(i) = public_types
            .iter()
            .position(|t| t.qualified_name == preferred_main || t.name == preferred_main)
        {
            return i;
        }
    }
    if let Some(i) = public_types.iter().position(|t| t.name == orig_stem) {
        return i;
    }
    if let Some(i) = public_types.iter().position(|t| t.has_main) {
        return i;
    }
    0
}

fn build_smart_units_for_source(
    src: &DiscoveredSource,
    unit: &ParsedUnit,
    preferred_main: &str,
    staged: &mut BTreeMap<String, (String, VirtualUnitMapping)>,
    notices: &mut Vec<Notice>,
    issues: &mut Vec<Diagnostic>,
) {
    let pkg_name = unit.package.as_ref().map(|p| p.name.as_str()).unwrap_or("");
    let orig_stem = stem_of(&src.rel_path);
    let public_types: Vec<&JavaTypeSummary> = unit.types.iter().filter(|t| t.is_public).collect();
    let total_lines = count_lines(&src.content);

    // Case 1: Zero public top-level types (all package-private classes or empty / syntax-error file)
    if public_types.is_empty() {
        let target_stem = orig_stem;
        let vrel = expected_virtual_path(pkg_name, target_stem);
        let qname = unit
            .types
            .first()
            .map(|t| t.qualified_name.clone())
            .unwrap_or_else(|| {
                if pkg_name.is_empty() {
                    target_stem.to_owned()
                } else {
                    format!("{pkg_name}.{target_stem}")
                }
            });
        if !dir_matches_package(&src.rel_path, pkg_name) && !pkg_name.is_empty() {
            notices.push(Notice {
                code: "package-path-normalized".to_owned(),
                file: src.rel_path.clone(),
                message: format!(
                    "SmartBuild compiled '{}' under package path '{}' (original file untouched).",
                    src.rel_path, vrel
                ),
                hint: "Move the file into a matching package folder or use Export Standard Java Project."
                    .to_owned(),
            });
        }
        staged.insert(
            vrel.clone(),
            (
                src.content.clone(),
                VirtualUnitMapping {
                    virtual_file: vrel,
                    original_file: src.rel_path.clone(),
                    qualified_name: qname,
                    identity: true,
                    segments: make_identity_segment(&src.rel_path, total_lines),
                },
            ),
        );
        return;
    }

    // Case 2: Exactly 1 top-level public type (filename/package normalization only, NO source modification!)
    if public_types.len() == 1 {
        let pub_ty = public_types[0];
        let vrel = expected_virtual_path(pkg_name, &pub_ty.name);
        if orig_stem != pub_ty.name {
            notices.push(Notice {
                code: "filename-mismatch-normalized".to_owned(),
                file: src.rel_path.clone(),
                message: format!(
                    "SmartBuild compiled public {} '{}' from '{}' as '{}' without modifying your original file.",
                    pub_ty.kind, pub_ty.name, src.rel_path, vrel
                ),
                hint: format!(
                    "In Standard Java, public class '{}' must be saved as '{}.java'.",
                    pub_ty.name, pub_ty.name
                ),
            });
        } else if !dir_matches_package(&src.rel_path, pkg_name) && !pkg_name.is_empty() {
            notices.push(Notice {
                code: "package-path-normalized".to_owned(),
                file: src.rel_path.clone(),
                message: format!(
                    "SmartBuild mapped '{}' (package {}) to '{}' for compilation.",
                    src.rel_path, pkg_name, vrel
                ),
                hint: "Use Export Standard Java Project to reorganize folders to match packages."
                    .to_owned(),
            });
        }
        staged.insert(
            vrel.clone(),
            (
                src.content.clone(),
                VirtualUnitMapping {
                    virtual_file: vrel,
                    original_file: src.rel_path.clone(),
                    qualified_name: pub_ty.qualified_name.clone(),
                    identity: true,
                    segments: make_identity_segment(&src.rel_path, total_lines),
                },
            ),
        );
        return;
    }

    // Case 3: Multiple top-level public types in ONE .java file -> safe line-preserving split!
    let primary_idx = pick_primary_public_index(&public_types, orig_stem, preferred_main);
    let primary_ty = public_types[primary_idx];
    let mut blank_ranges = Vec::new();

    for (idx, sec_ty) in public_types.iter().enumerate() {
        if idx == primary_idx {
            continue;
        }
        blank_ranges.push((sec_ty.start_byte, sec_ty.end_byte));
        let sec_vrel = expected_virtual_path(pkg_name, &sec_ty.name);
        if staged.contains_key(&sec_vrel) {
            issues.push(Diagnostic {
                file: src.rel_path.clone(),
                virtual_file: sec_vrel,
                line: sec_ty.line,
                column: sec_ty.col,
                virtual_line: sec_ty.line,
                virtual_column: sec_ty.col,
                severity: "error".to_owned(),
                category: ErrorCategory::CodeError,
                message: format!(
                    "Duplicate public class '{}' conflicts with another file in package '{}'.",
                    sec_ty.name, pkg_name
                ),
                plain: format!("Two files declare public type `{}`.", sec_ty.name),
                hint: "Rename one of the duplicate public types.".to_owned(),
                stage: "virtual_sources".to_owned(),
                mapped: false,
            });
            continue;
        }

        let (sec_text, sec_segments) = extract_secondary_public_unit(src, unit, sec_ty);
        staged.insert(
            sec_vrel.clone(),
            (
                sec_text,
                VirtualUnitMapping {
                    virtual_file: sec_vrel.clone(),
                    original_file: src.rel_path.clone(),
                    qualified_name: sec_ty.qualified_name.clone(),
                    identity: false,
                    segments: sec_segments,
                },
            ),
        );
        notices.push(Notice {
            code: "multi-public-class-split".to_owned(),
            file: src.rel_path.clone(),
            message: format!(
                "SmartBuild split extra public {} '{}' from '{}' into virtual unit '{}' (original file untouched).",
                sec_ty.kind, sec_ty.name, src.rel_path, sec_vrel
            ),
            hint: "Standard javac allows only one public class per .java file. Use Export Standard Java Project for portable output."
                .to_owned(),
        });
    }

    let primary_text = blank_byte_ranges_preserving_lines(&src.content, &blank_ranges);
    let primary_vrel = expected_virtual_path(pkg_name, &primary_ty.name);
    let primary_identity =
        orig_stem == primary_ty.name && dir_matches_package(&src.rel_path, pkg_name);
    staged.insert(
        primary_vrel.clone(),
        (
            primary_text,
            VirtualUnitMapping {
                virtual_file: primary_vrel,
                original_file: src.rel_path.clone(),
                qualified_name: primary_ty.qualified_name.clone(),
                identity: primary_identity,
                segments: make_identity_segment(&src.rel_path, total_lines),
            },
        ),
    );
}

fn extract_secondary_public_unit(
    src: &DiscoveredSource,
    unit: &ParsedUnit,
    ty: &JavaTypeSummary,
) -> (String, Vec<SourceSegment>) {
    let mut out = String::new();
    let mut segments = Vec::new();
    let mut vline = 1usize;

    if let Some(pkg) = &unit.package {
        let slice = &src.content[pkg.start_byte..pkg.end_byte];
        let lines = count_lines(slice);
        out.push_str(slice);
        out.push('\n');
        segments.push(SourceSegment {
            virtual_start_line: vline,
            virtual_end_line: vline + lines - 1,
            original_file: src.rel_path.clone(),
            original_start_line: pkg.line,
            original_end_line: pkg.line + lines - 1,
            col_offset: 0,
        });
        vline += lines;
    }

    for imp in &unit.imports {
        let slice = &src.content[imp.start_byte..imp.end_byte];
        let lines = count_lines(slice);
        out.push_str(slice);
        out.push('\n');
        segments.push(SourceSegment {
            virtual_start_line: vline,
            virtual_end_line: vline + lines - 1,
            original_file: src.rel_path.clone(),
            original_start_line: imp.line,
            original_end_line: imp.line + lines - 1,
            col_offset: 0,
        });
        vline += lines;
    }

    let body_start = ty.start_byte.min(src.content.len());
    let body_end = ty.end_byte.min(src.content.len());
    let body_slice = &src.content[body_start..body_end];
    let orig_start_line = line_number_at_byte(&src.content, body_start);
    let body_lines = count_lines(body_slice);
    out.push_str(body_slice);
    out.push('\n');
    segments.push(SourceSegment {
        virtual_start_line: vline,
        virtual_end_line: vline + body_lines - 1,
        original_file: src.rel_path.clone(),
        original_start_line: orig_start_line,
        original_end_line: orig_start_line + body_lines - 1,
        col_offset: 0,
    });

    (out, segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_two_public_classes_preserving_line_mapping() {
        let dir = std::env::temp_dir().join(format!("lark-sb-vsrc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let src_text = "\
package demo;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        System.out.println(new Second().val());
    }
}

public class Second {
    public int val() {
        return unknownVar;
    }
}
";
        let disc = DiscoveredSource {
            rel_path: "Main.java".to_owned(),
            abs_path: None,
            content: src_text.to_owned(),
            content_hash: "h".to_owned(),
            from_overlay: true,
            is_test_candidate: false,
        };
        let symbols = SymbolIndex::build(std::slice::from_ref(&disc), None);
        let mat = materialize_workspace(
            &dir,
            &dir.join("vsrc"),
            &[disc],
            &symbols,
            BuildMode::SmartBuild,
            false,
            false,
            "",
        )
        .unwrap();

        assert_eq!(mat.virtual_rel_paths.len(), 2);
        assert!(mat.virtual_rel_paths.contains(&"demo/Main.java".to_owned()));
        assert!(mat
            .virtual_rel_paths
            .contains(&"demo/Second.java".to_owned()));
        assert!(!mat.notices.is_empty());

        // Line 5 inside demo/Second.java (`return unknownVar;`) maps back to line 12 in original Main.java!
        let (orig_f, orig_l, _, mapped) =
            mat.source_map
                .map_virtual_to_original("demo/Second.java", 5, 16);
        assert!(mapped);
        assert_eq!(orig_f, "Main.java");
        assert_eq!(orig_l, 12);

        let _ = fs::remove_dir_all(&dir);
    }
}
