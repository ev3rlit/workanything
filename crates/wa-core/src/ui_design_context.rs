//! Versioned, non-executable rule snapshots. Markdown objects remain the authoring source.
use crate::{Error, Object, Result};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const FORMAT: &str = "workanything.ui-design-context.v1";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Context {
    format: String,
    rules: BTreeMap<String, Rule>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Rule {
    source_revision: Value,
    sha256: String,
    text: String,
}
fn invalid(message: &str) -> Error {
    Error(format!("디자인 규칙 참조: {message}"))
}
fn no_controls(value: &str) -> bool {
    !value.bytes().any(|byte| byte < 32 || byte == 127)
}
fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !["__proto__", "prototype", "constructor"].contains(&value)
        && no_controls(value)
}
pub fn validate(object: &Object) -> Result<()> {
    if object.kind != "ui-screen" {
        return Ok(());
    }
    if let Some(value) = object.data.get("designContext") {
        validate_value(value)?;
    }
    crate::ui_design_assets::validate(object.data.get("designRuleAssets"))
}
pub(crate) fn require_supported(value: Option<&Value>) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    validate_value(value)?;
    if value["format"] != FORMAT {
        return Err(invalid(
            "지원하지 않는 버전의 원문을 보존하고 호환 버전을 검토하세요",
        ));
    }
    Ok(())
}
fn validate_value(value: &Value) -> Result<()> {
    let Some(format) = value
        .as_object()
        .and_then(|map| map.get("format"))
        .and_then(Value::as_str)
    else {
        return Err(invalid("format을 확인하세요. 원문은 보존했습니다"));
    };
    if format.is_empty() || format.len() > 128 || !no_controls(format) {
        return Err(invalid("format을 확인하세요. 원문은 보존했습니다"));
    }
    if serde_json::to_vec(value).map_or(true, |bytes| bytes.len() > 1_000_000) {
        return Err(invalid("오브젝트 데이터 한도를 넘었습니다"));
    }
    // Unsupported versions remain literal storage/backup/export data. No rules are interpreted.
    if format != FORMAT {
        return Ok(());
    }
    let context: Context = serde_json::from_value(value.clone())
        .map_err(|_| invalid("알 수 없는 필드 또는 snapshot 형식 오류"))?;
    if context.format != FORMAT || context.rules.len() > 8 {
        return Err(invalid("규칙은 최대 8개입니다"));
    }
    let mut total = 0;
    for (id, rule) in context.rules {
        if !valid_id(&id) {
            return Err(invalid("문서 ID를 확인하세요"));
        }
        if !rule.source_revision.is_null()
            && !rule.source_revision.as_str().is_some_and(|revision| {
                !revision.is_empty() && revision.len() <= 1024 && no_controls(revision)
            })
        {
            return Err(invalid(
                "revision은 null 또는 1024바이트 이내의 비어 있지 않은 문자열이어야 합니다",
            ));
        }
        let size = rule.text.len();
        total += size;
        if size > 65_536 {
            return Err(invalid("문서당 65536바이트 이내여야 합니다"));
        }
        let hash = format!("{:x}", Sha256::digest(rule.text.as_bytes()));
        if rule.sha256 != hash {
            return Err(invalid("원문과 SHA-256이 일치하지 않습니다"));
        }
    }
    if total > 262_144 {
        return Err(invalid("원문 합계는 262144바이트 이내여야 합니다"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object(text: &str) -> Object {
        serde_json::from_value(json!({"id":"screen","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"progressiveUi":{"format":"workanything.progressive-ui.v1","screenId":"screen","catalog":{"id":"wa.shadcn.mockup","version":"1.1.0"},"theme":"light","ui":{"root":"root","elements":{"root":{"type":"Text","props":{"text":"화면"},"childOrder":{}}}},"interactions":{}},"designContext":{"format":FORMAT,"rules":{"문서-id":{"sourceRevision":null,"sha256":format!("{:x}",Sha256::digest(text.as_bytes())),"text":text}}}}})).unwrap()
    }
    #[test]
    fn accepts_exact_utf8_hash_and_keeps_historical_missing_markdown_source() {
        let original = object("\u{feff}# 한글 규칙\r\n원문 공백을 유지합니다.\r\n");
        assert!(validate(&original).is_ok());
        let command = crate::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "rules-create".into(),
            expected_revision: None,
            operations: vec![crate::Operation::Create {
                object: original.clone(),
            }],
        };
        let (bytes, _, _) = crate::command(&[], &command).unwrap();
        let loaded = crate::objects(&crate::load(&bytes).unwrap()).unwrap();
        assert_eq!(
            loaded[0].data["designContext"],
            original.data["designContext"]
        );
        assert_eq!(
            loaded[0].data["progressiveUi"],
            original.data["progressiveUi"]
        );
    }
    #[test]
    fn rejects_known_unknown_fields_hash_null_and_revision_errors() {
        let original = object("원문");
        for (pointer, value) in [
            ("/designContext/extra", json!(true)),
            ("/designContext/rules/문서-id/extra", json!("private")),
            ("/designContext/rules/문서-id/sha256", json!("0".repeat(64))),
            ("/designContext/rules/문서-id/sourceRevision", json!("")),
            (
                "/designContext/rules/문서-id/sourceRevision",
                json!("가".repeat(342)),
            ),
            ("/designContext", Value::Null),
        ] {
            let mut invalid_object = original.clone();
            if pointer.ends_with("/extra") {
                let parent = pointer.strip_suffix("/extra").unwrap();
                invalid_object.data.pointer_mut(parent).unwrap()["extra"] = value;
            } else {
                *invalid_object.data.pointer_mut(pointer).unwrap() = value;
            }
            assert!(validate(&invalid_object).is_err(), "{pointer}");
            assert!(crate::validate_objects(&[invalid_object]).is_err());
        }
        let mut missing_revision = original.clone();
        missing_revision.data["designContext"]["rules"]["문서-id"]
            .as_object_mut()
            .unwrap()
            .remove("sourceRevision");
        assert!(validate(&missing_revision).is_err());
    }
    #[test]
    fn enforces_count_per_rule_total_bytes_and_ids() {
        assert!(validate(&object(&"가".repeat(21_846))).is_err());
        let mut object = object("a");
        let rule = object.data["designContext"]["rules"]["문서-id"].clone();
        object.data["designContext"]["rules"] = json!({"__proto__":rule});
        assert!(validate(&object).is_err());
        object.data["designContext"]["rules"] = Value::Object(
            (0..9)
                .map(|i| (format!("rule-{i}"), rule.clone()))
                .collect(),
        );
        assert!(validate(&object).is_err());
        let text = "a".repeat(65_536);
        let rule = json!({"sourceRevision":"rev","text":text,"sha256":format!("{:x}",Sha256::digest(text.as_bytes()))});
        object.data["designContext"]["rules"] = Value::Object(
            (0..5)
                .map(|i| (format!("rule-{i}"), rule.clone()))
                .collect(),
        );
        assert!(validate(&object).is_err());
    }
    #[test]
    fn preserves_unknown_versions_opaquely_and_cannot_bypass_known_checks_with_unknown_catalog() {
        let mut original = object("기준");
        original.data["designContext"] = json!({"format":"workanything.ui-design-context.v2","rules":{"future":{"objectId":"literal","opaque":[1,2,3]}},"future":"preserve"});
        let before = original.data.clone();
        assert!(crate::validate_objects(&[original.clone()]).is_ok());
        let command = crate::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "opaque-create".into(),
            expected_revision: None,
            operations: vec![crate::Operation::Create { object: original }],
        };
        let (bytes, _, _) = crate::command(&[], &command).unwrap();
        assert_eq!(
            crate::objects(&crate::load(&bytes).unwrap()).unwrap()[0].data,
            crate::canonical_shared_data(&before)
        );
        let mut invalid_object = object("기준");
        invalid_object.data["progressiveUi"]["catalog"]["version"] = json!("future");
        invalid_object.data["designContext"]["rules"]["문서-id"]["sha256"] = json!("wrong");
        assert!(crate::validate_objects(&[invalid_object]).is_err());
    }
}
