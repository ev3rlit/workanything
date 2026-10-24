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
use std::collections::BTreeSet;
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
fn referenced_assets(value: &Value, ids: &mut BTreeSet<String>) {
    match value {
        Value::String(text) => {
            for segment in text.split("/api/assets/").skip(1) {
                let id: String = segment
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .collect();
                if !id.is_empty() {
                    ids.insert(id);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                referenced_assets(item, ids)
            }
        }
        Value::Object(items) => {
            for item in items.values() {
                referenced_assets(item, ids)
            }
        }
        _ => {}
    }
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
    );
    db.execute(
        "INSERT INTO snapshot_versions VALUES(?,?,?,?,?,?,?)",
        params![id, generation, revision, title, bytes, actor, store::now()],
    )?;
    let mut total = 0usize;
    for asset in ids {
        let data: Option<(String, String, Vec<u8>)> = db
            .query_row(
                "SELECT name,mime,bytes FROM assets WHERE id=? AND project_id=?",
                params![asset, project],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (name, mime, data) = data.ok_or_else(|| {
            ApiError::bad(
                "SNAPSHOT_ASSET",
                "참조 첨부가 없거나 이 프로젝트의 첨부가 아닙니다",
            )
        })?;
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
fn rewrite_assets(value: &mut Value, id: &str, generation: u32) {
    match value {
        Value::String(text) => {
            *text = text.replace(
                "/api/assets/",
                &format!("/api/snapshots/{id}/versions/{generation}/assets/"),
            )
        }
        Value::Array(items) => {
            for item in items {
                rewrite_assets(item, id, generation)
            }
        }
        Value::Object(items) => {
            for item in items.values_mut() {
                rewrite_assets(item, id, generation)
            }
        }
        _ => {}
    }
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
        rewrite_assets(&mut objects, id, generation);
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
