use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::json_lite::{self, JsonValue};
use crate::keybindings;

pub const CURRENT_SCHEMA_VERSION: i64 = 2;

#[derive(Debug, Clone, PartialEq)]
pub struct WorkspaceState {
    pub schema_version: i64,
    pub workspace_mode: String,
    pub active_activity: String,
    pub sidebar_collapsed: bool,
    pub sidebar_width: i64,
    pub bottom_open: bool,
    pub bottom_tab: String,
    pub bottom_height: i64,
    pub split_open: bool,
    pub split_ratio: f64,
    pub pinned_commands: Vec<String>,
    pub keybindings: BTreeMap<String, String>,
    pub panel_layout_overrides: BTreeMap<String, JsonValue>,
}

impl Default for WorkspaceState {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_mode: "developer".to_owned(),
            active_activity: "explorer".to_owned(),
            sidebar_collapsed: false,
            sidebar_width: 260,
            bottom_open: false,
            bottom_tab: "console".to_owned(),
            bottom_height: 220,
            split_open: false,
            split_ratio: 0.5,
            pinned_commands: Vec::new(),
            keybindings: BTreeMap::new(),
            panel_layout_overrides: BTreeMap::new(),
        }
    }
}

impl WorkspaceState {
    pub fn normalized(mut self) -> Self {
        self.schema_version = CURRENT_SCHEMA_VERSION;
        self.workspace_mode = match self.workspace_mode.as_str() {
            "essential" | "developer" | "focus" => self.workspace_mode,
            _ => "developer".to_owned(),
        };
        self.active_activity = match self.active_activity.as_str() {
            "explorer" | "search" | "bookmarks" | "outline" | "blocks" | "" => self.active_activity,
            _ => "explorer".to_owned(),
        };
        self.sidebar_width = self.sidebar_width.clamp(180, 560);
        self.bottom_tab = match self.bottom_tab.as_str() {
            "console" | "problems" | "output" | "debug" => self.bottom_tab,
            _ => "console".to_owned(),
        };
        self.bottom_height = self.bottom_height.clamp(110, 620);
        if !self.split_ratio.is_finite() {
            self.split_ratio = 0.5;
        }
        self.split_ratio = self.split_ratio.clamp(0.2, 0.8);
        self.pinned_commands.truncate(8);

        // Enforce Lark 2-key policy when restoring or persisting custom bindings
        let mut clean_bindings = BTreeMap::new();
        for (cmd, chord) in self.keybindings {
            if chord.trim().is_empty() {
                clean_bindings.insert(cmd, String::new());
            } else {
                let res = keybindings::validate_two_key(&chord);
                if res.ok {
                    clean_bindings.insert(cmd, res.normalized);
                }
            }
        }
        self.keybindings = clean_bindings;
        self
    }

    pub fn from_json(val: &JsonValue) -> Self {
        let mut state = Self::default();
        let Some(obj) = val.as_obj() else {
            return state;
        };
        if let Some(v) = obj.get("workspaceMode").and_then(JsonValue::as_str) {
            state.workspace_mode = v.to_owned();
        }
        if let Some(v) = obj.get("activeActivity").and_then(JsonValue::as_str) {
            state.active_activity = v.to_owned();
        }
        if let Some(v) = obj.get("sidebarCollapsed").and_then(JsonValue::as_bool) {
            state.sidebar_collapsed = v;
        }
        if let Some(v) = obj.get("sidebarWidth").and_then(JsonValue::as_i64) {
            state.sidebar_width = v;
        }
        if let Some(v) = obj.get("bottomOpen").and_then(JsonValue::as_bool) {
            state.bottom_open = v;
        }
        if let Some(v) = obj.get("bottomTab").and_then(JsonValue::as_str) {
            state.bottom_tab = v.to_owned();
        }
        if let Some(v) = obj.get("bottomHeight").and_then(JsonValue::as_i64) {
            state.bottom_height = v;
        }
        if let Some(v) = obj.get("splitOpen").and_then(JsonValue::as_bool) {
            state.split_open = v;
        }
        if let Some(v) = obj.get("splitRatio").and_then(JsonValue::as_f64) {
            state.split_ratio = v;
        }
        if let Some(arr) = obj.get("pinnedCommands").and_then(JsonValue::as_arr) {
            state.pinned_commands = arr
                .iter()
                .filter_map(JsonValue::as_str)
                .map(str::to_owned)
                .collect();
        }
        if let Some(kb) = obj.get("keybindings").and_then(JsonValue::as_obj) {
            let mut map = BTreeMap::new();
            for (k, v) in kb {
                if let Some(s) = v.as_str() {
                    map.insert(k.clone(), s.to_owned());
                }
            }
            state.keybindings = map;
        }
        if let Some(ov) = obj.get("panelLayoutOverrides").and_then(JsonValue::as_obj) {
            state.panel_layout_overrides = ov.clone();
        }
        state.normalized()
    }

    pub fn to_json_value(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert(
            "schemaVersion".to_owned(),
            JsonValue::Num(self.schema_version as f64),
        );
        map.insert(
            "workspaceMode".to_owned(),
            JsonValue::Str(self.workspace_mode.clone()),
        );
        map.insert(
            "activeActivity".to_owned(),
            JsonValue::Str(self.active_activity.clone()),
        );
        map.insert(
            "sidebarCollapsed".to_owned(),
            JsonValue::Bool(self.sidebar_collapsed),
        );
        map.insert(
            "sidebarWidth".to_owned(),
            JsonValue::Num(self.sidebar_width as f64),
        );
        map.insert("bottomOpen".to_owned(), JsonValue::Bool(self.bottom_open));
        map.insert(
            "bottomTab".to_owned(),
            JsonValue::Str(self.bottom_tab.clone()),
        );
        map.insert(
            "bottomHeight".to_owned(),
            JsonValue::Num(self.bottom_height as f64),
        );
        map.insert("splitOpen".to_owned(), JsonValue::Bool(self.split_open));
        map.insert("splitRatio".to_owned(), JsonValue::Num(self.split_ratio));
        map.insert(
            "pinnedCommands".to_owned(),
            JsonValue::Arr(
                self.pinned_commands
                    .iter()
                    .map(|s| JsonValue::Str(s.clone()))
                    .collect(),
            ),
        );
        let mut kb = BTreeMap::new();
        for (k, v) in &self.keybindings {
            kb.insert(k.clone(), JsonValue::Str(v.clone()));
        }
        map.insert("keybindings".to_owned(), JsonValue::Obj(kb));
        map.insert(
            "panelLayoutOverrides".to_owned(),
            JsonValue::Obj(self.panel_layout_overrides.clone()),
        );
        JsonValue::Obj(map)
    }
}

pub fn default_workspace_path() -> PathBuf {
    let home = env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".lark").join("workspace.json")
}

pub struct LoadResult {
    pub state: WorkspaceState,
    pub recovered_corrupt: bool,
    pub migrated_from: Option<i64>,
}

pub fn load_workspace(path: &Path) -> io::Result<LoadResult> {
    match fs::read_to_string(path) {
        Ok(content) => match json_lite::parse(&content) {
            Ok(val) => {
                let raw_ver = val
                    .get("schemaVersion")
                    .and_then(JsonValue::as_i64)
                    .unwrap_or(1);
                let migrated_from = if raw_ver < CURRENT_SCHEMA_VERSION {
                    Some(raw_ver)
                } else {
                    None
                };
                let state = WorkspaceState::from_json(&val);
                if migrated_from.is_some() {
                    let _ = save_workspace(path, &state);
                }
                Ok(LoadResult {
                    state,
                    recovered_corrupt: false,
                    migrated_from,
                })
            }
            Err(_) => {
                // Quarantine corrupt workspace file cleanly and recover defaults
                let mut backup = path.as_os_str().to_os_string();
                backup.push(".corrupt");
                let _ = fs::rename(path, PathBuf::from(backup));
                let state = WorkspaceState::default();
                let _ = save_workspace(path, &state);
                Ok(LoadResult {
                    state,
                    recovered_corrupt: true,
                    migrated_from: None,
                })
            }
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(LoadResult {
            state: WorkspaceState::default(),
            recovered_corrupt: false,
            migrated_from: None,
        }),
        Err(e) => Err(e),
    }
}

pub fn save_workspace(path: &Path, state: &WorkspaceState) -> io::Result<()> {
    let clean = state.clone().normalized();
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing parent directory"))?;
    fs::create_dir_all(parent)?;
    let mut temp_name = path.as_os_str().to_os_string();
    temp_name.push(".larktmp");
    let temp = PathBuf::from(temp_name);
    let payload = clean.to_json_value().to_json_string();
    {
        use std::io::Write as _;
        let mut f = fs::File::create(&temp)?;
        f.write_all(payload.as_bytes())?;
        f.write_all(b"\n")?;
        f.sync_all()?;
    }
    fs::rename(&temp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("lark-ws-test-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        dir.join("workspace.json")
    }

    #[test]
    fn saves_loads_clamps_and_validates_two_key_bindings() {
        let path = temp_path("roundtrip");
        let mut st = WorkspaceState {
            workspace_mode: "focus".to_owned(),
            sidebar_width: 9999,
            bottom_height: 12,
            split_ratio: 0.99,
            ..Default::default()
        };
        st.keybindings
            .insert("file.save".to_owned(), "control + s".to_owned());
        st.keybindings
            .insert("bad.threekey".to_owned(), "Ctrl+Shift+P".to_owned());
        save_workspace(&path, &st).unwrap();

        let loaded = load_workspace(&path).unwrap();
        assert!(!loaded.recovered_corrupt);
        assert_eq!(loaded.state.workspace_mode, "focus");
        assert_eq!(loaded.state.sidebar_width, 560);
        assert_eq!(loaded.state.bottom_height, 110);
        assert!((loaded.state.split_ratio - 0.8).abs() < 1e-6);
        assert_eq!(
            loaded
                .state
                .keybindings
                .get("file.save")
                .map(String::as_str),
            Some("Ctrl+S")
        );
        assert!(!loaded.state.keybindings.contains_key("bad.threekey"));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn recovers_from_corrupt_json_and_migrates_legacy_version() {
        let path = temp_path("corrupt");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{not valid json!!").unwrap();
        let res = load_workspace(&path).unwrap();
        assert!(res.recovered_corrupt);
        assert_eq!(res.state.schema_version, CURRENT_SCHEMA_VERSION);
        assert!(path.with_file_name("workspace.json.corrupt").exists());

        fs::write(&path, r#"{"schemaVersion":1,"bottomOpen":true}"#).unwrap();
        let migrated = load_workspace(&path).unwrap();
        assert_eq!(migrated.migrated_from, Some(1));
        assert!(migrated.state.bottom_open);
        assert_eq!(migrated.state.schema_version, CURRENT_SCHEMA_VERSION);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
