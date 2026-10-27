//! Asset location overlays for immutable Markdown rule snapshots.
use crate::{Error, Object, Result};
use pulldown_cmark::{Event, Parser, Tag};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const FORMAT: &str = "workanything.ui-design-rule-assets.v1";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Locations {
    format: String,
    aliases: BTreeMap<String, String>,
}
fn invalid(message: &str) -> Error {
    Error(format!("규칙 첨부 위치: {message}"))
}
fn id(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn reference(value: &str) -> bool {
    if value.len() > 512 {
        return false;
    }
    if let Some(v) = value.strip_prefix("personal-asset:") {
        return v.len() == 36 && uuid::Uuid::parse_str(v).is_ok();
    }
    if let Some(v) = value.strip_prefix("/api/assets/") {
        return id(v);
    }
    if let Some(v) = value.strip_prefix("bundle:assets/") {
        return v.len() == 64 && v.bytes().all(|c| c.is_ascii_hexdigit());
    }
    let parts: Vec<_> = value.split('/').collect();
    parts.len() == 8
        && parts[0].is_empty()
        && parts[1] == "api"
        && parts[2] == "snapshots"
        && id(parts[3])
        && parts[4] == "versions"
        && !parts[5].is_empty()
        && parts[5].bytes().all(|c| c.is_ascii_digit())
        && parts[6] == "assets"
        && id(parts[7])
}
pub fn validate(value: Option<&Value>) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    let Some(format) = value.get("format").and_then(Value::as_str) else {
        return Err(invalid("format을 확인하세요"));
    };
    if format.is_empty() || format.len() > 128 || format.bytes().any(|b| b < 32 || b == 127) {
        return Err(invalid("format을 확인하세요"));
    }
    // Unknown versions remain readable and exportable as raw data.
    if format != FORMAT {
        return Ok(());
    }
    let locations: Locations = serde_json::from_value(value.clone())
        .map_err(|_| invalid("알 수 없는 필드 또는 aliases 형식 오류"))?;
    if locations.format != FORMAT || locations.aliases.len() > 256 {
        return Err(invalid("첨부는 최대 256개입니다"));
    }
    if locations
        .aliases
        .iter()
        .any(|(source, target)| !reference(source) || !reference(target))
    {
        return Err(invalid("원래 주소와 현재 저장 주소를 확인하세요"));
    }
    Ok(())
}
fn prepared(object: &Object) -> Result<BTreeMap<String, String>> {
    if object.kind != "ui-screen" {
        return Ok(BTreeMap::new());
    }
    let value = object.data.get("designRuleAssets");
    validate(value)?;
    let mut aliases = if let Some(value) = value {
        if value["format"] != FORMAT {
            return Err(invalid(
                "지원하지 않는 버전입니다. 원문을 보존하고 호환 버전에서 내보내세요",
            ));
        }
        serde_json::from_value::<Locations>(value.clone())
            .map_err(|_| invalid("aliases 형식 오류"))?
            .aliases
    } else {
        BTreeMap::new()
    };
    crate::ui_design_context::require_supported(object.data.get("designContext"))?;
    if let Some(rules) = object
        .data
        .get("designContext")
        .and_then(|v| v.get("rules"))
        .and_then(Value::as_object)
    {
        for rule in rules.values() {
            if let Some(text) = rule.get("text").and_then(Value::as_str) {
                for event in Parser::new(text) {
                    if let Event::Start(Tag::Image { dest_url, .. }) = event {
                        if reference(&dest_url) {
                            aliases
                                .entry(dest_url.to_string())
                                .or_insert_with(|| dest_url.to_string());
                        }
                    }
                }
            }
        }
    }
    if aliases.len() > 256 {
        return Err(invalid("첨부는 최대 256개입니다. 규칙을 나누어 내보내세요"));
    }
    Ok(aliases)
}
pub fn references(object: &Object) -> Result<BTreeSet<String>> {
    Ok(prepared(object)?.into_values().collect())
}
pub fn remap(object: &mut Object, lookup: impl Fn(&str) -> String) -> Result<()> {
    if object.kind != "ui-screen" {
        return Ok(());
    }
    let aliases = prepared(object)?;
    if aliases.is_empty() && object.data.get("designRuleAssets").is_none() {
        return Ok(());
    }
    let next = json!({"format":FORMAT,"aliases":aliases.into_iter().map(|(source,current)|(source,lookup(&current))).collect::<BTreeMap<_,_>>()});
    validate(Some(&next))?;
    object
        .data
        .as_object_mut()
        .ok_or_else(|| invalid("오브젝트 데이터 형식 오류"))?
        .insert("designRuleAssets".into(), next);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    #[test]
    fn frozen_rules_collect_real_images_and_remap_only_overlay_targets() {
        let source = "/api/assets/original";
        let text=format!("![historical]({source})\n\n![named][x]\n\n[x]: /api/assets/reference\n\n`![code](/api/assets/secret)`\n\n[link](/api/assets/not-image)");
        let mut object:Object=serde_json::from_value(json!({"id":"screen","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"designContext":{"format":"workanything.ui-design-context.v1","rules":{"deleted-source":{"sourceRevision":null,"sha256":format!("{:x}",Sha256::digest(text.as_bytes())),"text":text}}}}})).unwrap();
        let frozen = object.data["designContext"].clone();
        assert_eq!(
            references(&object).unwrap(),
            BTreeSet::from([source.into(), "/api/assets/reference".into()])
        );
        remap(&mut object, |v| {
            v.replace("/api/assets/", "/api/snapshots/snap/versions/1/assets/")
        })
        .unwrap();
        assert_eq!(object.data["designContext"], frozen);
        assert_eq!(
            object.data["designRuleAssets"]["aliases"][source],
            "/api/snapshots/snap/versions/1/assets/original"
        );
        let future =
            json!({"format":"workanything.ui-design-rule-assets.v2","opaque":{"do":"keep"}});
        assert!(validate(Some(&future)).is_ok());
        object.data["designRuleAssets"] = future.clone();
        assert!(references(&object).is_err());
        assert_eq!(object.data["designRuleAssets"], future);
        assert!(validate(Some(
            &json!({"format":FORMAT,"aliases":{"/api/assets/x":"https://private.invalid"}})
        ))
        .is_err());
    }
}
