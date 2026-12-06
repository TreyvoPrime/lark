//! JSON-RPC dispatchers for Lark Chromatic inside `lark-native`.

use std::collections::BTreeMap;

use lark_chromatic::{
    contrasting_ink, migrate_theme_id, validate_custom_theme_json, IncrementalSyntaxService,
};
use lark_smartbuild::json::{obj, JsonValue};

pub fn handle_serve_op(
    op: &str,
    req: &JsonValue,
    resp: &mut BTreeMap<String, JsonValue>,
    syntax: &mut IncrementalSyntaxService,
) -> bool {
    match op {
        "chromatic.syntaxUpdate" => {
            let doc_id = req
                .get("docId")
                .and_then(JsonValue::as_str)
                .unwrap_or("untitled.java");
            let version = req
                .get("version")
                .and_then(JsonValue::as_i64)
                .unwrap_or(1)
                .max(0) as u64;
            let text = req.get("text").and_then(JsonValue::as_str).unwrap_or("");
            let changed_from = req
                .get("changedFromLine")
                .and_then(JsonValue::as_i64)
                .and_then(|n| if n >= 0 { Some(n as usize) } else { None });
            if req.get("reset").and_then(JsonValue::as_bool) == Some(true) {
                syntax.close_doc(doc_id);
            }
            let out = syntax.update_document(doc_id, version, text, changed_from);
            resp.insert("ok".to_owned(), JsonValue::Bool(true));
            resp.insert("result".to_owned(), out.to_json());
            true
        }
        "chromatic.syntaxClose" => {
            let doc_id = req.get("docId").and_then(JsonValue::as_str).unwrap_or("");
            if !doc_id.is_empty() {
                syntax.close_doc(doc_id);
            }
            resp.insert("ok".to_owned(), JsonValue::Bool(true));
            true
        }
        "chromatic.themeMigrate" => {
            let id = req.get("theme").and_then(JsonValue::as_str).unwrap_or("");
            let accent = req
                .get("accent")
                .and_then(JsonValue::as_str)
                .unwrap_or("#69BDB2");
            let migrated = if id.eq_ignore_ascii_case("custom") {
                "custom"
            } else {
                migrate_theme_id(id)
            };
            resp.insert("ok".to_owned(), JsonValue::Bool(true));
            resp.insert(
                "result".to_owned(),
                obj(vec![
                    ("theme", JsonValue::Str(migrated.to_owned())),
                    (
                        "accentInk",
                        JsonValue::Str(contrasting_ink(accent).to_owned()),
                    ),
                ]),
            );
            true
        }
        "chromatic.themeValidate" => {
            let raw = req.get("raw").and_then(JsonValue::as_str).unwrap_or("");
            match validate_custom_theme_json(raw) {
                Ok(res) => {
                    resp.insert("ok".to_owned(), JsonValue::Bool(true));
                    resp.insert("result".to_owned(), res);
                }
                Err(msg) => {
                    resp.insert("ok".to_owned(), JsonValue::Bool(false));
                    resp.insert("error".to_owned(), JsonValue::Str(msg));
                }
            }
            true
        }
        _ => false,
    }
}
