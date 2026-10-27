//! Explicit, temporary relay for a browser-owned personal document. No account or disk mirror.
use crate::{store, ApiError, ApiResult, App, Input};
use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::HeaderMap,
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const LIMIT: usize = 16 * 1024 * 1024;
pub fn router() -> Router<App> {
    Router::new()
        .route("/ui-design/browser/connect", post(connect))
        .route("/ui-design/browser/pair", post(pair))
        .route("/ui-design/browser/status", get(status))
        .route("/ui-design/browser/{id}/poll", post(poll))
        .route("/ui-design/browser/{id}", axum::routing::delete(disconnect))
        .layer(DefaultBodyLimit::max(24 * 1024 * 1024))
}
fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TEMP TABLE IF NOT EXISTS browser_design_sessions(id TEXT PRIMARY KEY,owner_hash TEXT NOT NULL,pair_hash TEXT,cli_hash TEXT,pair_expires INTEGER NOT NULL,expires INTEGER NOT NULL,canvas_id TEXT NOT NULL,title TEXT NOT NULL,window_id TEXT NOT NULL,state BLOB NOT NULL,revision TEXT NOT NULL,selection TEXT NOT NULL,seq INTEGER NOT NULL);CREATE TEMP TABLE IF NOT EXISTS browser_design_requests(session_id TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,before_state BLOB NOT NULL,delta BLOB NOT NULL,status TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(session_id,key));")?;
    db.execute_batch("CREATE TEMP TABLE IF NOT EXISTS browser_design_lifecycle(id INTEGER PRIMARY KEY,started INTEGER NOT NULL);INSERT OR IGNORE INTO browser_design_lifecycle VALUES(1,0);")?;
    db.execute("DELETE FROM browser_design_requests WHERE session_id IN (SELECT id FROM browser_design_sessions WHERE expires<?)",[store::now()])?;
    db.execute(
        "DELETE FROM browser_design_sessions WHERE expires<?",
        [store::now()],
    )?;
    Ok(())
}
fn secret(value: &str) -> ApiResult<()> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(ApiError::bad(
            "BROWSER_LINK_INVALID",
            "연결 키 형식을 확인하세요",
        ));
    }
    Ok(())
}
fn decode(value: &str) -> ApiResult<Vec<u8>> {
    let bytes = STANDARD
        .decode(value)
        .map_err(|_| ApiError::bad("BROWSER_LINK_INVALID", "문서 변경 형식 오류"))?;
    if bytes.len() > LIMIT {
        return Err(ApiError::bad(
            "BROWSER_LINK_LIMIT",
            "개인 문서는 연결당 16MiB까지 지원합니다",
        ));
    }
    wa_core::objects(&wa_core::load(&bytes)?)?;
    Ok(bytes)
}
fn capacity(db: &Connection, except: &str, size: usize) -> ApiResult<()> {
    let used: i64 = db.query_row(
        "SELECT coalesce(sum(length(state)),0) FROM browser_design_sessions WHERE id<>?",
        [except],
        |row| row.get(0),
    )?;
    if used as usize + size > 32 * 1024 * 1024 {
        return Err(ApiError::bad(
            "BROWSER_LINK_LIMIT",
            "현재 서버의 임시 브라우저 연결 용량이 가득 찼습니다. 사용하지 않는 연결을 종료하세요",
        ));
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Connect {
    owner_secret: String,
    pair_secret: String,
    canvas_id: String,
    title: String,
    window_id: String,
    state: String,
}
async fn connect(State(app): State<App>, Input(input): Input<Connect>) -> ApiResult<Json<Value>> {
    secret(&input.owner_secret)?;
    secret(&input.pair_secret)?;
    if input.canvas_id.is_empty()
        || input.canvas_id.len() > 128
        || input.window_id.len() > 128
        || input.title.len() > 4096
    {
        return Err(ApiError::bad(
            "BROWSER_LINK_INVALID",
            "문서 식별자 형식 오류",
        ));
    }
    let bytes = decode(&input.state)?;
    let id = store::id();
    let store = app.store.lock().unwrap();
    initialize(&store.db)?;
    let count: i64 =
        store
            .db
            .query_row("SELECT count(*) FROM browser_design_sessions", [], |row| {
                row.get(0)
            })?;
    if count >= 32 {
        return Err(ApiError::bad(
            "BROWSER_LINK_LIMIT",
            "임시 연결 수 제한 초과",
        ));
    }
    capacity(&store.db, "", bytes.len())?;
    store.db.execute(
        "INSERT INTO browser_design_sessions VALUES(?,?,?,NULL,?,?,?,?,?,?,?,'null',0)",
        params![
            id,
            store::digest(input.owner_secret.as_bytes()),
            store::digest(input.pair_secret.as_bytes()),
            store::now() + 120,
            store::now() + 90,
            input.canvas_id,
            input.title,
            input.window_id,
            bytes,
            store::digest(&bytes)
        ],
    )?;
    let started: bool = store.db.query_row(
        "SELECT started FROM browser_design_lifecycle WHERE id=1",
        [],
        |row| row.get(0),
    )?;
    if !started {
        store.db.execute(
            "UPDATE browser_design_lifecycle SET started=1 WHERE id=1",
            [],
        )?;
        let weak = std::sync::Arc::downgrade(&app.store);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                let Some(shared) = weak.upgrade() else { break };
                let Ok(store) = shared.lock() else { break };
                if initialize(&store.db).is_err() {
                    break;
                }
            }
        });
    }
    Ok(Json(
        json!({"id":id,"pairExpiresInSeconds":120,"storage":"browser-indexeddb","temporaryRelay":true}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pair {
    id: String,
    pair_secret: String,
}
async fn pair(State(app): State<App>, Input(input): Input<Pair>) -> ApiResult<Json<Value>> {
    secret(&input.pair_secret)?;
    let store = app.store.lock().unwrap();
    initialize(&store.db)?;
    let token = format!(
        "wa-browser-{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let changed=store.db.execute("UPDATE browser_design_sessions SET cli_hash=?,pair_hash=NULL WHERE id=? AND pair_hash=? AND pair_expires>=?",params![store::digest(token.as_bytes()),input.id,store::digest(input.pair_secret.as_bytes()),store::now()])?;
    if changed != 1 {
        return Err(ApiError::unauthorized());
    }
    let info = metadata(&store.db, &input.id)?;
    Ok(Json(
        json!({"id":input.id,"token":token,"canvasId":info["canvasId"],"title":info["title"],"storage":"browser-indexeddb"}),
    ))
}
fn metadata(db: &Connection, id: &str) -> ApiResult<Value> {
    db.query_row("SELECT canvas_id,title,window_id,cli_hash IS NOT NULL FROM browser_design_sessions WHERE id=?",[id],|row|Ok(json!({"id":id,"canvasId":row.get::<_,String>(0)?,"title":row.get::<_,String>(1)?,"windowId":row.get::<_,String>(2)?,"paired":row.get::<_,bool>(3)?,"storage":"browser-indexeddb","temporaryRelay":true}))).optional()?.ok_or_else(ApiError::unauthorized)
}
pub(crate) fn session(db: &Connection, headers: &HeaderMap) -> ApiResult<Option<String>> {
    let Ok(token) = crate::bearer(headers) else {
        return Ok(None);
    };
    if !token.starts_with("wa-browser-") {
        return Ok(None);
    }
    initialize(db)?;
    let id: Option<String> = db
        .query_row(
            "SELECT id FROM browser_design_sessions WHERE cli_hash=?",
            [store::digest(token.as_bytes())],
            |row| row.get(0),
        )
        .optional()?;
    id.map(Some).ok_or_else(ApiError::unauthorized)
}
fn owner(db: &Connection, id: &str, headers: &HeaderMap) -> ApiResult<()> {
    initialize(db)?;
    let hash = store::digest(crate::bearer(headers)?.as_bytes());
    let matched: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM browser_design_sessions WHERE id=? AND owner_hash=?)",
        params![id, hash],
        |row| row.get(0),
    )?;
    if !matched {
        return Err(ApiError::unauthorized());
    }
    Ok(())
}
async fn status(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    let id = session(&store.db, &headers)?.ok_or_else(ApiError::unauthorized)?;
    Ok(Json(metadata(&store.db, &id)?))
}
pub(crate) fn context(db: &Connection, id: &str, canvas: &str) -> ApiResult<Value> {
    let (current, title, bytes, revision): (String, String, Vec<u8>, String) = db.query_row(
        "SELECT canvas_id,title,state,revision FROM browser_design_sessions WHERE id=?",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;
    if current != canvas {
        return Err(ApiError::conflict(
            "BROWSER_CANVAS_CHANGED",
            "브라우저의 활성 개인 문서가 바뀌었습니다. 현재 문맥을 다시 조회하세요",
        ));
    }
    Ok(
        json!({"id":current,"title":title,"role":"admin","revision":revision,"state":STANDARD.encode(&bytes),"objects":wa_core::objects(&wa_core::load(&bytes)?)?,"schemaVersion":1,"storage":"browser-indexeddb"}),
    )
}
pub(crate) fn selection(db: &Connection, id: &str) -> ApiResult<Value> {
    let (canvas, selected): (String, String) = db.query_row(
        "SELECT canvas_id,selection FROM browser_design_sessions WHERE id=?",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let selected: Value = serde_json::from_str(&selected).map_err(|_| ApiError::internal())?;
    let selections = if selected.is_null() {
        Vec::new()
    } else {
        vec![crate::ui_selection::resolve(
            &selected,
            &context(db, id, &canvas)?,
        )?]
    };
    Ok(json!({"selections":selections,"shared":false,"storage":"browser-indexeddb"}))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Poll {
    seq: i64,
    canvas_id: String,
    title: String,
    state: Option<String>,
    selection: Value,
    ack: Option<Ack>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Ack {
    key: String,
    error: Option<String>,
}
async fn poll(
    State(app): State<App>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Input(input): Input<Poll>,
) -> ApiResult<Json<Value>> {
    let bytes = input.state.as_deref().map(decode).transpose()?;
    {
        let store = app.store.lock().unwrap();
        owner(&store.db, &id, &headers)?;
        let (seq, canvas): (i64, String) = store.db.query_row(
            "SELECT seq,canvas_id FROM browser_design_sessions WHERE id=?",
            [&id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if input.seq <= seq || input.seq > 9_007_199_254_740_991 {
            return Err(ApiError::conflict(
                "BROWSER_LINK_SEQUENCE",
                "이전 연결 요청입니다",
            ));
        }
        if input.canvas_id.len() > 128 || input.canvas_id.is_empty() || input.title.len() > 4096 {
            return Err(ApiError::bad(
                "BROWSER_LINK_INVALID",
                "개인 문서 식별자 오류",
            ));
        }
        if canvas != input.canvas_id && bytes.is_none() {
            return Err(ApiError::bad(
                "BROWSER_LINK_INVALID",
                "문서 전환에는 현재 원문이 필요합니다",
            ));
        }
        if let Some(bytes) = bytes {
            capacity(&store.db, &id, bytes.len())?;
            store.db.execute("UPDATE browser_design_sessions SET state=?,revision=?,canvas_id=?,title=? WHERE id=?",params![bytes,store::digest(&bytes),input.canvas_id,input.title,id])?;
        }
        if !input.selection.is_null() {
            if input.selection["canvasId"] != input.canvas_id
                || input.selection["windowId"].as_str().is_none()
            {
                return Err(ApiError::bad(
                    "BROWSER_LINK_INVALID",
                    "선택 문서 식별자 오류",
                ));
            }
            crate::ui_selection::resolve(
                &input.selection,
                &context(&store.db, &id, &input.canvas_id)?,
            )?;
        }
        store.db.execute(
            "UPDATE browser_design_sessions SET selection=?,seq=?,expires=? WHERE id=?",
            params![
                input.selection.to_string(),
                input.seq,
                store::now() + 90,
                id
            ],
        )?;
        if let Some(ack) = input.ack {
            let planned: Option<String> = store
                .db
                .query_row(
                    "SELECT result FROM browser_design_requests WHERE session_id=? AND key=?",
                    params![id, ack.key],
                    |row| row.get(0),
                )
                .optional()?;
            let mut result: Value = planned
                .and_then(|value| serde_json::from_str(&value).ok())
                .unwrap_or_else(|| json!({}));
            if let Some(error) = ack.error {
                result["error"] = json!(error.chars().take(1000).collect::<String>());
            } else {
                result["browserConfirmed"] = json!(true);
            }
            store.db.execute("UPDATE browser_design_requests SET status='done',result=?,before_state=X'',delta=X'' WHERE session_id=? AND key=? AND status='pending'",params![result.to_string(),id,ack.key])?;
        }
    }
    // Network-driven polling also wakes hidden browser tabs; no chained client timer is required.
    for _ in 0..10 {
        let pending = {
            let store = app.store.lock().unwrap();
            owner(&store.db, &id, &headers)?;
            store.db.query_row("SELECT key,before_state,delta,result FROM browser_design_requests WHERE session_id=? AND status='pending'",[&id],|row| {let planned:Value=serde_json::from_str(&row.get::<_,String>(3)?).unwrap_or(Value::Null);Ok(json!({"key":row.get::<_,String>(0)?,"canvasId":planned["canvasId"],"before":STANDARD.encode(row.get::<_,Vec<u8>>(1)?),"delta":STANDARD.encode(row.get::<_,Vec<u8>>(2)?)}))}).optional()?
        };
        if let Some(pending) = pending {
            return Ok(Json(json!({"pending":pending})));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let store = app.store.lock().unwrap();
    owner(&store.db, &id, &headers)?;
    Ok(Json(
        json!({"pending":null,"connection":metadata(&store.db,&id)?}),
    ))
}
async fn disconnect(
    State(app): State<App>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    if session(&store.db, &headers)?.as_deref() != Some(&id) {
        owner(&store.db, &id, &headers)?;
    }
    store.db.execute(
        "DELETE FROM browser_design_requests WHERE session_id=?",
        [&id],
    )?;
    store
        .db
        .execute("DELETE FROM browser_design_sessions WHERE id=?", [&id])?;
    Ok(Json(json!({"disconnected":true,"documentDeleted":false})))
}
fn allowed(before: &[wa_core::Object], command: &wa_core::Command) -> ApiResult<()> {
    for operation in &command.operations {
        match operation {
            wa_core::Operation::Create { object } if object.kind == "ui-design" => (),
            wa_core::Operation::Patch { id, changes } => {
                let old = before
                    .iter()
                    .find(|object| object.id == *id)
                    .ok_or_else(ApiError::not_found)?;
                if old.kind != "ui-design"
                    || old.data["locked"] == true
                    || changes.keys().any(|key| {
                        ![
                            "title", "x", "y", "width", "height", "z", "color", "parentId", "data",
                        ]
                        .contains(&key.as_str())
                    })
                {
                    return Err(ApiError::forbidden());
                }
                if let Some(data) = changes.get("data") {
                    let mut old_data = old.data.clone();
                    let mut new_data = data.clone();
                    old_data
                        .as_object_mut()
                        .ok_or_else(ApiError::internal)?
                        .remove("uiDesign");
                    new_data
                        .as_object_mut()
                        .ok_or_else(|| ApiError::bad("BROWSER_LINK_INVALID", "시안 데이터 오류"))?
                        .remove("uiDesign");
                    if old_data != new_data {
                        return Err(ApiError::forbidden());
                    }
                }
            }
            wa_core::Operation::Delete { id }
                if before.iter().any(|object| {
                    object.id == *id && object.kind == "ui-design" && object.data["locked"] != true
                }) => {}
            _ => return Err(ApiError::forbidden()),
        }
    }
    Ok(())
}
pub(crate) async fn command(
    app: &App,
    id: &str,
    canvas: &str,
    input: &wa_core::Command,
) -> ApiResult<Value> {
    if input.idempotency_key.is_empty() || input.idempotency_key.len() > 128 {
        return Err(ApiError::bad(
            "BROWSER_LINK_INVALID",
            "요청 식별자는 1~128자여야 합니다",
        ));
    }
    {
        let store = app.store.lock().unwrap();
        initialize(&store.db)?;
        let document = context(&store.db, id, canvas)?;
        let digest = store::digest(&serde_json::to_vec(input).map_err(|_| ApiError::internal())?);
        let existing: Option<String> = store
            .db
            .query_row(
                "SELECT digest FROM browser_design_requests WHERE session_id=? AND key=?",
                params![id, input.idempotency_key],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(existing) = existing {
            if existing != digest {
                return Err(ApiError::conflict(
                    "IDEMPOTENCY_CONFLICT",
                    "같은 요청 키의 내용이 다릅니다",
                ));
            }
        } else {
            if input.expected_revision.as_deref() != document["revision"].as_str() {
                return Err(ApiError::conflict(
                    "REVISION_CONFLICT",
                    "브라우저 문서가 변경되었습니다",
                ));
            }
            let pending:i64=store.db.query_row("SELECT count(*) FROM browser_design_requests WHERE session_id=? AND status='pending'",[id],|row|row.get(0))?;
            if pending > 0 {
                return Err(ApiError::conflict(
                    "BROWSER_LINK_BUSY",
                    "앞선 변경의 브라우저 저장을 기다리는 중입니다",
                ));
            }
            let bytes = decode(document["state"].as_str().ok_or_else(ApiError::internal)?)?;
            let objects = wa_core::objects(&wa_core::load(&bytes)?)?;
            allowed(&objects, input)?;
            let (after, delta, _) = wa_core::command(&bytes, input)?;
            store.db.execute("DELETE FROM browser_design_requests WHERE session_id=? AND status='done' AND key NOT IN (SELECT key FROM browser_design_requests WHERE session_id=? ORDER BY rowid DESC LIMIT 50)",params![id,id])?;
            let planned = json!({"revision":store::digest(&after),"idempotencyKey":input.idempotency_key,"canvasId":canvas,"storage":"browser-indexeddb","browserConfirmed":false});
            store.db.execute(
                "INSERT INTO browser_design_requests VALUES(?,?,?,?,?,'pending',?)",
                params![
                    id,
                    input.idempotency_key,
                    digest,
                    bytes,
                    delta,
                    planned.to_string()
                ],
            )?;
        }
    }
    for _ in 0..400 {
        let result = {
            let store = app.store.lock().unwrap();
            store.db.query_row("SELECT result FROM browser_design_requests WHERE session_id=? AND key=? AND status='done'",params![id,input.idempotency_key],|row|row.get::<_,String>(0)).optional()?
        };
        if let Some(result) = result {
            let result: Value = serde_json::from_str(&result).map_err(|_| ApiError::internal())?;
            if let Some(error) = result["error"].as_str() {
                return Err(ApiError::conflict("BROWSER_DOCUMENT_CONFLICT", error));
            }
            return Ok(result);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Err(ApiError::conflict("BROWSER_ACK_TIMEOUT","브라우저의 저장 응답을 확인하지 못했습니다. 창과 연결 상태를 확인하고 현재 원문을 다시 읽으세요. 자동 재시도하지 않습니다"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relay_tables_are_memory_only_and_expired_capabilities_stop_resolving() {
        let directory = tempfile::tempdir().unwrap();
        let store = store::Store::open(&directory.path().join("document.sqlite")).unwrap();
        initialize(&store.db).unwrap();
        let temp: i64 = store
            .db
            .query_row("PRAGMA temp_store", [], |row| row.get(0))
            .unwrap();
        assert_eq!(temp, 2);
        let permanent: i64 = store
            .db
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name LIKE 'browser_design_%'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(permanent, 0);
        let token = "wa-browser-test-private-capability";
        store.db.execute("INSERT INTO browser_design_sessions VALUES('link','owner',NULL,?,0,?,'canvas','title','window',X'0000','revision','null',0)",params![store::digest(token.as_bytes()),store::now()+90]).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("Authorization", format!("Bearer {token}").parse().unwrap());
        assert_eq!(
            session(&store.db, &headers).unwrap().as_deref(),
            Some("link")
        );
        store
            .db
            .execute("UPDATE browser_design_sessions SET expires=0", [])
            .unwrap();
        assert!(session(&store.db, &headers).is_err());
    }
    #[test]
    fn browser_link_cannot_retype_or_edit_execution_and_review_data() {
        let object:wa_core::Object=serde_json::from_value(json!({"id":"ui","kind":"ui-design","title":"UI","x":0,"y":0,"width":400,"height":400,"z":0,"text":"","data":{"uiDesign":{"format":wa_core::ui_design::FORMAT},"privateMetadata":"keep"}})).unwrap();
        let command = |changes: Value| wa_core::Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: "test".into(),
            expected_revision: Some("r1".into()),
            operations: vec![wa_core::Operation::Patch {
                id: "ui".into(),
                changes: serde_json::from_value(changes).unwrap(),
            }],
        };
        assert!(allowed(
            std::slice::from_ref(&object),
            &command(json!({"kind":"html"}))
        )
        .is_err());
        assert!(allowed(
            std::slice::from_ref(&object),
            &command(json!({"data":{"uiDesign":{},"privateMetadata":"changed"}}))
        )
        .is_err());
        assert!(allowed(
            std::slice::from_ref(&object),
            &command(json!({"data":{"uiDesign":{},"privateMetadata":"keep"}}))
        )
        .is_ok());
        let html = wa_core::Object {
            kind: "html".into(),
            ..object
        };
        assert!(allowed(&[html], &command(json!({"title":"changed"}))).is_err());
    }
}
