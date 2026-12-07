//! JSON-lines RPC handler for Lark Account, Sync, PKCE Auth, and Friends.

use std::collections::BTreeMap;

use lark_account::json as acc_json;
use lark_account::AccountManager;

use crate::json_lite::{self, JsonValue};

fn to_acc(v: &JsonValue) -> acc_json::JsonValue {
    acc_json::parse(&v.to_json_string()).unwrap_or(acc_json::JsonValue::Null)
}

fn from_acc(v: &acc_json::JsonValue) -> JsonValue {
    json_lite::parse(&v.to_json_string()).unwrap_or(JsonValue::Null)
}

fn put_result(
    resp: &mut BTreeMap<String, JsonValue>,
    res: Result<acc_json::JsonValue, (u16, String)>,
) {
    match res {
        Ok(val) => {
            let converted = from_acc(&val);
            if let JsonValue::Obj(map) = converted {
                for (k, v) in map {
                    resp.insert(k, v);
                }
            }
            resp.entry("ok".to_owned())
                .or_insert(JsonValue::Bool(true));
        }
        Err((status, msg)) => {
            resp.insert("ok".to_owned(), JsonValue::Bool(false));
            resp.insert("status".to_owned(), JsonValue::Num(status as f64));
            resp.insert("error".to_owned(), JsonValue::Str(msg));
        }
    }
}

pub fn handle_serve_op(
    op: &str,
    req: &JsonValue,
    resp: &mut BTreeMap<String, JsonValue>,
    mgr: &mut AccountManager,
) -> bool {
    if !op.starts_with("account.") && !op.starts_with("friends.") {
        return false;
    }

    if let Some(api_url) = req.get("apiUrl").and_then(JsonValue::as_str) {
        if !api_url.trim().is_empty() && api_url != mgr.state.api_url {
            mgr.state.api_url = api_url.trim().to_owned();
        }
    }

    match op {
        "account.status" => {
            put_result(resp, Ok(mgr.status_json()));
        }
        "account.checkHealth" => {
            put_result(resp, mgr.check_health());
        }
        "account.setApiUrl" => {
            let url = req.get("apiUrl").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.set_api_url(url));
        }
        "account.register" => {
            let email = req.get("email").and_then(JsonValue::as_str).unwrap_or("");
            let password = req.get("password").and_then(JsonValue::as_str).unwrap_or("");
            let username = req.get("username").and_then(JsonValue::as_str).unwrap_or("");
            let display_name = req
                .get("displayName")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let bird = req
                .get("birdAvatar")
                .and_then(JsonValue::as_str)
                .unwrap_or("classic");
            let local = req.get("localSettings").map(to_acc);
            put_result(
                resp,
                mgr.register(email, password, username, display_name, bird, local.as_ref()),
            );
        }
        "account.login" => {
            let identifier = req
                .get("identifier")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let password = req.get("password").and_then(JsonValue::as_str).unwrap_or("");
            let local = req.get("localSettings").map(to_acc);
            put_result(resp, mgr.login(identifier, password, local.as_ref()));
        }
        "account.oauthStart" => {
            let provider = req
                .get("provider")
                .and_then(JsonValue::as_str)
                .unwrap_or("email");
            put_result(resp, mgr.oauth_start(provider));
        }
        "account.oauthPoll" => {
            let local = req.get("localSettings").map(to_acc);
            put_result(resp, mgr.oauth_poll(local.as_ref()));
        }
        "account.oauthCancel" => {
            put_result(resp, Ok(mgr.oauth_cancel()));
        }
        "account.oauthComplete" => {
            let code = req.get("code").and_then(JsonValue::as_str).unwrap_or("");
            let state = req.get("state").and_then(JsonValue::as_str).unwrap_or("");
            let local = req.get("localSettings").map(to_acc);
            put_result(resp, mgr.oauth_complete(code, state, local.as_ref()));
        }
        "account.logout" => {
            put_result(resp, Ok(mgr.logout()));
        }
        "account.delete" => {
            let confirm = req
                .get("confirmUsername")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            put_result(resp, mgr.delete_account(confirm));
        }
        "account.profileUpdate" => {
            let display_name = req.get("displayName").and_then(JsonValue::as_str);
            let bird = req.get("birdAvatar").and_then(JsonValue::as_str);
            let username = req.get("username").and_then(JsonValue::as_str);
            put_result(resp, mgr.update_profile(display_name, bird, username));
        }
        "account.syncNow" => {
            let local = req
                .get("localSettings")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            put_result(resp, mgr.sync_now(&local));
        }
        "account.syncPush" => {
            let local = req
                .get("localSettings")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            put_result(resp, mgr.push_local_settings(&local));
        }
        "account.syncFirstTime" => {
            let strategy = req
                .get("strategy")
                .and_then(JsonValue::as_str)
                .unwrap_or("merge");
            let local = req
                .get("localSettings")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            put_result(resp, mgr.resolve_first_time(strategy, &local));
        }
        "account.syncConfig" => {
            if let Some(enabled) = req.get("syncEnabled").and_then(JsonValue::as_bool) {
                mgr.state.sync_enabled = enabled;
            }
            if let Some(cats) = req.get("categories").and_then(JsonValue::as_obj) {
                for (k, v) in cats {
                    if let Some(b) = v.as_bool() {
                        mgr.state.sync_categories.insert(k.clone(), b);
                    }
                }
            }
            let _ = mgr.state.save(
                &lark_account::state::default_lark_home().join("account-state.json"),
            );
            put_result(resp, Ok(mgr.status_json()));
        }
        "account.syncExport" => {
            let local = req
                .get("localSettings")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            let payload = lark_account::extract_portable_payload(
                &local,
                &mgr.state.sync_categories,
                &mgr.state.unknown_remote_fields,
            );
            put_result(
                resp,
                Ok(acc_json::obj(vec![
                    ("ok", acc_json::JsonValue::Bool(true)),
                    ("exported", payload),
                ])),
            );
        }
        // 5.0.1 GitHub-gist sync: Rust owns the allowlist; Java only moves bytes to GitHub.
        "account.gistPayload" => {
            let local = req
                .get("localSettings")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            let payload = lark_account::gist_payload(&local);
            put_result(resp, Ok(acc_json::obj(vec![("ok", acc_json::JsonValue::Bool(true)), ("payload", payload)])));
        }
        "account.gistApply" => {
            let remote = req.get("payload").map(to_acc).unwrap_or(acc_json::JsonValue::Null);
            match lark_account::gist_apply(&remote) {
                Ok(settings) => put_result(resp, Ok(acc_json::obj(vec![("ok", acc_json::JsonValue::Bool(true)), ("settings", settings)]))),
                Err(e) => put_result(resp, Err((400, e))),
            }
        }
        "account.syncRestoreBackup" => {
            put_result(resp, mgr.restore_backup());
        }
        "account.syncDeleteRemote" => {
            put_result(resp, mgr.delete_remote_sync());
        }
        "account.devices" => {
            put_result(resp, mgr.devices_list());
        }
        "account.deviceRevoke" => {
            let device_id = req
                .get("deviceId")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            put_result(resp, mgr.device_revoke(device_id));
        }
        "account.presenceSet" => {
            let presence = req
                .get("presence")
                .and_then(JsonValue::as_str)
                .unwrap_or("online");
            put_result(resp, mgr.set_presence(presence));
        }
        "account.privacyUpdate" => {
            let priv_val = req
                .get("privacy")
                .map(to_acc)
                .unwrap_or_else(|| acc_json::obj(vec![]));
            put_result(resp, mgr.update_privacy(&priv_val));
        }
        "account.events" => {
            put_result(resp, mgr.events_poll());
        }
        "friends.list" => {
            put_result(resp, mgr.friends_list());
        }
        "friends.request" => {
            let username = req
                .get("username")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            put_result(resp, mgr.friend_request_send(username));
        }
        "friends.accept" => {
            let id = req.get("requestId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_request_action("accept", id));
        }
        "friends.decline" => {
            let id = req.get("requestId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_request_action("decline", id));
        }
        "friends.cancel" => {
            let id = req.get("requestId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_request_action("cancel", id));
        }
        "friends.remove" => {
            let id = req.get("accountId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_remove(id));
        }
        "friends.block" => {
            let id = req.get("accountId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_block(id));
        }
        "friends.unblock" => {
            let id = req.get("accountId").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_unblock(id));
        }
        "friends.report" => {
            let id = req.get("accountId").and_then(JsonValue::as_str).unwrap_or("");
            let reason = req.get("reason").and_then(JsonValue::as_str).unwrap_or("");
            put_result(resp, mgr.friend_report(id, reason));
        }
        "friends.shareInvite" => {
            let rec = req
                .get("recipientAccountId")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let sid = req
                .get("sessionId")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let sname = req
                .get("sessionName")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            let inv = req
                .get("invitation")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            put_result(resp, mgr.share_invite_send(rec, sid, sname, inv));
        }
        "friends.shareRespond" => {
            let id = req.get("inviteId").and_then(JsonValue::as_str).unwrap_or("");
            let accept = req.get("accept").and_then(JsonValue::as_bool).unwrap_or(false);
            put_result(resp, mgr.share_invite_respond(id, accept));
        }
        "friends.shareRequestJoin" => {
            let host = req
                .get("hostAccountId")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            put_result(resp, mgr.share_join_request(host));
        }
        _ => {
            resp.insert("ok".to_owned(), JsonValue::Bool(false));
            resp.insert(
                "error".to_owned(),
                JsonValue::Str(format!("unknown account op '{op}'")),
            );
        }
    }
    true
}
