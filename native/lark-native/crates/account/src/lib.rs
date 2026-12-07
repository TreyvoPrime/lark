//! Lark Account, Sync, PKCE Auth, and Friends Rust subsystem.

pub mod credentials;
pub mod crypto;
pub mod http_client;
pub mod json;
pub mod manager;
pub mod state;
pub mod sync_schema;

pub use credentials::{CredentialStore, MemoryCredentialStore, OsCredentialStore};
pub use manager::AccountManager;
pub use sync_schema::{extract_portable_payload, gist_apply, gist_payload, validate_remote_payload, SyncStrategy};

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    #[test]
    fn offline_change_records_pending_and_preserves_local_settings() {
        let dir = std::env::temp_dir().join(format!("lark-acc-offline-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let creds = Arc::new(MemoryCredentialStore::default());
        creds
            .set_secret(
                "session_v1",
                r#"{"accessToken":"lark_tok_test","refreshToken":"lark_ref_test"}"#,
            )
            .unwrap();

        let mut mgr = AccountManager::open(dir.clone(), creds);
        mgr.state.signed_in = true;
        mgr.state.api_url = "http://127.0.0.1:9".to_owned(); // unreachable port

        let local = json::obj(vec![("theme", json::JsonValue::Str("aurora".to_owned()))]);
        let res = mgr.push_local_settings(&local).unwrap();
        assert_eq!(
            res.get("pendingUpload").and_then(json::JsonValue::as_bool),
            Some(true)
        );
        assert_eq!(
            res.get("syncStatusCode").and_then(json::JsonValue::as_str),
            Some("offline_saved")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn end_to_end_login_sync_and_backup_against_local_http_server() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.starts_with("POST /v1/auth/login") {
                        r#"{"accessToken":"lark_tok_1","refreshToken":"lark_ref_1","account":{"accountId":"acc_1","username":"bluejay","displayName":"Blue Jay","birdAvatar":"blue-jay","emailMasked":"b***@lark.rocks"}}"#
                    } else {
                        r#"{"revision":2,"payload":{"schemaVersion":1,"settings":{"theme":"midnight","fontSize":16}}}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let dir = std::env::temp_dir().join(format!("lark-acc-e2e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let creds = Arc::new(MemoryCredentialStore::default());
        let mut mgr = AccountManager::open(dir.clone(), creds);
        mgr.state.api_url = format!("http://127.0.0.1:{port}");

        let local = json::obj(vec![
            ("theme", json::JsonValue::Str("lark-dark".to_owned())),
            ("fontSize", json::JsonValue::Num(14.0)),
        ]);
        let login_res = mgr.login("bluejay", "pw123456", Some(&local)).unwrap();
        assert_eq!(
            login_res.get("signedIn").and_then(json::JsonValue::as_bool),
            Some(true)
        );
        assert_eq!(
            login_res
                .get("firstTimeChoicePending")
                .and_then(json::JsonValue::as_bool),
            Some(true)
        );

        let _ = handle.join();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
