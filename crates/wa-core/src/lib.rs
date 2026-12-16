//! Shared document contract. CRDT bytes, not exported JSON, are the source of truth.
pub mod ade;
pub mod canvas_ide;
mod context;
pub mod design_foundation;
pub mod media_mime;
mod object_views;
mod progressive_ui;
pub mod ui_design;
pub mod ui_design_assets;
mod ui_design_context;
mod ui_scoped_change;
pub use context::{scoped_context, ContextDependency, ContextScope};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
pub use ui_scoped_change::{
    create as create_ui_scoped_change, review as review_ui_scoped_change, JsonSlot, UiChangeScope,
    UiDesignContextChange, UiScopedChangeEntry, UiScopedChangeV1, UiScopedConflict,
    UiScopedCreateOptions, UiScopedDifference, UiScopedGuard, UiScopedProposal, UiScopedReview,
};
use yrs::types::ToJson;
use yrs::updates::{decoder::Decode, encoder::Encode};
use yrs::{
    Any, Doc, GetString, Map, MapPrelim, MapRef, OffsetKind, Options, Out, ReadTxn, StateVector,
    Text, TextPrelim, Transact, Update,
};

pub const PROTOCOL_VERSION: u32 = 1;
pub const SCHEMA_VERSION: u32 = 1;
pub const MAX_STATE_BYTES: usize = 16 * 1024 * 1024;
pub const REVIEW_NAMESPACE: &str = "workanything.review.v1";
/// Known built-in kinds may change without replacing their CRDT identity.
/// Unknown/extension kinds remain preservable documents, but cannot use this
/// conversion path to bypass an extension's explicit migration contract.
pub fn is_builtin_kind(kind: &str) -> bool {
    matches!(
        kind,
        "sticky"
            | "markdown"
            | "design-system"
            | "code"
            | "mermaid"
            | "shape"
            | "frame"
            | "text"
            | "path"
            | "icon"
            | "component"
            | "instance"
            | "slot"
            | "section"
            | "emoji"
            | "image"
            | "table"
            | "json"
            | "jsonschema"
            | "openapi"
            | "request"
            | "terminal"
            | "database"
            | "git"
            | "workspace"
            | "browser"
            | "preview"
            | "html"
            | "native-window"
            | "decision"
            | "board"
            | "video"
            | "audio"
            | "pdf"
            | "script"
            | "shader"
            | "connector"
            | "ink"
            | "svg"
            | "font"
            | "library"
            | "variable"
            | "theme"
            | "ui-screen"
            | "ui-design"
            | "ide-project"
            | "ide-file"
            | "ide-view"
            | "ade"
    )
}

/// Minimum Unicode-boundary splice, expressed in the shared UTF-16 contract.
pub fn text_edit_operations(id: &str, before: &str, after: &str) -> Vec<Operation> {
    let prefix: usize = before
        .chars()
        .zip(after.chars())
        .take_while(|(a, b)| a == b)
        .map(|(c, _)| c.len_utf8())
        .sum();
    let suffix: usize = before[prefix..]
        .chars()
        .rev()
        .zip(after[prefix..].chars().rev())
        .take_while(|(a, b)| a == b)
        .map(|(c, _)| c.len_utf8())
        .sum();
    let index = before[..prefix].encode_utf16().count() as u32;
    let length = before[prefix..before.len() - suffix].encode_utf16().count() as u32;
    let insertion = &after[prefix..after.len() - suffix];
    let mut operations = Vec::new();
    if length > 0 {
        operations.push(Operation::TextDelete {
            id: id.into(),
            index,
            length,
        });
    }
    if !insertion.is_empty() {
        operations.push(Operation::TextInsert {
            id: id.into(),
            index,
            text: insertion.into(),
        });
    }
    operations
}

/// Explicit built-in conversion, retaining Object/Y.Text/review map identities.
pub fn builtin_conversion(before: &Object, after: &Object) -> Result<Vec<Operation>> {
    if before.id != after.id
        || before.content_version != after.content_version
        || !is_builtin_kind(&before.kind)
        || !is_builtin_kind(&after.kind)
    {
        return Err(Error("동일 ID·contentVersion의 내장 오브젝트만 종류를 전환할 수 있습니다. 확장/알 수 없는 원문은 보존합니다".into()));
    }
    if before.data.get("review") != after.data.get("review") {
        return Err(Error(
            "종류 전환은 기존 공동 의견 원문을 그대로 유지해야 합니다".into(),
        ));
    }
    validate_objects(std::slice::from_ref(after))?;
    let old = serde_json::to_value(before).map_err(|e| Error(e.to_string()))?;
    let new = serde_json::to_value(after).map_err(|e| Error(e.to_string()))?;
    let mut changes = serde_json::Map::new();
    for key in [
        "kind", "title", "x", "y", "width", "height", "z", "color", "parentId", "data",
    ] {
        if old[key] != new[key] {
            changes.insert(key.into(), new[key].clone());
        }
    }
    let mut operations = Vec::new();
    if !changes.is_empty() {
        operations.push(Operation::Patch {
            id: before.id.clone(),
            changes,
        });
    }
    operations.extend(text_edit_operations(&before.id, &before.text, &after.text));
    Ok(operations)
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct Error(pub String);
type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Object {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub z: f64,
    #[serde(default = "default_color")]
    pub color: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub text: String,
    #[serde(default = "empty_data")]
    pub data: Value,
    #[serde(default = "version")]
    pub content_version: u32,
}
fn default_color() -> String {
    "#fff4b8".into()
}
fn empty_data() -> Value {
    json!({})
}
fn version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Operation {
    Create {
        object: Object,
    },
    Patch {
        id: String,
        changes: serde_json::Map<String, Value>,
    },
    UiApply {
        id: String,
        change: UiScopedChangeV1,
        #[serde(
            default,
            rename = "designContext",
            skip_serializing_if = "Option::is_none",
            deserialize_with = "ui_scoped_change::optional_design_context"
        )]
        design_context: Option<UiDesignContextChange>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "design_foundation::optional_change"
        )]
        foundation: Option<design_foundation::FoundationChange>,
        #[serde(
            default,
            rename = "sourceGuard",
            skip_serializing_if = "Option::is_none",
            deserialize_with = "design_foundation::optional_source_guard"
        )]
        source_guard: Option<design_foundation::SourceGuard>,
    },
    Delete {
        id: String,
    },
    TextInsert {
        id: String,
        index: u32,
        text: String,
    },
    TextDelete {
        id: String,
        index: u32,
        length: u32,
    },
    /// Explicit CAS preparation of optional common metadata in a legacy object.
    /// It never replaces literal/foreign namespaces or authored entries.
    InitializeReview {
        id: String,
    },
    /// Explicit extension data transition. Server verifies the installed migration.
    Migrate {
        id: String,
        #[serde(rename = "fromVersion")]
        from_version: u32,
        #[serde(rename = "toVersion")]
        to_version: u32,
        #[serde(default, rename = "fromPackageVersion")]
        from_package_version: Option<String>,
        #[serde(rename = "toPackageVersion")]
        to_package_version: String,
        data: Value,
    },
    /// Resolved exclusively by the durable server against a trusted stored revision.
    Restore {
        #[serde(rename = "sourceRevision")]
        source_revision: String,
        reason: String,
        confirm: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Command {
    pub protocol_version: u32,
    pub schema_version: u32,
    pub idempotency_key: String,
    pub expected_revision: Option<String>,
    pub operations: Vec<Operation>,
}

pub fn new_doc() -> Doc {
    Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    })
}
pub fn load(bytes: &[u8]) -> Result<Doc> {
    if bytes.len() > MAX_STATE_BYTES {
        return Err(Error("문서 크기 제한 초과".into()));
    }
    let doc = new_doc();
    // Register the root type before decoding so validation sees a map.
    doc.get_or_insert_map("objects");
    if !bytes.is_empty() {
        let update = Update::decode_v1(bytes).map_err(|e| Error(e.to_string()))?;
        doc.transact_mut()
            .apply_update(update)
            .map_err(|e| Error(e.to_string()))?;
    }
    Ok(doc)
}
pub fn state(doc: &Doc) -> Vec<u8> {
    doc.transact()
        .encode_state_as_update_v1(&StateVector::default())
}
pub fn vector(doc: &Doc) -> StateVector {
    doc.transact().state_vector()
}
pub type ReviewTypeIds = std::collections::HashMap<String, Vec<Option<yrs::branch::BranchID>>>;
pub fn review_type_ids(bytes: &[u8]) -> Result<ReviewTypeIds> {
    let doc = load(bytes)?;
    let txn = doc.transact();
    let root = txn
        .get_map("objects")
        .ok_or_else(|| Error("objects 루트 누락".into()))?;
    let mut result = std::collections::HashMap::new();
    for (id, item) in root.iter(&txn) {
        let Out::YMap(item) = item else { continue };
        let Some(Out::YMap(data)) = item.get(&txn, "data") else {
            continue;
        };
        let Some(Out::YMap(review)) = data.get(&txn, "review") else {
            continue;
        };
        if !matches!(review.get(&txn,"namespace"),Some(Out::Any(Any::String(namespace)))if namespace.as_ref()==REVIEW_NAMESPACE)
        {
            continue;
        }
        let mut ids = vec![Some(review.as_ref().id())];
        for key in ["comments", "votes"] {
            ids.push(match review.get(&txn, key) {
                Some(Out::YMap(map)) => Some(map.as_ref().id()),
                _ => None,
            });
        }
        result.insert(id.to_string(), ids);
    }
    Ok(result)
}
pub fn diff(doc: &Doc, vector: &StateVector) -> Vec<u8> {
    doc.transact().encode_state_as_update_v1(vector)
}
pub fn objects(doc: &Doc) -> Result<Vec<Object>> {
    objects_impl(doc, false)
}
/// Only for auditing an explicit InitializeReview command. Missing default
/// child maps are tolerated while all existing shared types remain checked.
pub fn review_initialization_objects(doc: &Doc) -> Result<Vec<Object>> {
    objects_impl(doc, true)
}
fn objects_impl(doc: &Doc, allow_missing_defaults: bool) -> Result<Vec<Object>> {
    let txn = doc.transact();
    let map = txn
        .get_map("objects")
        .ok_or_else(|| Error("objects 루트 누락".into()))?;
    let mut result = Vec::new();
    for (key, item) in map.iter(&txn) {
        let Out::YMap(item) = item else {
            return Err(Error("오브젝트는 shared map이어야 합니다".into()));
        };
        let value: Value =
            serde_json::to_value(item.to_json(&txn)).map_err(|e| Error(e.to_string()))?;
        let object: Object = serde_json::from_value(value).map_err(|e| Error(e.to_string()))?;
        if key != object.id {
            return Err(Error("오브젝트 ID 불일치".into()));
        }
        if !matches!(item.get(&txn, "text"), Some(Out::YText(_))) {
            return Err(Error("본문은 CRDT text이어야 합니다".into()));
        }
        if official_review(&object.data).is_some() {
            let Some(Out::YMap(data)) = item.get(&txn, "data") else {
                return Err(Error("공통 검토 데이터는 shared map이어야 합니다".into()));
            };
            let Some(Out::YMap(review)) = data.get(&txn, "review") else {
                return Err(Error("공통 검토 데이터는 shared map이어야 합니다".into()));
            };
            for key in ["votes", "comments"] {
                match review.get(&txn, key) {
                    Some(Out::YMap(_)) => {}
                    None if allow_missing_defaults => {}
                    _ => return Err(Error("주석·투표는 독립 shared map이어야 합니다".into())),
                }
            }
        }
        result.push(object);
    }
    result.sort_by(|a, b| a.z.total_cmp(&b.z).then(a.id.cmp(&b.id)));
    Ok(result)
}
pub fn validate(doc: &Doc) -> Result<()> {
    let txn = doc.transact();
    for (key, _) in txn.root_refs() {
        if key != "objects" {
            return Err(Error(format!("지원하지 않는 문서 루트: {key}")));
        }
    }
    if txn.store().pending_update().is_some() {
        return Err(Error(
            "선행 변경이 누락되었습니다. 전체 상태로 재연결하세요".into(),
        ));
    }
    drop(txn);
    let items = objects(doc)?;
    validate_objects(&items)?;
    if state(doc).len() > MAX_STATE_BYTES {
        return Err(Error("문서 크기 제한 초과".into()));
    }
    Ok(())
}
/// Validate a model snapshot without constructing a fresh CRDT. Writers still
/// use `validate(Doc)` for roots, causal updates, shared types and state size.
pub fn validate_objects(items: &[Object]) -> Result<()> {
    if items.len() > 5000 {
        return Err(Error("오브젝트는 최대 5000개입니다".into()));
    }
    let mut index = std::collections::HashMap::with_capacity(items.len());
    for item in items {
        if index.insert(item.id.as_str(), item).is_some() {
            return Err(Error("중복 오브젝트 ID".into()));
        }
        ade::validate(item)?;
        object_views::validate(item)?;
        progressive_ui::validate(item)?;
        ui_design::validate(item)?;
        if item.id.is_empty()
            || item.id.len() > 128
            || item.kind.is_empty()
            || item.kind.len() > 128
            || item.title.len() > 4096
            || item.text.len() > 1_000_000
            || item.color.len() > 128
            || item.content_version == 0
            || !item.data.is_object()
            || serde_json::to_vec(&item.data).unwrap_or_default().len() > 1_000_000
        {
            return Err(Error("오브젝트 필드 제한 또는 형식 오류".into()));
        }
        if ![item.x, item.y, item.width, item.height, item.z]
            .into_iter()
            .all(|n| n.is_finite() && n.abs() <= 10_000_000.0)
            || item.width < 1.0
            || item.height < 1.0
        {
            return Err(Error("오브젝트 좌표·크기가 유효하지 않습니다".into()));
        }
    }
    canvas_ide::validate(items)?;
    let mut complete = std::collections::HashSet::new();
    for item in items {
        let mut parent = Some(item.id.as_str());
        let mut visited = std::collections::HashSet::new();
        while let Some(id) = parent {
            if complete.contains(id) {
                break;
            }
            if !visited.insert(id) {
                return Err(Error("부모 관계가 순환합니다".into()));
            }
            // Concurrent deletion detaches descendants visually; never resurrect the parent.
            parent = index.get(id).and_then(|p| p.parent_id.as_deref());
        }
        complete.extend(visited);
    }
    Ok(())
}
fn any(value: &Value) -> Result<Any> {
    Any::from_json(&value.to_string()).map_err(|e| Error(e.to_string()))
}
/// Common metadata has an explicit namespace so old extension payloads remain literal.
pub fn canonical_shared_data(value: &Value) -> Value {
    let mut value = value.clone();
    if let Some(map) = value.as_object_mut() {
        map.entry("review")
            .or_insert_with(|| json!({"namespace":REVIEW_NAMESPACE,"votes":{},"comments":{}}));
    }
    value
}
pub fn official_review(data: &Value) -> Option<&Value> {
    data.get("review")
        .filter(|review| review["namespace"] == REVIEW_NAMESPACE)
}
/// Reconcile individual map entries, retaining Y.Map identities and independent peer edits.
fn set_shared(map: &MapRef, txn: &mut yrs::TransactionMut, key: &str, value: &Value) -> Result<()> {
    if let Some(fields) = value.as_object() {
        let child = match map.get(txn, key) {
            Some(Out::YMap(child)) => child,
            _ => map.insert(txn, key, MapPrelim::default()),
        };
        let obsolete: Vec<String> = child
            .keys(txn)
            .filter(|k| !fields.contains_key(*k))
            .map(str::to_owned)
            .collect();
        for key in obsolete {
            child.remove(txn, &key);
        }
        for (key, value) in fields {
            set_shared(&child, txn, key, value)?;
        }
    } else {
        let same = map
            .get(txn, key)
            .and_then(|v| serde_json::to_value(v.to_json(txn)).ok())
            .is_some_and(|v| v == *value);
        if !same {
            map.insert(txn, key, any(value)?);
        }
    }
    Ok(())
}
fn write_object(map: &MapRef, txn: &mut yrs::TransactionMut, object: &Object) -> Result<()> {
    let item = match map.get(txn, &object.id) {
        Some(Out::YMap(item)) => item,
        _ => map.insert(txn, object.id.clone(), MapPrelim::default()),
    };
    let value = serde_json::to_value(object).map_err(|e| Error(e.to_string()))?;
    for (key, value) in value.as_object().unwrap() {
        if key == "text" {
            continue;
        }
        if key == "parentId" && value.is_null() {
            item.remove(txn, key);
        } else if key == "data" {
            set_shared(&item, txn, key, &canonical_shared_data(value))?;
        } else {
            set_shared(&item, txn, key, value)?;
        }
    }
    match item.get(txn, "text") {
        Some(Out::YText(body)) => {
            if body.get_string(txn) != object.text {
                let length = body.len(txn);
                body.remove_range(txn, 0, length);
                body.insert(txn, 0, &object.text);
            }
        }
        _ => {
            item.insert(txn, "text", TextPrelim::new(&object.text));
        }
    }
    Ok(())
}
/// Restore as fresh CRDT operations on the current document, never old-state replacement.
pub fn restore(bytes: &[u8], target: &[Object]) -> Result<(Vec<u8>, Vec<u8>, Vec<Object>)> {
    let doc = load(bytes)?;
    let sv = vector(&doc);
    let map = doc.get_or_insert_map("objects");
    {
        let mut txn = doc.transact_mut();
        let obsolete: Vec<String> = map
            .keys(&txn)
            .filter(|id| !target.iter().any(|o| o.id == *id))
            .map(str::to_owned)
            .collect();
        for id in obsolete {
            map.remove(&mut txn, &id);
        }
        for object in target {
            write_object(&map, &mut txn, object)?;
        }
    }
    validate(&doc)?;
    Ok((state(&doc), diff(&doc, &sv), objects(&doc)?))
}
fn find(map: &MapRef, txn: &yrs::TransactionMut, id: &str) -> Result<MapRef> {
    match map.get(txn, id) {
        Some(Out::YMap(item)) => Ok(item),
        _ => Err(Error(format!("오브젝트를 찾을 수 없습니다: {id}"))),
    }
}
/// Apply to an isolated candidate. Caller publishes only after validation and durable commit.
pub fn command(bytes: &[u8], cmd: &Command) -> Result<(Vec<u8>, Vec<u8>, Vec<Object>)> {
    if cmd.protocol_version != PROTOCOL_VERSION || cmd.schema_version != SCHEMA_VERSION {
        return Err(Error("지원하지 않는 프로토콜·스키마 버전".into()));
    }
    if cmd.operations.is_empty() || cmd.operations.len() > 1000 {
        return Err(Error("batch는 1~1000개 명령이어야 합니다".into()));
    }
    if cmd
        .operations
        .iter()
        .any(|operation| matches!(operation, Operation::InitializeReview { .. }))
        && (cmd.expected_revision.is_none()
            || !cmd
                .operations
                .iter()
                .all(|operation| matches!(operation, Operation::InitializeReview { .. })))
    {
        return Err(Error(
            "공동 의견 초기화는 expectedRevision이 있는 단독 초기화 batch가 필요합니다".into(),
        ));
    }
    let doc = load(bytes)?;
    let sv = vector(&doc);
    let map = doc.get_or_insert_map("objects");
    {
        let mut txn = doc.transact_mut();
        for op in &cmd.operations {
            match op {
                Operation::Create { object } => {
                    if map.contains_key(&txn, &object.id) {
                        return Err(Error("중복 오브젝트 ID".into()));
                    }
                    write_object(&map, &mut txn, object)?;
                }
                Operation::Patch { id, changes } => {
                    let item = find(&map, &txn, id)?;
                    for (key, value) in changes {
                        if ![
                            "kind", "title", "x", "y", "width", "height", "z", "color", "parentId",
                            "data",
                        ]
                        .contains(&key.as_str())
                        {
                            return Err(Error(format!("변경할 수 없는 속성: {key}")));
                        }
                        if key == "kind" {
                            let previous = item
                                .get(&txn, "kind")
                                .and_then(|value| serde_json::to_value(value.to_json(&txn)).ok())
                                .and_then(|value| value.as_str().map(str::to_owned));
                            if !previous.as_deref().is_some_and(is_builtin_kind)
                                || !value.as_str().is_some_and(is_builtin_kind)
                            {
                                return Err(Error("확장·알 수 없는 종류는 일반 Patch로 전환할 수 없습니다. 명시 migration과 원문 보존이 필요합니다".into()));
                            }
                            item.insert(&mut txn, key.as_str(), any(value)?);
                        } else if key == "parentId" && value.is_null() {
                            item.remove(&mut txn, key);
                        } else if key == "data" {
                            let previous = item
                                .get(&txn, "data")
                                .and_then(|value| serde_json::to_value(value.to_json(&txn)).ok());
                            if official_review(value).is_some()
                                && previous.as_ref().and_then(official_review).is_none()
                            {
                                return Err(Error("공동 의견 namespace는 InitializeReview 명령으로 먼저 준비하세요. 외래 원문은 자동 변환하지 않습니다".into()));
                            }
                            set_shared(&item, &mut txn, key, value)?;
                        } else {
                            item.insert(&mut txn, key.as_str(), any(value)?);
                        }
                    }
                }
                Operation::UiApply {
                    id,
                    change,
                    design_context,
                    foundation,
                    source_guard,
                } => {
                    let item = find(&map, &txn, id)?;
                    let value = serde_json::to_value(item.to_json(&txn))
                        .map_err(|error| Error(error.to_string()))?;
                    let object: Object =
                        serde_json::from_value(value).map_err(|error| Error(error.to_string()))?;
                    if id != &change.target_object_id {
                        return Err(Error("UI 변경의 오브젝트 ID가 다릅니다".into()));
                    }
                    if let Some(guard) = source_guard {
                        let source = find(&map, &txn, &guard.id)?;
                        let source: Object = serde_json::from_value(
                            serde_json::to_value(source.to_json(&txn))
                                .map_err(|error| Error(error.to_string()))?,
                        )
                        .map_err(|error| Error(error.to_string()))?;
                        design_foundation::verify_source(&source, guard)?;
                    }
                    design_foundation::check_change(
                        &object,
                        foundation.as_ref(),
                        source_guard.as_ref(),
                    )?;
                    let mut data =
                        ui_scoped_change::apply(&object, change, design_context.as_ref())?;
                    design_foundation::apply_marker(&mut data, foundation.as_ref());
                    let mut checked = object.clone();
                    checked.data = data.clone();
                    validate_objects(&[checked])?;
                    set_shared(&item, &mut txn, "data", &data)?;
                }
                Operation::Delete { id } => {
                    find(&map, &txn, id)?;
                    map.remove(&mut txn, id);
                }
                Operation::InitializeReview { id } => {
                    let item = find(&map, &txn, id)?;
                    let Some(Out::YMap(data)) = item.get(&txn, "data") else {
                        return Err(Error("오브젝트 data shared map이 필요합니다".into()));
                    };
                    let review=match data.get(&txn,"review"){
                        None=>{let review=data.insert(&mut txn,"review",MapPrelim::default());review.insert(&mut txn,"namespace",REVIEW_NAMESPACE);review},
                        Some(Out::YMap(review)) if review.get(&txn,"namespace").is_some_and(|value|serde_json::to_value(value.to_json(&txn)).ok()==Some(json!(REVIEW_NAMESPACE)))=>review,
                        _=>return Err(Error("외래 review namespace/null은 자동 초기화하지 않습니다. 원문을 보존했습니다".into()))
                    };
                    for key in ["votes", "comments"] {
                        match review.get(&txn, key) {
                            None => {
                                review.insert(&mut txn, key, MapPrelim::default());
                            }
                            Some(Out::YMap(_)) => {}
                            _ => {
                                return Err(Error(
                                    "공식 의견의 기존 literal 필드를 덮어쓰지 않았습니다".into(),
                                ))
                            }
                        }
                    }
                }
                Operation::Migrate {
                    id,
                    from_version,
                    to_version,
                    from_package_version,
                    to_package_version,
                    data,
                } => {
                    let item = find(&map, &txn, id)?;
                    let current: Object = serde_json::from_value(
                        serde_json::to_value(item.to_json(&txn))
                            .map_err(|e| Error(e.to_string()))?,
                    )
                    .map_err(|e| Error(e.to_string()))?;
                    if !current.kind.starts_with("plugin:")
                        || current.content_version != *from_version
                        || current.data.get("pluginVersion").and_then(Value::as_str)
                            != from_package_version.as_deref()
                    {
                        return Err(Error(
                            "확장 migration의 원본 버전이 일치하지 않습니다".into(),
                        ));
                    }
                    if *to_version == 0
                        || to_package_version.is_empty()
                        || to_package_version.len() > 128
                        || !data.is_object()
                    {
                        return Err(Error("확장 migration 대상 형식 오류".into()));
                    }
                    let mut data = data.clone();
                    data["pluginVersion"] = json!(to_package_version);
                    if let Some(review) = official_review(&current.data) {
                        data["review"] = review.clone();
                    } else if official_review(&data).is_some() {
                        return Err(Error("확장 migration은 공동 의견 namespace를 자동 생성하지 않습니다. InitializeReview를 먼저 실행하세요".into()));
                    }
                    set_shared(&item, &mut txn, "data", &data)?;
                    item.insert(&mut txn, "contentVersion", any(&json!(to_version))?);
                }
                Operation::TextInsert { id, index, text } => {
                    let item = find(&map, &txn, id)?;
                    let Some(Out::YText(body)) = item.get(&txn, "text") else {
                        return Err(Error("본문 누락".into()));
                    };
                    let content = body.get_string(&txn);
                    validate_utf16_boundary(&content, *index)?;
                    body.insert(&mut txn, *index, text);
                }
                Operation::Restore { .. } => {
                    return Err(Error(
                        "이력 복원은 서버의 관리자 확인·저장 이력 조회가 필요합니다".into(),
                    ))
                }
                Operation::TextDelete { id, index, length } => {
                    let item = find(&map, &txn, id)?;
                    let Some(Out::YText(body)) = item.get(&txn, "text") else {
                        return Err(Error("본문 누락".into()));
                    };
                    let content = body.get_string(&txn);
                    validate_utf16_boundary(&content, *index)?;
                    validate_utf16_boundary(
                        &content,
                        index
                            .checked_add(*length)
                            .ok_or_else(|| Error("범위 초과".into()))?,
                    )?;
                    body.remove_range(&mut txn, *index, *length);
                }
            }
        }
    }
    validate(&doc)?;
    Ok((state(&doc), diff(&doc, &sv), objects(&doc)?))
}
fn validate_utf16_boundary(text: &str, index: u32) -> Result<()> {
    let mut offset = 0;
    for c in text.chars() {
        if offset == index {
            return Ok(());
        }
        offset += c.len_utf16() as u32;
    }
    if offset == index {
        Ok(())
    } else {
        Err(Error("UTF-16 문자 경계를 벗어난 위치".into()))
    }
}
pub fn merge(bytes: &[u8], update: &[u8]) -> Result<(Vec<u8>, Vec<Object>)> {
    let doc = load(bytes)?;
    let update = Update::decode_v1(update).map_err(|e| Error(e.to_string()))?;
    doc.transact_mut()
        .apply_update(update)
        .map_err(|e| Error(e.to_string()))?;
    validate(&doc)?;
    Ok((state(&doc), objects(&doc)?))
}
pub fn state_vector_bytes(bytes: &[u8]) -> Result<Vec<u8>> {
    Ok(vector(&load(bytes)?).encode_v1())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Object {
        serde_json::from_value(
            json!({"id":"a","kind":"sticky","x":0,"y":0,"width":200,"height":120,"text":"한글🙂"}),
        )
        .unwrap()
    }
    fn cmd(operations: Vec<Operation>) -> Command {
        Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "test".into(),
            expected_revision: None,
            operations,
        }
    }
    #[test]
    fn builtin_conversion_retains_object_text_and_review_identity_and_refuses_extension_relabeling()
    {
        fn identities(bytes: &[u8]) -> Vec<String> {
            let doc = load(bytes).unwrap();
            let root = doc.get_or_insert_map("objects");
            let txn = doc.transact();
            let Some(Out::YMap(object)) = root.get(&txn, "a") else {
                panic!("object")
            };
            let Some(Out::YText(body)) = object.get(&txn, "text") else {
                panic!("text")
            };
            let body_branch: &yrs::branch::Branch = body.as_ref();
            vec![
                format!("{:?}", object.as_ref().id()),
                format!("{:?}", body_branch.id()),
            ]
        }
        let mut original = sample();
        original.data = json!({"opaque":{"namespace":"third-party","literal":[1,"보존"]}});
        let (before, _, objects) =
            command(&[], &cmd(vec![Operation::Create { object: original }])).unwrap();
        let original = &objects[0];
        let mut after = original.clone();
        after.kind = "component".into();
        after.text.push_str(" 추가");
        after.data["component"] = json!({"reusable":true});
        let operations = builtin_conversion(original, &after).unwrap();
        assert!(!operations
            .iter()
            .any(|op| matches!(op, Operation::Create { .. } | Operation::Delete { .. })));
        let (converted, _, objects) = command(&before, &cmd(operations)).unwrap();
        assert_eq!(identities(&before), identities(&converted));
        assert_eq!(
            review_type_ids(&before).unwrap(),
            review_type_ids(&converted).unwrap()
        );
        assert_eq!(objects[0].data["opaque"], original.data["opaque"]);
        assert_eq!(objects[0].text, after.text);
        let mut plugin = after.clone();
        plugin.kind = "plugin:example.counter".into();
        assert!(builtin_conversion(original, &plugin).is_err());
        assert!(command(
            &before,
            &cmd(vec![Operation::Patch {
                id: "a".into(),
                changes: serde_json::Map::from_iter([(
                    "kind".into(),
                    json!("plugin:example.counter")
                )])
            }])
        )
        .is_err());
        let mut unknown = original.clone();
        unknown.kind = "future-opaque".into();
        assert!(builtin_conversion(&unknown, &after).is_err());
    }
    #[test]
    fn pure_model_validation_reuses_policy_and_rejects_duplicate_ids_and_cycles() {
        let object = sample();
        assert!(validate_objects(&[object.clone(), object.clone()]).is_err());
        let mut a = object.clone();
        a.id = "a".into();
        a.parent_id = Some("b".into());
        let mut b = object;
        b.id = "b".into();
        b.parent_id = Some("a".into());
        assert!(validate_objects(&[a.clone(), b.clone()]).is_err());
        b.parent_id = Some("concurrently-deleted".into());
        assert!(validate_objects(&[a, b.clone()]).is_ok());
        b.width = f64::NAN;
        assert!(validate_objects(&[b]).is_err());
    }
    #[test]
    fn explicit_review_preparation_preserves_legacy_data_types_and_rejects_implicit_or_foreign_creation(
    ) {
        let (state, _, _) =
            command(&[], &cmd(vec![Operation::Create { object: sample() }])).unwrap();
        let doc = load(&state).unwrap();
        let root = doc.get_or_insert_map("objects");
        {
            let mut txn = doc.transact_mut();
            let Out::YMap(item) = root.get(&txn, "a").unwrap() else {
                panic!()
            };
            let Some(Out::YMap(data)) = item.get(&txn, "data") else {
                panic!()
            };
            data.remove(&mut txn, "review");
        }
        let original = super::state(&doc);
        let mut data = objects(&doc).unwrap()[0].data.clone();
        data["style"] = json!({"color":"blue"});
        let (_, _, edited) = command(
            &original,
            &cmd(vec![Operation::Patch {
                id: "a".into(),
                changes: serde_json::Map::from_iter([("data".into(), data.clone())]),
            }]),
        )
        .unwrap();
        assert!(edited[0].data.get("review").is_none());
        data["review"] = json!({"namespace":REVIEW_NAMESPACE,"comments":{},"votes":{}});
        assert!(command(
            &original,
            &cmd(vec![Operation::Patch {
                id: "a".into(),
                changes: serde_json::Map::from_iter([("data".into(), data)])
            }])
        )
        .is_err());
        assert!(command(
            &original,
            &cmd(vec![Operation::InitializeReview { id: "a".into() }])
        )
        .is_err());
        let mut initialize = cmd(vec![Operation::InitializeReview { id: "a".into() }]);
        initialize.expected_revision = Some("checked-authority-revision".into());
        let (prepared, delta, prepared_objects) = command(&original, &initialize).unwrap();
        assert!(delta.len() > 2);
        assert_eq!(prepared_objects[0].text, "한글🙂");
        assert!(official_review(&prepared_objects[0].data).is_some());
        assert_eq!(super::state(&doc), original);
        let prepared_doc = load(&prepared).unwrap();
        let prepared_root = prepared_doc.get_or_insert_map("objects");
        {
            let mut txn = prepared_doc.transact_mut();
            let Out::YMap(item) = prepared_root.get(&txn, "a").unwrap() else {
                panic!()
            };
            let Some(Out::YMap(data)) = item.get(&txn, "data") else {
                panic!()
            };
            let Some(Out::YMap(review)) = data.get(&txn, "review") else {
                panic!()
            };
            review.remove(&mut txn, "votes");
        }
        let partial = super::state(&prepared_doc);
        assert!(validate(&prepared_doc).is_err());
        assert!(review_initialization_objects(&prepared_doc).is_ok());
        assert!(command(&partial, &initialize).is_ok());
        let mut foreign = sample();
        foreign.data = json!({"review":null,"foreign":{"literal":"preserve"}});
        let (foreign, _, _) =
            command(&[], &cmd(vec![Operation::Create { object: foreign }])).unwrap();
        assert!(command(&foreign, &initialize).is_err());
        assert_eq!(
            objects(&load(&foreign).unwrap()).unwrap()[0].data["review"],
            Value::Null
        );
    }
    #[test]
    fn atomic_validation_and_unicode_boundaries() {
        let (bytes, _, _) =
            command(&[], &cmd(vec![Operation::Create { object: sample() }])).unwrap();
        assert!(command(
            &bytes,
            &cmd(vec![
                Operation::Patch {
                    id: "a".into(),
                    changes: serde_json::from_value(json!({"x":5})).unwrap()
                },
                Operation::Delete {
                    id: "missing".into()
                }
            ])
        )
        .is_err());
        assert_eq!(objects(&load(&bytes).unwrap()).unwrap()[0].x, 0.0);
        assert!(command(
            &bytes,
            &cmd(vec![Operation::TextInsert {
                id: "a".into(),
                index: 3,
                text: "x".into()
            }])
        )
        .is_err());
        let (_, _, o) = command(
            &bytes,
            &cmd(vec![Operation::TextInsert {
                id: "a".into(),
                index: 2,
                text: "!".into(),
            }]),
        )
        .unwrap();
        assert_eq!(o[0].text, "한글!🙂");
    }
    #[test]
    fn concurrent_text_and_independent_properties_converge() {
        let (base, _, _) =
            command(&[], &cmd(vec![Operation::Create { object: sample() }])).unwrap();
        let (a, da, _) = command(
            &base,
            &cmd(vec![Operation::TextInsert {
                id: "a".into(),
                index: 0,
                text: "A".into(),
            }]),
        )
        .unwrap();
        let (b, db, _) = command(
            &base,
            &cmd(vec![Operation::TextInsert {
                id: "a".into(),
                index: 0,
                text: "B".into(),
            }]),
        )
        .unwrap();
        let (_, ab) = merge(&a, &db).unwrap();
        let (_, ba) = merge(&b, &da).unwrap();
        assert_eq!(ab[0].text, ba[0].text);
        assert!(ab[0].text.contains('A') && ab[0].text.contains('B'));
    }
}
