//! Explicit allowlist, sanitization, schema migration, backup, and deterministic merge for Lark Sync.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::Path;

use crate::json::{self, JsonValue};

pub const SYNC_SCHEMA_VERSION: i64 = 1;
pub const MAX_SYNC_PAYLOAD_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncStrategy {
    UseSynced,
    KeepLocal,
    Merge,
}

impl SyncStrategy {
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "use_synced" | "use-synced" => Some(Self::UseSynced),
            "keep_local" | "keep-local" => Some(Self::KeepLocal),
            "merge" => Some(Self::Merge),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SyncCategoryMeta {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub default_enabled: bool,
    pub optional: bool,
    pub keys: &'static [&'static str],
}

pub const SYNC_CATEGORIES: &[SyncCategoryMeta] = &[
    SyncCategoryMeta {
        id: "theme",
        label: "Selected theme",
        description: "Active Lark interface theme.",
        default_enabled: true,
        optional: false,
        keys: &["theme"],
    },
    SyncCategoryMeta {
        id: "customThemes",
        label: "Custom themes",
        description: "Chromatic Studio custom theme definitions.",
        default_enabled: true,
        optional: false,
        keys: &["customThemeJson"],
    },
    SyncCategoryMeta {
        id: "syntax",
        label: "Syntax highlighting",
        description: "Editor syntax palette selection.",
        default_enabled: true,
        optional: false,
        keys: &["syntaxTheme"],
    },
    SyncCategoryMeta {
        id: "keywordColors",
        label: "Custom keyword colors",
        description: "Custom syntax keyword color overrides.",
        default_enabled: true,
        optional: false,
        keys: &["customKeywordColors"],
    },
    SyncCategoryMeta {
        id: "editorFont",
        label: "Editor font & size",
        description: "Font family, size, line height, and ligatures.",
        default_enabled: true,
        optional: false,
        keys: &["fontFamily", "fontSize", "editorLineHeight", "ligatures"],
    },
    SyncCategoryMeta {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        description: "Customized IDE command keybindings.",
        default_enabled: true,
        optional: false,
        keys: &["customKeybindings"],
    },
    SyncCategoryMeta {
        id: "editorBehavior",
        label: "Editor behavior",
        description: "Indentation, wrapping, minimap, line numbers, and autosave.",
        default_enabled: true,
        optional: false,
        keys: &[
            "indentSize",
            "indentWithTabs",
            "lineWrapping",
            "lineNumbers",
            "relativeLineNumbers",
            "minimapEnabled",
            "minimapWidth",
            "minimapSide",
            "minimapSyntax",
            "minimapMarkers",
            "rainbowBrackets",
            "indentGuides",
            "stickyScroll",
            "breadcrumbs",
            "whitespaceMode",
            "autoSave",
            "autoSaveDelayMs",
            "formatOnSave",
        ],
    },
    SyncCategoryMeta {
        id: "interface",
        label: "Interface preferences",
        description: "Accent color, system theme sync, density, UI font size, and explorer outlines.",
        default_enabled: true,
        optional: false,
        keys: &[
            "accentColor",
            "themeSync",
            "lightThemePref",
            "darkThemePref",
            "uiDensity",
            "uiFontSize",
            "trayOutlines",
        ],
    },
    SyncCategoryMeta {
        id: "toolbar",
        label: "Toolbar preferences",
        description: "Pinned toolbar actions and layout preferences.",
        default_enabled: true,
        optional: false,
        keys: &["pinnedTools"],
    },
    SyncCategoryMeta {
        id: "quickFix",
        label: "Quick Fix & intelligence",
        description: "Quick Fix strength, lightbulbs, inline diagnostics, and Smart Explain.",
        default_enabled: true,
        optional: false,
        keys: &[
            "intelEnabled",
            "quickFixEnabled",
            "quickFixStrength",
            "intelExplainEnabled",
            "intelLightbulbs",
            "intelInlineDiagnostics",
            "intelPreviews",
            "intelDelayMs",
            "intelBackgroundValidation",
            "intelQualitySuggestions",
            "intelUnusedImports",
        ],
    },
    SyncCategoryMeta {
        id: "smartBuild",
        label: "Build preferences",
        description: "Default build mode, compiler output simplification, and portable JVM flags.",
        default_enabled: true,
        optional: false,
        keys: &["defaultBuildMode", "simplifyCompilerOutput", "defaultJvmArgs"],
    },
    SyncCategoryMeta {
        id: "birdCompanion",
        label: "Bird companion",
        description: "Lark bird companion behavior preferences.",
        default_enabled: true,
        optional: false,
        keys: &["birdCompanionEnabled"],
    },
    SyncCategoryMeta {
        id: "profileAvatar",
        label: "Profile avatar",
        description: "Selected Lark bird avatar and Share display name.",
        default_enabled: true,
        optional: false,
        keys: &["shareBird", "shareDisplayName"],
    },
    SyncCategoryMeta {
        id: "extensions",
        label: "Extension preferences",
        description: "Optional portable tool and extension preferences.",
        default_enabled: false,
        optional: true,
        keys: &["extensionPrefs"],
    },
    SyncCategoryMeta {
        id: "bookmarks",
        label: "Bookmarks",
        description: "Optional portable code bookmark labels (never absolute file paths).",
        default_enabled: false,
        optional: true,
        keys: &["bookmarks"],
    },
];

pub fn default_category_toggles() -> BTreeMap<String, bool> {
    let mut map = BTreeMap::new();
    for cat in SYNC_CATEGORIES {
        map.insert(cat.id.to_owned(), cat.default_enabled);
    }
    map
}

pub fn category_for_key(key: &str) -> Option<&'static str> {
    for cat in SYNC_CATEGORIES {
        if cat.keys.contains(&key) {
            return Some(cat.id);
        }
    }
    None
}

/// Keys that must NEVER leave the local machine.
pub fn is_never_synced_key(key: &str) -> bool {
    matches!(
        key,
        "lastProject"
            | "githubToken"
            | "githubRefreshToken"
            | "githubTokenExpiresAt"
            | "githubLogin"
            | "githubClientId"
            | "githubClientSecret"
            | "githubAppSlug"
            | "githubAppOrigin"
            | "shareRelayUrl"
            | "shareRelayConfigured"
            | "terminalShell"
            | "terminalFontSize"
            | "terminalScrollback"
            | "terminalPrivateDefault"
            | "scaleFiles"
            | "scaleOutline"
            | "scaleConsole"
            | "scaleAssist"
            | "zoom"
            | "updateFeed"
            | "skippedUpdate"
            | "lastUpdateCheck"
            | "jdkPath"
            | "javaHome"
            | "windowBounds"
            | "recentProjects"
            | "sourceCode"
            | "projectFiles"
            | "accessToken"
            | "refreshToken"
            | "sessionToken"
    )
}

/// Returns true if a string looks like an absolute machine path or credential secret.
pub fn contains_sensitive_or_local_path(s: &str) -> bool {
    let bytes = s.as_bytes();
    for i in 0..bytes.len().saturating_sub(2) {
        if bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
        {
            return true;
        }
    }
    if s.contains("\\\\")
        || s.contains("/Users/")
        || s.contains("/home/")
        || s.contains("/etc/")
        || s.contains("/var/")
    {
        return true;
    }
    for prefix in [
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "lark_tok_",
        "lark_ref_",
        "Bearer ",
        "-----BEGIN ",
    ] {
        if s.contains(prefix) {
            return true;
        }
    }
    false
}

fn sanitize_jvm_args(raw: &str) -> String {
    raw.split_whitespace()
        .filter(|tok| !contains_sensitive_or_local_path(tok))
        .collect::<Vec<_>>()
        .join(" ")
}

fn sanitize_value(key: &str, val: &JsonValue) -> Option<JsonValue> {
    if is_never_synced_key(key) || category_for_key(key).is_none() {
        return None;
    }
    if key == "defaultJvmArgs" {
        return val.as_str().map(|s| JsonValue::Str(sanitize_jvm_args(s)));
    }
    match val {
        JsonValue::Null | JsonValue::Bool(_) | JsonValue::Num(_) => Some(val.clone()),
        JsonValue::Str(s) => {
            if s.len() > 64 * 1024 || contains_sensitive_or_local_path(s) {
                None
            } else {
                Some(JsonValue::Str(s.clone()))
            }
        }
        JsonValue::Arr(arr) => {
            let mut clean = Vec::new();
            for item in arr.iter().take(500) {
                if let Some(s) = item.as_str() {
                    if contains_sensitive_or_local_path(s) {
                        continue;
                    }
                }
                if let Some(obj) = item.as_obj() {
                    let has_bad = obj.values().any(|v| {
                        v.as_str()
                            .is_some_and(contains_sensitive_or_local_path)
                    });
                    if has_bad {
                        continue;
                    }
                }
                clean.push(item.clone());
            }
            Some(JsonValue::Arr(clean))
        }
        JsonValue::Obj(map) => {
            let mut clean = BTreeMap::new();
            for (k, v) in map {
                if let Some(s) = v.as_str() {
                    if contains_sensitive_or_local_path(s) {
                        continue;
                    }
                }
                clean.insert(k.clone(), v.clone());
            }
            Some(JsonValue::Obj(clean))
        }
    }
}

/// Extracts only allowlisted, enabled-category portable settings into a versioned sync envelope.
pub fn extract_portable_payload(
    local_settings: &JsonValue,
    category_toggles: &BTreeMap<String, bool>,
    unknown_remote_fields: &BTreeMap<String, JsonValue>,
) -> JsonValue {
    let mut settings_map = BTreeMap::new();
    if let Some(obj) = local_settings.as_obj() {
        for (k, v) in obj {
            let Some(cat) = category_for_key(k) else {
                continue;
            };
            let enabled = category_toggles.get(cat).copied().unwrap_or_else(|| {
                SYNC_CATEGORIES
                    .iter()
                    .find(|c| c.id == cat)
                    .map(|c| c.default_enabled)
                    .unwrap_or(false)
            });
            if !enabled {
                continue;
            }
            if let Some(clean) = sanitize_value(k, v) {
                settings_map.insert(k.clone(), clean);
            }
        }
    }
    // Preserve forward-compatible unknown fields from newer Lark versions.
    for (k, v) in unknown_remote_fields {
        if !settings_map.contains_key(k) && !is_never_synced_key(k) {
            settings_map.insert(k.clone(), v.clone());
        }
    }

    json::obj(vec![
        ("schemaVersion", JsonValue::Num(SYNC_SCHEMA_VERSION as f64)),
        ("settings", JsonValue::Obj(settings_map)),
    ])
}

/// Categories that may go to a GitHub *secret* gist. Secret gists are readable by anyone with
/// the link, so only look-and-feel / editor preferences are included (no profile, shortcuts,
/// JVM arguments, extensions or bookmarks).
pub const GIST_CATEGORIES: &[&str] = &["theme", "customThemes", "syntax", "keywordColors", "editorFont", "editorBehavior", "interface"];

/// True for strings that look like GitHub / OAuth credentials, regardless of key name.
pub fn looks_like_secret(s: &str) -> bool {
    let t = s.trim();
    ["gho_", "ghp_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "sk-", "xox"].iter().any(|p| t.starts_with(p))
        || t.contains("-----BEGIN")
}

fn gist_toggles() -> BTreeMap<String, bool> {
    let mut map = BTreeMap::new();
    for cat in SYNC_CATEGORIES {
        map.insert(cat.id.to_owned(), GIST_CATEGORIES.contains(&cat.id));
    }
    map
}

fn strip_secrets(map: &mut BTreeMap<String, JsonValue>) {
    map.retain(|k, v| {
        if is_never_synced_key(k) || !category_for_key(k).map(|c| GIST_CATEGORIES.contains(&c)).unwrap_or(false) {
            return false;
        }
        match v {
            JsonValue::Str(s) => !looks_like_secret(s) && !contains_sensitive_or_local_path(s),
            other => !looks_like_secret(&other.to_json_string()),
        }
    });
}

/// Payload written to the lark-settings.json gist.
pub fn gist_payload(local_settings: &JsonValue) -> JsonValue {
    let base = extract_portable_payload(local_settings, &gist_toggles(), &BTreeMap::new());
    let mut settings = base.get("settings").and_then(JsonValue::as_obj).cloned().unwrap_or_default();
    strip_secrets(&mut settings);
    json::obj(vec![
        ("schemaVersion", JsonValue::Num(SYNC_SCHEMA_VERSION as f64)),
        ("app", JsonValue::Str("Lark".to_owned())),
        ("settings", JsonValue::Obj(settings)),
    ])
}

/// Settings from a downloaded gist that are safe to apply locally.
pub fn gist_apply(remote: &JsonValue) -> Result<JsonValue, String> {
    let (mut known, _unknown) = validate_remote_payload(remote)?;
    strip_secrets(&mut known);
    Ok(JsonValue::Obj(known))
}

/// Validates and migrates a remote sync payload. Returns `(portable_settings, unknown_fields)`.
pub fn validate_remote_payload(
    payload: &JsonValue,
) -> Result<(BTreeMap<String, JsonValue>, BTreeMap<String, JsonValue>), String> {
    let serialized = payload.to_json_string();
    if serialized.len() > MAX_SYNC_PAYLOAD_BYTES {
        return Err("Remote sync payload exceeds maximum allowed size".to_owned());
    }
    let schema = payload
        .get("schemaVersion")
        .and_then(JsonValue::as_i64)
        .unwrap_or(1);
    if schema < 1 {
        return Err("Invalid sync schemaVersion".to_owned());
    }
    let settings_obj = payload
        .get("settings")
        .and_then(JsonValue::as_obj)
        .ok_or_else(|| "Sync payload missing settings object".to_owned())?;

    let mut known = BTreeMap::new();
    let mut unknown = BTreeMap::new();
    for (k, v) in settings_obj {
        if is_never_synced_key(k) {
            continue;
        }
        if category_for_key(k).is_some() {
            if let Some(clean) = sanitize_value(k, v) {
                known.insert(k.clone(), clean);
            }
        } else {
            // Unknown field from a newer Lark version: preserve safely without executing or applying.
            unknown.insert(k.clone(), v.clone());
        }
    }
    Ok((known, unknown))
}

#[derive(Debug, Clone)]
pub struct MergeOutcome {
    pub merged_settings: BTreeMap<String, JsonValue>,
    pub conflict_copies: BTreeMap<String, JsonValue>,
    pub changed_keys: Vec<String>,
}

/// Deterministic field-level merge / resolution between local and remote portable settings.
pub fn resolve_settings(
    local_settings: &JsonValue,
    remote_portable: &BTreeMap<String, JsonValue>,
    base_portable: &BTreeMap<String, JsonValue>,
    category_toggles: &BTreeMap<String, bool>,
    strategy: SyncStrategy,
) -> MergeOutcome {
    let local_map = local_settings.as_obj().cloned().unwrap_or_default();
    let mut result = local_map.clone();
    let mut conflict_copies = BTreeMap::new();
    let mut changed = BTreeSet::new();

    for (k, remote_val) in remote_portable {
        let Some(cat) = category_for_key(k) else {
            continue;
        };
        if !category_toggles.get(cat).copied().unwrap_or(true) {
            continue;
        }
        let local_val = local_map.get(k);
        let base_val = base_portable.get(k);

        match strategy {
            SyncStrategy::KeepLocal => {}
            SyncStrategy::UseSynced => {
                if local_val != Some(remote_val) {
                    result.insert(k.clone(), remote_val.clone());
                    changed.insert(k.clone());
                }
            }
            SyncStrategy::Merge => {
                if local_val == Some(remote_val) {
                    continue;
                }
                if local_val.is_none() || local_val == base_val {
                    // Local was not modified since base -> take remote cleanly.
                    result.insert(k.clone(), remote_val.clone());
                    changed.insert(k.clone());
                } else if base_val.is_some() && Some(remote_val) == base_val {
                    // Remote was not modified since base -> keep local cleanly.
                } else if k == "customKeybindings" {
                    // Merge map keys deterministically and preserve any conflicting local binding as a recoverable copy.
                    if let (Some(l_obj), Some(r_obj)) =
                        (local_val.and_then(JsonValue::as_obj), remote_val.as_obj())
                    {
                        let mut merged_kb = r_obj.clone();
                        let mut conflicts = BTreeMap::new();
                        for (cmd, l_bind) in l_obj {
                            if let Some(r_bind) = r_obj.get(cmd) {
                                if r_bind != l_bind {
                                    conflicts.insert(cmd.clone(), l_bind.clone());
                                }
                            } else {
                                merged_kb.insert(cmd.clone(), l_bind.clone());
                            }
                        }
                        if !conflicts.is_empty() {
                            conflict_copies.insert(
                                "customKeybindingsLocalBackup".to_owned(),
                                JsonValue::Obj(conflicts),
                            );
                        }
                        result.insert(k.clone(), JsonValue::Obj(merged_kb));
                        changed.insert(k.clone());
                    }
                } else if k == "customThemeJson" {
                    // Both sides customized theme: apply remote and preserve local theme as recoverable conflict copy.
                    if let Some(lv) = local_val {
                        conflict_copies.insert("customThemeJsonLocalBackup".to_owned(), lv.clone());
                    }
                    result.insert(k.clone(), remote_val.clone());
                    changed.insert(k.clone());
                } else {
                    // For ordinary scalar settings in Merge mode on initial connect or true conflict,
                    // prefer remote synced setting while local backup remains restorable.
                    result.insert(k.clone(), remote_val.clone());
                    changed.insert(k.clone());
                }
            }
        }
    }

    MergeOutcome {
        merged_settings: result,
        conflict_copies,
        changed_keys: changed.into_iter().collect(),
    }
}

pub fn create_local_backup(backup_path: &Path, settings: &JsonValue) -> io::Result<()> {
    if let Some(parent) = backup_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = backup_path.with_extension("json.larktmp");
    fs::write(&tmp, settings.to_json_string())?;
    fs::rename(tmp, backup_path)?;
    Ok(())
}

pub fn read_local_backup(backup_path: &Path) -> io::Result<Option<JsonValue>> {
    match fs::read_to_string(backup_path) {
        Ok(raw) => {
            let parsed = json::parse(&raw)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            Ok(Some(parsed))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_sensitive_and_device_specific_keys() {
        let local = json::obj(vec![
            ("theme", JsonValue::Str("obsidian".to_owned())),
            ("githubToken", JsonValue::Str("gho_secret".to_owned())),
            ("lastProject", JsonValue::Str("C:\\Users\\alex\\Proj".to_owned())),
            ("terminalShell", JsonValue::Str("powershell".to_owned())),
            ("scaleFiles", JsonValue::Num(120.0)),
            ("defaultJvmArgs", JsonValue::Str("-Xmx1G -Dhome=C:\\jdk25".to_owned())),
        ]);
        let toggles = default_category_toggles();
        let payload = extract_portable_payload(&local, &toggles, &BTreeMap::new());
        let settings = payload.get("settings").unwrap().as_obj().unwrap();
        assert_eq!(settings.get("theme").and_then(JsonValue::as_str), Some("obsidian"));
        assert!(!settings.contains_key("githubToken"));
        assert!(!settings.contains_key("lastProject"));
        assert!(!settings.contains_key("terminalShell"));
        assert!(!settings.contains_key("scaleFiles"));
        assert_eq!(
            settings.get("defaultJvmArgs").and_then(JsonValue::as_str),
            Some("-Xmx1G")
        );
    }

    #[test]
    fn gist_payload_never_contains_credentials_or_secrets() {
        let local = json::obj(vec![
            ("theme", JsonValue::Str("flamingo".to_owned())),
            ("fontSize", JsonValue::Num(14.0)),
            ("githubToken", JsonValue::Str("gho_secret".to_owned())),
            ("githubRefreshToken", JsonValue::Str("ghr_secret".to_owned())),
            ("githubClientSecret", JsonValue::Str("appsecret".to_owned())),
            ("githubClientId", JsonValue::Str("Iv1.abc".to_owned())),
            ("shareRelayUrl", JsonValue::Str("wss://relay".to_owned())),
            ("accessToken", JsonValue::Str("x".to_owned())),
            ("shareDisplayName", JsonValue::Str("Treyvon".to_owned())),
            ("defaultJvmArgs", JsonValue::Str("-Xmx1G".to_owned())),
            ("accentColor", JsonValue::Str("ghp_looksLikeAToken".to_owned())),
        ]);
        let payload = gist_payload(&local);
        let text = payload.to_json_string();
        let settings = payload.get("settings").unwrap().as_obj().unwrap();
        assert_eq!(settings.get("theme").and_then(JsonValue::as_str), Some("flamingo"));
        assert!(settings.contains_key("fontSize"));
        for secret in ["gho_secret", "ghr_secret", "appsecret", "Iv1.abc", "wss://relay", "ghp_looksLikeAToken"] {
            assert!(!text.contains(secret), "{secret} leaked into gist payload");
        }
        for key in ["githubToken", "githubRefreshToken", "githubClientSecret", "githubClientId", "shareRelayUrl", "accessToken", "shareDisplayName", "defaultJvmArgs"] {
            assert!(!settings.contains_key(key), "{key} must not be synced to a gist");
        }
    }

    #[test]
    fn gist_apply_drops_injected_secret_fields() {
        let remote = json::obj(vec![
            ("schemaVersion", JsonValue::Num(1.0)),
            ("settings", json::obj(vec![
                ("theme", JsonValue::Str("toucan".to_owned())),
                ("githubToken", JsonValue::Str("gho_evil".to_owned())),
                ("updateFeed", JsonValue::Str("https://evil.example/update.json".to_owned())),
            ])),
        ]);
        let applied = gist_apply(&remote).unwrap();
        let m = applied.as_obj().unwrap();
        assert_eq!(m.get("theme").and_then(JsonValue::as_str), Some("toucan"));
        assert!(!m.contains_key("githubToken"));
        assert!(!m.contains_key("updateFeed"));
    }

    #[test]
    fn merge_preserves_custom_keybinding_conflicts_as_recoverable_copy() {
        let local = json::obj(vec![(
            "customKeybindings",
            json::obj(vec![
                ("run.project", JsonValue::Str("F6".to_owned())),
                ("file.save", JsonValue::Str("Ctrl+S".to_owned())),
            ]),
        )]);
        let mut remote = BTreeMap::new();
        remote.insert(
            "customKeybindings".to_owned(),
            json::obj(vec![
                ("run.project", JsonValue::Str("F5".to_owned())),
                ("edit.find", JsonValue::Str("Ctrl+F".to_owned())),
            ]),
        );
        let outcome = resolve_settings(
            &local,
            &remote,
            &BTreeMap::new(),
            &default_category_toggles(),
            SyncStrategy::Merge,
        );
        let merged = outcome.merged_settings.get("customKeybindings").unwrap();
        assert_eq!(merged.get("file.save").and_then(JsonValue::as_str), Some("Ctrl+S"));
        assert_eq!(merged.get("edit.find").and_then(JsonValue::as_str), Some("Ctrl+F"));
        assert!(outcome.conflict_copies.contains_key("customKeybindingsLocalBackup"));
    }
}
