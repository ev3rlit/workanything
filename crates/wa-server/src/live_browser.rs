//! Actual browser-session proxy. Renderer authentication never reaches the browser process.
use crate::*;
use axum::{
    extract::{Path, State},
    http::{header, HeaderValue},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};

pub fn router() -> Router<App> {
    Router::new()
        .route("/runtime/browser", get(capabilities))
        .route(
            "/canvases/{canvas}/runtime/browsers",
            get(list).post(create),
        )
        .route(
            "/canvases/{canvas}/runtime/browsers/source/{workspace}",
            get(source),
        )
        .route(
            "/canvases/{canvas}/runtime/browsers/{session}",
            axum::routing::delete(remove),
        )
        .route(
            "/canvases/{canvas}/runtime/browsers/{session}/state",
            get(state),
        )
        .route(
            "/canvases/{canvas}/runtime/browsers/{session}/frame",
            get(frame),
        )
        .route(
            "/canvases/{canvas}/runtime/browsers/{session}/actions",
            post(action),
        )
}
fn configuration() -> ApiResult<(String, String)> {
    let address = std::env::var("WA_BROWSER_HOST_URL").map_err(|_| {
        ApiError::bad(
            "BROWSER_DISABLED",
            "운영자가 별도 browser host를 연결해야 합니다",
        )
    })?;
    let url = reqwest::Url::parse(&address)
        .map_err(|_| ApiError::bad("BROWSER_CONFIG", "browser host 설정 오류"))?;
    let token = std::env::var("WA_BROWSER_HOST_TOKEN").unwrap_or_default();
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || token.len() < 32
    {
        return Err(ApiError::bad(
            "BROWSER_CONFIG",
            "private browser host URL/token 설정을 확인하세요",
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
        app.runtime.enabled()?;
        return Ok(
            json!({"id":i.user,"name":i.name,"editor":i.local_owner||i.role!="viewer","operator":i.local_owner,"documentWritable":i.role!="viewer"}),
        );
    }
    #[cfg(not(test))]
    return Err(ApiError::bad(
        "RUNTIME_DEVICE_REQUIRED",
        "브라우저는 내 기기 실행 서비스를 연결하세요",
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
        Ok(
            json!({"id":user,"name":name,"editor":role!="viewer","operator":operator,"documentWritable":role!="viewer"}),
        )
    }
}
async fn rpc(app: &App, body: Value) -> ApiResult<Value> {
    if app.device.is_some() {
        let app = app.clone();
        return tokio::task::spawn_blocking(move || crate::content_host::browser_rpc(&app, body))
            .await
            .map_err(|_| ApiError::internal())?;
    }
    let (address, token) = configuration()?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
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
                "BROWSER_HOST_UNREACHABLE",
                "browser host에 연결할 수 없습니다",
            )
        })?;
    let status = response.status();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ApiError::bad("BROWSER_HOST_READ", "browser host 응답을 읽을 수 없습니다"))?
    {
        if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err(ApiError::bad(
                "BROWSER_FRAME_LIMIT",
                "browser host 응답 크기 제한 초과",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|_| ApiError::bad("BROWSER_HOST_PROTOCOL", "browser host 응답 형식 오류"))?;
    if !status.is_success() || value["ok"] == false {
        let code = value["code"].as_str().unwrap_or("BROWSER_HOST");
        let message = value["message"]
            .as_str()
            .unwrap_or("browser host 작업 실패");
        let status = match status.as_u16() {
            401 | 403 => StatusCode::FORBIDDEN,
            404 => StatusCode::NOT_FOUND,
            429 => StatusCode::TOO_MANY_REQUESTS,
            _ => StatusCode::BAD_REQUEST,
        };
        return Err(ApiError {
            status,
            code: code.chars().take(80).collect(),
            message: message.chars().take(500).collect(),
        });
    }
    Ok(value)
}
async fn capabilities(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let (_, _, local_owner) = crate::device::actor(&app, &h).await?;
    Ok(Json(
        json!({"enabled":if app.device.is_some(){crate::content_host::browser_available()}else{app.runtime.enabled().is_ok()&&configuration().is_ok()},"deviceOwned":app.device.is_some(),"localOwner":local_owner,"sandbox":true,"sessionsSharedOnlyByExplicitConsent":true,"default":"private","transport":"authenticated-jpeg-and-typed-input","maxFps":2,"snapshotIsolation":{"enabled":app.device.is_some()&&crate::content_host::snapshot_available(),"kind":"snapshot-only","profile":"web-static","profileVersion":1,"requiresDeviceOwner":true,"heldKeys":false},"runtimeOnly":true}),
    ))
}
async fn source(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, workspace)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    identity(&app, &h, &canvas, false, false)?;
    let runtime = app.runtime.clone();
    let value = tokio::task::spawn_blocking(move || runtime.preview_source(&canvas, &workspace))
        .await
        .map_err(|_| ApiError::internal())??;
    Ok(Json(value))
}
async fn check_source(app: &App, canvas: &str, value: &mut Value) {
    let Some(source) = value.get_mut("source") else {
        return;
    };
    let Some(workspace) = source["workspaceId"].as_str().map(String::from) else {
        return;
    };
    let runtime = app.runtime.clone();
    let canvas = canvas.to_owned();
    let current =
        tokio::task::spawn_blocking(move || runtime.preview_source(&canvas, &workspace)).await;
    if let Ok(Ok(current)) = current {
        let status =
            if source["status"] == "reported" && source["verification"] == "loaded-page-marker" {
                if source["revision"] == current["revision"]
                    && source["fingerprint"] == current["fingerprint"]
                {
                    "fresh"
                } else {
                    "stale"
                }
            } else {
                "unknown"
            };
        source["status"] = json!(status);
        source["current"] = current;
        source["checkedAt"] = json!(store::now());
    } else {
        source["status"] = json!("unknown");
        source["reason"] = json!("연결된 작업 공간의 소스 지문을 확인할 수 없습니다");
    }
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, false, false)?;
    let mut value = rpc(
        &app,
        json!({"action":"list","canvasId":canvas,"actor":actor}),
    )
    .await?;
    if let Some(sessions) = value["sessions"].as_array_mut() {
        for session in sessions {
            check_source(&app, &canvas, session).await;
        }
    }
    identity(&app, &h, &canvas, false, false)?;
    Ok(Json(value))
}
async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    let snapshot = crate::content_host::snapshot_policy(&input)?;
    let object_id = input["objectId"]
        .as_str()
        .ok_or_else(|| ApiError::bad("BROWSER_OBJECT", "브라우저 오브젝트 ID가 필요합니다"))?;
    {
        let identity = crate::device::authorize(&app, &h, &canvas).await?;
        if let Some(policy) = &snapshot {
            identity.require_write()?;
            validate_snapshot_view(&identity.document, object_id, policy)?;
        } else if !identity.document["objects"]
            .as_array()
            .is_some_and(|objects| {
                objects.iter().any(|object| {
                    object["id"] == object_id
                        && ["browser", "preview"].contains(&object["kind"].as_str().unwrap_or(""))
                })
            })
        {
            return Err(ApiError::bad("BROWSER_OBJECT", "캔버스에 browser/preview 오브젝트를 먼저 만드세요. IDE 실행은 snapshot-only 모드가 필요합니다"));
        }
    }
    let mut body = input
        .as_object()
        .cloned()
        .ok_or_else(|| ApiError::bad("BROWSER_INPUT", "요청은 object여야 합니다"))?;
    body.insert("action".into(), json!("create"));
    body.insert("canvasId".into(), json!(canvas));
    body.insert("actor".into(), actor);
    let mut value = rpc(&app, Value::Object(body)).await?;
    if let Some(session) = value.get_mut("session") {
        check_source(&app, &canvas, session).await;
    }
    identity(&app, &h, &canvas, true, true)?;
    Ok(Json(value))
}

fn validate_snapshot_view(
    document: &Value,
    object_id: &str,
    policy: &crate::content_host::SnapshotPolicy,
) -> ApiResult<()> {
    use wa_core::canvas_ide::{
        FileEncoding, FileView, ManagedFile, ManagedProject, ProfileKind, ViewKind, FILE_NAMESPACE,
        PROJECT_NAMESPACE, VIEW_NAMESPACE,
    };
    let invalid = || {
        ApiError::bad("BROWSER_SNAPSHOT_OBJECT", "snapshot 실행은 같은 관리형 프로젝트의 runtime 보기·HTML entry·web-static v1 profile에 연결해야 합니다")
    };
    let objects = document["objects"].as_array().ok_or_else(invalid)?;
    let object = objects
        .iter()
        .find(|object| object["id"] == object_id && object["kind"] == "ide-view")
        .ok_or_else(invalid)?;
    let view: FileView =
        serde_json::from_value(object["data"]["ideView"].clone()).map_err(|_| invalid())?;
    let isolation = &policy.isolation;
    if view.namespace != VIEW_NAMESPACE
        || !matches!(view.view, ViewKind::Runtime)
        || view.project_id != isolation.project_id
        || view.target_id != isolation.entry_id
    {
        return Err(invalid());
    }
    let object = objects
        .iter()
        .find(|object| object["id"] == view.project_id && object["kind"] == "ide-project")
        .ok_or_else(invalid)?;
    let project: ManagedProject =
        serde_json::from_value(object["data"]["ide"].clone()).map_err(|_| invalid())?;
    let entry = project.entries.get(&view.target_id).ok_or_else(invalid)?;
    let profile = project
        .profiles
        .get(&entry.profile_id)
        .ok_or_else(invalid)?;
    let object = objects
        .iter()
        .find(|object| object["id"] == entry.file_id && object["kind"] == "ide-file")
        .ok_or_else(invalid)?;
    let file: ManagedFile =
        serde_json::from_value(object["data"]["ideFile"].clone()).map_err(|_| invalid())?;
    if project.namespace != PROJECT_NAMESPACE
        || project.version != 1
        || profile.version != 1
        || !matches!(profile.kind, ProfileKind::WebStatic)
        || profile.id != isolation.profile_id
        || file.namespace != FILE_NAMESPACE
        || file.project_id != view.project_id
        || file.deleted == Some(true)
        || file.encoding != FileEncoding::Utf8
        || file.media_type != "text/html"
        || file.path != policy.entry_path
    {
        return Err(invalid());
    }
    Ok(())
}
async fn state(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, false, false)?;
    let mut value = rpc(
        &app,
        json!({"action":"state","canvasId":canvas,"sessionId":session,"actor":actor}),
    )
    .await?;
    if let Some(session) = value.get_mut("session") {
        check_source(&app, &canvas, session).await;
    }
    identity(&app, &h, &canvas, false, false)?;
    Ok(Json(value))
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
    let bytes = STANDARD
        .decode(frame["image"].as_str().ok_or_else(ApiError::internal)?)
        .map_err(|_| ApiError::internal())?;
    let mut response = bytes.into_response();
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
        ("x-wa-frame-zoom", frame["zoom"].to_string()),
        ("x-wa-frame-revision", frame["revision"].to_string()),
    ] {
        response.headers_mut().insert(
            axum::http::HeaderName::from_static(name),
            HeaderValue::from_str(&value).map_err(|_| ApiError::internal())?,
        );
    }
    Ok(response)
}
async fn action(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
    Input(input): Input<Value>,
) -> ApiResult<Json<Value>> {
    let manage =
        ["share", "control", "close", "debug"].contains(&input["type"].as_str().unwrap_or(""));
    let actor = identity(&app, &h, &canvas, true, manage)?;
    if input["type"] == "control" {
        let target = input["userId"]
            .as_str()
            .ok_or_else(|| ApiError::bad("BROWSER_INPUT", "입력 담당자 ID가 필요합니다"))?;
        let write = app.device.is_none() || actor["id"] != target;
        crate::device::require_member(&app, &h, &canvas, target, write).await?;
    }
    let mut body = json!({"action":"action","canvasId":canvas,"sessionId":session,"actor":actor,"operation":input});
    if body["operation"]["type"] == "debug" {
        let identity = crate::device::authorize(&app, &h, &canvas).await?;
        identity.require_owner()?;
        identity.require_write()?;
        body["debugDocument"] = identity.document;
    }
    let mut value = rpc(&app, body).await?;
    if let Some(session) = value.get_mut("state") {
        check_source(&app, &canvas, session).await;
    }
    for key in ["capture", "pick"] {
        if let Some(metadata) = value.get_mut(key) {
            check_source(&app, &canvas, metadata).await;
        }
    }
    identity(&app, &h, &canvas, true, manage)?;
    Ok(Json(value))
}
async fn remove(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, session)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = identity(&app, &h, &canvas, true, true)?;
    Ok(Json(
        rpc(
            &app,
            json!({"action":"delete","canvasId":canvas,"sessionId":session,"actor":actor}),
        )
        .await?,
    ))
}
