//! Core Rust Account, Sync, PKCE Auth, and Friends manager.

use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::credentials::{CredentialStore, OsCredentialStore};
use crate::crypto::{pkce_pair, random_token_url};
use crate::http_client::{redact_tokens, request_json};
use crate::json::{self, JsonValue};
use crate::state::{default_lark_home, now_unix_ms, AccountProfile, AccountState, PrivacySettings};
use crate::sync_schema::{
    create_local_backup, extract_portable_payload, read_local_backup, resolve_settings,
    validate_remote_payload, SyncStrategy, SYNC_CATEGORIES,
};

const SESSION_CRED_KEY: &str = "session_v1";

pub struct PendingOAuth {
    pub state: String,
    pub verifier: String,
    pub port: u16,
    pub cancel: Arc<AtomicBool>,
    pub result: Arc<Mutex<Option<Result<(String, String), String>>>>,
    pub expires_at: i64,
}

pub struct AccountManager {
    state_path: PathBuf,
    backup_path: PathBuf,
    creds: Arc<dyn CredentialStore>,
    pub state: AccountState,
    pending_pkce: Option<PendingOAuth>,
}

impl AccountManager {
    pub fn open_default() -> Self {
        let home = default_lark_home();
        let service = match std::env::var("LARK_HOME") {
            Ok(h) if !h.trim().is_empty() => {
                let tag = crate::crypto::sha256_hex(h.trim().as_bytes());
                format!("LarkIDE_{}", &tag[..12])
            }
            _ => "LarkIDE".to_owned(),
        };
        Self::open(home, Arc::new(OsCredentialStore::new(&service)))
    }

    pub fn open(home: PathBuf, creds: Arc<dyn CredentialStore>) -> Self {
        let state_path = home.join("account-state.json");
        let backup_path = home.join("settings.backup.json");
        let mut state = AccountState::load(&state_path).unwrap_or_default();
        if state.device_id.is_empty() {
            state.device_id = random_token_url(16).unwrap_or_else(|_| "dev_local".to_owned());
            let _ = state.save(&state_path);
        }
        Self {
            state_path,
            backup_path,
            creds,
            state,
            pending_pkce: None,
        }
    }

    fn save_state(&self) {
        let _ = self.state.save(&self.state_path);
    }

    fn load_tokens(&self) -> Option<(String, String)> {
        let raw = self.creds.get_secret(SESSION_CRED_KEY).ok().flatten()?;
        let parsed = json::parse(&raw).ok()?;
        let access = parsed.get("accessToken").and_then(JsonValue::as_str)?.to_owned();
        let refresh = parsed
            .get("refreshToken")
            .and_then(JsonValue::as_str)
            .unwrap_or("")
            .to_owned();
        if access.is_empty() {
            None
        } else {
            Some((access, refresh))
        }
    }

    fn store_tokens(&self, access: &str, refresh: &str) -> io::Result<()> {
        let payload = json::obj(vec![
            ("accessToken", JsonValue::Str(access.to_owned())),
            ("refreshToken", JsonValue::Str(refresh.to_owned())),
        ]);
        self.creds.set_secret(SESSION_CRED_KEY, &payload.to_json_string())
    }

    fn clear_tokens(&self) {
        let _ = self.creds.delete_secret(SESSION_CRED_KEY);
    }

    fn record_network_failure(&mut self) {
        self.state.offline = true;
        self.state.backoff_failures = self.state.backoff_failures.saturating_add(1);
        let exp = self.state.backoff_failures.min(6);
        let delay_ms = 5_000i64 * (1i64 << exp);
        self.state.next_retry_at = now_unix_ms() + delay_ms;
        self.save_state();
    }

    fn record_network_success(&mut self) {
        self.state.offline = false;
        self.state.backoff_failures = 0;
        self.state.next_retry_at = 0;
    }

    fn api_call(
        &mut self,
        method: &str,
        path: &str,
        auth: bool,
        body: Option<&JsonValue>,
    ) -> Result<JsonValue, (u16, String)> {
        let url = format!("{}{}", self.state.api_url.trim_end_matches('/'), path);
        let token = if auth {
            let Some((access, _)) = self.load_tokens() else {
                self.state.signed_in = false;
                self.save_state();
                return Err((401, "Sign-in required.".to_owned()));
            };
            Some(access)
        } else {
            None
        };

        let resp = request_json(method, &url, token.as_deref(), body, 8000).map_err(|e| {
            self.record_network_failure();
            (503, format!("Account service unreachable: {}", redact_tokens(&e.to_string())))
        })?;

        if resp.status == 401 && auth {
            if self.try_refresh_token() {
                let (new_access, _) = self
                    .load_tokens()
                    .ok_or_else(|| (401, "Sign-in required.".to_owned()))?;
                let retry = request_json(method, &url, Some(&new_access), body, 8000).map_err(|e| {
                    self.record_network_failure();
                    (503, redact_tokens(&e.to_string()))
                })?;
                return self.parse_api_response(retry.status, &retry.body);
            }
            self.state.signed_in = false;
            self.clear_tokens();
            self.save_state();
            return Err((401, "Session expired. Please sign in again.".to_owned()));
        }

        self.parse_api_response(resp.status, &resp.body)
    }

    fn parse_api_response(&mut self, status: u16, body: &str) -> Result<JsonValue, (u16, String)> {
        let parsed = if body.trim().is_empty() {
            json::obj(vec![])
        } else {
            json::parse(body).unwrap_or_else(|_| json::obj(vec![]))
        };
        if (200..300).contains(&status) {
            self.record_network_success();
            Ok(parsed)
        } else {
            if status >= 500 {
                self.record_network_failure();
            }
            let msg = parsed
                .get("error")
                .and_then(JsonValue::as_str)
                .unwrap_or("Account request failed.")
                .to_owned();
            Err((status, redact_tokens(&msg)))
        }
    }

    fn try_refresh_token(&mut self) -> bool {
        let Some((_, refresh)) = self.load_tokens() else {
            return false;
        };
        if refresh.is_empty() {
            return false;
        }
        let url = format!("{}/v1/auth/refresh", self.state.api_url.trim_end_matches('/'));
        let req = json::obj(vec![
            ("refreshToken", JsonValue::Str(refresh)),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
        ]);
        let Ok(resp) = request_json("POST", &url, None, Some(&req), 6000) else {
            return false;
        };
        if !(200..300).contains(&resp.status) {
            return false;
        }
        let Ok(val) = resp.json() else {
            return false;
        };
        let Some(access) = val.get("accessToken").and_then(JsonValue::as_str) else {
            return false;
        };
        let new_refresh = val
            .get("refreshToken")
            .and_then(JsonValue::as_str)
            .unwrap_or("");
        self.store_tokens(access, new_refresh).is_ok()
    }

    fn apply_auth_success(&mut self, data: &JsonValue) -> Result<(), String> {
        let access = data
            .get("accessToken")
            .and_then(JsonValue::as_str)
            .ok_or_else(|| "Server response missing accessToken".to_owned())?;
        let refresh = data
            .get("refreshToken")
            .and_then(JsonValue::as_str)
            .unwrap_or("");
        self.store_tokens(access, refresh)
            .map_err(|e| format!("Failed to store session in OS credential store: {e}"))?;

        if let Some(acc) = data.get("account") {
            self.state.profile = Some(AccountProfile {
                account_id: acc
                    .get("accountId")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                username: acc
                    .get("username")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                display_name: acc
                    .get("displayName")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
                bird_avatar: acc
                    .get("birdAvatar")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("classic")
                    .to_owned(),
                email_masked: acc
                    .get("emailMasked")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("")
                    .to_owned(),
            });
            if let Some(priv_val) = acc.get("privacy") {
                self.state.privacy = PrivacySettings::from_json(priv_val);
            }
        }
        self.state.signed_in = true;
        self.state.offline = false;
        self.save_state();
        Ok(())
    }

    pub fn status_json(&self) -> JsonValue {
        let st = self.state.sync_status();
        let has_backup = self.backup_path.exists();
        let cats: Vec<JsonValue> = SYNC_CATEGORIES
            .iter()
            .map(|c| {
                let enabled = self
                    .state
                    .sync_categories
                    .get(c.id)
                    .copied()
                    .unwrap_or(c.default_enabled);
                json::obj(vec![
                    ("id", JsonValue::Str(c.id.to_owned())),
                    ("label", JsonValue::Str(c.label.to_owned())),
                    ("description", JsonValue::Str(c.description.to_owned())),
                    ("defaultEnabled", JsonValue::Bool(c.default_enabled)),
                    ("optional", JsonValue::Bool(c.optional)),
                    ("enabled", JsonValue::Bool(enabled)),
                ])
            })
            .collect();

        let profile_json = match &self.state.profile {
            Some(p) => json::obj(vec![
                ("accountId", JsonValue::Str(p.account_id.clone())),
                ("username", JsonValue::Str(p.username.clone())),
                ("displayName", JsonValue::Str(p.display_name.clone())),
                ("birdAvatar", JsonValue::Str(p.bird_avatar.clone())),
                ("emailMasked", JsonValue::Str(p.email_masked.clone())),
            ]),
            None => JsonValue::Null,
        };

        json::obj(vec![
            ("ok", JsonValue::Bool(true)),
            ("signedIn", JsonValue::Bool(self.state.signed_in)),
            ("apiUrl", JsonValue::Str(self.state.api_url.clone())),
            ("credentialBackend", JsonValue::Str(self.creds.backend_name().to_owned())),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
            ("deviceName", JsonValue::Str(self.state.device_name.clone())),
            ("deviceOs", JsonValue::Str(self.state.device_os.clone())),
            ("profile", profile_json),
            ("syncEnabled", JsonValue::Bool(self.state.sync_enabled)),
            ("syncStatusCode", JsonValue::Str(st.code().to_owned())),
            ("syncStatusLabel", JsonValue::Str(st.label().to_owned())),
            ("remoteRevision", JsonValue::Num(self.state.remote_revision as f64)),
            ("lastSyncAt", JsonValue::Num(self.state.last_sync_at as f64)),
            ("pendingUpload", JsonValue::Bool(self.state.pending_upload)),
            (
                "firstTimeChoicePending",
                JsonValue::Bool(self.state.first_time_choice_pending),
            ),
            ("hasLocalBackup", JsonValue::Bool(has_backup)),
            ("hasConflictCopies", JsonValue::Bool(!self.state.conflict_copies.is_empty())),
            ("presence", JsonValue::Str(if self.state.offline { "unavailable".to_owned() } else { self.state.presence.clone() })),
            ("privacy", self.state.privacy.to_json()),
            ("categories", JsonValue::Arr(cats)),
        ])
    }

    pub fn check_health(&mut self) -> Result<JsonValue, (u16, String)> {
        let url = format!("{}/health", self.state.api_url.trim_end_matches('/'));
        let resp = request_json("GET", &url, None, None, 3500).map_err(|e| {
            self.record_network_failure();
            (
                503,
                format!(
                    "Account service at {} is unreachable: {}",
                    self.state.api_url,
                    redact_tokens(&e.to_string())
                ),
            )
        })?;
        if (200..300).contains(&resp.status) {
            self.record_network_success();
            Ok(json::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("apiUrl", JsonValue::Str(self.state.api_url.clone())),
            ]))
        } else {
            self.record_network_failure();
            Err((
                503,
                format!(
                    "Account service returned HTTP {}. Try again shortly.",
                    resp.status
                ),
            ))
        }
    }

    pub fn set_api_url(&mut self, api_url: &str) -> Result<JsonValue, (u16, String)> {
        let trimmed = api_url.trim().trim_end_matches('/').to_owned();
        let is_local_http = trimmed.starts_with("http://127.0.0.1:")
            || trimmed.starts_with("http://localhost:")
            || trimmed == "http://127.0.0.1"
            || trimmed == "http://localhost";
        if !(trimmed.starts_with("https://") || is_local_http) {
            return Err((
                400,
                "Account Server URL must start with https:// (or http://127.0.0.1 for local testing)."
                    .to_owned(),
            ));
        }
        self.state.api_url = trimmed;
        self.state.offline = false;
        self.save_state();
        Ok(self.status_json())
    }

    pub fn register(
        &mut self,
        email: &str,
        password: &str,
        username: &str,
        display_name: &str,
        bird_avatar: &str,
        local_settings: Option<&JsonValue>,
    ) -> Result<JsonValue, (u16, String)> {
        let clean_email = email.trim();
        let clean_user = username.trim();
        if !clean_email.contains('@') || clean_email.len() < 5 {
            return Err((400, "Enter a valid email address.".to_owned()));
        }
        if !(3..=24).contains(&clean_user.len())
            || !clean_user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err((
                400,
                "Username must be 3-24 characters using letters, numbers, _ or -.".to_owned(),
            ));
        }
        if password.len() < 8 {
            return Err((400, "Password must be at least 8 characters.".to_owned()));
        }
        let req = json::obj(vec![
            ("email", JsonValue::Str(clean_email.to_owned())),
            ("password", JsonValue::Str(password.to_owned())),
            ("username", JsonValue::Str(clean_user.to_owned())),
            ("displayName", JsonValue::Str(display_name.trim().to_owned())),
            ("birdAvatar", JsonValue::Str(bird_avatar.to_owned())),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
            ("deviceName", JsonValue::Str(self.state.device_name.clone())),
            ("deviceOs", JsonValue::Str(self.state.device_os.clone())),
        ]);
        let res = self.api_call("POST", "/v1/auth/register", false, Some(&req))?;
        self.apply_auth_success(&res).map_err(|e| (500, e))?;
        if let Some(settings) = local_settings {
            if self.state.sync_enabled {
                let _ = self.push_local_settings(settings);
            }
        }
        Ok(self.status_json())
    }

    pub fn login(
        &mut self,
        identifier: &str,
        password: &str,
        local_settings: Option<&JsonValue>,
    ) -> Result<JsonValue, (u16, String)> {
        if identifier.trim().is_empty() || password.is_empty() {
            return Err((400, "Enter your email or username and password.".to_owned()));
        }
        let req = json::obj(vec![
            ("identifier", JsonValue::Str(identifier.trim().to_owned())),
            ("password", JsonValue::Str(password.to_owned())),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
            ("deviceName", JsonValue::Str(self.state.device_name.clone())),
            ("deviceOs", JsonValue::Str(self.state.device_os.clone())),
        ]);
        let res = self.api_call("POST", "/v1/auth/login", false, Some(&req))?;
        self.apply_auth_success(&res).map_err(|e| (500, e))?;
        let sync_probe = self.probe_remote_on_signin(local_settings);
        let mut out = self.status_json();
        if let JsonValue::Obj(ref mut map) = out {
            map.insert("syncProbe".to_owned(), sync_probe);
        }
        Ok(out)
    }

    /// Cancels any active browser OAuth PKCE flow immediately.
    pub fn oauth_cancel(&mut self) -> JsonValue {
        if let Some(flow) = self.pending_pkce.take() {
            flow.cancel.store(true, Ordering::SeqCst);
        }
        json::obj(vec![
            ("ok", JsonValue::Bool(true)),
            ("canceled", JsonValue::Bool(true)),
        ])
    }

    /// Starts a system-browser OAuth 2.0 + PKCE flow asynchronously without blocking `serve()`.
    pub fn oauth_start(&mut self, provider: &str) -> Result<JsonValue, (u16, String)> {
        if let Some(ref existing) = self.pending_pkce {
            if now_unix_ms() < existing.expires_at && !existing.cancel.load(Ordering::SeqCst) {
                return Err((
                    409,
                    "A browser sign-in is already in progress. Finish it in your browser or cancel first."
                        .to_owned(),
                ));
            }
            existing.cancel.store(true, Ordering::SeqCst);
            self.pending_pkce = None;
        }

        // Preflight check BEFORE opening browser so users never get dumped onto a broken DNS error tab.
        self.check_health()?;

        let (verifier, challenge) = pkce_pair().map_err(|e| (500, e.to_string()))?;
        let oauth_state = random_token_url(16).map_err(|e| (500, e.to_string()))?;
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| (500, format!("Failed to bind OAuth callback port: {e}")))?;
        let port = listener
            .local_addr()
            .map_err(|e| (500, e.to_string()))?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|e| (500, format!("Failed to configure OAuth callback listener: {e}")))?;

        let cancel = Arc::new(AtomicBool::new(false));
        let result = Arc::new(Mutex::new(None));
        let expires_at = now_unix_ms() + 180_000;

        let cancel_bg = Arc::clone(&cancel);
        let result_bg = Arc::clone(&result);
        std::thread::Builder::new()
            .name("lark-oauth-cb".to_owned())
            .spawn(move || {
                let outcome = wait_for_oauth_callback(listener, &cancel_bg, expires_at);
                if let Ok(mut guard) = result_bg.lock() {
                    *guard = Some(outcome);
                }
            })
            .map_err(|e| (500, format!("Failed to start OAuth listener: {e}")))?;

        self.pending_pkce = Some(PendingOAuth {
            state: oauth_state.clone(),
            verifier,
            port,
            cancel,
            result,
            expires_at,
        });

        let redirect_uri = format!("http://127.0.0.1:{port}/lark-oauth-callback");
        let auth_url = format!(
            "{}/v1/auth/oauth/authorize?provider={}&state={}&code_challenge={}&code_challenge_method=S256&redirect_uri={}",
            self.state.api_url.trim_end_matches('/'),
            url_encode(provider),
            url_encode(&oauth_state),
            url_encode(&challenge),
            url_encode(&redirect_uri),
        );
        Ok(json::obj(vec![
            ("ok", JsonValue::Bool(true)),
            ("authorizeUrl", JsonValue::Str(auth_url)),
            ("redirectUri", JsonValue::Str(redirect_uri)),
            ("state", JsonValue::Str(oauth_state)),
            ("port", JsonValue::Num(port as f64)),
        ]))
    }

    /// Non-blocking poll for browser OAuth completion.
    pub fn oauth_poll(&mut self, local_settings: Option<&JsonValue>) -> Result<JsonValue, (u16, String)> {
        let Some(ref flow) = self.pending_pkce else {
            return Err((400, "No pending browser sign-in.".to_owned()));
        };
        let maybe_done = flow
            .result
            .lock()
            .map_err(|_| (500, "OAuth state lock failed.".to_owned()))?
            .take();
        let Some(outcome) = maybe_done else {
            return Ok(json::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("pending", JsonValue::Bool(true)),
            ]));
        };
        match outcome {
            Ok((code, returned_state)) => self.oauth_complete(&code, &returned_state, local_settings),
            Err(msg) => {
                self.pending_pkce = None;
                Err((408, msg))
            }
        }
    }

    /// Completes PKCE exchange given an authorization code and state.
    pub fn oauth_complete(
        &mut self,
        code: &str,
        returned_state: &str,
        local_settings: Option<&JsonValue>,
    ) -> Result<JsonValue, (u16, String)> {
        let flow = self
            .pending_pkce
            .take()
            .ok_or_else(|| (400, "No pending OAuth PKCE flow.".to_owned()))?;
        flow.cancel.store(true, Ordering::SeqCst);
        if now_unix_ms() > flow.expires_at {
            return Err((408, "Browser sign-in request expired. Please try again.".to_owned()));
        }
        if flow.state != returned_state {
            return Err((400, "OAuth state mismatch. Please start sign-in again.".to_owned()));
        }
        let redirect_uri = format!("http://127.0.0.1:{}/lark-oauth-callback", flow.port);
        let req = json::obj(vec![
            ("code", JsonValue::Str(code.to_owned())),
            ("codeVerifier", JsonValue::Str(flow.verifier)),
            ("redirectUri", JsonValue::Str(redirect_uri)),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
            ("deviceName", JsonValue::Str(self.state.device_name.clone())),
            ("deviceOs", JsonValue::Str(self.state.device_os.clone())),
        ]);
        let res = self.api_call("POST", "/v1/auth/oauth/token", false, Some(&req))?;
        self.apply_auth_success(&res).map_err(|e| (500, e))?;
        let sync_probe = self.probe_remote_on_signin(local_settings);
        let mut out = self.status_json();
        if let JsonValue::Obj(ref mut map) = out {
            map.insert("completed".to_owned(), JsonValue::Bool(true));
            map.insert("syncProbe".to_owned(), sync_probe);
        }
        Ok(out)
    }

    fn probe_remote_on_signin(&mut self, local_settings: Option<&JsonValue>) -> JsonValue {
        match self.api_call("GET", "/v1/sync", true, None) {
            Ok(remote) => {
                let rev = remote.get("revision").and_then(JsonValue::as_i64).unwrap_or(0);
                if rev > 0 {
                    self.state.first_time_choice_pending = true;
                    self.save_state();
                    json::obj(vec![
                        ("hasRemoteSettings", JsonValue::Bool(true)),
                        ("remoteRevision", JsonValue::Num(rev as f64)),
                    ])
                } else {
                    self.state.first_time_choice_pending = false;
                    if let Some(local) = local_settings {
                        if self.state.sync_enabled {
                            let _ = self.push_local_settings(local);
                        }
                    }
                    json::obj(vec![
                        ("hasRemoteSettings", JsonValue::Bool(false)),
                        ("remoteRevision", JsonValue::Num(0.0)),
                    ])
                }
            }
            Err(_) => json::obj(vec![
                ("hasRemoteSettings", JsonValue::Bool(false)),
                ("offline", JsonValue::Bool(true)),
            ]),
        }
    }

    pub fn logout(&mut self) -> JsonValue {
        if self.state.signed_in {
            let req = json::obj(vec![("deviceId", JsonValue::Str(self.state.device_id.clone()))]);
            let _ = self.api_call("POST", "/v1/auth/logout", true, Some(&req));
        }
        self.clear_tokens();
        self.state.signed_in = false;
        self.state.profile = None;
        self.state.pending_upload = false;
        self.state.first_time_choice_pending = false;
        self.state.cached_friends.clear();
        self.state.cached_blocked.clear();
        self.save_state();
        self.status_json()
    }

    pub fn delete_account(&mut self, confirm_username: &str) -> Result<JsonValue, (u16, String)> {
        let expected = self
            .state
            .profile
            .as_ref()
            .map(|p| p.username.as_str())
            .unwrap_or("");
        if expected.is_empty() || confirm_username.trim() != expected {
            return Err((
                400,
                "Please type your exact Lark username to confirm account deletion.".to_owned(),
            ));
        }
        let req = json::obj(vec![("confirmUsername", JsonValue::Str(expected.to_owned()))]);
        self.api_call("POST", "/v1/account/delete", true, Some(&req))?;
        self.clear_tokens();
        self.state.signed_in = false;
        self.state.profile = None;
        self.state.remote_revision = 0;
        self.state.last_sync_at = 0;
        self.state.pending_upload = false;
        self.state.first_time_choice_pending = false;
        self.state.base_portable.clear();
        self.state.cached_friends.clear();
        self.state.cached_blocked.clear();
        self.save_state();
        Ok(self.status_json())
    }

    pub fn update_profile(
        &mut self,
        display_name: Option<&str>,
        bird_avatar: Option<&str>,
        username: Option<&str>,
    ) -> Result<JsonValue, (u16, String)> {
        let mut pairs = Vec::new();
        if let Some(dn) = display_name {
            pairs.push(("displayName", JsonValue::Str(dn.trim().to_owned())));
        }
        if let Some(ba) = bird_avatar {
            pairs.push(("birdAvatar", JsonValue::Str(ba.trim().to_owned())));
        }
        if let Some(un) = username {
            pairs.push(("username", JsonValue::Str(un.trim().to_owned())));
        }
        let req = json::obj(pairs);
        let res = self.api_call("PATCH", "/v1/account/profile", true, Some(&req))?;
        if let Some(acc) = res.get("account") {
            if let Some(ref mut p) = self.state.profile {
                if let Some(un) = acc.get("username").and_then(JsonValue::as_str) {
                    p.username = un.to_owned();
                }
                if let Some(dn) = acc.get("displayName").and_then(JsonValue::as_str) {
                    p.display_name = dn.to_owned();
                }
                if let Some(ba) = acc.get("birdAvatar").and_then(JsonValue::as_str) {
                    p.bird_avatar = ba.to_owned();
                }
            }
            self.save_state();
        }
        Ok(self.status_json())
    }

    pub fn push_local_settings(&mut self, local_settings: &JsonValue) -> Result<JsonValue, (u16, String)> {
        if !self.state.signed_in {
            return Ok(self.status_json());
        }
        if !self.state.sync_enabled {
            return Ok(self.status_json());
        }
        let payload = extract_portable_payload(
            local_settings,
            &self.state.sync_categories,
            &self.state.unknown_remote_fields,
        );
        let req = json::obj(vec![
            ("baseRevision", JsonValue::Num(self.state.remote_revision as f64)),
            ("deviceId", JsonValue::Str(self.state.device_id.clone())),
            ("payload", payload.clone()),
        ]);
        match self.api_call("PUT", "/v1/sync", true, Some(&req)) {
            Ok(res) => {
                let rev = res
                    .get("revision")
                    .and_then(JsonValue::as_i64)
                    .unwrap_or(self.state.remote_revision + 1);
                self.state.remote_revision = rev;
                self.state.last_sync_at = now_unix_ms();
                self.state.pending_upload = false;
                if let Some(settings_obj) = payload.get("settings").and_then(JsonValue::as_obj) {
                    self.state.base_portable = settings_obj.clone();
                }
                self.save_state();
                Ok(self.status_json())
            }
            Err((409, _)) => {
                // Remote has a newer revision -> merge deterministically.
                self.sync_now(local_settings)
            }
            Err((code, msg)) => {
                // Offline-first: record pending upload quietly without blocking local settings.
                self.state.pending_upload = true;
                self.save_state();
                if code == 503 {
                    Ok(self.status_json())
                } else {
                    Err((code, msg))
                }
            }
        }
    }

    pub fn sync_now(&mut self, local_settings: &JsonValue) -> Result<JsonValue, (u16, String)> {
        if !self.state.signed_in {
            return Err((401, "Sign-in required.".to_owned()));
        }
        if !self.state.sync_enabled {
            return Ok(self.status_json());
        }
        let remote = match self.api_call("GET", "/v1/sync", true, None) {
            Ok(v) => v,
            Err((503, _)) => {
                return Ok(self.status_json());
            }
            Err(e) => return Err(e),
        };

        let remote_rev = remote.get("revision").and_then(JsonValue::as_i64).unwrap_or(0);
        let mut applied_settings: Option<JsonValue> = None;

        if remote_rev > self.state.remote_revision {
            if let Some(remote_payload) = remote.get("payload") {
                if let Ok((known_remote, unknown_remote)) = validate_remote_payload(remote_payload) {
                    let _ = create_local_backup(&self.backup_path, local_settings);
                    let outcome = resolve_settings(
                        local_settings,
                        &known_remote,
                        &self.state.base_portable,
                        &self.state.sync_categories,
                        SyncStrategy::Merge,
                    );
                    self.state.unknown_remote_fields = unknown_remote;
                    for (ck, cv) in outcome.conflict_copies {
                        self.state.conflict_copies.insert(ck, cv);
                    }
                    self.state.remote_revision = remote_rev;
                    self.state.base_portable = known_remote;
                    if !outcome.changed_keys.is_empty() {
                        applied_settings = Some(JsonValue::Obj(outcome.merged_settings));
                    }
                }
            }
        }

        if self.state.pending_upload || remote_rev == 0 {
            let source = applied_settings.as_ref().unwrap_or(local_settings);
            let _ = self.push_local_settings(source);
        } else {
            self.state.last_sync_at = now_unix_ms();
            self.save_state();
        }

        let mut out = self.status_json();
        if let (JsonValue::Obj(ref mut map), Some(applied)) = (&mut out, applied_settings) {
            map.insert("appliedSettings".to_owned(), applied);
        }
        Ok(out)
    }

    pub fn resolve_first_time(
        &mut self,
        strategy_str: &str,
        local_settings: &JsonValue,
    ) -> Result<JsonValue, (u16, String)> {
        let strategy = SyncStrategy::from_str(strategy_str)
            .ok_or_else(|| (400, "Invalid first-time sync strategy.".to_owned()))?;
        let remote = self.api_call("GET", "/v1/sync", true, None)?;
        let remote_rev = remote.get("revision").and_then(JsonValue::as_i64).unwrap_or(0);
        let mut applied_settings: Option<JsonValue> = None;

        if strategy != SyncStrategy::KeepLocal && remote_rev > 0 {
            if let Some(remote_payload) = remote.get("payload") {
                let (known_remote, unknown_remote) =
                    validate_remote_payload(remote_payload).map_err(|e| (400, e))?;
                create_local_backup(&self.backup_path, local_settings)
                    .map_err(|e| (500, format!("Failed to create local backup: {e}")))?;
                let outcome = resolve_settings(
                    local_settings,
                    &known_remote,
                    &BTreeMap::new(),
                    &self.state.sync_categories,
                    strategy,
                );
                self.state.unknown_remote_fields = unknown_remote;
                for (ck, cv) in outcome.conflict_copies {
                    self.state.conflict_copies.insert(ck, cv);
                }
                self.state.remote_revision = remote_rev;
                self.state.base_portable = known_remote;
                applied_settings = Some(JsonValue::Obj(outcome.merged_settings));
            }
        } else if strategy == SyncStrategy::KeepLocal {
            self.state.remote_revision = remote_rev;
            let _ = self.push_local_settings(local_settings);
        }

        self.state.first_time_choice_pending = false;
        self.state.last_sync_at = now_unix_ms();
        self.save_state();

        let mut out = self.status_json();
        if let (JsonValue::Obj(ref mut map), Some(applied)) = (&mut out, applied_settings) {
            map.insert("appliedSettings".to_owned(), applied);
        }
        Ok(out)
    }

    pub fn restore_backup(&self) -> Result<JsonValue, (u16, String)> {
        let backup = read_local_backup(&self.backup_path)
            .map_err(|e| (500, e.to_string()))?
            .ok_or_else(|| (404, "No local settings backup found.".to_owned()))?;
        Ok(json::obj(vec![
            ("ok", JsonValue::Bool(true)),
            ("restoredSettings", backup),
        ]))
    }

    pub fn delete_remote_sync(&mut self) -> Result<JsonValue, (u16, String)> {
        self.api_call("DELETE", "/v1/sync", true, None)?;
        self.state.remote_revision = 0;
        self.state.last_sync_at = 0;
        self.state.pending_upload = false;
        self.state.base_portable.clear();
        self.save_state();
        Ok(self.status_json())
    }

    pub fn devices_list(&mut self) -> Result<JsonValue, (u16, String)> {
        self.api_call("GET", "/v1/devices", true, None)
    }

    pub fn device_revoke(&mut self, device_id: &str) -> Result<JsonValue, (u16, String)> {
        let path = format!("/v1/devices/{}", url_encode(device_id));
        self.api_call("DELETE", &path, true, None)
    }

    pub fn friends_list(&mut self) -> Result<JsonValue, (u16, String)> {
        if !self.state.signed_in {
            return Ok(json::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("offline", JsonValue::Bool(false)),
                ("friends", JsonValue::Arr(vec![])),
                (
                    "requests",
                    json::obj(vec![
                        ("incoming", JsonValue::Arr(vec![])),
                        ("outgoing", JsonValue::Arr(vec![])),
                    ]),
                ),
                ("blocked", JsonValue::Arr(vec![])),
            ]));
        }
        match self.api_call("GET", "/v1/friends", true, None) {
            Ok(res) => {
                if let Some(arr) = res.get("friends").and_then(JsonValue::as_arr) {
                    self.state.cached_friends = arr.clone();
                }
                if let Some(req) = res.get("requests") {
                    self.state.cached_requests = req.clone();
                }
                if let Some(blk) = res.get("blocked").and_then(JsonValue::as_arr) {
                    self.state.cached_blocked = blk.clone();
                }
                self.save_state();
                Ok(res)
            }
            Err((503, _)) => {
                // Offline: return cached friends with presence marked unavailable.
                let offline_friends: Vec<JsonValue> = self
                    .state
                    .cached_friends
                    .iter()
                    .map(|f| {
                        let mut m = f.as_obj().cloned().unwrap_or_default();
                        m.insert("presence".to_owned(), JsonValue::Str("unavailable".to_owned()));
                        JsonValue::Obj(m)
                    })
                    .collect();
                Ok(json::obj(vec![
                    ("ok", JsonValue::Bool(true)),
                    ("offline", JsonValue::Bool(true)),
                    ("friends", JsonValue::Arr(offline_friends)),
                    ("requests", self.state.cached_requests.clone()),
                    ("blocked", JsonValue::Arr(self.state.cached_blocked.clone())),
                ]))
            }
            Err(e) => Err(e),
        }
    }

    pub fn friend_request_send(&mut self, username: &str) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![("username", JsonValue::Str(username.trim().to_owned()))]);
        self.api_call("POST", "/v1/friends/request", true, Some(&req))
    }

    pub fn friend_request_action(&mut self, action: &str, request_id: &str) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![("requestId", JsonValue::Str(request_id.to_owned()))]);
        let path = format!("/v1/friends/{action}");
        self.api_call("POST", &path, true, Some(&req))
    }

    pub fn friend_remove(&mut self, account_id: &str) -> Result<JsonValue, (u16, String)> {
        let path = format!("/v1/friends/{}", url_encode(account_id));
        self.api_call("DELETE", &path, true, None)
    }

    pub fn friend_block(&mut self, account_id: &str) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![("accountId", JsonValue::Str(account_id.to_owned()))]);
        self.api_call("POST", "/v1/blocks", true, Some(&req))
    }

    pub fn friend_unblock(&mut self, account_id: &str) -> Result<JsonValue, (u16, String)> {
        let path = format!("/v1/blocks/{}", url_encode(account_id));
        self.api_call("DELETE", &path, true, None)
    }

    pub fn friend_report(&mut self, account_id: &str, reason: &str) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![
            ("accountId", JsonValue::Str(account_id.to_owned())),
            ("reason", JsonValue::Str(reason.trim().to_owned())),
        ]);
        self.api_call("POST", "/v1/reports", true, Some(&req))
    }

    pub fn set_presence(&mut self, presence: &str) -> Result<JsonValue, (u16, String)> {
        if !matches!(presence, "online" | "away" | "dnd" | "invisible" | "offline") {
            return Err((400, "Invalid presence status.".to_owned()));
        }
        self.state.presence = presence.to_owned();
        self.save_state();
        if self.state.signed_in {
            let req = json::obj(vec![("presence", JsonValue::Str(presence.to_owned()))]);
            let _ = self.api_call("PUT", "/v1/presence", true, Some(&req));
        }
        Ok(self.status_json())
    }

    pub fn update_privacy(&mut self, priv_json: &JsonValue) -> Result<JsonValue, (u16, String)> {
        let updated = PrivacySettings::from_json(priv_json);
        self.state.privacy = updated.clone();
        self.save_state();
        if self.state.signed_in {
            let _ = self.api_call("PUT", "/v1/account/privacy", true, Some(&updated.to_json()));
        }
        Ok(self.status_json())
    }

    pub fn share_invite_send(
        &mut self,
        recipient_account_id: &str,
        session_id: &str,
        session_name: &str,
        invitation_token: &str,
    ) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![
            (
                "recipientAccountId",
                JsonValue::Str(recipient_account_id.to_owned()),
            ),
            ("sessionId", JsonValue::Str(session_id.to_owned())),
            ("sessionName", JsonValue::Str(session_name.to_owned())),
            ("invitation", JsonValue::Str(invitation_token.to_owned())),
        ]);
        self.api_call("POST", "/v1/share/invite", true, Some(&req))
    }

    pub fn share_invite_respond(
        &mut self,
        invite_id: &str,
        accept: bool,
    ) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![
            ("inviteId", JsonValue::Str(invite_id.to_owned())),
            ("accept", JsonValue::Bool(accept)),
        ]);
        self.api_call("POST", "/v1/share/respond", true, Some(&req))
    }

    pub fn share_join_request(
        &mut self,
        host_account_id: &str,
    ) -> Result<JsonValue, (u16, String)> {
        let req = json::obj(vec![("hostAccountId", JsonValue::Str(host_account_id.to_owned()))]);
        self.api_call("POST", "/v1/share/request-join", true, Some(&req))
    }

    pub fn events_poll(&mut self) -> Result<JsonValue, (u16, String)> {
        if !self.state.signed_in {
            return Ok(json::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("events", JsonValue::Arr(vec![])),
            ]));
        }
        match self.api_call("GET", "/v1/events", true, None) {
            Ok(v) => Ok(v),
            Err((503, _)) => Ok(json::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("offline", JsonValue::Bool(true)),
                ("events", JsonValue::Arr(vec![])),
            ])),
            Err(e) => Err(e),
        }
    }
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn wait_for_oauth_callback(
    listener: TcpListener,
    cancel: &AtomicBool,
    expires_at: i64,
) -> Result<(String, String), String> {
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("Browser sign-in was canceled.".to_owned());
        }
        if now_unix_ms() > expires_at {
            return Err("Timed out waiting for browser sign-in.".to_owned());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("");
                if target.starts_with("/favicon.ico") {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
                let mut code = String::new();
                let mut state = String::new();
                let mut err_desc = String::new();
                for pair in query.split('&') {
                    if let Some((k, v)) = pair.split_once('=') {
                        if k == "code" {
                            code = url_decode(v);
                        } else if k == "state" {
                            state = url_decode(v);
                        } else if k == "error" {
                            err_desc = url_decode(v);
                        }
                    }
                }
                let ok_html = "<!doctype html><html><body style=\"font-family:system-ui;background:#111419;color:#e6edf3;padding:48px;text-align:center\"><h2>Lark Account connected</h2><p>Authentication succeeded. You can close this browser tab and return to Lark Desktop.</p></body></html>";
                let err_html = "<!doctype html><html><body style=\"font-family:system-ui;background:#111419;color:#e6edf3;padding:48px;text-align:center\"><h2>Sign-in not completed</h2><p>You can close this tab and try again in Lark Desktop.</p></body></html>";
                let body = if !code.is_empty() && !state.is_empty() { ok_html } else { err_html };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
                if !code.is_empty() && !state.is_empty() {
                    return Ok((code, state));
                }
                if !err_desc.is_empty() {
                    return Err(err_desc);
                }
                return Err("Missing authorization code in browser callback.".to_owned());
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(e) => {
                return Err(format!("OAuth callback listener failed: {e}"));
            }
        }
    }
}
