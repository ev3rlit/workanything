//! User-device media worker. Program paths, environment and model files stay local.
use crate::api::{Api, Failure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use clap::Subcommand;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const MAX_BYTES: u64 = 8 * 1024 * 1024;
#[derive(Subcommand)]
pub enum MediaAction {
    /// 개인 capability만 서버에 등록합니다. 실행 파일·환경·모델 경로는 전송하지 않습니다.
    Register {
        #[arg(long)]
        profile: PathBuf,
    },
    Providers,
    RemoveProvider {
        id: String,
    },
    Create {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        provider: String,
        #[arg(long,value_parser=["remove-background","vectorize","generate"])]
        operation: String,
        #[arg(long)]
        source_object: Option<String>,
        #[arg(long)]
        prompt: Option<String>,
        #[arg(long, default_value_t = 512)]
        max_dimension: u32,
        #[arg(long,default_value="color",value_parser=["color","binary"])]
        color_mode: String,
    },
    Jobs,
    Show {
        id: String,
    },
    Stop {
        id: String,
    },
    /// 한 작업만 실행합니다. 프로세스는 이 장치에서만 시작합니다.
    Worker {
        #[arg(long)]
        profile: PathBuf,
        #[arg(long)]
        allow_provider_cost: bool,
        #[arg(long)]
        job: Option<String>,
    },
    /// 사용자의 외부 생성 도구가 실제 만든 파일을 개인 작업에 제출합니다.
    Result {
        id: String,
        #[arg(long)]
        input: PathBuf,
        #[arg(long,value_parser=["image/png","image/jpeg","image/webp","image/svg+xml"])]
        mime: String,
        #[arg(long)]
        engine: String,
    },
    Download {
        id: String,
        #[arg(long)]
        output: PathBuf,
    },
    Apply {
        id: String,
        #[arg(long)]
        expected_revision: String,
        #[arg(long)]
        idempotency_key: String,
        #[arg(long, required = true)]
        confirm: bool,
    },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FilePin {
    path: PathBuf,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    id: String,
    label: String,
    kind: String,
    operations: Vec<String>,
    engine: String,
    device: String,
    usage_cost: String,
    #[serde(default)]
    command: Option<PathBuf>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    #[serde(default)]
    files: Vec<FilePin>,
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn bounded(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let metadata =
        fs::symlink_metadata(path).map_err(|_| Failure::local("개인 파일을 읽지 못했습니다"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > limit {
        return Err(Failure::input("일반 파일 형식·크기 제한을 확인하세요"));
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|_| Failure::local("개인 파일 읽기 실패"))?;
    if bytes.len() as u64 > limit {
        return Err(Failure::input("개인 파일 크기 제한 초과"));
    }
    Ok(bytes)
}
fn profile(path: &Path) -> Result<(Profile, String)> {
    let bytes = bounded(path, 65536)?;
    let profile: Profile = serde_json::from_slice(&bytes)
        .map_err(|_| Failure::input("개인 미디어 profile 형식 오류"))?;
    if profile.args.len() > 32
        || profile.env.len() > 32
        || profile.files.len() > 16
        || profile
            .env
            .keys()
            .any(|key| key.starts_with("WA_") || key.is_empty() || key.contains('='))
    {
        return Err(Failure::input("개인 도구 설정 제한을 확인하세요"));
    }
    Ok((profile, digest(&bytes)))
}
fn metadata(profile: &Profile, digest: &str) -> Value {
    json!({"id":profile.id,"label":profile.label,"kind":profile.kind,"operations":profile.operations,"engine":profile.engine,"device":profile.device,"usageCost":profile.usage_cost,"configDigest":digest})
}
fn request(api: &Api, method: Method, parts: &[&str], body: Option<&Value>) -> Result<Value> {
    let mut path = vec!["api", "media"];
    path.extend_from_slice(parts);
    api.request(method, &path, body, true)
}
pub fn run(api: &Api, action: MediaAction) -> Result<Value> {
    match action {
        MediaAction::Register { profile: path } => {
            let (p, d) = profile(&path)?;
            request(api, Method::POST, &["providers"], Some(&metadata(&p, &d)))
        }
        MediaAction::Providers => request(api, Method::GET, &["providers"], None),
        MediaAction::RemoveProvider { id } => {
            request(api, Method::DELETE, &["providers", &id], None)
        }
        MediaAction::Create {
            canvas,
            provider,
            operation,
            source_object,
            prompt,
            max_dimension,
            color_mode,
        } => request(
            api,
            Method::POST,
            &["jobs"],
            Some(
                &json!({"canvasId":canvas,"providerId":provider,"operation":operation,"sourceObjectId":source_object,"prompt":prompt.unwrap_or_default(),"options":{"maxDimension":max_dimension,"colorMode":color_mode}}),
            ),
        ),
        MediaAction::Jobs => request(api, Method::GET, &["jobs"], None),
        MediaAction::Show { id } => request(api, Method::GET, &["jobs", &id], None),
        MediaAction::Stop { id } => request(api, Method::POST, &["jobs", &id, "stop"], None),
        MediaAction::Worker {
            profile: path,
            allow_provider_cost,
            job,
        } => worker(api, &path, allow_provider_cost, job),
        MediaAction::Result {
            id,
            input,
            mime,
            engine,
        } => {
            let bytes = bounded(&input, MAX_BYTES)?;
            request(
                api,
                Method::POST,
                &["jobs", &id, "result"],
                Some(&json!({"bytesBase64":STANDARD.encode(bytes),"mime":mime,"engine":engine})),
            )
        }
        MediaAction::Download { id, output } => {
            let (bytes, _) = api.binary(&["api", "media", "jobs", &id, "file"], MAX_BYTES)?;
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&output).map_err(|_| {
                Failure::local("출력 파일 생성 실패. 기존 파일은 덮어쓰지 않습니다")
            })?;
            file.write_all(&bytes)
                .map_err(|_| Failure::local("출력 저장 실패"))?;
            Ok(json!({"output":output,"bytes":bytes.len(),"sha256":digest(&bytes)}))
        }
        MediaAction::Apply {
            id,
            expected_revision,
            idempotency_key,
            confirm,
        } => request(
            api,
            Method::POST,
            &["jobs", &id, "apply"],
            Some(
                &json!({"expectedRevision":expected_revision,"idempotencyKey":idempotency_key,"confirm":confirm}),
            ),
        ),
    }
}

#[cfg(unix)]
struct Group(i32);
#[cfg(unix)]
impl Drop for Group {
    fn drop(&mut self) {
        crate::process_guard::remove(self.0);
        let _ = nix::sys::signal::killpg(
            nix::unistd::Pid::from_raw(self.0),
            nix::sys::signal::Signal::SIGKILL,
        );
    }
}
fn worker(
    api: &Api,
    path: &Path,
    allow_provider_cost: bool,
    job_id: Option<String>,
) -> Result<Value> {
    let (p, d) = profile(path)?;
    if p.kind != "worker" || p.command.is_none() {
        return Err(Failure::input("이 profile은 로컬 실행 도구가 아닙니다"));
    }
    if p.usage_cost == "provider-defined" && !allow_provider_cost {
        return Err(Failure::input(
            "외부 도구 비용을 확인한 뒤 --allow-provider-cost를 명시하세요",
        ));
    }
    for pin in &p.files {
        if digest(&bounded(&pin.path, 64 * 1024 * 1024)?) != pin.sha256 {
            return Err(Failure::input("도구·모델 파일이 등록 이후 변경되었습니다"));
        }
    }
    let registry = request(api, Method::GET, &["providers"], None)?;
    if !registry["providers"].as_array().is_some_and(|items| {
        items
            .iter()
            .any(|item| item["id"] == p.id && item["configDigest"] == d)
    }) {
        return Err(Failure::input("현재 개인 profile을 먼저 등록하세요"));
    }
    let claim = request(
        api,
        Method::POST,
        &["claim"],
        Some(&json!({"providerId":p.id,"jobId":job_id})),
    )?;
    if claim["job"].is_null() {
        return Ok(json!({"processed":false,"reason":"no-queued-job"}));
    }
    let job = &claim["job"];
    let id = job["id"]
        .as_str()
        .ok_or_else(|| Failure::input("작업 계약 오류"))?;
    let lease = claim["lease"]
        .as_str()
        .ok_or_else(|| Failure::input("작업 lease 오류"))?;
    let process_result = execute(api, &p, job);
    let body = match process_result {
        Ok((bytes, mime, engine)) => {
            json!({"lease":lease,"bytesBase64":STANDARD.encode(bytes),"mime":mime,"engine":engine})
        }
        Err(_) => {
            let _ = request(
                api,
                Method::POST,
                &["jobs", id, "result"],
                Some(&json!({"lease":lease,"error":true})),
            );
            return Err(Failure::local("선택한 미디어 도구가 없거나 실패·중단되었습니다. 개인 작업 상태를 확인하세요. 수동 편집은 계속 사용할 수 있습니다"));
        }
    };
    let mut submitted = request(api, Method::POST, &["jobs", id, "result"], Some(&body));
    for _ in 0..4 {
        if !submitted
            .as_ref()
            .is_err_and(|error| error.code == "MEDIA_BUSY")
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
        submitted = request(api, Method::POST, &["jobs", id, "result"], Some(&body));
    }
    if submitted.is_err() {
        let _ = request(
            api,
            Method::POST,
            &["jobs", id, "result"],
            Some(&json!({"lease":lease,"error":true})),
        );
    }
    submitted
}
fn execute(api: &Api, p: &Profile, job: &Value) -> Result<(Vec<u8>, String, String)> {
    let temp = tempfile::Builder::new()
        .prefix("wa-media-")
        .tempdir()
        .map_err(|_| Failure::local("개인 임시 폴더 생성 실패"))?;
    let input = temp.path().join("input");
    let output = temp.path().join("output");
    if let Some(id) = job["input"]["source"]["assetId"].as_str() {
        let (bytes, _) = api.binary(&["api", "assets", id], MAX_BYTES)?;
        if Some(digest(&bytes).as_str()) != job["input"]["source"]["sha256"].as_str() {
            return Err(Failure::input("원본 첨부 해시가 변경되었습니다"));
        }
        fs::write(&input, bytes).map_err(|_| Failure::local("입력 파일 저장 실패"))?;
    }
    let request_json = json!({"protocolVersion":1,"operation":job["operation"],"inputPath":input,"outputPath":output,"prompt":job["input"]["prompt"],"options":job["input"]["options"]});
    let stdout = fs::File::create(temp.path().join("stdout"))
        .map_err(|_| Failure::local("도구 응답 파일 생성 실패"))?;
    if !crate::process_guard::verify_program(p.command.as_ref().unwrap()) {
        return Err(Failure::local("승인한 미디어 실행 파일이 변경되었습니다"));
    }
    let mut command = Command::new(p.command.as_ref().unwrap());
    command
        .args(&p.args)
        .current_dir(temp.path())
        .stdin(Stdio::piped())
        .stdout(stdout)
        .stderr(Stdio::null());
    // Existing native tool account variables remain available; WorkAnything auth never is.
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("WA_") {
            command.env_remove(name);
        }
    }
    command.envs(&p.env);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut lifetime = crate::process_guard::lock();
    if lifetime.closed {
        return Err(Failure::local("기기 실행 연결이 종료되었습니다"));
    }
    let mut child = command
        .spawn()
        .map_err(|_| Failure::local("선택 도구 실행 실패"))?;
    lifetime.groups.insert(child.id() as i32);
    drop(lifetime);
    #[cfg(unix)]
    let _group = Group(child.id() as i32);
    child
        .stdin
        .take()
        .unwrap()
        .write_all(request_json.to_string().as_bytes())
        .map_err(|_| Failure::local("도구 입력 실패"))?;
    let started = Instant::now();
    let mut checked = Instant::now();
    loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|_| Failure::local("도구 대기 실패"))?
        {
            if !status.success() {
                return Err(Failure::local("선택 도구 실패"));
            }
            break;
        }
        if started.elapsed() > Duration::from_secs(90)
            || fs::metadata(temp.path().join("stdout")).is_ok_and(|m| m.len() > 65536)
            || fs::metadata(&output).is_ok_and(|m| m.len() > MAX_BYTES)
        {
            let _ = child.kill();
            return Err(Failure::local("도구 실행 시간·출력 제한 초과"));
        }
        if checked.elapsed() > Duration::from_millis(500) {
            let current = request(
                api,
                Method::GET,
                &["jobs", job["id"].as_str().unwrap()],
                None,
            )?;
            if current["job"]["status"] != "running" {
                let _ = child.kill();
                return Err(Failure::local("작업 중단"));
            }
            checked = Instant::now();
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let metadata: Value = serde_json::from_slice(&bounded(&temp.path().join("stdout"), 65536)?)
        .map_err(|_| Failure::input("도구 응답 형식 오류"))?;
    let mime = metadata["mime"]
        .as_str()
        .ok_or_else(|| Failure::input("결과 MIME 누락"))?
        .to_string();
    let engine = metadata["engine"]
        .as_str()
        .ok_or_else(|| Failure::input("결과 도구 정보 누락"))?
        .to_string();
    Ok((bounded(&output, MAX_BYTES)?, mime, engine))
}
