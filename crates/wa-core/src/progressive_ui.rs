//! Shared validation for the trusted, declarative UI catalog. No executable payloads.
use crate::{Error, Object, Result};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const FORMAT: &str = "workanything.progressive-ui.v1";
const CATALOG: &str = "wa.shadcn.mockup";
fn invalid(message: &str) -> Error {
    Error(format!("UI 화면: {message}"))
}
fn id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !["constructor", "prototype", "__proto__"].contains(&value)
        && value
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Screen {
    format: String,
    screen_id: String,
    catalog: Catalog,
    ui: Spec,
    interactions: BTreeMap<String, Interaction>,
    theme: String,
    #[serde(default)]
    start: Option<bool>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    id: String,
    version: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    root: String,
    elements: BTreeMap<String, Element>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Element {
    r#type: String,
    props: Map<String, Value>,
    #[serde(default)]
    children: Option<Vec<String>>,
    #[serde(default)]
    child_order: Option<BTreeMap<String, f64>>,
}
impl Element {
    fn children(&self) -> Result<Vec<&str>> {
        match (&self.children, &self.child_order) {
            (Some(children), None) => Ok(children.iter().map(String::as_str).collect()),
            (None, Some(order)) => {
                if order
                    .values()
                    .any(|n| !n.is_finite() || n.abs() > 1_000_000.0)
                {
                    return Err(invalid("자식 순서 값이 유효하지 않습니다"));
                }
                let mut children: Vec<_> = order.iter().collect();
                children.sort_by(|(a, x), (b, y)| x.total_cmp(y).then(a.cmp(b)));
                Ok(children.into_iter().map(|(key, _)| key.as_str()).collect())
            }
            _ => Err(invalid("children 또는 childOrder 중 하나가 필요합니다")),
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Interaction {
    id: String,
    element_id: String,
    event: String,
    action: Value,
}
fn text(value: &Value) -> bool {
    value
        .as_str()
        .is_some_and(|s| s.encode_utf16().count() <= 10_000)
}
fn strings(value: &Value) -> bool {
    value
        .as_array()
        .is_some_and(|a| a.len() <= 100 && a.iter().all(text))
}
fn integer(value: &Value, low: f64, high: f64) -> bool {
    value
        .as_f64()
        .is_some_and(|n| n.is_finite() && n.fract() == 0.0 && n >= low && n <= high)
}
fn choice(value: &Value, options: &[&str]) -> bool {
    value.as_str().is_some_and(|s| options.contains(&s))
}
fn valid_props(kind: &str, props: &Map<String, Value>) -> bool {
    let (allowed, required): (&[&str], &[&str]) = match kind {
        "Stack" => (&["direction", "gap", "padding"], &[]),
        "Grid" => (&["columns", "gap", "padding"], &["columns"]),
        "Heading" => (&["text", "level"], &["text"]),
        "Text" => (&["text", "muted"], &["text"]),
        "Card" => (&["title", "description"], &[]),
        "Separator" => (&[], &[]),
        "Button" => (&["label", "variant", "disabled"], &["label"]),
        "Input" | "Textarea" => (
            &["name", "label", "placeholder", "value", "disabled"],
            &["name"],
        ),
        "Select" => (
            &["name", "label", "options", "value", "disabled"],
            &["name", "options"],
        ),
        "Checkbox" => (
            &["name", "label", "checked", "disabled"],
            &["name", "label"],
        ),
        "Badge" => (&["text", "variant"], &["text"]),
        "Table" => (&["columns", "rows"], &["columns", "rows"]),
        "Tabs" => (&["tabs", "value"], &["tabs"]),
        "Dialog" => (&["title", "description"], &["title"]),
        "Skeleton" => (&["height"], &[]),
        _ => return false,
    };
    required.iter().all(|key| props.contains_key(*key))
        && props.iter().all(|(key, value)| {
            if !allowed.contains(&key.as_str()) {
                return false;
            }
            match key.as_str() {
                "gap" | "padding" => integer(value, 0.0, 96.0),
                "columns" if kind == "Grid" => integer(value, 1.0, 12.0),
                "level" => integer(value, 1.0, 3.0),
                "height" => integer(value, 1.0, 1000.0),
                "direction" => choice(value, &["vertical", "horizontal"]),
                "variant" => choice(
                    value,
                    &["default", "secondary", "outline", "destructive", "ghost"],
                ),
                "disabled" | "muted" | "checked" => value.is_boolean(),
                "name" => value.as_str().is_some_and(id),
                "options" | "tabs" | "columns" => strings(value),
                "rows" => value.as_array().is_some_and(|rows| {
                    rows.len() <= 100
                        && rows.iter().all(|row| {
                            row.as_array()
                                .is_some_and(|cells| cells.len() <= 20 && cells.iter().all(text))
                        })
                }),
                _ => text(value),
            }
        })
}
fn action(value: &Value) -> bool {
    let Some(map) = value.as_object() else {
        return false;
    };
    let Some(kind) = map.get("type").and_then(Value::as_str) else {
        return false;
    };
    let keys: &[&str] = match kind {
        "navigate" | "openOverlay" => &["type", "screenId"],
        "back" | "closeOverlay" | "resetFlow" => &["type"],
        "setMockState" => &["type", "key", "value"],
        _ => return false,
    };
    if map.len() != keys.len() || keys.iter().any(|key| !map.contains_key(*key)) {
        return false;
    }
    match kind {
        "navigate" | "openOverlay" => map["screenId"].as_str().is_some_and(id),
        "setMockState" => {
            map["key"].as_str().is_some_and(id)
                && (map["value"].is_null()
                    || map["value"].is_boolean()
                    || map["value"].is_number()
                    || text(&map["value"]))
        }
        _ => true,
    }
}
fn height<'a>(
    key: &'a str,
    elements: &'a BTreeMap<String, Element>,
    path: &mut HashSet<&'a str>,
    memo: &mut HashMap<&'a str, usize>,
) -> Result<usize> {
    if path.contains(key) {
        return Err(invalid("요소 참조가 순환합니다"));
    }
    if let Some(depth) = memo.get(key) {
        return Ok(*depth);
    }
    if path.len() >= 48 {
        return Err(invalid("요소 깊이 제한을 초과했습니다"));
    }
    path.insert(key);
    let mut depth = 1;
    for child in elements[key].children()? {
        if !elements.contains_key(child) {
            return Err(invalid("참조한 자식 요소가 없습니다"));
        }
        depth = depth.max(1 + height(child, elements, path, memo)?);
    }
    path.remove(key);
    if depth > 48 {
        return Err(invalid("요소 깊이 제한을 초과했습니다"));
    }
    memo.insert(key, depth);
    Ok(depth)
}
pub fn validate(object: &Object) -> Result<()> {
    if object.kind != "ui-screen" {
        return Ok(());
    }
    let value = &object.data["progressiveUi"];
    if !value.is_object() || serde_json::to_vec(value).map_or(true, |b| b.len() > 900_000) {
        return Err(invalid("화면이 없거나 크기 제한을 초과했습니다"));
    }
    if value["format"] != FORMAT || !value["screenId"].as_str().is_some_and(id) {
        return Err(invalid("화면 형식·ID 오류"));
    }
    // Unavailable versions remain opaque, portable, read-only recovery data.
    // Only this catalog version may execute in the renderer.
    if value["catalog"]["id"] != CATALOG || value["catalog"]["version"] != "1.0.0" {
        return Ok(());
    }
    let screen: Screen =
        serde_json::from_value(value.clone()).map_err(|_| invalid("카탈로그 필드 형식 오류"))?;
    if screen.format != FORMAT
        || !id(&screen.screen_id)
        || screen.catalog.id != CATALOG
        || screen.catalog.version != "1.0.0"
        || !["light", "dark"].contains(&screen.theme.as_str())
    {
        return Err(invalid("버전·테마 오류"));
    }
    let _ = screen.start;
    if screen.ui.elements.len() > 1000
        || !id(&screen.ui.root)
        || !screen.ui.elements.contains_key(&screen.ui.root)
        || screen.interactions.len() > 1000
    {
        return Err(invalid("루트·요소·동작 수 제한 오류"));
    }
    for (key, element) in &screen.ui.elements {
        let children = element.children()?;
        if !id(key)
            || !valid_props(&element.r#type, &element.props)
            || children.len() > 128
            || children.iter().any(|child| !id(child))
            || children.iter().collect::<HashSet<_>>().len() != children.len()
        {
            return Err(invalid("요소·속성·자식 형식 오류"));
        }
        if !["Stack", "Grid", "Card", "Tabs", "Dialog"].contains(&element.r#type.as_str())
            && !children.is_empty()
        {
            return Err(invalid("자식을 가질 수 없는 컴포넌트입니다"));
        }
    }
    let mut memo = HashMap::new();
    for key in screen.ui.elements.keys() {
        height(key, &screen.ui.elements, &mut HashSet::new(), &mut memo)?;
    }
    for (key, interaction) in &screen.interactions {
        if !id(key)
            || key != &interaction.id
            || !id(&interaction.element_id)
            || !screen.ui.elements.contains_key(&interaction.element_id)
            || interaction.event != "press"
            || !action(&interaction.action)
        {
            return Err(invalid("연결·이벤트·동작 형식 오류"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object() -> Object {
        serde_json::from_value(json!({"id":"screen","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"progressiveUi":{"format":FORMAT,"screenId":"screen","catalog":{"id":CATALOG,"version":"1.0.0"},"theme":"light","ui":{"root":"root","elements":{"root":{"type":"Stack","props":{"gap":16},"childOrder":{"button":0}},"button":{"type":"Button","props":{"label":"한글 이동"},"childOrder":{}}}},"interactions":{"go":{"id":"go","elementId":"button","event":"press","action":{"type":"navigate","screenId":"detail"}}}}}})).unwrap()
    }
    #[test]
    fn progressive_ui_preserves_maps_and_checks_catalog_boundary() {
        let original = object();
        assert!(validate(&original).is_ok());
        let mut invalid = original.clone();
        invalid.data["progressiveUi"]["ui"]["elements"]["button"]["props"]["onClick"] =
            json!("fetch('/secret')");
        assert!(validate(&invalid).is_err());
        invalid.data["progressiveUi"]["catalog"]["version"] = json!("unknown-recovery-version");
        assert!(validate(&invalid).is_ok());
        let command = crate::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "ui-create".into(),
            expected_revision: None,
            operations: vec![crate::Operation::Create {
                object: original.clone(),
            }],
        };
        let (bytes, _, _) = crate::command(&[], &command).unwrap();
        let loaded = crate::objects(&crate::load(&bytes).unwrap()).unwrap();
        assert_eq!(
            loaded[0].data["progressiveUi"],
            original.data["progressiveUi"]
        );
    }
    #[test]
    fn progressive_ui_rejects_executable_actions_cycles_and_invalid_edges() {
        for (field, value) in [
            ("action", json!({"type":"shell","command":"echo unsafe"})),
            (
                "action",
                json!({"type":"navigate","screenId":"detail","url":"https://example.test"}),
            ),
        ] {
            let mut item = object();
            item.data["progressiveUi"]["interactions"]["go"][field] = value;
            assert!(validate(&item).is_err());
        }
        let mut item = object();
        item.data["progressiveUi"]["ui"]["elements"]["root"]["childOrder"] = json!({"root":0});
        assert!(validate(&item).is_err());
        item.data["progressiveUi"]["ui"]["elements"]["root"]["childOrder"] = json!({"missing":0});
        assert!(validate(&item).is_err());
    }
}
