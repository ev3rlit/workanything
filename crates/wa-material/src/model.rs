use super::*;
use sha2::{Digest, Sha256};
use wa_core::Object;
pub fn stage_for_shader(shader: &Object, objects: &[Object], theme: &Value) -> Result<Stage> {
    if shader.kind != "shader" || shader.data["shader"]["namespace"] != "workanything.shader.v1" {
        return Err(bad("Shader 원본·namespace를 확인하세요"));
    }
    let mut uniforms = BTreeMap::new();
    if let Some(items) = shader.data["shader"]["uniforms"].as_object() {
        for item in items.values() {
            let name = item["name"]
                .as_str()
                .ok_or_else(|| bad("Shader 입력 이름이 없습니다"))?;
            if uniforms.contains_key(name) {
                return Err(bad("Shader 입력 이름이 중복되었습니다"));
            }
            let kind = item["type"].as_str().unwrap_or("number");
            let value = if let Some(id) = item["variableId"].as_str().filter(|s| !s.is_empty()) {
                wa_canvas::resolve_variable(objects, id, theme, kind)
                    .map_err(|e| bad(e.to_string()))?
            } else {
                item["value"].clone()
            };
            let value = match kind {
                "color" => {
                    let rgba = wa_canvas::color_rgba(
                        value
                            .as_str()
                            .ok_or_else(|| bad("색 입력은 CSS 색상이어야 합니다"))?,
                        1.,
                    )
                    .map_err(|e| bad(e.to_string()))?;
                    serde_json::json!(rgba)
                }
                "boolean" => {
                    if !value.is_boolean() {
                        return Err(bad("boolean 입력 타입을 확인하세요"));
                    }
                    value
                }
                "number" => {
                    let number = value
                        .as_f64()
                        .or_else(|| value.as_str().and_then(|s| s.parse::<f64>().ok()))
                        .filter(|v| v.is_finite())
                        .ok_or_else(|| bad("입력 숫자가 유한하지 않습니다"))?;
                    serde_json::json!(number)
                }
                _ => return Err(bad("Shader 입력 타입을 확인하세요")),
            };
            uniforms.insert(name.into(), value);
        }
    }
    let stage = Stage {
        source: shader.text.clone(),
        uniforms,
    };
    validate(&stage)?;
    Ok(stage)
}
fn clean(value: &Value) -> Value {
    match value {
        Value::Array(a) => Value::Array(a.iter().map(clean).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(key, _)| {
                    key.as_str() != "effectSnapshot"
                        && (!key.starts_with("__") || key.as_str() == "__resolvedTheme")
                })
                .filter(|(key, value)| {
                    !(key.as_str() == "parentId"
                        && value.is_null()
                        && map.get("id").is_some_and(Value::is_string)
                        && map.get("kind").is_some_and(Value::is_string)
                        && map.get("width").is_some_and(Value::is_number)
                        && map.get("height").is_some_and(Value::is_number))
                })
                .map(|(key, value)| (key.clone(), clean(value)))
                .collect(),
        ),
        _ => value.clone(),
    }
}
fn canonical(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(value) => value.to_string(),
        Value::Number(number) => {
            let mut buffer = ryu_js::Buffer::new();
            buffer.format(number.as_f64().unwrap_or(0.)).to_owned()
        }
        Value::String(value) => serde_json::to_string(value).unwrap(),
        Value::Array(values) => format!(
            "[{}]",
            values.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        Value::Object(values) => {
            let mut entries: Vec<_> = values.iter().collect();
            entries.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            format!(
                "{{{}}}",
                entries
                    .into_iter()
                    .map(|(key, value)| format!(
                        "{}:{}",
                        serde_json::to_string(key).unwrap(),
                        canonical(value)
                    ))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
    }
}
fn design(object: &Object) -> bool {
    !object.kind.starts_with("plugin:")
        && (matches!(
            object.kind.as_str(),
            "frame" | "component" | "instance" | "path" | "icon" | "slot"
        ) || object
            .data
            .get("design")
            .is_some_and(|v| !v.is_null() && v != &Value::Bool(false))
            || object
                .data
                .get("importStyle")
                .is_some_and(|v| !v.is_null() && v != &Value::Bool(false)))
}
pub fn effect_fingerprint(object: &Object, objects: &[Object]) -> Result<String> {
    effect_fingerprint_with_previews(object, objects, &[])
}
pub fn effect_fingerprint_with_previews(
    object: &Object,
    objects: &[Object],
    previews: &[Object],
) -> Result<String> {
    let resolved = wa_canvas::compute_layout_with_script_previews(objects, previews)
        .map_err(|e| bad(e.to_string()))?;
    fn find<'a>(
        nodes: &'a [wa_canvas::ResolvedObject],
        id: &str,
        _path: &str,
        _instance: Option<&str>,
    ) -> Option<(&'a wa_canvas::ResolvedObject, String, Option<String>)> {
        fn visit<'a>(
            node: &'a wa_canvas::ResolvedObject,
            id: &str,
            path: &str,
            instance: Option<&str>,
        ) -> Option<(&'a wa_canvas::ResolvedObject, String, Option<String>)> {
            let instance = if node.object.kind == "instance" {
                Some(node.object.id.as_str())
            } else {
                instance
            };
            if node.object.id == id {
                return Some((node, path.into(), instance.map(str::to_owned)));
            }
            for child in &node.children {
                let child_path = if path.is_empty() {
                    child.source_id.clone()
                } else {
                    format!("{path}/{}", child.source_id)
                };
                if let Some(found) = visit(child, id, &child_path, instance) {
                    return Some(found);
                }
            }
            None
        }
        for node in nodes {
            if let Some(found) = visit(node, id, "", None) {
                return Some(found);
            }
        }
        None
    }
    let mut ids = std::collections::HashSet::new();
    fn collect(object: &Object, ids: &mut std::collections::HashSet<String>) {
        for key in ["fills", "shaderEffects"] {
            for item in object.data["design"][key]
                .as_object()
                .into_iter()
                .flat_map(|v| v.values())
            {
                if let Some(id) = item["shaderId"].as_str() {
                    ids.insert(id.into());
                }
            }
        }
    }
    fn tree(
        node: &wa_canvas::ResolvedObject,
        ids: &mut std::collections::HashSet<String>,
        path: &str,
        instance: Option<&str>,
    ) -> Value {
        collect(&node.object, ids);
        let mut value = serde_json::to_value(&node.object).unwrap();
        value["children"] = Value::Array(
            node.children
                .iter()
                .map(|child| {
                    tree(
                        child,
                        ids,
                        &if path.is_empty() {
                            child.source_id.clone()
                        } else {
                            format!("{path}/{}", child.source_id)
                        },
                        instance,
                    )
                })
                .collect(),
        );
        value["sourceObjectId"] = serde_json::json!(node.source_id);
        value["sourcePath"] = serde_json::json!(if path.is_empty() { "$root" } else { path });
        value["issues"] = serde_json::json!(node.issues);
        if let Some(instance) = instance {
            value["instanceId"] = serde_json::json!(instance);
        }
        clean(&value)
    }
    let mut parent = object.parent_id.as_deref();
    let mut design_ancestor = false;
    for _ in 0..64 {
        let Some(id) = parent else {
            break;
        };
        let Some(ancestor) = objects.iter().find(|o| o.id == id) else {
            break;
        };
        if design(ancestor) {
            design_ancestor = true;
            break;
        }
        parent = ancestor.parent_id.as_deref();
    }
    let visual = if let Some((node, path, instance)) =
        find(&resolved, &object.id, "", None).filter(|_| design(object) || design_ancestor)
    {
        tree(node, &mut ids, &path, instance.as_deref())
    } else {
        collect(object, &mut ids);
        clean(&serde_json::to_value(object).map_err(|_| bad("효과 원문 직렬화 실패"))?)
    };
    let mut sources: Vec<_> = objects
        .iter()
        .filter(|o| ids.contains(&o.id) || matches!(o.kind.as_str(), "font" | "variable" | "theme"))
        .collect();
    sources.sort_by(|a, b| a.id.cmp(&b.id));
    let value = serde_json::json!({"object":visual,"sources":sources.iter().map(|o|serde_json::json!([o.id,o.text,clean(&o.data)])).collect::<Vec<_>>()});
    Ok(format!(
        "{:x}",
        Sha256::digest(canonical(&value).as_bytes())
    ))
}
