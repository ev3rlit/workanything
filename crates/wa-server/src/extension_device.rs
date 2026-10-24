//! Device-owner grants are independent of document permissions and never enter iframe IPC.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::{get, post},
    Router,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    path::PathBuf,
    sync::{OnceLock, Weak},
    time::{Duration, Instant},
};
use tokio::sync::watch;
static RUNNING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", deny_unknown_fields)]
enum Operation {
    #[serde(rename = "http.get")]
    HttpGet {
        url: String,
        #[serde(default)]
        headers: BTreeMap<String, String>,
    },
    #[serde(rename = "workspace.read", rename_all = "camelCase")]
    WorkspaceRead { workspace_id: String, path: PathBuf },
    #[serde(rename = "code.run", rename_all = "camelCase")]
    CodeRun { preview_id: String },
    #[serde(rename = "db.query", rename_all = "camelCase")]
    DbQuery {
        connection_id: String,
        query: wa_db::QueryRequest,
    },
}
struct Grant {
    host: Weak<runtime::Runtime>,
    canvas: String,
    owner: String,
    object: String,
    package: Value,
    package_digest: String,
    object_kind: String,
    object_version: u32,
    operation: Operation,
    digest: String,
    created: Instant,
    cancel: watch::Sender<bool>,
}
fn grants() -> &'static Mutex<HashMap<String, Arc<Grant>>> {
    static GRANTS: OnceLock<Mutex<HashMap<String, Arc<Grant>>>> = OnceLock::new();
    GRANTS.get_or_init(Mutex::default)
}
fn bad(message: &str) -> ApiError {
    ApiError::bad("EXTENSION_DEVICE", message)
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    grants().lock().unwrap().retain(|_, g| {
        let remove = canvas.is_none_or(|id| g.canvas == id)
            && g.host
                .upgrade()
                .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime));
        if remove {
            g.cancel.send_replace(true);
        }
        !remove
    });
}
pub fn expire() {
    grants().lock().unwrap().retain(|_, g| {
        let keep = g.host.upgrade().is_some() && g.created.elapsed() < Duration::from_secs(600);
        if !keep {
            g.cancel.send_replace(true);
        }
        keep
    });
}
pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/canvases/{canvas}/runtime/extensions/grants",
            get(list).post(create),
        )
        .route(
            "/canvases/{canvas}/runtime/extensions/grants/{id}",
            axum::routing::delete(remove),
        )
        .route(
            "/canvases/{canvas}/runtime/extensions/grants/{id}/run",
            post(run),
        )
        .route(
            "/canvases/{canvas}/runtime/extensions/code-previews/{id}",
            get(code_review),
        )
}
async fn code_review(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    local(&app, &h, &canvas).await?;
    Ok(Json(
        json!({"run":code_runner::extension_review(&app,&h,&canvas,&id)?,"private":true}),
    ))
}
async fn local(app: &App, h: &HeaderMap, canvas: &str) -> ApiResult<device::Identity> {
    let identity = device::authorize(app, h, canvas).await?;
    identity.require_owner()?;
    Ok(identity)
}
async fn package(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    object: &str,
) -> ApiResult<(Value, String, String, u32)> {
    let actor = local(app, h, canvas).await?;
    let object = actor.document["objects"]
        .as_array()
        .and_then(|objects| objects.iter().find(|o| o["id"] == object))
        .ok_or_else(ApiError::not_found)?;
    let kind = object["kind"]
        .as_str()
        .filter(|v| v.starts_with("plugin:"))
        .ok_or_else(ApiError::forbidden)?
        .to_owned();
    let version = object["contentVersion"].as_u64().unwrap_or(1) as u32;
    let id = object["id"].as_str().ok_or_else(ApiError::not_found)?;
    let resolved = app
        .device
        .as_ref()
        .ok_or_else(ApiError::forbidden)?
        .request(
            h,
            axum::http::Method::GET,
            &["api", "canvases", canvas, "plugins", id, "resolve"],
            None,
        )
        .await?;
    if resolved["available"] != true {
        return Err(bad(
            "확장 버전이 비활성·제거되었거나 원문 schema를 확인할 수 없습니다",
        ));
    }
    let package = &resolved["plugin"];
    let digest = store::digest(
        serde_json::to_string(package)
            .map_err(|_| ApiError::internal())?
            .as_bytes(),
    );
    Ok((
        json!({"id":package["id"],"version":package["packageVersion"],"sha256":digest}),
        digest,
        kind,
        version,
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    object_id: String,
    operation: Operation,
    confirm: bool,
}
async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Create>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    if !input.confirm {
        return Err(bad("정확한 확장 버전·기기 요청을 검토하고 승인하세요"));
    }
    if serde_json::to_vec(&input.operation)
        .map_err(|_| ApiError::internal())?
        .len()
        > 1024 * 1024
    {
        return Err(bad("개인 확장 요청 설정은 최대 1MiB입니다"));
    }
    match &input.operation {
        Operation::HttpGet { url, headers } => {
            let url = reqwest::Url::parse(url).map_err(|_| bad("HTTP(S) URL을 확인하세요"))?;
            if !matches!(url.scheme(), "http" | "https")
                || !url.username().is_empty()
                || url.password().is_some()
                || headers.len() > 64
                || headers.iter().any(|(k, v)| k.len() > 128 || v.len() > 8192)
            {
                return Err(bad("URL·개인 헤더 한도를 확인하세요"));
            }
        }
        Operation::WorkspaceRead { workspace_id, path } => {
            app.runtime.workspace(&canvas, workspace_id)?;
            if path.is_absolute()
                || path.components().any(|part| {
                    !matches!(
                        part,
                        std::path::Component::Normal(_) | std::path::Component::CurDir
                    )
                })
            {
                return Err(bad("승인한 작업 공간 안의 상대 파일만 읽습니다"));
            }
        }
        Operation::CodeRun { preview_id } => {
            code_runner::extension_review(&app, &h, &canvas, preview_id)?;
        }
        Operation::DbQuery {
            connection_id,
            query,
        } => {
            if query.sql.len() > 64 * 1024 || query.params.len() > 1024 {
                return Err(bad("SQL·입력 한도를 확인하세요"));
            }
            remote_db::extension_connection(&app, &h, &canvas, connection_id).await?;
        }
    }
    let (package, package_digest, object_kind, object_version) =
        package(&app, &h, &canvas, &input.object_id).await?;
    let digest = store::digest(
        serde_json::to_string(&input.operation)
            .map_err(|_| ApiError::internal())?
            .as_bytes(),
    );
    let id = store::id();
    let (cancel, _) = watch::channel(false);
    expire();
    let mut all = grants().lock().unwrap();
    if all.len() >= 128 {
        return Err(bad("개인 확장 연결은 최대 128개입니다"));
    }
    all.insert(
        id.clone(),
        Arc::new(Grant {
            host: Arc::downgrade(&app.runtime),
            canvas,
            owner: actor.user,
            object: input.object_id.clone(),
            package: package.clone(),
            package_digest,
            object_kind,
            object_version,
            operation: input.operation,
            digest: digest.clone(),
            created: Instant::now(),
            cancel,
        }),
    );
    Ok(Json(
        json!({"grantId":id,"objectId":input.object_id,"requestDigest":digest,"package":package,"expiresInMs":600000,"private":true,"automaticExecution":false}),
    ))
}
fn lookup(app: &App, canvas: &str, id: &str, user: &str) -> ApiResult<Arc<Grant>> {
    expire();
    grants()
        .lock()
        .unwrap()
        .get(id)
        .filter(|g| {
            g.canvas == canvas
                && g.owner == user
                && !(*g.cancel.borrow())
                && g.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(ApiError::not_found)
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    expire();
    let values:Vec<_>=grants().lock().unwrap().iter().filter(|(_,g)|g.canvas==canvas&&g.owner==actor.user&&g.host.upgrade().is_some_and(|host|Arc::ptr_eq(&host,&app.runtime))).map(|(id,g)|json!({"grantId":id,"objectId":g.object,"requestDigest":g.digest,"package":g.package,"expiresInMs":600000u128.saturating_sub(g.created.elapsed().as_millis()),"private":true})).collect();
    Ok(Json(
        json!({"grants":values,"capabilities":["http.get","workspace.read","code.run","db.query"],"iframeAuthority":false}),
    ))
}
async fn remove(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    let grant = lookup(&app, &canvas, &id, &actor.user)?;
    grant.cancel.send_replace(true);
    grants().lock().unwrap().remove(&id);
    Ok(Json(json!({"ok":true,"privateConfigRemoved":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Run {
    request_digest: String,
    confirm: bool,
}
async fn run(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(input): Input<Run>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    let grant = lookup(&app, &canvas, &id, &actor.user)?;
    if !input.confirm || input.request_digest != grant.digest {
        return Err(bad("검토한 요청 지문과 명시 실행 확인이 필요합니다"));
    }
    validate(&app, &h, &grant).await?;
    use std::sync::atomic::Ordering;
    if RUNNING.fetch_add(1, Ordering::AcqRel) >= 8 {
        RUNNING.fetch_sub(1, Ordering::AcqRel);
        return Err(bad("동시 확장 기기 실행은 최대 8개입니다"));
    }
    struct Running;
    impl Drop for Running {
        fn drop(&mut self) {
            RUNNING.fetch_sub(1, Ordering::AcqRel);
        }
    }
    let _running = Running;
    let mut cancel = grant.cancel.subscribe();
    if *cancel.borrow() {
        return Err(bad("확장 기기 연결이 회수되었습니다"));
    }
    let work = async {
        match grant.operation.clone() {
            Operation::HttpGet { url, headers } => {
                data_tools::extension_get(&app, &h, &canvas, url, headers).await
            }
            Operation::WorkspaceRead { workspace_id, path } => {
                runtime::extension_file(&app, &h, &canvas, workspace_id, path).await
            }
            Operation::CodeRun { preview_id } => {
                code_runner::extension_run(&app, &h, &canvas, &preview_id).await
            }
            Operation::DbQuery {
                connection_id,
                query,
            } => {
                remote_db::extension_query(
                    &app,
                    &h,
                    &canvas,
                    &connection_id,
                    query,
                    wa_db::Cancellation::new(),
                )
                .await
            }
        }
    };
    let authority = async {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if let Err(error) = validate(&app, &h, &grant).await {
                return error;
            }
        }
    };
    let result = tokio::select! {result=work=>result?,_=cancel.changed()=>return Err(bad("확장 기기 요청이 회수·취소되었습니다")),error=authority=>{grant.cancel.send_replace(true);return Err(error)}};
    validate(&app, &h, &grant).await?;
    if *cancel.borrow() {
        return Err(bad("확장 기기 연결이 회수되었습니다"));
    }
    Ok(Json(
        json!({"result":result,"objectId":grant.object,"requestDigest":grant.digest,"private":true,"documentChanged":false}),
    ))
}
async fn validate(app: &App, h: &HeaderMap, grant: &Grant) -> ApiResult<()> {
    let (_, digest, kind, version) = package(app, h, &grant.canvas, &grant.object).await?;
    if digest != grant.package_digest
        || kind != grant.object_kind
        || version != grant.object_version
        || grant.created.elapsed() >= Duration::from_secs(600)
    {
        grant.cancel.send_replace(true);
        return Err(bad(
            "확장·문서 원문 또는 수명이 변경되었습니다. 새로 검토하고 연결하세요",
        ));
    }
    Ok(())
}
