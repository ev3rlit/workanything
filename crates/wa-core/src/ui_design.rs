//! Free HTML primitives and Tailwind source; never executable author JavaScript.
use crate::{Error, Object, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub const FORMAT: &str = "workanything.ui-design.v1";
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Design {
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elements: Option<BTreeMap<String, Element>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_id: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub overrides: BTreeMap<String, Element>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub initial_state: BTreeMap<String, Value>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub assets: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub css: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Element {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub class_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attrs: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Condition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bind: Option<Binding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on: Option<BTreeMap<String, Vec<Action>>>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Condition {
    pub key: String,
    pub equals: Option<Value>,
    pub contains: Option<String>,
    pub empty: Option<bool>,
    pub search: Option<String>,
    pub not: Option<bool>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    pub value: Option<String>,
    pub text: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Action {
    #[serde(rename = "type")]
    pub kind: String,
    pub target: Option<String>,
    pub key: Option<String>,
    pub value: Option<Value>,
    pub required: Option<Vec<String>>,
    pub error_key: Option<String>,
}
fn invalid(message: &str) -> Error {
    Error(format!("UI 시안: {message}"))
}
fn id(value: &str) -> bool {
    !value.is_empty()
        && !["__proto__", "constructor", "prototype"].contains(&value)
        && value.len() <= 128
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
fn mock_value(value: &Value) -> bool {
    value.is_string()
        || value.is_boolean()
        || value.is_number()
        || value
            .as_array()
            .is_some_and(|items| items.len() <= 4000 && items.iter().all(Value::is_string))
}
pub fn read(object: &Object) -> Result<Design> {
    if object.kind != "ui-design" {
        return Err(invalid("대상은 UI 시안이어야 합니다"));
    }
    serde_json::from_value(object.data["uiDesign"].clone())
        .map_err(|_| invalid("필드·형식·버전을 확인하세요"))
}
pub fn validate(object: &Object) -> Result<()> {
    if object.kind != "ui-design" {
        return Ok(());
    }
    let design = read(object)?;
    if design.format != FORMAT {
        return Err(invalid("지원하지 않는 버전"));
    }
    fn raw_resource(value: &str) -> bool {
        [
            "personal-asset:",
            "/api/assets/",
            "/api/snapshots/",
            "bundle:",
        ]
        .iter()
        .any(|prefix| value.contains(prefix))
    }
    if design.css.as_deref().is_some_and(raw_resource) {
        return Err(invalid(
            "CSS 자산은 assets에 선언하고 url(asset:이름)으로 참조하세요",
        ));
    }
    if design
        .base_id
        .as_deref()
        .is_some_and(|value| !id(value) || value == object.id)
    {
        return Err(invalid("공통 화면 참조 오류"));
    }
    if design.base_id.is_some() && (design.root.is_some() || design.elements.is_some()) {
        return Err(invalid("변형은 공통 화면 참조와 예외만 저장합니다"));
    }
    if design.initial_state.len() > 4000
        || design.initial_state.keys().any(|key| !id(key))
        || design.assets.keys().any(|key| !id(key))
        || design
            .initial_state
            .values()
            .any(|value| !mock_value(value))
    {
        return Err(invalid("모의 상태는 문자열·숫자·불리언·문자열 목록입니다"));
    }
    let empty = BTreeMap::new();
    let elements = design.elements.as_ref().unwrap_or(&empty);
    if elements.len() > 4000 || design.overrides.len() > 4000 {
        return Err(invalid("화면당 요소는 4000개까지입니다"));
    }
    let tags: HashSet<_> = "div span main header footer nav section article aside h1 h2 h3 h4 h5 h6 p a button label input textarea select option form fieldset legend ul ol li dl dt dd img figure figcaption picture source video audio strong em b i small blockquote pre code hr br details summary table thead tbody tr th td caption progress meter svg g path rect circle ellipse line polyline polygon text defs linearGradient radialGradient stop clipPath use".split_whitespace().collect();
    for (key, element) in elements.iter().chain(&design.overrides) {
        if element.when.as_ref().is_some_and(|condition| {
            !id(&condition.key)
                || condition
                    .equals
                    .as_ref()
                    .is_some_and(|value| !mock_value(value))
        }) || element.bind.as_ref().is_some_and(|binding| {
            [&binding.value, &binding.text]
                .into_iter()
                .flatten()
                .any(|value| !id(value))
        }) {
            return Err(invalid("모의 상태의 조건·입력 키를 확인하세요"));
        }
        if element.class_name.as_deref().is_some_and(raw_resource)
            || element
                .style
                .as_ref()
                .is_some_and(|style| style.values().any(|value| raw_resource(value)))
        {
            return Err(invalid(
                "스타일 자산은 assets에 선언하고 url(asset:이름)으로 참조하세요",
            ));
        }
        if !id(key)
            || element
                .tag
                .as_deref()
                .is_some_and(|tag| !tags.contains(tag))
            || (elements.contains_key(key) && element.tag.is_none())
        {
            return Err(invalid("요소 ID 또는 HTML/SVG 태그 오류"));
        }
        if let Some(events) = &element.on {
            for (event, actions) in events {
                if !["click", "input", "change", "submit"].contains(&event.as_str())
                    || actions.len() > 32
                {
                    return Err(invalid("지원하지 않는 이벤트 또는 액션 한도 초과"));
                }
                for action in actions {
                    if ![
                        "navigate", "back", "reset", "set", "toggle", "add", "remove", "validate",
                    ]
                    .contains(&action.kind.as_str())
                        || action
                            .value
                            .as_ref()
                            .is_some_and(|value| !mock_value(value))
                    {
                        return Err(invalid("지원하지 않는 모의 액션"));
                    }
                    if action.kind == "navigate" && !action.target.as_deref().is_some_and(id) {
                        return Err(invalid("화면 이동 대상이 필요합니다"));
                    }
                    if ["set", "toggle", "add", "remove"].contains(&action.kind.as_str())
                        && !action.key.as_deref().is_some_and(id)
                    {
                        return Err(invalid("모의 상태 키가 필요합니다"));
                    }
                }
            }
        }
    }
    if design.base_id.is_none() {
        fn walk(
            key: &str,
            elements: &BTreeMap<String, Element>,
            seen: &mut HashSet<String>,
            depth: usize,
        ) -> Result<()> {
            if depth > 64 || !seen.insert(key.to_owned()) {
                return Err(invalid("순환·중복 부모 또는 64단계 깊이 초과"));
            }
            let element = elements
                .get(key)
                .ok_or_else(|| invalid("자식 요소가 없습니다"))?;
            for child in element.children.as_deref().unwrap_or(&[]) {
                walk(child, elements, seen, depth + 1)?;
            }
            Ok(())
        }
        let mut seen = HashSet::new();
        walk(
            design
                .root
                .as_deref()
                .ok_or_else(|| invalid("시작 요소가 없습니다"))?,
            elements,
            &mut seen,
            0,
        )?;
        if seen.len() != elements.len() {
            return Err(invalid("연결되지 않은 요소가 있습니다"));
        }
    }
    Ok(())
}

/// Only declared resource fields are bindings. Copy and mock values stay literal.
pub fn remap_assets(object: &mut Object, mut lookup: impl FnMut(&str) -> String) {
    let Some(design) = object.data.get_mut("uiDesign") else {
        return;
    };
    if let Some(assets) = design.get_mut("assets").and_then(Value::as_object_mut) {
        for value in assets.values_mut() {
            if let Some(source) = value.as_str() {
                *value = Value::String(lookup(source));
            }
        }
    }
    for section in ["elements", "overrides"] {
        if let Some(elements) = design.get_mut(section).and_then(Value::as_object_mut) {
            for element in elements.values_mut() {
                if let Some(attrs) = element.get_mut("attrs").and_then(Value::as_object_mut) {
                    for key in ["src", "poster"] {
                        if let Some(Value::String(value)) = attrs.get_mut(key) {
                            *value = lookup(value);
                        }
                    }
                }
            }
        }
    }
}
pub fn asset_references(object: &Object) -> Vec<String> {
    let mut refs = std::collections::BTreeSet::new();
    remap_assets(&mut object.clone(), |value| {
        if value.starts_with("personal-asset:")
            || value.starts_with("/api/assets/")
            || value.starts_with("/api/snapshots/")
            || value.starts_with("bundle:")
        {
            refs.insert(value.to_owned());
        }
        value.to_owned()
    });
    refs.into_iter().collect()
}
pub fn dependencies(object: &Object) -> Vec<String> {
    let mut ids = std::collections::BTreeSet::new();
    if let Ok(design) = read(object) {
        if let Some(base) = design.base_id {
            ids.insert(base);
        }
        for element in design
            .elements
            .unwrap_or_default()
            .values()
            .chain(design.overrides.values())
        {
            for actions in element
                .on
                .as_ref()
                .into_iter()
                .flat_map(|events| events.values())
            {
                for action in actions {
                    if action.kind == "navigate" {
                        if let Some(target) = &action.target {
                            ids.insert(target.clone());
                        }
                    }
                }
            }
        }
    }
    ids.into_iter().collect()
}
pub fn remap_references(design: &mut Value, lookup: impl Fn(&str) -> String) {
    if let Some(Value::String(base)) = design.get_mut("baseId") {
        *base = lookup(base);
    }
    for section in ["elements", "overrides"] {
        if let Some(elements) = design.get_mut(section).and_then(Value::as_object_mut) {
            for element in elements.values_mut() {
                if let Some(events) = element.get_mut("on").and_then(Value::as_object_mut) {
                    for actions in events.values_mut().filter_map(Value::as_array_mut) {
                        for action in actions {
                            if action["type"] == "navigate" {
                                if let Some(Value::String(target)) = action.get_mut("target") {
                                    *target = lookup(target);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object(design: Value) -> Object {
        serde_json::from_value(json!({"id":"screen","kind":"ui-design","title":"시안","x":0,"y":0,"width":1440,"height":400,"z":1,"color":"white","text":"","contentVersion":1,"data":{"uiDesign":design}})).unwrap()
    }
    #[test]
    fn free_primitives_and_state_variants_are_preserved() {
        let design = json!({"format":FORMAT,"root":"page","elements":{"page":{"tag":"article","className":"grid md:grid-cols-3 bg-[#123456]","children":["title"]},"title":{"tag":"h1","text":"자유로운 시안"}}});
        assert!(validate(&object(design)).is_ok());
        assert!(validate(&object(
            json!({"format":FORMAT,"baseId":"home","overrides":{"title":{"text":"빈 결과"}}})
        ))
        .is_ok());
    }
    #[test]
    fn rejects_executable_tags_cycles_and_invalid_mock_state() {
        for tag in ["script", "iframe", "object"] {
            assert!(validate(&object(
                json!({"format":FORMAT,"root":"a","elements":{"a":{"tag":tag}}})
            ))
            .is_err());
        }
        assert!(validate(&object(
            json!({"format":FORMAT,"root":"a","elements":{"a":{"tag":"div","children":["a"]}}})
        ))
        .is_err());
        assert!(validate(&object(
            json!({"format":FORMAT,"baseId":"home","initialState":{"bad":{"secret":"no"}}})
        ))
        .is_err());
    }
}
