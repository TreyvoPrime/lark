//! Lark Account, Lark Sync, and Lark Friends — Production Axum + PostgreSQL Server.

use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{ConnectInfo, Form, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{Html, IntoResponse, Json, Redirect},
    routing::{delete, get, patch, post, put},
    Router,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tower_http::limit::RequestBodyLimitLayer;
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    pool: PgPool,
    rate_limits: Arc<Mutex<HashMap<String, (Instant, u32)>>>,
    rate_limit_per_min: u32,
    max_sync_bytes: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterReq {
    email: String,
    password: String,
    username: String,
    display_name: String,
    bird_avatar: Option<String>,
    device_id: String,
    device_name: Option<String>,
    device_os: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginReq {
    identifier: String,
    password: String,
    device_id: String,
    device_name: Option<String>,
    device_os: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefreshReq {
    refresh_token: String,
    device_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncPutReq {
    base_revision: i64,
    device_id: String,
    payload: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfilePatchReq {
    display_name: Option<String>,
    bird_avatar: Option<String>,
    username: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrivacyReq {
    allow_friend_requests: bool,
    share_presence: bool,
    allow_collab_invites: bool,
    allow_join_requests: bool,
    dnd_suppress_notifications: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FriendUsernameReq {
    username: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FriendRequestIdReq {
    request_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlockReq {
    account_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportReq {
    account_id: String,
    reason: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PresenceReq {
    presence: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShareInviteReq {
    recipient_account_id: String,
    session_id: String,
    session_name: String,
    invitation: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShareRespondReq {
    invite_id: String,
    accept: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShareJoinReq {
    host_account_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteAccountReq {
    confirm_username: String,
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

type ApiResult = Result<Json<Value>, (StatusCode, Json<ErrorBody>)>;

fn err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<ErrorBody>) {
    (status, Json(ErrorBody { error: msg.into() }))
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn random_token(prefix: &str) -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!("{prefix}{}", hex::encode(bytes))
}

fn mask_email(email: &str) -> String {
    let Some((local, domain)) = email.split_once('@') else {
        return "***".to_owned();
    };
    let first = local.chars().next().unwrap_or('*');
    format!("{first}***@{domain}")
}

fn valid_username(u: &str) -> bool {
    let len = u.len();
    (3..=24).contains(&len)
        && u.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn check_rate_limit(state: &AppState, key: &str) -> Result<(), (StatusCode, Json<ErrorBody>)> {
    let mut map = state.rate_limits.lock().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Rate limiter unavailable"))?;
    let now = Instant::now();
    let entry = map.entry(key.to_owned()).or_insert((now, 0));
    if now.duration_since(entry.0) >= Duration::from_secs(60) {
        *entry = (now, 0);
    }
    entry.1 += 1;
    if entry.1 > state.rate_limit_per_min {
        return Err(err(StatusCode::TOO_MANY_REQUESTS, "Too many requests. Please wait a minute."));
    }
    Ok(())
}

async fn authenticate(state: &AppState, headers: &HeaderMap) -> Result<(Uuid, String), (StatusCode, Json<ErrorBody>)> {
    let auth = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let Some(token) = auth.strip_prefix("Bearer ") else {
        return Err(err(StatusCode::UNAUTHORIZED, "Missing bearer token."));
    };
    let token_hash = sha256_hex(token.trim());
    let row = sqlx::query(
        "SELECT s.account_id, s.device_id FROM sessions s
         JOIN devices d ON d.account_id = s.account_id AND d.device_id = s.device_id
         WHERE s.token_hash = $1 AND s.expires_at > NOW() AND d.revoked_at IS NULL",
    )
    .bind(token_hash)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Authentication lookup failed."))?;

    let Some(row) = row else {
        return Err(err(StatusCode::UNAUTHORIZED, "Invalid or expired session."));
    };
    let account_id: Uuid = row.get("account_id");
    let device_id: String = row.get("device_id");
    Ok((account_id, device_id))
}

async fn issue_session(
    pool: &PgPool,
    account_id: Uuid,
    device_id: &str,
    device_name: &str,
    device_os: &str,
) -> Result<(String, String), sqlx::Error> {
    sqlx::query(
        "INSERT INTO devices (device_id, account_id, device_name, device_os, last_seen_at, revoked_at)
         VALUES ($1, $2, $3, $4, NOW(), NULL)
         ON CONFLICT (account_id, device_id) DO UPDATE
         SET device_name = EXCLUDED.device_name, device_os = EXCLUDED.device_os, last_seen_at = NOW(), revoked_at = NULL",
    )
    .bind(device_id)
    .bind(account_id)
    .bind(device_name)
    .bind(device_os)
    .execute(pool)
    .await?;

    let access = random_token("lark_tok_");
    let refresh = random_token("lark_ref_");
    sqlx::query(
        "INSERT INTO sessions (token_hash, refresh_hash, account_id, device_id, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + INTERVAL '14 days')",
    )
    .bind(sha256_hex(&access))
    .bind(sha256_hex(&refresh))
    .bind(account_id)
    .bind(device_id)
    .execute(pool)
    .await?;
    Ok((access, refresh))
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "lark-account-server" }))
}

async fn register(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<RegisterReq>,
) -> ApiResult {
    check_rate_limit(&state, &addr.ip().to_string())?;
    let email = req.email.trim().to_ascii_lowercase();
    let username = req.username.trim();
    if !email.contains('@') || req.password.len() < 8 {
        return Err(err(StatusCode::BAD_REQUEST, "Valid email and password (8+ chars) required."));
    }
    if !valid_username(username) {
        return Err(err(StatusCode::BAD_REQUEST, "Username must be 3-24 characters (letters, numbers, _ or -)."));
    }

    let salt = SaltString::generate(&mut rand::thread_rng());
    let pw_hash = Argon2::default()
        .hash_password(req.password.as_bytes(), &salt)
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Password hashing failed."))?
        .to_string();

    let account_id = Uuid::new_v4();
    let email_hash = sha256_hex(&email);
    let masked = mask_email(&email);
    let display_name = if req.display_name.trim().is_empty() { username } else { req.display_name.trim() };
    let bird = req.bird_avatar.as_deref().unwrap_or("classic");

    sqlx::query(
        "INSERT INTO accounts (account_id, email_hash, email_masked, password_hash, username, username_lower, display_name, bird_avatar)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(account_id)
    .bind(email_hash)
    .bind(&masked)
    .bind(pw_hash)
    .bind(username)
    .bind(username.to_ascii_lowercase())
    .bind(display_name)
    .bind(bird)
    .execute(&state.pool)
    .await
    .map_err(|_| err(StatusCode::CONFLICT, "Email or username is already registered."))?;

    let (access, refresh) = issue_session(
        &state.pool,
        account_id,
        &req.device_id,
        req.device_name.as_deref().unwrap_or("Lark Device"),
        req.device_os.as_deref().unwrap_or("Desktop"),
    )
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not create session."))?;

    Ok(Json(json!({
        "accessToken": access,
        "refreshToken": refresh,
        "account": {
            "accountId": account_id.to_string(),
            "username": username,
            "displayName": display_name,
            "birdAvatar": bird,
            "emailMasked": masked,
            "privacy": {
                "allowFriendRequests": true,
                "sharePresence": false,
                "allowCollabInvites": true,
                "allowJoinRequests": true,
                "dndSuppressNotifications": true
            }
        }
    })))
}

async fn login(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<LoginReq>,
) -> ApiResult {
    check_rate_limit(&state, &addr.ip().to_string())?;
    let ident = req.identifier.trim().to_ascii_lowercase();
    let row = sqlx::query(
        "SELECT account_id, password_hash, username, display_name, bird_avatar, email_masked,
                allow_friend_requests, share_presence, allow_collab_invites, allow_join_requests, dnd_suppress_notifications
         FROM accounts WHERE email_hash = $1 OR username_lower = $2",
    )
    .bind(sha256_hex(&ident))
    .bind(&ident)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Login lookup failed."))?
    .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Invalid credentials."))?;

    let pw_hash: Option<String> = row.get("password_hash");
    let Some(pw_hash) = pw_hash else {
        return Err(err(StatusCode::UNAUTHORIZED, "Use browser sign-in for this account."));
    };
    let parsed = PasswordHash::new(&pw_hash).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Corrupt password hash."))?;
    Argon2::default()
        .verify_password(req.password.as_bytes(), &parsed)
        .map_err(|_| err(StatusCode::UNAUTHORIZED, "Invalid credentials."))?;

    let account_id: Uuid = row.get("account_id");
    let (access, refresh) = issue_session(
        &state.pool,
        account_id,
        &req.device_id,
        req.device_name.as_deref().unwrap_or("Lark Device"),
        req.device_os.as_deref().unwrap_or("Desktop"),
    )
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not create session."))?;

    Ok(Json(json!({
        "accessToken": access,
        "refreshToken": refresh,
        "account": {
            "accountId": account_id.to_string(),
            "username": row.get::<String, _>("username"),
            "displayName": row.get::<String, _>("display_name"),
            "birdAvatar": row.get::<String, _>("bird_avatar"),
            "emailMasked": row.get::<String, _>("email_masked"),
            "privacy": {
                "allowFriendRequests": row.get::<bool, _>("allow_friend_requests"),
                "sharePresence": row.get::<bool, _>("share_presence"),
                "allowCollabInvites": row.get::<bool, _>("allow_collab_invites"),
                "allowJoinRequests": row.get::<bool, _>("allow_join_requests"),
                "dndSuppressNotifications": row.get::<bool, _>("dnd_suppress_notifications")
            }
        }
    })))
}

async fn refresh_session(State(state): State<AppState>, Json(req): Json<RefreshReq>) -> ApiResult {
    let row = sqlx::query("SELECT account_id FROM sessions WHERE refresh_hash = $1 AND device_id = $2")
        .bind(sha256_hex(&req.refresh_token))
        .bind(&req.device_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Refresh lookup failed."))?
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Invalid refresh token."))?;
    let account_id: Uuid = row.get("account_id");
    let (access, refresh) = issue_session(&state.pool, account_id, &req.device_id, "Lark Device", "Desktop")
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not refresh session."))?;
    Ok(Json(json!({ "accessToken": access, "refreshToken": refresh })))
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, device_id) = authenticate(&state, &headers).await?;
    let _ = sqlx::query("DELETE FROM sessions WHERE account_id = $1 AND device_id = $2")
        .bind(account_id)
        .bind(device_id)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct OAuthQuery {
    state: Option<String>,
    code_challenge: Option<String>,
    redirect_uri: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OAuthForm {
    mode: Option<String>,
    state: String,
    challenge: String,
    redirect_uri: String,
    identifier: Option<String>,
    email: Option<String>,
    username: Option<String>,
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthTokenReq {
    code: String,
    code_verifier: String,
    redirect_uri: String,
    device_id: String,
    device_name: Option<String>,
    device_os: Option<String>,
}

fn base64url_sha256(verifier: &str) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let data = hasher.finalize();
    let mut out = String::with_capacity(43);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        }
    }
    out
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

async fn oauth_authorize_get(Query(q): Query<OAuthQuery>) -> Html<String> {
    let state = html_escape(q.state.as_deref().unwrap_or(""));
    let challenge = html_escape(q.code_challenge.as_deref().unwrap_or(""));
    let redirect = html_escape(q.redirect_uri.as_deref().unwrap_or(""));
    let err_html = q
        .error
        .as_deref()
        .filter(|e| !e.is_empty())
        .map(|e| format!("<p style=\"color:#f85149\">{}</p>", html_escape(e)))
        .unwrap_or_default();
    Html(format!(
        "<!doctype html><html><body style=\"font-family:system-ui;background:#111419;color:#e6edf3;padding:40px;max-width:440px;margin:0 auto\">\
         <h2>Lark Account</h2>{err_html}\
         <form method=\"POST\" action=\"/v1/auth/oauth/authorize\">\
           <input type=\"hidden\" name=\"mode\" value=\"login\">\
           <input type=\"hidden\" name=\"state\" value=\"{state}\">\
           <input type=\"hidden\" name=\"challenge\" value=\"{challenge}\">\
           <input type=\"hidden\" name=\"redirect_uri\" value=\"{redirect}\">\
           <h3>Sign in</h3>\
           <label>Username or Email<br><input name=\"identifier\" required></label><br>\
           <label>Password<br><input name=\"password\" type=\"password\" required></label><br>\
           <button type=\"submit\">Sign in to Lark</button>\
         </form><hr>\
         <form method=\"POST\" action=\"/v1/auth/oauth/authorize\">\
           <input type=\"hidden\" name=\"mode\" value=\"register\">\
           <input type=\"hidden\" name=\"state\" value=\"{state}\">\
           <input type=\"hidden\" name=\"challenge\" value=\"{challenge}\">\
           <input type=\"hidden\" name=\"redirect_uri\" value=\"{redirect}\">\
           <h3>Create account</h3>\
           <label>Email<br><input name=\"email\" type=\"email\" required></label><br>\
           <label>Username<br><input name=\"username\" required></label><br>\
           <label>Password<br><input name=\"password\" type=\"password\" minlength=\"8\" required></label><br>\
           <button type=\"submit\">Create account</button>\
         </form></body></html>"
    ))
}

async fn oauth_authorize_post(State(state): State<AppState>, Form(form): Form<OAuthForm>) -> impl IntoResponse {
    if !form.redirect_uri.starts_with("http://127.0.0.1:") {
        return Redirect::to("/v1/auth/oauth/authorize?error=Invalid+redirect+URI").into_response();
    }
    let account_id = if form.mode.as_deref() == Some("register") {
        let email = form.email.as_deref().unwrap_or("").trim().to_ascii_lowercase();
        let username = form.username.as_deref().unwrap_or("").trim();
        if !email.contains('@') || form.password.len() < 8 || !valid_username(username) {
            let url = format!("/v1/auth/oauth/authorize?state={}&code_challenge={}&redirect_uri={}&error=Invalid+registration+details", form.state, form.challenge, form.redirect_uri);
            return Redirect::to(&url).into_response();
        }
        let salt = SaltString::generate(&mut rand::thread_rng());
        let Ok(ph) = Argon2::default().hash_password(form.password.as_bytes(), &salt) else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let aid = Uuid::new_v4();
        let inserted = sqlx::query(
            "INSERT INTO accounts (account_id, email_hash, email_masked, password_hash, username, username_lower, display_name) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        )
        .bind(aid)
        .bind(sha256_hex(&email))
        .bind(mask_email(&email))
        .bind(ph.to_string())
        .bind(username)
        .bind(username.to_ascii_lowercase())
        .bind(username)
        .execute(&state.pool)
        .await;
        if inserted.is_err() {
            let url = format!("/v1/auth/oauth/authorize?state={}&code_challenge={}&redirect_uri={}&error=Email+or+username+already+exists", form.state, form.challenge, form.redirect_uri);
            return Redirect::to(&url).into_response();
        }
        aid
    } else {
        let ident = form.identifier.as_deref().unwrap_or("").trim().to_ascii_lowercase();
        let row = sqlx::query("SELECT account_id, password_hash FROM accounts WHERE email_hash = $1 OR username_lower = $2")
            .bind(sha256_hex(&ident))
            .bind(&ident)
            .fetch_optional(&state.pool)
            .await
            .ok()
            .flatten();
        let Some(r) = row else {
            let url = format!("/v1/auth/oauth/authorize?state={}&code_challenge={}&redirect_uri={}&error=Invalid+credentials", form.state, form.challenge, form.redirect_uri);
            return Redirect::to(&url).into_response();
        };
        let ph: Option<String> = r.get("password_hash");
        let valid = ph
            .as_deref()
            .and_then(|s| PasswordHash::new(s).ok())
            .is_some_and(|h| Argon2::default().verify_password(form.password.as_bytes(), &h).is_ok());
        if !valid {
            let url = format!("/v1/auth/oauth/authorize?state={}&code_challenge={}&redirect_uri={}&error=Invalid+credentials", form.state, form.challenge, form.redirect_uri);
            return Redirect::to(&url).into_response();
        }
        r.get::<Uuid, _>("account_id")
    };

    let code = random_token("lark_code_");
    let _ = sqlx::query(
        "INSERT INTO pkce_codes (code_hash, account_id, code_challenge, redirect_uri, expires_at) VALUES ($1, $2, $3, $4, NOW() + INTERVAL '5 minutes')",
    )
    .bind(sha256_hex(&code))
    .bind(account_id)
    .bind(&form.challenge)
    .bind(&form.redirect_uri)
    .execute(&state.pool)
    .await;

    let sep = if form.redirect_uri.contains('?') { '&' } else { '?' };
    let target = format!("{}{sep}code={code}&state={}", form.redirect_uri, form.state);
    Redirect::to(&target).into_response()
}

async fn oauth_token(State(state): State<AppState>, Json(req): Json<OAuthTokenReq>) -> ApiResult {
    let row = sqlx::query(
        "DELETE FROM pkce_codes WHERE code_hash = $1 AND expires_at > NOW() RETURNING account_id, code_challenge, redirect_uri",
    )
    .bind(sha256_hex(&req.code))
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "PKCE verification lookup failed."))?
    .ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid or expired authorization code."))?;

    let expected_challenge: String = row.get("code_challenge");
    let expected_redirect: String = row.get("redirect_uri");
    if expected_redirect != req.redirect_uri || base64url_sha256(&req.code_verifier) != expected_challenge {
        return Err(err(StatusCode::BAD_REQUEST, "PKCE verification failed."));
    }
    let account_id: Uuid = row.get("account_id");
    let acc = sqlx::query(
        "SELECT username, display_name, bird_avatar, email_masked, allow_friend_requests, share_presence, allow_collab_invites, allow_join_requests, dnd_suppress_notifications FROM accounts WHERE account_id = $1",
    )
    .bind(account_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| err(StatusCode::NOT_FOUND, "Account not found."))?;

    let (access, refresh) = issue_session(
        &state.pool,
        account_id,
        &req.device_id,
        req.device_name.as_deref().unwrap_or("Lark Device"),
        req.device_os.as_deref().unwrap_or("Desktop"),
    )
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not create session."))?;

    Ok(Json(json!({
        "accessToken": access,
        "refreshToken": refresh,
        "account": {
            "accountId": account_id.to_string(),
            "username": acc.get::<String, _>("username"),
            "displayName": acc.get::<String, _>("display_name"),
            "birdAvatar": acc.get::<String, _>("bird_avatar"),
            "emailMasked": acc.get::<String, _>("email_masked"),
            "privacy": {
                "allowFriendRequests": acc.get::<bool, _>("allow_friend_requests"),
                "sharePresence": acc.get::<bool, _>("share_presence"),
                "allowCollabInvites": acc.get::<bool, _>("allow_collab_invites"),
                "allowJoinRequests": acc.get::<bool, _>("allow_join_requests"),
                "dndSuppressNotifications": acc.get::<bool, _>("dnd_suppress_notifications")
            }
        }
    })))
}

async fn get_sync(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let row = sqlx::query("SELECT revision, payload FROM sync_configs WHERE account_id = $1")
        .bind(account_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Sync read failed."))?;
    if let Some(r) = row {
        Ok(Json(json!({
            "revision": r.get::<i64, _>("revision"),
            "payload": r.get::<Value, _>("payload")
        })))
    } else {
        Ok(Json(json!({ "revision": 0, "payload": null })))
    }
}

async fn put_sync(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<SyncPutReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let bytes = serde_json::to_vec(&req.payload).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid payload."))?;
    if bytes.len() > state.max_sync_bytes {
        return Err(err(StatusCode::PAYLOAD_TOO_LARGE, "Sync payload exceeds maximum allowed size."));
    }
    let current = sqlx::query("SELECT revision FROM sync_configs WHERE account_id = $1")
        .bind(account_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Sync check failed."))?
        .map(|r| r.get::<i64, _>("revision"))
        .unwrap_or(0);
    if req.base_revision != current {
        return Err(err(StatusCode::CONFLICT, "Remote configuration has a newer revision."));
    }
    let next_rev = current + 1;
    sqlx::query(
        "INSERT INTO sync_configs (account_id, revision, schema_version, payload, updated_at)
         VALUES ($1, $2, 1, $3, NOW())
         ON CONFLICT (account_id) DO UPDATE SET revision = $2, payload = $3, updated_at = NOW()",
    )
    .bind(account_id)
    .bind(next_rev)
    .bind(&req.payload)
    .execute(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Sync save failed."))?;

    let _ = sqlx::query("INSERT INTO sync_revisions (account_id, revision, device_id, payload) VALUES ($1, $2, $3, $4)")
        .bind(account_id)
        .bind(next_rev)
        .bind(&req.device_id)
        .bind(&req.payload)
        .execute(&state.pool)
        .await;

    let _ = sqlx::query("UPDATE devices SET last_sync_at = NOW(), last_seen_at = NOW() WHERE account_id = $1 AND device_id = $2")
        .bind(account_id)
        .bind(&req.device_id)
        .execute(&state.pool)
        .await;

    Ok(Json(json!({ "ok": true, "revision": next_rev })))
}

async fn delete_sync(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let _ = sqlx::query("DELETE FROM sync_configs WHERE account_id = $1").bind(account_id).execute(&state.pool).await;
    let _ = sqlx::query("DELETE FROM sync_revisions WHERE account_id = $1").bind(account_id).execute(&state.pool).await;
    Ok(Json(json!({ "ok": true })))
}

async fn list_devices(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, current_dev) = authenticate(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT device_id, device_name, device_os, last_sync_at FROM devices WHERE account_id = $1 AND revoked_at IS NULL ORDER BY last_seen_at DESC",
    )
    .bind(account_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Device lookup failed."))?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let did: String = r.get("device_id");
            json!({
                "deviceId": did,
                "deviceName": r.get::<String, _>("device_name"),
                "deviceOs": r.get::<String, _>("device_os"),
                "isCurrent": did == current_dev,
                "lastSyncAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_sync_at").map(|t| t.timestamp_millis()).unwrap_or(0)
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "devices": list })))
}

async fn revoke_device(State(state): State<AppState>, headers: HeaderMap, Path(device_id): Path<String>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let _ = sqlx::query("UPDATE devices SET revoked_at = NOW() WHERE account_id = $1 AND device_id = $2")
        .bind(account_id)
        .bind(&device_id)
        .execute(&state.pool)
        .await;
    let _ = sqlx::query("DELETE FROM sessions WHERE account_id = $1 AND device_id = $2")
        .bind(account_id)
        .bind(&device_id)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn patch_profile(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ProfilePatchReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    if let Some(ref un) = req.username {
        if !valid_username(un.trim()) {
            return Err(err(StatusCode::BAD_REQUEST, "Invalid username format."));
        }
        sqlx::query("UPDATE accounts SET username = $1, username_lower = $2, username_changed_at = NOW() WHERE account_id = $3")
            .bind(un.trim())
            .bind(un.trim().to_ascii_lowercase())
            .bind(account_id)
            .execute(&state.pool)
            .await
            .map_err(|_| err(StatusCode::CONFLICT, "Username is already taken."))?;
    }
    if let Some(ref dn) = req.display_name {
        let _ = sqlx::query("UPDATE accounts SET display_name = $1 WHERE account_id = $2")
            .bind(dn.trim())
            .bind(account_id)
            .execute(&state.pool)
            .await;
    }
    if let Some(ref ba) = req.bird_avatar {
        let _ = sqlx::query("UPDATE accounts SET bird_avatar = $1 WHERE account_id = $2")
            .bind(ba.trim())
            .bind(account_id)
            .execute(&state.pool)
            .await;
    }
    let row = sqlx::query("SELECT username, display_name, bird_avatar, email_masked FROM accounts WHERE account_id = $1")
        .bind(account_id)
        .fetch_one(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Profile fetch failed."))?;
    Ok(Json(json!({
        "ok": true,
        "account": {
            "accountId": account_id.to_string(),
            "username": row.get::<String, _>("username"),
            "displayName": row.get::<String, _>("display_name"),
            "birdAvatar": row.get::<String, _>("bird_avatar"),
            "emailMasked": row.get::<String, _>("email_masked")
        }
    })))
}

async fn update_privacy(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<PrivacyReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let _ = sqlx::query(
        "UPDATE accounts SET allow_friend_requests=$1, share_presence=$2, allow_collab_invites=$3, allow_join_requests=$4, dnd_suppress_notifications=$5 WHERE account_id=$6",
    )
    .bind(req.allow_friend_requests)
    .bind(req.share_presence)
    .bind(req.allow_collab_invites)
    .bind(req.allow_join_requests)
    .bind(req.dnd_suppress_notifications)
    .bind(account_id)
    .execute(&state.pool)
    .await;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_account(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<DeleteAccountReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let row = sqlx::query("SELECT username FROM accounts WHERE account_id = $1")
        .bind(account_id)
        .fetch_one(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Account lookup failed."))?;
    let username: String = row.get("username");
    if username != req.confirm_username.trim() {
        return Err(err(StatusCode::BAD_REQUEST, "Confirmation username does not match."));
    }
    sqlx::query("DELETE FROM accounts WHERE account_id = $1")
        .bind(account_id)
        .execute(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Account deletion failed."))?;
    Ok(Json(json!({ "ok": true })))
}

async fn list_friends(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT a.account_id, a.username, a.display_name, a.bird_avatar, a.share_presence, COALESCE(p.status, 'offline') AS presence_status
         FROM friendships f
         JOIN accounts a ON a.account_id = CASE WHEN f.account_a = $1 THEN f.account_b ELSE f.account_a END
         LEFT JOIN presence p ON p.account_id = a.account_id
         WHERE f.account_a = $1 OR f.account_b = $1",
    )
    .bind(account_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Friends lookup failed."))?;

    let friends: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let shares: bool = r.get("share_presence");
            let raw_pres: String = r.get("presence_status");
            let visible_pres = if !shares || raw_pres == "invisible" { "offline" } else { raw_pres.as_str() };
            json!({
                "accountId": r.get::<Uuid, _>("account_id").to_string(),
                "username": r.get::<String, _>("username"),
                "displayName": r.get::<String, _>("display_name"),
                "birdAvatar": r.get::<String, _>("bird_avatar"),
                "presence": visible_pres
            })
        })
        .collect();

    Ok(Json(json!({ "ok": true, "friends": friends, "requests": { "incoming": [], "outgoing": [] }, "blocked": [] })))
}

async fn send_friend_request(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<FriendUsernameReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let target = sqlx::query("SELECT account_id, allow_friend_requests FROM accounts WHERE username_lower = $1")
        .bind(req.username.trim().to_ascii_lowercase())
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Lookup failed."))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "No Lark user found with that username."))?;
    let target_id: Uuid = target.get("account_id");
    if target_id == account_id {
        return Err(err(StatusCode::BAD_REQUEST, "You cannot add yourself as a friend."));
    }
    if !target.get::<bool, _>("allow_friend_requests") {
        return Err(err(StatusCode::FORBIDDEN, "This user is not accepting friend requests."));
    }
    let req_id = Uuid::new_v4();
    sqlx::query("INSERT INTO friend_requests (request_id, from_account_id, to_account_id) VALUES ($1, $2, $3)")
        .bind(req_id)
        .bind(account_id)
        .bind(target_id)
        .execute(&state.pool)
        .await
        .map_err(|_| err(StatusCode::CONFLICT, "Friend request already pending."))?;
    Ok(Json(json!({ "ok": true, "requestId": req_id.to_string() })))
}

async fn accept_friend_request(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<FriendRequestIdReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rid = Uuid::parse_str(&req.request_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid requestId."))?;
    let row = sqlx::query("DELETE FROM friend_requests WHERE request_id = $1 AND to_account_id = $2 RETURNING from_account_id")
        .bind(rid)
        .bind(account_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Accept failed."))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Friend request not found."))?;
    let from_id: Uuid = row.get("from_account_id");
    let (a, b) = if from_id < account_id { (from_id, account_id) } else { (account_id, from_id) };
    let _ = sqlx::query("INSERT INTO friendships (account_a, account_b) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(a)
        .bind(b)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn decline_friend_request(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<FriendRequestIdReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rid = Uuid::parse_str(&req.request_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid requestId."))?;
    let _ = sqlx::query("DELETE FROM friend_requests WHERE request_id = $1 AND to_account_id = $2")
        .bind(rid)
        .bind(account_id)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn cancel_friend_request(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<FriendRequestIdReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rid = Uuid::parse_str(&req.request_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid requestId."))?;
    let _ = sqlx::query("DELETE FROM friend_requests WHERE request_id = $1 AND from_account_id = $2")
        .bind(rid)
        .bind(account_id)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn remove_friend(State(state): State<AppState>, headers: HeaderMap, Path(target): Path<String>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let tid = Uuid::parse_str(&target).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid accountId."))?;
    let (a, b) = if tid < account_id { (tid, account_id) } else { (account_id, tid) };
    let _ = sqlx::query("DELETE FROM friendships WHERE account_a = $1 AND account_b = $2")
        .bind(a)
        .bind(b)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn block_account(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<BlockReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let tid = Uuid::parse_str(&req.account_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid accountId."))?;
    let (a, b) = if tid < account_id { (tid, account_id) } else { (account_id, tid) };
    let _ = sqlx::query("DELETE FROM friendships WHERE account_a = $1 AND account_b = $2").bind(a).bind(b).execute(&state.pool).await;
    let _ = sqlx::query("INSERT INTO blocked_accounts (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(account_id)
        .bind(tid)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn unblock_account(State(state): State<AppState>, headers: HeaderMap, Path(target): Path<String>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let tid = Uuid::parse_str(&target).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid accountId."))?;
    let _ = sqlx::query("DELETE FROM blocked_accounts WHERE blocker_id = $1 AND blocked_id = $2")
        .bind(account_id)
        .bind(tid)
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn report_abuse(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ReportReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let tid = Uuid::parse_str(&req.account_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid accountId."))?;
    let _ = sqlx::query("INSERT INTO abuse_reports (report_id, reporter_id, target_id, reason) VALUES ($1, $2, $3, $4)")
        .bind(Uuid::new_v4())
        .bind(account_id)
        .bind(tid)
        .bind(req.reason.trim())
        .execute(&state.pool)
        .await;
    Ok(Json(json!({ "ok": true })))
}

async fn update_presence(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<PresenceReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let _ = sqlx::query(
        "INSERT INTO presence (account_id, status, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (account_id) DO UPDATE SET status = $2, updated_at = NOW()",
    )
    .bind(account_id)
    .bind(&req.presence)
    .execute(&state.pool)
    .await;
    Ok(Json(json!({ "ok": true })))
}

async fn send_share_invite(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ShareInviteReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rid = Uuid::parse_str(&req.recipient_account_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid recipientAccountId."))?;
    let invite_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO collab_invitations (invite_id, kind, from_account_id, to_account_id, session_id, session_name, invitation_token, expires_at)
         VALUES ($1, 'invite', $2, $3, $4, $5, $6, NOW() + INTERVAL '15 minutes')",
    )
    .bind(invite_id)
    .bind(account_id)
    .bind(rid)
    .bind(&req.session_id)
    .bind(&req.session_name)
    .bind(&req.invitation)
    .execute(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not send invitation."))?;
    Ok(Json(json!({ "ok": true, "inviteId": invite_id.to_string() })))
}

async fn respond_share_invite(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ShareRespondReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let iid = Uuid::parse_str(&req.invite_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid inviteId."))?;
    let status_val = if req.accept { "accepted" } else { "declined" };
    let row = sqlx::query(
        "UPDATE collab_invitations SET status = $1 WHERE invite_id = $2 AND to_account_id = $3 AND expires_at > NOW() RETURNING invitation_token, session_name",
    )
    .bind(status_val)
    .bind(iid)
    .bind(account_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not update invitation."))?
    .ok_or_else(|| err(StatusCode::NOT_FOUND, "Invitation expired or not found."))?;
    Ok(Json(json!({
        "ok": true,
        "accepted": req.accept,
        "invitation": if req.accept { row.get::<String, _>("invitation_token") } else { String::new() },
        "sessionName": row.get::<String, _>("session_name")
    })))
}

async fn request_share_join(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ShareJoinReq>) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let hid = Uuid::parse_str(&req.host_account_id).map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid hostAccountId."))?;
    let invite_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO collab_invitations (invite_id, kind, from_account_id, to_account_id, expires_at)
         VALUES ($1, 'join_request', $2, $3, NOW() + INTERVAL '10 minutes')",
    )
    .bind(invite_id)
    .bind(account_id)
    .bind(hid)
    .execute(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Could not send join request."))?;
    Ok(Json(json!({ "ok": true, "inviteId": invite_id.to_string() })))
}

async fn poll_events(State(state): State<AppState>, headers: HeaderMap) -> ApiResult {
    let (account_id, _) = authenticate(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT c.invite_id, c.kind, c.session_name, a.username, a.display_name, a.bird_avatar
         FROM collab_invitations c
         JOIN accounts a ON a.account_id = c.from_account_id
         WHERE c.to_account_id = $1 AND c.status = 'pending' AND c.expires_at > NOW()",
    )
    .bind(account_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Events lookup failed."))?;
    let events: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "type": r.get::<String, _>("kind"),
                "inviteId": r.get::<Uuid, _>("invite_id").to_string(),
                "sessionName": r.get::<String, _>("session_name"),
                "fromUsername": r.get::<String, _>("username"),
                "fromDisplayName": r.get::<String, _>("display_name"),
                "fromBirdAvatar": r.get::<String, _>("bird_avatar")
            })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "events": events })))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();
    let db_url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let bind_addr = std::env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".to_owned());
    let pool = PgPoolOptions::new()
        .max_connections(16)
        .connect(&db_url)
        .await
        .expect("Failed to connect to PostgreSQL");
    sqlx::migrate!("./migrations").run(&pool).await.expect("Failed to run migrations");

    let state = AppState {
        pool,
        rate_limits: Arc::new(Mutex::new(HashMap::new())),
        rate_limit_per_min: std::env::var("RATE_LIMIT_PER_MIN").ok().and_then(|s| s.parse().ok()).unwrap_or(120),
        max_sync_bytes: std::env::var("MAX_SYNC_PAYLOAD_BYTES").ok().and_then(|s| s.parse().ok()).unwrap_or(512 * 1024),
    };

    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/auth/register", post(register))
        .route("/v1/auth/login", post(login))
        .route("/v1/auth/refresh", post(refresh_session))
        .route("/v1/auth/logout", post(logout))
        .route("/v1/auth/oauth/authorize", get(oauth_authorize_get).post(oauth_authorize_post))
        .route("/v1/auth/oauth/token", post(oauth_token))
        .route("/v1/account/profile", patch(patch_profile))
        .route("/v1/account/privacy", put(update_privacy))
        .route("/v1/account/delete", post(delete_account))
        .route("/v1/sync", get(get_sync).put(put_sync).delete(delete_sync))
        .route("/v1/devices", get(list_devices))
        .route("/v1/devices/:id", delete(revoke_device))
        .route("/v1/friends", get(list_friends))
        .route("/v1/friends/request", post(send_friend_request))
        .route("/v1/friends/accept", post(accept_friend_request))
        .route("/v1/friends/decline", post(decline_friend_request))
        .route("/v1/friends/cancel", post(cancel_friend_request))
        .route("/v1/friends/:id", delete(remove_friend))
        .route("/v1/blocks", post(block_account))
        .route("/v1/blocks/:id", delete(unblock_account))
        .route("/v1/reports", post(report_abuse))
        .route("/v1/presence", put(update_presence))
        .route("/v1/share/invite", post(send_share_invite))
        .route("/v1/share/respond", post(respond_share_invite))
        .route("/v1/share/request-join", post(request_share_join))
        .route("/v1/events", get(poll_events))
        .layer(RequestBodyLimitLayer::new(1024 * 1024))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&bind_addr).await.expect("bind failed");
    tracing::info!("Lark Account Server listening on {bind_addr}");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .await
        .expect("server error");
}
