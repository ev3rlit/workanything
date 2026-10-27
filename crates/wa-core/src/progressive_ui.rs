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
    #[serde(default)]
    design: Option<Value>,
    #[serde(default)]
    viewport: Option<Value>,
    #[serde(default)]
    images: Option<BTreeMap<String, Value>>,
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
                children.sort_by(|(a, x), (b, y)| {
                    x.partial_cmp(y)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then(a.cmp(b))
                });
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
fn number(value: &Value, min: f64, max: f64) -> bool {
    value
        .as_f64()
        .is_some_and(|n| n.is_finite() && n >= min && n <= max)
}
fn color(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        s == "transparent"
            || s.strip_prefix('#').is_some_and(|hex| {
                [3, 4, 6, 8].contains(&hex.len()) && hex.bytes().all(|c| c.is_ascii_hexdigit())
            })
    })
}
pub(crate) fn presentation_rulebook() -> &'static Value {
    static RULES: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!("ui-presentation-rules.json"))
            .expect("static presentation rules")
    })
}
pub(crate) fn valid_style(value: &Value) -> bool {
    let rules = presentation_rulebook();
    value.as_object().is_some_and(|map| {
        map.iter().all(|(key, value)| {
            let Some(rule) = rules.get(key) else {
                return false;
            };
            if let Some(options) = rule["enum"].as_array() {
                return options.contains(value);
            }
            match rule["kind"].as_str() {
                Some("color") => color(value),
                Some("size") if value.is_string() => value.as_str().is_some_and(|s| {
                    ["auto", "fit-content"].contains(&s)
                        || s.strip_suffix('%').is_some_and(|percent| {
                            let mut parts = percent.split('.');
                            let whole = parts.next().unwrap_or("");
                            let fraction = parts.next();
                            !whole.is_empty()
                                && (whole.len() <= 2 || whole == "100")
                                && whole.bytes().all(|b| b.is_ascii_digit())
                                && fraction.is_none_or(|f| {
                                    !f.is_empty()
                                        && f.len() <= 2
                                        && f.bytes().all(|b| b.is_ascii_digit())
                                })
                                && parts.next().is_none()
                                && percent
                                    .parse::<f64>()
                                    .is_ok_and(|n| (0.0..=100.0).contains(&n))
                        })
                }),
                Some(kind) => {
                    number(
                        value,
                        rule["min"].as_f64().unwrap_or(0.0),
                        rule["max"].as_f64().unwrap_or(0.0),
                    ) && (kind != "integer" || value.as_f64().is_some_and(|n| n.fract() == 0.0))
                }
                None => false,
            }
        })
    })
}
pub(crate) fn valid_design(value: &Value) -> bool {
    value.as_object().is_some_and(|map| {
        map.iter().all(|(key, value)| match key.as_str() {
            "colors" => value.as_object().is_some_and(|colors| {
                colors.iter().all(|(name, c)| {
                    [
                        "background",
                        "foreground",
                        "card",
                        "primary",
                        "primaryForeground",
                        "secondary",
                        "muted",
                        "border",
                    ]
                    .contains(&name.as_str())
                        && color(c)
                })
            }),
            "fontFamily" => choice(value, &["sans", "serif", "mono"]),
            "fontSize" => number(value, 10.0, 32.0),
            "lineHeight" => number(value, 1.0, 2.5),
            "radius" | "padding" => number(value, 0.0, 96.0),
            _ => false,
        })
    })
}
fn valid_image(value: &Value) -> bool {
    value.as_object().is_some_and(|map| {
        if map
            .keys()
            .any(|key| !["src", "alt"].contains(&key.as_str()))
            || value["alt"]
                .as_str()
                .is_none_or(|s| s.encode_utf16().count() > 500)
        {
            return false;
        }
        value["src"].as_str().is_some_and(|s| {
            if s.len() > 240_000 {
                return false;
            }
            let Some((header, data)) = s.split_once(',') else {
                return false;
            };
            [
                "data:image/png;base64",
                "data:image/jpeg;base64",
                "data:image/webp;base64",
            ]
            .contains(&header)
                && ["iVBORw0KGgo", "/9j/", "UklGR"]
                    .iter()
                    .any(|prefix| data.starts_with(prefix))
                && data.len() > 4
                && data
                    .trim_end_matches('=')
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"+/".contains(&c))
                && data.len() - data.trim_end_matches('=').len() <= 2
        })
    })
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
        "Image" => (&["assetId", "fit", "alt"], &["assetId"]),
        _ => return false,
    };
    required.iter().all(|key| props.contains_key(*key))
        && props.iter().all(|(key, value)| {
            if key == "style" {
                return valid_style(value);
            }
            if key == "responsive" {
                return value.as_object().is_some_and(|map| {
                    map.iter().all(|(bp, style)| {
                        ["xs", "sm", "md", "lg"].contains(&bp.as_str()) && valid_style(style)
                    })
                });
            }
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
                "assetId" => value.as_str().is_some_and(id),
                "fit" => choice(value, &["cover", "contain"]),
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
pub(crate) fn external_screen(object: &Object) -> Result<Value> {
    validate(object)?;
    let original = &object.data["progressiveUi"];
    if original["catalog"]["id"] != CATALOG
        || !["1.0.0", "1.1.0"].contains(&original["catalog"]["version"].as_str().unwrap_or(""))
    {
        return Err(invalid("지원하지 않는 카탈로그 원문은 읽기 전용입니다"));
    }
    let mut result = original.clone();
    for (id, raw) in original["ui"]["elements"]
        .as_object()
        .ok_or_else(|| invalid("요소 map 누락"))?
    {
        let element: Element =
            serde_json::from_value(raw.clone()).map_err(|_| invalid("요소 형식 오류"))?;
        let children = element.children()?;
        let node = result["ui"]["elements"][id]
            .as_object_mut()
            .ok_or_else(|| invalid("요소 형식 오류"))?;
        node.remove("childOrder");
        node.insert("children".into(), serde_json::json!(children));
    }
    Ok(result)
}
pub(crate) fn store_external_screen(screen: &Value, previous: &Value) -> Result<Value> {
    let mut result = screen.clone();
    let nodes = screen["ui"]["elements"]
        .as_object()
        .ok_or_else(|| invalid("요소 map 누락"))?;
    for (id, raw) in nodes {
        if raw.get("childOrder").is_some() {
            return Err(invalid("변경 path는 외부 children 배열을 사용하세요"));
        }
        let children = raw["children"]
            .as_array()
            .ok_or_else(|| invalid("children 배열 누락"))?;
        let old = previous["ui"]["elements"].get(id);
        let unchanged = old
            .and_then(|raw| serde_json::from_value::<Element>(raw.clone()).ok())
            .and_then(|element| {
                element
                    .children()
                    .ok()
                    .map(|items| items.into_iter().map(str::to_owned).collect::<Vec<_>>())
            })
            .is_some_and(|items| serde_json::json!(items) == raw["children"]);
        let node = result["ui"]["elements"][id]
            .as_object_mut()
            .ok_or_else(|| invalid("요소 형식 오류"))?;
        if unchanged && old.is_some_and(|value| value.get("children").is_some()) {
            continue;
        }
        let order = if unchanged {
            old.unwrap()["childOrder"].clone()
        } else {
            Value::Object(
                children
                    .iter()
                    .enumerate()
                    .map(|(index, child)| {
                        child
                            .as_str()
                            .map(|id| (id.to_owned(), serde_json::json!(index)))
                            .ok_or_else(|| invalid("자식 ID 오류"))
                    })
                    .collect::<Result<Map<String, Value>>>()?,
            )
        };
        node.remove("children");
        node.insert("childOrder".into(), order);
    }
    Ok(result)
}
pub fn validate(object: &Object) -> Result<()> {
    if object.kind != "ui-screen" {
        return Ok(());
    }
    crate::ui_design_context::validate(object)?;
    crate::design_foundation::validate(object.data.get("designFoundation"))?;
    let value = &object.data["progressiveUi"];
    if !value.is_object() || serde_json::to_vec(value).map_or(true, |b| b.len() > 900_000) {
        return Err(invalid("화면이 없거나 크기 제한을 초과했습니다"));
    }
    if value["format"] != FORMAT || !value["screenId"].as_str().is_some_and(id) {
        return Err(invalid("화면 형식·ID 오류"));
    }
    // Unavailable versions remain opaque, portable, read-only recovery data.
    // Only this catalog version may execute in the renderer.
    if value["catalog"]["id"] != CATALOG
        || !["1.0.0", "1.1.0"].contains(&value["catalog"]["version"].as_str().unwrap_or(""))
    {
        return Ok(());
    }
    let screen: Screen =
        serde_json::from_value(value.clone()).map_err(|_| invalid("카탈로그 필드 형식 오류"))?;
    if screen.format != FORMAT
        || !id(&screen.screen_id)
        || screen.catalog.id != CATALOG
        || !["1.0.0", "1.1.0"].contains(&screen.catalog.version.as_str())
        || !["light", "dark"].contains(&screen.theme.as_str())
    {
        return Err(invalid("버전·테마 오류"));
    }
    let _ = screen.start;
    if screen.design.as_ref().is_some_and(|d| !valid_design(d))
        || screen.viewport.as_ref().is_some_and(|v| {
            !v.as_object().is_some_and(|m| {
                m.len() == 2
                    && m.keys().all(|k| ["width", "height"].contains(&k.as_str()))
                    && integer(&v["width"], 240.0, 2560.0)
                    && integer(&v["height"], 240.0, 4096.0)
            })
        })
        || screen.images.as_ref().is_some_and(|images| {
            images.len() > 32
                || images
                    .iter()
                    .any(|(key, image)| !id(key) || !valid_image(image))
        })
    {
        return Err(invalid("시안 스타일·화면·이미지 데이터 형식 오류"));
    }
    if screen.catalog.version == "1.0.0"
        && (screen.design.is_some() || screen.images.is_some() || screen.viewport.is_some())
    {
        return Err(invalid("표현 확장에는 1.1.0 카탈로그가 필요합니다"));
    }
    if screen.ui.elements.len() > 1000
        || !id(&screen.ui.root)
        || !screen.ui.elements.contains_key(&screen.ui.root)
        || screen.interactions.len() > 1000
    {
        return Err(invalid("루트·요소·동작 수 제한 오류"));
    }
    let mut parents = HashMap::new();
    for (key, element) in &screen.ui.elements {
        let children = element.children()?;
        if screen.catalog.version == "1.0.0"
            && (element.r#type == "Image"
                || element.props.contains_key("style")
                || element.props.contains_key("responsive"))
        {
            return Err(invalid("표현 확장에는 1.1.0 카탈로그가 필요합니다"));
        }
        if element.r#type == "Image"
            && !screen.images.as_ref().is_some_and(|images| {
                images.contains_key(element.props["assetId"].as_str().unwrap_or(""))
            })
        {
            return Err(invalid("참조한 이미지가 없습니다"));
        }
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
        for child in children {
            if parents.insert(child, key).is_some() {
                return Err(invalid("요소는 한 부모에서만 렌더링할 수 있습니다"));
            }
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
    #[test]
    fn responsive_presentation_uses_shared_rules_and_rejects_executable_values() {
        use serde_json::json;
        assert!(valid_style(
            &json!({"width":"100%","color":"#174b3a","flexGrow":1,"columns":2})
        ));
        for style in [
            json!({"color":"red;display:none"}),
            json!({"backgroundImage":"url(x)"}),
            json!({"position":"fixed"}),
            json!({"fontSize":900}),
        ] {
            assert!(!valid_style(&style));
        }
        assert!(valid_design(
            &json!({"colors":{"primary":"#174b3a"},"fontFamily":"serif"})
        ));
        assert!(!valid_image(
            &json!({"src":"https://example.com/x.png","alt":"x"})
        ));
        assert!(!valid_image(
            &json!({"src":"data:image/svg+xml;base64,PHN2Zz4=","alt":"x"})
        ));
        let mut object = object();
        object.data["progressiveUi"]["catalog"]["version"] = json!("1.1.0");
        object.data["progressiveUi"]["design"] =
            json!({"colors":{"primary":"#174b3a"},"radius":18});
        object.data["progressiveUi"]["viewport"] = json!({"width":390,"height":844});
        object.data["progressiveUi"]["ui"]["elements"]["root"]["props"]["responsive"] =
            json!({"md":{"columns":3}});
        assert!(validate(&object).is_ok());
        object.data["progressiveUi"]["ui"]["elements"]["root"]["props"]["style"] =
            json!({"backgroundImage":"url(x)"});
        assert!(validate(&object).is_err());
    }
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
