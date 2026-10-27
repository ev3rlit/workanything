//! Non-executable lineage for Markdown-authored design tokens and derived UI boards.
use crate::{Error, Object, Result};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const FORMAT: &str = "workanything.design-foundation.v1";
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DesignFoundationV1 {
    pub format: String,
    pub role: String,
    pub source_id: String,
    pub source_hash: String,
    pub applied: BTreeMap<String, AppliedToken>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub render_hash: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppliedToken {
    pub token: String,
    pub value: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FoundationChange {
    pub before: Value,
    pub after: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceGuard {
    pub id: String,
    pub sha256: String,
}
fn invalid(message: &str) -> Error {
    Error(format!("디자인 토대: {message}"))
}
fn id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !["__proto__", "prototype", "constructor"].contains(&value)
        && !value.bytes().any(|b| b < 32 || b == 127)
}
fn hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn group(property: &str) -> Option<&str> {
    Some(match property {
        "color" | "backgroundColor" | "borderColor" => "color",
        "fontFamily" | "fontSize" | "fontWeight" | "lineHeight" | "borderWidth" | "shadow" => {
            property
        }
        "radius" | "borderRadius" => "radius",
        "gap" | "rowGap" | "columnGap" | "padding" | "paddingTop" | "paddingRight"
        | "paddingBottom" | "paddingLeft" | "marginTop" | "marginBottom" | "top" | "bottom" => {
            "space"
        }
        "width" | "height" | "minWidth" | "maxWidth" | "minHeight" | "maxHeight" | "flexBasis"
        | "flexGrow" | "flexShrink" | "columns" | "columnSpan" | "letterSpacing"
        | "aspectRatio" | "zIndex" => "number",
        _ => return None,
    })
}
fn pointer(path: &str) -> Option<Vec<String>> {
    if !path.starts_with('/') || path.len() > 2048 {
        return None;
    }
    let mut parts = Vec::new();
    for raw in path[1..].split('/') {
        let mut chars = raw.chars();
        let mut value = String::new();
        while let Some(c) = chars.next() {
            value.push(if c == '~' {
                match chars.next()? {
                    '0' => '~',
                    '1' => '/',
                    _ => return None,
                }
            } else {
                c
            });
        }
        if !id(&value) {
            return None;
        }
        parts.push(value);
    }
    Some(parts)
}
fn valid_applied(path: &str, applied: &AppliedToken) -> bool {
    let Some((token_group, token_name)) = applied.token.split_once('.') else {
        return false;
    };
    if token_group == "number" && !applied.value.is_number() {
        return false;
    }
    if ![
        "color",
        "fontFamily",
        "fontSize",
        "fontWeight",
        "lineHeight",
        "space",
        "radius",
        "borderWidth",
        "shadow",
        "number",
    ]
    .contains(&token_group)
        || token_name.is_empty()
        || token_name.len() > 32
        || !token_name.as_bytes()[0].is_ascii_lowercase()
        || !token_name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || !(applied.value.is_string() || applied.value.as_f64().is_some_and(f64::is_finite))
    {
        return false;
    }
    let Some(parts) = pointer(path) else {
        return false;
    };
    let p: Vec<&str> = parts.iter().map(String::as_str).collect();
    if p.first() == Some(&"ui")
        && p.get(2).is_none_or(|id| {
            !id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
                || !id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
        })
    {
        return false;
    }
    match p.as_slice() {
        ["design", "colors", name] => {
            token_group == "color"
                && crate::progressive_ui::valid_design(&json!({"colors":{*name:applied.value}}))
        }
        ["design", property] => {
            group(property) == Some(token_group)
                && crate::progressive_ui::valid_design(&json!({*property:applied.value}))
        }
        ["ui", "elements", _, "props", "style", property] => {
            group(property) == Some(token_group)
                && crate::progressive_ui::valid_style(&json!({*property:applied.value}))
        }
        ["ui", "elements", _, "props", property @ ("gap" | "padding" | "columns")] => {
            group(property) == Some(token_group)
                && applied.value.as_f64().is_some_and(|v| {
                    if *property == "columns" {
                        v.fract() == 0.0 && (1.0..=12.0).contains(&v)
                    } else {
                        (0.0..=96.0).contains(&v)
                    }
                })
        }
        _ => false,
    }
}
pub fn validate(value: Option<&Value>) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    let format = value
        .as_object()
        .and_then(|v| v.get("format"))
        .and_then(Value::as_str)
        .filter(|v| id(v))
        .ok_or_else(|| invalid("format을 확인하세요"))?;
    if serde_json::to_vec(value).map_or(true, |bytes| bytes.len() > 1_000_000) {
        return Err(invalid("데이터 한도를 넘었습니다"));
    }
    if format != FORMAT {
        return Ok(());
    }
    let metadata: DesignFoundationV1 = serde_json::from_value(value.clone())
        .map_err(|_| invalid("알 수 없는 필드 또는 메타데이터 형식 오류"))?;
    if !["board", "mockup"].contains(&metadata.role.as_str())
        || !id(&metadata.source_id)
        || !hash(&metadata.source_hash)
        || metadata
            .render_hash
            .as_ref()
            .is_some_and(|h| metadata.role != "board" || !hash(h))
        || metadata.applied.len() > 5000
        || metadata
            .applied
            .iter()
            .any(|(path, token)| !valid_applied(path, token))
    {
        return Err(invalid("역할·출처·hash·적용 토큰 경로를 확인하세요"));
    }
    Ok(())
}
pub fn require_supported(value: Option<&Value>) -> Result<()> {
    validate(value)?;
    if value.is_some_and(|v| v["format"] != FORMAT) {
        return Err(invalid("지원하지 않는 버전입니다. 원문을 보존하세요"));
    }
    Ok(())
}
pub(crate) fn optional_change<'de, D: Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<FoundationChange>, D::Error> {
    FoundationChange::deserialize(d).map(Some)
}
pub(crate) fn optional_source_guard<'de, D: Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<SourceGuard>, D::Error> {
    SourceGuard::deserialize(d).map(Some)
}
pub fn verify_source(source: &Object, guard: &SourceGuard) -> Result<()> {
    if !id(&guard.id)
        || !hash(&guard.sha256)
        || source.id != guard.id
        || !matches!(source.kind.as_str(), "markdown" | "design-system")
        || format!("{:x}", Sha256::digest(source.text.as_bytes())) != guard.sha256
    {
        return Err(invalid(
            "디자인 원문이 변경되거나 삭제되었습니다. 다시 검토하세요",
        ));
    }
    Ok(())
}
pub fn check_change(
    object: &Object,
    change: Option<&FoundationChange>,
    guard: Option<&SourceGuard>,
) -> Result<()> {
    let Some(change) = change else {
        return Ok(());
    };
    if object.kind != "ui-screen" {
        return Err(invalid("UI 화면에만 적용할 수 있습니다"));
    }
    for marker in [&change.before, &change.after] {
        if !marker.is_null() {
            require_supported(Some(marker))?;
        }
    }
    if object.data.get("designFoundation").unwrap_or(&Value::Null) != &change.before {
        return Err(invalid("적용 기준 메타데이터가 바뀌었습니다"));
    }
    if !change.after.is_null() {
        let guard = guard.ok_or_else(|| invalid("원문 sourceGuard가 필요합니다"))?;
        if change.after["sourceId"] != guard.id || change.after["sourceHash"] != guard.sha256 {
            return Err(invalid("적용 출처와 원문 guard가 다릅니다"));
        }
    }
    Ok(())
}
pub fn apply_marker(data: &mut Value, change: Option<&FoundationChange>) {
    if let Some(change) = change {
        if change.after.is_null() {
            data.as_object_mut().unwrap().remove("designFoundation");
        } else {
            data["designFoundation"] = change.after.clone();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn metadata(source: &Object) -> Value {
        json!({"format":FORMAT,"role":"mockup","sourceId":source.id,"sourceHash":format!("{:x}",Sha256::digest(source.text.as_bytes())),"applied":{"/ui/elements/title/props/style/fontSize":{"token":"fontSize.body","value":20}}})
    }
    fn source() -> Object {
        serde_json::from_value(json!({"id":"source","kind":"design-system","x":0,"y":0,"width":400,"height":300,"text":"---\nname: 디자인 시스템\ntokens:\n  fontSize:\n    body: 20\n---\r\n# 스타일 의도\n"})).unwrap()
    }
    #[test]
    fn source_guard_accepts_design_system_and_markdown_with_exact_text() {
        let mut source = source();
        let guard = SourceGuard {
            id: source.id.clone(),
            sha256: format!("{:x}", Sha256::digest(source.text.as_bytes())),
        };
        assert!(crate::is_builtin_kind("design-system"));
        verify_source(&source, &guard).unwrap();
        source.kind = "markdown".into();
        verify_source(&source, &guard).unwrap();
        source.kind = "code".into();
        assert!(verify_source(&source, &guard).is_err());
        source.kind = "design-system".into();
        source.text.push_str("\n다른 사용자의 변경");
        assert!(verify_source(&source, &guard).is_err());
    }
    #[test]
    fn foundation_metadata_is_bounded_non_executable_and_preserves_future_versions() {
        let marker = metadata(&source());
        validate(Some(&marker)).unwrap();
        for (path, value) in [
            (
                "/applied",
                json!({"/ui/elements/title/props/onClick":{"token":"number.bad","value":1}}),
            ),
            ("/sourceHash", json!("bad")),
            ("/renderHash", json!("a".repeat(64))),
            ("/extra", json!(true)),
        ] {
            let mut bad = marker.clone();
            if path == "/extra" {
                bad["extra"] = value;
            } else if path == "/renderHash" {
                bad["renderHash"] = value;
            } else {
                *bad.pointer_mut(path)
                    .unwrap_or_else(|| panic!("test path {path}")) = value;
            }
            assert!(validate(Some(&bad)).is_err(), "{path}");
        }
        let future = json!({"format":"workanything.design-foundation.v2","opaque":{"sourceId":"literal","code":"not interpreted"}});
        validate(Some(&future)).unwrap();
        assert!(require_supported(Some(&future)).is_err());
        assert_eq!(future["opaque"]["sourceId"], "literal");
    }
    #[test]
    fn foundation_ui_apply_checks_current_source_and_marker_before_atomic_ui_context_update() {
        let source = source();
        let screen: Object = serde_json::from_value(json!({"id":"screen","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"peer":"keep","progressiveUi":{"format":"workanything.progressive-ui.v1","screenId":"screen","catalog":{"id":"wa.shadcn.mockup","version":"1.1.0"},"theme":"light","ui":{"root":"title","elements":{"title":{"type":"Text","props":{"text":"제목","style":{"fontSize":18}},"childOrder":{}}}},"interactions":{}}}})).unwrap();
        let before = crate::progressive_ui::external_screen(&screen).unwrap();
        let mut after = before.clone();
        after["ui"]["elements"]["title"]["props"]["style"]["fontSize"] = json!(20);
        let proposal = crate::create_ui_scoped_change(
            &before,
            &after,
            crate::UiScopedCreateOptions {
                request_id: "foundation".into(),
                object_id: screen.id.clone(),
                scope: crate::UiChangeScope::Style,
                element_ids: vec!["title".into()],
            },
        )
        .unwrap();
        assert!(proposal.violations.is_empty());
        let command = |operations| crate::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "foundation".into(),
            expected_revision: None,
            operations,
        };
        let (bytes, _, _) = crate::command(
            &[],
            &command(vec![
                crate::Operation::Create {
                    object: screen.clone(),
                },
                crate::Operation::Create {
                    object: source.clone(),
                },
            ]),
        )
        .unwrap();
        let marker = metadata(&source);
        let wire = json!({"type":"uiApply","id":"screen","change":proposal.change,"designContext":{"before":null,"after":{"format":"workanything.ui-design-context.v1","rules":{}}},"foundation":{"before":null,"after":marker},"sourceGuard":{"id":source.id,"sha256":marker["sourceHash"]}});
        let mut wrong = wire.clone();
        wrong["sourceGuard"]["sha256"] = json!("0".repeat(64));
        assert!(crate::command(
            &bytes,
            &command(vec![serde_json::from_value(wrong).unwrap()])
        )
        .is_err());
        let (saved, _, objects) = crate::command(
            &bytes,
            &command(vec![serde_json::from_value(wire.clone()).unwrap()]),
        )
        .unwrap();
        let result = objects.iter().find(|o| o.id == screen.id).unwrap();
        assert_eq!(
            result.data["progressiveUi"]["ui"]["elements"]["title"]["props"]["style"]["fontSize"],
            20
        );
        assert_eq!(result.data["designFoundation"], marker);
        assert_eq!(result.data["designContext"]["rules"], json!({}));
        assert_eq!(result.data["peer"], "keep");
        assert!(crate::command(
            &saved,
            &command(vec![serde_json::from_value(wire.clone()).unwrap()])
        )
        .unwrap_err()
        .to_string()
        .contains("기준 메타데이터"));
        let mut null = wire;
        null["foundation"] = Value::Null;
        assert!(serde_json::from_value::<crate::Operation>(null).is_err());
    }
}
