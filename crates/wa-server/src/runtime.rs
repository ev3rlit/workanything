//! Operator-enabled execution host. Runtime references and results never mutate a document.
use crate::*;
use axum::{
    extract::{Path as RoutePath, Query, State},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use rusqlite::{
    hooks::{AuthAction, AuthContext, Authorization},
    limits::Limit,
    types::ValueRef,
    Connection, OpenFlags,
};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

const OUTPUT_LIMIT: usize = 256 * 1024;
const RESULT_LIMIT: usize = 1024 * 1024;
const IDLE_SECONDS: u64 = 600;

pub struct Runtime {
    root: Option<PathBuf>,
    host_id: String,
    workspaces: Mutex<HashMap<(String, String), PathBuf>>,
    terminals: Mutex<HashMap<String, Arc<Terminal>>>,
    databases: Mutex<HashMap<(String, String), Database>>,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    file_writes: Mutex<()>,
    pub(crate) http_requests: crate::data_tools::HttpRequests,
}
struct Database {
    path: PathBuf,
    workspace: String,
    owner: String,
    readers: HashSet<String>,
}
struct Job {
    canvas: String,
    database: String,
    owner: String,
    created: Instant,
    cancel: Arc<AtomicBool>,
    state: Mutex<Value>,
}
struct Terminal {
    canvas: String,
    owner: String,
    readers: Mutex<HashSet<String>>,
    workspace: String,
    input_owner: Mutex<String>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    #[cfg(unix)]
    session_id: Option<i32>,
    output: Mutex<Output>,
    status: Mutex<String>,
    activity: Mutex<Instant>,
    observers: Mutex<HashMap<(String, String), Instant>>,
}
#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    offset: u64,
}
impl Output {
    fn push(&mut self, bytes: &[u8]) {
        self.offset += bytes.len() as u64;
        self.bytes.extend(bytes);
        while self.bytes.len() > OUTPUT_LIMIT {
            self.bytes.pop_front();
        }
    }
    fn read(&self, after: u64) -> Value {
        let start = self.offset - self.bytes.len() as u64;
        let skip = after.saturating_sub(start).min(self.bytes.len() as u64) as usize;
        let bytes: Vec<u8> = self.bytes.iter().skip(skip).copied().collect();
        json!({"output":STANDARD.encode(bytes),"encoding":"base64","startOffset":start,"nextOffset":self.offset,"truncated":after<start})
    }
}
impl Terminal {
    fn stop(&self) {
        {
            let mut status = self.status.lock().unwrap();
            if status.as_str() == "stopped" {
                return;
            }
            *status = "stopped".into();
        }
        #[cfg(unix)]
        {
            use nix::{
                sys::signal::{killpg, Signal},
                unistd::Pid,
            };
            // portable-pty establishes a distinct session with setsid(). Shell
            // job control puts background jobs in *other* process groups; only
            // killing the foreground and shell groups leaves those jobs alive.
            if let Some(session) = self.session_id {
                for group in pty_session_groups(session) {
                    let _ = killpg(Pid::from_raw(group), Signal::SIGKILL);
                }
            }
        }
        let _ = self.killer.lock().unwrap().kill();
    }
    fn snapshot(&self, id: &str, after: Option<u64>) -> Value {
        let mut observers = self.observers.lock().unwrap();
        observers.retain(|_, seen| seen.elapsed() < Duration::from_secs(30));
        let mut result = after
            .map(|offset| self.output.lock().unwrap().read(offset))
            .unwrap_or_else(|| json!({}));
        result["id"] = json!(id);
        result["canvasId"] = json!(self.canvas);
        result["workspaceId"] = json!(self.workspace);
        result["ownerId"] = json!(self.owner);
        result["sharedWith"] = json!(*self.readers.lock().unwrap());
        result["inputOwner"] = json!(*self.input_owner.lock().unwrap());
        result["status"] = json!(*self.status.lock().unwrap());
        if let Ok(size) = self.master.lock().unwrap().get_size() {
            result["cols"] = json!(size.cols);
            result["rows"] = json!(size.rows);
        }
        result["observerCount"] = json!(observers.len());
        result
    }
}
#[cfg(unix)]
fn pty_session_groups(session: i32) -> HashSet<i32> {
    use nix::unistd::{getpgid, getsid, Pid};
    let mut groups = HashSet::new();
    if session <= 1 || getsid(None).is_ok_and(|own| own.as_raw() == session) {
        return groups;
    }
    // Inventory has no filenames, command lines or caller-provided arguments.
    // Every signal target is reclassified with OS getsid/getpgid; an unrelated
    // user's process or the desktop/server session is never selected by PPID.
    let Ok(mut inventory) = Command::new("/bin/ps")
        .args(["-axo", "pid="])
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return groups;
    };
    let mut bytes = Vec::new();
    if let Some(stdout) = inventory.stdout.take() {
        let _ = stdout.take(1024 * 1024).read_to_end(&mut bytes);
    }
    let _ = inventory.kill();
    let _ = inventory.wait();
    for id in String::from_utf8_lossy(&bytes).split_whitespace() {
        let Ok(pid) = id.parse::<i32>() else { continue };
        if pid > 1 && getsid(Some(Pid::from_raw(pid))).is_ok_and(|sid| sid.as_raw() == session) {
            if let Ok(group) = getpgid(Some(Pid::from_raw(pid))) {
                if group.as_raw() > 1 {
                    groups.insert(group.as_raw());
                }
            }
        }
    }
    groups
}
impl Drop for Terminal {
    fn drop(&mut self) {
        self.stop();
    }
}
impl Runtime {
    pub fn shutdown(&self) {
        for terminal in self.terminals.lock().unwrap().values() {
            terminal.stop();
        }
        for job in self.jobs.lock().unwrap().values() {
            job.cancel.store(true, Ordering::Relaxed);
        }
        self.workspaces.lock().unwrap().clear();
        self.databases.lock().unwrap().clear();
        self.http_requests.revoke(None);
    }
    pub fn new_device(root: Option<PathBuf>) -> std::io::Result<Arc<Self>> {
        Self::new(root)
    }
    pub fn revoke_canvas(&self, canvas: &str) {
        self.http_requests.revoke(Some(canvas));
        self.terminals.lock().unwrap().retain(|_, session| {
            if session.canvas == canvas {
                session.stop();
                false
            } else {
                true
            }
        });
        self.workspaces
            .lock()
            .unwrap()
            .retain(|(scope, _), _| scope != canvas);
        self.databases
            .lock()
            .unwrap()
            .retain(|(scope, _), _| scope != canvas);
        self.jobs.lock().unwrap().retain(|_, job| {
            if job.canvas == canvas {
                job.cancel.store(true, Ordering::Relaxed);
                false
            } else {
                true
            }
        });
    }
    pub fn new(root: Option<PathBuf>) -> std::io::Result<Arc<Self>> {
        let root = root.map(std::fs::canonicalize).transpose()?;
        if root.as_ref().is_some_and(|p| !p.is_dir()) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "workspace root는 디렉터리여야 합니다",
            ));
        }
        let runtime = Arc::new(Self {
            root,
            host_id: store::id(),
            workspaces: Mutex::default(),
            terminals: Mutex::default(),
            databases: Mutex::default(),
            jobs: Mutex::default(),
            file_writes: Mutex::default(),
            http_requests: Default::default(),
        });
        let weak = Arc::downgrade(&runtime);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(15));
            let Some(runtime) = weak.upgrade() else {
                break;
            };
            runtime.cleanup();
        });
        Ok(runtime)
    }
    pub(crate) fn enabled(&self) -> ApiResult<&Path> {
        self.root.as_deref().ok_or_else(|| {
            ApiError::bad(
                "RUNTIME_DISABLED",
                "이 기기 연결에서 작업 폴더 범위를 승인한 뒤 다시 연결하세요",
            )
        })
    }
    /// Opaque source identity for a preview provider. File bytes never leave this host.
    pub(crate) fn preview_source(&self, canvas: &str, workspace: &str) -> ApiResult<Value> {
        use sha2::{Digest, Sha256};
        let root = self.git_workspace(canvas, workspace)?;
        let deadline = Instant::now() + Duration::from_secs(5);
        let (status, head) = git_output(
            &root,
            &[],
            &["rev-parse".into(), "--verify".into(), "HEAD".into()],
            deadline,
        )?;
        if !status.success() {
            return Err(ApiError::bad(
                "PREVIEW_SOURCE",
                "검토할 Git HEAD가 없습니다",
            ));
        }
        let (status, names) = git_output(
            &root,
            &[],
            &[
                "ls-files".into(),
                "--cached".into(),
                "--others".into(),
                "--exclude-standard".into(),
                "-z".into(),
            ],
            deadline,
        )?;
        if !status.success() || names.len() > RESULT_LIMIT {
            return Err(ApiError::bad(
                "PREVIEW_SOURCE",
                "소스 파일 목록을 확인할 수 없습니다",
            ));
        }
        let mut paths = names
            .split(|b| *b == 0)
            .filter(|name| !name.is_empty())
            .collect::<Vec<_>>();
        paths.sort();
        paths.dedup();
        if paths.len() > 5000 {
            return Err(ApiError::bad(
                "PREVIEW_SOURCE_LIMIT",
                "소스 지문은 최대 5000파일입니다",
            ));
        }
        let mut hash = Sha256::new();
        hash.update(b"workanything-preview-source-v1\0");
        hash.update(&head);
        let mut bytes = 0usize;
        for name in &paths {
            if Instant::now() > deadline {
                return Err(ApiError::bad(
                    "PREVIEW_SOURCE_LIMIT",
                    "소스 지문 확인 시간이 초과됐습니다",
                ));
            }
            let relative = std::str::from_utf8(name)
                .map_err(|_| ApiError::bad("PREVIEW_SOURCE", "소스 파일명은 UTF-8이어야 합니다"))?;
            let relative = Path::new(relative);
            if relative.is_absolute()
                || relative
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir))
            {
                return Err(ApiError::bad(
                    "PREVIEW_SOURCE",
                    "소스 경로가 범위를 벗어났습니다",
                ));
            }
            let filename = root.join(relative);
            hash.update((name.len() as u64).to_le_bytes());
            hash.update(name);
            let metadata = match std::fs::symlink_metadata(&filename) {
                Ok(value) => value,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    hash.update(b"missing\0");
                    continue;
                }
                Err(_) => {
                    return Err(ApiError::bad(
                        "PREVIEW_SOURCE",
                        "소스 파일을 읽을 수 없습니다",
                    ))
                }
            };
            let content = if metadata.file_type().is_symlink() {
                hash.update(b"symlink\0");
                std::fs::read_link(&filename)
                    .map_err(|_| ApiError::bad("PREVIEW_SOURCE", "소스 링크를 읽을 수 없습니다"))?
                    .to_string_lossy()
                    .as_bytes()
                    .to_vec()
            } else if metadata.is_file() {
                let canonical = std::fs::canonicalize(&filename).map_err(|_| {
                    ApiError::bad("PREVIEW_SOURCE", "소스 경로를 확인할 수 없습니다")
                })?;
                if !canonical.starts_with(&root) {
                    return Err(ApiError::bad(
                        "PREVIEW_SOURCE",
                        "다른 작업 공간의 파일은 읽지 않습니다",
                    ));
                }
                if metadata.len() > 2 * 1024 * 1024 {
                    return Err(ApiError::bad(
                        "PREVIEW_SOURCE_LIMIT",
                        "소스 파일 하나는 최대 2MiB입니다",
                    ));
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    hash.update((metadata.permissions().mode() & 0o111).to_le_bytes());
                }
                std::fs::read(canonical)
                    .map_err(|_| ApiError::bad("PREVIEW_SOURCE", "소스 파일을 읽을 수 없습니다"))?
            } else {
                return Err(ApiError::bad(
                    "PREVIEW_SOURCE",
                    "Git submodule·디렉터리 소스 지문은 확인할 수 없습니다",
                ));
            };
            bytes += content.len();
            if bytes > 20 * 1024 * 1024 {
                return Err(ApiError::bad(
                    "PREVIEW_SOURCE_LIMIT",
                    "소스 지문은 최대 20MiB입니다",
                ));
            }
            hash.update((content.len() as u64).to_le_bytes());
            hash.update(content);
        }
        let revision = std::str::from_utf8(&head)
            .map_err(|_| ApiError::bad("PREVIEW_SOURCE", "Git revision 형식 오류"))?
            .trim();
        Ok(
            json!({"schemaVersion":1,"revision":revision,"fingerprint":format!("{:x}",hash.finalize()),"algorithm":"workanything-preview-source-v1","files":paths.len(),"bytes":bytes}),
        )
    }
    fn inside(&self, path: &Path) -> ApiResult<PathBuf> {
        let root = self.enabled()?;
        let candidate = if path.is_absolute() {
            path.to_owned()
        } else {
            root.join(path)
        };
        let canonical = std::fs::canonicalize(candidate)
            .map_err(|_| ApiError::bad("RUNTIME_PATH", "실행 host 경로를 찾을 수 없습니다"))?;
        if !canonical.starts_with(root) {
            return Err(ApiError::bad(
                "RUNTIME_PATH",
                "허용된 workspace root 바깥 경로입니다",
            ));
        }
        Ok(canonical)
    }
    pub(crate) fn workspace(&self, canvas: &str, workspace: &str) -> ApiResult<PathBuf> {
        self.enabled()?;
        let path = self
            .workspaces
            .lock()
            .unwrap()
            .get(&(canvas.into(), workspace.into()))
            .cloned()
            .ok_or_else(|| {
                ApiError::bad(
                    "WORKSPACE_NOT_ATTACHED",
                    "실행 host 작업 공간을 먼저 연결하세요",
                )
            })?;
        self.inside(&path)
    }
    fn terminal(&self, canvas: &str, id: &str) -> ApiResult<Arc<Terminal>> {
        self.enabled()?;
        self.terminals
            .lock()
            .unwrap()
            .get(id)
            .filter(|s| s.canvas == canvas)
            .cloned()
            .ok_or_else(|| {
                ApiError::conflict(
                    "RUNTIME_DISCONNECTED",
                    "실행 세션이 없습니다. 서버 재시작 뒤에는 새 세션을 연결하세요",
                )
            })
    }
    fn git_workspace(&self, canvas: &str, id: &str) -> ApiResult<PathBuf> {
        let path = self.workspace(canvas, id)?;
        let root = self.enabled()?;
        let mut directory = path.clone();
        loop {
            let metadata = directory.join(".git");
            if std::fs::symlink_metadata(&metadata).is_ok() {
                let metadata = self.inside(&metadata)?;
                let git_dir = if metadata.is_dir() {
                    metadata
                } else {
                    let text = small_git_file(&metadata)?;
                    let target = text
                        .trim()
                        .strip_prefix("gitdir: ")
                        .ok_or_else(|| ApiError::bad("GIT_FAILED", "Git 메타데이터 형식 오류"))?;
                    self.inside(&directory.join(target))?
                };
                let common = git_dir.join("commondir");
                if std::fs::symlink_metadata(&common).is_ok() {
                    let common = self.inside(&common)?;
                    let target = small_git_file(&common)?;
                    self.inside(&git_dir.join(target.trim()))?;
                }
                return Ok(path);
            }
            if directory == root {
                break;
            }
            if !directory.pop() || !directory.starts_with(root) {
                break;
            }
        }
        Err(ApiError::bad(
            "GIT_NOT_ATTACHED",
            "허용된 root 안의 checkout 또는 worktree를 연결하세요",
        ))
    }
    fn cleanup(&self) {
        self.terminals.lock().unwrap().retain(|_, terminal| {
            let elapsed = terminal.activity.lock().unwrap().elapsed().as_secs();
            if elapsed > IDLE_SECONDS {
                terminal.stop();
            }
            elapsed < IDLE_SECONDS * 2
        });
        self.jobs.lock().unwrap().retain(|_, job| {
            if job.created.elapsed().as_secs() > 900 {
                job.cancel.store(true, Ordering::Relaxed);
                false
            } else {
                true
            }
        });
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        for terminal in self.terminals.lock().unwrap().values() {
            terminal.stop();
        }
        for job in self.jobs.lock().unwrap().values() {
            job.cancel.store(true, Ordering::Relaxed);
        }
    }
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/runtime", get(capabilities))
        .route(
            "/canvases/{canvas}/runtime/workspaces",
            get(workspaces).post(attach_workspace),
        )
        .route(
            "/canvases/{canvas}/runtime/workspaces/{id}",
            axum::routing::delete(detach_workspace),
        )
        .route(
            "/canvases/{canvas}/runtime/workspaces/{id}/files",
            get(files),
        )
        .route(
            "/canvases/{canvas}/runtime/workspaces/{id}/file",
            get(read_file).put(write_file),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals",
            get(terminals).post(create_terminal),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals/{id}",
            get(terminal).delete(stop_terminal),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals/{id}/input",
            post(terminal_input),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals/{id}/resize",
            post(terminal_resize),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals/{id}/control",
            post(terminal_control),
        )
        .route(
            "/canvases/{canvas}/runtime/terminals/{id}/access",
            post(terminal_access),
        )
        .route(
            "/canvases/{canvas}/runtime/databases",
            get(databases).post(attach_database),
        )
        .route(
            "/canvases/{canvas}/runtime/databases/{id}",
            axum::routing::delete(detach_database),
        )
        .route(
            "/canvases/{canvas}/runtime/databases/{id}/schema",
            get(schema),
        )
        .route("/canvases/{canvas}/runtime/databases/{id}/rows", post(rows))
        .route(
            "/canvases/{canvas}/runtime/databases/{id}/query",
            post(query),
        )
        .route(
            "/canvases/{canvas}/runtime/databases/{id}/access",
            post(database_access),
        )
        .route(
            "/canvases/{canvas}/runtime/jobs/{id}",
            get(job).delete(cancel_job),
        )
        .route("/canvases/{canvas}/runtime/git/{id}", get(git))
}
fn access(app: &App, headers: &HeaderMap, canvas: &str, admin: bool) -> ApiResult<String> {
    if app.device.is_some() {
        let identity = crate::device::authorize_blocking(app, headers, canvas)?;
        if admin {
            identity.require_owner()?;
        }
        app.runtime.enabled()?;
        return Ok(identity.user);
    }
    #[cfg(not(test))]
    return Err(ApiError::bad(
        "RUNTIME_DEVICE_REQUIRED",
        "실행 기능은 내 기기 실행 서비스를 연결하세요",
    ));
    #[cfg(test)]
    {
        let store = app.store.lock().unwrap();
        let user = auth(&store, headers)?;
        let project = store.canvas_project(canvas)?;
        if admin {
            store.admin(&user, &project)?;
            crate::identity::admin(&store.db, &user)?;
        } else {
            store.role(&user, &project, false)?;
        }
        app.runtime.enabled()?;
        Ok(user)
    }
}
fn identifier(id: &str) -> ApiResult<()> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "논리 ID는 영문·숫자·._- 1~128자여야 합니다",
        ));
    }
    Ok(())
}
async fn capabilities(State(app): State<App>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let (_, _, local_owner) = crate::device::actor(&app, &headers).await?;
    Ok(Json(
        json!({"enabled":app.runtime.root.is_some(),"deviceOwned":app.device.is_some(),"localOwner":local_owner,"hostId":app.runtime.host_id,"shells":shells(),"terminalTransport":"poll-base64-offset-v1","idleSeconds":IDLE_SECONDS,"outputBytes":OUTPUT_LIMIT,"sqlite":"read-only","sqlTimeoutMs":5000,"os":std::env::consts::OS,"processSandbox":false,"restart":"runtime sessions and bindings disconnect; shared documents survive"}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkspaceInput {
    workspace_id: String,
    path: PathBuf,
}
async fn attach_workspace(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
    Input(input): Input<WorkspaceInput>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    identifier(&input.workspace_id)?;
    let path = app.runtime.inside(&input.path)?;
    if !path.is_dir() {
        return Err(ApiError::bad(
            "RUNTIME_PATH",
            "작업 공간은 디렉터리여야 합니다",
        ));
    }
    app.runtime
        .workspaces
        .lock()
        .unwrap()
        .insert((canvas, input.workspace_id.clone()), path);
    Ok(Json(
        json!({"workspaceId":input.workspace_id,"runtimeOnly":true,"hostId":app.runtime.host_id}),
    ))
}
async fn workspaces(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, app.device.is_some())?;
    let ids: Vec<_> = app
        .runtime
        .workspaces
        .lock()
        .unwrap()
        .iter()
        .filter(|((c, _), _)| c == &canvas)
        .filter_map(|((_, id), path)| {
            workspace_binding_id(&app.runtime, path)
                .ok()
                .map(|binding| json!({"workspaceId":id,"bindingId":binding}))
        })
        .collect();
    Ok(Json(
        json!({"workspaces":ids,"runtimeOnly":true,"hostId":app.runtime.host_id}),
    ))
}
async fn detach_workspace(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    app.runtime
        .workspaces
        .lock()
        .unwrap()
        .remove(&(canvas.clone(), id.clone()));
    app.runtime.terminals.lock().unwrap().retain(|_, session| {
        if session.canvas == canvas && session.workspace == id {
            session.stop();
            false
        } else {
            true
        }
    });
    app.runtime
        .databases
        .lock()
        .unwrap()
        .retain(|(scope, _), db| scope != &canvas || db.workspace != id);
    Ok(Json(json!({"ok":true,"runtimeOnly":true})))
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileQuery {
    #[serde(default)]
    path: PathBuf,
    #[serde(default, rename = "expectedBindingId")]
    expected_binding_id: Option<String>,
}
// Opaque runtime-only folder identity. No absolute path leaves the device. The
// inode component also detects replacement of the selected directory on Unix.
fn workspace_binding_id(runtime: &Runtime, root: &Path) -> ApiResult<String> {
    let path = std::fs::canonicalize(root).map_err(|_| ApiError::not_found())?;
    let mut identity = runtime.host_id.as_bytes().to_vec();
    identity.push(0);
    identity.extend_from_slice(path.as_os_str().as_encoded_bytes());
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let metadata = std::fs::metadata(&path).map_err(|_| ApiError::not_found())?;
        identity.extend_from_slice(&metadata.dev().to_le_bytes());
        identity.extend_from_slice(&metadata.ino().to_le_bytes());
    }
    Ok(store::digest(&identity))
}
fn check_workspace_binding(
    runtime: &Runtime,
    root: &Path,
    expected: Option<&str>,
) -> ApiResult<String> {
    let current = workspace_binding_id(runtime, root)?;
    if expected.is_some_and(|expected| expected != current) {
        return Err(ApiError::conflict(
            "WORKSPACE_CHANGED",
            "선택한 폴더 연결이 바뀌었습니다. 이전 검토를 반영하지 않았습니다",
        ));
    }
    Ok(current)
}
fn file_path_in_root(root: &Path, relative: &Path, create: bool) -> ApiResult<PathBuf> {
    if relative.is_absolute()
        || relative.components().any(|part| {
            !matches!(
                part,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )
        })
    {
        return Err(ApiError::bad(
            "RUNTIME_PATH",
            "연결 폴더 안의 상대 경로만 허용합니다",
        ));
    }
    let path = root.join(relative);
    let canonical = if create && !path.exists() {
        let parent = path.parent().ok_or_else(ApiError::forbidden)?;
        std::fs::canonicalize(parent)
            .map_err(|_| ApiError::forbidden())?
            .join(path.file_name().ok_or_else(ApiError::forbidden)?)
    } else {
        std::fs::canonicalize(path).map_err(|_| ApiError::not_found())?
    };
    if !canonical.starts_with(root) {
        return Err(ApiError::forbidden());
    }
    Ok(canonical)
}
async fn files(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    let root = app.runtime.workspace(&canvas, &id)?;
    let binding = check_workspace_binding(&app.runtime, &root, q.expected_binding_id.as_deref())?;
    let path = file_path_in_root(&root, &q.path, false)?;
    let entries = std::fs::read_dir(path).map_err(|_| ApiError::not_found())?;
    let mut values = Vec::new();
    for entry in entries.take(2001) {
        if values.len() == 2000 {
            return Err(ApiError::bad(
                "FILES_LIMIT",
                "한 폴더는 최대 2000개 항목을 표시합니다",
            ));
        }
        let entry = entry.map_err(|_| ApiError::internal())?;
        let metadata = entry.file_type().map_err(|_| ApiError::internal())?;
        values.push(json!({"name":entry.file_name().to_string_lossy(),"directory":metadata.is_dir(),"symlink":metadata.is_symlink()}));
    }
    values.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(Json(
        json!({"entries":values,"runtimeOnly":true,"bindingId":binding}),
    ))
}
async fn read_file(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    let root = app.runtime.workspace(&canvas, &id)?;
    let binding = check_workspace_binding(&app.runtime, &root, q.expected_binding_id.as_deref())?;
    let path = file_path_in_root(&root, &q.path, false)?;
    let mut file = open_regular(&path)?;
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ApiError::internal())?;
    if bytes.len() > 1024 * 1024 {
        return Err(ApiError::bad("FILES_LIMIT", "파일 읽기는 최대 1MiB입니다"));
    }
    Ok(Json(
        json!({"content":STANDARD.encode(&bytes),"encoding":"base64","sha256":store::digest(&bytes),"runtimeOnly":true,"bindingId":binding}),
    ))
}
fn open_regular(path: &Path) -> ApiResult<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(nix::libc::O_NONBLOCK | nix::libc::O_NOFOLLOW);
    }
    let file = options.open(path).map_err(|_| ApiError::not_found())?;
    if !file
        .metadata()
        .map_err(|_| ApiError::not_found())?
        .is_file()
    {
        return Err(ApiError::bad("FILES_PATH", "일반 파일만 읽고 저장합니다"));
    }
    Ok(file)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileWrite {
    path: PathBuf,
    content: String,
    expected_sha256: Option<String>,
    expected_binding_id: Option<String>,
    confirm: bool,
}
pub(crate) async fn extension_file(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    workspace: String,
    path: PathBuf,
) -> ApiResult<Value> {
    Ok(read_file(
        State(app.clone()),
        h.clone(),
        RoutePath((canvas.into(), workspace)),
        Query(FileQuery {
            path,
            expected_binding_id: None,
        }),
    )
    .await?
    .0)
}
async fn write_file(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(q): Input<FileWrite>,
) -> ApiResult<Json<Value>> {
    file_write_access(&app, &h, &canvas)?;
    let root = app.runtime.workspace(&canvas, &id)?;
    let initial_binding =
        check_workspace_binding(&app.runtime, &root, q.expected_binding_id.as_deref())?;
    if !q.confirm {
        return Err(ApiError::bad(
            "FILE_CONFIRM_REQUIRED",
            "개인 파일에 저장할 내용을 검토하고 확인하세요",
        ));
    }
    let bytes = STANDARD
        .decode(&q.content)
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "base64 파일 내용이 필요합니다"))?;
    if bytes.len() > 1024 * 1024 {
        return Err(ApiError::bad("FILES_LIMIT", "파일 저장은 최대 1MiB입니다"));
    }
    let path = file_path_in_root(&root, &q.path, true)?;
    let _write = app.runtime.file_writes.lock().unwrap();
    let existed = path.exists();
    let permissions = if existed {
        Some(
            std::fs::metadata(&path)
                .map_err(|_| ApiError::forbidden())?
                .permissions(),
        )
    } else {
        None
    };
    let read_current = || -> ApiResult<Vec<u8>> {
        let mut bytes = Vec::new();
        open_regular(&path)?
            .take(1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| ApiError::internal())?;
        if bytes.len() > 1024 * 1024 {
            return Err(ApiError::bad(
                "FILES_LIMIT",
                "기존 파일은 최대 1MiB까지 비교·저장합니다",
            ));
        }
        Ok(bytes)
    };
    let expected = if existed {
        let expected = q.expected_sha256.as_ref().ok_or_else(|| {
            ApiError::conflict("FILE_CHANGED", "기존 파일의 sha256를 먼저 확인하세요")
        })?;
        let current = read_current()?;
        if store::digest(&current) != *expected {
            return Err(ApiError::conflict(
                "FILE_CHANGED",
                "개인 파일이 변경되었습니다. 다시 검토하세요",
            ));
        }
        Some(expected)
    } else {
        if q.expected_sha256.is_some() {
            return Err(ApiError::conflict(
                "FILE_CHANGED",
                "비교할 원본 파일이 사라졌습니다",
            ));
        }
        None
    };
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(ApiError::forbidden)?)
        .map_err(|_| ApiError::internal())?;
    if let Some(permissions) = permissions {
        temp.as_file()
            .set_permissions(permissions)
            .map_err(|_| ApiError::forbidden())?;
    }
    temp.write_all(&bytes)
        .and_then(|()| temp.as_file().sync_all())
        .map_err(|_| ApiError::internal())?;
    // File replacement is a document-linked write, unlike inspecting an owner's
    // private checkout. Recheck current authority immediately before publishing.
    file_write_access(&app, &h, &canvas)?;
    // Hold the alias map through publication so a concurrent attach/detach cannot
    // move this alias between the final identity check and persist.
    let bindings = app.runtime.workspaces.lock().unwrap();
    let selected = bindings.get(&(canvas.clone(), id.clone())).ok_or_else(|| {
        ApiError::conflict("WORKSPACE_CHANGED", "선택한 폴더 연결이 해제되었습니다")
    })?;
    let binding = check_workspace_binding(&app.runtime, selected, Some(&initial_binding))?;
    if let Some(expected) = expected {
        if store::digest(&read_current()?) != *expected {
            return Err(ApiError::conflict(
                "FILE_CHANGED",
                "임시 저장 중 원본이 변경되었습니다. 다시 검토하세요",
            ));
        }
        temp.persist(&path).map_err(|_| ApiError::internal())?;
    } else {
        temp.persist_noclobber(&path).map_err(|_| {
            ApiError::conflict(
                "FILE_CHANGED",
                "저장 중 같은 파일이 만들어졌습니다. 원본을 다시 확인하세요",
            )
        })?;
    }
    Ok(Json(
        json!({"ok":true,"sha256":store::digest(&bytes),"runtimeOnly":true,"bindingId":binding}),
    ))
}
fn file_write_access(app: &App, headers: &HeaderMap, canvas: &str) -> ApiResult<String> {
    if app.device.is_some() {
        let identity = crate::device::authorize_blocking(app, headers, canvas)?;
        identity.require_owner()?;
        identity.require_write()?;
        app.runtime.enabled()?;
        return Ok(identity.user);
    }
    access(app, headers, canvas, true)
}
fn shells() -> Vec<&'static str> {
    let candidates = if cfg!(windows) {
        vec!["cmd", "powershell"]
    } else {
        vec!["bash", "sh"]
    };
    let path = std::env::var_os("PATH").unwrap_or_default();
    candidates
        .into_iter()
        .filter(|name| {
            std::env::split_paths(&path).any(|path| {
                path.join(if cfg!(windows) {
                    format!("{name}.exe")
                } else {
                    name.to_string()
                })
                .is_file()
            })
        })
        .collect()
}
fn shell_command(shell: &str, path: &Path) -> ApiResult<CommandBuilder> {
    if !shells().contains(&shell) {
        return Err(ApiError::bad(
            "SHELL_UNAVAILABLE",
            "이 host에서 지원하지 않는 shell입니다",
        ));
    }
    let mut command = CommandBuilder::new(shell);
    command.env_clear();
    for name in ["PATH", "SystemRoot", "WINDIR"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command.env("TERM", "xterm-256color");
    command.env("HISTFILE", "");
    command.env("LANG", "C.UTF-8");
    if shell == "bash" {
        command.args(["--noprofile", "--norc"]);
    }
    if shell == "powershell" {
        command.args(["-NoProfile", "-NoLogo"]);
    }
    if shell == "cmd" {
        command.arg("/D");
    }
    command.cwd(path);
    Ok(command)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TerminalInput {
    workspace_id: String,
    shell: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}
fn size(cols: u16, rows: u16) -> ApiResult<PtySize> {
    if !(1..=500).contains(&cols) || !(1..=500).contains(&rows) {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "터미널 크기는 1~500입니다",
        ));
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
fn create_pty(
    runtime: &Runtime,
    canvas: &str,
    user: &str,
    input: TerminalInput,
) -> ApiResult<Value> {
    let path = runtime.workspace(canvas, &input.workspace_id)?;
    let mut sessions = runtime.terminals.lock().unwrap();
    if sessions.len() >= 32 {
        return Err(ApiError::bad(
            "RUNTIME_LIMIT",
            "실행 세션은 host당 최대 32개입니다",
        ));
    }
    let shell = input.shell.unwrap_or_else(|| {
        if cfg!(windows) {
            "cmd".into()
        } else {
            "bash".into()
        }
    });
    let pair = native_pty_system()
        .openpty(size(input.cols.unwrap_or(80), input.rows.unwrap_or(24))?)
        .map_err(|_| ApiError::bad("PTY_UNAVAILABLE", "host에서 PTY를 만들 수 없습니다"))?;
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| ApiError::internal())?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|_| ApiError::internal())?;
    let mut child = pair
        .slave
        .spawn_command(shell_command(&shell, &path)?)
        .map_err(|_| ApiError::bad("SHELL_UNAVAILABLE", "선택한 shell을 실행할 수 없습니다"))?;
    let terminal = Arc::new(Terminal {
        canvas: canvas.into(),
        owner: user.into(),
        readers: Mutex::default(),
        workspace: input.workspace_id,
        input_owner: Mutex::new(user.into()),
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        killer: Mutex::new(child.clone_killer()),
        #[cfg(unix)]
        session_id: child.process_id().and_then(|pid| {
            nix::unistd::getsid(Some(nix::unistd::Pid::from_raw(pid as i32)))
                .ok()
                .filter(|session| session.as_raw() == pid as i32)
                .map(|session| session.as_raw())
        }),
        output: Mutex::default(),
        status: Mutex::new("running".into()),
        activity: Mutex::new(Instant::now()),
        observers: Mutex::default(),
    });
    drop(pair.slave);
    let id = store::id();
    let output_terminal = terminal.clone();
    thread::spawn(move || {
        let mut reader = reader;
        let mut bytes = [0; 4096];
        while let Ok(count) = reader.read(&mut bytes) {
            if count == 0 {
                break;
            }
            output_terminal.output.lock().unwrap().push(&bytes[..count]);
        }
        let mut status = output_terminal.status.lock().unwrap();
        if status.as_str() == "running" {
            *status = "exited".into();
        }
    });
    thread::spawn(move || {
        let _ = child.wait();
    });
    let result = terminal.snapshot(&id, None);
    sessions.insert(id, terminal);
    Ok(json!({"session":result,"runtimeOnly":true,"hostId":runtime.host_id}))
}
async fn create_terminal(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
    Input(input): Input<TerminalInput>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, true)?;
    let result =
        tokio::task::spawn_blocking(move || create_pty(&app.runtime, &canvas, &user, input))
            .await
            .map_err(|_| ApiError::internal())??;
    Ok(Json(result))
}
async fn terminals(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let sessions: Vec<_> = app
        .runtime
        .terminals
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, s)| {
            s.canvas == canvas
                && (app.device.is_none()
                    || s.owner == user
                    || s.readers.lock().unwrap().contains(&user))
        })
        .map(|(id, s)| s.snapshot(id, None))
        .collect();
    Ok(Json(
        json!({"sessions":sessions,"hostId":app.runtime.host_id}),
    ))
}
#[derive(Default, Deserialize)]
struct Poll {
    after: Option<u64>,
    observer: Option<String>,
}
async fn terminal(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Query(poll): Query<Poll>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if app.device.is_some()
        && terminal.owner != user
        && !terminal.readers.lock().unwrap().contains(&user)
    {
        return Err(ApiError::forbidden());
    }
    let observer = poll.observer.unwrap_or_else(|| "cli".into());
    identifier(&observer)?;
    let mut observers = terminal.observers.lock().unwrap();
    observers.retain(|_, seen| seen.elapsed() < Duration::from_secs(30));
    if observers.len() < 256 {
        observers.insert((user, observer), Instant::now());
    }
    drop(observers);
    *terminal.activity.lock().unwrap() = Instant::now();
    Ok(Json(
        json!({"session":terminal.snapshot(&id,Some(poll.after.unwrap_or(0))),"hostId":app.runtime.host_id}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Text {
    text: String,
}
async fn terminal_input(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<Text>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if app.device.is_none() {
        let store = app.store.lock().unwrap();
        store.role(&user, &store.canvas_project(&canvas)?, true)?;
    } else if terminal.owner != user {
        crate::device::authorize(&app, &h, &canvas)
            .await?
            .require_write()?;
    }
    if *terminal.input_owner.lock().unwrap() != user {
        return Err(ApiError::forbidden());
    }
    if input.text.len() > 16384 {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "터미널 입력은 최대 16KiB입니다",
        ));
    }
    if *terminal.status.lock().unwrap() != "running" {
        return Err(ApiError::conflict(
            "RUNTIME_DISCONNECTED",
            "실행 세션이 종료되었습니다",
        ));
    }
    let mut writer = terminal.writer.lock().unwrap();
    writer
        .write_all(input.text.as_bytes())
        .and_then(|()| writer.flush())
        .map_err(|_| ApiError::conflict("RUNTIME_DISCONNECTED", "터미널 입력 연결이 끊겼습니다"))?;
    *terminal.activity.lock().unwrap() = Instant::now();
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Resize {
    cols: u16,
    rows: u16,
}
async fn terminal_resize(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<Resize>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if app.device.is_none() {
        let store = app.store.lock().unwrap();
        store.role(&user, &store.canvas_project(&canvas)?, true)?;
    } else if terminal.owner != user {
        crate::device::authorize(&app, &h, &canvas)
            .await?
            .require_write()?;
    }
    if *terminal.input_owner.lock().unwrap() != user {
        return Err(ApiError::forbidden());
    }
    terminal
        .master
        .lock()
        .unwrap()
        .resize(size(input.cols, input.rows)?)
        .map_err(|_| ApiError::internal())?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Control {
    user_id: String,
}
async fn terminal_control(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<Control>,
) -> ApiResult<Json<Value>> {
    let owner = access(&app, &h, &canvas, true)?;
    if app.device.is_none() {
        let store = app.store.lock().unwrap();
        store.role(&input.user_id, &store.canvas_project(&canvas)?, true)?;
    } else {
        crate::device::require_member(&app, &h, &canvas, &input.user_id, input.user_id != owner)
            .await?;
    }
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if terminal.owner != input.user_id {
        terminal
            .readers
            .lock()
            .unwrap()
            .insert(input.user_id.clone());
    }
    *terminal.input_owner.lock().unwrap() = input.user_id;
    Ok(Json(json!({"session":terminal.snapshot(&id,None)})))
}
async fn terminal_access(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<DatabaseAccess>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, true)?;
    crate::device::require_member(&app, &h, &canvas, &input.user_id, false).await?;
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if terminal.owner != user {
        return Err(ApiError::forbidden());
    }
    if input.allow {
        terminal.readers.lock().unwrap().insert(input.user_id);
    } else {
        terminal.readers.lock().unwrap().remove(&input.user_id);
        if *terminal.input_owner.lock().unwrap() == input.user_id {
            *terminal.input_owner.lock().unwrap() = user;
        }
    }
    Ok(Json(
        json!({"session":terminal.snapshot(&id,None),"runtimeOnly":true}),
    ))
}
async fn stop_terminal(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let terminal = app.runtime.terminal(&canvas, &id)?;
    if app.device.is_some() && terminal.owner != user {
        crate::device::authorize(&app, &h, &canvas)
            .await?
            .require_write()?;
        if !terminal.readers.lock().unwrap().contains(&user) {
            return Err(ApiError::forbidden());
        }
    }
    if *terminal.input_owner.lock().unwrap() != user {
        access(&app, &h, &canvas, true)?;
    }
    terminal.stop();
    Ok(Json(json!({"session":terminal.snapshot(&id,None)})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DatabaseInput {
    database_id: String,
    workspace_id: String,
    path: PathBuf,
}
async fn attach_database(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
    Input(input): Input<DatabaseInput>,
) -> ApiResult<Json<Value>> {
    let owner = access(&app, &h, &canvas, true)?;
    identifier(&input.database_id)?;
    if input.path.is_absolute() {
        return Err(ApiError::bad(
            "RUNTIME_PATH",
            "DB 경로는 작업 공간의 상대 경로여야 합니다",
        ));
    }
    let path = app.runtime.inside(
        &app.runtime
            .workspace(&canvas, &input.workspace_id)?
            .join(input.path),
    )?;
    open_db(&path, Arc::new(AtomicBool::new(false)), 1000)?;
    app.runtime.databases.lock().unwrap().insert(
        (canvas, input.database_id.clone()),
        Database {
            path,
            workspace: input.workspace_id,
            owner,
            readers: HashSet::new(),
        },
    );
    Ok(Json(
        json!({"databaseId":input.database_id,"runtimeOnly":true,"readOnly":true}),
    ))
}
async fn databases(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath(canvas): RoutePath<String>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, false)?;
    let items:Vec<_>=app.runtime.databases.lock().unwrap().iter().filter(|((c,_),db)|c==&canvas&&(db.owner==user||db.readers.contains(&user))).map(|((_,id),db)|json!({"databaseId":id,"workspaceId":db.workspace,"owner":db.owner,"readOnly":true})).collect();
    Ok(Json(json!({"databases":items,"runtimeOnly":true})))
}
fn database_path(app: &App, h: &HeaderMap, canvas: &str, id: &str) -> ApiResult<(String, PathBuf)> {
    let user = access(app, h, canvas, false)?;
    let databases = app.runtime.databases.lock().unwrap();
    let db = databases
        .get(&(canvas.into(), id.into()))
        .ok_or_else(|| ApiError::bad("DATABASE_DISCONNECTED", "이 host에 연결된 DB가 없습니다"))?;
    if db.owner != user && !db.readers.contains(&user) {
        return Err(ApiError::forbidden());
    }
    Ok((user, app.runtime.inside(&db.path)?))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DatabaseAccess {
    user_id: String,
    allow: bool,
}
async fn database_access(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<DatabaseAccess>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    if app.device.is_none() {
        let store = app.store.lock().unwrap();
        store.role(&input.user_id, &store.canvas_project(&canvas)?, false)?;
    } else {
        crate::device::require_member(&app, &h, &canvas, &input.user_id, false).await?;
    }
    let mut databases = app.runtime.databases.lock().unwrap();
    let db = databases
        .get_mut(&(canvas, id))
        .ok_or_else(ApiError::not_found)?;
    if input.allow {
        db.readers.insert(input.user_id);
    } else {
        db.readers.remove(&input.user_id);
    }
    Ok(Json(json!({"ok":true,"runtimeOnly":true})))
}
async fn detach_database(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, true)?;
    app.runtime.databases.lock().unwrap().remove(&(canvas, id));
    Ok(Json(json!({"ok":true,"runtimeOnly":true})))
}
fn sql_error(error: rusqlite::Error) -> ApiError {
    if matches!(error,rusqlite::Error::SqliteFailure(ref e,_) if e.code==rusqlite::ErrorCode::OperationInterrupted)
    {
        ApiError::bad(
            "QUERY_INTERRUPTED",
            "쿼리가 취소되었거나 제한 시간을 초과했습니다",
        )
    } else {
        ApiError::bad(
            "QUERY_FAILED",
            "읽기 전용 SQL 또는 파라미터·테이블 형식을 확인하세요",
        )
    }
}
fn open_db(path: &Path, cancel: Arc<AtomicBool>, timeout_ms: u64) -> ApiResult<Connection> {
    let connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(sql_error)?;
    connection
        .busy_timeout(Duration::from_millis(timeout_ms.min(1000)))
        .map_err(sql_error)?;
    connection
        .execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")
        .map_err(sql_error)?;
    connection.set_limit(Limit::SQLITE_LIMIT_LENGTH, RESULT_LIMIT as i32);
    connection.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 32768);
    connection.set_limit(Limit::SQLITE_LIMIT_EXPR_DEPTH, 100);
    connection.set_limit(Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 100);
    let start = Instant::now();
    connection.progress_handler(
        1000,
        Some(move || {
            cancel.load(Ordering::Relaxed) || start.elapsed() >= Duration::from_millis(timeout_ms)
        }),
    );
    connection.authorizer(Some(|context: AuthContext<'_>| match context.action {
        AuthAction::Read { .. } | AuthAction::Select | AuthAction::Recursive => {
            Authorization::Allow
        }
        AuthAction::Function { function_name }
            if !["load_extension", "readfile", "writefile"]
                .contains(&function_name.to_ascii_lowercase().as_str()) =>
        {
            Authorization::Allow
        }
        _ => Authorization::Deny,
    }));
    Ok(connection)
}
fn query_rows(
    connection: &Connection,
    sql: &str,
    values: Vec<rusqlite::types::Value>,
    limit: usize,
) -> ApiResult<Value> {
    let mut stmt = connection.prepare(sql).map_err(sql_error)?;
    if !stmt.readonly() {
        return Err(ApiError::bad(
            "QUERY_READ_ONLY",
            "읽기 전용 SQL만 허용합니다",
        ));
    }
    let columns: Vec<_> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut cursor = stmt
        .query(rusqlite::params_from_iter(values))
        .map_err(sql_error)?;
    let mut rows = Vec::new();
    let mut bytes = 0;
    while let Some(row) = cursor.next().map_err(sql_error)? {
        if rows.len() == limit {
            return Ok(json!({"columns":columns,"rows":rows,"truncated":true}));
        }
        let values: Vec<Value> = (0..columns.len())
            .map(|i| match row.get_ref(i) {
                Ok(ValueRef::Null) => Value::Null,
                Ok(ValueRef::Integer(v)) => json!(v),
                Ok(ValueRef::Real(v)) => json!(v),
                Ok(ValueRef::Text(v)) => json!(String::from_utf8_lossy(v)),
                Ok(ValueRef::Blob(v)) => json!({"encoding":"base64","value":STANDARD.encode(v)}),
                Err(_) => Value::Null,
            })
            .collect();
        bytes += serde_json::to_vec(&values)
            .map_err(|_| ApiError::internal())?
            .len();
        if bytes > RESULT_LIMIT {
            return Ok(json!({"columns":columns,"rows":rows,"truncated":true}));
        }
        rows.push(values);
    }
    Ok(json!({"columns":columns,"rows":rows,"truncated":false}))
}
async fn schema(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    let (_, path) = database_path(&app, &h, &canvas, &id)?;
    let result=tokio::task::spawn_blocking(move||query_rows(&open_db(&path,Arc::new(AtomicBool::new(false)),2000)?,"SELECT name,type,sql FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",vec![],500)).await.map_err(|_|ApiError::internal())??;
    database_path(&app, &h, &canvas, &id)?;
    Ok(Json(result))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RowsInput {
    table: String,
    sort: Option<String>,
    descending: Option<bool>,
    filter_column: Option<String>,
    filter_value: Option<String>,
    limit: Option<u16>,
    offset: Option<u32>,
}
fn quote(identifier: &str) -> String {
    format!("\"{}\"", identifier.replace('"', "\"\""))
}
fn table_rows(path: &Path, input: RowsInput) -> ApiResult<Value> {
    let connection = open_db(path, Arc::new(AtomicBool::new(false)), 2000)?;
    let exists: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name=? AND type='table')",
            [&input.table],
            |r| r.get(0),
        )
        .map_err(sql_error)?;
    if !exists {
        return Err(ApiError::bad(
            "TABLE_NOT_FOUND",
            "테이블을 찾을 수 없습니다",
        ));
    }
    let limit = input.limit.unwrap_or(100).clamp(1, 500) as usize;
    if input.offset.unwrap_or(0) > 100_000 {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "offset은 최대 100000입니다",
        ));
    }
    let columns: Vec<_> = connection
        .prepare(&format!("SELECT * FROM {} LIMIT 0", quote(&input.table)))
        .map_err(sql_error)?
        .column_names()
        .iter()
        .map(|s| s.to_string())
        .collect();
    let sort = input
        .sort
        .or_else(|| columns.first().cloned())
        .ok_or_else(|| ApiError::bad("TABLE_NOT_FOUND", "열이 없는 테이블입니다"))?;
    if !columns.contains(&sort) {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "정렬 열을 찾을 수 없습니다",
        ));
    }
    let mut sql = format!("SELECT * FROM {}", quote(&input.table));
    let mut params = Vec::new();
    if let Some(column) = input.filter_column {
        if !columns.contains(&column) {
            return Err(ApiError::bad(
                "VALIDATION_FAILED",
                "필터 열을 찾을 수 없습니다",
            ));
        }
        sql += &format!(" WHERE CAST({} AS TEXT) LIKE ? ESCAPE '\\'", quote(&column));
        let filter = input
            .filter_value
            .unwrap_or_default()
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        params.push(rusqlite::types::Value::Text(format!("%{filter}%")));
    }
    sql += &format!(
        " ORDER BY {} {} LIMIT ? OFFSET ?",
        quote(&sort),
        if input.descending.unwrap_or(false) {
            "DESC"
        } else {
            "ASC"
        }
    );
    params.push(rusqlite::types::Value::Integer((limit + 1) as i64));
    params.push(rusqlite::types::Value::Integer(
        input.offset.unwrap_or(0) as i64
    ));
    query_rows(&connection, &sql, params, limit)
}
async fn rows(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<RowsInput>,
) -> ApiResult<Json<Value>> {
    let (_, path) = database_path(&app, &h, &canvas, &id)?;
    let result = tokio::task::spawn_blocking(move || table_rows(&path, input))
        .await
        .map_err(|_| ApiError::internal())??;
    database_path(&app, &h, &canvas, &id)?;
    Ok(Json(result))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QueryInput {
    sql: String,
    params: Option<Vec<Value>>,
    limit: Option<u16>,
    timeout_ms: Option<u64>,
}
fn sql_values(values: Vec<Value>) -> ApiResult<Vec<rusqlite::types::Value>> {
    values
        .into_iter()
        .map(|v| match v {
            Value::Null => Ok(rusqlite::types::Value::Null),
            Value::String(v) => Ok(v.into()),
            Value::Bool(v) => Ok(i64::from(v).into()),
            Value::Number(v) if v.is_i64() => Ok(v.as_i64().unwrap().into()),
            Value::Number(v) => v
                .as_f64()
                .map(Into::into)
                .ok_or_else(|| ApiError::bad("VALIDATION_FAILED", "SQL 숫자 범위 오류")),
            _ => Err(ApiError::bad(
                "VALIDATION_FAILED",
                "SQL 파라미터는 null·문자열·숫자·boolean입니다",
            )),
        })
        .collect()
}
async fn query(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Input(input): Input<QueryInput>,
) -> ApiResult<Json<Value>> {
    let (owner, path) = database_path(&app, &h, &canvas, &id)?;
    if input.sql.len() > 32768 {
        return Err(ApiError::bad("VALIDATION_FAILED", "SQL은 최대 32KiB입니다"));
    }
    let values = sql_values(input.params.unwrap_or_default())?;
    let job_id = store::id();
    let cancel = Arc::new(AtomicBool::new(false));
    let job = Arc::new(Job {
        canvas,
        database: id,
        owner,
        created: Instant::now(),
        cancel: cancel.clone(),
        state: Mutex::new(json!({"status":"running"})),
    });
    {
        let mut jobs = app.runtime.jobs.lock().unwrap();
        if jobs.len() >= 64 {
            return Err(ApiError::bad(
                "RUNTIME_LIMIT",
                "query job은 host당 최대 64개입니다",
            ));
        }
        jobs.insert(job_id.clone(), job.clone());
    }
    tokio::task::spawn_blocking(move || {
        let result = (|| {
            query_rows(
                &open_db(
                    &path,
                    cancel.clone(),
                    input.timeout_ms.unwrap_or(2000).clamp(1, 5000),
                )?,
                &input.sql,
                values,
                input.limit.unwrap_or(100).clamp(1, 500) as usize,
            )
        })();
        *job.state.lock().unwrap() = match result {
            Ok(result) => json!({"status":"completed","result":result}),
            Err(error) => {
                json!({"status":if cancel.load(Ordering::Relaxed){"cancelled"}else{"failed"},"error":error.value()})
            }
        };
    });
    Ok(Json(json!({"jobId":job_id,"runtimeOnly":true})))
}
fn get_job(app: &App, h: &HeaderMap, canvas: &str, id: &str) -> ApiResult<Arc<Job>> {
    let user = access(app, h, canvas, false)?;
    let job = app
        .runtime
        .jobs
        .lock()
        .unwrap()
        .get(id)
        .filter(|job| job.canvas == canvas && job.owner == user)
        .cloned()
        .ok_or_else(ApiError::not_found)?;
    database_path(app, h, canvas, &job.database)?;
    Ok(job)
}
async fn job(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    let job = get_job(&app, &h, &canvas, &id)?;
    let result = job.state.lock().unwrap().clone();
    Ok(Json(result))
}
async fn cancel_job(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
) -> ApiResult<Json<Value>> {
    get_job(&app, &h, &canvas, &id)?
        .cancel
        .store(true, Ordering::Relaxed);
    Ok(Json(json!({"ok":true,"cancellationRequested":true})))
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GitInput {
    view: Option<String>,
    base: Option<String>,
    head: Option<String>,
    target: Option<String>,
    path: Option<String>,
    old_path: Option<String>,
}
fn commit(value: Option<String>) -> ApiResult<String> {
    let value = value.unwrap_or_else(|| "HEAD".into());
    if value != "HEAD"
        && (!(7..=64).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "revision은 HEAD 또는 commit hash여야 합니다",
        ));
    }
    Ok(value)
}
fn git_snapshot(path: &Path, input: GitInput) -> ApiResult<Value> {
    let deadline = Instant::now() + Duration::from_secs(5);
    let view = input.view.unwrap_or_else(|| "status".into());
    let target = input.target.unwrap_or_else(|| "commits".into());
    if !matches!(target.as_str(), "commits" | "worktree") {
        return Err(ApiError::bad(
            "VALIDATION_FAILED",
            "Git target는commits/worktree입니다",
        ));
    }
    let worktree = target == "worktree" && matches!(view.as_str(), "diff" | "files");
    for file in input.path.iter().chain(input.old_path.iter()) {
        if file.is_empty()
            || file.len() > 4096
            || file.contains('\0')
            || file.contains('\\')
            || (file.as_bytes().get(1) == Some(&b':') && file.as_bytes()[0].is_ascii_alphabetic())
            || Path::new(file).is_absolute()
            || Path::new(file)
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            return Err(ApiError::bad(
                "RUNTIME_PATH",
                "Git 파일은저장소안의상대경로여야합니다",
            ));
        }
    }
    let resolve = |value: String| -> ApiResult<String> {
        let args = vec![
            "rev-parse".into(),
            "--verify".into(),
            format!("{}^{{commit}}", commit(Some(value))?),
        ];
        let (status, bytes) = git_output(path, &[], &args, deadline)?;
        let hash = String::from_utf8_lossy(&bytes).trim().to_owned();
        if !status.success()
            || !(40..=64).contains(&hash.len())
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(ApiError::bad(
                "GIT_FAILED",
                "검토할 commit을 확인할 수 없습니다",
            ));
        }
        Ok(hash)
    };
    let observed_head = resolve("HEAD".into()).ok();
    let pinned = |value: Option<String>| -> ApiResult<String> {
        let value = commit(value)?;
        if value == "HEAD" {
            observed_head
                .clone()
                .ok_or_else(|| ApiError::bad("GIT_FAILED", "HEAD 커밋을확인할수없습니다"))
        } else {
            resolve(value)
        }
    };
    let base = if matches!(view.as_str(), "diff" | "files") {
        if worktree && input.base.as_deref().is_some_and(|base| base != "HEAD") {
            return Err(ApiError::bad(
                "VALIDATION_FAILED",
                "worktree조회는관찰한HEAD를기준으로합니다",
            ));
        }
        Some(pinned(input.base)?)
    } else {
        None
    };
    let head = if worktree {
        None
    } else if matches!(view.as_str(), "diff" | "files") {
        Some(pinned(input.head)?)
    } else {
        observed_head.clone()
    };
    let mut args: Vec<String> = match view.as_str() {
        "status" => vec![
            "status".into(),
            "--short".into(),
            "--branch".into(),
            "--ignore-submodules=all".into(),
            "--".into(),
            ".".into(),
        ],
        "log" => [
            "log",
            "--no-show-signature",
            "-n",
            "100",
            "--format=%H%x09%an%x09%aI%x09%s",
        ]
        .into_iter()
        .map(String::from)
        .chain(head.iter().cloned())
        .collect(),
        "branches" => [
            "for-each-ref",
            "--format=%(refname:short)%09%(objectname)",
            "refs/heads",
            "refs/remotes",
        ]
        .map(String::from)
        .to_vec(),
        "diff" | "files" => {
            let mut args: Vec<String> = [
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--ignore-submodules=all",
                "--find-renames",
                "--relative",
            ]
            .map(String::from)
            .to_vec();
            args.extend(if view == "files" {
                vec!["--name-status".into(), "-z".into()]
            } else {
                vec!["--stat".into(), "--patch".into()]
            });
            args.push(base.clone().unwrap());
            if let Some(head) = &head {
                args.push(head.clone());
            }
            args.push("--".into());
            args
        }
        _ => {
            return Err(ApiError::bad(
                "VALIDATION_FAILED",
                "Git view는 status/log/branches/files/diff입니다",
            ))
        }
    };
    if matches!(view.as_str(), "diff" | "files") {
        if let Some(file) = &input.path {
            args.push(file.clone());
        }
        if let Some(file) = &input.old_path {
            if input.path.as_ref() != Some(file) {
                args.push(file.clone());
            }
        }
    }
    // `git status` may run configured clean/process filters while comparing a
    // worktree. Disable these callbacks before granting viewers a read operation.
    let mut settings = Vec::new();
    if view == "status" || worktree {
        let args = [
            "config",
            "--includes",
            "--null",
            "--name-only",
            "--get-regexp",
            "^filter\\..*\\.(clean|process)$",
        ]
        .map(String::from);
        let (status, names) = git_output(path, &[], &args, deadline)?;
        if (!status.success() && status.code() != Some(1)) || names.len() > 65536 {
            return Err(ApiError::bad(
                "GIT_FAILED",
                "Git filter 설정을 확인할 수 없습니다",
            ));
        }
        for name in names.split(|b| *b == 0).filter(|s| !s.is_empty()) {
            let name = std::str::from_utf8(name)
                .map_err(|_| ApiError::bad("GIT_FAILED", "Git filter 이름 형식 오류"))?;
            settings.push(format!("{name}="));
            if let Some((driver, _)) = name.rsplit_once('.') {
                settings.push(format!("{driver}.required=false"));
            }
        }
    }
    let (status, bytes) = git_output(path, &settings, &args, deadline)?;
    if !status.success() {
        return Err(ApiError::bad(
            "GIT_FAILED",
            "Git 저장소와 revision을 확인하세요",
        ));
    }
    let truncated = bytes.len() > RESULT_LIMIT;
    let output = if view == "files" {
        String::new()
    } else {
        String::from_utf8_lossy(&bytes[..bytes.len().min(RESULT_LIMIT)]).into_owned()
    };
    let files = if view == "files" {
        git_files(&bytes)?
    } else {
        Vec::new()
    };
    let mut untracked = Vec::new();
    let mut untracked_truncated = false;
    if worktree {
        let mut args = ["ls-files", "--others", "--exclude-standard", "-z", "--"]
            .map(String::from)
            .to_vec();
        if let Some(file) = &input.path {
            args.push(file.clone());
        }
        let (status, bytes) = git_output(path, &settings, &args, deadline)?;
        if !status.success() {
            return Err(ApiError::bad("GIT_FAILED", "미추적파일을확인할수없습니다"));
        }
        untracked_truncated = bytes.len() > RESULT_LIMIT;
        for file in bytes
            .split_inclusive(|b| *b == 0)
            .filter(|v| v.last() == Some(&0))
            .take(10000)
        {
            let file = &file[..file.len() - 1];
            untracked.push(json!({"status":"?","path":std::str::from_utf8(file).map_err(|_|ApiError::bad("GIT_FILENAME_ENCODING","Git 파일이름은UTF-8이어야합니다"))?}));
        }
    }
    let diff_sha256 = crate::store::digest(&bytes);
    Ok(
        json!({"view":view,"target":target,"path":input.path,"oldPath":input.old_path,"output":output,"files":files,"untracked":untracked,"untrackedTruncated":untracked_truncated,"truncated":truncated,"runtimeOnly":true,"base":base,"head":head,"observedHead":observed_head,"diffSha256":diff_sha256,"capturedAtUnixSeconds":store::now()}),
    )
}
fn git_files(bytes: &[u8]) -> ApiResult<Vec<Value>> {
    let fields: Vec<_> = bytes
        .split_inclusive(|b| *b == 0)
        .filter(|v| v.last() == Some(&0))
        .map(|v| &v[..v.len() - 1])
        .collect();
    let mut files = Vec::new();
    let mut index = 0;
    while index + 1 < fields.len() && files.len() < 10000 {
        let status = std::str::from_utf8(fields[index])
            .map_err(|_| ApiError::bad("GIT_FAILED", "Git 변경종류형식오류"))?;
        index += 1;
        let path = std::str::from_utf8(fields[index]).map_err(|_| {
            ApiError::bad("GIT_FILENAME_ENCODING", "Git 파일이름은UTF-8이어야합니다")
        })?;
        index += 1;
        if status.starts_with('R') || status.starts_with('C') {
            if index >= fields.len() {
                break;
            }
            let next = std::str::from_utf8(fields[index]).map_err(|_| {
                ApiError::bad("GIT_FILENAME_ENCODING", "Git 파일이름은UTF-8이어야합니다")
            })?;
            index += 1;
            files.push(json!({"status":status,"path":next,"oldPath":path}));
        } else {
            files.push(json!({"status":status,"path":path}));
        }
    }
    Ok(files)
}
fn small_git_file(path: &Path) -> ApiResult<String> {
    let mut bytes = Vec::new();
    open_regular(path)?
        .take(16385)
        .read_to_end(&mut bytes)
        .map_err(|_| ApiError::bad("GIT_FAILED", "Git 메타데이터를읽을수없습니다"))?;
    if bytes.len() > 16384 {
        return Err(ApiError::bad("GIT_FAILED", "Git 메타데이터한도초과"));
    }
    String::from_utf8(bytes).map_err(|_| ApiError::bad("GIT_FAILED", "Git 메타데이터UTF-8오류"))
}
fn git_output(
    path: &Path,
    settings: &[String],
    args: &[String],
    deadline: Instant,
) -> ApiResult<(std::process::ExitStatus, Vec<u8>)> {
    // Pin the filesystem checkout/worktree discovered in the approved scope.
    // Repository `core.worktree` must not redirect a read to another directory.
    let mut worktree = path.to_path_buf();
    let git_dir = loop {
        let metadata = worktree.join(".git");
        if metadata.is_dir() {
            break std::fs::canonicalize(metadata).map_err(|_| ApiError::forbidden())?;
        }
        if metadata.is_file() {
            let text = small_git_file(&metadata)?;
            let target = text
                .trim()
                .strip_prefix("gitdir: ")
                .ok_or_else(ApiError::forbidden)?;
            break std::fs::canonicalize(worktree.join(target))
                .map_err(|_| ApiError::forbidden())?;
        }
        if !worktree.pop() {
            return Err(ApiError::bad(
                "GIT_NOT_ATTACHED",
                "허용한Gitcheckout을찾을수없습니다",
            ));
        }
    };
    let mut command = Command::new("git");
    command.env_clear();
    for name in ["PATH", "SystemRoot", "WINDIR"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command.args([
        "--literal-pathspecs",
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=",
        "-c",
        "core.quotePath=false",
        "-c",
        "status.relativePaths=true",
    ]);
    for setting in settings {
        command.arg("-c").arg(setting);
    }
    let mut child = command
        .arg("--git-dir")
        .arg(git_dir)
        .arg("--work-tree")
        .arg(worktree)
        .arg("-C")
        .arg(path)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ApiError::bad("GIT_UNAVAILABLE", "host에 Git CLI가 없습니다"))?;
    let stdout = child.stdout.take().ok_or_else(ApiError::internal)?;
    let reader = thread::spawn(move || {
        let mut reader = stdout;
        let mut bytes = Vec::new();
        let mut chunk = [0; 8192];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let retain = n.min((RESULT_LIMIT + 1).saturating_sub(bytes.len()));
            bytes.extend_from_slice(&chunk[..retain]);
        }
        bytes
    });
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|_| ApiError::internal())? {
            break status;
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ApiError::bad(
                "GIT_TIMEOUT",
                "Git 조회가 제한 시간을 초과했습니다",
            ));
        }
        thread::sleep(Duration::from_millis(10));
    };
    let bytes = reader.join().map_err(|_| ApiError::internal())?;
    Ok((status, bytes))
}
async fn git(
    State(app): State<App>,
    h: HeaderMap,
    RoutePath((canvas, id)): RoutePath<(String, String)>,
    Query(input): Query<GitInput>,
) -> ApiResult<Json<Value>> {
    access(&app, &h, &canvas, app.device.is_some())?;
    let path = app.runtime.git_workspace(&canvas, &id)?;
    let result = tokio::task::spawn_blocking(move || git_snapshot(&path, input))
        .await
        .map_err(|_| ApiError::internal())??;
    access(&app, &h, &canvas, app.device.is_some())?;
    Ok(Json(result))
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
mod http_tests;

#[cfg(test)]
mod tests {
    use super::*;
    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("wa-runtime-test-{}", store::id()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn database(&self) -> PathBuf {
            let path = self.0.join("sample.db");
            let connection = Connection::open(&path).unwrap();
            connection.execute_batch("CREATE TABLE items(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO items VALUES(1,'가나다'),(2,'banana'),(3,'100%');").unwrap();
            path
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn disabled_by_default_and_canonical_paths_reject_escape() {
        let disabled = Runtime::new(None).unwrap();
        assert_eq!(disabled.enabled().unwrap_err().code, "RUNTIME_DISABLED");
        let allowed = Scratch::new();
        let outside = Scratch::new();
        let runtime = Runtime::new(Some(allowed.0.clone())).unwrap();
        assert!(runtime.inside(&allowed.0).is_ok());
        assert_eq!(runtime.inside(&outside.0).unwrap_err().code, "RUNTIME_PATH");
        assert!(runtime.inside(Path::new("..")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside.0, allowed.0.join("escape")).unwrap();
            assert_eq!(
                runtime.inside(Path::new("escape")).unwrap_err().code,
                "RUNTIME_PATH"
            );
            let fake = allowed.0.join("fake");
            std::fs::create_dir(&fake).unwrap();
            std::fs::write(
                fake.join(".git"),
                format!("gitdir: {}", outside.0.display()),
            )
            .unwrap();
            runtime.workspaces.lock().unwrap().insert(
                ("canvas".into(), "fake".into()),
                std::fs::canonicalize(&fake).unwrap(),
            );
            assert_eq!(
                runtime.git_workspace("canvas", "fake").unwrap_err().code,
                "RUNTIME_PATH"
            );
        }
    }
    #[test]
    fn sqlite_rows_filter_sort_and_dangerous_operations_are_read_only() {
        let scratch = Scratch::new();
        let path = scratch.database();
        let result = table_rows(
            &path,
            RowsInput {
                table: "items".into(),
                sort: Some("id".into()),
                descending: Some(true),
                filter_column: Some("name".into()),
                filter_value: Some("%".into()),
                limit: Some(20),
                offset: None,
            },
        )
        .unwrap();
        assert_eq!(result["rows"], json!([[3, "100%"]]));
        let connection = open_db(&path, Arc::new(AtomicBool::new(false)), 2000).unwrap();
        for sql in [
            "DELETE FROM items",
            "UPDATE items SET name='oops'",
            "ATTACH DATABASE ':memory:' AS leak",
            "PRAGMA database_list",
            "SELECT load_extension('missing')",
            "SELECT writefile('bad','value')",
        ] {
            assert!(
                query_rows(&connection, sql, vec![], 10).is_err(),
                "unexpected SQL permission: {sql}"
            );
        }
        assert!(query_rows(
            &connection,
            "SELECT name FROM items WHERE id=?",
            vec![1_i64.into()],
            10
        )
        .is_ok());
        drop(connection);
        let after = Connection::open(&path).unwrap();
        assert_eq!(
            after
                .query_row("SELECT count(*) FROM items", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            3
        );
    }
    #[test]
    fn sqlite_long_queries_obey_deadline_and_cancellation() {
        let scratch = Scratch::new();
        let path = scratch.database();
        let sql="WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000000) SELECT sum(x) FROM n";
        let started = Instant::now();
        let connection = open_db(&path, Arc::new(AtomicBool::new(false)), 1).unwrap();
        assert_eq!(
            query_rows(&connection, sql, vec![], 10).unwrap_err().code,
            "QUERY_INTERRUPTED"
        );
        assert!(started.elapsed() < Duration::from_secs(2));
        let cancel = Arc::new(AtomicBool::new(true));
        let connection = open_db(&path, cancel, 5000).unwrap();
        assert_eq!(
            query_rows(&connection, sql, vec![], 10).unwrap_err().code,
            "QUERY_INTERRUPTED"
        );
    }
    #[test]
    fn bounded_output_recovers_by_byte_offset() {
        let mut output = Output::default();
        output.push(&vec![b'x'; OUTPUT_LIMIT + 10]);
        assert_eq!(output.bytes.len(), OUTPUT_LIMIT);
        let result = output.read(0);
        assert_eq!(result["truncated"], true);
        assert_eq!(result["startOffset"], 10);
        let after = output.read(output.offset);
        assert_eq!(after["output"], "");
    }
    #[test]
    #[cfg(unix)]
    fn actual_pty_runs_only_fixture_command_and_stops() {
        let scratch = Scratch::new();
        let runtime = Runtime::new(Some(scratch.0.clone())).unwrap();
        runtime.workspaces.lock().unwrap().insert(
            ("canvas".into(), "fixture".into()),
            std::fs::canonicalize(&scratch.0).unwrap(),
        );
        let created = create_pty(
            &runtime,
            "canvas",
            "user",
            TerminalInput {
                workspace_id: "fixture".into(),
                shell: Some("bash".into()),
                cols: Some(80),
                rows: Some(24),
            },
        )
        .unwrap();
        let id = created["session"]["id"].as_str().unwrap();
        let terminal = runtime.terminal("canvas", id).unwrap();
        terminal
            .master
            .lock()
            .unwrap()
            .resize(size(100, 30).unwrap())
            .unwrap();
        terminal
            .writer
            .lock()
            .unwrap()
            .write_all(b"printf '\\127\\101\\137\\120\\124\\131\\137\\117\\113\\012'; exit\n")
            .unwrap();
        let start = Instant::now();
        loop {
            let bytes: Vec<u8> = terminal
                .output
                .lock()
                .unwrap()
                .bytes
                .iter()
                .copied()
                .collect();
            if String::from_utf8_lossy(&bytes).contains("WA_PTY_OK") {
                break;
            }
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "PTY did not execute fixture printf"
            );
            thread::sleep(Duration::from_millis(10));
        }
        terminal.stop();
        assert_eq!(*terminal.status.lock().unwrap(), "stopped");
        assert!(!created.to_string().contains(scratch.0.to_str().unwrap()));
    }
    #[test]
    #[cfg(unix)]
    fn actual_pty_stop_terminates_owned_background_group_but_not_server_session() {
        struct Sentinel(std::process::Child);
        impl Drop for Sentinel {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let mut sentinel = Sentinel(Command::new("/bin/sleep").arg("120").spawn().unwrap());
        let scratch = Scratch::new();
        let runtime = Runtime::new(Some(scratch.0.clone())).unwrap();
        runtime.workspaces.lock().unwrap().insert(
            ("canvas".into(), "fixture".into()),
            std::fs::canonicalize(&scratch.0).unwrap(),
        );
        let created = create_pty(
            &runtime,
            "canvas",
            "user",
            TerminalInput {
                workspace_id: "fixture".into(),
                shell: Some("bash".into()),
                cols: Some(80),
                rows: Some(24),
            },
        )
        .unwrap();
        let terminal = runtime
            .terminal("canvas", created["session"]["id"].as_str().unwrap())
            .unwrap();
        terminal
            .writer
            .lock()
            .unwrap()
            .write_all(
                b"set +H\n(trap '' HUP; exec sleep 120) & printf 'WA_BG_PID=%s\\n' \"$!\"; wait\n",
            )
            .unwrap();
        let started = Instant::now();
        let background = loop {
            let value = terminal.snapshot("fixture", Some(0));
            let bytes = STANDARD.decode(value["output"].as_str().unwrap()).unwrap();
            if let Some(pid) = String::from_utf8_lossy(&bytes)
                .split("WA_BG_PID=")
                .skip(1)
                .find_map(|part| part.split_whitespace().next()?.parse::<i32>().ok())
            {
                break pid;
            }
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "PTY background PID missing"
            );
            thread::sleep(Duration::from_millis(10));
        };
        let sid = terminal
            .session_id
            .expect("portable-pty owns a distinct session");
        assert!(pty_session_groups(sid).contains(&background));
        assert!(!pty_session_groups(sid).contains(&(std::process::id() as i32)));
        terminal.stop();
        let stopped = Instant::now();
        loop {
            let state = Command::new("/bin/ps")
                .args(["-p", &background.to_string(), "-o", "stat="])
                .output()
                .unwrap();
            let state = String::from_utf8_lossy(&state.stdout);
            if state.trim().is_empty() || state.trim().starts_with('Z') {
                break;
            }
            assert!(
                stopped.elapsed() < Duration::from_secs(3),
                "owned job still executes: {state}"
            );
            thread::sleep(Duration::from_millis(20));
        }
        assert!(
            sentinel.0.try_wait().unwrap().is_none(),
            "unrelated server-session process was stopped"
        );
        terminal.stop(); // repeat cleanup must never re-use an old process identifier.
    }
    fn git_command(path: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .arg("-C")
            .arg(path)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "fixture git failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }
    #[test]
    fn actual_git_checkout_and_worktree_snapshots() {
        let scratch = Scratch::new();
        let repo = scratch.0.join("repo");
        std::fs::create_dir(&repo).unwrap();
        git_command(&repo, &["init"]);
        git_command(&repo, &["config", "user.email", "fixture@example.test"]);
        git_command(&repo, &["config", "user.name", "Fixture"]);
        std::fs::write(repo.join("file.txt"), "first\n").unwrap();
        git_command(&repo, &["add", "file.txt"]);
        git_command(&repo, &["commit", "-m", "first"]);
        let base = git_command(&repo, &["rev-parse", "HEAD"]);
        std::fs::write(repo.join("file.txt"), "second\n").unwrap();
        git_command(&repo, &["add", "file.txt"]);
        git_command(&repo, &["commit", "-m", "second"]);
        let result = git_snapshot(
            &repo,
            GitInput {
                view: Some("diff".into()),
                base: Some(base.clone()),
                head: None,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(result["output"].as_str().unwrap().contains("+second"));
        assert_eq!(result["base"], base);
        assert_eq!(result["head"], git_command(&repo, &["rev-parse", "HEAD"]));
        assert_eq!(result["observedHead"], result["head"]);
        assert!(result["capturedAtUnixSeconds"].as_i64().unwrap() > 0);
        let worktree = scratch.0.join("worktree");
        git_command(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "fixture-worktree",
                worktree.to_str().unwrap(),
            ],
        );
        let runtime = Runtime::new(Some(scratch.0.clone())).unwrap();
        runtime.workspaces.lock().unwrap().insert(
            ("canvas".into(), "worktree".into()),
            std::fs::canonicalize(&worktree).unwrap(),
        );
        assert!(runtime.git_workspace("canvas", "worktree").is_ok());
        let result = git_snapshot(
            &worktree,
            GitInput {
                view: Some("log".into()),
                base: None,
                head: None,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(result["output"].as_str().unwrap().contains("second"));
        assert!(commit(Some("--output=/tmp/not-permitted".into())).is_err());
        git_command(
            &repo,
            &[
                "config",
                "filter.fixture.clean",
                "printf unauthorized > filter-side-effect.txt; cat",
            ],
        );
        git_command(&repo, &["config", "filter.fixture.required", "true"]);
        std::fs::write(repo.join(".gitattributes"), "file.txt filter=fixture\n").unwrap();
        std::fs::write(repo.join("file.txt"), "third\n").unwrap();
        let status = git_snapshot(
            &repo,
            GitInput {
                view: Some("status".into()),
                base: None,
                head: None,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(status["output"].as_str().unwrap().contains("file.txt"));
        assert!(
            !repo.join("filter-side-effect.txt").exists(),
            "read-only status must not execute repository filters"
        );
        for view in ["files", "diff"] {
            git_snapshot(
                &repo,
                GitInput {
                    view: Some(view.into()),
                    target: Some("worktree".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert!(
                !repo.join("filter-side-effect.txt").exists(),
                "read-only worktree diff must not execute repository filters"
            );
        }
        git_command(&repo, &["config", "--unset", "filter.fixture.clean"]);
        git_command(&repo, &["config", "--unset", "filter.fixture.required"]);
        std::fs::write(repo.join("한글 name.txt"), "same\n").unwrap();
        std::fs::write(repo.join("delete me.txt"), "deleted\n").unwrap();
        git_command(&repo, &["add", "--", "한글 name.txt", "delete me.txt"]);
        git_command(&repo, &["commit", "-m", "file fixture"]);
        let before = git_command(&repo, &["rev-parse", "HEAD"]);
        std::fs::rename(repo.join("한글 name.txt"), repo.join("renamed space.txt")).unwrap();
        std::fs::remove_file(repo.join("delete me.txt")).unwrap();
        git_command(
            &repo,
            &[
                "add",
                "--",
                "한글 name.txt",
                "renamed space.txt",
                "delete me.txt",
            ],
        );
        git_command(&repo, &["commit", "-m", "rename deletion"]);
        let files = git_snapshot(
            &repo,
            GitInput {
                view: Some("files".into()),
                base: Some(before.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(files["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["status"] == "R100"
                && v["path"] == "renamed space.txt"
                && v["oldPath"] == "한글 name.txt"));
        assert!(files["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["status"] == "D" && v["path"] == "delete me.txt"));
        let patch = git_snapshot(
            &repo,
            GitInput {
                view: Some("diff".into()),
                base: Some(before.clone()),
                path: Some("renamed space.txt".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(patch["output"].as_str().unwrap().contains("+same"));
        assert!(!patch["output"].as_str().unwrap().contains("delete me.txt"));
        let rename = git_snapshot(
            &repo,
            GitInput {
                view: Some("diff".into()),
                base: Some(before),
                path: Some("renamed space.txt".into()),
                old_path: Some("한글 name.txt".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(rename["output"]
            .as_str()
            .unwrap()
            .contains("rename from 한글 name.txt"));
        assert!(rename["output"]
            .as_str()
            .unwrap()
            .contains("rename to renamed space.txt"));
        std::fs::write(repo.join("renamed space.txt"), "worktree result\n").unwrap();
        std::fs::write(repo.join("untracked 한글.txt"), "private\n").unwrap();
        let worktree = git_snapshot(
            &repo,
            GitInput {
                view: Some("files".into()),
                target: Some("worktree".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(worktree["head"].is_null());
        assert_eq!(worktree["base"], worktree["observedHead"]);
        assert!(worktree["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["path"] == "renamed space.txt" && v["status"] == "M"));
        assert!(worktree["untracked"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["path"] == "untracked 한글.txt"));
        for file in ["../escape", "/tmp/escape", "C:/escape", "a\\escape"] {
            assert!(git_snapshot(
                &repo,
                GitInput {
                    view: Some("diff".into()),
                    path: Some(file.into()),
                    ..Default::default()
                }
            )
            .is_err());
        }
        let subdir = repo.join("nested space");
        std::fs::create_dir(&subdir).unwrap();
        std::fs::write(subdir.join("한글 file.txt"), "nested before\n").unwrap();
        git_command(&repo, &["add", "--", "nested space/한글 file.txt"]);
        git_command(&repo, &["commit", "-m", "nested"]);
        std::fs::write(subdir.join("한글 file.txt"), "nested after\n").unwrap();
        std::fs::write(subdir.join("private new.txt"), "untracked\n").unwrap();
        let nested = git_snapshot(
            &subdir,
            GitInput {
                view: Some("files".into()),
                target: Some("worktree".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            nested["files"],
            json!([{"status":"M","path":"한글 file.txt"}])
        );
        assert_eq!(
            nested["untracked"],
            json!([{"status":"?","path":"private new.txt"}])
        );
        let nested_diff = git_snapshot(
            &subdir,
            GitInput {
                view: Some("diff".into()),
                target: Some("worktree".into()),
                path: Some("한글 file.txt".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(nested_diff["output"]
            .as_str()
            .unwrap()
            .contains("+nested after"));
        assert!(!nested_diff["output"]
            .as_str()
            .unwrap()
            .contains("worktree result"));
        let nested_status = git_snapshot(
            &subdir,
            GitInput {
                view: Some("status".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!nested_status["output"].as_str().unwrap().contains("../"));
        let outside = scratch.0.join("outside-worktree");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(
            outside.join("renamed space.txt"),
            "EXTERNAL-PRIVATE-NOT-READ\n",
        )
        .unwrap();
        git_command(
            &repo,
            &["config", "core.worktree", outside.to_str().unwrap()],
        );
        let pinned = git_snapshot(
            &repo,
            GitInput {
                view: Some("diff".into()),
                target: Some("worktree".into()),
                path: Some("renamed space.txt".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(pinned["output"]
            .as_str()
            .unwrap()
            .contains("worktree result"));
        assert!(!pinned["output"]
            .as_str()
            .unwrap()
            .contains("EXTERNAL-PRIVATE-NOT-READ"));
    }
}
