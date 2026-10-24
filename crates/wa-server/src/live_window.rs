//! Explicitly registered native windows. OS handles and host credentials stay outside documents.
use crate::*;
use axum::{
    extract::{Path, State},
    http::{header, HeaderValue},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::OptionalExtension;
use std::sync::atomic::{AtomicBool, Ordering};

const NAMESPACE_KEY: &str = "native-window-installation";
static RECONCILING: AtomicBool = AtomicBool::new(false);
struct ReconcileGuard;
impl Drop for ReconcileGuard {
    fn drop(&mut self) {
        RECONCILING.store(false, Ordering::Release);
    }
}

fn installation_namespace(db: &rusqlite::Connection) -> ApiResult<String> {
    let existing: Option<String> = db
        .query_row(
            "SELECT value FROM server_private_config WHERE key=?",
            [NAMESPACE_KEY],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(value) = existing {
        uuid::Uuid::parse_str(&value).map_err(|_| ApiError::internal())?;
        return Ok(value);
    }
    let value = store::id();
    db.execute(
        "INSERT INTO server_private_config(key,value) VALUES(?,?)",
        [NAMESPACE_KEY, &value],
    )?;
    Ok(value)
}

fn absent_canvases(
    db: &rusqlite::Connection,
    scopes: &[(String, String)],
) -> ApiResult<Vec<String>> {
    let mut absent = Vec::new();
    for (canvas, expected_project) in scopes {
        let project: Option<String> = db
            .query_row(
                "SELECT project_id FROM canvases WHERE id=?",
                [canvas],
                |row| row.get(0),
            )
            .optional()?;
        if project.as_ref() != Some(expected_project) {
            absent.push(canvas.clone());
        }
    }
    Ok(absent)
}

async fn reconcile_once(app: &App) -> ApiResult<()> {
    // Device scope is validated against its authority, never against the disposable store.
    if app.device.is_some() {
        return Ok(());
    }
    if RECONCILING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(());
    }
    let _guard = ReconcileGuard;
    let inventory = rpc_timeout(
        app,
        json!({"action":"scope-inventory"}),
        std::time::Duration::from_secs(2),
    )
    .await?;
    let scopes = inventory["scopes"]
        .as_array()
        .filter(|scopes| scopes.len() <= 4)
        .ok_or_else(ApiError::internal)?;
    let mut canvases = Vec::new();
    for scope in scopes {
        let canvas = scope["canvasId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
            .ok_or_else(ApiError::internal)?;
        let project = scope["projectId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
            .ok_or_else(ApiError::internal)?;
        if !canvases.iter().any(|(value, _)| value == canvas) {
            canvases.push((canvas.to_owned(), project.to_owned()));
        }
    }
    // Only a successful DB query proving absence permits destructive cleanup.
    let missing = absent_canvases(&app.store.lock().unwrap().db, &canvases)?;
    if !missing.is_empty() {
        rpc_timeout(
            app,
            json!({"action":"scope-close","canvasIds":missing}),
            std::time::Duration::from_secs(2),
        )
        .await?;
    }
    Ok(())
}

pub fn reconcile_after_delete(app: App) {
    if configuration().is_err() || app.runtime.enabled().is_err() {
        return;
    }
    tokio::spawn(async move {
        if let Err(error) = reconcile_once(&app).await {
            tracing::warn!(code=%error.code, "Native window cleanup deferred until reconciliation");
        }
    });
}

pub fn start_reconciler(app: App) {
    if configuration().is_err() || app.runtime.enabled().is_err() {
        return;
    }
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            if let Err(error) = reconcile_once(&app).await {
                tracing::warn!(code=%error.code, "Native window scope reconciliation postponed");
            }
        }
    });
}

pub fn router() -> Router<App> {
    Router::new()
        .route("/runtime/native-window", get(capabilities))
        .route(
            "/canvases/{canvas}/runtime/native-windows",
            get(list).post(create),
        )
        .route(
            "/canvases/{canvas}/runtime/native-windows/registrations",
            get(registrations).post(register),
        )
        .route(
            "/canvases/{canvas}/runtime/native-windows/{session}",
            axum::routing::delete(remove),
        )
        .route(
            "/canvases/{canvas}/runtime/native-windows/{session}/state",
            get(state),
        )
        .route(
            "/canvases/{canvas}/runtime/native-windows/{session}/frame",
            get(frame),
        )
        .route(
            "/canvases/{canvas}/runtime/native-windows/{session}/actions",
            post(action),
        )
}

fn configuration() -> ApiResult<(String, String)> {
    let address = std::env::var("WA_NATIVE_WINDOW_HOST_URL").map_err(|_| {
        ApiError::bad(
            "NATIVE_WINDOW_DISABLED",
            "운영자가 별도 native window host를 연결해야 합니다",
        )
    })?;
    let url = reqwest::Url::parse(&address)
        .map_err(|_| ApiError::bad("NATIVE_WINDOW_CONFIG", "native window host 설정 오류"))?;
    let token = std::env::var("WA_NATIVE_WINDOW_HOST_TOKEN").unwrap_or_default();
    if !["http", "https"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || token.len() < 32
    {
        return Err(ApiError::bad(
            "NATIVE_WINDOW_CONFIG",
            "private native window host URL/token 설정을 확인하세요",
        ));
    }
    Ok((url.as_str().trim_end_matches('/').into(), token))
}

fn identity(app: &App, h: &HeaderMap, canvas: &str, write: bool, manage: bool) -> ApiResult<Value> {
    if app.device.is_some() {
        let i = crate::device::authorize_blocking(app, h, canvas)?;
        if manage {
            i.require_owner()?;
        } else if write && !i.local_owner {
            i.require_write()?;
        }
        return Ok(
            json!({"id":i.user,"name":i.name,"editor":i.local_owner||i.role!="viewer","operator":i.local_owner}),
        );
    }
    #[cfg(not(test))]
    return Err(ApiError::bad(
        "RUNTIME_DEVICE_REQUIRED",
        "외부 창은 내 기기 실행 서비스를 연결하세요",
    ));
    #[cfg(test)]
    {
        let store = app.store.lock().unwrap();
        let user = auth(&store, h)?;
        let project = store.canvas_project(canvas)?;
        let role = store.role(&user, &project, write)?;
        if manage {
            store.admin(&user, &project)?;
            crate::identity::admin(&store.db, &user)?;
        }
        app.runtime.enabled()?;
        let operator = role == "admin" && crate::identity::admin(&store.db, &user).is_ok();
        let name: String =
            store
                .db
                .query_row("SELECT name FROM users WHERE id=?", [&user], |row| {
                    row.get(0)
                })?;
        Ok(json!({"id":user,"name":name,"editor":role!="viewer","operator":operator}))
    }
}

async fn rpc(app: &App, body: Value) -> ApiResult<Value> {
    rpc_timeout(app, body, std::time::Duration::from_secs(20)).await
}

async fn rpc_timeout(app: &App, mut body: Value, timeout: std::time::Duration) -> ApiResult<Value> {
    if app.device.is_some() {
        let app = app.clone();
        return tokio::task::spawn_blocking(move || crate::native_content_host::rpc(&app, body))
            .await
            .map_err(|_| ApiError::internal())?;
    }
    let (address, token) = configuration()?;
    let namespace = if let Some(device) = &app.device {
        device.id.clone()
    } else {
        installation_namespace(&app.store.lock().unwrap().db)?
    };
    body["namespace"] = json!(namespace);
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::internal())?;
    let mut response = client
        .post(format!("{address}/rpc"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|_| {
            ApiError::bad(
                "NATIVE_WINDOW_HOST_UNREACHABLE",
                "native window host에 연결할 수 없습니다",
            )
        })?;
    let status = response.status();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        ApiError::bad(
            "NATIVE_WINDOW_HOST_READ",
            "native window host 응답을 읽을 수 없습니다",
        )
    })? {
        if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err(ApiError::bad(
                "NATIVE_WINDOW_FRAME_LIMIT",
                "native window host 응답 크기 제한 초과",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| {
        ApiError::bad(
            "NATIVE_WINDOW_HOST_PROTOCOL",
            "native window host 응답 형식 오류",
        )
    })?;
    if !status.is_success() || value["ok"] == false {
        let status = match status.as_u16() {
            401 | 403 => StatusCode::FORBIDDEN,
            404 => StatusCode::NOT_FOUND,
            429 => StatusCode::TOO_MANY_REQUESTS,
            _ => StatusCode::BAD_REQUEST,
        };
        // Host diagnostics can contain OS handles. Only its bounded symbolic code crosses this boundary.
        let code = value["code"]
            .as_str()
            .filter(|code| {
                !code.is_empty()
                    && code.len() <= 80
                    && code
                        .bytes()
                        .all(|byte| byte.is_ascii_uppercase() || byte == b'_')
            })
            .unwrap_or("NATIVE_WINDOW_HOST");
        return Err(ApiError {
            status,
            code: code.into(),
            message: "native window host가 작업을 거부했습니다. 운영자 진단을 확인하세요".into(),
        });
    }
    if !value.is_object() {
        return Err(ApiError::bad(
            "NATIVE_WINDOW_HOST_PROTOCOL",
            "native window host 응답 형식 오류",
        ));
    }
    Ok(value)
}

fn project_session(value: &Value) -> Value {
    let mut result = serde_json::Map::new();
    for field in [
        "id",
        "objectId",
        "owner",
        "ownerName",
        "controller",
        "shared",
        "canControl",
        "canManage",
        "label",
        "width",
        "height",
        "revision",
        "status",
        "notice",
    ] {
        if let Some(value) = value.get(field) {
            result.insert(field.into(), value.clone());
        }
    }
    result.insert("runtimeOnly".into(), json!(true));
    Value::Object(result)
}

fn project_response(value: &Value) -> Value {
    let mut result = serde_json::Map::new();
    if let Some(sessions) = value["sessions"].as_array() {
        result.insert(
            "sessions".into(),
            Value::Array(sessions.iter().map(project_session).collect()),
        );
    }
    if let Some(registrations) = value["registrations"].as_array() {
        result.insert("registrations".into(), Value::Array(registrations.iter().map(|registration| {
            json!({"id":registration["id"],"label":registration["label"]})
        }).collect()));
    }
    for field in ["session", "state"] {
        if let Some(session) = value.get(field).filter(|session| session.is_object()) {
            result.insert(field.into(), project_session(session));
        }
    }
    if let Some(deleted) = value.get("deleted").filter(|deleted| deleted.is_boolean()) {
        result.insert("deleted".into(), deleted.clone());
    }
    if let Some(ok) = value.get("ok").filter(|ok| ok.is_boolean()) {
        result.insert("ok".into(), ok.clone());
    }
    Value::Object(result)
}

async fn capabilities(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let (_, _, local_owner) = crate::device::actor(&app, &h).await?;
    Ok(Json(
        json!({"enabled":if app.device.is_some(){crate::native_content_host::available()}else{app.runtime.enabled().is_ok()&&configuration().is_ok()},"deviceOwned":app.device.is_some(),"localOwner":local_owner,"platform":"linux-x11","runtimeOnly":true,"maxFps":2,"default":"private","explicitRegistration":true}),
    ))
}

async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, false, false)?;
    let value = rpc(
        &app,
        json!({"action":"list","canvasId":canvas,"actor":actor}),
    )
    .await?;
    identity(&app, &h, &canvas, false, false)?;
    Ok(Json(project_response(&value)))
}

async fn register(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    if app.device.is_none() {
        return Err(ApiError::forbidden());
    }
    let mut body = input.as_object().cloned().ok_or_else(ApiError::forbidden)?;
    body.insert("action".into(), json!("register"));
    body.insert("canvasId".into(), json!(canvas));
    body.insert("actor".into(), actor);
    let result = rpc(&app, Value::Object(body)).await?;
    identity(&app, &h, &canvas, true, true)?;
    Ok(Json(result))
}
async fn registrations(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    let value = rpc(
        &app,
        json!({"action":"registrations","canvasId":canvas,"actor":actor}),
    )
    .await?;
    identity(&app, &h, &canvas, true, true)?;
    Ok(Json(project_response(&value)))
}

async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    let object = input["objectId"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 200)
        .ok_or_else(|| {
            ApiError::bad(
                "NATIVE_WINDOW_OBJECT",
                "native-window 오브젝트 ID가 필요합니다",
            )
        })?;
    let registration = input["registrationId"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 200)
        .ok_or_else(|| {
            ApiError::bad(
                "NATIVE_WINDOW_REGISTRATION",
                "명시적으로 등록한 창의 등록 ID가 필요합니다",
            )
        })?;
    let project = {
        let i = crate::device::authorize(&app, &h, &canvas).await?;
        let document = i.document;
        if !document["objects"].as_array().is_some_and(|objects| {
            objects
                .iter()
                .any(|item| item["id"] == object && item["kind"] == "native-window")
        }) {
            return Err(ApiError::bad(
                "NATIVE_WINDOW_OBJECT",
                "캔버스에 native-window 오브젝트를 먼저 만드세요",
            ));
        }
        i.project
    };
    let value = rpc(&app, json!({"action":"create","canvasId":canvas,"projectId":project,"actor":actor,"objectId":object,"registrationId":registration})).await?;
    if let Err(error) = identity(&app, &h, &canvas, true, true) {
        // Release only this uncommitted allocation, even if its creator lost access.
        // The private host trusts the previously verified actor for destructive cleanup.
        if let Some(id) = value["session"]["id"].as_str().map(str::to_owned) {
            let cleanup = app.clone();
            let canvas = canvas.clone();
            tokio::spawn(async move {
                let _ = rpc_timeout(
                    &cleanup,
                    json!({"action":"delete","canvasId":canvas,"sessionId":id,"actor":actor}),
                    std::time::Duration::from_secs(2),
                )
                .await;
            });
        }
        reconcile_after_delete(app);
        return Err(error);
    }
    Ok(Json(project_response(&value)))
}

async fn state(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, false, false)?;
    let value = rpc(
        &app,
        json!({"action":"state","canvasId":canvas,"sessionId":session,"actor":actor}),
    )
    .await?;
    identity(&app, &h, &canvas, false, false)?;
    Ok(Json(project_response(&value)))
}

fn decode_image(value: &Value, mime: &str, limit: usize) -> ApiResult<Vec<u8>> {
    let width = value["width"]
        .as_u64()
        .filter(|size| (1..=8192).contains(size));
    let height = value["height"]
        .as_u64()
        .filter(|size| (1..=8192).contains(size));
    if width.is_none() || height.is_none() || value["revision"].as_u64().is_none() {
        return Err(ApiError::bad(
            "NATIVE_WINDOW_HOST_PROTOCOL",
            "창 이미지 크기·revision 형식 오류",
        ));
    }
    let bytes = STANDARD
        .decode(value["image"].as_str().ok_or_else(ApiError::internal)?)
        .map_err(|_| ApiError::bad("NATIVE_WINDOW_HOST_PROTOCOL", "창 이미지 base64 형식 오류"))?;
    let valid = if mime == "image/png" {
        bytes.starts_with(b"\x89PNG\r\n\x1a\n")
    } else {
        bytes.starts_with(&[0xff, 0xd8, 0xff])
    };
    if bytes.len() > limit || !valid {
        return Err(ApiError::bad(
            "NATIVE_WINDOW_HOST_PROTOCOL",
            "창 이미지 형식·크기 오류",
        ));
    }
    Ok(bytes)
}

async fn frame(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
) -> ApiResult<Response> {
    let actor = identity(&app, &h, &canvas, false, false)?;
    let value = rpc(
        &app,
        json!({"action":"frame","canvasId":canvas,"sessionId":session,"actor":actor}),
    )
    .await?;
    identity(&app, &h, &canvas, false, false)?;
    let frame = &value["frame"];
    let mut response = decode_image(frame, "image/jpeg", 3 * 1024 * 1024)?.into_response();
    for (name, value) in [
        (header::CONTENT_TYPE, "image/jpeg"),
        (header::CACHE_CONTROL, "private, no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    ] {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    for (name, value) in [
        ("x-wa-frame-width", frame["width"].to_string()),
        ("x-wa-frame-height", frame["height"].to_string()),
        ("x-wa-frame-revision", frame["revision"].to_string()),
    ] {
        response.headers_mut().insert(
            axum::http::HeaderName::from_static(name),
            HeaderValue::from_str(&value).map_err(|_| ApiError::internal())?,
        );
    }
    Ok(response)
}

fn operation(input: &Value) -> ApiResult<(Value, bool)> {
    let kind = input["type"].as_str().unwrap_or("");
    let invalid = || {
        ApiError::bad(
            "NATIVE_WINDOW_INPUT",
            "native window 입력 형식·범위를 확인하세요",
        )
    };
    let number = |key: &str, min: f64, max: f64| {
        input[key]
            .as_f64()
            .filter(|value| value.is_finite() && *value >= min && *value <= max)
            .ok_or_else(invalid)
    };
    let value = match kind {
        "share" => json!({"type":kind,"shared":input["shared"].as_bool().ok_or_else(invalid)?}),
        "control" => {
            json!({"type":kind,"userId":input["userId"].as_str().filter(|id| !id.is_empty() && id.len() <= 200).ok_or_else(invalid)?})
        }
        "click" => json!({"type":kind,"x":number("x",0.0,8192.0)?,"y":number("y",0.0,8192.0)?}),
        "text" => {
            json!({"type":kind,"text":input["text"].as_str().filter(|text| text.len() <= 16*1024).ok_or_else(invalid)?})
        }
        "key" => {
            json!({"type":kind,"key":input["key"].as_str().filter(|key| !key.is_empty() && key.len() <= 80).ok_or_else(invalid)?})
        }
        "scroll" => json!({"type":kind,"deltaY":number("deltaY",-10000.0,10000.0)?}),
        "snapshot" => json!({"type":kind}),
        _ => return Err(invalid()),
    };
    Ok((value, ["share", "control"].contains(&kind)))
}

async fn check_controller(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    operation: &Value,
) -> ApiResult<()> {
    if operation["type"] == "control" {
        let i = crate::device::authorize(app, h, canvas).await?;
        let write = app.device.is_none() || operation["userId"] != i.user;
        crate::device::require_member(app, h, canvas, operation["userId"].as_str().unwrap(), write)
            .await?;
    }
    Ok(())
}

async fn action(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let (operation, manage) = operation(&input)?;
    let actor = identity(&app, &h, &canvas, true, manage)?;
    check_controller(&app, &h, &canvas, &operation).await?;
    let value = rpc(&app, json!({"action":"action","canvasId":canvas,"sessionId":session,"actor":actor,"operation":operation})).await?;
    identity(&app, &h, &canvas, true, manage)?;
    check_controller(&app, &h, &canvas, &operation).await?;
    let mut result = project_response(&value);
    if let Some(capture) = value.get("capture") {
        if operation["type"] != "snapshot" || capture["mime"] != "image/png" {
            return Err(ApiError::bad(
                "NATIVE_WINDOW_HOST_PROTOCOL",
                "예상하지 못한 창 capture 응답",
            ));
        }
        decode_image(capture, "image/png", 5 * 1024 * 1024)?;
        result["capture"] = json!({"image":capture["image"],"mime":"image/png","width":capture["width"],"height":capture["height"],"revision":capture["revision"],"capturedAt":capture["capturedAt"]});
    }
    Ok(Json(result))
}

async fn remove(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    let value = rpc(
        &app,
        json!({"action":"delete","canvasId":canvas,"sessionId":session,"actor":actor}),
    )
    .await?;
    identity(&app, &h, &canvas, true, true)?;
    Ok(Json(project_response(&value)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installation_scope_persists_across_restart_and_copy_but_new_databases_differ() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("source.db");
        let first = {
            let store = Store::open(&file).unwrap();
            installation_namespace(&store.db).unwrap()
        };
        let store = Store::open(&file).unwrap();
        assert_eq!(installation_namespace(&store.db).unwrap(), first);
        drop(store);
        let restored = root.path().join("restored.db");
        std::fs::copy(&file, &restored).unwrap();
        let restored = Store::open(&restored).unwrap();
        assert_eq!(installation_namespace(&restored.db).unwrap(), first);
        let other = Store::open(&root.path().join("other.db")).unwrap();
        assert_ne!(installation_namespace(&other.db).unwrap(), first);
    }

    #[test]
    fn cleanup_requires_a_successful_missing_or_changed_canvas_project_query() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(&root.path().join("scopes.db")).unwrap();
        let user = store
            .register("scope@example.test", "Scope", "fixture-password-123")
            .unwrap();
        let user = user["user"]["id"].as_str().unwrap();
        let project = store.create_project(user, "Kept").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let canvas = store.create_canvas(user, &project, "Canvas").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(
            absent_canvases(&store.db, &[(canvas.clone(), project.clone())])
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            absent_canvases(&store.db, &[(canvas.clone(), "different-project".into())]).unwrap(),
            vec![canvas.clone()]
        );
        store.delete(user, "project", &project).unwrap();
        assert_eq!(
            absent_canvases(&store.db, &[(canvas.clone(), project)]).unwrap(),
            vec![canvas]
        );
        let invalid = rusqlite::Connection::open_in_memory().unwrap();
        assert!(absent_canvases(&invalid, &[("unknown".into(), "unknown".into())]).is_err());
        assert!(installation_namespace(&invalid).is_err());
    }
    #[test]
    fn response_projection_does_not_expose_os_handles_or_credentials() {
        let value = project_response(
            &json!({"sessions":[{"id":"logical","objectId":"node","pid":42,"windowId":123,"token":"secret","shared":false}],"registrations":[{"id":"registration","label":"Approved window","pid":42,"windowId":123}],"pid":42,"private":"secret"}),
        );
        assert_eq!(
            value,
            json!({"sessions":[{"id":"logical","objectId":"node","shared":false,"runtimeOnly":true}],"registrations":[{"id":"registration","label":"Approved window"}]})
        );
    }
    #[test]
    fn operations_are_bounded_and_manage_actions_are_explicit() {
        assert!(operation(&json!({"type":"share","shared":true})).unwrap().1);
        assert!(
            operation(&json!({"type":"control","userId":"editor"}))
                .unwrap()
                .1
        );
        assert!(
            !operation(&json!({"type":"click","x":12,"y":20,"windowId":123}))
                .unwrap()
                .1
        );
        assert_eq!(
            operation(&json!({"type":"snapshot","pid":123})).unwrap().0,
            json!({"type":"snapshot"})
        );
        for value in [
            json!({"type":"exec"}),
            json!({"type":"click","x":-1,"y":0}),
            json!({"type":"text","text":"a".repeat(16385)}),
            json!({"type":"control","userId":""}),
            json!({"type":"share","shared":"true"}),
        ] {
            assert!(operation(&value).is_err());
        }
    }
}
