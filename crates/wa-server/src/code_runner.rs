//! Explicit, private code-block execution on the operator's trusted host. Not an OS sandbox.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::Read,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock, Weak,
    },
    thread,
    time::{Duration, Instant},
};

const OUTPUT_BYTES: usize = 64 * 1024;
const SOURCE_BYTES: usize = 64 * 1024;
// Fixed guardian, never interpolated source: parent pipe EOF stops the owned Unix group.
const GUARDIAN: &str = r#"wa_private=$1; wa_seconds=$2; shift 2; exec 3<&0; "$@" </dev/null & wa_target=$!; (cat <&3 >/dev/null; rm -f -- "$wa_private/source"; rmdir -- "$wa_private" 2>/dev/null; kill -KILL -- -$$) & wa_watcher=$!; (sleep "$wa_seconds"; rm -f -- "$wa_private/source"; rmdir -- "$wa_private" 2>/dev/null; kill -KILL -- -$$) & wa_deadline=$!; wait "$wa_target"; wa_result=$?; kill "$wa_watcher" "$wa_deadline" 2>/dev/null; exit "$wa_result""#;
struct Run {
    host: Weak<runtime::Runtime>,
    canvas: String,
    owner: String,
    object: String,
    source: String,
    language: String,
    revision: String,
    workspace: String,
    directory: PathBuf,
    program: PathBuf,
    program_target: PathBuf,
    program_hash: String,
    guardian: PathBuf,
    guardian_target: PathBuf,
    guardian_hash: String,
    digest: String,
    timeout_ms: u64,
    created: Instant,
    cancel: AtomicBool,
    state: Mutex<Value>,
}
static RUNS: OnceLock<Mutex<HashMap<String, Arc<Run>>>> = OnceLock::new();
fn runs() -> &'static Mutex<HashMap<String, Arc<Run>>> {
    RUNS.get_or_init(Mutex::default)
}
pub fn shutdown(app: &App) {
    revoke_canvas(app, None);
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    runs().lock().unwrap().retain(|_, run| {
        let remove = canvas.is_none_or(|c| run.canvas == c)
            && run
                .host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime));
        if remove {
            run.cancel.store(true, Ordering::SeqCst);
        }
        !remove
    });
}
fn error(code: &str, message: &str) -> ApiError {
    ApiError::bad(code, message)
}
fn executable(language: &str) -> Option<PathBuf> {
    let name = match language {
        "javascript" => "node",
        "python" => "python3",
        "bash" => "bash",
        _ => return None,
    };
    std::env::split_paths(&std::env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(name))
        .find_map(|file| {
            let meta = std::fs::metadata(&file).ok()?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if meta.permissions().mode() & 0o111 == 0 {
                    return None;
                }
            }
            if meta.is_file() {
                Some(file)
            } else {
                None
            }
        })
}
fn access(app: &App, headers: &HeaderMap, canvas: &str, operator: bool) -> ApiResult<String> {
    if app.device.is_some() {
        let identity = crate::device::authorize_blocking(app, headers, canvas)?;
        if operator {
            identity.require_owner()?;
        }
        app.runtime.enabled()?;
        return Ok(identity.user);
    }
    #[cfg(not(test))]
    return Err(error(
        "RUNTIME_DEVICE_REQUIRED",
        "코드 실행은 내 기기 실행 서비스를 연결하세요",
    ));
    #[cfg(test)]
    {
        let s = app.store.lock().unwrap();
        let user = auth(&s, headers)?;
        let project = s.canvas_project(canvas)?;
        if operator {
            s.admin(&user, &project)?;
            crate::identity::admin(&s.db, &user)?;
        } else {
            s.role(&user, &project, false)?;
        }
        app.runtime.enabled()?;
        Ok(user)
    }
}
fn get_run(
    app: &App,
    headers: &HeaderMap,
    canvas: &str,
    id: &str,
    require_document: bool,
) -> ApiResult<Arc<Run>> {
    let user = if require_document {
        access(app, headers, canvas, false)?
    } else if app.device.is_some() {
        crate::device::authorize_blocking(app, headers, canvas)?.user
    } else {
        auth(&app.store.lock().unwrap(), headers)?
    };
    let mut all = runs().lock().unwrap();
    all.retain(|_, run| {
        run.host.upgrade().is_some()
            && (run.created.elapsed() < Duration::from_secs(600)
                || run.state.lock().unwrap()["status"] == "running")
    });
    all.get(id)
        .filter(|run| {
            run.canvas == canvas
                && run.owner == user
                && run
                    .host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(|| {
            ApiError::conflict(
                "CODE_RUN_DISCONNECTED",
                "개인 실행 기록이 없습니다. 서버 재시작 후 자동 재실행하지 않습니다",
            )
        })
}
fn snapshot(run: &Run) -> Value {
    run.state.lock().unwrap().clone()
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/runtime/code", get(capabilities))
        .route("/canvases/{canvas}/runtime/code/preview", post(preview))
        .route(
            "/canvases/{canvas}/runtime/code/{id}",
            get(show).delete(release),
        )
        .route("/canvases/{canvas}/runtime/code/{id}/start", post(start))
        .route("/canvases/{canvas}/runtime/code/{id}/cancel", post(cancel))
        .route("/canvases/{canvas}/runtime/code/{id}/publish", post(share))
}
async fn capabilities(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let server_operator = if app.device.is_some() {
        crate::device::actor(&app, &h).await?.2
    } else {
        let store = app.store.lock().unwrap();
        let user = auth(&store, &h)?;
        crate::identity::admin(&store.db, &user).is_ok()
    };
    let guardian = executable("bash").is_some();
    let languages = ["javascript", "python", "bash"]
        .map(|id| json!({"id":id,"available":cfg!(unix)&&guardian&&executable(id).is_some()}));
    Ok(Json(
        json!({"enabled":app.runtime.enabled().is_ok()&&cfg!(unix)&&guardian,"deviceOwned":app.device.is_some(),"localOwner":app.device.is_some()&&server_operator,"operatorHostEnabled":app.runtime.enabled().is_ok(),"serverOperator":server_operator,"processTreeTermination":cfg!(unix)&&guardian,"guardian":"installed-bash+parent-pipe-EOF; no source interpolation","processSandbox":false,"languages":languages,"limits":{"sourceBytes":SOURCE_BYTES,"outputBytes":OUTPUT_BYTES,"timeoutMsMin":1000,"timeoutMsMax":30000},"roles":"local device owner; shared publish requires document write","results":"private-memory; explicit CAS publish only","restart":"disconnected; never automatic retry","windows":"execution unsupported until process tree termination is validated"}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preview {
    object_id: String,
    language: String,
    workspace_id: String,
    expected_revision: String,
    #[serde(default = "timeout")]
    timeout_ms: u64,
}
fn timeout() -> u64 {
    10000
}
async fn preview(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<Preview>,
) -> ApiResult<Json<Value>> {
    let user = access(&app, &h, &canvas, true)?;
    if !cfg!(unix) {
        return Err(error(
            "CODE_EXECUTION_UNSUPPORTED",
            "이 OS의 프로세스 트리 종료는 아직 지원하지 않습니다",
        ));
    }
    if executable(&input.language).is_none() || executable("bash").is_none() {
        return Err(error(
            "CODE_LANGUAGE_UNAVAILABLE",
            "명시한 언어 실행기가 이 host에 없습니다. 자동 설치하지 않습니다",
        ));
    }
    if !(1000..=30000).contains(&input.timeout_ms) {
        return Err(error(
            "VALIDATION_FAILED",
            "코드 제한 시간은1000~30000ms입니다",
        ));
    }
    let directory = app.runtime.workspace(&canvas, &input.workspace_id)?;
    let current = crate::device::authorize(&app, &h, &canvas).await?.document;
    if current["revision"] != input.expected_revision {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "현재 문서 revision으로 코드를 다시 검토하세요",
        ));
    }
    let object = current["objects"]
        .as_array()
        .and_then(|objects| {
            objects
                .iter()
                .find(|o| o["id"] == input.object_id && o["kind"] == "code")
        })
        .ok_or_else(ApiError::not_found)?;
    let source = object["text"].as_str().unwrap_or_default();
    if source.trim().is_empty() || source.len() > SOURCE_BYTES {
        return Err(error(
            "VALIDATION_FAILED",
            "실행할 코드 본문은1~65536bytes입니다",
        ));
    }
    let program = executable(&input.language)
        .ok_or_else(|| error("CODE_LANGUAGE_UNAVAILABLE", "실행기를 찾을 수 없습니다"))?;
    let guardian = executable("bash").ok_or_else(|| {
        error(
            "CODE_LANGUAGE_UNAVAILABLE",
            "프로세스 수명 guardian Bash가 필요합니다",
        )
    })?;
    let (program_target, program_hash) = crate::workers::executable(&program)?;
    let (guardian_target, guardian_hash) = crate::workers::executable(&guardian)?;
    let digest = store::digest(
        json!([
            source,
            input.language,
            input.workspace_id,
            input.expected_revision,
            input.timeout_ms,
            program_hash,
            guardian_hash
        ])
        .to_string()
        .as_bytes(),
    );
    let id = store::id();
    let state = json!({"id":id,"status":"preview","objectId":input.object_id,"source":source,"language":input.language,"workspaceId":input.workspace_id,"sourceRevision":input.expected_revision,"digest":digest,"timeoutMs":input.timeout_ms,"createdAt":store::now(),"stdout":"","stderr":"","truncated":false,"private":true,"interpreter":{"invocationPath":program,"canonicalTarget":program_target,"sha256":program_hash},"guardianSha256":guardian_hash,"processSandbox":false});
    let mut all = runs().lock().unwrap();
    all.retain(|_, run| {
        run.host.upgrade().is_some() && run.created.elapsed() < Duration::from_secs(600)
    });
    if all.len() >= 256 || all.values().filter(|run| run.owner == user).count() >= 16 {
        return Err(error(
            "CODE_RUN_LIMIT",
            "개인 실행 기록 제한에 도달했습니다.10분 후 만료됩니다",
        ));
    }
    all.insert(
        id,
        Arc::new(Run {
            host: Arc::downgrade(&app.runtime),
            canvas,
            owner: user,
            object: input.object_id,
            source: source.into(),
            language: input.language,
            revision: input.expected_revision,
            workspace: input.workspace_id,
            directory,
            program,
            program_target,
            program_hash,
            guardian,
            guardian_target,
            guardian_hash,
            digest,
            timeout_ms: input.timeout_ms,
            created: Instant::now(),
            cancel: AtomicBool::new(false),
            state: Mutex::new(state.clone()),
        }),
    );
    Ok(Json(json!({"run":state})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    confirm: bool,
    expected_revision: String,
    digest: String,
}
async fn start(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(input): Input<Start>,
) -> ApiResult<Json<Value>> {
    let run = get_run(&app, &h, &canvas, &id, true)?;
    access(&app, &h, &canvas, true)?;
    if !input.confirm || input.digest != run.digest {
        return Err(error(
            "CODE_CONFIRM_REQUIRED",
            "고정한 소스·언어·출력 공개 경계를 검토하고 명시적으로 확인하세요",
        ));
    }
    let current = crate::device::authorize(&app, &h, &canvas).await?.document;
    if input.expected_revision != run.revision
        || current["revision"] != run.revision
        || app.runtime.workspace(&canvas, &run.workspace)? != run.directory
    {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "소스 또는 연결 작업 공간이 바뀌었습니다. 새 실행 검토를 만드세요",
        ));
    }
    let registry = runs().lock().unwrap();
    let active: Vec<_> = registry
        .values()
        .filter(|item| {
            item.host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
                && item.state.lock().unwrap()["status"] == "running"
        })
        .collect();
    if active.len() >= 4 || active.iter().filter(|item| item.owner == run.owner).count() >= 2 {
        return Err(ApiError::conflict(
            "CODE_RUN_LIMIT",
            "동시 실행은 host4개·사용자2개로 제한합니다",
        ));
    }
    let mut state = run.state.lock().unwrap();
    if state["status"] != "preview" {
        return Err(ApiError::conflict(
            "CODE_ALREADY_STARTED",
            "한 검토는 한 번만 실행합니다. 재실행은 새 검토가 필요합니다",
        ));
    }
    state["status"] = json!("running");
    state["startedAt"] = json!(store::now());
    drop(state);
    drop(registry);
    let worker = run.clone();
    thread::spawn(move || execute(app, h, worker));
    Ok(Json(json!({"run":snapshot(&run)})))
}
#[derive(Default)]
struct Output {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    truncated: bool,
}
fn read_output(
    mut reader: impl Read + Send + 'static,
    output: Arc<Mutex<Output>>,
    stderr: bool,
) -> std::sync::mpsc::Receiver<()> {
    let (done, completion) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut bytes = [0; 4096];
        while let Ok(n) = reader.read(&mut bytes) {
            if n == 0 {
                break;
            }
            let mut value = output.lock().unwrap();
            let remaining = OUTPUT_BYTES.saturating_sub(value.stdout.len() + value.stderr.len());
            let count = n.min(remaining);
            if stderr {
                value.stderr.extend_from_slice(&bytes[..count]);
            } else {
                value.stdout.extend_from_slice(&bytes[..count]);
            }
            if count < n {
                value.truncated = true;
            }
        }
        let _ = done.send(());
    });
    completion
}
struct OwnedChild {
    child: Child,
    group: u32,
}
impl Drop for OwnedChild {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(self.group as i32),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
fn execute(app: App, headers: HeaderMap, run: Arc<Run>) {
    let started = Instant::now();
    let output = Arc::new(Mutex::new(Output::default()));
    let mut drains = Vec::new();
    let result = (|| -> ApiResult<(String, Option<i32>)> {
        access(&app, &headers, &run.canvas, true)?;
        let program = run.program.clone();
        if crate::workers::executable(&program)?
            != (run.program_target.clone(), run.program_hash.clone())
            || crate::workers::executable(&run.guardian)?
                != (run.guardian_target.clone(), run.guardian_hash.clone())
        {
            return Err(error(
                "CODE_EXECUTABLE_CHANGED",
                "검토한 실행 파일이 바뀌었습니다. 새 실행 검토가 필요합니다",
            ));
        }
        let directory = app.runtime.workspace(&run.canvas, &run.workspace)?;
        if directory != run.directory {
            return Err(ApiError::conflict(
                "REVISION_CONFLICT",
                "실행 전에 작업 공간 연결이 바뀌었습니다",
            ));
        }
        let temp =
            crate::device::private_tempdir("wa-code-private-").map_err(|_| ApiError::internal())?;
        let filename = temp.path().join("source");
        std::fs::write(&filename, &run.source).map_err(|_| ApiError::internal())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&filename, std::fs::Permissions::from_mode(0o600))
                .map_err(|_| ApiError::internal())?;
        }
        let guardian = run.guardian.clone();
        let mut command = Command::new(guardian);
        command
            .args(["--noprofile", "--norc", "-c", GUARDIAN, "--"])
            .arg(temp.path())
            .arg(format!(
                "{}.{:03}",
                run.timeout_ms / 1000,
                run.timeout_ms % 1000
            ))
            .arg(program);
        match run.language.as_str() {
            "python" => {
                command.args(["-I", "-u"]);
            }
            "bash" => {
                command.args(["--noprofile", "--norc"]);
            }
            _ => {
                command.arg("--no-addons");
            }
        }
        command
            .arg(filename)
            .current_dir(directory)
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", temp.path())
            .env("TMPDIR", temp.path())
            .env("LANG", "C.UTF-8")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let child = command.spawn().map_err(|_| {
            error(
                "CODE_SPAWN_FAILED",
                "코드 실행 프로세스를 시작할 수 없습니다",
            )
        })?;
        let group = child.id();
        let mut owned = OwnedChild { child, group };
        drains.push(read_output(
            owned.child.stdout.take().unwrap(),
            output.clone(),
            false,
        ));
        drains.push(read_output(
            owned.child.stderr.take().unwrap(),
            output.clone(),
            true,
        ));
        loop {
            if run.cancel.load(Ordering::SeqCst) {
                return Ok(("cancelled".into(), None));
            }
            if access(&app, &headers, &run.canvas, true).is_err() {
                return Ok(("revoked".into(), None));
            }
            if output.lock().unwrap().truncated {
                return Ok(("output_limit".into(), None));
            }
            if started.elapsed() >= Duration::from_millis(run.timeout_ms) {
                return Ok(("timed_out".into(), None));
            }
            if let Some(status) = owned.child.try_wait().map_err(|_| ApiError::internal())? {
                return Ok((
                    if status.success() {
                        "succeeded"
                    } else {
                        "failed"
                    }
                    .into(),
                    status.code(),
                ));
            }
            thread::sleep(Duration::from_millis(25));
        }
    })();
    // OwnedChild drops before returning: kill the whole owned process group, including background children.
    for drain in drains {
        let _ = drain.recv_timeout(Duration::from_millis(500));
    }
    let captured = output.lock().unwrap();
    let mut state = run.state.lock().unwrap();
    match result {
        Ok((status, code)) => {
            state["status"] = json!(status);
            state["exitCode"] = json!(code);
        }
        Err(error) => {
            state["status"] = json!("failed");
            state["code"] = json!(error.code);
            state["message"] = json!(error.message);
        }
    }
    if captured.truncated {
        state["status"] = json!("output_limit");
    }
    state["stdout"] = json!(String::from_utf8_lossy(&captured.stdout));
    state["stderr"] = json!(String::from_utf8_lossy(&captured.stderr));
    state["truncated"] = json!(captured.truncated);
    state["finishedAt"] = json!(store::now());
    state["durationMs"] = json!(started.elapsed().as_millis());
}
async fn show(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        json!({"run":snapshot(get_run(&app,&h,&canvas,&id,true)?.as_ref())}),
    ))
}
async fn cancel(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let run = get_run(&app, &h, &canvas, &id, false)?;
    run.cancel.store(true, Ordering::SeqCst);
    let mut state = run.state.lock().unwrap();
    if state["status"] == "preview" {
        state["status"] = json!("cancelled");
    }
    drop(state);
    Ok(Json(json!({"run":snapshot(&run)})))
}
async fn release(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let run = get_run(&app, &h, &canvas, &id, false)?;
    run.cancel.store(true, Ordering::SeqCst);
    runs().lock().unwrap().remove(&id);
    Ok(Json(json!({"ok":true,"released":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Share {
    confirm: bool,
    expected_revision: String,
    idempotency_key: String,
}
async fn share(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(input): Input<Share>,
) -> ApiResult<Json<Value>> {
    let run = get_run(&app, &h, &canvas, &id, true)?;
    let user = access(&app, &h, &canvas, true)?;
    let state = snapshot(&run);
    if !input.confirm || matches!(state["status"].as_str(), Some("preview" | "running")) {
        return Err(error(
            "CODE_PUBLISH_CONFIRM",
            "완료한 개인 결과의 원문을 확인하고 공유 고정을 승인하세요",
        ));
    }
    let object_id = format!("code-result-{id}");
    let payload = json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":input.idempotency_key,"expectedRevision":input.expected_revision,"operations":[{"type":"create","object":{"id":object_id,"kind":"json","title":"고정 코드 실행 결과","text":serde_json::to_string_pretty(&json!({"source":run.source,"language":run.language,"stdout":state["stdout"],"stderr":state["stderr"],"status":state["status"],"exitCode":state["exitCode"]})).map_err(|_|ApiError::internal())?,"x":80,"y":80,"width":480,"height":300,"data":{"codeExecution":{"namespace":"workanything.code-execution.v1","sourceObjectId":run.object,"sourceRevision":run.revision,"digest":run.digest,"language":run.language,"status":state["status"],"exitCode":state["exitCode"],"finishedAt":state["finishedAt"],"actorId":user}}}}]});
    let result = crate::device::command(&app, &h, &canvas, &payload).await?;
    Ok(Json(json!({"objectId":object_id,"result":result})))
}

/// Read the already pinned, owner-private review. Does not execute source.
pub(crate) fn extension_review(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    id: &str,
) -> ApiResult<Value> {
    let run = get_run(app, h, canvas, id, true)?;
    let state = snapshot(&run);
    if state["status"] != "preview" {
        return Err(error(
            "CODE_ALREADY_STARTED",
            "새 코드 실행 검토를 먼저 만드세요",
        ));
    }
    Ok(state)
}

pub(crate) async fn extension_run(
    app: &App,
    h: &HeaderMap,
    canvas: &str,
    id: &str,
) -> ApiResult<Value> {
    let review = extension_review(app, h, canvas, id)?;
    let owned = get_run(app, h, canvas, id, true)?;
    struct Lease(Arc<Run>);
    impl Drop for Lease {
        fn drop(&mut self) {
            self.0.cancel.store(true, Ordering::SeqCst);
        }
    }
    let _lease = Lease(owned.clone());
    let _ = start(
        State(app.clone()),
        h.clone(),
        Path((canvas.into(), id.into())),
        Input(Start {
            confirm: true,
            expected_revision: review["sourceRevision"].as_str().unwrap_or("").into(),
            digest: review["digest"].as_str().unwrap_or("").into(),
        }),
    )
    .await?;
    loop {
        let state = snapshot(&owned);
        if !matches!(
            state["status"].as_str(),
            Some("running" | "queued" | "preview")
        ) {
            return Ok(state);
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}
