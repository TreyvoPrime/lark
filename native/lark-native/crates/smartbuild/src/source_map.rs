//! Bidirectional line/column SourceMap bridging virtual javac files back to original workspace files.

use crate::json::{obj, JsonValue};
use crate::model::{SourceMap, SourceSegment, VirtualUnitMapping};

impl SourceMap {
    pub fn add_unit(&mut self, unit: VirtualUnitMapping) {
        self.class_to_original_file
            .insert(unit.qualified_name.clone(), unit.original_file.clone());
        self.class_to_virtual_file
            .insert(unit.qualified_name.clone(), unit.virtual_file.clone());
        self.by_original_file
            .entry(unit.original_file.clone())
            .or_default()
            .push(unit.virtual_file.clone());
        self.by_virtual_file.insert(unit.virtual_file.clone(), unit);
    }

    /// Maps (virtual_rel_path, line, col) back to (original_file, original_line, original_col, mapped?).
    pub fn map_virtual_to_original(
        &self,
        virtual_path: &str,
        virt_line: usize,
        virt_col: usize,
    ) -> (String, usize, usize, bool) {
        let norm = virtual_path.replace('\\', "/");
        if let Some(unit) = self.find_unit_by_virtual(&norm) {
            if unit.identity {
                return (unit.original_file.clone(), virt_line, virt_col, false);
            }
            for seg in &unit.segments {
                if virt_line >= seg.virtual_start_line && virt_line <= seg.virtual_end_line {
                    let delta = virt_line - seg.virtual_start_line;
                    let orig_line = seg.original_start_line + delta;
                    let orig_col = if virt_col == 0 {
                        0
                    } else {
                        ((virt_col as isize) + seg.col_offset).max(1) as usize
                    };
                    return (seg.original_file.clone(), orig_line, orig_col, true);
                }
            }
            return (unit.original_file.clone(), virt_line.max(1), virt_col, true);
        }
        (norm, virt_line, virt_col, false)
    }

    /// Maps (original_file, line) to (qualified_class, virtual_line) for debugger breakpoints.
    pub fn map_breakpoint_to_virtual(
        &self,
        orig_file: &str,
        orig_line: usize,
    ) -> Option<(String, usize, String)> {
        let norm = orig_file.replace('\\', "/");
        let vfiles = self.by_original_file.get(&norm).or_else(|| {
            let base = norm.rsplit('/').next().unwrap_or(&norm);
            self.by_original_file
                .iter()
                .find(|(k, _)| k.ends_with(&format!("/{base}")) || *k == base)
                .map(|(_, v)| v)
        })?;

        for vpath in vfiles {
            if let Some(unit) = self.by_virtual_file.get(vpath) {
                if unit.identity {
                    return Some((
                        unit.qualified_name.clone(),
                        orig_line,
                        unit.virtual_file.clone(),
                    ));
                }
                for seg in &unit.segments {
                    if orig_line >= seg.original_start_line && orig_line <= seg.original_end_line {
                        let delta = orig_line - seg.original_start_line;
                        let vline = seg.virtual_start_line + delta;
                        return Some((
                            unit.qualified_name.clone(),
                            vline,
                            unit.virtual_file.clone(),
                        ));
                    }
                }
            }
        }
        // Fallback to first unit from original file if line was in header/whitespace
        let first_v = vfiles.first()?;
        let unit = self.by_virtual_file.get(first_v)?;
        Some((
            unit.qualified_name.clone(),
            orig_line,
            unit.virtual_file.clone(),
        ))
    }

    pub fn remap_stack_frame(&self, qualified_class: &str, line: usize) -> Option<(String, usize)> {
        let clean = qualified_class
            .split('$')
            .next()
            .unwrap_or(qualified_class)
            .trim();
        let vpath = self.class_to_virtual_file.get(clean).or_else(|| {
            // Also try matching unqualified suffix
            let dot_suffix = format!(".{clean}");
            self.class_to_virtual_file
                .iter()
                .find(|(k, _)| k.ends_with(&dot_suffix) || *k == clean)
                .map(|(_, v)| v)
        })?;
        let (orig_file, orig_line, _, _) = self.map_virtual_to_original(vpath, line, 1);
        Some((orig_file, orig_line))
    }

    fn find_unit_by_virtual(&self, norm: &str) -> Option<&VirtualUnitMapping> {
        if let Some(u) = self.by_virtual_file.get(norm) {
            return Some(u);
        }
        // Strip leading .../vsrc/ if javac printed full path
        if let Some(idx) = norm.rfind("/vsrc/") {
            let tail = &norm[idx + "/vsrc/".len()..];
            if let Some(u) = self.by_virtual_file.get(tail) {
                return Some(u);
            }
        }
        self.by_virtual_file
            .iter()
            .find(|(k, _)| norm.ends_with(&format!("/{k}")) || norm == *k)
            .map(|(_, v)| v)
    }

    pub fn to_json(&self) -> JsonValue {
        let units = self
            .by_virtual_file
            .values()
            .map(|u| {
                let segs = u
                    .segments
                    .iter()
                    .map(|s| {
                        obj(vec![
                            (
                                "virtualStartLine",
                                JsonValue::Num(s.virtual_start_line as f64),
                            ),
                            ("virtualEndLine", JsonValue::Num(s.virtual_end_line as f64)),
                            ("originalFile", JsonValue::Str(s.original_file.clone())),
                            (
                                "originalStartLine",
                                JsonValue::Num(s.original_start_line as f64),
                            ),
                            (
                                "originalEndLine",
                                JsonValue::Num(s.original_end_line as f64),
                            ),
                            ("colOffset", JsonValue::Num(s.col_offset as f64)),
                        ])
                    })
                    .collect();
                obj(vec![
                    ("virtualFile", JsonValue::Str(u.virtual_file.clone())),
                    ("originalFile", JsonValue::Str(u.original_file.clone())),
                    ("qualifiedName", JsonValue::Str(u.qualified_name.clone())),
                    ("identity", JsonValue::Bool(u.identity)),
                    ("segments", JsonValue::Arr(segs)),
                ])
            })
            .collect();
        let classes = self
            .class_to_original_file
            .iter()
            .map(|(k, v)| (k.as_str(), JsonValue::Str(v.clone())))
            .collect::<Vec<_>>();
        obj(vec![
            ("units", JsonValue::Arr(units)),
            ("classToOriginalFile", obj(classes)),
        ])
    }
}

pub fn make_identity_segment(orig_file: &str, line_count: usize) -> Vec<SourceSegment> {
    vec![SourceSegment {
        virtual_start_line: 1,
        virtual_end_line: line_count.max(1),
        original_file: orig_file.to_owned(),
        original_start_line: 1,
        original_end_line: line_count.max(1),
        col_offset: 0,
    }]
}
