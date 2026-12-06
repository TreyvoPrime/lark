use std::collections::BTreeMap;

use crate::json_lite::JsonValue;

#[derive(Debug, Clone, PartialEq)]
pub struct ShortcutCheck {
    pub ok: bool,
    pub normalized: String,
    pub key_count: usize,
    pub reason: String,
    pub browser_reserved: bool,
}

const MOD_ORDER: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];
const BROWSER_RESERVED: [&str; 4] = ["Ctrl+W", "Ctrl+N", "Ctrl+T", "Ctrl+Tab"];

fn normalize_token(tok: &str) -> String {
    let raw = tok.trim();
    if raw.is_empty() {
        return String::new();
    }
    let low = raw.to_ascii_lowercase();
    match low.as_str() {
        "ctrl" | "control" | "cmd" | "command" => "Ctrl".to_owned(),
        "alt" | "option" => "Alt".to_owned(),
        "shift" => "Shift".to_owned(),
        "meta" | "super" | "win" => "Meta".to_owned(),
        " " | "space" | "spacebar" => "Space".to_owned(),
        "esc" | "escape" => "Esc".to_owned(),
        "up" | "arrowup" => "Up".to_owned(),
        "down" | "arrowdown" => "Down".to_owned(),
        "left" | "arrowleft" => "Left".to_owned(),
        "right" | "arrowright" => "Right".to_owned(),
        "backslash" => "\\".to_owned(),
        "comma" => ",".to_owned(),
        "period" => ".".to_owned(),
        "slash" => "/".to_owned(),
        "enter" | "return" => "Enter".to_owned(),
        "tab" => "Tab".to_owned(),
        "backspace" => "Backspace".to_owned(),
        "delete" => "Delete".to_owned(),
        _ => {
            if let Some(rest) = low.strip_prefix('f') {
                if let Ok(num) = rest.parse::<u8>() {
                    if (1..=12).contains(&num) {
                        return format!("F{num}");
                    }
                }
            }
            if raw.chars().count() == 1 {
                raw.to_uppercase()
            } else {
                let mut chars = raw.chars();
                match chars.next() {
                    Some(first) => first.to_uppercase().to_string() + chars.as_str(),
                    None => String::new(),
                }
            }
        }
    }
}

pub fn validate_two_key(chord: &str) -> ShortcutCheck {
    let trimmed = chord.trim();
    if trimmed.is_empty() {
        return ShortcutCheck {
            ok: true,
            normalized: String::new(),
            key_count: 0,
            reason: String::new(),
            browser_reserved: false,
        };
    }

    // Reject multi-stage chords separated by whitespace around non-'+' tokens
    let mut prev_ws = false;
    let mut prev_plus = false;
    for ch in trimmed.chars() {
        if ch.is_whitespace() {
            prev_ws = true;
        } else {
            if prev_ws && ch != '+' && !prev_plus {
                return ShortcutCheck {
                    ok: false,
                    normalized: trimmed.to_owned(),
                    key_count: 3,
                    reason: "Multi-stage shortcuts are not allowed (2-key maximum).".to_owned(),
                    browser_reserved: false,
                };
            }
            prev_ws = false;
            prev_plus = ch == '+';
        }
    }

    let raw_parts: Vec<String> = trimmed
        .split('+')
        .map(normalize_token)
        .filter(|s| !s.is_empty())
        .collect();

    let mut mods: Vec<String> = Vec::new();
    let mut primary = String::new();
    let mut extra_primary = false;
    for p in &raw_parts {
        if MOD_ORDER.contains(&p.as_str()) {
            if !mods.contains(p) {
                mods.push(p.clone());
            }
        } else if primary.is_empty() {
            primary = p.clone();
        } else {
            extra_primary = true;
        }
    }
    mods.sort_by_key(|m| MOD_ORDER.iter().position(|o| o == m).unwrap_or(99));

    let normalized = if primary.is_empty() {
        mods.join("+")
    } else if mods.is_empty() {
        primary.clone()
    } else {
        format!("{}+{}", mods.join("+"), primary)
    };
    let unique_count = mods.len() + usize::from(!primary.is_empty()) + usize::from(extra_primary);

    if raw_parts.len() > 2 || unique_count > 2 || extra_primary {
        return ShortcutCheck {
            ok: false,
            normalized,
            key_count: raw_parts.len().max(unique_count),
            reason: "Shortcuts can use at most 2 simultaneous keys.".to_owned(),
            browser_reserved: false,
        };
    }
    if primary.is_empty() {
        return ShortcutCheck {
            ok: false,
            normalized,
            key_count: unique_count,
            reason: "Shortcut must include one primary key (e.g. Ctrl+S or F5).".to_owned(),
            browser_reserved: false,
        };
    }
    if mods.len() == 1 && mods[0] == "Shift" && primary.chars().count() == 1 {
        return ShortcutCheck {
            ok: false,
            normalized,
            key_count: 2,
            reason: "Shift + single character interferes with typing.".to_owned(),
            browser_reserved: false,
        };
    }

    let browser_reserved = BROWSER_RESERVED.contains(&normalized.as_str());
    ShortcutCheck {
        ok: true,
        normalized,
        key_count: unique_count,
        reason: String::new(),
        browser_reserved,
    }
}

fn contexts_overlap(a: &str, b: &str) -> bool {
    if (a == "non_debug" && b == "debugger") || (a == "debugger" && b == "non_debug") {
        return false;
    }
    a == "global" || b == "global" || a == b
}

#[derive(Debug, Clone)]
pub struct BindingEntry {
    pub id: String,
    pub context: String,
    pub shortcut: String,
}

pub fn validate_binding_table(entries: &[BindingEntry]) -> JsonValue {
    let mut errors: Vec<JsonValue> = Vec::new();
    let mut conflicts: Vec<JsonValue> = Vec::new();
    let mut checked: Vec<(&BindingEntry, ShortcutCheck)> = Vec::new();

    for entry in entries {
        let check = validate_two_key(&entry.shortcut);
        if !check.ok {
            let mut obj = BTreeMap::new();
            obj.insert("id".to_owned(), JsonValue::Str(entry.id.clone()));
            obj.insert(
                "shortcut".to_owned(),
                JsonValue::Str(entry.shortcut.clone()),
            );
            obj.insert("reason".to_owned(), JsonValue::Str(check.reason.clone()));
            errors.push(JsonValue::Obj(obj));
        }
        checked.push((entry, check));
    }

    for i in 0..checked.len() {
        let (a, ca) = &checked[i];
        if !ca.ok || ca.normalized.is_empty() {
            continue;
        }
        for (b, cb) in checked.iter().skip(i + 1) {
            if !cb.ok || cb.normalized.is_empty() || ca.normalized != cb.normalized {
                continue;
            }
            if contexts_overlap(&a.context, &b.context) {
                let mut obj = BTreeMap::new();
                obj.insert("a".to_owned(), JsonValue::Str(a.id.clone()));
                obj.insert("b".to_owned(), JsonValue::Str(b.id.clone()));
                obj.insert("shortcut".to_owned(), JsonValue::Str(ca.normalized.clone()));
                conflicts.push(JsonValue::Obj(obj));
            }
        }
    }

    let mut out = BTreeMap::new();
    out.insert(
        "ok".to_owned(),
        JsonValue::Bool(errors.is_empty() && conflicts.is_empty()),
    );
    out.insert("errors".to_owned(), JsonValue::Arr(errors));
    out.insert("conflicts".to_owned(), JsonValue::Arr(conflicts));
    JsonValue::Obj(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_two_key_and_detects_context_conflicts() {
        assert!(!validate_two_key("Ctrl+Shift+P").ok);
        assert!(!validate_two_key("Ctrl+K Ctrl+S").ok);
        assert!(validate_two_key("control + .").ok);

        let entries = vec![
            BindingEntry {
                id: "code.renameSymbol".to_owned(),
                context: "editor".to_owned(),
                shortcut: "F2".to_owned(),
            },
            BindingEntry {
                id: "file.rename".to_owned(),
                context: "explorer".to_owned(),
                shortcut: "F2".to_owned(),
            },
        ];
        assert_eq!(
            validate_binding_table(&entries)
                .get("ok")
                .and_then(JsonValue::as_bool),
            Some(true)
        );
    }
}
