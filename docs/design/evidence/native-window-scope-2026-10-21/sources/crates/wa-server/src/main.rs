mod agents;
mod assets;
#[cfg(test)]
mod backup_tests;
mod browser;
mod code_runner;
mod dashboard;
mod data_tools;
mod identity;
mod integrity;
mod live_browser;
mod live_window;
mod local_owner;
mod media;
mod metrics;
mod operations;
mod plugins;
mod review;
mod routes;
mod runtime;
mod snapshots;
mod socket;
mod store;
use axum::{
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use clap::{Parser, Subcommand};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{atomic::AtomicUsize, Arc, Mutex},
};
use store::Store;
use tokio::sync::broadcast;

#[derive(Parser)]
#[command(version, about = "WorkAnything 셀프호스팅 협업 서버")]
struct Args {
    #[arg(long, env = "WA_BIND", default_value = "127.0.0.1:4780")]
    bind: String,
    #[arg(long, env = "WA_DATA_DIR", default_value = "var")]
    data_dir: PathBuf,
    #[arg(long, env = "WA_WEB_DIR", default_value = "apps/web/dist")]
    web_dir: PathBuf,
    /// Enable trusted-admin execution on this host. Shell processes are not an OS sandbox.
    #[arg(long, env = "WA_WORKSPACE_ROOT")]
    workspace_root: Option<PathBuf>,
    /// Desktop child only: gracefully stop when the owning parent's stdin pipe closes.
    #[arg(long)]
    exit_on_stdin_close: bool,
    #[command(subcommand)]
    command: Option<AdminCommand>,
}
#[derive(Subcommand)]
enum AdminCommand {
    BootstrapAdmin {
        #[arg(long)]
        email: String,
        #[arg(long, default_value = "관리자")]
        name: String,
    },
    GrantAdmin {
        #[arg(long)]
        email: String,
    },
    Backup {
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        include_config_dir: Option<PathBuf>,
    },
    Restore {
        #[arg(long)]
        input: PathBuf,
    },
    /// Read-only compatibility check. Does not initialize or migrate the database.
    UpgradeCheck,
    /// Read-only SQLite/CRDT diagnosis. Preserves source DB and WAL; does not repair.
    Diagnose,
    /// Inspect or explicitly change historical snapshot retention while stopped.
    StoragePolicy {
        #[arg(long,value_parser=clap::value_parser!(u32).range(1..=10000))]
        history_versions: Option<u32>,
    },
    /// Export included proxy/TLS/operator files to a new private directory.
    ConfigExport {
        #[arg(long)]
        output_dir: PathBuf,
    },
}
#[derive(Clone)]
struct App {
    assets: Arc<assets::Storage>,
    store: Arc<Mutex<Store>>,
    events: broadcast::Sender<Value>,
    connections: Arc<AtomicUsize>,
    runtime: Arc<runtime::Runtime>,
    identity: Arc<identity::Identity>,
}
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: String,
    message: String,
}
type ApiResult<T> = Result<T, ApiError>;
/// API bodies share the same machine-readable error contract as document commands.
struct Input<T>(T);
impl<S, T> axum::extract::FromRequest<S> for Input<T>
where
    S: Send + Sync,
    T: serde::de::DeserializeOwned,
{
    type Rejection = ApiError;
    async fn from_request(request: axum::extract::Request, state: &S) -> ApiResult<Self> {
        Json::<T>::from_request(request, state)
            .await
            .map(|Json(value)| Self(value))
            .map_err(|rejection| ApiError {
                status: rejection.status(),
                code: "VALIDATION_FAILED".into(),
                message: "JSON 요청의 필드·형식·크기를 확인하세요".into(),
            })
    }
}
impl ApiError {
    fn bad(code: &str, message: &str) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: code.into(),
            message: message.into(),
        }
    }
    fn conflict(code: &str, message: &str) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: code.into(),
            message: message.into(),
        }
    }
    fn forbidden() -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            code: "NOT_AUTHORIZED".into(),
            message: "이 문서에 대한 권한이 없습니다".into(),
        }
    }
    fn unauthorized() -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code: "UNAUTHENTICATED".into(),
            message: "인증 정보를 확인하세요".into(),
        }
    }
    fn not_found() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "NOT_FOUND".into(),
            message: "대상을 찾을 수 없습니다".into(),
        }
    }
    fn internal() -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            code: "STORAGE_ERROR".into(),
            message: "저장에 실패했습니다. 변경은 확정되지 않았습니다".into(),
        }
    }
    fn value(&self) -> Value {
        metrics::get()
            .rejected
            .with_label_values(&[self.status.as_str()])
            .inc();
        json!({"ok":false,"type":"error","code":self.code,"message":self.message})
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(self.value())).into_response()
    }
}
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        metrics::get().storage_errors.inc();
        tracing::error!(error=%e,"database error");
        integrity::sqlite_error(&e).unwrap_or_else(Self::internal)
    }
}
impl From<wa_core::Error> for ApiError {
    fn from(e: wa_core::Error) -> Self {
        Self::bad("VALIDATION_FAILED", &e.to_string())
    }
}
impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        metrics::get().storage_errors.inc();
        tracing::error!(error=%e,"filesystem error");
        Self::internal()
    }
}
fn bearer(headers: &HeaderMap) -> ApiResult<&str> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(ApiError::unauthorized)
}
fn auth(store: &Store, headers: &HeaderMap) -> ApiResult<String> {
    store.authenticate(bearer(headers)?)
}
fn publish(app: &App, applied: (Value, Option<Value>)) -> Value {
    if let Some(event) = applied.1 {
        let _ = app.events.send(event);
    }
    applied.0
}

fn backup_database(
    source: &rusqlite::Connection,
    output: &std::path::Path,
) -> Result<(), Box<dyn std::error::Error>> {
    source.backup(rusqlite::DatabaseName::Main, output, None)?;
    // SQLite's backup API copies the WAL-mode header. A portable single-file backup
    // must not need writable -wal/-shm sidecars when restored from read-only media.
    {
        let archive = rusqlite::Connection::open(output)?;
        let mode: String = archive.query_row("PRAGMA journal_mode=DELETE", [], |row| row.get(0))?;
        if mode != "delete" {
            return Err("백업 journal mode 정규화 실패".into());
        }
    }
    std::fs::File::open(output)?.sync_all()?;
    Ok(())
}

fn parent_pipe_closed() -> tokio::sync::oneshot::Receiver<()> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    // Dedicated std thread avoids Tokio stdin's uncancellable blocking-pool read on Ctrl+C.
    std::thread::spawn(move || {
        use std::io::Read;
        let mut input = std::io::stdin().lock();
        let mut buffer = [0u8; 256];
        loop {
            match input.read(&mut buffer) {
                Ok(0) => break,
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
        let _ = sender.send(());
    });
    receiver
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "wa_server=info,tower_http=info".into()),
        )
        .init();
    let args = Args::parse();
    std::fs::create_dir_all(&args.data_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&args.data_dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let owner = local_owner::Lease::acquire(&args.data_dir)?;
    let db_path = args.data_dir.join("workanything.db");
    if let Some(AdminCommand::Diagnose) = &args.command {
        let result = match integrity::diagnose(&db_path) {
            Ok(value) => value,
            Err(error) => {
                json!({"ok":false,"schemaVersion":1,"code":error.code,"message":error.message,"readOnlySource":true,"repairAttempted":false})
            }
        };
        let ok = result["ok"] == true;
        println!("{result}");
        if !ok {
            return Err("저장 원본 진단 실패: 출력된 code와 원본 DB/WAL을 보존하세요".into());
        }
        return Ok(());
    }
    if let Some(AdminCommand::UpgradeCheck) = &args.command {
        let probe = operations::inspect(&db_path).map_err(|e| e.message)?;
        println!(
            "{}",
            json!({"ok":probe.compatible,"database":probe,"supportedDatabaseSchemas":[1,2],"documentSchemaVersion":1,"protocolVersions":[1]})
        );
        return Ok(());
    }
    if let Some(AdminCommand::Restore { input }) = &args.command {
        let result = operations::restore(input, &args.data_dir)
            .map_err(|e| format!("{}: {}", e.code, e.message))?;
        println!("{result}");
        return Ok(());
    }
    if let Some(AdminCommand::Backup {
        output,
        include_config_dir,
    }) = &args.command
    {
        let result = operations::backup(&db_path, output, include_config_dir.as_deref())
            .map_err(|e| format!("{}: {}", e.code, e.message))?;
        println!("{result}");
        return Ok(());
    }
    let store = Store::open(&db_path).map_err(|e| format!("{}: {}", e.code, e.message))?;
    if let Some(AdminCommand::BootstrapAdmin { email, name }) = &args.command {
        let result = identity::bootstrap_admin(&store, email, name).map_err(|e| e.message)?;
        println!("{result}");
        return Ok(());
    }
    if let Some(AdminCommand::GrantAdmin { email }) = &args.command {
        identity::grant_admin(&store.db, email).map_err(|e| e.message)?;
        println!("{}", json!({"ok":true,"serverAdmin":email}));
        return Ok(());
    }
    if let Some(AdminCommand::StoragePolicy { history_versions }) = &args.command {
        let pruned = history_versions
            .map(|count| operations::set_history_limit(&store.db, count, "local-operator"))
            .transpose()
            .map_err(|e| e.message)?;
        println!(
            "{}",
            json!({"ok":true,"prunedVersions":pruned,"storage":operations::status(&store.db).map_err(|e|e.message)?})
        );
        return Ok(());
    }
    if let Some(AdminCommand::ConfigExport { output_dir }) = &args.command {
        let result =
            operations::export_configuration(&store.db, output_dir).map_err(|e| e.message)?;
        println!("{result}");
        return Ok(());
    }
    let assets = assets::Storage::from_env(&store.db).map_err(|error| error.message)?;
    let (events, _) = broadcast::channel(1024);
    let host_settings = operations::HostSettings {
        bind: args.bind.clone(),
        web_dir: args.web_dir.clone(),
        workspace_root: args.workspace_root.clone(),
    };
    let runtime = runtime::Runtime::new(args.workspace_root)?;
    let saved_configuration = operations::configuration(&store.db).map_err(|e| e.message)?;
    let identity = if let Some(value) = &saved_configuration {
        identity::Identity::from_env_with_private(Some(&value.identity))
    } else {
        identity::Identity::from_env()
    }
    .map_err(|e| e.message)?;
    let app = App {
        assets,
        identity: Arc::new(identity),
        store: Arc::new(Mutex::new(store)),
        events,
        connections: Arc::new(AtomicUsize::new(0)),
        runtime,
    };
    let listener = tokio::net::TcpListener::bind(&args.bind).await?;
    operations::save_configuration(&app.store.lock().unwrap().db, &app.identity, host_settings)
        .map_err(|e| e.message)?;
    app.assets
        .persist(&app.store.lock().unwrap().db)
        .map_err(|error| error.message)?;
    live_window::start_reconciler(app.clone());
    let router = routes::router(app, &args.web_dir);
    owner.publish(listener.local_addr()?, args.exit_on_stdin_close)?;
    tracing::info!(address=%listener.local_addr()?,"WorkAnything ready");
    let parent_closed = args.exit_on_stdin_close.then(parent_pipe_closed);
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            if let Some(closed) = parent_closed {
                tokio::select! {_=tokio::signal::ctrl_c()=>{},_=closed=>{}}
            } else {
                let _ = tokio::signal::ctrl_c().await;
            }
        })
        .await?;
    Ok(())
}
