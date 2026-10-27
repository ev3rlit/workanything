//! Trusted history restoration and immutable, self-hosted snapshot publications.
use crate::*;
use axum::{
    extract::{Path, State},
    http::{header, HeaderValue},
    routing::{get, patch, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use wa_core::{Command, Object, Operation};

pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS snapshot_heads(id TEXT PRIMARY KEY,canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,visibility TEXT NOT NULL,ticket_hash TEXT,revoked INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL,created_by TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS snapshot_versions(snapshot_id TEXT NOT NULL REFERENCES snapshot_heads(id) ON DELETE CASCADE,generation INTEGER NOT NULL,source_revision TEXT NOT NULL,title TEXT NOT NULL,state BLOB NOT NULL,actor TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(snapshot_id,generation)); CREATE TABLE IF NOT EXISTS snapshot_assets(snapshot_id TEXT NOT NULL,generation INTEGER NOT NULL,asset_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,PRIMARY KEY(snapshot_id,generation,asset_id),FOREIGN KEY(snapshot_id,generation) REFERENCES snapshot_versions(snapshot_id,generation) ON DELETE CASCADE);")?;
    Ok(())
}
pub fn revision_state(db: &Connection, canvas: &str, revision: &str) -> ApiResult<Vec<u8>> {
    let state:Option<Vec<u8>>=db.query_row("SELECT state FROM canvases WHERE id=? AND revision=? UNION ALL SELECT state FROM history WHERE canvas_id=? AND revision=? LIMIT 1",params![canvas,revision,canvas,revision],|r|r.get(0)).optional()?;
    let state = state.ok_or_else(ApiError::not_found)?;
    crate::integrity::persisted_objects(&state)?;
    Ok(state)
}
pub fn restore_target(
    s: &Store,
    user: &str,
    canvas: &str,
    command: &Command,
) -> ApiResult<Option<(Vec<Object>, String)>> {
    if !command
        .operations
        .iter()
        .any(|op| matches!(op, Operation::Restore { .. }))
    {
        return Ok(None);
    }
    let [Operation::Restore {
        source_revision,
        reason,
        confirm,
    }] = command.operations.as_slice()
    else {
        return Err(ApiError::bad(
            "RESTORE_CONFIRMATION",
            "restore는 단독 명령이어야 합니다",
        ));
    };
    s.admin(user, &s.canvas_project(canvas)?)?;
    if command.protocol_version != 1
        || command.schema_version != 1
        || command.expected_revision.is_none()
        || !confirm
        || reason.trim().is_empty()
        || reason.len() > 1000
    {
        return Err(ApiError::bad(
            "RESTORE_CONFIRMATION",
            "이력 복원은 expectedRevision·이유·관리자의 confirm:true가 필요합니다",
        ));
    }
    let target = wa_core::objects(&wa_core::load(&revision_state(
        &s.db,
        canvas,
        source_revision,
    )?)?)?;
    Ok(Some((
        target,
        format!("restore {source_revision}: {}", reason.trim()),
    )))
}
pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/canvases/{canvas}/history/{revision}",
            get(history_version),
        )
        .route(
            "/canvases/{canvas}/history/{revision}/preview",
            post(preview),
        )
        .route("/canvases/{canvas}/snapshots", get(list).post(publish))
        .route("/snapshots/{id}", patch(update).delete(revoke))
        .route("/snapshots/{id}/ticket", post(rotate))
        .route("/snapshots/{id}/versions/{generation}", get(view))
        .route(
            "/snapshots/{id}/versions/{generation}/download",
            get(download),
        )
        .route(
            "/snapshots/{id}/versions/{generation}/assets/{asset}",
            get(asset),
        )
}
async fn history_version(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, revision)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.role(&user, &s.canvas_project(&canvas)?, false)?;
    let state = revision_state(&s.db, &canvas, &revision)?;
    let meta:Option<(String,String,String,i64)>=s.db.query_row("SELECT h.user_id,u.name,h.reason,h.created FROM history h JOIN users u ON u.id=h.user_id WHERE h.canvas_id=? AND h.revision=?",params![canvas,revision],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?;
    Ok(Json(
        json!({"revision":revision,"objects":wa_core::objects(&wa_core::load(&state)?)?,"authorship":meta.map(|(actor,name,reason,created)|json!({"actor":actor,"name":name,"reason":reason,"createdAt":created}))}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    #[serde(default)]
    reason: Option<String>,
}
async fn preview(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, revision)): Path<(String, String)>,
    Input(input): Input<Preview>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.role(&user, &s.canvas_project(&canvas)?, false)?;
    let current = s.canvas(&user, &canvas)?;
    let target = wa_core::objects(&wa_core::load(&revision_state(&s.db, &canvas, &revision)?)?)?;
    let current_objects: Vec<Object> =
        serde_json::from_value(current["objects"].clone()).map_err(|_| ApiError::internal())?;
    let indexed = |items: &[Object]| -> Value {
        Value::Object(
            items
                .iter()
                .map(|o| (o.id.clone(), serde_json::to_value(o).unwrap()))
                .collect(),
        )
    };
    let changes = json_patch::diff(&indexed(&current_objects), &indexed(&target));
    Ok(Json(
        json!({"sourceRevision":revision,"currentRevision":current["revision"],"changes":changes,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":store::id(),"expectedRevision":current["revision"],"operations":[{"type":"restore","sourceRevision":revision,"reason":input.reason.unwrap_or_else(||"버전 이력 복원".into()),"confirm":false}]}}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Publish {
    revision: Option<String>,
    #[serde(default = "members")]
    visibility: String,
    title: Option<String>,
}
fn members() -> String {
    "members".into()
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateSnapshot {
    revision: Option<String>,
    expected_generation: u32,
    title: Option<String>,
}
fn head(db: &Connection, id: &str) -> ApiResult<Value> {
    db.query_row("SELECT h.canvas_id,h.visibility,h.revoked,h.generation,h.created_by,h.created,h.updated,v.source_revision,v.title FROM snapshot_heads h JOIN snapshot_versions v ON v.snapshot_id=h.id AND v.generation=h.generation WHERE h.id=?",[id],|r|Ok(json!({"id":id,"canvasId":r.get::<_,String>(0)?,"visibility":r.get::<_,String>(1)?,"revoked":r.get::<_,bool>(2)?,"generation":r.get::<_,u32>(3)?,"createdBy":r.get::<_,String>(4)?,"createdAt":r.get::<_,i64>(5)?,"updatedAt":r.get::<_,i64>(6)?,"sourceRevision":r.get::<_,String>(7)?,"title":r.get::<_,String>(8)?}))).optional()?.ok_or_else(ApiError::not_found)
}
fn source(
    s: &Store,
    canvas: &str,
    revision: Option<&str>,
    title: Option<&str>,
) -> ApiResult<(String, String, Vec<u8>)> {
    let (current, original): (String, String) = s.db.query_row(
        "SELECT revision,title FROM canvases WHERE id=?",
        [canvas],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let revision = revision.unwrap_or(&current).to_owned();
    let title = title.unwrap_or(&original).to_owned();
    store::valid_title(&title)?;
    let bytes = revision_state(&s.db, canvas, &revision)?;
    Ok((revision, title, bytes))
}
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum SnapshotAssetReference {
    Current(String),
    Frozen {
        snapshot: String,
        generation: u32,
        asset: String,
    },
}
fn stored_asset_reference(reference: &str) -> Option<SnapshotAssetReference> {
    let part = |value: &str| {
        !value.is_empty()
            && value.len() <= 128
            && value
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    };
    match reference.split('/').collect::<Vec<_>>().as_slice() {
        ["", "api", "assets", asset] if part(asset) => {
            Some(SnapshotAssetReference::Current((*asset).into()))
        }
        ["", "api", "snapshots", snapshot, "versions", generation, "assets", asset]
            if part(snapshot) && part(asset) =>
        {
            let generation = generation.parse::<u32>().ok().filter(|value| *value > 0)?;
            Some(SnapshotAssetReference::Frozen {
                snapshot: (*snapshot).into(),
                generation,
                asset: (*asset).into(),
            })
        }
        _ => None,
    }
}
fn frozen_asset_target(reference: &str, id: &str, generation: u32) -> String {
    match stored_asset_reference(reference) {
        Some(
            SnapshotAssetReference::Current(asset) | SnapshotAssetReference::Frozen { asset, .. },
        ) => format!("/api/snapshots/{id}/versions/{generation}/assets/{asset}"),
        None => reference.to_owned(),
    }
}
fn referenced_assets(value: &Value, ids: &mut BTreeSet<SnapshotAssetReference>) -> ApiResult<()> {
    match value {
        Value::String(text) => {
            for segment in text.split("/api/assets/").skip(1) {
                let id: String = segment
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .collect();
                if !id.is_empty() {
                    ids.insert(SnapshotAssetReference::Current(id));
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                referenced_assets(item, ids)?;
            }
        }
        Value::Object(items) => {
            if items.get("kind").and_then(Value::as_str) == Some("ui-design") {
                let object: Object = serde_json::from_value(value.clone()).map_err(|_| {
                    ApiError::bad("UI_DESIGN_ASSETS", "시안 자산 형식을 확인하세요")
                })?;
                for reference in wa_core::ui_design::asset_references(&object) {
                    ids.insert(stored_asset_reference(&reference).ok_or_else(|| {
                        ApiError::bad("SNAPSHOT_ASSET", "시안 첨부를 저장한 뒤 고정하세요")
                    })?);
                }
                for (key, value) in object.data.as_object().into_iter().flatten() {
                    if key != "uiDesign" {
                        referenced_assets(value, ids)?;
                    }
                }
                return Ok(());
            }
            let ui_screen = items.get("kind").and_then(Value::as_str) == Some("ui-screen");
            if ui_screen {
                let object: Object = serde_json::from_value(value.clone()).map_err(|_| {
                    ApiError::bad("UI_DESIGN_ASSETS", "UI 화면의 자산 문서 형식을 확인하세요")
                })?;
                for reference in wa_core::ui_design_assets::references(&object)
                    .map_err(|error| ApiError::bad("UI_DESIGN_ASSETS", &error.to_string()))?
                {
                    let reference = stored_asset_reference(&reference).ok_or_else(|| {
                        ApiError::bad(
                            "SNAPSHOT_ASSET",
                            "디자인 규칙 첨부를 이 프로젝트의 저장 첨부로 가져온 뒤 고정하세요",
                        )
                    })?;
                    ids.insert(reference);
                }
            }
            for (key, item) in items {
                if ui_screen && key == "data" {
                    if let Some(data) = item.as_object() {
                        for (field, value) in data {
                            if !["designContext", "progressiveUi", "designRuleAssets"]
                                .contains(&field.as_str())
                            {
                                referenced_assets(value, ids)?;
                            }
                        }
                    }
                    continue;
                }
                referenced_assets(item, ids)?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn add_version(
    db: &Connection,
    id: &str,
    generation: u32,
    project: &str,
    target: (&str, &str, &[u8]),
    actor: &str,
) -> ApiResult<()> {
    let (revision, title, bytes) = target;
    let objects = wa_core::objects(&wa_core::load(bytes)?)?;
    let mut ids = BTreeSet::new();
    referenced_assets(
        &serde_json::to_value(objects).map_err(|_| ApiError::internal())?,
        &mut ids,
    )?;
    db.execute(
        "INSERT INTO snapshot_versions VALUES(?,?,?,?,?,?,?)",
        params![id, generation, revision, title, bytes, actor, store::now()],
    )?;
    let mut total = 0usize;
    let mut copied = BTreeMap::<String, (String, String, Vec<u8>)>::new();
    for reference in ids {
        let (asset, data): (String, Option<(String, String, Vec<u8>)>) = match reference {
            SnapshotAssetReference::Current(asset) => {
                let data = db
                    .query_row(
                        "SELECT name,mime,bytes FROM assets WHERE id=? AND project_id=?",
                        params![asset, project],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .optional()?;
                (asset, data)
            }
            SnapshotAssetReference::Frozen {
                snapshot,
                generation,
                asset,
            } => {
                // The caller already administers this project. As with access(),
                // revoked heads are unavailable; the join prevents crossing projects.
                let data = db.query_row(
                    "SELECT a.name,a.mime,a.bytes FROM snapshot_assets a JOIN snapshot_heads h ON h.id=a.snapshot_id JOIN canvases c ON c.id=h.canvas_id WHERE a.snapshot_id=? AND a.generation=? AND a.asset_id=? AND h.revoked=0 AND c.project_id=?",
                    params![snapshot, generation, asset, project],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                ).optional()?;
                (asset, data)
            }
        };
        let (name, mime, data) = data.ok_or_else(|| {
            ApiError::bad(
                "SNAPSHOT_ASSET",
                "참조 첨부가 없거나 이 프로젝트의 첨부가 아닙니다",
            )
        })?;
        if let Some(previous) = copied.get(&asset) {
            if previous != &(name, mime, data) {
                return Err(ApiError::bad(
                    "SNAPSHOT_ASSET_CONFLICT",
                    "같은 첨부 ID의 서로 다른 고정 원문입니다. 원본 공유를 확인하세요",
                ));
            }
            continue;
        }
        total += data.len();
        if total > 100 * 1024 * 1024 {
            return Err(ApiError::bad(
                "SNAPSHOT_LIMIT",
                "한 고정 버전 첨부는 최대 100MiB입니다",
            ));
        }
        db.execute(
            "INSERT INTO snapshot_assets VALUES(?,?,?,?,?,?)",
            params![id, generation, asset, name, mime, data],
        )?;
        copied.insert(asset, (name, mime, data));
    }
    Ok(())
}
pub fn create(
    s: &mut Store,
    user: &str,
    canvas: &str,
    revision: Option<&str>,
    visibility: &str,
    title: Option<&str>,
) -> ApiResult<Value> {
    let project = s.canvas_project(canvas)?;
    s.admin(user, &project)?;
    if !["members", "ticket"].contains(&visibility) {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "visibility는 members 또는 ticket이어야 합니다",
        ));
    }
    let count: u32 = s.db.query_row(
        "SELECT count(*) FROM snapshot_heads WHERE canvas_id=?",
        [canvas],
        |r| r.get(0),
    )?;
    if count >= 100 {
        return Err(ApiError::bad(
            "SNAPSHOT_LIMIT",
            "캔버스당 고정 공유는 최대 100개입니다",
        ));
    }
    let (revision, title, bytes) = source(s, canvas, revision, title)?;
    let id = store::id();
    let ticket = (visibility == "ticket").then(|| format!("{}{}", store::id(), store::id()));
    let tx = s.db.transaction()?;
    tx.execute(
        "INSERT INTO snapshot_heads VALUES(?,?,?,?,0,1,?,?,?)",
        params![
            id,
            canvas,
            visibility,
            ticket.as_ref().map(|t| store::digest(t.as_bytes())),
            user,
            store::now(),
            store::now()
        ],
    )?;
    add_version(&tx, &id, 1, &project, (&revision, &title, &bytes), user)?;
    tx.commit()?;
    let mut result = json!({"ok":true,"snapshot":head(&s.db,&id)?});
    if let Some(ticket) = ticket {
        result["ticket"] = json!(ticket);
    }
    Ok(result)
}
async fn publish(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Publish>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(create(
        &mut s,
        &user,
        &canvas,
        input.revision.as_deref(),
        &input.visibility,
        input.title.as_deref(),
    )?))
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.role(&user, &s.canvas_project(&canvas)?, false)?;
    let mut stmt =
        s.db.prepare("SELECT id FROM snapshot_heads WHERE canvas_id=? ORDER BY created DESC")?;
    let ids = stmt
        .query_map([canvas], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(
        json!({"snapshots":ids.iter().map(|id|head(&s.db,id)).collect::<ApiResult<Vec<_>>>()?}),
    ))
}
pub fn advance(
    s: &mut Store,
    user: &str,
    id: &str,
    expected: u32,
    revision: Option<&str>,
    title: Option<&str>,
) -> ApiResult<Value> {
    let current = head(&s.db, id)?;
    let canvas = current["canvasId"].as_str().unwrap();
    let project = s.canvas_project(canvas)?;
    s.admin(user, &project)?;
    if current["revoked"] == true {
        return Err(ApiError::bad("SNAPSHOT_REVOKED", "회수된 공유입니다"));
    }
    if current["generation"] != expected {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "공유가 변경되었습니다. 다시 조회하세요",
        ));
    }
    if expected >= 100 {
        return Err(ApiError::bad(
            "SNAPSHOT_LIMIT",
            "공유당 고정 버전은 최대 100개입니다",
        ));
    }
    let (revision, title, bytes) = source(s, canvas, revision, title)?;
    let generation = expected + 1;
    let tx = s.db.transaction()?;
    add_version(
        &tx,
        id,
        generation,
        &project,
        (&revision, &title, &bytes),
        user,
    )?;
    tx.execute(
        "UPDATE snapshot_heads SET generation=?,updated=? WHERE id=?",
        params![generation, store::now(), id],
    )?;
    tx.commit()?;
    Ok(json!({"ok":true,"snapshot":head(&s.db,id)?}))
}
async fn update(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<UpdateSnapshot>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(advance(
        &mut s,
        &user,
        &id,
        input.expected_generation,
        input.revision.as_deref(),
        input.title.as_deref(),
    )?))
}
fn manage(s: &Store, user: &str, id: &str) -> ApiResult<Value> {
    let h = head(&s.db, id)?;
    s.admin(user, &s.canvas_project(h["canvasId"].as_str().unwrap())?)?;
    Ok(h)
}
async fn revoke(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    manage(&s, &user, &id)?;
    s.db.execute(
        "UPDATE snapshot_heads SET revoked=1,ticket_hash=NULL,updated=? WHERE id=?",
        params![store::now(), id],
    )?;
    Ok(Json(json!({"ok":true})))
}
async fn rotate(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let current = manage(&s, &user, &id)?;
    if current["revoked"] == true || current["visibility"] != "ticket" {
        return Err(ApiError::bad(
            "SNAPSHOT_TICKET",
            "활성 ticket 공유만 새 읽기 티켓을 발급할 수 있습니다",
        ));
    }
    let ticket = format!("{}{}", store::id(), store::id());
    s.db.execute(
        "UPDATE snapshot_heads SET ticket_hash=?,updated=? WHERE id=?",
        params![store::digest(ticket.as_bytes()), store::now(), id],
    )?;
    Ok(Json(json!({"ok":true,"ticket":ticket})))
}
pub fn access(s: &Store, h: &HeaderMap, id: &str) -> ApiResult<Value> {
    let current = head(&s.db, id)?;
    if current["revoked"] == true {
        return Err(ApiError::not_found());
    }
    if current["visibility"] == "ticket" {
        if let Some(ticket) = h
            .get("X-Snapshot-Ticket")
            .and_then(|v| v.to_str().ok())
            .filter(|v| v.len() <= 256)
        {
            let hash: Option<String> = s.db.query_row(
                "SELECT ticket_hash FROM snapshot_heads WHERE id=?",
                [id],
                |r| r.get(0),
            )?;
            if hash.as_deref() == Some(store::digest(ticket.as_bytes()).as_str()) {
                return Ok(current);
            }
        }
    }
    let user = auth(s, h)?;
    s.role(
        &user,
        &s.canvas_project(current["canvasId"].as_str().unwrap())?,
        false,
    )?;
    Ok(current)
}
fn rewrite_assets(value: &mut Value, id: &str, generation: u32) -> ApiResult<()> {
    match value {
        Value::String(text) => {
            *text = text.replace(
                "/api/assets/",
                &format!("/api/snapshots/{id}/versions/{generation}/assets/"),
            )
        }
        Value::Array(items) => {
            for item in items {
                rewrite_assets(item, id, generation)?;
            }
        }
        Value::Object(items) => {
            if items.get("kind").and_then(Value::as_str) == Some("ui-design") {
                let mut object: Object = serde_json::from_value(Value::Object(items.clone()))
                    .map_err(|_| {
                        ApiError::bad("UI_DESIGN_ASSETS", "시안 자산 형식을 확인하세요")
                    })?;
                wa_core::ui_design::remap_assets(&mut object, |reference| {
                    frozen_asset_target(reference, id, generation)
                });
                let data = items
                    .get_mut("data")
                    .and_then(Value::as_object_mut)
                    .ok_or_else(ApiError::internal)?;
                for (key, value) in data.iter_mut() {
                    if key != "uiDesign" {
                        rewrite_assets(value, id, generation)?;
                    }
                }
                data.insert("uiDesign".into(), object.data["uiDesign"].clone());
                return Ok(());
            }
            let ui_screen = items.get("kind").and_then(Value::as_str) == Some("ui-screen");
            if ui_screen {
                let mut object: Object = serde_json::from_value(Value::Object(items.clone()))
                    .map_err(|_| {
                        ApiError::bad("UI_DESIGN_ASSETS", "UI 화면의 자산 문서 형식을 확인하세요")
                    })?;
                wa_core::ui_design_assets::remap(&mut object, |reference| {
                    frozen_asset_target(reference, id, generation)
                })
                .map_err(|error| ApiError::bad("UI_DESIGN_ASSETS", &error.to_string()))?;
                if let Some(aliases) = object.data.get("designRuleAssets") {
                    items
                        .get_mut("data")
                        .and_then(Value::as_object_mut)
                        .ok_or_else(|| {
                            ApiError::bad("UI_DESIGN_ASSETS", "UI 화면 데이터를 확인하세요")
                        })?
                        .insert("designRuleAssets".into(), aliases.clone());
                }
            }
            for (key, item) in items.iter_mut() {
                if ui_screen && key == "data" {
                    if let Some(data) = item.as_object_mut() {
                        for (field, value) in data {
                            if !["designContext", "progressiveUi", "designRuleAssets"]
                                .contains(&field.as_str())
                            {
                                rewrite_assets(value, id, generation)?;
                            }
                        }
                    }
                    continue;
                }
                rewrite_assets(item, id, generation)?;
            }
        }
        _ => {}
    }
    Ok(())
}
pub fn version(
    s: &Store,
    h: &HeaderMap,
    id: &str,
    generation: u32,
    include_assets: bool,
) -> ApiResult<Value> {
    let current = access(s, h, id)?;
    let data:Option<(String,String,Vec<u8>,String,i64)>=s.db.query_row("SELECT source_revision,title,state,actor,created FROM snapshot_versions WHERE snapshot_id=? AND generation=?",params![id,generation],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional()?;
    let (revision, title, bytes, actor, created) = data.ok_or_else(ApiError::not_found)?;
    let mut objects = serde_json::to_value(crate::integrity::persisted_objects(&bytes)?)
        .map_err(|_| ApiError::internal())?;
    if !include_assets {
        rewrite_assets(&mut objects, id, generation)?;
    }
    let mut result = json!({"snapshot":{"id":id,"generation":generation,"sourceRevision":revision,"title":title,"createdBy":actor,"createdAt":created,"visibility":current["visibility"]},"readOnly":true,"objects":objects,"protocolVersion":1,"schemaVersion":1});
    if include_assets {
        let mut stmt=s.db.prepare("SELECT asset_id,name,mime,bytes FROM snapshot_assets WHERE snapshot_id=? AND generation=? ORDER BY asset_id")?;
        let assets=stmt.query_map(params![id,generation],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"mime":r.get::<_,String>(2)?,"base64":STANDARD.encode(r.get::<_,Vec<u8>>(3)?)})))?.collect::<Result<Vec<_>,_>>()?;
        result["assets"] = json!(assets);
    }
    Ok(result)
}
async fn view(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, generation)): Path<(String, u32)>,
) -> ApiResult<impl IntoResponse> {
    let s = app.store.lock().unwrap();
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
        ],
        Json(version(&s, &h, &id, generation, false)?),
    ))
}
async fn download(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, generation)): Path<(String, u32)>,
) -> ApiResult<impl IntoResponse> {
    let s = app.store.lock().unwrap();
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=workanything-snapshot.json",
            ),
        ],
        Json(version(&s, &h, &id, generation, true)?),
    ))
}
async fn asset(
    State(app): State<App>,
    h: HeaderMap,
    Path((id, generation, asset)): Path<(String, u32, String)>,
) -> ApiResult<Response> {
    let s = app.store.lock().unwrap();
    access(&s, &h, &id)?;
    let data:Option<(String,Vec<u8>)>=s.db.query_row("SELECT mime,bytes FROM snapshot_assets WHERE snapshot_id=? AND generation=? AND asset_id=?",params![id,generation,asset],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let (mime, bytes) = data.ok_or_else(ApiError::not_found)?;
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&mime).map_err(|_| ApiError::internal())?,
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

#[cfg(test)]
#[path = "snapshots_tests.rs"]
mod tests;

#[cfg(test)]
mod ui_rule_asset_tests {
    use super::*;
    #[test]
    fn ui_rule_asset_snapshot_maps_only_alias_targets_and_keeps_rule_hash() {
        let reference = "/api/assets/rule-image";
        let text = format!("![문화센터]({reference})\r\n`/api/assets/literal-only`\r\n");
        let context = json!({"format":"workanything.ui-design-context.v1","rules":{"rule":{"sourceRevision":null,"text":text,"sha256":store::digest(text.as_bytes())}}});
        let ui = json!({"catalog":{"version":"future"},"literal":"/api/assets/ui-literal"});
        let mut value = json!({"id":"ui","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"designContext":context,"progressiveUi":ui}});
        let mut ids = BTreeSet::new();
        referenced_assets(&value, &mut ids).unwrap();
        assert_eq!(
            ids,
            BTreeSet::from([SnapshotAssetReference::Current("rule-image".into())])
        );
        rewrite_assets(&mut value, "frozen", 3).unwrap();
        assert_eq!(value["data"]["designContext"], context);
        assert_eq!(value["data"]["progressiveUi"], ui);
        assert_eq!(
            value["data"]["designRuleAssets"]["aliases"][reference],
            "/api/snapshots/frozen/versions/3/assets/rule-image"
        );
    }
    #[test]
    fn ui_rule_asset_nested_snapshot_copies_bytes_and_checks_project_and_revocation() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE canvases(id TEXT PRIMARY KEY,project_id TEXT); CREATE TABLE snapshot_heads(id TEXT PRIMARY KEY,canvas_id TEXT,revoked INTEGER); CREATE TABLE snapshot_versions(snapshot_id TEXT,generation INTEGER,source_revision TEXT,title TEXT,state BLOB,actor TEXT,created INTEGER); CREATE TABLE snapshot_assets(snapshot_id TEXT,generation INTEGER,asset_id TEXT,name TEXT,mime TEXT,bytes BLOB,PRIMARY KEY(snapshot_id,generation,asset_id)); CREATE TABLE assets(id TEXT,project_id TEXT,name TEXT,mime TEXT,bytes BLOB); INSERT INTO canvases VALUES('source-canvas','project'); INSERT INTO snapshot_heads VALUES('source','source-canvas',0);").unwrap();
        db.execute(
            "INSERT INTO snapshot_assets VALUES('source',2,'rule-image','rule.png','image/png',?)",
            [b"immutable image".as_slice()],
        )
        .unwrap();
        let reference = "/api/assets/original-image";
        let frozen = "/api/snapshots/source/versions/2/assets/rule-image";
        let text = format!("![문화센터]({reference})\r\n");
        let object: Object = serde_json::from_value(json!({"id":"ui","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"progressiveUi":{"format":"workanything.progressive-ui.v1","screenId":"ui","catalog":{"id":"wa.shadcn.mockup","version":"1.1.0"},"theme":"light","ui":{"root":"root","elements":{"root":{"type":"Text","props":{"text":"화면"},"childOrder":{}}}},"interactions":{}},"designContext":{"format":"workanything.ui-design-context.v1","rules":{"rule":{"sourceRevision":null,"text":text,"sha256":store::digest(text.as_bytes())}}},"designRuleAssets":{"format":"workanything.ui-design-rule-assets.v1","aliases":{reference:frozen}}}})).unwrap();
        let (state, _, _) =
            wa_core::restore(&wa_core::state(&wa_core::new_doc()), &[object.clone()]).unwrap();
        add_version(&db, "copy", 1, "project", ("rev", "copy", &state), "actor").unwrap();
        let bytes: Vec<u8> = db.query_row("SELECT bytes FROM snapshot_assets WHERE snapshot_id='copy' AND generation=1 AND asset_id='rule-image'", [], |row| row.get(0)).unwrap();
        assert_eq!(bytes, b"immutable image");
        let mut rendered = serde_json::to_value(&object).unwrap();
        rewrite_assets(&mut rendered, "copy", 1).unwrap();
        assert_eq!(
            rendered["data"]["designContext"],
            object.data["designContext"]
        );
        assert_eq!(
            rendered["data"]["designRuleAssets"]["aliases"][reference],
            "/api/snapshots/copy/versions/1/assets/rule-image"
        );
        assert_eq!(
            add_version(
                &db,
                "foreign",
                1,
                "other-project",
                ("rev", "foreign", &state),
                "actor"
            )
            .unwrap_err()
            .code,
            "SNAPSHOT_ASSET"
        );
        db.execute("UPDATE snapshot_heads SET revoked=1 WHERE id='source'", [])
            .unwrap();
        assert_eq!(
            add_version(
                &db,
                "revoked",
                1,
                "project",
                ("rev", "revoked", &state),
                "actor"
            )
            .unwrap_err()
            .code,
            "SNAPSHOT_ASSET"
        );
        db.execute("DELETE FROM snapshot_assets WHERE snapshot_id='source'", [])
            .unwrap();
        let retained: Vec<u8> = db
            .query_row(
                "SELECT bytes FROM snapshot_assets WHERE snapshot_id='copy'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(retained, b"immutable image");
    }
}
