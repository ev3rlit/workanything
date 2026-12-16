//! Device-private owner, separate from accounts and team ACLs. Only an explicitly
//! enabled loopback server with a private capability file exposes this API.
use crate::{store, ApiError, ApiResult, App, Input};
use axum::{
    extract::{DefaultBodyLimit, State},
    http::HeaderMap,
    routing::post,
    Extension, Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};

pub struct Capability(String);
pub fn authorized(capability: Option<&Capability>, headers: &HeaderMap) -> bool {
    let Some(capability) = capability else {
        return false;
    };
    let Ok(token) = crate::bearer(headers) else {
        return false;
    };
    store::digest(token.as_bytes())
        .bytes()
        .zip(capability.0.bytes())
        .fold(0u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}
impl Capability {
    pub fn read(path: &Path) -> Result<Arc<Self>, Box<dyn std::error::Error>> {
        let metadata = std::fs::symlink_metadata(path)?;
        if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 1024 {
            return Err("개인 저장 capability 파일이 올바르지 않습니다".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o077 != 0 {
                return Err("개인 저장 capability 파일은 0600이어야 합니다".into());
            }
        }
        let token = std::fs::read_to_string(path)?;
        if token.trim().len() != 64 || !token.trim().bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("개인 저장 capability 형식 오류".into());
        }
        Ok(Arc::new(Self(store::digest(token.trim().as_bytes()))))
    }
}
pub fn initialize(db: &Connection) -> ApiResult<()> {
    Ok(wa_project_store::initialize_personal(db)?)
}
pub fn router() -> Router<App> {
    Router::new().route(
        "/personal",
        post(call).layer(DefaultBodyLimit::max(40 * 1024 * 1024)),
    )
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    action: String,
    #[serde(default)]
    payload: Value,
}
async fn call(
    State(app): State<App>,
    capability: Option<Extension<Arc<Capability>>>,
    headers: HeaderMap,
    Input(request): Input<Request>,
) -> ApiResult<Json<Value>> {
    let Some(Extension(capability)) = capability else {
        return Err(ApiError::not_found());
    };
    if store::digest(crate::bearer(&headers)?.as_bytes()) != capability.0 {
        return Err(ApiError::unauthorized());
    }
    let mut s = app.store.lock().unwrap();
    if matches!(
        request.action.as_str(),
        "listProjectFiles"
            | "openProjectFile"
            | "createProjectFile"
            | "closeProjectFile"
            | "forgetProjectFile"
            | "saveProjectCopy"
            | "exportPersonalProject"
    ) {
        let crate::store::Store { db, project_files } = &mut *s;
        return Ok(Json(project_files.manage(
            db,
            &request.action,
            &request.payload,
        )?));
    }
    {
        let crate::store::Store { db, project_files } = &mut *s;
        project_files.restore(db, request.payload["projectSession"].as_str())?;
    }
    let db = s
        .project_files
        .connection(request.payload["projectSession"].as_str())?
        .unwrap_or(&s.db);
    if request.action == "uiDesignSelection" {
        let result = crate::ui_selection::personal_publish(db, &request.payload);
        s.project_files
            .committed(request.payload["projectSession"].as_str());
        return Ok(Json(result?));
    }
    let result = execute(db, &request.action, &request.payload);
    s.project_files
        .committed(request.payload["projectSession"].as_str());
    Ok(Json(result?))
}
fn field<'a>(value: &'a Value, name: &str) -> ApiResult<&'a str> {
    value[name]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() < 1024)
        .ok_or_else(|| ApiError::bad("VALIDATION_FAILED", "필수 입력을 확인하세요"))
}
pub(crate) fn get(db: &Connection, bucket: &str, id: &str) -> ApiResult<Option<Value>> {
    let (table, bucket) = crate::project_files::record_location(db, bucket, id);
    let value: Option<String> = db
        .query_row(
            &format!("SELECT value FROM {table} WHERE bucket=? AND id=?"),
            params![bucket, id],
            |r| r.get(0),
        )
        .optional()?;
    value
        .map(|s| serde_json::from_str(&s).map_err(|_| ApiError::internal()))
        .transpose()
}
pub(crate) fn put(db: &Connection, bucket: &str, id: &str, value: &Value) -> ApiResult<()> {
    let (table, bucket) = crate::project_files::record_location(db, bucket, id);
    db.execute(&format!("INSERT INTO {table} VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value"),params![bucket,id,value.to_string()])?;
    Ok(())
}
pub(crate) fn all(db: &Connection, bucket: &str) -> ApiResult<Vec<Value>> {
    let (table, bucket) = crate::project_files::record_location(db, bucket, "");
    let mut query = db.prepare(&format!(
        "SELECT value FROM {table} WHERE bucket=? ORDER BY rowid"
    ))?;
    let rows = query
        .query_map([bucket], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|s| serde_json::from_str(&s).map_err(|_| ApiError::internal()))
        .collect()
}
fn require_canvas(db: &Connection, id: &str) -> ApiResult<Value> {
    get(db, "canvases", id)?.ok_or_else(ApiError::not_found)
}
fn new_canvas(db: &Connection, project: &str, title: &str) -> ApiResult<Value> {
    store::valid_title(title)?;
    if get(db, "projects", project)?.is_none() {
        return Err(ApiError::not_found());
    }
    let id = store::id();
    let value = json!({"id":id,"projectId":project,"title":title.trim(),"createdAt":store::now()});
    put(db, "canvases", &id, &value)?;
    put(db, "meta", "lastCanvasId", &json!(id))?;
    Ok(value)
}
fn delete_canvas(db: &Connection, id: &str) -> ApiResult<()> {
    require_canvas(db, id)?;
    db.execute(
        "DELETE FROM personal_records WHERE bucket='canvases' AND id=?",
        [id],
    )?;
    db.execute("DELETE FROM personal_documents WHERE id=?", [id])?;
    // Project attachments may be referenced by other canvases in the same file.
    // Retain them until an explicit reachability-based compaction is performed.
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='project_asset_hashes')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        db.execute("DELETE FROM personal_assets WHERE canvas_id=?", [id])?;
    }
    db.execute("DELETE FROM personal_commands WHERE canvas_id=?", [id])?;
    db.execute("DELETE FROM personal_events WHERE canvas_id=?", [id])?;
    db.execute(
        "DELETE FROM personal_records WHERE bucket='transfers' AND substr(id,-length(?))=?",
        params![format!(":{id}"), format!(":{id}")],
    )?;
    crate::personal_agents::remove_canvas(db, id)?;
    crate::plugins::personal::remove_canvas(db, id)?;
    Ok(())
}
fn asset_id(value: &Value) -> ApiResult<&str> {
    field(value, "url")?
        .strip_prefix("personal-asset:")
        .filter(|id| uuid::Uuid::parse_str(id).is_ok())
        .ok_or_else(|| ApiError::bad("ASSET_REFERENCE", "개인 첨부 주소를 확인하세요"))
}
pub(crate) fn execute(db: &Connection, action: &str, p: &Value) -> ApiResult<Value> {
    let project = db
        .query_row("SELECT session FROM temp.wa_project_context", [], |r| {
            r.get::<_, String>(0)
        })
        .is_ok();
    if project
        && matches!(
            action,
            "createPersonalProject" | "deletePersonalProject" | "savePersonalRecovery"
        )
    {
        return Err(ApiError::bad(
            "PROJECT_FILE",
            "프로젝트 파일은 열기·닫기 메뉴에서 관리하세요",
        ));
    }
    if project && action == "ensurePersonalWorkspace" {
        return Ok(
            json!({"projects":all(db,"projects")?,"canvases":all(db,"canvases")?,"lastCanvasId":get(db,"meta","lastCanvasId")?}),
        );
    }
    if db.is_readonly(rusqlite::DatabaseName::Main)? {
        if !matches!(
            action,
            "readDocument"
                | "readPersonalWorkspace"
                | "getProjectBindings"
                | "pluginRequest"
                | "documentContext"
                | "listPersonalCanvases"
                | "listPersonalProjects"
                | "listPersonalAssets"
                | "readPersonalAsset"
                | "personalAuth"
                | "getPersonalView"
                | "getPersonalLastCanvas"
                | "getPersonalTransfer"
        ) {
            return Err(ApiError::bad(
                "PROJECT_READ_ONLY",
                "읽기 전용 프로젝트입니다. 새 파일로 사본을 저장하세요",
            ));
        }
        return execute_uncommitted(db, action, p);
    }
    let tx = rusqlite::Transaction::new_unchecked(db, rusqlite::TransactionBehavior::Immediate)?;
    let result = execute_uncommitted(db, action, p)?;
    tx.commit()?;
    Ok(result)
}
pub(crate) fn execute_scoped(
    s: &crate::store::Store,
    headers: &HeaderMap,
    action: &str,
    p: &Value,
) -> ApiResult<Value> {
    let session = headers
        .get("x-wa-project-session")
        .and_then(|v| v.to_str().ok());
    let db = s.project_files.connection(session)?.unwrap_or(&s.db);
    let result = execute(db, action, p);
    s.project_files.committed(session);
    result
}
pub(crate) fn execute_uncommitted(db: &Connection, action: &str, p: &Value) -> ApiResult<Value> {
    let result = match action {
        "readPersonalWorkspace" => {
            json!({"projects":all(db,"projects")?,"canvases":all(db,"canvases")?,"lastCanvasId":get(db,"meta","lastCanvasId")?})
        }
        "getProjectBindings" => {
            get(db, "projectBindings", "roots")?.unwrap_or(json!({"folders":{},"bindings":{}}))
        }
        "setProjectBindings" => {
            put(db, "projectBindings", "roots", &p["value"])?;
            Value::Null
        }
        "pluginRequest" => crate::plugins::personal::request(db, p)?,
        "personalAuth" => {
            let worker = match get(db, "meta", "workerId")? {
                Some(value) => value,
                None => {
                    let value = json!(format!("personal-{}", store::id()));
                    put(db, "meta", "workerId", &value)?;
                    value
                }
            };
            json!({"scope":"personal","token":"","user":{"id":worker,"name":"나","email":""}})
        }
        "ensurePersonalWorkspace" => {
            let mut projects = all(db, "projects")?;
            if projects.is_empty() {
                let id = store::id();
                let project = json!({"id":id,"title":"개인 작업","role":"admin"});
                put(db, "projects", &id, &project)?;
                projects.push(project);
            }
            let mut canvases = all(db, "canvases")?;
            if canvases.is_empty() {
                canvases.push(new_canvas(
                    db,
                    projects[0]["id"].as_str().unwrap(),
                    "새 캔버스",
                )?);
            }
            let previous = get(db, "meta", "lastCanvasId")?.unwrap_or(Value::Null);
            let last = canvases
                .iter()
                .find(|c| c["id"] == previous)
                .unwrap_or(&canvases[0])["id"]
                .clone();
            put(db, "meta", "lastCanvasId", &last)?;
            json!({"projects":projects,"canvases":canvases,"lastCanvasId":last})
        }
        "listPersonalProjects" => json!(all(db, "projects")?),
        "savePersonalRecovery" => {
            let project = &p["project"];
            let canvas = &p["canvas"];
            let project_id = field(project, "id")?;
            let canvas_id = field(canvas, "id")?;
            uuid::Uuid::parse_str(project_id)
                .map_err(|_| ApiError::bad("RECOVERY", "프로젝트 ID를 확인하세요"))?;
            uuid::Uuid::parse_str(canvas_id)
                .map_err(|_| ApiError::bad("RECOVERY", "캔버스 ID를 확인하세요"))?;
            store::valid_title(field(project, "title")?)?;
            store::valid_title(field(canvas, "title")?)?;
            if canvas["projectId"] != project_id {
                return Err(ApiError::bad("RECOVERY", "프로젝트 연결을 확인하세요"));
            }
            if get(db, "projects", project_id)?.is_none() {
                put(db, "projects", project_id, project)?;
            }
            if get(db, "canvases", canvas_id)?.is_none() {
                put(db, "canvases", canvas_id, canvas)?;
            }
            if get(db, "meta", "workerId")?.is_none() {
                if let Some(worker) = p["workerId"]
                    .as_str()
                    .filter(|id| id.starts_with("personal-") && id.len() < 128)
                {
                    put(db, "meta", "workerId", &json!(worker))?;
                }
            }
            put(db, "meta", "lastCanvasId", &json!(canvas_id))?;
            Value::Null
        }
        "createPersonalProject" => {
            let title = field(p, "title")?;
            store::valid_title(title)?;
            let id = store::id();
            let value = json!({"id":id,"title":title.trim(),"role":"admin"});
            put(db, "projects", &id, &value)?;
            value
        }
        "registerWebScreen" => {
            let project_id = field(p, "projectId")?;
            let screen_id = field(p, "id")?;
            let title = field(p, "title")?.trim();
            store::valid_title(title)?;
            uuid::Uuid::parse_str(screen_id)
                .map_err(|_| ApiError::bad("WEB_SCREEN", "화면 ID를 확인하세요"))?;
            let mut project = get(db, "projects", project_id)?.ok_or_else(ApiError::not_found)?;
            if project.get("webScreens").is_none() {
                project["webScreens"] = json!({});
            }
            let screens = project["webScreens"]
                .as_object_mut()
                .ok_or_else(|| ApiError::bad("WEB_SCREEN", "화면 목록을 읽을 수 없습니다"))?;
            screens.insert(screen_id.to_string(), json!(title));
            put(db, "projects", project_id, &project)?;
            Value::Null
        }
        "renamePersonalProject" | "renamePersonalCanvas" => {
            let id = field(p, "id")?;
            let title = field(p, "title")?;
            store::valid_title(title)?;
            let bucket = if action == "renamePersonalProject" {
                "projects"
            } else {
                "canvases"
            };
            let mut value = get(db, bucket, id)?.ok_or_else(ApiError::not_found)?;
            value["title"] = json!(title.trim());
            put(db, bucket, id, &value)?;
            Value::Null
        }
        "listPersonalCanvases" => json!(all(db, "canvases")?
            .into_iter()
            .filter(|c| p["projectId"].is_null() || c["projectId"] == p["projectId"])
            .collect::<Vec<_>>()),
        "createPersonalCanvas" => {
            let initial_objects: Vec<wa_core::Object> = p
                .get("initialObjects")
                .map(|value| serde_json::from_value(value.clone()))
                .transpose()
                .map_err(|_| ApiError::bad("VALIDATION_FAILED", "초기 오브젝트 형식을 확인하세요"))?
                .unwrap_or_default();
            let canvas = new_canvas(db, field(p, "projectId")?, field(p, "title")?)?;
            if !initial_objects.is_empty() {
                let id = canvas["id"].as_str().ok_or_else(ApiError::internal)?;
                let empty = wa_core::state(&wa_core::new_doc());
                let command = wa_core::Command {
                    protocol_version: wa_core::PROTOCOL_VERSION,
                    schema_version: wa_core::SCHEMA_VERSION,
                    idempotency_key: format!("canvas-seed:{id}"),
                    expected_revision: None,
                    operations: initial_objects
                        .into_iter()
                        .map(|object| wa_core::Operation::Create { object })
                        .collect(),
                };
                let command = crate::image_input::normalize(&command, &[], |bytes, mime| {
                    crate::image_input::personal(db, id, bytes, mime)
                })?;
                let (state, _, objects) = wa_core::command(&empty, &command)?;
                crate::plugins::validate_personal_change(db, id, &empty, &objects, Some(&command))?;
                // execute owns the surrounding transaction, including the new
                // canvas metadata and last-canvas pointer created above.
                db.execute(
                    "INSERT INTO personal_documents(id,state,revision) VALUES(?,?,?)",
                    params![id, state, store::id()],
                )?;
            }
            canvas
        }
        "deletePersonalCanvas" => {
            delete_canvas(db, field(p, "id")?)?;
            Value::Null
        }
        "deletePersonalProject" => {
            let id = field(p, "id")?;
            for c in all(db, "canvases")?.iter().filter(|c| c["projectId"] == id) {
                delete_canvas(db, c["id"].as_str().unwrap())?;
            }
            db.execute(
                "DELETE FROM personal_records WHERE bucket='projects' AND id=?",
                [id],
            )?;
            Value::Null
        }
        "getPersonalLastCanvas" => get(db, "meta", "lastCanvasId")?.unwrap_or(Value::Null),
        "getPersonalTransfer" => get(db, "transfers", field(p, "key")?)?.unwrap_or(Value::Null),
        "setPersonalTransfer" => {
            put(db, "transfers", field(p, "key")?, &p["value"])?;
            Value::Null
        }
        "deletePersonalTransfer" => {
            let (table, bucket) =
                crate::project_files::record_location(db, "transfers", field(p, "key")?);
            db.execute(
                &format!("DELETE FROM {table} WHERE bucket=? AND id=?"),
                params![bucket, field(p, "key")?],
            )?;
            Value::Null
        }
        "setPersonalLastCanvas" => {
            let id = field(p, "id")?;
            require_canvas(db, id)?;
            put(db, "meta", "lastCanvasId", &json!(id))?;
            Value::Null
        }
        "getPersonalView" => {
            let id = field(p, "id")?;
            let canvas = require_canvas(db, id)?;
            if crate::project_files::record_location(db, "projectViews", id).0
                == "wa_private.personal_records"
            {
                get(db, "projectViews", id)?.unwrap_or(Value::Null)
            } else {
                canvas["view"].clone()
            }
        }
        "setPersonalView" => {
            let id = field(p, "id")?;
            let mut canvas = require_canvas(db, id)?;
            for key in ["x", "y", "zoom"] {
                let v = p["view"][key]
                    .as_f64()
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| ApiError::bad("VIEW", "보기 위치를 확인하세요"))?;
                if key == "zoom" && v <= 0.0 {
                    return Err(ApiError::bad("VIEW", "배율을 확인하세요"));
                }
            }
            if crate::project_files::record_location(db, "projectViews", id).0
                == "wa_private.personal_records"
            {
                put(db, "projectViews", id, &p["view"])?;
            } else {
                canvas["view"] = p["view"].clone();
                put(db, "canvases", id, &canvas)?;
            }
            Value::Null
        }
        "putPersonalAsset" => {
            let canvas = field(p, "canvasId")?;
            require_canvas(db, canvas)?;
            let name = field(p, "name")?;
            let mime = field(p, "mime")?;
            let bytes = STANDARD
                .decode(p["base64"].as_str().unwrap_or(""))
                .map_err(|_| ApiError::bad("ASSET_BYTES", "첨부 형식 오류"))?;
            if bytes.len() > 16 * 1024 * 1024 {
                return Err(ApiError::bad(
                    "ASSET_TOO_LARGE",
                    "첨부파일은 최대 16MiB입니다",
                ));
            }
            if p["imageInput"].as_bool() == Some(true) {
                crate::image_input::inspect(&bytes, mime)?;
            }
            let id = store::id();
            db.execute(
                "INSERT INTO personal_assets VALUES(?,?,?,?,?)",
                params![id, canvas, name, mime, bytes],
            )?;
            if db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_asset_hashes')",[],|r|r.get::<_,bool>(0))? {
                db.execute(
                    "INSERT INTO project_asset_hashes VALUES(?,?)",
                    params![id, store::digest(&bytes)],
                )?;
            }
            json!({"id":id,"url":format!("personal-asset:{id}"),"canvasId":canvas,"name":name,"mime":mime,"size":bytes.len()})
        }
        "readPersonalAsset" => {
            let (mime, bytes): (String, Vec<u8>) = db
                .query_row(
                    "SELECT mime,bytes FROM personal_assets WHERE id=?",
                    [asset_id(p)?],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or_else(ApiError::not_found)?;
            json!({"mime":mime,"base64":STANDARD.encode(bytes)})
        }
        "deletePersonalAsset" => {
            db.execute("DELETE FROM personal_assets WHERE id=?", [asset_id(p)?])?;
            Value::Null
        }
        "listPersonalAssets" => {
            let mut query = db.prepare(
                "SELECT id,name,mime,length(bytes) FROM personal_assets WHERE canvas_id=?",
            )?;
            let items=query.query_map([field(p,"canvasId")?],|r|{let id:String=r.get(0)?;Ok(json!({"id":id,"url":format!("personal-asset:{id}"),"canvasId":p["canvasId"],"name":r.get::<_,String>(1)?,"mime":r.get::<_,String>(2)?,"size":r.get::<_,i64>(3)?}))})?.collect::<Result<Vec<_>,_>>()?;
            json!(items)
        }
        "documentContext" => {
            let id = field(p, "id")?;
            let canvas = require_canvas(db, id)?;
            let (bytes, revision) = wa_project_store::read_document(db, id)?;
            json!({"id":id,"projectId":canvas["projectId"],"title":canvas["title"],"role":"admin","revision":revision,"state":STANDARD.encode(&bytes),"objects":wa_core::objects(&wa_core::load(&bytes)?)?,"schemaVersion":1})
        }
        "readDocument" | "saveDocument" | "command" => {
            let id = field(p, "id")?;
            require_canvas(db, id)?;
            let (mut bytes, mut revision) = wa_project_store::read_document(db, id)?;
            let mut command_receipt = None;
            if action == "saveDocument" {
                let update = STANDARD
                    .decode(p["state"].as_str().unwrap_or(""))
                    .map_err(|_| ApiError::bad("DOCUMENT_BYTES", "문서 형식 오류"))?;
                let (merged, objects) = wa_core::merge(&bytes, &update)?;
                crate::image_input::check_change(
                    db,
                    "personal",
                    id,
                    &wa_core::objects(&wa_core::load(&bytes)?)?,
                    &objects,
                    false,
                )?;
                crate::plugins::validate_personal_change(db, id, &bytes, &objects, None)?;
                if merged != bytes {
                    bytes = merged;
                    revision = store::id();
                }
            } else if action == "command" {
                let cmd: wa_core::Command =
                    serde_json::from_value(p["command"].clone()).map_err(|_| {
                        ApiError::bad("VALIDATION_FAILED", "공통 명령 형식을 확인하세요")
                    })?;
                let hash = store::digest(p["command"].to_string().as_bytes());
                let old: Option<(String, String)> = db
                    .query_row(
                        "SELECT digest,result FROM personal_commands WHERE canvas_id=? AND key=?",
                        params![id, cmd.idempotency_key],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                if let Some((digest, result)) = old {
                    if digest != hash {
                        return Err(ApiError::conflict(
                            "IDEMPOTENCY_CONFLICT",
                            "같은 명령 ID에 다른 요청이 저장되어 있습니다",
                        ));
                    }
                    return serde_json::from_str(&result).map_err(|_| ApiError::internal());
                }
                if cmd
                    .expected_revision
                    .as_ref()
                    .is_some_and(|r| r != &revision)
                {
                    return Err(ApiError::conflict(
                        "REVISION_CONFLICT",
                        "문서를 다시 읽고 변경 의도를 확인하세요",
                    ));
                }
                let cmd = crate::image_input::normalize(
                    &cmd,
                    &wa_core::objects(&wa_core::load(&bytes)?)?,
                    |bytes, mime| crate::image_input::personal(db, id, bytes, mime),
                )?;
                let applied = wa_core::command(&bytes, &cmd)?;
                crate::image_input::check_change(
                    db,
                    "personal",
                    id,
                    &wa_core::objects(&wa_core::load(&bytes)?)?,
                    &applied.2,
                    false,
                )?;
                crate::plugins::validate_personal_change(db, id, &bytes, &applied.2, Some(&cmd))?;
                bytes = applied.0;
                let actor = match get(db, "meta", "workerId")? {
                    Some(value) => value,
                    None => {
                        let value = json!(format!("personal-{}", store::id()));
                        put(db, "meta", "workerId", &value)?;
                        value
                    }
                };
                db.execute(
                    "INSERT INTO personal_events(canvas_id,delta,actor) VALUES(?,?,?)",
                    params![
                        id,
                        applied.1,
                        actor.as_str().ok_or_else(ApiError::internal)?
                    ],
                )?;
                revision = store::id();
                command_receipt = Some((cmd.idempotency_key, hash));
            }
            let objects = wa_core::objects(&wa_core::load(&bytes)?)?;
            let mut result =
                json!({"state":STANDARD.encode(&bytes),"revision":revision,"objects":objects});
            if action != "readDocument" {
                wa_project_store::write_document(db, id, &bytes, &revision)?;
                let mut canvas = require_canvas(db, id)?;
                canvas["description"] = crate::dashboard::summary(&objects)["description"].clone();
                put(db, "canvases", id, &canvas)?;
            }
            if let Some((key, hash)) = command_receipt {
                db.execute(
                    "INSERT INTO personal_commands VALUES(?,?,?,?)",
                    params![id, key, hash, result.to_string()],
                )?;
            }
            if action != "command" {
                let latest: i64 = db.query_row(
                    "SELECT coalesce(max(seq),0) FROM personal_events WHERE canvas_id=?",
                    [id],
                    |r| r.get(0),
                )?;
                let mut cursor = latest;
                let mut updates = Vec::new();
                if let Some(after) = p["afterCommand"].as_i64().filter(|n| *n >= 0) {
                    cursor = after;
                    let mut query=db.prepare("SELECT seq,delta,actor FROM personal_events WHERE canvas_id=? AND seq>? ORDER BY seq LIMIT 100")?;
                    for row in query.query_map(params![id, after], |r| {
                        Ok((
                            r.get::<_, i64>(0)?,
                            r.get::<_, Vec<u8>>(1)?,
                            r.get::<_, String>(2)?,
                        ))
                    })? {
                        let (seq, delta, actor) = row?;
                        cursor = seq;
                        updates.push(
                            json!({"cursor":seq,"update":STANDARD.encode(delta),"actor":actor}),
                        );
                    }
                }
                result["commandCursor"] = json!(cursor);
                result["commandUpdates"] = json!(updates);
                result["moreCommands"] = json!(cursor < latest);
            }
            result
        }
        _ => {
            return Err(ApiError::bad(
                "PERSONAL_ACTION",
                "지원하지 않는 개인 저장 동작입니다",
            ))
        }
    };
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn web_screen_registration_keeps_project_entries_and_only_stores_names() {
        let db = Connection::open_in_memory().unwrap();
        initialize(&db).unwrap();
        let project = execute(&db, "createPersonalProject", &json!({"title":"VFX"})).unwrap();
        let first = store::id();
        let second = store::id();
        for (id, title) in [(&first, "VFX"), (&second, "Balance"), (&first, "Sparks")] {
            execute(&db,"registerWebScreen",&json!({"projectId":project["id"],"id":id,"title":title,"url":"http://localhost/private"})).unwrap();
        }
        let items = execute(&db, "listPersonalProjects", &Value::Null).unwrap();
        assert_eq!(
            items[0]["webScreens"],
            json!({first:"Sparks",second:"Balance"})
        );
    }
    #[test]
    fn base64_image_command_stores_attachment_not_document_string() {
        let directory = tempfile::tempdir().unwrap();
        let s = store::Store::open(&directory.path().join("personal.db")).unwrap();
        let space = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap();
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 3)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let url = format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        );
        let cmd = json!({"id":space["lastCanvasId"],"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"base64","operations":[{"type":"create","object":{"id":"image","kind":"image","x":0,"y":0,"width":100,"height":150,"data":{"url":url,"imageSize":{"sourceUrl":url,"width":2,"height":3}}}}]}});
        let changed = execute(&s.db, "command", &cmd).unwrap();
        assert!(changed["objects"][0]["data"]["url"]
            .as_str()
            .unwrap()
            .starts_with("personal-asset:"));
        assert!(!changed["objects"].to_string().contains("data:image"));
        assert_eq!(changed, execute(&s.db, "command", &cmd).unwrap());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM personal_assets", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn personal_unknown_extension_preserves_payload_and_allows_geometry() {
        let directory = tempfile::tempdir().unwrap();
        let s = store::Store::open(&directory.path().join("personal.db")).unwrap();
        let space = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap();
        let id = space["lastCanvasId"].clone();
        execute(&s.db,"command",&json!({"id":id,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"import-unknown","operations":[{"type":"create","object":{"id":"unknown","kind":"plugin:org.example.uninstalled","x":0,"y":0,"width":100,"height":100,"data":{"counter":1}}}]}})).unwrap();
        let changed = execute(
            &s.db,
            "command",
            &json!({"id":id,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"alter-unknown","operations":[{"type":"patch","id":"unknown","changes":{"data":{"counter":2}}}]}}),
        );
        assert!(
            changed.is_err(),
            "미설치 확장의 원본 payload를 변경하면 안 됩니다"
        );
        let moved=execute(&s.db,"command",&json!({"id":id,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"move-unknown","operations":[{"type":"patch","id":"unknown","changes":{"x":50}}]}})).unwrap();
        assert_eq!(moved["objects"][0]["x"], 50.0);
        assert_eq!(moved["objects"][0]["data"]["counter"], 1);
    }
    #[test]
    fn private_owner_has_stable_identity_no_accounts_and_common_commands() {
        let directory = tempfile::tempdir().unwrap();
        let s = store::Store::open(&directory.path().join("personal.db")).unwrap();
        let a = execute(&s.db, "personalAuth", &Value::Null).unwrap();
        assert_eq!(a, execute(&s.db, "personalAuth", &Value::Null).unwrap());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM users", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        let space = execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap();
        let id = space["lastCanvasId"].clone();
        assert_eq!(
            space,
            execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap()
        );
        let cmd = json!({"id":id,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"personal-command","operations":[{"type":"create","object":{"id":"note","kind":"sticky","x":0,"y":0,"width":200,"height":100,"text":"개인 문서"}}]}});
        let changed = execute(&s.db, "command", &cmd).unwrap();
        assert_eq!(changed["objects"][0]["text"], "개인 문서");
        assert_eq!(changed, execute(&s.db, "command", &cmd).unwrap());
        let bad = json!({"id":id,"state":"not-base64"});
        assert!(execute(&s.db, "saveDocument", &bad).is_err());
        let read = execute(&s.db, "readDocument", &json!({"id":id})).unwrap();
        assert_eq!(changed["state"], read["state"]);
        assert_eq!(read["commandUpdates"], json!([]));
        let events = execute(&s.db, "readDocument", &json!({"id":id,"afterCommand":0})).unwrap();
        assert_eq!(events["commandUpdates"].as_array().unwrap().len(), 1);
        assert_eq!(events["commandUpdates"][0]["actor"], a["user"]["id"]);
        drop(s);
        let s = store::Store::open(&directory.path().join("personal.db")).unwrap();
        assert_eq!(
            changed["state"],
            execute(&s.db, "readDocument", &json!({"id":id})).unwrap()["state"]
        );
    }
}
