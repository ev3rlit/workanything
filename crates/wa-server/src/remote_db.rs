//! Device-private DB clients. Credentials are never serialised or stored by collaboration.
use crate::*;
use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    sync::{OnceLock, Weak},
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use wa_db::{Cancellation, ConnectionConfig, DbClient, QueryRequest, RowsRequest};

struct Connection {
    host: Weak<runtime::Runtime>,
    canvas: String,
    owner: String,
    client: DbClient,
    readers: HashSet<String>,
    _slot: OwnedSemaphorePermit,
}
struct Job {
    host: Weak<runtime::Runtime>,
    canvas: String,
    connection: String,
    owner: String,
    cancel: Cancellation,
    state: Mutex<Value>,
    created: Instant,
}
fn connections() -> &'static Mutex<HashMap<String, Connection>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Connection>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn connection_slots() -> &'static Arc<Semaphore> {
    static VALUE: OnceLock<Arc<Semaphore>> = OnceLock::new();
    VALUE.get_or_init(|| Arc::new(Semaphore::new(128)))
}
fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn error(value: wa_db::DbError) -> ApiError {
    ApiError::bad("DATABASE_REQUEST", &value.to_string())
}
pub fn revoke_canvas(app: &App, canvas: &str) {
    connections().lock().unwrap().retain(|_, c| {
        let remove = c.canvas == canvas
            && c.host
                .upgrade()
                .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime));
        if remove {
            c.client.disconnect();
        }
        !remove
    });
    jobs().lock().unwrap().retain(|_, j| {
        let remove = j.canvas == canvas
            && j.host
                .upgrade()
                .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime));
        if remove {
            j.cancel.cancel();
        }
        !remove
    });
}
pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/canvases/{canvas}/runtime/connections",
            get(list).post(connect),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}",
            axum::routing::delete(disconnect),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}/catalog",
            get(catalog),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}/columns",
            get(columns),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}/rows",
            post(rows),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}/query",
            post(query),
        )
        .route(
            "/canvases/{canvas}/runtime/connections/{id}/access",
            post(access),
        )
        .route(
            "/canvases/{canvas}/runtime/db-jobs/{id}",
            get(job).delete(cancel),
        )
}
fn prune() {
    connections()
        .lock()
        .unwrap()
        .retain(|_, c| c.host.upgrade().is_some());
    jobs().lock().unwrap().retain(|_, j| {
        let keep = j.host.upgrade().is_some() && j.created.elapsed() < Duration::from_secs(600);
        if !keep {
            j.cancel.cancel();
        }
        keep
    });
}
async fn local(app: &App, h: &HeaderMap, canvas: &str) -> ApiResult<crate::device::Identity> {
    let i = crate::device::authorize(app, h, canvas).await?;
    i.require_owner()?;
    Ok(i)
}
fn lookup(app: &App, canvas: &str, id: &str, user: &str) -> ApiResult<DbClient> {
    let all = connections().lock().unwrap();
    let connection = all
        .get(id)
        .filter(|c| {
            c.canvas == canvas
                && (c.owner == user || c.readers.contains(user))
                && c.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .ok_or_else(ApiError::forbidden)?;
    Ok(connection.client.clone())
}
async fn connect(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(config): Input<ConnectionConfig>,
) -> ApiResult<Json<Value>> {
    let i = local(&app, &h, &canvas).await?;
    prune();
    // Reserve before connect() yields, so pending network/authentication work
    // cannot race the retained connection limit. Failure and disconnect release
    // the same owned permit automatically.
    let slot = connection_slots()
        .clone()
        .try_acquire_owned()
        .map_err(|_| {
            ApiError::bad(
                "DATABASE_LIMIT",
                "연결 한도입니다. 사용하지 않는 개인 연결을 해제하세요",
            )
        })?;
    let client = DbClient::connect(config).await.map_err(error)?;
    if let Err(e) = local(&app, &h, &canvas).await {
        client.disconnect();
        return Err(e);
    }
    let id = store::id();
    let engine = client.engine();
    connections().lock().unwrap().insert(
        id.clone(),
        Connection {
            host: Arc::downgrade(&app.runtime),
            canvas,
            owner: i.user,
            client,
            readers: HashSet::new(),
            _slot: slot,
        },
    );
    Ok(Json(
        json!({"connectionId":id,"engine":engine,"private":true,"runtimeOnly":true,"credentials":"memory-only; explicit reconnect after restart"}),
    ))
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    prune();
    let values:Vec<_>=connections().lock().unwrap().iter().filter(|(_,c)|c.canvas==canvas&&(c.owner==i.user||c.readers.contains(&i.user))&&c.host.upgrade().is_some_and(|host|Arc::ptr_eq(&host,&app.runtime))).map(|(id,c)|json!({"connectionId":id,"engine":c.client.engine(),"ownerId":c.owner,"private":c.readers.is_empty(),"runtimeOnly":true})).collect();
    Ok(Json(json!({"connections":values})))
}
async fn disconnect(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let i = local(&app, &h, &canvas).await?;
    lookup(&app, &canvas, &id, &i.user)?;
    let c = {
        let mut all = connections().lock().unwrap();
        if all.get(&id).is_none_or(|c| c.owner != i.user) {
            return Err(ApiError::forbidden());
        }
        all.remove(&id).ok_or_else(ApiError::not_found)?
    };
    c.client.disconnect();
    jobs().lock().unwrap().retain(|_, job| {
        if job.connection == id {
            job.cancel.cancel();
            *job.state.lock().unwrap() = json!({"status":"cancelled"});
            false
        } else {
            true
        }
    });
    Ok(Json(json!({"ok":true,"runtimeOnly":true})))
}
async fn catalog(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    let client = lookup(&app, &canvas, &id, &i.user)?;
    let value = client.catalog(Cancellation::new()).await.map_err(error)?;
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    lookup(&app, &canvas, &id, &i.user)?;
    Ok(Json(
        serde_json::to_value(value).map_err(|_| ApiError::internal())?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ColumnInput {
    schema: String,
    table: String,
}
async fn columns(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Query(q): Query<ColumnInput>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    let client = lookup(&app, &canvas, &id, &i.user)?;
    let values = client
        .columns(&q.schema, &q.table, Cancellation::new())
        .await
        .map_err(error)?;
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    lookup(&app, &canvas, &id, &i.user)?;
    Ok(Json(json!({"columns":values})))
}
async fn rows(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(q): Input<RowsRequest>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    let client = lookup(&app, &canvas, &id, &i.user)?;
    let value = client.rows(q, Cancellation::new()).await.map_err(error)?;
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    lookup(&app, &canvas, &id, &i.user)?;
    Ok(Json(json!({"result":value,"runtimeOnly":true})))
}
async fn query(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(q): Input<QueryRequest>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    let client = lookup(&app, &canvas, &id, &i.user)?;
    prune();
    let job_id = store::id();
    let job = Arc::new(Job {
        host: Arc::downgrade(&app.runtime),
        canvas: canvas.clone(),
        connection: id.clone(),
        owner: i.user,
        cancel: Cancellation::new(),
        state: Mutex::new(json!({"status":"running"})),
        created: Instant::now(),
    });
    {
        // Count and admit under one lock across all of this user's connections.
        // Per-DbClient permits alone do not bound simultaneous jobs submitted
        // to different connections.
        let mut all = jobs().lock().unwrap();
        if all
            .values()
            .filter(|j| j.owner == job.owner && j.state.lock().unwrap()["status"] == "running")
            .count()
            >= 4
        {
            return Err(ApiError::bad(
                "DATABASE_BUSY",
                "개인 동시 조회는 최대 4개입니다",
            ));
        }
        all.insert(job_id.clone(), job.clone());
    }
    tokio::spawn(async move {
        let result = client.query(q, job.cancel.clone()).await;
        let valid = crate::device::authorize(&app, &h, &canvas)
            .await
            .and_then(|i| lookup(&app, &canvas, &id, &i.user).map(|_| ()));
        *job.state.lock().unwrap() = if valid.is_err() {
            job.cancel.cancel();
            json!({"status":"cancelled","error":{"code":"DATABASE_REVOKED","message":"현재 연결 접근 권한이 회수되었습니다"}})
        } else {
            match result {
                Ok(value) => json!({"status":"completed","result":value}),
                Err(e) => {
                    json!({"status":if job.cancel.is_cancelled(){"cancelled"}else{"failed"},"error":{"code":"DATABASE_REQUEST","message":e.to_string()}})
                }
            }
        };
    });
    Ok(Json(json!({"jobId":job_id,"runtimeOnly":true})))
}
async fn get_job(app: &App, h: &HeaderMap, canvas: &str, id: &str) -> ApiResult<Arc<Job>> {
    let i = crate::device::authorize(app, h, canvas).await?;
    let j = jobs()
        .lock()
        .unwrap()
        .get(id)
        .filter(|j| {
            j.owner == i.user
                && j.canvas == canvas
                && j.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(ApiError::forbidden)?;
    lookup(app, canvas, &j.connection, &i.user)?;
    Ok(j)
}
async fn job(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let job = get_job(&app, &h, &canvas, &id).await?;
    let value = job.state.lock().unwrap().clone();
    Ok(Json(value))
}
async fn cancel(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    get_job(&app, &h, &canvas, &id).await?.cancel.cancel();
    Ok(Json(json!({"ok":true,"cancellationRequested":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Grant {
    user_id: String,
    allow: bool,
}
async fn access(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(grant): Input<Grant>,
) -> ApiResult<Json<Value>> {
    let i = local(&app, &h, &canvas).await?;
    crate::device::require_member(&app, &h, &canvas, &grant.user_id, false).await?;
    let mut all = connections().lock().unwrap();
    let c = all
        .get_mut(&id)
        .filter(|c| {
            c.owner == i.user
                && c.canvas == canvas
                && c.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .ok_or_else(ApiError::forbidden)?;
    if grant.allow {
        c.readers.insert(grant.user_id);
    } else {
        c.readers.remove(&grant.user_id);
        for job in jobs()
            .lock()
            .unwrap()
            .values()
            .filter(|j| j.connection == id && j.owner == grant.user_id)
        {
            job.cancel.cancel();
        }
    }
    Ok(Json(json!({"ok":true,"runtimeOnly":true})))
}

pub(crate) async fn extension_connection(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    id: &str,
) -> ApiResult<Value> {
    let actor = local(app, h, canvas).await?;
    let client = lookup(app, canvas, id, &actor.user)?;
    Ok(json!({"connectionId":id,"engine":client.engine(),"private":true}))
}
pub(crate) async fn extension_query(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    id: &str,
    query: QueryRequest,
    cancel: Cancellation,
) -> ApiResult<Value> {
    let actor = local(app, h, canvas).await?;
    let client = lookup(app, canvas, id, &actor.user)?;
    struct Lease(Cancellation);
    impl Drop for Lease {
        fn drop(&mut self) {
            self.0.cancel();
        }
    }
    let _lease = Lease(cancel.clone());
    let result = client.query(query, cancel).await.map_err(error)?;
    local(app, h, canvas).await?;
    lookup(app, canvas, id, &actor.user)?;
    serde_json::to_value(result).map_err(|_| ApiError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn simultaneous_connects_respect_device_connection_limit() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("private.sqlite");
        rusqlite::Connection::open(&database).unwrap();
        let mut store = Store::open(&directory.path().join("accounts.db")).unwrap();
        let account = store
            .register("db-race@example.test", "DB", "fixture-pass-123")
            .unwrap();
        let owner = account["user"]["id"].as_str().unwrap();
        let project = store.create_project(owner, "DB limit").unwrap();
        let canvas = store
            .create_canvas(owner, project["project"]["id"].as_str().unwrap(), "DB")
            .unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let (events, _) = broadcast::channel(16);
        let app = App {
            device: None,
            assets: crate::assets::Storage::sqlite(),
            identity: Arc::new(crate::identity::Identity::disabled()),
            store: Arc::new(Mutex::new(store)),
            events,
            connections: Arc::new(AtomicUsize::new(0)),
            runtime: runtime::Runtime::new(Some(directory.path().into())).unwrap(),
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            "authorization",
            format!("Bearer {}", account["token"].as_str().unwrap())
                .parse()
                .unwrap(),
        );
        let connect_once = || {
            connect(
                State(app.clone()),
                headers.clone(),
                Path(canvas.clone()),
                Input(ConnectionConfig::sqlite(&database)),
            )
        };
        for _ in 0..127 {
            let _ = connect_once().await.unwrap();
        }
        // All candidates enter while there is one free slot. The slot must be
        // reserved before the asynchronous SELECT 1 connection check yields.
        let values = futures_util::future::join_all((0..8).map(|_| connect_once())).await;
        let admitted = values.iter().filter(|value| value.is_ok()).count();
        revoke_canvas(&app, &canvas);
        assert_eq!(
            admitted, 1,
            "pending connects must count toward the 128-slot limit"
        );
        let Json(first) = connect_once().await.expect("disconnect releases capacity");
        let Json(second) = connect_once().await.unwrap();
        let barrier = Arc::new(tokio::sync::Barrier::new(16));
        let mut requests = Vec::new();
        for index in 0..16 {
            let app = app.clone();
            let headers = headers.clone();
            let canvas = canvas.clone();
            let id = if index % 2 == 0 { &first } else { &second }["connectionId"]
                .as_str()
                .unwrap()
                .to_owned();
            let barrier = barrier.clone();
            requests.push(tokio::spawn(async move {
                barrier.wait().await;
                query(
                    State(app),
                    headers,
                    Path((canvas, id)),
                    Input(QueryRequest::new("WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<100000000) SELECT sum(n) FROM x")),
                )
                .await
            }));
        }
        let admitted = futures_util::future::join_all(requests)
            .await
            .into_iter()
            .filter_map(|value| value.unwrap().ok())
            .collect::<Vec<_>>();
        assert_eq!(
            admitted.len(),
            4,
            "one user has four jobs across connections"
        );
        for Json(job) in admitted {
            let _ = cancel(
                State(app.clone()),
                headers.clone(),
                Path((canvas.clone(), job["jobId"].as_str().unwrap().into())),
            )
            .await
            .unwrap();
        }
        revoke_canvas(&app, &canvas);
    }
}
