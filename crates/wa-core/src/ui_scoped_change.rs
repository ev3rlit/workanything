//! Product-scoped UI changes, not a general JSON Patch interpreter.
use crate::{Error, Object, Result};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Default)]
pub enum JsonSlot {
    #[default]
    Missing,
    Present(Value),
}
impl JsonSlot {
    fn missing(&self) -> bool {
        matches!(self, Self::Missing)
    }
    fn value(&self) -> Option<&Value> {
        match self {
            Self::Present(value) => Some(value),
            Self::Missing => None,
        }
    }
}
impl<'de> Deserialize<'de> for JsonSlot {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        Value::deserialize(d).map(Self::Present)
    }
}
impl Serialize for JsonSlot {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        match self {
            Self::Present(value) => value.serialize(serializer),
            Self::Missing => serializer.serialize_unit(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiScopedGuard {
    pub path: String,
    pub before_present: bool,
    #[serde(default, skip_serializing_if = "JsonSlot::missing")]
    pub before: JsonSlot,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiScopedChangeEntry {
    pub path: String,
    pub before_present: bool,
    #[serde(default, skip_serializing_if = "JsonSlot::missing")]
    pub before: JsonSlot,
    pub after_present: bool,
    #[serde(default, skip_serializing_if = "JsonSlot::missing")]
    pub after: JsonSlot,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UiChangeScope {
    Screen,
    Accumulated,
    Text,
    Layout,
    Style,
    Elements,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiScopedChangeV1 {
    pub format: String,
    pub request_id: String,
    pub target_object_id: String,
    pub target_screen_id: String,
    pub scope: UiChangeScope,
    pub element_ids: Vec<String>,
    pub guards: Vec<UiScopedGuard>,
    pub changes: Vec<UiScopedChangeEntry>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UiDesignContextChange {
    pub before: Value,
    pub after: Value,
}
#[derive(Debug, Clone)]
pub struct UiScopedCreateOptions {
    pub request_id: String,
    pub object_id: String,
    pub scope: UiChangeScope,
    pub element_ids: Vec<String>,
}
#[derive(Debug, Clone, Serialize)]
pub struct UiScopedProposal {
    pub change: UiScopedChangeV1,
    pub violations: Vec<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiScopedDifference {
    pub path: String,
    pub before_present: bool,
    #[serde(skip_serializing_if = "JsonSlot::missing")]
    pub before: JsonSlot,
    pub current_present: bool,
    #[serde(skip_serializing_if = "JsonSlot::missing")]
    pub current: JsonSlot,
    pub proposed_present: bool,
    #[serde(skip_serializing_if = "JsonSlot::missing")]
    pub proposed: JsonSlot,
}
#[derive(Debug, Clone, Serialize)]
pub struct UiScopedConflict {
    #[serde(flatten)]
    pub values: UiScopedDifference,
    pub reason: String,
}
#[derive(Debug, Clone, Serialize)]
pub struct UiScopedReview {
    pub changes: Vec<UiScopedDifference>,
    pub conflicts: Vec<UiScopedConflict>,
}
fn slot(value: Option<&Value>) -> JsonSlot {
    value.cloned().map(JsonSlot::Present).unwrap_or_default()
}
fn difference(
    path: &str,
    before: Option<&Value>,
    current: Option<&Value>,
    proposed: Option<&Value>,
) -> UiScopedDifference {
    UiScopedDifference {
        path: path.into(),
        before_present: before.is_some(),
        before: slot(before),
        current_present: current.is_some(),
        current: slot(current),
        proposed_present: proposed.is_some(),
        proposed: slot(proposed),
    }
}
fn screen_object(id: &str, screen: &Value) -> Result<Object> {
    if screen["ui"]["elements"].as_object().is_none_or(|nodes| {
        nodes
            .values()
            .any(|node| !node["children"].is_array() || node.get("childOrder").is_some())
    }) {
        return Err(invalid(
            "입력은 children 배열을 가진 전체 외부 UiScreen JSON이어야 합니다",
        ));
    }
    serde_json::from_value(json!({"id":id,"kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"progressiveUi":screen}})).map_err(|_| invalid("UiScreen JSON 형식을 확인하세요"))
}
fn diff_values(
    before: Option<&Value>,
    after: Option<&Value>,
    path: &str,
    output: &mut Vec<UiScopedChangeEntry>,
) {
    if matches(before, after) {
        return;
    }
    let p = parts(path).unwrap_or_default();
    let identity = (before.is_none() || after.is_none())
        && ((p.len() == 3 && p[0] == "ui" && p[1] == "elements")
            || (p.len() == 2 && ["images", "interactions"].contains(&p[0].as_str())));
    if !identity
        && before.is_none_or(Value::is_object)
        && after.is_none_or(Value::is_object)
        && (before.is_some_and(Value::is_object) || after.is_some_and(Value::is_object))
    {
        let keys = before
            .and_then(Value::as_object)
            .into_iter()
            .flat_map(Map::keys)
            .chain(
                after
                    .and_then(Value::as_object)
                    .into_iter()
                    .flat_map(Map::keys),
            )
            .collect::<BTreeSet<_>>();
        for key in keys {
            diff_values(
                before.and_then(|value| value.get(key)),
                after.and_then(|value| value.get(key)),
                &format!("{path}/{}", encoded(key)),
                output,
            );
        }
        return;
    }
    output.push(UiScopedChangeEntry {
        path: path.into(),
        before_present: before.is_some(),
        before: slot(before),
        after_present: after.is_some(),
        after: slot(after),
    });
}
pub fn create(
    base: &Value,
    candidate: &Value,
    options: UiScopedCreateOptions,
) -> Result<UiScopedProposal> {
    let source = screen_object(&options.object_id, base)?;
    crate::progressive_ui::external_screen(&source)?;
    let mut change = UiScopedChangeV1 {
        format: "workanything.ui-scoped-change.v1".into(),
        request_id: options.request_id,
        target_object_id: options.object_id.clone(),
        target_screen_id: base["screenId"].as_str().unwrap_or("").into(),
        scope: options.scope,
        element_ids: options.element_ids,
        guards: vec![],
        changes: vec![],
    };
    let mut violations = Vec::new();
    let candidate_object = screen_object(&options.object_id, candidate)?;
    if let Err(error) = crate::progressive_ui::validate(&candidate_object) {
        violations.push(error.to_string());
    }
    diff_values(Some(base), Some(candidate), "", &mut change.changes);
    let mut paths = BTreeSet::from(["/catalog".to_string()]);
    if change.scope == UiChangeScope::Screen {
        for field in scope_rules()["screenGuards"].as_array().unwrap() {
            paths.insert(format!("/{}", field.as_str().unwrap()));
        }
    }
    for entry in &change.changes {
        match parts(&entry.path) {
            Ok(path) => {
                if path.len() >= 3 && path[0] == "ui" && path[1] == "elements" {
                    paths.insert(format!("/ui/elements/{}/type", encoded(&path[2])));
                }
                if !allowed(base, candidate, &change, &path) {
                    violations.push(format!("{}: 요청 범위 밖 변경입니다", entry.path));
                }
            }
            Err(error) => violations.push(error.to_string()),
        }
    }
    if change.scope == UiChangeScope::Accumulated {
        for (interaction, source) in changed_interaction_sources(base, candidate) {
            paths.insert(format!("/interactions/{}/elementId", encoded(&interaction)));
            paths.insert(format!("/ui/elements/{}/type", encoded(&source)));
        }
    }
    if change.scope == UiChangeScope::Elements {
        for id in subtree(base, &change.element_ids) {
            paths.insert(format!("/ui/elements/{}/children", encoded(&id)));
        }
    }
    change.guards = paths
        .into_iter()
        .map(|path| {
            let value = parts(&path).ok().and_then(|parts| read(base, &parts));
            UiScopedGuard {
                before_present: value.is_some(),
                before: slot(value),
                path,
            }
        })
        .collect();
    if let Err(error) = apply(&source, &change, None) {
        violations.push(error.to_string());
    }
    violations.sort();
    violations.dedup();
    Ok(UiScopedProposal { change, violations })
}
pub fn review(
    object: &Object,
    change: &UiScopedChangeV1,
    metadata: Option<&UiDesignContextChange>,
) -> UiScopedReview {
    let mut review = UiScopedReview {
        changes: vec![],
        conflicts: vec![],
    };
    let current = match crate::progressive_ui::external_screen(object) {
        Ok(value) => value,
        Err(error) => {
            review.conflicts.push(UiScopedConflict {
                values: difference("/", None, None, None),
                reason: error.to_string(),
            });
            return review;
        }
    };
    for entry in &change.changes {
        let actual = parts(&entry.path)
            .ok()
            .and_then(|path| read(&current, &path));
        let values = difference(
            &entry.path,
            entry.before.value(),
            actual,
            entry.after.value(),
        );
        if !matches(actual, entry.before.value()) {
            review.conflicts.push(UiScopedConflict {
                values: values.clone(),
                reason: "현재 값이 기준과 다릅니다. 후속 변경을 보존했습니다".into(),
            });
        }
        review.changes.push(values);
    }
    for guard in &change.guards {
        let actual = parts(&guard.path)
            .ok()
            .and_then(|path| read(&current, &path));
        if !matches(actual, guard.before.value()) {
            review.conflicts.push(UiScopedConflict {
                values: difference(&guard.path, guard.before.value(), actual, None),
                reason: "요소 종류·구조 또는 카탈로그가 변경되었습니다".into(),
            });
        }
    }
    if let Some(metadata) = metadata {
        let actual = object.data.get("designContext");
        let expected = (!metadata.before.is_null()).then_some(&metadata.before);
        let proposed = (!metadata.after.is_null()).then_some(&metadata.after);
        let values = difference("/designContext", expected, actual, proposed);
        if !matches(actual, expected) {
            review.conflicts.push(UiScopedConflict {
                values: values.clone(),
                reason: "디자인 규칙이 기준과 다릅니다".into(),
            });
        }
        review.changes.push(values);
    }
    if review.conflicts.is_empty() {
        if let Err(error) = apply(object, change, metadata) {
            review.conflicts.push(UiScopedConflict {
                values: difference("/", None, None, None),
                reason: error.to_string(),
            });
        }
    }
    review
}
pub(crate) fn optional_design_context<'de, D: Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<UiDesignContextChange>, D::Error> {
    UiDesignContextChange::deserialize(d).map(Some)
}
fn invalid(message: impl AsRef<str>) -> Error {
    Error(format!("UI 부분 변경: {}", message.as_ref()))
}
fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !["__proto__", "prototype", "constructor"].contains(&value)
        && !value.bytes().any(|b| b < 32 || b == 127)
}
fn parts(path: &str) -> Result<Vec<String>> {
    if !path.starts_with('/') || path.len() > 2048 {
        return Err(invalid("path 형식 오류"));
    }
    path[1..]
        .split('/')
        .map(|part| {
            let bytes = part.as_bytes();
            if bytes.iter().enumerate().any(|(i, b)| {
                *b == b'~'
                    && !bytes
                        .get(i + 1)
                        .is_some_and(|next| [b'0', b'1'].contains(next))
            }) {
                return Err(invalid("path escape 오류"));
            }
            let decoded = part.replace("~1", "/").replace("~0", "~");
            if decoded.is_empty()
                || ["__proto__", "prototype", "constructor"].contains(&decoded.as_str())
            {
                return Err(invalid("안전하지 않은 path"));
            }
            Ok(decoded)
        })
        .collect()
}
fn encoded(value: &str) -> String {
    value.replace('~', "~0").replace('/', "~1")
}
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, a)| b.get(key).is_some_and(|b| same(a, b)))
        }
        _ => a == b,
    }
}
fn matches(current: Option<&Value>, expected: Option<&Value>) -> bool {
    match (current, expected) {
        (Some(a), Some(b)) => same(a, b),
        (None, None) => true,
        _ => false,
    }
}
fn read<'a>(value: &'a Value, path: &[String]) -> Option<&'a Value> {
    path.iter()
        .try_fold(value, |current, key| current.as_object()?.get(key))
}
fn write(value: &mut Value, path: &[String], next: Option<&Value>) -> Result<()> {
    if path.is_empty() {
        return Err(invalid("빈 path"));
    }
    let map = value
        .as_object_mut()
        .ok_or_else(|| invalid("객체 path가 필요합니다. 배열은 전체 값으로 변경하세요"))?;
    if path.len() == 1 {
        if let Some(next) = next {
            map.insert(path[0].clone(), next.clone());
        } else {
            map.remove(&path[0]);
        }
        return Ok(());
    }
    let child = map.entry(path[0].clone()).or_insert_with(|| json!({}));
    if !child.is_object() {
        return Err(invalid("기준 객체의 형식이 바뀌었습니다"));
    }
    write(child, &path[1..], next)?;
    if child.as_object().is_some_and(Map::is_empty)
        && [
            "design",
            "colors",
            "style",
            "responsive",
            "xs",
            "sm",
            "md",
            "lg",
            "images",
        ]
        .contains(&path[0].as_str())
    {
        map.remove(&path[0]);
    }
    Ok(())
}
fn subtree(screen: &Value, roots: &[String]) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut queue = roots.to_vec();
    while let Some(id) = queue.pop() {
        if !found.insert(id.clone()) {
            continue;
        }
        if let Some(children) = screen["ui"]["elements"][&id]["children"].as_array() {
            queue.extend(children.iter().filter_map(Value::as_str).map(str::to_owned));
        }
    }
    found
}
fn scope_rules() -> &'static Value {
    static RULES: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!("ui-scoped-rules.json")).expect("bundled scoped rules")
    })
}
fn text_field(kind: &str, field: &str) -> bool {
    scope_rules()["text"][kind]
        .as_array()
        .is_some_and(|fields| fields.iter().any(|value| value == field))
}
fn layout_key(field: &str) -> bool {
    scope_rules()["layout"]
        .as_array()
        .is_some_and(|fields| fields.iter().any(|value| value == field))
}
fn allowed(base: &Value, candidate: &Value, change: &UiScopedChangeV1, path: &[String]) -> bool {
    let p = path.iter().map(String::as_str).collect::<Vec<_>>();
    if p.contains(&"childOrder") {
        return false;
    }
    if matches!(
        change.scope,
        UiChangeScope::Screen | UiChangeScope::Accumulated
    ) {
        let fields = if change.scope == UiChangeScope::Accumulated {
            "accumulated"
        } else {
            "screen"
        };
        return scope_rules()[fields]
            .as_array()
            .is_some_and(|fields| fields.iter().any(|value| value == p[0]))
            && (p[0] != "ui" || p.get(1).is_some_and(|s| ["root", "elements"].contains(s)));
    }
    if change.scope == UiChangeScope::Style && change.element_ids.is_empty() && p[0] == "design" {
        return true;
    }
    if p.len() < 3 || p[0] != "ui" || p[1] != "elements" {
        return false;
    }
    let selected = if change.scope == UiChangeScope::Elements {
        subtree(base, &change.element_ids)
    } else if change.element_ids.is_empty() {
        base["ui"]["elements"]
            .as_object()
            .map(|nodes| nodes.keys().cloned().collect())
            .unwrap_or_default()
    } else {
        change.element_ids.iter().cloned().collect()
    };
    let added = change.scope == UiChangeScope::Elements
        && base["ui"]["elements"].get(p[2]).is_none()
        && subtree(candidate, &change.element_ids).contains(p[2]);
    if !selected.contains(p[2]) && !added {
        return false;
    }
    if change.scope == UiChangeScope::Elements {
        return p.len() == 3
            || p.get(3)
                .is_some_and(|s| ["type", "props", "children"].contains(s));
    }
    if p.len() < 5 || p[3] != "props" {
        return false;
    }
    let kind = base["ui"]["elements"][p[2]]["type"].as_str().unwrap_or("");
    if change.scope == UiChangeScope::Text {
        return p.len() == 5 && text_field(kind, p[4]);
    }
    if p.len() == 5 && change.scope == UiChangeScope::Layout {
        return scope_rules()["nativeLayout"][kind]
            .as_array()
            .is_some_and(|fields| fields.iter().any(|value| value == p[4]));
    }
    let style = (p.len() == 6 && p[4] == "style")
        || (p.len() == 7 && p[4] == "responsive" && ["xs", "sm", "md", "lg"].contains(&p[5]));
    if !style || base["catalog"]["version"] != "1.1.0" {
        return false;
    }
    let rulebook = crate::progressive_ui::presentation_rulebook();
    let field = p.last().unwrap();
    rulebook.get(*field).is_some() && layout_key(field) == (change.scope == UiChangeScope::Layout)
}
fn changed_interaction_sources(before: &Value, after: &Value) -> Vec<(String, String)> {
    after["interactions"]
        .as_object()
        .into_iter()
        .flat_map(|interactions| interactions.iter())
        .filter_map(|(id, interaction)| {
            if !matches(before["interactions"].get(id), Some(interaction)) {
                interaction["elementId"]
                    .as_str()
                    .map(|source| (id.clone(), source.into()))
            } else {
                None
            }
        })
        .collect()
}
pub fn apply(
    object: &Object,
    change: &UiScopedChangeV1,
    metadata: Option<&UiDesignContextChange>,
) -> Result<Value> {
    if object.kind != "ui-screen"
        || object.id != change.target_object_id
        || change.format != "workanything.ui-scoped-change.v1"
        || !valid_id(&change.request_id)
        || !valid_id(&change.target_object_id)
        || change.changes.len() > 5000
        || change.guards.len() > 2001
        || change.element_ids.iter().any(|id| !valid_id(id))
        || change.element_ids.iter().collect::<BTreeSet<_>>().len() != change.element_ids.len()
    {
        return Err(invalid("형식·대상·한도를 확인하세요"));
    }
    crate::ui_design_context::require_supported(object.data.get("designContext"))?;
    let current = crate::progressive_ui::external_screen(object)?;
    if current["screenId"] != change.target_screen_id {
        return Err(invalid("화면 ID가 바뀌었습니다"));
    }
    if change.scope != UiChangeScope::Screen
        && change
            .element_ids
            .iter()
            .any(|id| current["ui"]["elements"].get(id).is_none())
    {
        return Err(invalid("선택 요소가 삭제되었습니다"));
    }
    if change.scope == UiChangeScope::Elements && change.element_ids.is_empty() {
        return Err(invalid("선택할 subtree가 필요합니다"));
    }
    if change.scope == UiChangeScope::Accumulated && !change.element_ids.is_empty() {
        return Err(invalid(
            "누적 적용은 화면 전체 변경 경로를 검토합니다. 요소 선택 범위를 비우세요",
        ));
    }
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut parsed = Vec::new();
    for entry in &change.changes {
        let path = parts(&entry.path)?;
        if entry.before_present != entry.before.value().is_some()
            || entry.after_present != entry.after.value().is_some()
        {
            return Err(invalid("값의 존재 여부와 null을 구분하세요"));
        }
        if seen.iter().any(|old| {
            old == &entry.path
                || old.starts_with(&(entry.path.clone() + "/"))
                || entry.path.starts_with(&(old.clone() + "/"))
        }) {
            return Err(invalid("중복·중첩 path"));
        }
        seen.insert(entry.path.clone());
        if !matches(read(&current, &path), entry.before.value()) {
            return Err(invalid(format!(
                "{}: 현재 값이 기준과 다릅니다. 후속 변경을 보존했습니다",
                entry.path
            )));
        }
        parsed.push(path);
    }
    let mut guards = BTreeSet::new();
    for guard in &change.guards {
        let p = parts(&guard.path)?;
        let valid = guard.path == "/catalog"
            || (change.scope == UiChangeScope::Screen
                && p.len() == 1
                && scope_rules()["screenGuards"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|field| field == &p[0]))
            || (change.scope == UiChangeScope::Accumulated
                && p.len() == 3
                && p[0] == "interactions"
                && p[2] == "elementId")
            || (p.len() == 4
                && p[0] == "ui"
                && p[1] == "elements"
                && (p[3] == "type"
                    || (change.scope == UiChangeScope::Elements && p[3] == "children")));
        if !valid
            || !guards.insert(guard.path.clone())
            || guard.before_present != guard.before.value().is_some()
        {
            return Err(invalid("기준 guard 형식 오류"));
        }
        if !matches(read(&current, &p), guard.before.value()) {
            return Err(invalid(format!(
                "{}: 요소 종류·구조 또는 카탈로그가 변경되었습니다",
                guard.path
            )));
        }
    }
    if !guards.contains("/catalog") {
        return Err(invalid("카탈로그 guard가 필요합니다"));
    }
    if change.scope == UiChangeScope::Screen {
        for field in scope_rules()["screenGuards"].as_array().unwrap() {
            if !guards.contains(&format!("/{}", field.as_str().unwrap())) {
                return Err(invalid("화면 전체 기준 guard가 필요합니다"));
            }
        }
    }
    let mut candidate = current.clone();
    for (entry, path) in change.changes.iter().zip(&parsed) {
        write(&mut candidate, path, entry.after.value())?;
    }
    for path in &parsed {
        if !allowed(&current, &candidate, change, path) {
            return Err(invalid("요청 범위 밖 변경입니다"));
        }
        if path.len() >= 3
            && path[0] == "ui"
            && path[1] == "elements"
            && !guards.contains(&format!("/ui/elements/{}/type", encoded(&path[2])))
        {
            return Err(invalid("변경 요소의 type guard가 필요합니다"));
        }
    }
    if change.scope == UiChangeScope::Accumulated {
        for (interaction, source) in changed_interaction_sources(&current, &candidate) {
            if !guards.contains(&format!(
                "/interactions/{}/elementId",
                encoded(&interaction)
            )) || !guards.contains(&format!("/ui/elements/{}/type", encoded(&source)))
            {
                return Err(invalid("변경 연결의 출처·요소 종류 guard가 필요합니다"));
            }
        }
    }
    if change.scope == UiChangeScope::Elements {
        if change
            .element_ids
            .iter()
            .any(|id| candidate["ui"]["elements"].get(id).is_none())
        {
            return Err(invalid("선택한 기준 요소 ID를 유지하세요"));
        }
        for id in subtree(&current, &change.element_ids) {
            if !guards.contains(&format!("/ui/elements/{}/children", encoded(&id))) {
                return Err(invalid("subtree 구조 guard가 필요합니다"));
            }
        }
    }
    let mut data = object.data.clone();
    data["progressiveUi"] =
        crate::progressive_ui::store_external_screen(&candidate, &object.data["progressiveUi"])?;
    if let Some(metadata) = metadata {
        let before = object.data.get("designContext").unwrap_or(&Value::Null);
        if !same(before, &metadata.before) {
            return Err(invalid("디자인 규칙이 기준과 다릅니다"));
        }
        if !metadata.before.is_null() {
            crate::ui_design_context::require_supported(Some(&metadata.before))?;
        }
        if metadata.after.is_null() {
            data.as_object_mut().unwrap().remove("designContext");
        } else {
            crate::ui_design_context::require_supported(Some(&metadata.after))?;
            data["designContext"] = metadata.after.clone();
        }
    }
    let mut checked = object.clone();
    checked.data = data.clone();
    crate::progressive_ui::validate(&checked)?;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Command, Operation};
    fn object() -> Object {
        serde_json::from_value(json!({"id":"screen","kind":"ui-screen","x":101,"y":0,"width":420,"height":560,"data":{"peer":"keep","progressiveUi":{"format":"workanything.progressive-ui.v1","screenId":"screen","catalog":{"id":"wa.shadcn.mockup","version":"1.1.0"},"theme":"light","ui":{"root":"layout","elements":{"layout":{"type":"Stack","props":{"gap":16},"childOrder":{"title":8,"button":90}},"title":{"type":"Heading","props":{"text":"기준","level":1,"style":{"fontSize":18}},"childOrder":{}},"button":{"type":"Button","props":{"label":"확인"},"childOrder":{}}}},"interactions":{"go":{"id":"go","elementId":"button","event":"press","action":{"type":"back"}}}}}})).unwrap()
    }
    fn change() -> UiScopedChangeV1 {
        serde_json::from_value(json!({"format":"workanything.ui-scoped-change.v1","requestId":"request","targetObjectId":"screen","targetScreenId":"screen","scope":"text","elementIds":["title"],"guards":[{"path":"/catalog","beforePresent":true,"before":{"id":"wa.shadcn.mockup","version":"1.1.0"}},{"path":"/ui/elements/title/type","beforePresent":true,"before":"Heading"}],"changes":[{"path":"/ui/elements/title/props/text","beforePresent":true,"before":"기준","afterPresent":true,"after":"예약"}]})).unwrap()
    }
    fn command(operations: Vec<Operation>) -> Command {
        Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "scoped".into(),
            expected_revision: None,
            operations,
        }
    }
    #[test]
    fn shared_ui_apply_wire_merges_peer_fields_preserves_order_weights_and_metadata_cas() {
        let source = object();
        let (bytes, _, _) = crate::command(
            &[],
            &command(vec![Operation::Create {
                object: source.clone(),
            }]),
        )
        .unwrap();
        let operation: Operation =
            serde_json::from_value(json!({"type":"uiApply","id":"screen","change":change()}))
                .unwrap();
        let (_, _, output) = crate::command(&bytes, &command(vec![operation])).unwrap();
        assert_eq!(
            output[0].data["progressiveUi"]["ui"]["elements"]["title"]["props"]["text"],
            "예약"
        );
        assert_eq!(output[0].data["peer"], "keep");
        assert_eq!(output[0].x, 101.0);
        assert_eq!(
            output[0].data["progressiveUi"]["ui"]["elements"]["layout"]["childOrder"]["title"]
                .as_f64(),
            Some(8.0)
        );
        assert_eq!(
            output[0].data["progressiveUi"]["interactions"],
            source.data["progressiveUi"]["interactions"]
        );
        let wrong = UiDesignContextChange {
            before: json!({}),
            after: Value::Null,
        };
        assert!(apply(&source, &change(), Some(&wrong)).is_err());
        assert_eq!(
            crate::objects(&crate::load(&bytes).unwrap()).unwrap()[0].data["progressiveUi"],
            source.data["progressiveUi"]
        );
    }
    #[test]
    fn enforces_scope_type_guards_prototype_and_atomic_arrays() {
        let source = object();
        let mut changed = change();
        changed.scope = UiChangeScope::Layout;
        assert!(apply(&source, &changed, None).is_err());
        let mut peer = source.clone();
        peer.data["progressiveUi"]["ui"]["elements"]["title"]["type"] = json!("Text");
        peer.data["progressiveUi"]["ui"]["elements"]["title"]["props"]
            .as_object_mut()
            .unwrap()
            .remove("level");
        assert!(apply(&peer, &change(), None).is_err());
        changed = change();
        changed.changes[0].path = "/ui/elements/title/props/__proto__/x".into();
        assert!(apply(&source, &changed, None).is_err());
        changed = change();
        changed.scope = UiChangeScope::Screen;
        changed.changes[0].path = "/ui/elements/layout/children/0".into();
        changed.changes[0].before = JsonSlot::Present(json!("title"));
        assert!(apply(&source, &changed, None).is_err());
        let mut wire = serde_json::to_value(change()).unwrap();
        wire["changes"][0]["beforePresent"] = json!(false);
        let malformed = serde_json::from_value(wire).unwrap();
        assert!(apply(&source, &malformed, None).is_err());
    }
    #[test]
    fn numeric_cas_matches_browser_numbers_and_does_not_replace_peer_style() {
        let mut source = object();
        source.data["progressiveUi"]["ui"]["elements"]["title"]["props"]["style"]["fontSize"] =
            json!(18.0);
        source.data["progressiveUi"]["ui"]["elements"]["title"]["props"]["style"]["color"] =
            json!("#174b3a");
        let mut change = change();
        change.scope = UiChangeScope::Style;
        change.changes[0].path = "/ui/elements/title/props/style/fontSize".into();
        change.changes[0].before = JsonSlot::Present(json!(18));
        change.changes[0].after = JsonSlot::Present(json!(24));
        let output = apply(&source, &change, None).unwrap();
        assert_eq!(
            output["progressiveUi"]["ui"]["elements"]["title"]["props"]["style"]["color"],
            "#174b3a"
        );
        assert_eq!(
            output["progressiveUi"]["ui"]["elements"]["title"]["props"]["style"]["fontSize"],
            24
        );
    }
    #[test]
    fn accumulated_adoption_merges_touched_paths_and_guards_manual_link_sources() {
        let source = object();
        let base = crate::progressive_ui::external_screen(&source).unwrap();
        let mut final_screen = base.clone();
        final_screen["ui"]["elements"]["title"]["props"]["text"] = json!("수동 초안 제목");
        final_screen["ui"]["elements"]["layout"]["props"]["gap"] = json!(24);
        final_screen["interactions"]["new-link"] =
            json!({"id":"new-link","elementId":"button","event":"press","action":{"type":"back"}});
        final_screen["start"] = json!(true);
        let options = || UiScopedCreateOptions {
            request_id: "accumulated".into(),
            object_id: source.id.clone(),
            scope: UiChangeScope::Accumulated,
            element_ids: vec![],
        };
        let proposal = create(&base, &final_screen, options()).unwrap();
        assert!(proposal.violations.is_empty(), "{:?}", proposal.violations);
        assert!(!proposal.change.guards.iter().any(|g| g.path == "/ui"));
        let mut peer = source.clone();
        peer.data["progressiveUi"]["ui"]["elements"]["button"]["props"]["label"] =
            json!("동료 버튼 문구");
        let merged = apply(&peer, &proposal.change, None).unwrap();
        assert_eq!(
            merged["progressiveUi"]["ui"]["elements"]["button"]["props"]["label"],
            "동료 버튼 문구"
        );
        assert_eq!(
            merged["progressiveUi"]["ui"]["elements"]["title"]["props"]["text"],
            "수동 초안 제목"
        );
        assert_eq!(merged["progressiveUi"]["start"], true);
        let mut without_source = proposal.change.clone();
        without_source
            .guards
            .retain(|g| g.path != "/interactions/new-link/elementId");
        assert!(apply(&source, &without_source, None).is_err());
        peer.data["progressiveUi"]["ui"]["elements"]["title"]["props"]["text"] =
            json!("동료 같은 경로");
        assert!(apply(&peer, &proposal.change, None).is_err());
        let mut deleted = final_screen.clone();
        deleted["interactions"] = json!({});
        let removal = create(&final_screen, &deleted, options()).unwrap();
        assert!(removal.violations.is_empty());
        assert!(removal
            .change
            .changes
            .iter()
            .all(|entry| parts(&entry.path).unwrap().len() == 2));
        let final_object = screen_object("screen", &final_screen).unwrap();
        assert_eq!(
            apply(&final_object, &removal.change, None).unwrap()["progressiveUi"]["interactions"],
            json!({})
        );
    }
    #[test]
    fn offline_proposal_and_current_review_use_the_same_scoped_contract() {
        let source = object();
        let base = crate::progressive_ui::external_screen(&source).unwrap();
        let mut candidate = base.clone();
        candidate["ui"]["elements"]["title"]["props"]["text"] = json!("새 문구");
        let proposal = create(
            &base,
            &candidate,
            UiScopedCreateOptions {
                request_id: "offline".into(),
                object_id: source.id.clone(),
                scope: UiChangeScope::Text,
                element_ids: vec!["title".into()],
            },
        )
        .unwrap();
        assert!(proposal.violations.is_empty());
        let clean = review(&source, &proposal.change, None);
        assert!(clean.conflicts.is_empty());
        assert_eq!(clean.changes.len(), 1);
        let mut peer = source.clone();
        peer.data["progressiveUi"]["ui"]["elements"]["title"]["props"]["text"] =
            json!("다른 참여자");
        let changed = review(&peer, &proposal.change, None);
        assert_eq!(
            changed.conflicts[0].values.current.value(),
            Some(&json!("다른 참여자"))
        );
        assert_eq!(
            changed.conflicts[0].values.proposed.value(),
            Some(&json!("새 문구"))
        );
        let whole = create(
            &base,
            &candidate,
            UiScopedCreateOptions {
                request_id: "whole".into(),
                object_id: source.id.clone(),
                scope: UiChangeScope::Screen,
                element_ids: vec![],
            },
        )
        .unwrap();
        assert!(whole
            .change
            .guards
            .iter()
            .any(|guard| guard.path == "/design" && !guard.before_present));
        let mut peer = source.clone();
        peer.data["progressiveUi"]["ui"]["elements"]["button"]["props"]["label"] =
            json!("동료 확인");
        assert!(!review(&peer, &whole.change, None).conflicts.is_empty());
    }
}
