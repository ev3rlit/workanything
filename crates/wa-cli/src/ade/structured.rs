//! A local model can emit data or a single reviewed literal replacement.
//! It never chooses a file, a document ID, a write grant or an action to execute.
use super::{Answer, Failure, Proposal, Result};
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(clap::Args, Default)]
pub struct Options {
    /// 작은 JSON Schema에 맞춘 데이터로 응답합니다. 채택 권한이 생기지 않습니다.
    #[arg(long, conflicts_with = "propose")]
    schema: Option<PathBuf>,
    /// 제안 권한이 있는 입력의 1부터 시작하는 순번입니다. 자동 적용하지 않습니다.
    #[arg(long, requires = "find")]
    propose: Option<usize>,
    /// 승인한 입력에서 한 번만 나타나는 원문입니다. 숫자는 숫자로만 교체합니다.
    #[arg(long, requires = "propose", allow_hyphen_values = true)]
    find: Option<String>,
}
struct Edit {
    number: usize,
    id: String,
    before: String,
    needle: String,
}
pub(super) struct Format {
    schema: Value,
    validator: jsonschema::Validator,
    edit: Option<Edit>,
}

// Closed shapes avoid remote references, recursive grammars and arbitrary regex.
// Bound expansion separately from byte size for small but deeply nested schemas.
fn bounded(schema: &Value, depth: u32) -> bool {
    let Some(fields) = schema.as_object() else {
        return false;
    };
    if depth > 8
        || fields.keys().any(|k| {
            !matches!(
                k.as_str(),
                "type"
                    | "properties"
                    | "additionalProperties"
                    | "required"
                    | "enum"
                    | "description"
                    | "minimum"
                    | "maximum"
                    | "minLength"
                    | "maxLength"
                    | "items"
                    | "minItems"
                    | "maxItems"
            )
        })
    {
        return false;
    }
    if let Some(options) = fields.get("enum") {
        if !options.as_array().is_some_and(|items| {
            !items.is_empty()
                && items.len() <= 64
                && items.iter().all(|i| !i.is_object() && !i.is_array())
        }) {
            return false;
        }
    }
    for (key, max) in [
        ("minItems", 64),
        ("maxItems", 64),
        ("minLength", 16384),
        ("maxLength", 16384),
    ] {
        if fields
            .get(key)
            .is_some_and(|v| v.as_u64().is_none_or(|x| x > max))
        {
            return false;
        }
    }
    // Also check any misplaced subschema keywords. Even if ignored by the validator,
    // they must not be passed on to a provider with different interpretation.
    let kind = schema["type"].as_str();
    if (kind != Some("object")
        && ["properties", "additionalProperties", "required"]
            .iter()
            .any(|k| fields.contains_key(*k)))
        || (kind != Some("array") && fields.contains_key("items"))
    {
        return false;
    }
    match kind {
        Some("object") => {
            let Some(properties) = schema["properties"].as_object() else {
                return false;
            };
            let Some(required) = schema["required"].as_array() else {
                return false;
            };
            schema["additionalProperties"] == false
                && properties.len() <= 48
                && required
                    .iter()
                    .all(|key| key.as_str().is_some_and(|k| properties.contains_key(k)))
                && properties.iter().all(|(name, child)| {
                    !name.is_empty() && name.len() <= 128 && bounded(child, depth + 1)
                })
        }
        Some("array") => bounded(&schema["items"], depth + 1),
        Some("boolean" | "number" | "integer" | "string" | "null") => true,
        _ => false,
    }
}

impl Options {
    pub(super) fn prepare(&self, v: &Value) -> Result<Option<Format>> {
        let (schema, edit) = match (&self.schema, self.propose, &self.find) {
            (None, None, None) => return Ok(None),
            (Some(file), None, None) => (crate::read_json(file)?, None),
            (None, Some(number), Some(needle)) => {
                let denied =
                    || Failure::input("같은 캔버스에서 제안을 허용한 입력 순번을 확인하세요");
                let target = v["inputs"]
                    .as_array()
                    .and_then(|inputs| inputs.get(number.checked_sub(1)?))
                    .ok_or_else(denied)?;
                if target["write"] != true
                    || target["canvas"] != v["canvas"]
                    || !matches!(
                        target["kind"].as_str(),
                        Some(
                            "code" | "markdown" | "text" | "sticky" | "mermaid" | "json" | "table"
                        )
                    )
                {
                    return Err(denied());
                }
                let before = target["text"].as_str().ok_or_else(denied)?;
                let invalid = || {
                    Failure::input(
                        "교체할 원문은 입력에서 정확히 한 번 나타나야 합니다 (1~4096바이트)",
                    )
                };
                let first = needle.chars().next().ok_or_else(invalid)?;
                if needle.len() > 4096 || needle.trim().is_empty() {
                    return Err(invalid());
                }
                let start = before.find(needle).ok_or_else(invalid)?;
                if before[start + first.len_utf8()..].contains(needle) {
                    return Err(invalid());
                }
                let replacement = if needle.parse::<serde_json::Number>().is_ok() {
                    json!({"type":"number"})
                } else {
                    json!({"type":"string","maxLength":16384})
                };
                let schema = json!({"type":"object","properties":{"replacement":replacement,"reason":{"type":"string","minLength":1,"maxLength":2048}},"required":["replacement","reason"],"additionalProperties":false});
                (
                    schema,
                    Some(Edit {
                        number,
                        id: target["id"].as_str().ok_or_else(denied)?.into(),
                        before: before.into(),
                        needle: needle.clone(),
                    }),
                )
            }
            _ => {
                return Err(Failure::input(
                    "--schema 또는 --propose와 --find를 함께 지정하세요",
                ))
            }
        };
        Format::new(schema, edit).map(Some)
    }
}
impl Format {
    fn new(schema: Value, edit: Option<Edit>) -> Result<Self> {
        if schema.to_string().len() > 32768 || !bounded(&schema, 0) {
            return Err(Failure::input(
                "참조·패턴 없는 닫힌 JSON Schema(32 KiB, 깊이 8)만 지원합니다",
            ));
        }
        let validator = jsonschema::draft202012::options()
            .with_pattern_options(jsonschema::PatternOptions::regex())
            .build(&schema)
            .map_err(|_| Failure::input("JSON Schema의 자료형과 제약을 확인하세요"))?;
        Ok(Self {
            schema,
            validator,
            edit,
        })
    }
    pub(super) fn response_format(&self) -> Value {
        json!({"type":"json_schema","json_schema":{"name":"ade","strict":true,"schema":self.schema}})
    }
    pub(super) fn instructions(&self) -> String {
        let mut message = String::new();
        if let Some(edit) = &self.edit {
            message.push_str(&format!("Propose one substitution in source document {}. Return only the new literal replacing {} as replacement and a short reason.\n",edit.number,json!(edit.needle)));
        }
        message.push_str(&format!(
            "Return one JSON value matching this schema. No markdown.\n{}",
            self.schema
        ));
        message
    }
    pub(super) fn review(&self, text: &str, stopped: bool) -> Answer {
        let failed = |message: &str| Answer {
            text: format!("{message}\n\n{text}"),
            cost: None,
            status: Some("failed".into()),
            changes: vec![],
        };
        if !stopped {
            return failed("응답이 끝나기 전에 중단되었습니다.");
        }
        let Ok(data) = serde_json::from_str::<Value>(text) else {
            return failed("JSON 형식이 맞지 않습니다.");
        };
        if !self.validator.is_valid(&data) {
            return failed("응답이 요청한 데이터 형식과 일치하지 않습니다.");
        }
        let mut result = Answer {
            text: data.to_string(),
            cost: None,
            status: Some("complete".into()),
            changes: vec![],
        };
        if let Some(edit) = &self.edit {
            let result_text = match &data["replacement"] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return failed("교체할 값을 확인하세요."),
            };
            let reason = data["reason"].as_str().unwrap_or_default().trim();
            if reason.is_empty() || result_text == edit.needle {
                return failed("변경 내용이나 이유가 없습니다.");
            }
            result.text = reason.into();
            result.changes.push(Proposal {
                id: edit.id.clone(),
                text: edit.before.replacen(&edit.needle, &result_text, 1),
            });
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn opt(needle: &str) -> Options {
        Options {
            propose: Some(1),
            find: Some(needle.into()),
            ..Options::default()
        }
    }
    fn source() -> Value {
        json!({"canvas":"c","inputs":[{"canvas":"c","id":"private-id","write":true,"kind":"code","text":"const scale=1.7; // 봄봄봄"}]})
    }
    #[test]
    fn gate_one_literal_by_scope_kind_and_grant() {
        for (key, bad) in [
            ("write", json!(false)),
            ("canvas", json!("elsewhere")),
            ("kind", json!("ide-file")),
        ] {
            let mut v = source();
            v["inputs"][0][key] = bad;
            assert!(opt("1.7").prepare(&v).is_err());
        }
        for needle in ["", " ", "봄봄", "absent"] {
            assert!(opt(needle).prepare(&source()).is_err());
        }
        for i in [0, 2, usize::MAX] {
            let mut options = opt("1.7");
            options.propose = Some(i);
            assert!(options.prepare(&source()).is_err());
        }
    }

    #[test]
    fn only_complete_typed_changes_can_be_reviewed() {
        let f = opt("1.7").prepare(&source()).unwrap().unwrap();
        assert!(!f.instructions().contains("private-id"));
        let text = r#"{"replacement":2.2,"reason":"Adjust scale"}"#;
        let a = f.review(text, true);
        assert_eq!(a.changes[0].id, "private-id");
        assert_eq!(a.changes[0].text, "const scale=2.2; // 봄봄봄");
        assert!(f.review(text, false).changes.is_empty());
        for input in [
            "oops",
            r#"{"replacement":"3","reason":"string"}"#,
            r#"{"replacement":2,"reason":" "}"#,
            r#"{"replacement":1.7,"reason":"no change"}"#,
            r#"{"replacement":2,"reason":"ok","id":"other"}"#,
        ] {
            let a = f.review(input, true);
            assert!(a.changes.is_empty());
            assert_eq!(a.status.as_deref(), Some("failed"));
            assert!(a.text.contains(input));
        }
        let f = opt("봄봄봄").prepare(&source()).unwrap().unwrap();
        assert_eq!(
            f.review(r#"{"replacement":"여름","reason":"changed"}"#, true)
                .changes[0]
                .text,
            "const scale=1.7; // 여름"
        );
    }
    #[test]
    fn closed_data_schemas_have_no_remote_loaders() {
        let mut schema = json!({"type":"array","minItems":1,"maxItems":2,"items":{"type":"integer","minimum":10}});
        let f = Format::new(schema.clone(), None).unwrap();
        assert_eq!(f.review("[1]", true).status.as_deref(), Some("failed"));
        assert_eq!(f.review("[10, 12]", true).text, "[10,12]");
        assert_eq!(
            f.review("[10,11,12]", true).status.as_deref(),
            Some("failed")
        );
        schema["items"]["$ref"] = json!("https://invalid.test/model");
        assert!(Format::new(schema, None).is_err());
        assert!(Format::new(json!({"type":"string","pattern":".*"}), None).is_err());
        assert!(Format::new(json!({"type":"object","properties":{},"required":[]}), None).is_err());
        assert!(Format::new(
            json!({"type":"integer","items":{"$ref":"file:///data"}}),
            None
        )
        .is_err());
    }
}
