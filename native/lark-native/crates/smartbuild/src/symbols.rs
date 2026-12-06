//! Incremental Java Symbol & Entry-Point Index backed by structural AST parsing.

use std::collections::BTreeMap;

use crate::discovery::DiscoveredSource;
use crate::json::{obj, JsonValue};
use crate::model::{EntryPoint, JavaTypeSummary, ParsedUnit};
use crate::parser::parse_java_unit;

#[derive(Debug, Clone, Default)]
pub struct SymbolIndex {
    pub units: BTreeMap<String, ParsedUnit>,
    pub types_by_qualified: BTreeMap<String, Vec<(String, JavaTypeSummary)>>,
    pub types_by_simple: BTreeMap<String, Vec<(String, JavaTypeSummary)>>,
    pub entry_points: Vec<EntryPoint>,
    pub packages: BTreeMap<String, Vec<String>>,
    pub index_hash: String,
}

impl SymbolIndex {
    pub fn build(sources: &[DiscoveredSource], previous: Option<&SymbolIndex>) -> Self {
        let mut idx = SymbolIndex::default();
        let mut total_hasher = crate::hash::Sha256::new();

        for src in sources {
            total_hasher.update_str(&src.rel_path);
            total_hasher.update_str(&src.content_hash);

            let parsed = if let Some(prev) = previous {
                if let Some(cached_unit) = prev.units.get(&src.rel_path) {
                    if cached_unit.content_hash == src.content_hash {
                        cached_unit.clone()
                    } else {
                        parse_java_unit(&src.rel_path, &src.content, src.content_hash.clone())
                    }
                } else {
                    parse_java_unit(&src.rel_path, &src.content, src.content_hash.clone())
                }
            } else {
                parse_java_unit(&src.rel_path, &src.content, src.content_hash.clone())
            };

            let pkg_name = parsed
                .package
                .as_ref()
                .map(|p| p.name.clone())
                .unwrap_or_default();
            idx.packages
                .entry(pkg_name)
                .or_default()
                .push(src.rel_path.clone());

            for ty in &parsed.types {
                idx.types_by_qualified
                    .entry(ty.qualified_name.clone())
                    .or_default()
                    .push((src.rel_path.clone(), ty.clone()));
                idx.types_by_simple
                    .entry(ty.name.clone())
                    .or_default()
                    .push((src.rel_path.clone(), ty.clone()));

                if ty.has_main {
                    idx.entry_points.push(EntryPoint {
                        class_name: ty.name.clone(),
                        qualified_name: ty.qualified_name.clone(),
                        file: src.rel_path.clone(),
                        line: ty.main_line,
                        signature: if ty.java21_compact_main {
                            "void main()".to_owned()
                        } else {
                            "public static void main(String[] args)".to_owned()
                        },
                        is_named_main: ty.name == "Main",
                        java21_compact_main: ty.java21_compact_main,
                    });
                }
            }
            idx.units.insert(src.rel_path.clone(), parsed);
        }

        // Deterministic sort: classic Main first, then public static main, then compact main, then name/file
        idx.entry_points.sort_by(|a, b| {
            b.is_named_main
                .cmp(&a.is_named_main)
                .then_with(|| a.java21_compact_main.cmp(&b.java21_compact_main))
                .then_with(|| a.qualified_name.cmp(&b.qualified_name))
                .then_with(|| a.file.cmp(&b.file))
        });

        idx.index_hash = total_hasher.finalize_hex();
        idx
    }

    pub fn resolve_main_class(
        &self,
        requested: &str,
        java_major: u32,
    ) -> Result<Option<EntryPoint>, String> {
        let req = requested.trim();
        let supported_entries: Vec<&EntryPoint> = self
            .entry_points
            .iter()
            .filter(|e| !e.java21_compact_main || java_major >= 21)
            .collect();

        if req.is_empty() {
            return Ok(supported_entries.first().map(|e| (*e).clone()));
        }

        if let Some(ep) = supported_entries.iter().find(|e| e.qualified_name == req) {
            return Ok(Some((*ep).clone()));
        }
        if let Some(ep) = supported_entries.iter().find(|e| e.class_name == req) {
            return Ok(Some((*ep).clone()));
        }
        // Check if requested class exists in project even without detected main (e.g. JUnit or inheritance main)
        if let Some(matches) = self.types_by_qualified.get(req) {
            if let Some((file, ty)) = matches.first() {
                return Ok(Some(EntryPoint {
                    class_name: ty.name.clone(),
                    qualified_name: ty.qualified_name.clone(),
                    file: file.clone(),
                    line: ty.line,
                    signature: "configured".to_owned(),
                    is_named_main: ty.name == "Main",
                    java21_compact_main: ty.java21_compact_main,
                }));
            }
        }
        if let Some(matches) = self.types_by_simple.get(req) {
            if matches.len() == 1 {
                let (file, ty) = &matches[0];
                return Ok(Some(EntryPoint {
                    class_name: ty.name.clone(),
                    qualified_name: ty.qualified_name.clone(),
                    file: file.clone(),
                    line: ty.line,
                    signature: "configured".to_owned(),
                    is_named_main: ty.name == "Main",
                    java21_compact_main: ty.java21_compact_main,
                }));
            }
        }

        // Check if it was a Java 21 compact main on JDK < 21
        if let Some(compact) = self
            .entry_points
            .iter()
            .find(|e| e.java21_compact_main && (e.qualified_name == req || e.class_name == req))
        {
            return Err(format!(
                "Entry point '{}' uses instance/compact main(), which requires JDK 21+ (detected JDK {}).",
                compact.qualified_name, java_major
            ));
        }

        Err(format!(
            "Selected main class '{}' was not found in the project's Java source files.",
            req
        ))
    }

    pub fn to_json(&self) -> JsonValue {
        let entries = self.entry_points.iter().map(|e| e.to_json()).collect();
        let types = self
            .types_by_qualified
            .values()
            .flatten()
            .map(|(file, ty)| {
                obj(vec![
                    ("file", JsonValue::Str(file.clone())),
                    ("name", JsonValue::Str(ty.name.clone())),
                    ("qualifiedName", JsonValue::Str(ty.qualified_name.clone())),
                    ("kind", JsonValue::Str(ty.kind.clone())),
                    ("isPublic", JsonValue::Bool(ty.is_public)),
                    ("line", JsonValue::Num(ty.line as f64)),
                    ("hasMain", JsonValue::Bool(ty.has_main)),
                ])
            })
            .collect();
        obj(vec![
            ("indexHash", JsonValue::Str(self.index_hash.clone())),
            ("fileCount", JsonValue::Num(self.units.len() as f64)),
            ("entryPoints", JsonValue::Arr(entries)),
            ("types", JsonValue::Arr(types)),
        ])
    }
}
