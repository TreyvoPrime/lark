pub use lark_smartbuild::json::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_nested_json_with_escapes() {
        let raw = r#"{"ok":true,"name":"Lark \"IDE\" \n v2","items":[1,2.5,null]}"#;
        let parsed = parse(raw).unwrap();
        assert_eq!(parsed.get("ok").and_then(JsonValue::as_bool), Some(true));
        let re = parsed.to_json_string();
        assert_eq!(parse(&re).unwrap(), parsed);
    }
}
