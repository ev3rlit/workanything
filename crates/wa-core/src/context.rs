//! Bounded document context shared by headless agents and the execution queue.
//! References remain literal; dependency expansion never performs network/filesystem IO.
use crate::{Error, Object, Result};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDependency {
    pub id: String,
    pub reason: String,
    pub editable: bool,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextScope {
    pub selected_ids: Vec<String>,
    pub editable_ids: Vec<String>,
    pub objects: Vec<Object>,
    pub dependencies: Vec<ContextDependency>,
    pub missing_dependencies: Vec<ContextDependency>,
    pub asset_refs: Vec<String>,
}
pub fn scoped_context(all: &[Object], selected: &[String]) -> Result<ContextScope> {
    if selected.len() > 5000 || all.len() > 5000 {
        return Err(Error("문맥 오브젝트 제한 초과".into()));
    }
    let index: BTreeMap<&str, &Object> = all.iter().map(|o| (o.id.as_str(), o)).collect();
    let selected: BTreeSet<String> = selected.iter().cloned().collect();
    if selected.iter().any(|id| !index.contains_key(id.as_str())) {
        return Err(Error("선택 오브젝트를 찾을 수 없습니다".into()));
    }
    let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for object in all {
        if let Some(parent) = object.parent_id.as_deref() {
            children.entry(parent).or_default().push(&object.id);
        }
    }
    let mut queue: VecDeque<(String, &str, bool, bool)> = selected
        .iter()
        .map(|id| (id.clone(), "selected", true, true))
        .collect();
    for theme in all
        .iter()
        .filter(|o| !selected.is_empty() && o.kind == "theme")
    {
        queue.push_back((theme.id.clone(), "theme", false, false));
    }
    let mut included: BTreeMap<String, ContextDependency> = BTreeMap::new();
    let mut editable = BTreeSet::new();
    let mut expanded = BTreeSet::new();
    let mut missing: BTreeMap<String, ContextDependency> = BTreeMap::new();
    while let Some((id, reason, can_edit, descendants)) = queue.pop_front() {
        let Some(object) = index.get(id.as_str()) else {
            missing.entry(id.clone()).or_insert(ContextDependency {
                id,
                reason: reason.into(),
                editable: false,
            });
            continue;
        };
        if can_edit {
            editable.insert(id.clone());
        }
        let fresh = !included.contains_key(&id);
        included.entry(id.clone()).or_insert(ContextDependency {
            id: id.clone(),
            reason: reason.into(),
            editable: can_edit,
        });
        if descendants && expanded.insert((id.clone(), can_edit)) {
            for child in children.get(id.as_str()).into_iter().flatten() {
                queue.push_back((
                    (*child).into(),
                    if can_edit {
                        "selected-descendant"
                    } else {
                        "component-descendant"
                    },
                    can_edit,
                    true,
                ));
            }
        }
        if !fresh || object.kind.starts_with("plugin:") {
            continue;
        }
        if object
            .data
            .pointer("/libraryMember/namespace")
            .and_then(Value::as_str)
            == Some("workanything.library-member.v1")
        {
            if let Some(library) = object
                .data
                .pointer("/libraryMember/libraryId")
                .and_then(Value::as_str)
            {
                queue.push_back((library.into(), "library-metadata", false, false));
            }
        }
        if object.kind == "instance" {
            if let Some(source) = object
                .data
                .pointer("/instance/sourceId")
                .and_then(Value::as_str)
            {
                queue.push_back((source.into(), "instance-source", false, true));
            }
        }
        for value in object
            .data
            .pointer("/design/bindings")
            .and_then(Value::as_object)
            .into_iter()
            .flat_map(|v| v.values())
        {
            if let Some(id) = value.as_str() {
                queue.push_back((id.into(), "variable-binding", false, false));
            }
        }
        for field in ["/design/fills", "/design/shaderEffects"] {
            for paint in object
                .data
                .pointer(field)
                .and_then(Value::as_object)
                .into_iter()
                .flat_map(|values| values.values())
            {
                if let Some(id) = paint.get("shaderId").and_then(Value::as_str) {
                    queue.push_back((id.into(), "shader-source", false, false));
                }
            }
        }
        if object.kind == "shader"
            && object
                .data
                .pointer("/shader/namespace")
                .and_then(Value::as_str)
                == Some("workanything.shader.v1")
        {
            for uniform in object
                .data
                .pointer("/shader/uniforms")
                .and_then(Value::as_object)
                .into_iter()
                .flat_map(|values| values.values())
            {
                if let Some(id) = uniform.get("variableId").and_then(Value::as_str) {
                    queue.push_back((id.into(), "shader-variable", false, false));
                }
            }
        }
        if object.kind == "variable" {
            let variable = &object.data["variable"];
            let values = std::iter::once(&variable["value"]).chain(
                variable["values"]
                    .as_object()
                    .into_iter()
                    .flat_map(|v| v.values().map(|v| &v["value"])),
            );
            for value in values {
                if let Some(alias) = value.get("alias").and_then(Value::as_str) {
                    queue.push_back((alias.into(), "variable-alias", false, false));
                }
            }
        }
        let scope = if object
            .data
            .pointer("/libraryMember/namespace")
            .and_then(Value::as_str)
            == Some("workanything.library-member.v1")
        {
            object
                .data
                .pointer("/libraryMember/libraryId")
                .and_then(Value::as_str)
        } else if object
            .data
            .pointer("/libraryFontScope/namespace")
            .and_then(Value::as_str)
            == Some("workanything.library-font.v1")
        {
            object
                .data
                .pointer("/libraryFontScope/scopeId")
                .and_then(Value::as_str)
        } else {
            None
        };
        let mut family = object
            .data
            .pointer("/design/typography/family")
            .or_else(|| object.data.pointer("/importStyle/font-family"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        if object.kind == "variable" {
            let variable = &object.data["variable"];
            for value in std::iter::once(&variable["value"]).chain(
                variable["values"]
                    .as_object()
                    .into_iter()
                    .flat_map(|values| values.values().map(|value| &value["value"])),
            ) {
                if let Some(text) = value.as_str() {
                    family.push(',');
                    family.push_str(text);
                }
            }
        }
        for font in all.iter().filter(|o| o.kind == "font") {
            let font_scope = if font
                .data
                .pointer("/libraryMember/namespace")
                .and_then(Value::as_str)
                == Some("workanything.library-member.v1")
            {
                font.data
                    .pointer("/libraryMember/libraryId")
                    .and_then(Value::as_str)
            } else if font
                .data
                .pointer("/libraryFontScope/namespace")
                .and_then(Value::as_str)
                == Some("workanything.library-font.v1")
            {
                font.data
                    .pointer("/libraryFontScope/scopeId")
                    .and_then(Value::as_str)
            } else {
                None
            };
            if scope.is_some() && scope == font_scope {
                queue.push_back((font.id.clone(), "scoped-font", false, false));
            }
            if font
                .data
                .pointer("/font/family")
                .and_then(Value::as_str)
                .is_some_and(|name| !name.is_empty() && family.contains(name))
            {
                queue.push_back((font.id.clone(), "font", false, false));
            }
        }
    }
    let objects: Vec<Object> = all
        .iter()
        .filter(|o| included.contains_key(&o.id))
        .cloned()
        .collect();
    let mut asset_refs = BTreeSet::new();
    fn assets(value: &Value, result: &mut BTreeSet<String>) {
        match value {
            Value::String(s) => {
                if s.strip_prefix("/api/assets/")
                    .is_some_and(|id| !id.is_empty() && !id.contains(['/', '?', '#']))
                {
                    result.insert(s.clone());
                }
            }
            Value::Array(a) => {
                for v in a {
                    assets(v, result)
                }
            }
            Value::Object(m) => {
                for v in m.values() {
                    assets(v, result)
                }
            }
            _ => (),
        }
    }
    for object in &objects {
        assets(&object.data, &mut asset_refs);
    }
    let dependencies = included
        .into_values()
        .filter(|d| !selected.contains(&d.id))
        .map(|mut d| {
            d.editable = editable.contains(&d.id);
            d
        })
        .collect();
    Ok(ContextScope {
        selected_ids: selected.into_iter().collect(),
        editable_ids: editable.into_iter().collect(),
        objects,
        dependencies,
        missing_dependencies: missing.into_values().collect(),
        asset_refs: asset_refs.into_iter().collect(),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object(id: &str, kind: &str, parent: Option<&str>, data: Value) -> Object {
        serde_json::from_value(json!({"id":id,"kind":kind,"parentId":parent,"x":0,"y":0,"width":100,"height":100,"data":data})).unwrap()
    }
    #[test]
    fn shader_dependencies_are_read_only_and_do_not_reinterpret_script_inputs() {
        let all = vec![
            object(
                "frame",
                "frame",
                None,
                json!({"design":{"fills":{"p":{"shaderId":"shader"}},"shaderEffects":{"fx":{"shaderId":"shader"}}}}),
            ),
            object(
                "shader",
                "shader",
                None,
                json!({"shader":{"namespace":"workanything.shader.v1","uniforms":{"speed":{"variableId":"speed"}}}}),
            ),
            object("speed", "variable", None, json!({"variable":{"value":2}})),
            object(
                "script",
                "script",
                None,
                json!({"script":{"namespace":"workanything.script.v1","values":{"sourceId":"shader","variableId":"speed"}}}),
            ),
        ];
        let scope = scoped_context(&all, &["frame".into()]).unwrap();
        assert_eq!(scope.editable_ids, vec!["frame"]);
        assert_eq!(scope.objects.len(), 3);
        assert!(scope
            .dependencies
            .iter()
            .any(|d| d.id == "shader" && d.reason == "shader-source" && !d.editable));
        assert!(scope
            .dependencies
            .iter()
            .any(|d| d.id == "speed" && d.reason == "shader-variable" && !d.editable));
        assert_eq!(
            scoped_context(&all, &["script".into()])
                .unwrap()
                .objects
                .len(),
            1
        );
    }
    #[test]
    fn selected_instance_expands_source_subtree_alias_library_font_theme_without_authorizing_dependency_edits(
    ) {
        let all = vec![
            object(
                "instance",
                "instance",
                None,
                json!({"instance":{"sourceId":"component"}}),
            ),
            object(
                "component",
                "component",
                None,
                json!({"libraryMember":{"namespace":"workanything.library-member.v1","libraryId":"library"}}),
            ),
            object(
                "label",
                "text",
                Some("component"),
                json!({"design":{"bindings":{"color":"v"},"typography":{"family":"LocalFont"}}}),
            ),
            object(
                "v",
                "variable",
                None,
                json!({"variable":{"value":{"alias":"base"}}}),
            ),
            object(
                "base",
                "variable",
                None,
                json!({"variable":{"value":"#fff"}}),
            ),
            object(
                "library",
                "library",
                None,
                json!({"library":{"source":{"revision":"pinned"},"mapping":{"upstream":"component"}}}),
            ),
            object(
                "font",
                "font",
                None,
                json!({"font":{"family":"LocalFont","url":"/api/assets/font-asset"}}),
            ),
            object("theme", "theme", None, json!({})),
            object("unrelated", "sticky", None, json!({})),
        ];
        let scope = scoped_context(&all, &["instance".into()]).unwrap();
        assert_eq!(scope.objects.len(), 8);
        assert_eq!(scope.editable_ids, vec!["instance"]);
        assert_eq!(scope.asset_refs, vec!["/api/assets/font-asset"]);
        assert!(scope
            .dependencies
            .iter()
            .any(|d| d.id == "label" && !d.editable));
        assert_eq!(
            scope
                .objects
                .iter()
                .find(|o| o.id == "library")
                .unwrap()
                .data["library"]["source"]["revision"],
            "pinned"
        );
    }
    #[test]
    fn frame_subtree_is_editable_but_missing_and_cyclic_alias_dependencies_are_explicit() {
        let all = vec![
            object("frame", "section", None, json!({})),
            object(
                "child",
                "shape",
                Some("frame"),
                json!({"design":{"bindings":{"fill":"v","size":"missing"}}}),
            ),
            object(
                "v",
                "variable",
                None,
                json!({"variable":{"value":{"alias":"v"}}}),
            ),
        ];
        let scope = scoped_context(&all, &["frame".into()]).unwrap();
        assert_eq!(scope.editable_ids, vec!["child", "frame"]);
        assert_eq!(scope.missing_dependencies.len(), 1);
        assert_eq!(scope.missing_dependencies[0].id, "missing");
        assert_eq!(scope.objects.len(), 3);
    }
    #[test]
    fn detached_font_scope_is_a_local_reference_and_opaque_plugin_markers_are_not_interpreted() {
        let all = vec![
            object(
                "label",
                "text",
                None,
                json!({"libraryFontScope":{"namespace":"workanything.library-font.v1","scopeId":"local-scope-not-object"},"design":{"typography":{"family":"Inter"}}}),
            ),
            object(
                "font",
                "font",
                None,
                json!({"libraryFontScope":{"namespace":"workanything.library-font.v1","scopeId":"local-scope-not-object"},"font":{"sourceFamily":"Inter","family":"scoped/Inter","url":"/api/assets/font"}}),
            ),
            object(
                "otherfont",
                "font",
                None,
                json!({"font":{"family":"other/Inter"}}),
            ),
            object(
                "plugin",
                "plugin:org.example",
                None,
                json!({"libraryMember":{"namespace":"workanything.library-member.v1","libraryId":"font"},"instance":{"sourceId":"otherfont"}}),
            ),
            object(
                "legacy",
                "sticky",
                None,
                json!({"libraryMember":{"libraryId":"font"}}),
            ),
        ];
        let scope = scoped_context(&all, &["label".into()]).unwrap();
        assert_eq!(scope.objects.len(), 2);
        assert!(scope.missing_dependencies.is_empty());
        assert_eq!(scope.dependencies[0].reason, "scoped-font");
        assert_eq!(
            scoped_context(&all, &["plugin".into()])
                .unwrap()
                .objects
                .len(),
            1
        );
        assert_eq!(
            scoped_context(&all, &["legacy".into()])
                .unwrap()
                .objects
                .len(),
            1
        );
    }
}
