//! Lark Chromatic theme schema validation, WCAG contrast helpers, migration, and resolution.

use std::collections::BTreeMap;

use lark_smartbuild::json::{obj, parse, JsonValue};

pub const CURATED_THEME_IDS: [&str; 13] = [
    "lark-dark",
    "lark-light",
    "midnight",
    "obsidian",
    "arctic",
    "ember",
    "aurora",
    "graphite",
    "flamingo",
    "kingfisher",
    "toucan",
    "peacock",
    "cockatiel",
];

pub fn migrate_theme_id(raw: &str) -> &'static str {
    let low = raw.trim().to_ascii_lowercase();
    match low.as_str() {
        "lark-dark" | "slate" | "desk" | "studio" | "ink" | "terminal" | "forest"
        | "monochrome" | "amber" | "canopy" | "volt" | "reef" | "carbon-rose"
        | "evergreen-gold" | "electric-charcoal" => "lark-dark",
        "lark-light" | "daylight" | "paper" | "fog" | "chalk" | "parchment" | "linen-ink"
        | "porcelain" | "lark-paper" | "lark-meadow" | "glacier-mint" | "silverstone" | "pearl"
        | "sakura" | "blossom" | "kawaii" | "pink" | "rose-quartz" | "citrus" | "solar"
        | "lark-lavender" => "lark-light",
        "midnight" | "navy" | "lark-twilight" | "ocean" | "inkwell" | "atelier" | "ultraviolet" => {
            "midnight"
        }
        "obsidian" | "nova" | "prism" | "magma" => "obsidian",
        "arctic" | "arctic-white" | "glacier" | "cloud-blue" | "lark-snowfall" | "lark-mint" => {
            "arctic"
        }
        "ember" | "copper" | "hearth" | "cedar" | "espresso" | "flare" | "rosewood" => "ember",
        "aurora" | "moss" | "tide" | "lagoon" | "harbor" | "lilac" | "candy" => "aurora",
        "graphite" => "graphite",
        "flamingo" => "flamingo",
        "kingfisher" => "kingfisher",
        "toucan" => "toucan",
        "peacock" => "peacock",
        "cockatiel" => "cockatiel",
        _ => "lark-dark",
    }
}

pub fn is_curated_theme(id: &str) -> bool {
    CURATED_THEME_IDS.contains(&id)
}

pub fn parse_hex_color(raw: &str) -> Option<(u8, u8, u8)> {
    let s = raw.trim();
    if !s.starts_with('#') {
        return None;
    }
    let hex = &s[1..];
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        3 | 4 => {
            let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
            let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
            let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
            Some((r, g, b))
        }
        6 | 8 => {
            let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
            let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
            let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
            Some((r, g, b))
        }
        _ => None,
    }
}

pub fn normalize_hex_color(raw: &str) -> Option<String> {
    let s = raw.trim();
    let (r, g, b) = parse_hex_color(s)?;
    if s.len() == 9 {
        let alpha = &s[7..9];
        Some(format!(
            "#{r:02X}{g:02X}{b:02X}{}",
            alpha.to_ascii_uppercase()
        ))
    } else {
        Some(format!("#{r:02X}{g:02X}{b:02X}"))
    }
}

pub fn relative_luminance(rgb: (u8, u8, u8)) -> f64 {
    fn channel(v: u8) -> f64 {
        let s = (v as f64) / 255.0;
        if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    }
    0.2126 * channel(rgb.0) + 0.7152 * channel(rgb.1) + 0.0722 * channel(rgb.2)
}

pub fn contrast_ratio(a: (u8, u8, u8), b: (u8, u8, u8)) -> f64 {
    let l1 = relative_luminance(a);
    let l2 = relative_luminance(b);
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

pub fn contrasting_ink(accent_hex: &str) -> &'static str {
    if let Some(rgb) = parse_hex_color(accent_hex) {
        let dark_ink = (15, 20, 26);
        let light_ink = (255, 255, 255);
        if contrast_ratio(rgb, dark_ink) >= contrast_ratio(rgb, light_ink) {
            "#0F141A"
        } else {
            "#FFFFFF"
        }
    } else {
        "#FFFFFF"
    }
}

fn contains_unsafe_payload(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    low.contains('<')
        || low.contains('>')
        || low.contains("url(")
        || low.contains("expression(")
        || low.contains("javascript:")
        || low.contains("data:")
        || low.contains(';')
}

const REQUIRED_SYNTAX_KEYS: [&str; 11] = [
    "keyword",
    "control",
    "type",
    "method",
    "string",
    "number",
    "field",
    "comment",
    "operator",
    "annotation",
    "constant",
];

fn default_fallback_tokens(mode: &str) -> BTreeMap<String, BTreeMap<String, String>> {
    let is_light = mode == "light";
    let mut app = BTreeMap::new();
    let mut workspace = BTreeMap::new();
    let mut editor = BTreeMap::new();
    let mut syntax = BTreeMap::new();

    if is_light {
        app.insert("windowBg".to_owned(), "#E9EBEF".to_owned());
        app.insert("toolbarBg".to_owned(), "#E9EBEF".to_owned());
        app.insert("statusBarBg".to_owned(), "#E9EBEF".to_owned());
        app.insert("railBg".to_owned(), "#E4E6EB".to_owned());
        app.insert("fgPrimary".to_owned(), "#252B35".to_owned());
        app.insert("fgSecondary".to_owned(), "#4D5666".to_owned());
        app.insert("fgMuted".to_owned(), "#646F80".to_owned());
        app.insert("border".to_owned(), "#D4D8E0".to_owned());
        app.insert("accent".to_owned(), "#397AA8".to_owned());

        workspace.insert("sidebarBg".to_owned(), "#F3F4F6".to_owned());
        workspace.insert("tabStripBg".to_owned(), "#ECEEF2".to_owned());
        workspace.insert("bottomPanelBg".to_owned(), "#F3F4F6".to_owned());

        editor.insert("editorBg".to_owned(), "#FFFFFF".to_owned());
        editor.insert("editorFg".to_owned(), "#252B35".to_owned());

        syntax.insert("keyword".to_owned(), "#9334AE".to_owned());
        syntax.insert("control".to_owned(), "#A32A9E".to_owned());
        syntax.insert("type".to_owned(), "#1858A8".to_owned());
        syntax.insert("method".to_owned(), "#79500E".to_owned());
        syntax.insert("string".to_owned(), "#287B46".to_owned());
        syntax.insert("number".to_owned(), "#B45C18".to_owned());
        syntax.insert("field".to_owned(), "#B0344C".to_owned());
        syntax.insert("comment".to_owned(), "#6C7687".to_owned());
        syntax.insert("operator".to_owned(), "#3B4454".to_owned());
        syntax.insert("annotation".to_owned(), "#8C6512".to_owned());
        syntax.insert("constant".to_owned(), "#9E4016".to_owned());
    } else {
        app.insert("windowBg".to_owned(), "#252930".to_owned());
        app.insert("toolbarBg".to_owned(), "#252930".to_owned());
        app.insert("statusBarBg".to_owned(), "#252930".to_owned());
        app.insert("railBg".to_owned(), "#1C1F25".to_owned());
        app.insert("fgPrimary".to_owned(), "#D8DEE9".to_owned());
        app.insert("fgSecondary".to_owned(), "#AAB4C4".to_owned());
        app.insert("fgMuted".to_owned(), "#7E8A9C".to_owned());
        app.insert("border".to_owned(), "#343B46".to_owned());
        app.insert("accent".to_owned(), "#69BDB2".to_owned());

        workspace.insert("sidebarBg".to_owned(), "#20242B".to_owned());
        workspace.insert("tabStripBg".to_owned(), "#1E2228".to_owned());
        workspace.insert("bottomPanelBg".to_owned(), "#1D2127".to_owned());

        editor.insert("editorBg".to_owned(), "#181B20".to_owned());
        editor.insert("editorFg".to_owned(), "#D8DEE9".to_owned());

        syntax.insert("keyword".to_owned(), "#C792EA".to_owned());
        syntax.insert("control".to_owned(), "#D68CE6".to_owned());
        syntax.insert("type".to_owned(), "#82AAFF".to_owned());
        syntax.insert("method".to_owned(), "#E5CF85".to_owned());
        syntax.insert("string".to_owned(), "#A8D99B".to_owned());
        syntax.insert("number".to_owned(), "#E6B980".to_owned());
        syntax.insert("field".to_owned(), "#F0A9B5".to_owned());
        syntax.insert("comment".to_owned(), "#7B8596".to_owned());
        syntax.insert("operator".to_owned(), "#9DB2CE".to_owned());
        syntax.insert("annotation".to_owned(), "#D9C378".to_owned());
        syntax.insert("constant".to_owned(), "#F2A879".to_owned());
    }

    let mut out = BTreeMap::new();
    out.insert("application".to_owned(), app);
    out.insert("workspace".to_owned(), workspace);
    out.insert("editor".to_owned(), editor);
    out.insert("syntax".to_owned(), syntax);
    out
}

pub fn validate_custom_theme_json(raw_json: &str) -> Result<JsonValue, String> {
    if raw_json.trim().is_empty() {
        return Err("Custom theme JSON is empty.".to_owned());
    }
    if raw_json.len() > 128 * 1024 {
        return Err("Custom theme JSON exceeds 128 KB limit.".to_owned());
    }
    if contains_unsafe_payload(raw_json) {
        return Err(
            "Custom theme rejected: contains unsafe HTML, URL, or CSS characters.".to_owned(),
        );
    }
    let root = parse(raw_json).map_err(|e| format!("Invalid theme JSON: {e}"))?;
    let root_obj = root
        .as_obj()
        .ok_or_else(|| "Theme JSON must be an object.".to_owned())?;

    let name = root_obj
        .get("name")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .ok_or_else(|| "Theme requires a non-empty 'name' (max 64 chars).".to_owned())?;

    let author = root_obj
        .get("author")
        .and_then(JsonValue::as_str)
        .unwrap_or("Custom")
        .trim();
    if author.len() > 64 {
        return Err("Theme 'author' exceeds 64 chars.".to_owned());
    }

    let schema_ver = root_obj
        .get("schemaVersion")
        .and_then(JsonValue::as_i64)
        .unwrap_or(1);
    if schema_ver != 1 {
        return Err(format!(
            "Unsupported theme schemaVersion {schema_ver}; expected 1."
        ));
    }

    let mode = match root_obj
        .get("mode")
        .and_then(JsonValue::as_str)
        .unwrap_or("dark")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "light" => "light",
        "dark" => "dark",
        other => {
            return Err(format!(
                "Invalid theme mode '{other}'; expected 'light' or 'dark'."
            ))
        }
    };

    let fallbacks = default_fallback_tokens(mode);
    let incoming_tokens = root_obj
        .get("tokens")
        .and_then(JsonValue::as_obj)
        .ok_or_else(|| "Theme requires a 'tokens' object.".to_owned())?;

    let mut normalized_sections = BTreeMap::new();
    let mut warnings: Vec<String> = Vec::new();

    for section in [
        "application",
        "workspace",
        "editor",
        "syntax",
        "interaction",
        "diagnostics",
        "terminal",
        "git",
    ] {
        let mut out_map = BTreeMap::new();
        if let Some(defaults) = fallbacks.get(section) {
            for (k, v) in defaults {
                out_map.insert(k.clone(), JsonValue::Str(v.clone()));
            }
        }
        if let Some(sec_obj) = incoming_tokens.get(section).and_then(JsonValue::as_obj) {
            for (tok_name, tok_val) in sec_obj {
                let Some(hex_str) = tok_val.as_str() else {
                    return Err(format!(
                        "Token '{section}.{tok_name}' must be a hex color string."
                    ));
                };
                let norm = normalize_hex_color(hex_str).ok_or_else(|| {
                    format!("Token '{section}.{tok_name}' has invalid hex color '{hex_str}'.")
                })?;
                out_map.insert(tok_name.clone(), JsonValue::Str(norm));
            }
        }
        normalized_sections.insert(section.to_owned(), JsonValue::Obj(out_map));
    }

    // Contrast validation between editorFg and editorBg
    if let (Some(ed_bg), Some(ed_fg)) = (
        normalized_sections
            .get("editor")
            .and_then(|s| s.get("editorBg"))
            .and_then(JsonValue::as_str)
            .and_then(parse_hex_color),
        normalized_sections
            .get("editor")
            .and_then(|s| s.get("editorFg"))
            .and_then(JsonValue::as_str)
            .and_then(parse_hex_color),
    ) {
        let ratio = contrast_ratio(ed_fg, ed_bg);
        if ratio < 4.5 {
            warnings.push(format!(
                "Low editor foreground/background contrast ({ratio:.2}:1; recommended >= 4.5:1)."
            ));
        }
        if let Some(syn_map) = normalized_sections
            .get("syntax")
            .and_then(JsonValue::as_obj)
        {
            for req in REQUIRED_SYNTAX_KEYS {
                if let Some(col) = syn_map
                    .get(req)
                    .and_then(JsonValue::as_str)
                    .and_then(parse_hex_color)
                {
                    let sr = contrast_ratio(col, ed_bg);
                    if sr < 3.0 {
                        warnings.push(format!(
                            "Syntax token '{req}' has low contrast against editorBg ({sr:.2}:1)."
                        ));
                    }
                }
            }
        }
    }

    // Compute accessible accentInk automatically if accent is provided
    if let Some(JsonValue::Obj(app_map)) = normalized_sections.get_mut("application") {
        let accent = app_map
            .get("accent")
            .and_then(JsonValue::as_str)
            .unwrap_or("#69BDB2")
            .to_owned();
        app_map
            .entry("accentInk".to_owned())
            .or_insert_with(|| JsonValue::Str(contrasting_ink(&accent).to_owned()));
    }

    let warn_arr = warnings.into_iter().map(JsonValue::Str).collect();
    Ok(obj(vec![
        ("ok", JsonValue::Bool(true)),
        (
            "theme",
            obj(vec![
                ("schemaVersion", JsonValue::Num(1.0)),
                ("name", JsonValue::Str(name.to_owned())),
                ("author", JsonValue::Str(author.to_owned())),
                ("mode", JsonValue::Str(mode.to_owned())),
                ("tokens", JsonValue::Obj(normalized_sections)),
            ]),
        ),
        ("warnings", JsonValue::Arr(warn_arr)),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_removed_themes_without_data_loss() {
        assert_eq!(migrate_theme_id("slate"), "lark-dark");
        assert_eq!(migrate_theme_id("daylight"), "lark-light");
        assert_eq!(migrate_theme_id("arctic-white"), "arctic");
        assert_eq!(migrate_theme_id("porcelain"), "lark-light");
        assert_eq!(migrate_theme_id("espresso"), "ember");
        assert_eq!(migrate_theme_id("graphite"), "graphite");
        assert_eq!(migrate_theme_id("Flamingo"), "flamingo");
        assert_eq!(migrate_theme_id("cockatiel"), "cockatiel");
        assert!(is_curated_theme("peacock"));
    }

    #[test]
    fn rejects_unsafe_and_malformed_custom_themes() {
        let xss = r##"{"name":"Evil","mode":"dark","tokens":{"editor":{"editorBg":"#000000\" onclick=alert(1)"}}}"##;
        assert!(validate_custom_theme_json(xss).is_err());

        let bad_hex =
            r##"{"name":"Bad","mode":"dark","tokens":{"editor":{"editorBg":"not-a-color"}}}"##;
        assert!(validate_custom_theme_json(bad_hex).is_err());
    }

    #[test]
    fn fills_missing_fallback_tokens_cleanly() {
        let minimal = r##"{"name":"Minimal Slate","mode":"dark","tokens":{"editor":{"editorBg":"#181b20"}}}"##;
        let out = validate_custom_theme_json(minimal).unwrap();
        assert_eq!(out.get("ok").and_then(JsonValue::as_bool), Some(true));
        let theme = out.get("theme").unwrap();
        let kw = theme
            .get("tokens")
            .and_then(|t| t.get("syntax"))
            .and_then(|s| s.get("keyword"))
            .and_then(JsonValue::as_str);
        assert_eq!(kw, Some("#C792EA"));
    }
}
