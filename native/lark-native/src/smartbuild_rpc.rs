//! JSON-RPC and CLI dispatchers for Lark SmartBuild inside `lark-native`.

use std::collections::BTreeMap;
use std::io::{self, Read};
use std::path::PathBuf;

use lark_smartbuild::json::{obj, parse, JsonValue};
use lark_smartbuild::model::BuildRequest;
use lark_smartbuild::{
    build_project, export_project, last_good_status, plan_symbols, verify_project,
};

fn parse_overlays(v: Option<&JsonValue>) -> BTreeMap<String, String> {
    let mut overlays = BTreeMap::new();
    if let Some(map) = v.and_then(JsonValue::as_obj) {
        for (k, val) in map {
            if let Some(s) = val.as_str() {
                overlays.insert(k.replace('\\', "/"), s.to_owned());
            }
        }
    }
    overlays
}

pub fn handle_serve_op(op: &str, req: &JsonValue, resp: &mut BTreeMap<String, JsonValue>) -> bool {
    match op {
        "smartbuild.build" => {
            match BuildRequest::from_json(req) {
                Ok(breq) => {
                    let res = build_project(&breq);
                    resp.insert("ok".to_owned(), JsonValue::Bool(true));
                    resp.insert("result".to_owned(), res.to_json());
                }
                Err(msg) => {
                    resp.insert("ok".to_owned(), JsonValue::Bool(false));
                    resp.insert("error".to_owned(), JsonValue::Str(msg));
                }
            }
            true
        }
        "smartbuild.verify" => {
            match BuildRequest::from_json(req) {
                Ok(breq) => {
                    let report = verify_project(&breq);
                    resp.insert("ok".to_owned(), JsonValue::Bool(true));
                    resp.insert("result".to_owned(), report.to_json());
                }
                Err(msg) => {
                    resp.insert("ok".to_owned(), JsonValue::Bool(false));
                    resp.insert("error".to_owned(), JsonValue::Str(msg));
                }
            }
            true
        }
        "smartbuild.plan" => {
            let root = req
                .get("projectDir")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            if root.is_empty() {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert(
                    "error".to_owned(),
                    JsonValue::Str("missing projectDir".to_owned()),
                );
            } else {
                let overlays = parse_overlays(req.get("overlays"));
                match plan_symbols(std::path::Path::new(root), &overlays) {
                    Ok(res) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(true));
                        resp.insert("result".to_owned(), res);
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(false));
                        resp.insert("error".to_owned(), JsonValue::Str(e));
                    }
                }
            }
            true
        }
        "smartbuild.export" => {
            let root = req
                .get("projectDir")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            if root.is_empty() {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert(
                    "error".to_owned(),
                    JsonValue::Str("missing projectDir".to_owned()),
                );
            } else {
                let dest = req
                    .get("destinationDir")
                    .and_then(JsonValue::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .map(PathBuf::from);
                let overlays = parse_overlays(req.get("overlays"));
                let verify = req
                    .get("verifyWithJavac")
                    .and_then(JsonValue::as_bool)
                    .unwrap_or(true);
                let preview = req
                    .get("previewOnly")
                    .and_then(JsonValue::as_bool)
                    .unwrap_or(false);
                match export_project(
                    std::path::Path::new(root),
                    dest.as_deref(),
                    &overlays,
                    verify,
                    preview,
                ) {
                    Ok(res) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(true));
                        resp.insert("result".to_owned(), res);
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(false));
                        resp.insert("error".to_owned(), JsonValue::Str(e));
                    }
                }
            }
            true
        }
        "smartbuild.lastGood" => {
            let root = req
                .get("projectDir")
                .and_then(JsonValue::as_str)
                .unwrap_or("");
            if root.is_empty() {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert(
                    "error".to_owned(),
                    JsonValue::Str("missing projectDir".to_owned()),
                );
            } else {
                resp.insert("ok".to_owned(), JsonValue::Bool(true));
                resp.insert(
                    "result".to_owned(),
                    last_good_status(std::path::Path::new(root)),
                );
            }
            true
        }
        _ => false,
    }
}

pub fn run_cli(action: &str) -> io::Result<()> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let req = parse(input.trim())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, format!("invalid JSON: {e}")))?;

    let op = match action {
        "build" => "smartbuild.build",
        "verify" => "smartbuild.verify",
        "plan" => "smartbuild.plan",
        "export" => "smartbuild.export",
        "last-good" => "smartbuild.lastGood",
        other => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("unknown smartbuild action '{other}'"),
            ));
        }
    };

    let mut resp = BTreeMap::new();
    handle_serve_op(op, &req, &mut resp);
    println!("{}", JsonValue::Obj(resp).to_json_string());
    let _ = obj;
    Ok(())
}
