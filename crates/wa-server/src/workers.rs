//! Desktop-owned CLI workers. Profiles/credentials/processes never enter shared documents.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path as FsPath, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock, Weak,
    },
    thread,
    time::{Duration, Instant},
};
struct Profile {
    host: Weak<runtime::Runtime>,
    canvas: String,
    owner: String,
    kind: String,
    id: String,
    digest: String,
    source: PathBuf,
    config: PathBuf,
    command: Option<(PathBuf, PathBuf, String)>,
    timeout: Duration,
    _private: tempfile::TempDir,
}
struct Worker {
    profile: Arc<Profile>,
    target: String,
    child: Mutex<Child>,
    state: Mutex<Value>,
    cancel: AtomicBool,
    created: Instant,
}
fn profiles() -> &'static Mutex<HashMap<String, Arc<Profile>>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Arc<Profile>>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn workers() -> &'static Mutex<HashMap<String, Arc<Worker>>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Arc<Worker>>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn bad(message: &str) -> ApiError {
    ApiError::bad("WORKER_INPUT", message)
}
fn identifier(value: &str) -> ApiResult<()> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(bad("ID 형식을 확인하세요"));
    }
    Ok(())
}
fn cli() -> ApiResult<PathBuf> {
    let name = if cfg!(windows) { "wa.exe" } else { "wa" };
    let path = std::env::current_exe()
        .map_err(|_| ApiError::internal())?
        .with_file_name(name);
    if !path.is_file() {
        return Err(bad("같은 배포의 wa CLI 실행파일이 필요합니다"));
    }
    Ok(path)
}
fn private(path: &FsPath, bytes: &[u8]) -> ApiResult<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| ApiError::internal())?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| ApiError::internal())
}
pub(crate) fn executable(path: &FsPath) -> ApiResult<(PathBuf, String)> {
    if !path.is_absolute() {
        return Err(bad("실행 파일은 절대 경로로 승인하세요"));
    }
    let path = std::fs::canonicalize(path).map_err(|_| bad("실행 파일을 찾을 수 없습니다"))?;
    let mut file = std::fs::File::open(&path).map_err(|_| bad("실행 파일을 읽을 수 없습니다"))?;
    if !file
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= 256 * 1024 * 1024)
    {
        return Err(bad("실행 파일 형식·크기를 확인하세요"));
    }
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 16384];
    loop {
        let n = file.read(&mut buffer).map_err(|_| ApiError::internal())?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok((path, format!("{:x}", hash.finalize())))
}
fn command(app: &App, h: &HeaderMap, profile: &Profile) -> ApiResult<Command> {
    let authority = app.device.as_ref().ok_or_else(ApiError::forbidden)?;
    let mut c = Command::new(cli()?);
    c.args(["--server", authority.server_url(), "--config"])
        .arg(&profile.config)
        .env("WA_TOKEN", bearer(h)?)
        .env("WA_WORKER_PARENT_PIPE", "1")
        .env("WA_DEVICE_LABEL", &authority.id)
        .env("TOKIO_WORKER_THREADS", "2")
        .env_remove("WA_DEVICE_DESCRIPTOR");
    if let Some((_, _, hash)) = &profile.command {
        c.env("WA_WORKER_EXECUTABLE_SHA256", hash);
    } else {
        c.env_remove("WA_WORKER_EXECUTABLE_SHA256");
    }
    c.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    Ok(c)
}
fn capture_output(mut command: Command) -> ApiResult<Value> {
    let mut child = command
        .spawn()
        .map_err(|_| bad("CLI를 시작할 수 없습니다"))?;
    drop(child.stdin.take());
    let stdout = child.stdout.take().ok_or_else(ApiError::internal)?;
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(256 * 1024 + 1).read_to_end(&mut bytes);
        bytes
    });
    let start = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|_| ApiError::internal())? {
            break s;
        }
        if start.elapsed() > Duration::from_secs(10) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(bad("프로필 등록 시간이 초과되었습니다"));
        }
        thread::sleep(Duration::from_millis(20));
    };
    let bytes = reader.join().map_err(|_| ApiError::internal())?;
    if bytes.len() > 256 * 1024 {
        return Err(bad("CLI 응답 한도 초과"));
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| bad("CLI 응답 형식 오류"))?;
    if !status.success() || value["ok"] != true {
        return Err(ApiError::bad(
            "WORKER_PROFILE",
            value["error"]["message"]
                .as_str()
                .unwrap_or("개인 프로필을 확인하세요"),
        ));
    }
    Ok(value["result"].clone())
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/canvases/{canvas}/runtime/workers/profile", post(profile))
        .route(
            "/canvases/{canvas}/runtime/workers/profile/{id}",
            axum::routing::delete(remove_profile),
        )
        .route("/canvases/{canvas}/runtime/workers", get(list).post(start))
        .route(
            "/canvases/{canvas}/runtime/workers/{id}",
            get(show).delete(stop),
        )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Register {
    kind: String,
    profile: Value,
    #[serde(default)]
    allow_process: bool,
    confirm: bool,
}
async fn profile(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(mut input): Input<Register>,
) -> ApiResult<Json<Value>> {
    let identity = crate::device::authorize(&app, &h, &canvas).await?;
    identity.require_owner()?;
    if !input.confirm
        || !matches!(input.kind.as_str(), "agent" | "media")
        || input.profile.to_string().len() > 65536
    {
        return Err(bad("프로필 원문과 실행 권한을 검토하고 등록을 확인하세요"));
    }
    let logical = input.profile["id"]
        .as_str()
        .ok_or_else(|| bad("프로필 ID가 필요합니다"))?
        .to_owned();
    identifier(&logical)?;
    let device = app.device.as_ref().ok_or_else(ApiError::forbidden)?;
    let namespace = store::digest(
        format!(
            "{}:{}:{}:{}:{}",
            device.server_url(),
            identity.user,
            device.id,
            canvas,
            input.kind
        )
        .as_bytes(),
    );
    let id = format!(
        "wa-{}-{}",
        &namespace[..24],
        &logical[..logical.len().min(60)]
    );
    input.profile["id"] = json!(id);
    if input.kind == "agent" {
        input.profile["source"] = Value::Null;
    }
    let program = if let Some(value) = input.profile["command"].as_str() {
        if !input.allow_process {
            return Err(bad("이 기기의 외부 프로세스 실행을 명시적으로 허용하세요"));
        }
        let pin = executable(FsPath::new(value))?;
        Some((PathBuf::from(value), pin.0, pin.1))
    } else {
        None
    };
    if input.kind == "media" {
        input.profile["device"] = json!(device.id);
    }
    let directory =
        crate::device::private_tempdir("wa-worker-profile-").map_err(|_| ApiError::internal())?;
    let source = directory.path().join("profile.json");
    let config = directory.path().join("cli.json");
    let bytes = serde_json::to_vec(&input.profile).map_err(|_| ApiError::internal())?;
    private(&source, &bytes)?;
    let digest = store::digest(&bytes);
    let profile = Arc::new(Profile {
        host: Arc::downgrade(&app.runtime),
        canvas: canvas.clone(),
        owner: identity.user,
        kind: input.kind.clone(),
        id: id.clone(),
        digest: digest.clone(),
        source,
        config,
        command: program,
        timeout: Duration::from_secs(if input.kind == "agent" {
            input.profile["timeoutSeconds"]
                .as_u64()
                .unwrap_or(120)
                .min(600)
                + 60
        } else {
            150
        }),
        _private: directory,
    });
    let mut cmd = command(&app, &h, &profile)?;
    cmd.env_remove("WA_WORKER_PARENT_PIPE");
    if input.kind == "agent" {
        cmd.args(["agent", "adapter-register", "--input"])
            .arg(&profile.source);
        if input.allow_process {
            cmd.arg("--allow-process");
        }
    } else {
        cmd.args(["media", "register", "--profile"])
            .arg(&profile.source);
    }
    let value = tokio::task::spawn_blocking(move || capture_output(cmd))
        .await
        .map_err(|_| ApiError::internal())??;
    crate::device::authorize(&app, &h, &canvas)
        .await?
        .require_owner()?;
    let response = json!({"id":id,"adapter":value["adapter"],"provider":value["provider"],"configDigest":digest,"deviceId":device.id,"private":true,"privateExecutable":profile.command.as_ref().map(|(path,target,hash)|json!({"path":path,"canonicalTarget":target,"sha256":hash}))});
    let mut all = profiles().lock().unwrap();
    all.retain(|_, p| p.host.upgrade().is_some());
    if all.len() >= 64 && !all.contains_key(&id) {
        return Err(bad("개인 프로필은 최대 64개입니다"));
    }
    all.insert(id, profile);
    Ok(Json(response))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    kind: String,
    adapter_id: Option<String>,
    provider_id: Option<String>,
    run_id: Option<String>,
    job_id: Option<String>,
    confirm: bool,
    config_digest: String,
    #[serde(default)]
    allow_provider_cost: bool,
}
async fn start(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Start>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    i.require_owner()?;
    if !input.confirm || !cfg!(unix) {
        return Err(bad("지원 기기에서 선택 작업의 실행을 확인하세요"));
    }
    let id = match input.kind.as_str() {
        "agent" => input.adapter_id.as_deref(),
        "media" => input.provider_id.as_deref(),
        _ => None,
    }
    .ok_or_else(|| bad("프로필 ID가 필요합니다"))?;
    let target = match input.kind.as_str() {
        "agent" => input.run_id.as_deref(),
        _ => input.job_id.as_deref(),
    }
    .ok_or_else(|| bad("실행할 개인 작업 ID가 필요합니다"))?;
    identifier(target)?;
    let profile = profiles()
        .lock()
        .unwrap()
        .get(id)
        .filter(|p| {
            p.canvas == canvas
                && p.owner == i.user
                && p.kind == input.kind
                && p.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(|| bad("이 기기·캔버스에서 먼저 프로필을 직접 등록하세요"))?;
    if input.config_digest != profile.digest {
        return Err(bad(
            "검토한 개인 프로필과 실행 설정이 다릅니다. 다시 검토하세요",
        ));
    }
    if store::digest(&std::fs::read(&profile.source).map_err(|_| ApiError::forbidden())?)
        != profile.digest
    {
        return Err(bad("개인 프로필이 변경되었습니다. 다시 검토·등록하세요"));
    }
    if let Some((path, target, hash)) = &profile.command {
        let (actual, sha) = executable(path)?;
        if actual != *target || sha != *hash {
            return Err(bad(
                "승인 후 실행 파일이 변경되었습니다. 다시 검토·등록하세요",
            ));
        }
    }
    let authority = app.device.as_ref().ok_or_else(ApiError::forbidden)?;
    let path = if input.kind == "agent" {
        vec!["api", "agents", "runs", target]
    } else {
        vec!["api", "media", "jobs", target]
    };
    let job = authority
        .request(&h, reqwest::Method::GET, &path, None)
        .await?;
    let job = job.get("job").unwrap_or(&job);
    if job["canvasId"] != canvas || job["status"] != "queued" {
        return Err(bad("현재 캔버스의 대기 작업만 직접 실행할 수 있습니다"));
    }
    let actual = if input.kind == "agent" {
        &job["adapter"]["id"]
    } else {
        &job["input"]["provider"]["id"]
    };
    if actual != id {
        return Err(bad("승인한 프로필과 작업의 실행 대상이 다릅니다"));
    }
    {
        let mut all = workers().lock().unwrap();
        all.retain(|_, w| {
            w.profile.host.upgrade().is_some()
                && (w.created.elapsed() < Duration::from_secs(900)
                    || w.state.lock().unwrap()["status"] == "running")
        });
        if all.len() >= 256 {
            return Err(bad(
                "기기 worker 기록 한도입니다. 완료 기록이 만료된 뒤 다시 시도하세요",
            ));
        }
        if all
            .values()
            .filter(|w| {
                w.profile
                    .host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
                    && w.state.lock().unwrap()["status"] == "running"
            })
            .count()
            >= 4
        {
            return Err(bad("동시 기기 worker는 최대 4개입니다"));
        }
    }
    let mut cmd = command(&app, &h, &profile)?;
    if input.kind == "agent" {
        cmd.args([
            "agent",
            "worker",
            "--adapter",
            id,
            "--once",
            "--run",
            target,
        ]);
    } else {
        cmd.args(["media", "worker", "--profile"])
            .arg(&profile.source)
            .args(["--job", target]);
        if input.allow_provider_cost {
            cmd.arg("--allow-provider-cost");
        }
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| bad("기기의 CLI worker를 시작할 수 없습니다"))?;
    let output = child.stdout.take().ok_or_else(ApiError::internal)?;
    let worker = Arc::new(Worker {
        profile,
        target: target.into(),
        child: Mutex::new(child),
        state: Mutex::new(json!({"status":"running","private":true})),
        cancel: AtomicBool::new(false),
        created: Instant::now(),
    });
    let worker_id = store::id();
    workers()
        .lock()
        .unwrap()
        .insert(worker_id.clone(), worker.clone());
    thread::spawn(move || monitor(worker, output));
    Ok(Json(
        json!({"workerId":worker_id,"status":"running","private":true,"runtimeOnly":true}),
    ))
}
fn monitor(worker: Arc<Worker>, output: std::process::ChildStdout) {
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = output.take(256 * 1024 + 1).read_to_end(&mut bytes);
        bytes
    });
    let status = loop {
        if worker.created.elapsed() > worker.profile.timeout {
            worker.stop();
        }
        if let Ok(Some(status)) = worker.child.lock().unwrap().try_wait() {
            break status;
        }
        thread::sleep(Duration::from_millis(30));
    };
    let bytes = reader.join().unwrap_or_default();
    let value = if bytes.len() <= 256 * 1024 {
        serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let mut state = worker.state.lock().unwrap();
    *state = if worker.cancel.load(Ordering::Acquire) {
        json!({"status":"stopped","private":true})
    } else if status.success() && value["ok"] == true {
        json!({"status":"completed","private":true,"result":value["result"]})
    } else {
        json!({"status":"failed","private":true,"error":{"code":value["error"]["code"].as_str().unwrap_or("WORKER_FAILED"),"message":value["error"]["message"].as_str().unwrap_or("개인 worker가 실패했습니다. 프로필·작업 상태를 확인하세요")}})
    };
}
impl Worker {
    fn stop(&self) {
        self.cancel.store(true, Ordering::Release);
        drop(self.child.lock().unwrap().stdin.take());
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(1) {
            if self
                .child
                .lock()
                .unwrap()
                .try_wait()
                .ok()
                .flatten()
                .is_some()
            {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let mut child = self.child.lock().unwrap();
        #[cfg(unix)]
        {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(child.id() as i32),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        let _ = child.kill();
    }
}
async fn lookup(app: &App, h: &HeaderMap, canvas: &str, id: &str) -> ApiResult<Arc<Worker>> {
    let i = crate::device::authorize(app, h, canvas).await?;
    i.require_owner()?;
    workers()
        .lock()
        .unwrap()
        .get(id)
        .filter(|w| {
            w.profile.canvas == canvas
                && w.profile.owner == i.user
                && w.profile
                    .host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(ApiError::forbidden)
}
async fn show(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let worker = lookup(&app, &h, &canvas, &id).await?;
    let mut value = worker.state.lock().unwrap().clone();
    value["workerId"] = json!(id);
    Ok(Json(value))
}
async fn list(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    i.require_owner()?;
    let values:Vec<_>=workers().lock().unwrap().iter().filter(|(_,w)|w.profile.canvas==canvas&&w.profile.owner==i.user&&w.profile.host.upgrade().is_some_and(|host|Arc::ptr_eq(&host,&app.runtime))).map(|(id,w)|json!({"workerId":id,"kind":w.profile.kind,"profileId":w.profile.id,"targetId":w.target,"state":w.state.lock().unwrap().clone()})).collect();
    Ok(Json(json!({"workers":values,"runtimeOnly":true})))
}
async fn stop(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let worker = lookup(&app, &h, &canvas, &id).await?;
    let task = worker.clone();
    tokio::task::spawn_blocking(move || task.stop())
        .await
        .map_err(|_| ApiError::internal())?;
    if let Some(authority) = &app.device {
        let path = if worker.profile.kind == "agent" {
            vec!["api", "agents", "runs", &worker.target, "stop"]
        } else {
            vec!["api", "media", "jobs", &worker.target, "stop"]
        };
        let _ = authority
            .request(&h, reqwest::Method::POST, &path, Some(&json!({})))
            .await;
    }
    Ok(Json(
        json!({"workerId":id,"status":"stopped","runtimeOnly":true}),
    ))
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    let active: Vec<_> = workers()
        .lock()
        .unwrap()
        .values()
        .filter(|w| {
            w.profile
                .host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
                && canvas.is_none_or(|c| w.profile.canvas == c)
        })
        .cloned()
        .collect();
    for worker in active {
        worker.stop();
    }
    workers().lock().unwrap().retain(|_, w| {
        !w.profile
            .host
            .upgrade()
            .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
            || canvas.is_some_and(|c| w.profile.canvas != c)
    });
    profiles().lock().unwrap().retain(|_, p| {
        let keep = !p
            .host
            .upgrade()
            .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
            || canvas.is_some_and(|c| p.canvas != c);
        if !keep {
            let _ = std::fs::remove_dir_all(p._private.path());
        }
        keep
    });
}
async fn remove_profile(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let i = crate::device::authorize(&app, &h, &canvas).await?;
    i.require_owner()?;
    let profile = profiles()
        .lock()
        .unwrap()
        .get(&id)
        .filter(|p| {
            p.owner == i.user
                && p.canvas == canvas
                && p.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(ApiError::forbidden)?;
    let active: Vec<_> = workers()
        .lock()
        .unwrap()
        .values()
        .filter(|w| {
            w.profile.id == id
                && w.profile.canvas == canvas
                && w.profile
                    .host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .collect();
    tokio::task::spawn_blocking(move || {
        for worker in active {
            worker.stop();
        }
    })
    .await
    .map_err(|_| ApiError::internal())?;
    workers().lock().unwrap().retain(|_, w| {
        w.profile.id != id
            || w.profile.canvas != canvas
            || !w
                .profile
                .host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
    });
    profiles().lock().unwrap().remove(&id);
    std::fs::remove_dir_all(profile._private.path()).map_err(|_| ApiError::internal())?;
    let mut metadata_removed = false;
    if let Some(authority) = &app.device {
        let path = if profile.kind == "agent" {
            vec!["api", "agents", "adapters", &id]
        } else {
            vec!["api", "media", "providers", &id]
        };
        metadata_removed = authority
            .request(&h, reqwest::Method::DELETE, &path, None)
            .await
            .is_ok();
    }
    Ok(Json(
        json!({"id":id,"removed":true,"privateConfigRemoved":true,"metadataRemovalConfirmed":metadata_removed,"runtimeOnly":true}),
    ))
}
