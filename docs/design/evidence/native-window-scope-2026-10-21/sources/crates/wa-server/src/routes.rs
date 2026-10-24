use crate::*;
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::{header, HeaderValue},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use std::sync::atomic::Ordering;
use tower_http::{
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Register {
    #[serde(default, alias = "invitation")]
    invite: Option<String>,
    name: String,
    email: String,
    password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    email: String,
    password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Title {
    title: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    email: String,
    role: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UpdateInput {
    pub update: String,
    pub idempotency_key: String,
}

pub(crate) fn router(app: App, web: &std::path::Path) -> Router {
    let api = Router::new()
        .merge(crate::agents::router())
        .merge(crate::code_runner::router())
        .merge(crate::dashboard::router())
        .merge(crate::local_owner::router())
        .merge(crate::media::router())
        .merge(crate::runtime::router())
        .merge(crate::plugins::router())
        .merge(crate::browser::router())
        .merge(crate::live_browser::router())
        .merge(crate::live_window::router())
        .merge(crate::data_tools::router())
        .merge(crate::identity::router())
        .merge(crate::snapshots::router())
        .merge(crate::operations::router())
        .route("/health", get(health))
        .route("/ready", get(health))
        .route("/metrics", get(metrics))
        .route("/capabilities", get(capabilities))
        .route("/register", post(register))
        .route("/login", post(login))
        .route("/logout", post(logout))
        .route("/me", get(me))
        .route("/projects", get(projects).post(create_project))
        .route(
            "/projects/{id}",
            axum::routing::patch(rename_project).delete(delete_project),
        )
        .route("/projects/{id}/members", get(members).post(set_member))
        .route("/projects/{id}/canvases", get(canvases).post(create_canvas))
        .route("/projects/{id}/assets", post(upload_asset))
        .route("/assets/{id}", get(asset))
        .route(
            "/canvases/{id}",
            get(canvas).patch(rename_canvas).delete(delete_canvas),
        )
        .route("/canvases/{id}/commands", post(command))
        .route("/canvases/{id}/updates", post(update))
        .route("/canvases/{id}/history", get(history))
        .route("/canvases/{id}/ws", get(crate::socket::ws))
        .route("/plugins", get(plugins).post(install_plugin))
        .fallback(|| async { ApiError::not_found() });
    Router::new()
        .nest("/api", api)
        .fallback_service(
            ServeDir::new(web).not_found_service(ServeFile::new(web.join("index.html"))),
        )
        .layer(DefaultBodyLimit::max(20 * 1024 * 1024))
        .layer(TraceLayer::new_for_http())
        .layer(
            tower_http::set_header::SetResponseHeaderLayer::if_not_present(
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
        )
        .with_state(app)
}
async fn health(State(app): State<App>) -> ApiResult<Json<Value>> {
    app.store
        .lock()
        .unwrap()
        .db
        .query_row("SELECT 1", [], |r| r.get::<_, i64>(0))?;
    Ok(Json(
        json!({"ok":true,"schemaVersion":1,"protocolVersion":1}),
    ))
}
async fn metrics(State(app): State<App>, headers: HeaderMap) -> ApiResult<impl IntoResponse> {
    {
        let store = app.store.lock().unwrap();
        let user = auth(&store, &headers)?;
        crate::identity::admin(&store.db, &user)?;
    }
    crate::metrics::get()
        .connections
        .set(app.connections.load(Ordering::Relaxed) as i64);
    Ok((
        [(
            axum::http::header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        crate::metrics::text(),
    ))
}
async fn capabilities(State(app): State<App>) -> Json<Value> {
    let mut value = json!({
        "protocolVersion":1,"schemaVersion":1,"transport":"http+websocket","crdt":"yjs-v1",
        "objects":["sticky","markdown","code","mermaid","shape","emoji","image","video","section","connector","plugin:*"],
        "commands":["create","patch","delete","textInsert","textDelete"],
        "features":{"realtime":true,"offlineMerge":true,"serverOwner":true,"plugins":"declarative-schema-v1","mcp":false},
        "limits":{"objectsPerCanvas":5000,"documentBytes":wa_core::MAX_STATE_BYTES,"historyVersions":100},
        "ai":{"required":false,"billingProxy":false,"automaticProviderFallback":false,"serverCallsModels":false,"externalCLI":true,"agentSkills":true,"privateJobs":true,"deviceWorkerRequiredForQueuedJobs":true,"transports":["external","local-http","remote-http","stdio"],"approval":"object-groups+preview-hash+revision","contextDependencies":true,"images":"explicit-PNG-JPEG-WebP-with-declared-vision","processExecution":"device-opt-in-not-OS-sandbox"}
    });
    value["owner"] = crate::local_owner::status();
    value["limits"]["historyVersions"] =
        crate::operations::history_limit(&app.store.lock().unwrap().db)
            .map(|v| json!(v))
            .unwrap_or(Value::Null);
    value["objects"] = json!([
        "sticky",
        "text",
        "markdown",
        "code",
        "mermaid",
        "shape",
        "emoji",
        "image",
        "video",
        "audio",
        "pdf",
        "section",
        "frame",
        "connector",
        "terminal",
        "database",
        "git",
        "workspace",
        "browser",
        "preview",
        "native-window",
        "path",
        "icon",
        "component",
        "instance",
        "variable",
        "theme",
        "font",
        "library",
        "canvas-info",
        "json",
        "jsonschema",
        "table",
        "openapi",
        "request",
        "decision",
        "board",
        "plugin:*"
    ]);
    value["objectKindList"] = json!(
        "built-in examples; unknown/custom payload is preserved, renderer availability is separate"
    );
    value["conditions"] = json!({"serverRenderer":false,"guiRendererRequiredFor":["html","png","jpeg","webp","pdf"],"runtimeOperatorOptIn":app.runtime.enabled().is_ok(),"runtimeConfigurationIsNotExecutionProof":true,"cliDatabaseWriter":false,"closedDocumentOwner":"same-server-directory-lock","localFileIPC":"not-used; server owns storage for open and closed documents"});
    Json(value)
}
async fn register(State(app): State<App>, Input(input): Input<Register>) -> ApiResult<Json<Value>> {
    let value = tokio::task::spawn_blocking(move || {
        let store = app.store.lock().unwrap();
        crate::identity::register(
            &store,
            &app.identity,
            &input.email,
            &input.name,
            &input.password,
            input.invite.as_deref(),
        )
    })
    .await
    .map_err(|_| ApiError::internal())??;
    Ok(Json(value))
}
async fn login(State(app): State<App>, Input(input): Input<Login>) -> ApiResult<Json<Value>> {
    let value = tokio::task::spawn_blocking(move || {
        app.store
            .lock()
            .unwrap()
            .login(&input.email, &input.password)
    })
    .await
    .map_err(|_| ApiError::internal())??;
    Ok(Json(value))
}
async fn logout(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    auth(&s, &headers)?;
    s.db.execute(
        "DELETE FROM sessions WHERE hash=?",
        [store::digest(bearer(&headers)?.as_bytes())],
    )?;
    let _ = app.events.send(json!({"type":"permissions"}));
    Ok(Json(json!({"ok":true})))
}
async fn me(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(json!({"user":s.user(&auth(&s,&h)?)?})))
}
async fn projects(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.projects(&auth(&s, &h)?)?))
}
async fn create_project(
    State(app): State<App>,
    h: HeaderMap,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(s.create_project(&user, &input.title)?))
}
async fn canvases(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.canvases(&auth(&s, &h)?, &id)?))
}
async fn create_canvas(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.create_canvas(&auth(&s, &h)?, &id, &input.title)?))
}
async fn canvas(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.canvas(&auth(&s, &h)?, &id)?))
}
async fn members(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.members(&auth(&s, &h)?, &id)?))
}
async fn set_member(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Member>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let result = s.member(&auth(&s, &h)?, &id, &input.email, &input.role)?;
    let _ = app
        .events
        .send(json!({"type":"permissions","projectId":id}));
    Ok(Json(result))
}
async fn rename_project(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.rename(
        &auth(&s, &h)?,
        "project",
        &id,
        &input.title,
    )?))
}
async fn rename_canvas(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.rename(
        &auth(&s, &h)?,
        "canvas",
        &id,
        &input.title,
    )?))
}
async fn delete_project(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let result = s.delete(&auth(&s, &h)?, "project", &id)?;
    let _ = app
        .events
        .send(json!({"type":"permissions","projectId":id}));
    drop(s);
    live_window::reconcile_after_delete(app);
    Ok(Json(result))
}
async fn delete_canvas(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let result = s.delete(&auth(&s, &h)?, "canvas", &id)?;
    let _ = app.events.send(json!({"type":"permissions","canvasId":id}));
    drop(s);
    live_window::reconcile_after_delete(app);
    Ok(Json(result))
}
async fn command(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<wa_core::Command>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let payload = serde_json::to_value(&input).map_err(|_| ApiError::internal())?;
    let result = s.apply(
        &user,
        &id,
        store::ApplyRequest {
            key: &input.idempotency_key,
            payload: &payload,
            expected: input.expected_revision.as_deref(),
            command: Some(&input),
            update: None,
        },
    )?;
    Ok(Json(publish(&app, result)))
}
pub(crate) fn apply_update(
    app: &App,
    user: &str,
    id: &str,
    input: &UpdateInput,
) -> ApiResult<Value> {
    let bytes = STANDARD
        .decode(&input.update)
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "base64 변경 형식 오류"))?;
    if bytes.len() > wa_core::MAX_STATE_BYTES {
        return Err(ApiError::bad("VALIDATION_FAILED", "변경 크기 제한 초과"));
    }
    let mut s = app.store.lock().unwrap();
    let result = s.apply(
        user,
        id,
        store::ApplyRequest {
            key: &input.idempotency_key,
            payload: &json!({"update":input.update}),
            expected: None,
            command: None,
            update: Some(&bytes),
        },
    )?;
    Ok(publish(app, result))
}
async fn update(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<UpdateInput>,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    Ok(Json(apply_update(&app, &user, &id, &input)?))
}
async fn history(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    Ok(Json(s.history(&auth(&s, &h)?, &id)?))
}
async fn plugins(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    auth(&s, &h)?;
    Ok(Json(s.plugins()?))
}
async fn install_plugin(
    State(app): State<App>,
    h: HeaderMap,
    Input(manifest): Input<Value>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let result = s.install_plugin(&user, &manifest)?;
    let _ = app.events.send(json!({"type":"plugins"}));
    Ok(Json(result))
}
async fn upload_asset(
    State(app): State<App>,
    h: HeaderMap,
    Path(project): Path<String>,
    mut multipart: Multipart,
) -> ApiResult<Json<Value>> {
    let user = auth(&app.store.lock().unwrap(), &h)?;
    app.store.lock().unwrap().role(&user, &project, true)?;
    let field = multipart
        .next_field()
        .await
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "multipart 형식 오류"))?
        .ok_or_else(|| ApiError::bad("VALIDATION_FAILED", "파일 누락"))?;
    let name = field.file_name().unwrap_or("attachment").to_owned();
    let mime = field
        .content_type()
        .unwrap_or("application/octet-stream")
        .to_owned();
    let bytes = field
        .bytes()
        .await
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "첨부파일 읽기 실패"))?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(ApiError::bad(
            "ASSET_TOO_LARGE",
            "첨부파일은 최대 16MiB입니다",
        ));
    }
    let id = store::id();
    app.assets.put(&project, &id, &bytes).await?;
    let committed = (|| -> ApiResult<()> {
        let s = app.store.lock().unwrap();
        let current = auth(&s, &h)?;
        if current != user {
            return Err(ApiError::unauthorized());
        }
        s.role(&user, &project, true)?;
        s.db.execute(
            "INSERT INTO assets VALUES(?,?,?,?,?,?)",
            params![id, project, name, mime, bytes.as_ref(), store::now()],
        )?;
        Ok(())
    })();
    if let Err(error) = committed {
        app.assets.remove_uncommitted(&project, &id, &bytes).await;
        return Err(error);
    }
    Ok(Json(
        json!({"asset":{"id":id,"name":name,"mime":mime,"bytes":bytes.len(),"url":format!("/api/assets/{id}")},"storage":app.assets.name()}),
    ))
}
async fn asset(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (user, project, mime, bytes) = {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        let (project, mime, bytes): (String, String, Vec<u8>) =
            s.db.query_row(
                "SELECT project_id,mime,bytes FROM assets WHERE id=?",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or_else(ApiError::not_found)?;
        s.role(&user, &project, false)?;
        (user, project, mime, bytes)
    };
    let (bytes, backend) = app.assets.read(&project, &id, bytes).await;
    {
        let s = app.store.lock().unwrap();
        let current = auth(&s, &h)?;
        if current != user {
            return Err(ApiError::unauthorized());
        }
        s.role(&user, &project, false)?;
    }
    // Only the bounded, resource-free SVG subset may be displayed inline.
    // Arbitrary uploads retain the existing download-only MIME treatment.
    let safe_svg = mime == "image/svg+xml" && crate::media::inspect(&bytes, &mime).is_ok();
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        "x-workanything-asset-storage",
        HeaderValue::from_static(backend),
    );
    let safe = [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
        "video/mp4",
        "audio/mpeg",
        "application/pdf",
    ]
    .contains(&mime.as_str())
        || safe_svg;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(if safe {
            &mime
        } else {
            "application/octet-stream"
        })
        .unwrap(),
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    if !safe {
        response.headers_mut().insert(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_static("attachment"),
        );
    }
    Ok(response)
}
