//! Local persistent metadata for Lark Account, Sync queue, Privacy, and Friends cache.
//! Never stores access or refresh tokens (those live exclusively in OS CredentialStore).

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::json::{self, JsonValue};
use crate::sync_schema::default_category_toggles;

pub const DEFAULT_ACCOUNT_API_URL: &str = "https://web.lark.rocks";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncStatus {
    SignInRequired,
    AllSynced,
    Syncing,
    OfflineSaved,
    Paused,
    Unavailable,
}

impl SyncStatus {
    pub fn code(self) -> &'static str {
        match self {
            SyncStatus::SignInRequired => "sign_in_required",
            SyncStatus::AllSynced => "all_synced",
            SyncStatus::Syncing => "syncing",
            SyncStatus::OfflineSaved => "offline_saved",
            SyncStatus::Paused => "paused",
            SyncStatus::Unavailable => "unavailable",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            SyncStatus::SignInRequired => "Sign-in required",
            SyncStatus::AllSynced => "All settings synced",
            SyncStatus::Syncing => "Syncing",
            SyncStatus::OfflineSaved => "Offline — changes saved locally",
            SyncStatus::Paused => "Synchronization paused",
            SyncStatus::Unavailable => "Sync unavailable",
        }
    }
}

#[derive(Debug, Clone)]
pub struct AccountProfile {
    pub account_id: String,
    pub username: String,
    pub display_name: String,
    pub bird_avatar: String,
    pub email_masked: String,
}

#[derive(Debug, Clone)]
pub struct PrivacySettings {
    pub allow_friend_requests: bool,
    pub share_presence: bool,
    pub allow_collab_invites: bool,
    pub allow_join_requests: bool,
    pub dnd_suppress_notifications: bool,
}

impl Default for PrivacySettings {
    fn default() -> Self {
        Self {
            allow_friend_requests: true,
            share_presence: false, // Disabled by default per spec
            allow_collab_invites: true,
            allow_join_requests: true,
            dnd_suppress_notifications: true,
        }
    }
}

impl PrivacySettings {
    pub fn from_json(v: &JsonValue) -> Self {
        let def = Self::default();
        Self {
            allow_friend_requests: v
                .get("allowFriendRequests")
                .and_then(JsonValue::as_bool)
                .unwrap_or(def.allow_friend_requests),
            share_presence: v
                .get("sharePresence")
                .and_then(JsonValue::as_bool)
                .unwrap_or(def.share_presence),
            allow_collab_invites: v
                .get("allowCollabInvites")
                .and_then(JsonValue::as_bool)
                .unwrap_or(def.allow_collab_invites),
            allow_join_requests: v
                .get("allowJoinRequests")
                .and_then(JsonValue::as_bool)
                .unwrap_or(def.allow_join_requests),
            dnd_suppress_notifications: v
                .get("dndSuppressNotifications")
                .and_then(JsonValue::as_bool)
                .unwrap_or(def.dnd_suppress_notifications),
        }
    }

    pub fn to_json(&self) -> JsonValue {
        json::obj(vec![
            ("allowFriendRequests", JsonValue::Bool(self.allow_friend_requests)),
            ("sharePresence", JsonValue::Bool(self.share_presence)),
            ("allowCollabInvites", JsonValue::Bool(self.allow_collab_invites)),
            ("allowJoinRequests", JsonValue::Bool(self.allow_join_requests)),
            (
                "dndSuppressNotifications",
                JsonValue::Bool(self.dnd_suppress_notifications),
            ),
        ])
    }
}

#[derive(Debug, Clone)]
pub struct AccountState {
    pub api_url: String,
    pub device_id: String,
    pub device_name: String,
    pub device_os: String,
    pub signed_in: bool,
    pub profile: Option<AccountProfile>,
    pub sync_enabled: bool,
    pub sync_categories: BTreeMap<String, bool>,
    pub remote_revision: i64,
    pub last_sync_at: i64,
    pub pending_upload: bool,
    pub first_time_choice_pending: bool,
    pub backoff_failures: u32,
    pub next_retry_at: i64,
    pub presence: String,
    pub privacy: PrivacySettings,
    pub base_portable: BTreeMap<String, JsonValue>,
    pub unknown_remote_fields: BTreeMap<String, JsonValue>,
    pub conflict_copies: BTreeMap<String, JsonValue>,
    pub cached_friends: Vec<JsonValue>,
    pub cached_requests: JsonValue,
    pub cached_blocked: Vec<JsonValue>,
    pub offline: bool,
}

impl Default for AccountState {
    fn default() -> Self {
        Self {
            api_url: std::env::var("LARK_ACCOUNT_API")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| DEFAULT_ACCOUNT_API_URL.to_owned()),
            device_id: String::new(),
            device_name: default_device_name(),
            device_os: default_os_name().to_owned(),
            signed_in: false,
            profile: None,
            sync_enabled: true,
            sync_categories: default_category_toggles(),
            remote_revision: 0,
            last_sync_at: 0,
            pending_upload: false,
            first_time_choice_pending: false,
            backoff_failures: 0,
            next_retry_at: 0,
            presence: "online".to_owned(),
            privacy: PrivacySettings::default(),
            base_portable: BTreeMap::new(),
            unknown_remote_fields: BTreeMap::new(),
            conflict_copies: BTreeMap::new(),
            cached_friends: Vec::new(),
            cached_requests: json::obj(vec![
                ("incoming", JsonValue::Arr(vec![])),
                ("outgoing", JsonValue::Arr(vec![])),
            ]),
            cached_blocked: Vec::new(),
            offline: false,
        }
    }
}

pub fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn default_os_name() -> &'static str {
    if cfg!(windows) {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "macOS"
    } else {
        "Linux"
    }
}

pub fn default_device_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Lark on {}", default_os_name()))
}

pub fn default_lark_home() -> PathBuf {
    if let Ok(over) = std::env::var("LARK_HOME") {
        if !over.trim().is_empty() {
            return PathBuf::from(over);
        }
    }
    #[cfg(windows)]
    let base = std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(windows))]
    let base = std::env::var_os("HOME").map(PathBuf::from);
    base.unwrap_or_else(|| PathBuf::from(".")).join(".lark")
}

impl AccountState {
    pub fn sync_status(&self) -> SyncStatus {
        if !self.signed_in {
            return SyncStatus::SignInRequired;
        }
        if !self.sync_enabled {
            return SyncStatus::Paused;
        }
        if self.offline {
            return if self.pending_upload {
                SyncStatus::OfflineSaved
            } else {
                SyncStatus::Unavailable
            };
        }
        if self.pending_upload {
            return SyncStatus::OfflineSaved;
        }
        SyncStatus::AllSynced
    }

    pub fn from_json(v: &JsonValue) -> Self {
        let mut s = Self::default();
        if let Some(u) = v.get("apiUrl").and_then(JsonValue::as_str) {
            let trimmed = u.trim();
            if !trimmed.is_empty() {
                if trimmed.eq_ignore_ascii_case("https://api.lark.rocks")
                    || trimmed.eq_ignore_ascii_case("http://api.lark.rocks")
                    || trimmed.eq_ignore_ascii_case("https://api.web.lark.rocks")
                {
                    s.api_url = DEFAULT_ACCOUNT_API_URL.to_owned();
                } else {
                    s.api_url = trimmed.to_owned();
                }
            }
        }
        if let Some(d) = v.get("deviceId").and_then(JsonValue::as_str) {
            s.device_id = d.to_owned();
        }
        if let Some(n) = v.get("deviceName").and_then(JsonValue::as_str) {
            if !n.trim().is_empty() {
                s.device_name = n.to_owned();
            }
        }
        s.signed_in = v.get("signedIn").and_then(JsonValue::as_bool).unwrap_or(false);
        if let Some(p) = v.get("profile").and_then(JsonValue::as_obj) {
            s.profile = Some(AccountProfile {
                account_id: p
                    .get("accountId")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                username: p
                    .get("username")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                display_name: p
                    .get("displayName")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                bird_avatar: p
                    .get("birdAvatar")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("classic")
                    .to_owned(),
                email_masked: p
                    .get("emailMasked")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
            });
        }
        s.sync_enabled = v
            .get("syncEnabled")
            .and_then(JsonValue::as_bool)
            .unwrap_or(true);
        if let Some(cats) = v.get("syncCategories").and_then(JsonValue::as_obj) {
            for (k, val) in cats {
                if let Some(b) = val.as_bool() {
                    s.sync_categories.insert(k.clone(), b);
                }
            }
        }
        s.remote_revision = v
            .get("remoteRevision")
            .and_then(JsonValue::as_i64)
            .unwrap_or(0);
        s.last_sync_at = v.get("lastSyncAt").and_then(JsonValue::as_i64).unwrap_or(0);
        s.pending_upload = v
            .get("pendingUpload")
            .and_then(JsonValue::as_bool)
            .unwrap_or(false);
        s.first_time_choice_pending = v
            .get("firstTimeChoicePending")
            .and_then(JsonValue::as_bool)
            .unwrap_or(false);
        if let Some(pres) = v.get("presence").and_then(JsonValue::as_str) {
            s.presence = pres.to_owned();
        }
        if let Some(priv_val) = v.get("privacy") {
            s.privacy = PrivacySettings::from_json(priv_val);
        }
        if let Some(bp) = v.get("basePortable").and_then(JsonValue::as_obj) {
            s.base_portable = bp.clone();
        }
        if let Some(uf) = v.get("unknownRemoteFields").and_then(JsonValue::as_obj) {
            s.unknown_remote_fields = uf.clone();
        }
        if let Some(cc) = v.get("conflictCopies").and_then(JsonValue::as_obj) {
            s.conflict_copies = cc.clone();
        }
        if let Some(cf) = v.get("cachedFriends").and_then(JsonValue::as_arr) {
            s.cached_friends = cf.clone();
        }
        if let Some(cr) = v.get("cachedRequests") {
            if cr.as_obj().is_some() {
                s.cached_requests = cr.clone();
            }
        }
        if let Some(cb) = v.get("cachedBlocked").and_then(JsonValue::as_arr) {
            s.cached_blocked = cb.clone();
        }
        s
    }

    pub fn to_json(&self) -> JsonValue {
        let profile_val = match &self.profile {
            Some(p) => json::obj(vec![
                ("accountId", JsonValue::Str(p.account_id.clone())),
                ("username", JsonValue::Str(p.username.clone())),
                ("displayName", JsonValue::Str(p.display_name.clone())),
                ("birdAvatar", JsonValue::Str(p.bird_avatar.clone())),
                ("emailMasked", JsonValue::Str(p.email_masked.clone())),
            ]),
            None => JsonValue::Null,
        };
        let cats_obj = self
            .sync_categories
            .iter()
            .map(|(k, v)| (k.clone(), JsonValue::Bool(*v)))
            .collect();
        json::obj(vec![
            ("apiUrl", JsonValue::Str(self.api_url.clone())),
            ("deviceId", JsonValue::Str(self.device_id.clone())),
            ("deviceName", JsonValue::Str(self.device_name.clone())),
            ("deviceOs", JsonValue::Str(self.device_os.clone())),
            ("signedIn", JsonValue::Bool(self.signed_in)),
            ("profile", profile_val),
            ("syncEnabled", JsonValue::Bool(self.sync_enabled)),
            ("syncCategories", JsonValue::Obj(cats_obj)),
            ("remoteRevision", JsonValue::Num(self.remote_revision as f64)),
            ("lastSyncAt", JsonValue::Num(self.last_sync_at as f64)),
            ("pendingUpload", JsonValue::Bool(self.pending_upload)),
            (
                "firstTimeChoicePending",
                JsonValue::Bool(self.first_time_choice_pending),
            ),
            ("presence", JsonValue::Str(self.presence.clone())),
            ("privacy", self.privacy.to_json()),
            ("basePortable", JsonValue::Obj(self.base_portable.clone())),
            (
                "unknownRemoteFields",
                JsonValue::Obj(self.unknown_remote_fields.clone()),
            ),
            ("conflictCopies", JsonValue::Obj(self.conflict_copies.clone())),
            ("cachedFriends", JsonValue::Arr(self.cached_friends.clone())),
            ("cachedRequests", self.cached_requests.clone()),
            ("cachedBlocked", JsonValue::Arr(self.cached_blocked.clone())),
        ])
    }

    pub fn load(path: &Path) -> io::Result<Self> {
        match fs::read_to_string(path) {
            Ok(raw) => {
                let parsed = json::parse(&raw)
                    .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
                Ok(Self::from_json(&parsed))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("json.larktmp");
        fs::write(&tmp, self.to_json().to_json_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        fs::rename(tmp, path)
    }
}
