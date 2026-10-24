//! Version-pinned UI library definitions, local-change review, and explicit
//! update operations. Executable device objects are never admitted.
use crate::{
    asset_references, invalid, rebind_assets, remap_objects_with_mapping, validate_objects, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use wa_core::{Object, Operation};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryChange {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub local_modified: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreview {
    pub source: Value,
    pub library_id: String,
    pub namespace: String,
    pub before_record: Option<Value>,
    pub before_objects: BTreeMap<String, Value>,
    pub record: Value,
    pub objects: Vec<Object>,
    pub changes: Vec<LibraryChange>,
    pub warnings: Vec<String>,
}
fn library_member(object: &Object) -> bool {
    object.data["libraryMember"]["namespace"] == "workanything.library-member.v1"
}
fn comparable(object: &Object) -> Object {
    let mut object = object.clone();
    if library_member(&object) {
        object.data.as_object_mut().unwrap().remove("libraryMember");
    }
    if object.data["libraryFontScope"]["namespace"] == "workanything.library-font.v1" {
        object
            .data
            .as_object_mut()
            .unwrap()
            .remove("libraryFontScope");
    }
    if object.data["review"]["namespace"] == wa_core::REVIEW_NAMESPACE {
        object.data.as_object_mut().unwrap().remove("review");
    }
    object
}
fn canonical(value: &Value) -> Result<String> {
    let runtime =
        rquickjs::Runtime::new().map_err(|_| invalid("라이브러리 canonical JSON 생성 실패"))?;
    runtime.set_memory_limit(16 * 1024 * 1024);
    runtime.set_max_stack_size(256 * 1024);
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(250);
    runtime.set_interrupt_handler(Some(Box::new(move || {
        std::time::Instant::now() >= deadline
    })));
    let context = rquickjs::Context::full(&runtime)
        .map_err(|_| invalid("canonical JSON context 생성 실패"))?;
    let input = serde_json::to_string(value)?;
    let code=format!("JSON.stringify(JSON.parse({}),(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)",serde_json::to_string(&input)?);
    context.with(|ctx| {
        ctx.eval::<String, _>(code)
            .map_err(|_| invalid("라이브러리 JSON 크기·깊이 제한 초과"))
    })
}
fn fingerprint(
    object: &Object,
    mapping: &HashMap<String, String>,
    assets: &BTreeMap<String, String>,
) -> Result<String> {
    let inverse = mapping
        .iter()
        .map(|(source, local)| (local.clone(), source.clone()))
        .collect();
    let mut object = remap_objects_with_mapping(&[comparable(object)], 0., &inverse)?.remove(0);
    let reverse = assets
        .iter()
        .map(|(source, local)| (local.clone(), source.clone()))
        .collect();
    rebind_assets(std::slice::from_mut(&mut object), &reverse);
    let mut value = serde_json::to_value(object)?;
    if value["parentId"].is_null() {
        value.as_object_mut().unwrap().remove("parentId");
    }
    Ok(format!(
        "{:x}",
        Sha256::digest(canonical(&value)?.as_bytes())
    ))
}
pub fn collect_library(objects: &[Object]) -> Result<Vec<Object>> {
    validate_objects(objects)?;
    let mut selected: HashSet<String> = objects
        .iter()
        .filter(|o| {
            !library_member(o)
                && matches!(
                    o.kind.as_str(),
                    "component" | "variable" | "theme" | "font" | "shader"
                )
        })
        .map(|o| o.id.clone())
        .collect();
    loop {
        let before = selected.len();
        for object in objects {
            if object
                .parent_id
                .as_ref()
                .is_some_and(|id| selected.contains(id))
            {
                selected.insert(object.id.clone());
            }
        }
        // Include document references needed by reusable nodes, independent of
        // whether their definition lives at the root or in another library.
        fn refs(value: &Value, key: &str, out: &mut HashSet<String>) {
            if matches!(key, "review" | "script" | "scriptArchive") {
                return;
            }
            match value {
                Value::String(value)
                    if ["sourceId", "variableId", "shaderId", "alias"].contains(&key) =>
                {
                    out.insert(value.clone());
                }
                Value::Object(values) => {
                    for (key, value) in values {
                        if key == "bindings" {
                            for value in value.as_object().into_iter().flat_map(|v| v.values()) {
                                if let Some(id) = value.as_str() {
                                    out.insert(id.into());
                                }
                            }
                        } else {
                            refs(value, key, out)
                        }
                    }
                }
                Value::Array(values) => {
                    for value in values {
                        refs(value, key, out)
                    }
                }
                _ => {}
            }
        }
        let mut needed = HashSet::new();
        for object in objects.iter().filter(|o| selected.contains(&o.id)) {
            refs(&object.data, "", &mut needed);
        }
        for id in needed {
            if objects.iter().any(|o| o.id == id) {
                selected.insert(id);
            }
        }
        if selected.len() == before {
            break;
        }
    }
    let mut result = Vec::new();
    for object in objects.iter().filter(|o| selected.contains(&o.id)) {
        if ![
            "component",
            "instance",
            "frame",
            "slot",
            "text",
            "path",
            "icon",
            "image",
            "variable",
            "theme",
            "font",
            "shader",
        ]
        .contains(&object.kind.as_str())
        {
            return Err(invalid(
                "라이브러리에 실행·플러그인 오브젝트를 포함할 수 없습니다",
            ));
        }
        let mut object = comparable(object);
        if object
            .parent_id
            .as_ref()
            .is_some_and(|id| !selected.contains(id))
        {
            object.parent_id = None;
        }
        result.push(object);
    }
    if result.is_empty() {
        return Err(invalid("컴포넌트·변수·테마·폰트·Shader가 없는 문서입니다"));
    }
    Ok(result)
}
pub fn read_library_package(source: &str) -> Result<Value> {
    if source.len() > 16_000_000 {
        return Err(invalid("라이브러리는최대16MB입니다"));
    }
    let mut value: Value = serde_json::from_str(source)?;
    if value["format"] != "workanything.library.v1"
        || !value["title"].is_string()
        || !value["revision"].is_string()
    {
        return Err(invalid("지원하지 않는 라이브러리 형식입니다"));
    }
    let objects: Vec<Object> = serde_json::from_value(value["objects"].clone())?;
    value["objects"] = serde_json::to_value(collect_library(&objects)?)?;
    Ok(value)
}
pub fn preview_library(
    source: &Value,
    current: &[Object],
    namespace: &str,
    existing_id: Option<&str>,
) -> Result<LibraryPreview> {
    if source["format"] != "workanything.library.v1"
        || !source["title"].is_string()
        || !source["revision"].is_string()
    {
        return Err(invalid("지원하지 않는 라이브러리 형식입니다"));
    }
    if namespace.is_empty()
        || namespace.chars().count() > 48
        || !namespace
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-'))
    {
        return Err(invalid(
            "라이브러리 이름은1~48자 문자·숫자·밑줄·하이픈입니다",
        ));
    }
    let old = existing_id.and_then(|id| current.iter().find(|o| o.id == id && o.kind == "library"));
    if existing_id.is_some() && old.is_none() {
        return Err(invalid("갱신할 라이브러리 연결이 없습니다"));
    }
    if current.iter().any(|o| {
        o.kind == "library"
            && Some(o.id.as_str()) != existing_id
            && o.data["library"]["namespace"] == namespace
    }) {
        return Err(invalid("같은 이름의 라이브러리가 이미 있습니다"));
    }
    let before_record = old.map(|o| o.data["library"].clone());
    if before_record
        .as_ref()
        .is_some_and(|record| record["schemaVersion"] != 1)
    {
        return Err(invalid("지원하지 않는 라이브러리 기록 버전입니다"));
    }
    let library_id = existing_id
        .map(str::to_owned)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let raw: Vec<Object> = serde_json::from_value(source["objects"].clone())?;
    let raw = collect_library(&raw)?;
    let mut mapping: HashMap<String, String> = before_record
        .as_ref()
        .and_then(|r| r["mapping"].as_object())
        .map(|m| {
            m.iter()
                .filter_map(|(id, value)| value.as_str().map(|v| (id.clone(), v.into())))
                .collect()
        })
        .unwrap_or_default();
    for object in &raw {
        mapping
            .entry(object.id.clone())
            .or_insert_with(|| uuid::Uuid::new_v4().to_string());
    }
    let assets: BTreeMap<String, String> = before_record
        .as_ref()
        .and_then(|r| r["assets"].as_object())
        .map(|m| {
            m.iter()
                .filter_map(|(id, value)| value.as_str().map(|v| (id.clone(), v.into())))
                .collect()
        })
        .unwrap_or_default();
    let mut values = remap_objects_with_mapping(&raw, 0., &mapping)?;
    let families: HashMap<String, String> = raw
        .iter()
        .filter(|o| o.kind == "font")
        .filter_map(|o| {
            o.data["font"]["family"]
                .as_str()
                .map(|family| (family.into(), format!("{namespace}/{family}")))
        })
        .collect();
    for (object, source) in values.iter_mut().zip(&raw) {
        if object.data.get("libraryMember").is_some() && !library_member(object)
            || object.data.get("libraryFontScope").is_some()
                && object.data["libraryFontScope"]["namespace"] != "workanything.library-font.v1"
        {
            return Err(invalid(
                "라이브러리 예약 metadata가 다른 namespace에 사용되었습니다. 원문을 보존합니다",
            ));
        }
        object.data["libraryMember"] = json!({"namespace":"workanything.library-member.v1","libraryId":library_id,"sourceId":source.id});
        match object.kind.as_str() {
            "component" => object.title = format!("{namespace} / {}", object.title),
            "variable" => {
                let name = object.data["variable"]["name"]
                    .as_str()
                    .unwrap_or(&object.title)
                    .to_owned();
                object.data["variable"]["name"] = json!(format!("{namespace}/{name}"));
                if let Some(name) = object.data["cssToken"]["name"].as_str().map(str::to_owned) {
                    object.data["cssToken"]["name"] =
                        json!(format!("--{namespace}-{}", name.trim_start_matches("--")));
                }
            }
            "font" => {
                if let Some(family) = object.data["font"]["family"].as_str().map(str::to_owned) {
                    object.data["font"]["sourceFamily"] = json!(family);
                    object.data["font"]["family"] =
                        json!(families.get(&family).cloned().unwrap_or(family));
                }
            }
            _ => {}
        }
        if let Some(family) = object.data["design"]["typography"]["family"]
            .as_str()
            .and_then(|family| families.get(family))
            .cloned()
        {
            object.data["design"]["typography"]["family"] = json!(family);
        }
        rebind_assets(std::slice::from_mut(object), &assets);
    }
    let mut before_objects = BTreeMap::new();
    let mut hashes = before_record
        .as_ref()
        .and_then(|r| r["hashes"].as_object())
        .cloned()
        .unwrap_or_default();
    let mut changes = Vec::new();
    for (object, source) in values.iter().zip(&raw) {
        let old = current.iter().find(|o| o.id == object.id);
        let hash = fingerprint(object, &mapping, &assets)?;
        hashes.insert(source.id.clone(), json!(hash));
        let old_hash = old
            .map(|old| fingerprint(old, &mapping, &assets))
            .transpose()?;
        if let Some(old) = old {
            before_objects.insert(old.id.clone(), serde_json::to_value(old)?);
        }
        if old_hash.as_deref() != Some(&hash) {
            changes.push(LibraryChange {
                id: object.id.clone(),
                title: object.title.clone(),
                kind: if old.is_some() { "updated" } else { "added" }.into(),
                local_modified: old.is_some()
                    && before_record
                        .as_ref()
                        .and_then(|r| r["hashes"][&source.id].as_str())
                        != old_hash.as_deref(),
            });
        }
    }
    let raw_ids: HashSet<_> = raw.iter().map(|o| o.id.as_str()).collect();
    let removed: Vec<_> = mapping
        .keys()
        .filter(|id| !raw_ids.contains(id.as_str()))
        .cloned()
        .collect();
    for source_id in &removed {
        if let Some(old) = mapping
            .get(source_id)
            .and_then(|id| current.iter().find(|o| &o.id == id))
        {
            before_objects.insert(old.id.clone(), serde_json::to_value(old)?);
            let local = fingerprint(old, &mapping, &assets)?;
            changes.push(LibraryChange {
                id: old.id.clone(),
                title: old.title.clone(),
                kind: "removed".into(),
                local_modified: before_record
                    .as_ref()
                    .and_then(|r| r["hashes"][source_id].as_str())
                    != Some(&local),
            });
        }
    }
    let mut source_meta = source.clone();
    source_meta
        .as_object_mut()
        .ok_or_else(|| invalid("라이브러리 source 형식 오류"))?
        .remove("objects");
    let record = json!({"schemaVersion":1,"namespace":namespace,"source":source_meta,"mapping":mapping,"hashes":hashes,"assets":assets,"removed":removed,"updatedAt":chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis,true)});
    let mut warnings = Vec::new();
    if !removed.is_empty() {
        warnings.push(
            "원본에서 제거된 정의는 기존 인스턴스를 위해 고정 사본으로 보존하고 missing 표시합니다"
                .into(),
        );
    }
    if changes.iter().any(|change| change.local_modified) {
        warnings.push(
            "로컬 정의가 수정되었습니다. 덮어쓰기를 명시적으로 선택해야 갱신할 수 있습니다".into(),
        );
    }
    if !asset_references(&raw).is_empty() {
        warnings.push("원본 첨부는 인증하여 목적 프로젝트로 복제한 뒤 적용해야 합니다".into());
    }
    Ok(LibraryPreview {
        source: source.clone(),
        library_id,
        namespace: namespace.into(),
        before_record,
        before_objects,
        record,
        objects: values,
        changes,
        warnings,
    })
}
pub fn library_operations(
    current: &[Object],
    preview: &LibraryPreview,
    overwrite_local: bool,
) -> Result<Vec<Operation>> {
    let raw: Vec<Object> = serde_json::from_value(preview.source["objects"].clone())?;
    if asset_references(&raw)
        .iter()
        .any(|reference| preview.record["assets"].get(reference).is_none())
    {
        return Err(invalid(
            "원본 첨부를 인증하여 목적 프로젝트로 복제한 뒤 적용하세요",
        ));
    }
    let existing = current.iter().find(|o| o.id == preview.library_id);
    if existing.map(|o| &o.data["library"]) != preview.before_record.as_ref() {
        return Err(invalid(
            "라이브러리 연결이 변경되었습니다. diff를 다시 확인하세요",
        ));
    }
    for (id, before) in &preview.before_objects {
        if current
            .iter()
            .find(|o| &o.id == id)
            .map(serde_json::to_value)
            .transpose()?
            .as_ref()
            != Some(before)
        {
            return Err(invalid("미리보기 후 라이브러리 정의가 변경되었습니다"));
        }
    }
    if !overwrite_local && preview.changes.iter().any(|c| c.local_modified) {
        return Err(invalid("수정한 로컬 정의를 덮어쓸지 명시적으로 확인하세요"));
    }
    let mut operations = Vec::new();
    for object in &preview.objects {
        if let Some(old) = current.iter().find(|o| o.id == object.id) {
            let mut object = object.clone();
            if let Some(review) = old.data.get("review") {
                object.data["review"] = review.clone();
            }
            if old.kind != object.kind || old.content_version != object.content_version {
                operations.push(Operation::Delete { id: old.id.clone() });
                operations.push(Operation::Create { object });
                continue;
            }
            let mut value = serde_json::to_value(&object)?.as_object().unwrap().clone();
            for field in ["id", "kind", "text", "contentVersion"] {
                value.remove(field);
            }
            operations.push(Operation::Patch {
                id: object.id.clone(),
                changes: value,
            });
            if old.text != object.text {
                if !old.text.is_empty() {
                    operations.push(Operation::TextDelete {
                        id: object.id.clone(),
                        index: 0,
                        length: old.text.encode_utf16().count() as u32,
                    });
                }
                if !object.text.is_empty() {
                    operations.push(Operation::TextInsert {
                        id: object.id,
                        index: 0,
                        text: object.text,
                    });
                }
            }
        } else {
            operations.push(Operation::Create {
                object: object.clone(),
            });
        }
    }
    for source in preview.record["removed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if let Some(id) = preview.record["mapping"][source].as_str() {
            if let Some(old) = current.iter().find(|o| o.id == id) {
                let mut data = old.data.clone();
                data["libraryMember"]["missing"] = json!(true);
                operations.push(Operation::Patch {
                    id: id.into(),
                    changes: serde_json::Map::from_iter([("data".into(), data)]),
                });
            }
        }
    }
    let data = json!({"library":preview.record});
    if let Some(old) = existing {
        let mut next = old.data.clone();
        next["library"] = preview.record.clone();
        operations.push(Operation::Patch {
            id: old.id.clone(),
            changes: serde_json::Map::from_iter([
                ("title".into(), json!(preview.namespace)),
                ("data".into(), next),
            ]),
        });
    } else {
        operations.push(Operation::Create {
            object: Object {
                id: preview.library_id.clone(),
                kind: "library".into(),
                title: preview.namespace.clone(),
                x: 0.,
                y: 0.,
                width: 240.,
                height: 160.,
                z: 0.,
                color: "transparent".into(),
                parent_id: None,
                text: String::new(),
                data,
                content_version: 1,
            },
        });
    }
    let global = current
        .iter()
        .find(|object| object.kind == "theme" && !library_member(object));
    let mut theme = global
        .map(|object| object.data.clone())
        .unwrap_or_else(|| json!({"theme":{"axes":{},"selected":{}}}));
    let mut has_axes = false;
    for source in preview
        .objects
        .iter()
        .filter(|object| object.kind == "theme")
    {
        for (axis, values) in source.data["theme"]["axes"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.iter())
        {
            let Some(values) = values.as_array() else {
                return Err(invalid("라이브러리 테마 축 형식 오류"));
            };
            let mut existing = theme["theme"]["axes"][axis]
                .as_array()
                .cloned()
                .unwrap_or_default();
            for value in values {
                if value.as_str().is_none_or(|v| v.len() > 64) {
                    return Err(invalid("라이브러리 테마 값 형식 오류"));
                }
                if !existing.contains(value) {
                    existing.push(value.clone());
                }
            }
            if !existing.is_empty() {
                theme["theme"]["axes"][axis] = json!(existing);
                if theme["theme"]["selected"][axis].is_null() {
                    theme["theme"]["selected"][axis] = existing[0].clone();
                }
                has_axes = true;
            }
        }
    }
    if has_axes {
        if let Some(global) = global {
            operations.push(Operation::Patch {
                id: global.id.clone(),
                changes: serde_json::Map::from_iter([("data".into(), theme)]),
            });
        } else {
            operations.push(Operation::Create {
                object: Object {
                    id: uuid::Uuid::new_v4().to_string(),
                    kind: "theme".into(),
                    title: "문서 테마".into(),
                    x: 0.,
                    y: 0.,
                    width: 200.,
                    height: 80.,
                    z: 0.,
                    color: "transparent".into(),
                    parent_id: None,
                    text: String::new(),
                    data: theme,
                    content_version: 1,
                },
            });
        }
    }
    if operations.len() > 1000 {
        return Err(invalid(
            "이 라이브러리 갱신은 단일명령1000개한도를초과합니다",
        ));
    }
    Ok(operations)
}
pub fn library_rebind_assets(
    preview: &mut LibraryPreview,
    mapping: &BTreeMap<String, String>,
) -> Result<()> {
    for (source, target) in mapping {
        preview.record["assets"][source] = json!(target);
    }
    rebind_assets(&mut preview.objects, mapping);
    let ids: HashMap<_, _> = preview.record["mapping"]
        .as_object()
        .ok_or_else(|| invalid("라이브러리 ID 매핑 누락"))?
        .iter()
        .filter_map(|(source, target)| {
            target
                .as_str()
                .map(|target| (source.clone(), target.into()))
        })
        .collect();
    let assets = preview.record["assets"]
        .as_object()
        .unwrap()
        .iter()
        .filter_map(|(source, target)| {
            target
                .as_str()
                .map(|target| (source.clone(), target.into()))
        })
        .collect();
    for object in &preview.objects {
        if let Some(id) = object.data["libraryMember"]["sourceId"].as_str() {
            preview.record["hashes"][id] = json!(fingerprint(object, &ids, &assets)?);
        }
    }
    Ok(())
}
pub fn clear_library_operations(objects: &[Object], id: &str) -> Result<Vec<Operation>> {
    if !objects.iter().any(|o| o.id == id && o.kind == "library") {
        return Err(invalid("라이브러리 연결이 없습니다"));
    }
    let mut operations = Vec::new();
    for object in objects
        .iter()
        .filter(|o| o.data["libraryMember"]["libraryId"] == id && library_member(o))
    {
        let mut data = object.data.clone();
        data.as_object_mut().unwrap().remove("libraryMember");
        data["libraryFontScope"] = json!({"namespace":"workanything.library-font.v1","scopeId":id});
        operations.push(Operation::Patch {
            id: object.id.clone(),
            changes: serde_json::Map::from_iter([("data".into(), data)]),
        });
    }
    operations.push(Operation::Delete { id: id.into() });
    Ok(operations)
}
pub fn insert_library_component(
    objects: &[Object],
    source_id: &str,
    independent: bool,
    x: f64,
    y: f64,
) -> Result<Vec<Operation>> {
    let source = objects
        .iter()
        .find(|o| {
            o.id == source_id && o.kind == "component" && o.data["libraryMember"]["missing"] != true
        })
        .ok_or_else(|| invalid("삽입할 컴포넌트가 없습니다"))?;
    let instance = Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "instance".into(),
        title: source.title.clone(),
        x,
        y,
        width: source.width,
        height: source.height,
        z: objects.iter().map(|o| o.z).fold(0., f64::max) + 1.,
        color: source.color.clone(),
        parent_id: None,
        text: String::new(),
        data: json!({"instance":{"sourceId":source.id,"overrides":{}}}),
        content_version: 1,
    };
    if !independent {
        return Ok(vec![Operation::Create { object: instance }]);
    }
    let id = instance.id.clone();
    let mut all = objects.to_vec();
    all.push(instance);
    let mut operations = crate::detach_instance(&all, &id)?;
    operations.remove(0);
    for operation in &mut operations {
        if let Operation::Create { object } = operation {
            if let Some(design) = object.data["design"].as_object_mut() {
                design.remove("bindings");
                design.remove("slot");
            }
            object.data.as_object_mut().unwrap().remove("component");
            if object.kind == "slot" {
                object.kind = "frame".into();
            }
        }
    }
    Ok(operations)
}
