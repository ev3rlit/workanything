use crate::{invalid, number, validate_objects, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use wa_core::Object;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedObject {
    pub object: Object,
    pub source_id: String,
    pub children: Vec<ResolvedObject>,
    pub issues: Vec<String>,
}
fn metadata(kind: &str) -> bool {
    matches!(
        kind,
        "variable" | "theme" | "font" | "library" | "canvas-info" | "shader"
    )
}
fn hidden(object: &Object) -> bool {
    object.data["hidden"] == true
}
fn definition(object: &Object) -> bool {
    object.data["libraryMember"]["namespace"] == "workanything.library-member.v1"
}
fn layout(object: &Object) -> &Value {
    &object.data["design"]["layout"]
}
fn padding(value: &Value) -> [f64; 4] {
    if let Some(array) = value.as_array().filter(|v| v.len() == 4) {
        std::array::from_fn(|i| number(&array[i], 0.).max(0.))
    } else {
        [number(value, 0.).max(0.); 4]
    }
}
pub fn compute_layout(objects: &[Object]) -> Result<Vec<ResolvedObject>> {
    wa_core::validate_objects(objects)?;
    compute_validated_layout(objects)
}
/// Script previews are pure VM output, never persistent document objects.
/// Validate raw objects with the unchanged 5000-object write policy, and give
/// this derived view the existing independent 20000-node expansion budget.
pub fn compute_layout_with_script_previews(
    objects: &[Object],
    previews: &[Object],
) -> Result<Vec<ResolvedObject>> {
    wa_core::validate_objects(objects)?;
    if objects.len() + previews.len() > 20_000 {
        return Err(invalid("Script 표시 파생노드는최대20000개입니다"));
    }
    let raw: HashMap<_, _> = objects
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let mut ids: HashSet<_> = raw.keys().copied().collect();
    let preview_ids: HashSet<_> = previews.iter().map(|object| object.id.as_str()).collect();
    let preview_index: HashMap<_, _> = previews
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let mut counts = HashMap::new();
    let mut validation = Vec::new();
    for (i, object) in previews.iter().enumerate() {
        let owner = raw
            .values()
            .filter(|root| root.kind == "script")
            .filter(|root| {
                object
                    .id
                    .strip_prefix(root.id.as_str())
                    .is_some_and(|suffix| suffix.starts_with('/'))
            })
            .max_by_key(|root| root.id.len())
            .ok_or_else(|| invalid("Script 파생노드의원본을찾을수없습니다"))?;
        if !ids.insert(&object.id)
            || !matches!(
                object.kind.as_str(),
                "frame" | "text" | "shape" | "path" | "sticky" | "emoji"
            )
            || object.parent_id.as_deref().is_none_or(|parent| {
                parent != owner.id
                    && (!parent
                        .strip_prefix(owner.id.as_str())
                        .is_some_and(|suffix| suffix.starts_with('/'))
                        || !preview_ids.contains(parent))
            })
        {
            return Err(invalid("Script 파생노드ID·종류·부모경계오류"));
        }
        let suffix = object.id.strip_prefix(&format!("{}/", owner.id)).unwrap();
        let count = counts.entry(owner.id.as_str()).or_insert(0);
        *count += 1;
        if *count > 250
            || suffix.is_empty()
            || suffix.len() > 64
            || !suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err(invalid("Script 파생ID·250개한도오류"));
        }
        let mut parent = object.parent_id.as_deref();
        let mut seen = HashSet::new();
        while let Some(id) = parent {
            if id == owner.id {
                break;
            }
            if !seen.insert(id) || seen.len() > 32 {
                return Err(invalid("Script 파생부모순환·깊이오류"));
            }
            parent = preview_index
                .get(id)
                .and_then(|node| node.parent_id.as_deref());
        }
        let parent = object
            .parent_id
            .as_deref()
            .filter(|parent| *parent != owner.id)
            .and_then(|parent| parent.strip_prefix(&format!("{}/", owner.id)));
        let mut input = json!({"id":suffix,"kind":object.kind,"title":object.title,"text":object.text,"x":object.x-owner.x,"y":object.y-owner.y,"width":object.width,"height":object.height,"z":object.z,"color":object.color,"data":object.data});
        if let Some(parent) = parent {
            input["parentId"] = json!(parent);
        }
        // Validate the same VM output allowlist rather than accepting arbitrary
        // object data just because its kind happens to be drawable.
        // Parent membership/cycles are checked against the full set below.
        let mut root = (*owner).clone();
        root.id = "preview-check".into();
        input["id"] = json!("node");
        input.as_object_mut().unwrap().remove("parentId");
        let checked = crate::script::script_objects(&root, &[input])?;
        if checked[0].data != object.data {
            return Err(invalid("Script 파생스타일에허용되지않은필드가있습니다"));
        }
        // Reuse every persistent field/view restriction without applying the
        // persistent id-length/count cap to safe derived identifiers.
        let mut validated = object.clone();
        validated.id = format!("derived-{i}");
        validated.parent_id = None;
        validation.push(validated);
    }
    for batch in validation.chunks(5000) {
        wa_core::validate_objects(batch)?;
    }
    let mut combined = objects.to_vec();
    for object in &mut combined {
        if object.kind == "script" && counts.contains_key(object.id.as_str()) {
            object.kind = "frame".into();
            object.text.clear();
            object.title.clear();
            let data = object.data.as_object_mut().unwrap();
            let design = data
                .entry("design")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or_else(|| invalid("Script 디자인형식오류"))?;
            let layout = design
                .entry("layout")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or_else(|| invalid("Script layout형식오류"))?;
            layout.insert("direction".into(), json!("none"));
            layout.insert("clip".into(), json!(true));
        }
    }
    combined.extend_from_slice(previews);
    compute_validated_layout(&combined)
}
fn compute_validated_layout(objects: &[Object]) -> Result<Vec<ResolvedObject>> {
    let index: HashMap<&str, &Object> = objects
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let mut children: HashMap<&str, Vec<&Object>> = HashMap::new();
    for object in objects {
        if let Some(parent) = object.parent_id.as_deref() {
            children.entry(parent).or_default().push(object);
        }
    }
    for children in children.values_mut() {
        children.sort_by(|a, b| a.z.total_cmp(&b.z).then(a.id.cmp(&b.id)));
    }
    let mut budget = 0;
    let mut roots: Vec<_> = objects
        .iter()
        .filter(|object| {
            !metadata(&object.kind)
                && !definition(object)
                && object
                    .parent_id
                    .as_deref()
                    .is_none_or(|id| !index.contains_key(id))
        })
        .collect();
    roots.sort_by(|a, b| a.z.total_cmp(&b.z).then(a.id.cmp(&b.id)));
    let mut document_theme = json!({"mode":"light"});
    let mut themes: Vec<_> = objects
        .iter()
        .filter(|o| o.kind == "theme" && !hidden(o) && !definition(o))
        .collect();
    themes.sort_by(|a, b| a.id.cmp(&b.id));
    for theme in themes {
        if let Some(selected) = theme.data["theme"]["selected"].as_object() {
            document_theme
                .as_object_mut()
                .unwrap()
                .extend(selected.clone());
        }
    }
    roots
        .into_iter()
        .map(|root| {
            build(
                root,
                root.x,
                root.y,
                None,
                "",
                &[],
                &document_theme,
                &index,
                &children,
                &mut Vec::new(),
                &mut budget,
            )
        })
        .collect()
}
type Layer = (String, Value);

/// The existing web client stores each override in one CRDT map entry. Encode
/// dots as well as slashes so a source identifier cannot become a nested path.
pub fn instance_override_key(path: &str, field: &str) -> Result<String> {
    if path.is_empty()
        || path.len() > 4096
        || field.is_empty()
        || field.len() > 1024
        || matches!(field, "id" | "kind" | "parentId")
        || field.split('.').any(|part| {
            part.is_empty() || matches!(part, "__proto__" | "prototype" | "constructor")
        })
    {
        return Err(invalid("인스턴스 override 경로 오류"));
    }
    const ESCAPE: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'!')
        .remove(b'~')
        .remove(b'*')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')');
    Ok(format!(
        "{}|{}",
        percent_encoding::utf8_percent_encode(path, ESCAPE),
        percent_encoding::utf8_percent_encode(field, ESCAPE)
    ))
}
#[allow(clippy::too_many_arguments)]
fn build(
    raw: &Object,
    x: f64,
    y: f64,
    instance: Option<&str>,
    path: &str,
    layers: &[Layer],
    inherited_theme: &Value,
    index: &HashMap<&str, &Object>,
    children: &HashMap<&str, Vec<&Object>>,
    trail: &mut Vec<String>,
    budget: &mut usize,
) -> Result<ResolvedObject> {
    *budget += 1;
    if trail.len() >= 64 || *budget > 20_000 || trail.iter().any(|id| id == &raw.id) {
        return Err(invalid(
            "컴포넌트 또는 부모 관계가 순환하거나 표시 한도를 초과했습니다",
        ));
    }
    trail.push(raw.id.clone());
    let mut object = raw.clone();
    for (base, overrides) in layers {
        let relative = path
            .strip_prefix(base)
            .unwrap_or(path)
            .trim_start_matches('/');
        let key = if relative.is_empty() {
            "$root"
        } else {
            relative
        };
        if let Some(fields) = overrides[key].as_object() {
            for (field, value) in fields {
                apply_override(&mut object, field, value)?;
            }
        }
    }
    let mut issues = Vec::new();
    if definition(raw) && raw.data["libraryMember"]["missing"] == true {
        issues.push(
            "라이브러리 원본에서 제거된 정의의 고정 사본입니다. 원본 연결을 확인하세요".into(),
        );
    }
    let mut theme = inherited_theme.clone();
    if let Some(own) = object.data["design"]["theme"].as_object() {
        theme.as_object_mut().unwrap().extend(own.clone());
    }
    apply_bindings(&mut object, index, &theme, &mut issues)?;
    object.data["__resolvedTheme"] = theme.clone();
    if object.kind == "instance" {
        let source = object.data["instance"]["sourceId"]
            .as_str()
            .and_then(|id| index.get(id))
            .copied();
        if let Some(source) = source {
            let root_instance = instance.unwrap_or(&object.id).to_owned();
            let normalized = normalized_instance(&object.data["instance"])?;
            let mut next = vec![(path.to_owned(), normalized["overrides"].clone())];
            next.extend_from_slice(layers);
            let mut expanded = build(
                source,
                x,
                y,
                Some(&root_instance),
                path,
                &next,
                &theme,
                index,
                children,
                trail,
                budget,
            )?;
            expanded.object.id = if instance.is_some() {
                format!("{root_instance}/{path}")
            } else {
                object.id.clone()
            };
            expanded.object.kind = "instance".into();
            expanded.object.title = object.title;
            expanded.object.data["__resolvedKind"] = json!(source.kind);
            expanded.object.data["instance"] = normalized;
            if let Some(review) = object.data.get("review") {
                expanded.object.data["review"] = review.clone();
            }
            expanded.issues.extend(issues);
            trail.pop();
            return Ok(expanded);
        }
        issues.push("컴포넌트 원본이 없습니다. 인스턴스 원문을 보존했습니다".into());
    }
    object.x = x;
    object.y = y;
    if let Some(instance) = instance {
        object.id = format!(
            "{instance}/{}",
            if path.is_empty() { "$root" } else { path }
        );
    }
    let mut node = ResolvedObject {
        object,
        source_id: raw.id.clone(),
        children: Vec::new(),
        issues,
    };
    let slot = raw.kind == "slot" || raw.data["design"]["slot"].is_object();
    let slot_path = if path.is_empty() { "$root" } else { path };
    let assigned: Vec<_> = if slot {
        instance
            .into_iter()
            .flat_map(|id| children.get(id).into_iter().flatten())
            .copied()
            .filter(|child| child.data["slotPath"].as_str() == Some(slot_path))
            .collect()
    } else {
        Vec::new()
    };
    let origin = if !assigned.is_empty() {
        instance
            .and_then(|id| index.get(id).copied())
            .unwrap_or(raw)
    } else {
        raw
    };
    let raw_children: Vec<_> = if assigned.is_empty() {
        children
            .get(raw.id.as_str())
            .into_iter()
            .flatten()
            .copied()
            .filter(|child| child.data.get("slotPath").is_none())
            .collect()
    } else {
        assigned
    };
    for child in raw_children {
        if child.data["libraryMember"]["missing"] == true
            && raw.data["libraryMember"]["missing"] != true
        {
            continue;
        }
        let child_path = if path.is_empty() {
            child.id.clone()
        } else {
            format!("{path}/{}", child.id)
        };
        node.children.push(build(
            child,
            x + child.x - origin.x,
            y + child.y - origin.y,
            instance,
            &child_path,
            layers,
            &theme,
            index,
            children,
            trail,
            budget,
        )?);
    }
    layout_node(&mut node);
    trail.pop();
    Ok(node)
}
fn decode_overrides(instance: &Value) -> Result<Value> {
    let mut overrides = serde_json::Map::new();
    if let Some(paths) = instance["overrides"].as_object() {
        for (path, fields) in paths {
            let fields = fields
                .as_object()
                .ok_or_else(|| invalid("인스턴스 legacy override 필드 형식 오류"))?;
            overrides.insert(
                path.replace("%2E", "."),
                Value::Object(
                    fields
                        .iter()
                        .map(|(key, value)| (key.replace("%2E", "."), value.clone()))
                        .collect(),
                ),
            );
        }
    }
    if let Some(fields) = instance["overrideFields"].as_object() {
        for (key, value) in fields {
            let Some((path, field)) = key.split_once('|') else {
                return Err(invalid("인스턴스 override 경로 오류"));
            };
            for encoded in [path, field] {
                let mut bytes = encoded.as_bytes().iter();
                while let Some(byte) = bytes.next() {
                    if *byte == b'%'
                        && (!bytes.next().is_some_and(u8::is_ascii_hexdigit)
                            || !bytes.next().is_some_and(u8::is_ascii_hexdigit))
                    {
                        return Err(invalid("override percent encoding 오류"));
                    }
                }
            }
            let path = percent_encoding::percent_decode_str(path)
                .decode_utf8()
                .map_err(|_| invalid("override UTF-8 오류"))?
                .into_owned();
            let field = percent_encoding::percent_decode_str(field)
                .decode_utf8()
                .map_err(|_| invalid("override UTF-8 오류"))?
                .into_owned();
            overrides.entry(path).or_insert_with(|| json!({}))[field] = value.clone();
        }
    }
    Ok(Value::Object(overrides))
}
/// Normalize legacy `%2E` paths and current URI-encoded overrideFields exactly
/// once in derived state. Unknown raw metadata is retained; source is unchanged.
pub fn normalized_instance(instance: &Value) -> Result<Value> {
    if !instance.is_object() {
        return Err(invalid("인스턴스 원문 형식 오류"));
    }
    let mut normalized = instance.clone();
    normalized["overrides"] = decode_overrides(instance)?;
    Ok(normalized)
}
fn apply_override(object: &mut Object, field: &str, value: &Value) -> Result<()> {
    let field = field.replace("%2E", ".");
    if matches!(field.as_str(), "id" | "kind" | "parentId") {
        return Err(invalid("override는 ID·종류·부모를 변경할 수 없습니다"));
    }
    let field = if field.starts_with("design.") {
        format!("data.{field}")
    } else {
        field
    };
    let mut encoded = serde_json::to_value(&*object)?;
    set_path(&mut encoded, &field, value.clone())?;
    *object = serde_json::from_value(encoded)?;
    Ok(())
}
fn set_path(target: &mut Value, path: &str, value: Value) -> Result<()> {
    let parts: Vec<_> = path.split('.').collect();
    if parts.is_empty()
        || parts.len() > 32
        || parts.iter().any(|part| {
            part.is_empty() || matches!(*part, "__proto__" | "prototype" | "constructor")
        })
    {
        return Err(invalid("디자인 경로 오류"));
    }
    let mut current = target;
    for part in &parts[..parts.len() - 1] {
        if !current.is_object() {
            *current = json!({});
        }
        current = current
            .as_object_mut()
            .unwrap()
            .entry((*part).to_owned())
            .or_insert_with(|| json!({}));
    }
    if !current.is_object() {
        *current = json!({});
    }
    current[parts[parts.len() - 1]] = value;
    Ok(())
}
fn apply_bindings(
    object: &mut Object,
    index: &HashMap<&str, &Object>,
    theme: &Value,
    issues: &mut Vec<String>,
) -> Result<()> {
    let Some(bindings) = object.data["design"]["bindings"].as_object().cloned() else {
        return Ok(());
    };
    for (path, id) in bindings {
        if let Some(id) = id.as_str() {
            let path = path.replace("%2E", ".");
            let expected = if path == "visible" {
                "boolean"
            } else if path == "color" || path.ends_with(".color") || path.ends_with(".foreground") {
                "color"
            } else if path == "text" || path.ends_with(".family") || path.ends_with(".icon") {
                "string"
            } else {
                "number"
            };
            match variable(id, index, theme, expected, &mut HashSet::new()) {
                Ok(value) => {
                    if path == "visible" {
                        object.data["hidden"] = json!(!value.as_bool().unwrap_or(true));
                    } else if let Err(error) = apply_override(object, &path, &value) {
                        issues.push(error.to_string());
                    }
                }
                Err(error) => issues.push(error.to_string()),
            }
        }
    }
    Ok(())
}
/// Resolve the same typed theme/alias contract used by canvas bindings. This
/// reads a document snapshot without generating CRDT state or mutating it.
pub fn resolve_variable(
    objects: &[Object],
    id: &str,
    theme: &Value,
    expected: &str,
) -> Result<Value> {
    if objects.len() > 5000
        || !theme.is_object()
        || !matches!(expected, "number" | "color" | "boolean" | "string")
    {
        return Err(invalid("변수 조회 입력 형식 오류"));
    }
    let index: HashMap<&str, &Object> = objects
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    if index.len() != objects.len() {
        return Err(invalid("중복 오브젝트 ID"));
    }
    variable(id, &index, theme, expected, &mut HashSet::new())
}
fn variable(
    id: &str,
    index: &HashMap<&str, &Object>,
    theme: &Value,
    expected: &str,
    trail: &mut HashSet<String>,
) -> Result<Value> {
    if !trail.insert(id.into()) || trail.len() > 64 {
        return Err(invalid("변수 별칭 순환"));
    }
    let object = index
        .get(id)
        .filter(|object| object.kind == "variable")
        .ok_or_else(|| invalid("변수 원본이 없습니다"))?;
    let definition = &object.data["variable"];
    if definition["type"] != expected {
        return Err(invalid("바인딩과 변수의 타입이 일치하지 않습니다"));
    }
    let mut value = definition["value"].clone();
    if let Some(values) = definition["values"].as_object() {
        let mut values: Vec<_> = values.values().collect();
        values.sort_by(|a, b| number(&a["order"], 0.).total_cmp(&number(&b["order"], 0.)));
        for candidate in values {
            if candidate["when"]
                .as_object()
                .is_some_and(|when| when.iter().all(|(axis, value)| &theme[axis] == value))
            {
                value = candidate["value"].clone();
            }
        }
    }
    if let Some(alias) = value["alias"].as_str() {
        return variable(alias, index, theme, expected, trail);
    }
    let valid = match definition["type"].as_str() {
        Some("number") => value.as_f64().is_some_and(f64::is_finite),
        Some("boolean") => value.is_boolean(),
        Some("string" | "color") => value.is_string(),
        _ => false,
    };
    if valid {
        Ok(value)
    } else {
        Err(invalid("변수 값의 타입이 유효하지 않습니다"))
    }
}
fn translate(node: &mut ResolvedObject, x: f64, y: f64) {
    let dx = x - node.object.x;
    let dy = y - node.object.y;
    node.object.x = x;
    node.object.y = y;
    for child in &mut node.children {
        translate(child, child.object.x + dx, child.object.y + dy);
    }
}
fn layout_node(node: &mut ResolvedObject) {
    let settings = layout(&node.object).clone();
    if !settings.is_object() {
        return;
    }
    let [pt, pr, pb, pl] = padding(&settings["padding"]);
    let gap = number(&settings["gap"], 0.).max(0.);
    let flow: Vec<usize> = node
        .children
        .iter()
        .enumerate()
        .filter(|(_, child)| !hidden(&child.object) && layout(&child.object)["absolute"] != true)
        .map(|(i, _)| i)
        .collect();
    let direction = settings["direction"].as_str().unwrap_or("none");
    if direction == "none" {
        if settings["widthMode"] == "hug" && !flow.is_empty() {
            node.object.width = flow
                .iter()
                .map(|&i| {
                    let child = &node.children[i].object;
                    child.x - node.object.x + child.width + pr
                })
                .fold(1., f64::max);
        }
        if settings["heightMode"] == "hug" && !flow.is_empty() {
            node.object.height = flow
                .iter()
                .map(|&i| {
                    let child = &node.children[i].object;
                    child.y - node.object.y + child.height + pb
                })
                .fold(1., f64::max);
        }
        return;
    }
    let horizontal = direction == "horizontal";
    let (main_mode, cross_mode) = if horizontal {
        ("widthMode", "heightMode")
    } else {
        ("heightMode", "widthMode")
    };
    let main = |o: &Object| if horizontal { o.width } else { o.height };
    let cross = |o: &Object| if horizontal { o.height } else { o.width };
    let (main_pad, cross_pad) = if horizontal {
        (pl + pr, pt + pb)
    } else {
        (pt + pb, pl + pr)
    };
    let fixed: Vec<_> = flow
        .iter()
        .copied()
        .filter(|&i| layout(&node.children[i].object)[main_mode] != "fill")
        .collect();
    let fixed_main = fixed
        .iter()
        .map(|&i| main(&node.children[i].object))
        .sum::<f64>()
        + flow.len().saturating_sub(1) as f64 * gap;
    if settings[main_mode] == "hug" && !fixed.is_empty() {
        if horizontal {
            node.object.width = (fixed_main + main_pad).max(1.);
        } else {
            node.object.height = (fixed_main + main_pad).max(1.);
        }
    }
    let measured: Vec<_> = flow
        .iter()
        .copied()
        .filter(|&i| layout(&node.children[i].object)[cross_mode] != "fill")
        .collect();
    if settings[cross_mode] == "hug" && !measured.is_empty() {
        let size = measured
            .iter()
            .map(|&i| cross(&node.children[i].object))
            .fold(1., f64::max)
            + cross_pad;
        if horizontal {
            node.object.height = size;
        } else {
            node.object.width = size;
        }
    }
    let inner_main = (main(&node.object) - main_pad).max(1.);
    let inner_cross = (cross(&node.object) - cross_pad).max(1.);
    let fills = flow
        .iter()
        .filter(|&&i| layout(&node.children[i].object)[main_mode] == "fill")
        .count();
    let share = ((inner_main - fixed_main) / fills.max(1) as f64).max(1.);
    for &i in &flow {
        let child = &mut node.children[i];
        if layout(&child.object)[main_mode] == "fill" {
            if horizontal {
                child.object.width = share;
            } else {
                child.object.height = share;
            }
        }
        if layout(&child.object)[cross_mode] == "fill" || settings["align"] == "stretch" {
            if horizontal {
                child.object.height = inner_cross;
            } else {
                child.object.width = inner_cross;
            }
        }
        layout_node(child);
    }
    let remaining = inner_main
        - flow
            .iter()
            .map(|&i| main(&node.children[i].object))
            .sum::<f64>()
        - gap * flow.len().saturating_sub(1) as f64;
    let mut start = 0.;
    let mut spacing = gap;
    match settings["justify"].as_str() {
        Some("center") => start = remaining / 2.,
        Some("end") => start = remaining,
        Some("space-between") if flow.len() > 1 && remaining > 0. => {
            spacing += remaining / (flow.len() - 1) as f64
        }
        Some("space-around") if !flow.is_empty() && remaining > 0. => {
            spacing += remaining / flow.len() as f64;
            start = remaining / (flow.len() * 2) as f64;
        }
        _ => {}
    }
    let mut cursor = start;
    for i in flow {
        let child = &mut node.children[i];
        let delta = inner_cross - cross(&child.object);
        let offset = match settings["align"].as_str() {
            Some("center") => delta / 2.,
            Some("end") => delta,
            _ => 0.,
        };
        translate(
            child,
            node.object.x + pl + if horizontal { cursor } else { offset },
            node.object.y + pt + if horizontal { offset } else { cursor },
        );
        cursor += main(&child.object) + spacing;
    }
}
pub fn flatten_layout(nodes: &[ResolvedObject]) -> Vec<Object> {
    let mut out = Vec::new();
    fn visit(node: &ResolvedObject, out: &mut Vec<Object>) {
        if hidden(&node.object) {
            return;
        }
        out.push(node.object.clone());
        for child in &node.children {
            visit(child, out);
        }
    }
    for node in nodes {
        visit(node, &mut out);
    }
    out
}
pub fn layout_flattened(objects: &[Object]) -> Result<Vec<Object>> {
    Ok(flatten_layout(&compute_layout(objects)?))
}
/// Materialize an instance as independent ordinary document objects using the
/// current resolved layout. Returns one common undoable operation batch.
pub fn detach_instance(objects: &[Object], instance_id: &str) -> Result<Vec<wa_core::Operation>> {
    let roots = compute_layout(objects)?;
    fn find<'a>(nodes: &'a [ResolvedObject], id: &str) -> Option<&'a ResolvedObject> {
        for node in nodes {
            if node.object.id == id {
                return Some(node);
            }
            if let Some(found) = find(&node.children, id) {
                return Some(found);
            }
        }
        None
    }
    let root =
        find(&roots, instance_id).ok_or_else(|| invalid("분리할 인스턴스를 찾을 수 없습니다"))?;
    if root.object.kind != "instance" || root.object.data["__resolvedKind"].as_str().is_none() {
        return Err(invalid("유효한 원본을 가진 인스턴스만 분리할 수 있습니다"));
    }
    let mut generated = Vec::new();
    let mut mapping = HashMap::new();
    let mut contexts = HashMap::new();
    fn copy(
        node: &ResolvedObject,
        parent: Option<String>,
        root: bool,
        id: &str,
        out: &mut Vec<Object>,
        mapping: &mut HashMap<String, String>,
        contexts: &mut HashMap<String, String>,
    ) -> Result<()> {
        let new_id = if root {
            id.into()
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        // A source may appear multiple times through nested instances. Each
        // path has its own ID; virtual refs are recorded as well as source refs.
        mapping
            .entry(node.source_id.clone())
            .or_insert_with(|| new_id.clone());
        mapping.insert(node.object.id.clone(), new_id.clone());
        contexts.insert(
            new_id.clone(),
            if root {
                node.object.id.clone()
            } else {
                node.object
                    .id
                    .rsplit_once('/')
                    .map(|(parent, _)| parent)
                    .unwrap_or(&node.object.id)
                    .to_owned()
            },
        );
        let mut object = node.object.clone();
        object.id = new_id.clone();
        object.parent_id = parent;
        if object.kind == "instance" {
            object.kind = object.data["__resolvedKind"]
                .as_str()
                .unwrap_or("frame")
                .to_owned();
            if object.kind == "component" {
                object.kind = "frame".into();
            }
        }
        if let Some(data) = object.data.as_object_mut() {
            let scope = data
                .get("libraryMember")
                .filter(|value| value["namespace"] == "workanything.library-member.v1")
                .and_then(|value| value["libraryId"].as_str())
                .map(str::to_owned);
            for key in [
                "instance",
                "libraryMember",
                "__resolvedKind",
                "__resolvedTheme",
                "__resolvedChildren",
                "__resolvedIssues",
                "slotPath",
            ] {
                data.remove(key);
            }
            if let Some(scope) = scope {
                data.insert(
                    "libraryFontScope".into(),
                    json!({"namespace":"workanything.library-font.v1","scopeId":scope}),
                );
            }
        }
        if !root {
            if let Some(review) = object
                .data
                .get_mut("review")
                .filter(|v| v["namespace"] == "workanything.review.v1")
            {
                let comments = review["comments"].clone();
                let votes = review["votes"].clone();
                if comments.as_object().is_some_and(|v| !v.is_empty())
                    || votes.as_object().is_some_and(|v| !v.is_empty())
                {
                    review["imported"] = json!({"source":"detached-instance","verified":false,"comments":comments,"votes":votes});
                }
                review["comments"] = json!({});
                review["votes"] = json!({});
            }
        }
        out.push(object);
        for child in &node.children {
            copy(
                child,
                Some(new_id.clone()),
                false,
                id,
                out,
                mapping,
                contexts,
            )?;
        }
        Ok(())
    }
    copy(
        root,
        None,
        true,
        instance_id,
        &mut generated,
        &mut mapping,
        &mut contexts,
    )?;
    if let Some(original) = objects.iter().find(|o| o.id == instance_id) {
        generated[0].parent_id = original.parent_id.clone();
        if let Some(snapshot) = original.data.get("effectSnapshot") {
            generated[0].data["effectSnapshot"] = snapshot.clone();
        }
    }
    fn rewrite(value: &mut Value, key: &str, mapping: &HashMap<String, String>, context: &str) {
        if matches!(key, "review" | "script" | "scriptArchive") {
            return;
        }
        match value {
            Value::String(text)
                if [
                    "sourceId",
                    "fromId",
                    "toId",
                    "frameId",
                    "objectId",
                    "targetId",
                    "variableId",
                    "shaderId",
                    "componentId",
                    "alias",
                ]
                .contains(&key) =>
            {
                let mut prefix = Some(context);
                let mut resolved = None;
                while let Some(path) = prefix {
                    if let Some(next) = mapping.get(&format!("{path}/{text}")) {
                        resolved = Some(next.clone());
                        break;
                    }
                    prefix = path.rsplit_once('/').map(|(parent, _)| parent);
                }
                if let Some(next) = resolved.or_else(|| mapping.get(text).cloned()) {
                    *text = next;
                }
            }
            Value::Array(values) => {
                for value in values {
                    rewrite(value, key, mapping, context)
                }
            }
            Value::Object(values) => {
                for (key, value) in values {
                    rewrite(value, key, mapping, context)
                }
            }
            _ => {}
        }
    }
    for object in &mut generated {
        if !object.kind.starts_with("plugin:") {
            rewrite(
                &mut object.data,
                "",
                &mapping,
                contexts
                    .get(&object.id)
                    .map(String::as_str)
                    .unwrap_or(instance_id),
            );
        }
    }
    let original = objects
        .iter()
        .find(|object| object.id == instance_id)
        .ok_or_else(|| invalid("원본 인스턴스가 없습니다"))?;
    if original.data.get("instanceArchive").is_some() {
        return Err(invalid(
            "기존 instanceArchive 원문을 보존했습니다. 자동으로 덮어쓸 수 없습니다",
        ));
    }
    generated[0].content_version = original.content_version;
    // Retain the root's own opaque metadata. Only the explicitly unlinked
    // instance record, resolved design, and official library marker change.
    for (key, value) in original
        .data
        .as_object()
        .into_iter()
        .flat_map(|data| data.iter())
    {
        if matches!(key.as_str(), "instance" | "design")
            || (key == "libraryMember" && value["namespace"] == "workanything.library-member.v1")
        {
            continue;
        }
        generated[0].data[key] = value.clone();
    }
    if original.data.get("review").is_none() {
        generated[0].data.as_object_mut().unwrap().remove("review");
    }
    generated[0].data["instanceArchive"] =
        json!({"namespace":"workanything.instance-archive.v1","source":original});
    validate_objects(&generated)?;
    let mut operations = wa_core::builtin_conversion(original, &generated[0])?;
    operations.extend(
        generated
            .into_iter()
            .skip(1)
            .map(|object| wa_core::Operation::Create { object }),
    );
    Ok(operations)
}
