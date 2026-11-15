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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateCanvasRequest {
    title: String,
    #[serde(default)]
    initial_objects: Vec<wa_core::Object>,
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
        .merge(crate::device_relay::router())
        .merge(crate::identity::router())
        .merge(crate::snapshots::router())
        .merge(crate::operations::router())
        .merge(crate::personal_copy::router())
        .merge(crate::personal_owner::router())
        .merge(crate::ui_selection::router())
        .merge(crate::browser_design::router())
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
        .route(
            "/canvases/{id}/review-initializations",
            get(review_initializations),
        )
        .route(
            "/canvases/{id}/review-initializations/{record}",
            get(review_initialization_source),
        )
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
pub(crate) fn device_router(app: App) -> Router {
    Router::new()
        .nest(
            "/api",
            Router::new()
                .merge(crate::runtime::router())
                .merge(crate::code_runner::router())
                .merge(crate::remote_db::router())
                .merge(crate::imports::router())
                .merge(crate::extension_device::router())
                .merge(crate::workers::router())
                .merge(crate::live_browser::router())
                .merge(crate::live_window::router())
                .merge(crate::browser::router())
                .merge(crate::data_tools::router())
                .route(
                    "/ready",
                    get(|| async { Json(json!({"ok":true,"device":true})) }),
                )
                .route(
                    "/health",
                    get(|| async { Json(json!({"ok":true,"device":true})) }),
                ),
        )
        .layer(DefaultBodyLimit::max(20 * 1024 * 1024))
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
        "objects":["sticky","markdown","code","mermaid","shape","emoji","image","video","section","connector","ui-design","plugin:*"],
        "uiDesign":{"format":"workanything.ui-design.v1","tailwind":"4.3.3","freePrimitives":true,"selection":"authenticated-principal-ephemeral","selectionTTLSeconds":90,"commands":["wa design create","wa design selection","wa design apply"],"mockState":"private-viewer","authorJavaScript":false},
        "commands":["create","patch","delete","textInsert","textDelete","uiApply"],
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
        "ide-project",
        "ide-file",
        "ide-view",
        "plugin:*"
    ]);
    value["objectKindList"] = json!(
        "built-in examples; unknown/custom payload is preserved, renderer availability is separate"
    );
    value["ide"] = json!({"modelVersion":1,"sourceMode":"managed","canonicalText":"same-Object-Y.Text","views":["code","document","table","runtime"],"profiles":[{"kind":"web-static","version":1,"separateHostRequired":true,"automaticStart":false}],"fileTextBytes":1_000_000,"deviceSecretsInDocument":false,"runtimeAvailabilityRequiresExplicitHostAndUserPermission":true});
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
async fn me(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(crate::personal_owner::execute_scoped(
            &s,
            &h,
            "personalAuth",
            &Value::Null,
        )?));
    }
    Ok(Json(json!({"user":s.user(&auth(&s,&h)?)?})))
}
async fn projects(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(
            json!({"projects":crate::personal_owner::execute_scoped(&s,&h,"listPersonalProjects",&Value::Null)?}),
        ));
    }
    Ok(Json(s.projects(&auth(&s, &h)?)?))
}
async fn create_project(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(
            json!({"project":crate::personal_owner::execute_scoped(&s,&h,"createPersonalProject",&json!({"title":input.title}))?}),
        ));
    }
    let user = auth(&s, &h)?;
    Ok(Json(s.create_project(&user, &input.title)?))
}
async fn canvases(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(
            json!({"canvases":crate::personal_owner::execute_scoped(&s,&h,"listPersonalCanvases",&json!({"projectId":id}))?}),
        ));
    }
    Ok(Json(s.canvases(&auth(&s, &h)?, &id)?))
}
async fn create_canvas(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<CreateCanvasRequest>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(
            json!({"canvas":crate::personal_owner::execute_scoped(&s,&h,"createPersonalCanvas",&json!({"projectId":id,"title":input.title,"initialObjects":input.initial_objects}))?}),
        ));
    }
    let user = auth(&s, &h)?;
    Ok(Json(if input.initial_objects.is_empty() {
        s.create_canvas(&user, &id, &input.title)?
    } else {
        s.create_canvas_seeded(&user, &id, &input.title, input.initial_objects)?
    }))
}
async fn canvas(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if let Some(link) = crate::browser_design::session(&s.db, &h)? {
        return Ok(Json(crate::browser_design::context(&s.db, &link, &id)?));
    }
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(crate::personal_owner::execute_scoped(
            &s,
            &h,
            "documentContext",
            &json!({"id":id}),
        )?));
    }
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
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        crate::personal_owner::execute_scoped(
            &s,
            &h,
            "renamePersonalProject",
            &json!({"id":id,"title":input.title}),
        )?;
        return Ok(Json(json!({"ok":true})));
    }
    Ok(Json(s.rename(
        &auth(&s, &h)?,
        "project",
        &id,
        &input.title,
    )?))
}
async fn rename_canvas(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<Title>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        crate::personal_owner::execute_scoped(
            &s,
            &h,
            "renamePersonalCanvas",
            &json!({"id":id,"title":input.title}),
        )?;
        return Ok(Json(json!({"ok":true})));
    }
    Ok(Json(s.rename(
        &auth(&s, &h)?,
        "canvas",
        &id,
        &input.title,
    )?))
}
async fn delete_project(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        crate::personal_owner::execute_scoped(&s, &h, "deletePersonalProject", &json!({"id":id}))?;
        return Ok(Json(json!({"ok":true})));
    }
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
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        crate::personal_owner::execute_scoped(&s, &h, "deletePersonalCanvas", &json!({"id":id}))?;
        return Ok(Json(json!({"ok":true})));
    }
    let result = s.delete(&auth(&s, &h)?, "canvas", &id)?;
    let _ = app.events.send(json!({"type":"permissions","canvasId":id}));
    drop(s);
    live_window::reconcile_after_delete(app);
    Ok(Json(result))
}
async fn command(
    State(app): State<App>,
    capability: Option<axum::Extension<Arc<crate::personal_owner::Capability>>>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(input): Input<wa_core::Command>,
) -> ApiResult<Json<Value>> {
    let browser_link = {
        let store = app.store.lock().unwrap();
        crate::browser_design::session(&store.db, &h)?
    };
    if let Some(link) = browser_link {
        return Ok(Json(
            crate::browser_design::command(&app, &link, &id, &input).await?,
        ));
    }
    let mut s = app.store.lock().unwrap();
    if crate::personal_owner::authorized(capability.as_ref().map(|v| v.0.as_ref()), &h) {
        return Ok(Json(crate::personal_owner::execute_scoped(
            &s,
            &h,
            "command",
            &json!({"id":id,"command":input}),
        )?));
    }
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
async fn review_initializations(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    Ok(Json(store.review_initializations(&auth(&store, &h)?, &id)?))
}
async fn review_initialization_source(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, record)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let store = app.store.lock().unwrap();
    Ok(Json(store.review_initialization_source(
        &auth(&store, &h)?,
        &canvas,
        &record,
    )?))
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
    let image_input = field.name() == Some("imageInput");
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
    if image_input {
        crate::image_input::inspect(&bytes, &mime)?;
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
    // Container signatures select a bounded media family; full payload/codec
    // validation remains in the decoder. A claimed MIME alone is insufficient.
    let media_mime = wa_core::media_mime::canonical(&bytes, &mime, None)
        .ok()
        .flatten();
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        "x-workanything-asset-storage",
        HeaderValue::from_static(backend),
    );
    let safe = ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&mime.as_str())
        || safe_svg
        || media_mime.is_some();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(if safe {
            media_mime.unwrap_or(&mime)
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
