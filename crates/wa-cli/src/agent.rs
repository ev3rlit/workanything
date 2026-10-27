use crate::{
    api::{Api, Failure, Result},
    config,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use clap::Subcommand;
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub label: String,
    pub model: String,
    /// local-http/remote-http (chat completions) or stdio (an explicitly trusted local process).
    pub transport: String,
    #[serde(default)]
    pub endpoint: Option<String>,
    /// Name only. The actual API key is read at execution and never saved in the document/server.
    #[serde(default)]
    pub key_env: Option<String>,
    #[serde(default)]
    pub command: Option<PathBuf>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub response_path: Option<String>,
    #[serde(default)]
    pub allow_process: bool,
    #[serde(default)]
    pub vision: bool,
    #[serde(default)]
    pub reasoning: bool,
    #[serde(default)]
    pub structured_json: bool,
    #[serde(default = "timeout")]
    pub timeout_seconds: u64,
    #[serde(default = "max_tokens")]
    pub max_tokens: u32,
    #[serde(default)]
    pub input_rate: Option<f64>,
    #[serde(default)]
    pub output_rate: Option<f64>,
    #[serde(default)]
    pub extension_entry: Option<PathBuf>,
    #[serde(default)]
    pub extension_hash: Option<String>,
    #[serde(default)]
    pub source: Option<Value>,
}
fn timeout() -> u64 {
    120
}
fn max_tokens() -> u32 {
    2048
}
pub fn digest(value: &[u8]) -> String {
    format!("{:x}", Sha256::digest(value))
}
impl Profile {
    pub fn validate(&mut self, allow: bool) -> Result<()> {
        if self.id.is_empty()
            || self.id.len() > 128
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
            || self.label.is_empty()
            || self.label.len() > 120
            || self.model.is_empty()
            || self.model.len() > 200
            || !(1..=600).contains(&self.timeout_seconds)
            || !(16..=32768).contains(&self.max_tokens)
        {
            return Err(Failure::input(
                "어댑터 식별자·모델·시간·출력 한도를 확인하세요",
            ));
        }
        if self.key_env.as_ref().is_some_and(|v| {
            v.is_empty()
                || v.starts_with("WA_")
                || !v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        }) {
            return Err(Failure::input(
                "모델 keyEnv는 WA_ 이름이 아닌 환경변수 이름이어야 합니다",
            ));
        }
        if self.transport == "stdio" {
            if !allow {
                return Err(Failure::input("로컬 프로세스 어댑터는 --allow-process를 명시해야 합니다. 이 호스트에서 사용자 권한으로 실행됩니다"));
            }
            let command = self
                .command
                .as_ref()
                .ok_or_else(|| Failure::input("실행할 command의 절대 경로가 필요합니다"))?;
            if !command.is_absolute() {
                return Err(Failure::input("command는 장치의 절대 경로여야 합니다"));
            }
            // Preserve the approved invocation path: Python venv launchers select
            // their environment from it even when they symlink to one interpreter.
            command
                .canonicalize()
                .map_err(|_| Failure::local("실행 파일을 찾을 수 없습니다"))?;
            if self.args.len() > 64 || self.args.iter().any(|a| a.len() > 4096) {
                return Err(Failure::input("어댑터 인자 한도 초과"));
            }
            self.allow_process = true;
        } else if self.transport == "external" {
            if self.endpoint.is_some() || self.command.is_some() || self.key_env.is_some() {
                return Err(Failure::input("external 경로의 모델·계정·실행은 외부 도구가 관리합니다. endpoint/command/keyEnv를 넣지 마세요"));
            }
        } else if matches!(self.transport.as_str(), "local-http" | "remote-http") {
            let url = Url::parse(
                self.endpoint
                    .as_deref()
                    .ok_or_else(|| Failure::input("endpoint가 필요합니다"))?,
            )
            .map_err(|_| Failure::input("endpoint URL 오류"))?;
            if !matches!(url.scheme(), "http" | "https")
                || url.host_str().is_none()
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(Failure::input(
                    "endpoint는 자격증명·query·fragment 없는 HTTP(S) URL이어야 합니다",
                ));
            }
            let local = url
                .host_str()
                .is_some_and(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]"));
            if self.transport == "local-http" && !local {
                return Err(Failure::input("local-http는 loopback endpoint만 사용합니다. 자체 원격 서버는 remote-http로 명시하세요"));
            }
            if !local && url.scheme() != "https" {
                return Err(Failure::input("원격 모델 endpoint에는 HTTPS가 필요합니다"));
            }
        } else {
            return Err(Failure::input(
                "transport는 local-http, remote-http, stdio입니다",
            ));
        }
        Ok(())
    }
    pub fn metadata(&self) -> Value {
        json!({"id":self.id,"label":self.label,"model":self.model,"transport":self.transport,"device":std::env::var("WA_DEVICE_LABEL").unwrap_or_else(|_|"개인 CLI worker".into()),"configDigest":digest(&serde_json::to_vec(self).unwrap()),"vision":self.vision,"reasoning":self.reasoning,"inputRate":self.input_rate,"outputRate":self.output_rate,"source":self.source})
    }
}
#[derive(Subcommand)]
pub enum AgentAction {
    /// 개인 초안용 UI JSONL을 실제 수신 순서대로 전달합니다. 문서를 자동 변경하지 않습니다.
    UiStream {
        #[arg(long)]
        adapter: String,
        #[arg(long)]
        run_id: String,
        /// {"prompt":"..."} UTF-8 JSON 파일. 비밀·경로를 출력하지 않습니다.
        #[arg(long)]
        input: PathBuf,
    },
    /// JSON profile을 이 장치0600 설정과 서버의 안전한 모델 목록에 등록합니다. 키 값은 저장하지 않습니다.
    AdapterRegister {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        allow_process: bool,
    },
    AdapterList,
    AdapterRemove {
        id: String,
    },
    /// 확장에 등록한 어댑터 template을 사용합니다. 실행/endpoint는 private profile에서 명시합니다.
    AdapterFromPlugin {
        #[arg(long)]
        package: String,
        #[arg(long)]
        version: String,
        #[arg(long)]
        template: String,
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        allow_process: bool,
    },
    SkillFromPlugin {
        #[arg(long)]
        package: String,
        #[arg(long)]
        version: String,
        #[arg(long)]
        template: String,
        #[arg(long)]
        project: Option<String>,
    },
    SkillPublish {
        #[arg(long)]
        name: String,
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        project: Option<String>,
    },
    Skills {
        #[arg(long)]
        project: Option<String>,
    },
    SkillRemove {
        id: String,
    },
    /// 앱과 같은 개인 작업을 큐에 넣습니다. --input JSON에서 명시한 문맥만 전달합니다.
    /// 외부 도구가 자기 모델로 생성한 변경안을 같은 앱 diff·부분 적용 경로에 제출합니다.
    Propose {
        #[arg(long)]
        input: PathBuf,
    },
    Create {
        #[arg(long)]
        input: PathBuf,
    },
    List {
        #[arg(long)]
        canvas: Option<String>,
    },
    Show {
        id: String,
    },
    Stop {
        id: String,
    },
    Preview {
        id: String,
        #[arg(long, value_delimiter = ',')]
        groups: Vec<String>,
    },
    /// preview 결과를 검토한 뒤 groups/revision/hash/key/confirm을 담은 JSON으로 적용합니다.
    Apply {
        id: String,
        #[arg(long)]
        input: PathBuf,
    },
    /// 이 장치에서 선택한 모델만 실행합니다. 장애·한도·중지 시 자동 모델 변경·재시도하지 않습니다.
    Worker {
        #[arg(long)]
        adapter: String,
        #[arg(long)]
        once: bool,
        #[arg(long)]
        run: Option<String>,
        #[arg(long,default_value_t=300,value_parser=clap::value_parser!(u64).range(1..=86400))]
        idle_seconds: u64,
    },
    /// 입력 코드·디자인을 파일 경로 없이 논리 이름·내용으로 추가한 작업 JSON을 만듭니다.
    ContextFile {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        name: Option<String>,
    },
}
fn read(path: &Path, max: usize) -> Result<Vec<u8>> {
    let bytes = fs::read(path).map_err(|_| Failure::local("입력 파일을 읽을 수 없습니다"))?;
    if bytes.len() > max {
        return Err(Failure::input("입력 파일 크기 한도 초과"));
    }
    Ok(bytes)
}
fn json_file(path: &Path) -> Result<Value> {
    serde_json::from_slice(&read(path, 12 * 1024 * 1024)?)
        .map_err(|_| Failure::input("입력 JSON 형식 오류"))
}
fn register(
    api: &Api,
    path: &Path,
    config: &mut config::Config,
    mut profile: Profile,
    allow: bool,
) -> Result<Value> {
    profile.validate(allow)?;
    let result = api.request(
        Method::POST,
        &["api", "agents", "adapters"],
        Some(&profile.metadata()),
        true,
    )?;
    config
        .adapters
        .insert(config::key(&api.server, "agent", &profile.id), profile);
    config::save(path, config)?;
    Ok(
        json!({"adapter":result["adapter"],"privateConfig":true,"appAiFee":0,"automaticFallback":false}),
    )
}
pub fn run(
    api: &Api,
    action: AgentAction,
    path: &Path,
    config: &mut config::Config,
) -> Result<Value> {
    match action {
        AgentAction::UiStream {
            adapter,
            run_id,
            input,
        } => {
            let profile = config
                .adapters
                .get(&config::key(&api.server, "agent", &adapter))
                .cloned()
                .ok_or_else(|| Failure::input("이 장치에서 먼저 모델 프로필을 연결하세요"))?;
            let request = json_file(&input)?;
            let output_format = crate::progressive_stream::output_format(&request)?;
            let prompt = request["prompt"]
                .as_str()
                .map(str::to_owned)
                .filter(|s| !s.trim().is_empty() && s.len() <= 20000)
                .ok_or_else(|| Failure::input("UI 생성 요청은 1~20000 byte여야 합니다"))?;
            crate::progressive_stream::run(profile, &run_id, &prompt, output_format)
        }
        AgentAction::AdapterRegister {
            input,
            allow_process,
        } => {
            let profile: Profile = serde_json::from_value(json_file(&input)?)
                .map_err(|_| Failure::input("profile 형식 오류"))?;
            register(api, path, config, profile, allow_process)
        }
        AgentAction::AdapterFromPlugin {
            package,
            version,
            template,
            input,
            allow_process,
        } => {
            let packages = api.request(Method::GET, &["api", "plugins"], None, true)?;
            let entries = packages["plugins"]
                .as_array()
                .ok_or_else(|| Failure::input("확장 목록 형식 오류"))?;
            let p = entries
                .iter()
                .find(|p| {
                    p["id"] == package
                        && p["packageVersion"] == version
                        && p["installed"] == true
                        && p["enabled"] == true
                })
                .ok_or_else(|| Failure::input("활성 확장 버전을 찾을 수 없습니다"))?;
            let t = p["agentAdapters"]
                .as_array()
                .and_then(|a| a.iter().find(|t| t["id"] == template))
                .ok_or_else(|| Failure::input("확장 어댑터 template이 없습니다"))?;
            let mut profile: Profile = serde_json::from_value(json_file(&input)?)
                .map_err(|_| Failure::input("private profile 형식 오류"))?;
            if t["transport"] != profile.transport {
                return Err(Failure::input("template과 profile transport가 다릅니다"));
            }
            if let Some(entry) = t["entry"].as_str() {
                if profile.transport != "stdio" || !allow_process {
                    return Err(Failure::input(
                        "패키지 실행 자산은 stdio profile과 --allow-process가 필요합니다",
                    ));
                }
                let manifest = api.request(
                    Method::GET,
                    &["api", "plugins", &package, "versions", &version, "export"],
                    None,
                    true,
                )?;
                let bytes = package_asset(&manifest, entry)?;
                let directory = path
                    .parent()
                    .unwrap_or(Path::new("."))
                    .join("agent-packages")
                    .join(digest(format!("{package}@{version}").as_bytes()));
                fs::create_dir_all(&directory)
                    .map_err(|_| Failure::local("개인 어댑터 폴더 생성 실패"))?;
                if fs::symlink_metadata(&directory)
                    .map_err(|_| Failure::local("어댑터 폴더 검사 실패"))?
                    .file_type()
                    .is_symlink()
                {
                    return Err(Failure::local("어댑터 폴더는 심볼릭 링크일 수 없습니다"));
                }
                let filename = Path::new(entry)
                    .file_name()
                    .ok_or_else(|| Failure::input("자산 파일 이름 오류"))?;
                let target = directory.join(filename);
                if target.exists() {
                    let meta = fs::symlink_metadata(&target)
                        .map_err(|_| Failure::local("어댑터 파일 검사 실패"))?;
                    if meta.file_type().is_symlink()
                        || !meta.is_file()
                        || read(&target, 65536)? != bytes
                    {
                        return Err(Failure::local(
                            "기존 어댑터 파일이 다릅니다. 덮어쓰지 않았습니다",
                        ));
                    }
                } else {
                    use std::io::Write;
                    let mut options = fs::OpenOptions::new();
                    options.write(true).create_new(true);
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::OpenOptionsExt;
                        options.mode(0o600);
                    }
                    let mut file = options
                        .open(&target)
                        .map_err(|_| Failure::local("개인 어댑터 파일 생성 실패"))?;
                    file.write_all(&bytes)
                        .and_then(|()| file.sync_all())
                        .map_err(|_| Failure::local("개인 어댑터 파일 저장 실패"))?;
                }
                let resolved = target
                    .canonicalize()
                    .map_err(|_| Failure::local("개인 어댑터 파일 경로 확인 실패"))?;
                if !profile.args.iter().any(|a| a == "{extensionEntry}") {
                    return Err(Failure::input(
                        "패키지 실행 profile.args에 {extensionEntry} 인자가 필요합니다",
                    ));
                }
                profile.extension_entry = Some(resolved.clone());
                profile.extension_hash = Some(digest(&bytes));
                profile.args = profile
                    .args
                    .iter()
                    .map(|a| {
                        if a == "{extensionEntry}" {
                            resolved.to_string_lossy().into_owned()
                        } else {
                            a.clone()
                        }
                    })
                    .collect();
            }
            profile.source = Some(
                json!({"packageId":package,"packageVersion":version,"template":template,"sha256":digest(t.to_string().as_bytes())}),
            );
            register(api, path, config, profile, allow_process)
        }
        AgentAction::AdapterList => {
            api.request(Method::GET, &["api", "agents", "adapters"], None, true)
        }
        AgentAction::AdapterRemove { id } => {
            let result = api.request(
                Method::DELETE,
                &["api", "agents", "adapters", &id],
                None,
                true,
            )?;
            config
                .adapters
                .remove(&config::key(&api.server, "agent", &id));
            config::save(path, config)?;
            Ok(result)
        }
        AgentAction::SkillFromPlugin {
            package,
            version,
            template,
            project,
        } => {
            let manifest = api.request(
                Method::GET,
                &["api", "plugins", &package, "versions", &version, "export"],
                None,
                true,
            )?;
            let entry = manifest["skills"]
                .as_array()
                .and_then(|a| a.iter().find(|t| t["id"] == template))
                .ok_or_else(|| Failure::input("패키지 skill template이 없습니다"))?;
            let body = String::from_utf8(package_asset(
                &manifest,
                entry["entry"]
                    .as_str()
                    .ok_or_else(|| Failure::input("skill entry 누락"))?,
            )?)
            .map_err(|_| Failure::input("skill은 UTF-8이어야 합니다"))?;
            api.request(Method::POST,&["api","agents","skills"],Some(&json!({"name":entry["title"].as_str().unwrap_or(&template),"body":body,"projectId":project})),true)
        }
        AgentAction::SkillPublish {
            name,
            input,
            project,
        } => {
            let body = String::from_utf8(read(&input, 32768)?)
                .map_err(|_| Failure::input("skill은 UTF-8 텍스트여야 합니다"))?;
            api.request(
                Method::POST,
                &["api", "agents", "skills"],
                Some(&json!({"name":name,"body":body,"projectId":project})),
                true,
            )
        }
        AgentAction::Skills { project } => api.request_query(
            Method::GET,
            &["api", "agents", "skills"],
            None,
            true,
            &project.map(|p| vec![("projectId", p)]).unwrap_or_default(),
        ),
        AgentAction::SkillRemove { id } => api.request(
            Method::DELETE,
            &["api", "agents", "skills", &id],
            None,
            true,
        ),
        AgentAction::Propose { input } => {
            let mut value = json_file(&input)?;
            if value["proposal"].get("edits").is_some() {
                let canvas = value["request"]["canvasId"]
                    .as_str()
                    .ok_or_else(|| Failure::input("request.canvasId 누락"))?;
                let current = api.request(Method::GET, &["api", "canvases", canvas], None, true)?;
                if current["revision"] != value["expectedRevision"] {
                    return Err(Failure {
                        code: "REVISION_CONFLICT".into(),
                        message: "외부 모델이 읽은 문맥 후 문서가 변경되었습니다".into(),
                        exit: 4,
                        details: None,
                    });
                }
                let ids = value["request"]["ids"]
                    .as_array()
                    .ok_or_else(|| Failure::input("request.ids 누락"))?;
                let all: Vec<wa_core::Object> = serde_json::from_value(current["objects"].clone())
                    .map_err(|_| Failure::input("문맥 오브젝트 형식 오류"))?;
                let selected: Vec<String> = ids
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                let scope = wa_core::scoped_context(&all, &selected)
                    .map_err(|e| Failure::input(e.to_string()))?;
                value["proposal"] = normalize(&value["proposal"], &json!({"context":scope}))?;
            }
            api.request(
                Method::POST,
                &["api", "agents", "proposals"],
                Some(&value),
                true,
            )
        }
        AgentAction::Create { input } => api.request(
            Method::POST,
            &["api", "agents", "runs"],
            Some(&json_file(&input)?),
            true,
        ),
        AgentAction::List { canvas } => api.request_query(
            Method::GET,
            &["api", "agents", "runs"],
            None,
            true,
            &canvas.map(|p| vec![("canvasId", p)]).unwrap_or_default(),
        ),
        AgentAction::Show { id } => {
            api.request(Method::GET, &["api", "agents", "runs", &id], None, true)
        }
        AgentAction::Stop { id } => api.request(
            Method::POST,
            &["api", "agents", "runs", &id, "stop"],
            Some(&json!({})),
            true,
        ),
        AgentAction::Preview { id, groups } => api.request(
            Method::POST,
            &["api", "agents", "runs", &id, "preview"],
            Some(&json!({"groups":groups})),
            true,
        ),
        AgentAction::Apply { id, input } => api.request(
            Method::POST,
            &["api", "agents", "runs", &id, "apply"],
            Some(&json_file(&input)?),
            true,
        ),
        AgentAction::Worker {
            adapter,
            once,
            run,
            idle_seconds,
        } => {
            let profile = config
                .adapters
                .get(&config::key(&api.server, "agent", &adapter))
                .cloned()
                .ok_or_else(|| Failure::input("이 장치에서 먼저 어댑터를 등록하세요"))?;
            if profile.transport == "external" {
                return Err(Failure::input(
                    "이 모델은 외부 도구가 실행합니다. wa agent propose로 결과를 제출하세요",
                ));
            }
            crate::agent_worker::run(api, profile, once, run, idle_seconds)
        }
        AgentAction::ContextFile { input, name } => {
            let text = String::from_utf8(read(&input, 65536)?)
                .map_err(|_| Failure::input("파일은 UTF-8이어야 합니다"))?;
            let name = name
                .or_else(|| input.file_name().map(|p| p.to_string_lossy().into()))
                .ok_or_else(|| Failure::input("논리 이름이 필요합니다"))?;
            if name.contains(['/', '\\']) {
                return Err(Failure::input("논리 이름에 경로를 넣지 마세요"));
            }
            Ok(json!({"name":name,"text":text,"sha256":digest(&read(&input,65536)?)}))
        }
    }
}

fn package_asset(manifest: &Value, path: &str) -> Result<Vec<u8>> {
    let asset = manifest["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|a| a["path"] == path))
        .ok_or_else(|| Failure::input("패키지 자산이 없습니다"))?;
    let bytes = STANDARD
        .decode(
            asset["base64"]
                .as_str()
                .ok_or_else(|| Failure::input("자산 source 누락"))?,
        )
        .map_err(|_| Failure::input("자산 source 오류"))?;
    if bytes.len() > 65536 || asset["sha256"] != digest(&bytes) {
        return Err(Failure::input("패키지 자산 해시·크기 오류"));
    }
    Ok(bytes)
}

pub fn normalize(raw: &Value, job: &Value) -> Result<Value> {
    if raw.get("operations").is_some() {
        return Ok(raw.clone());
    }
    let edits = raw["edits"]
        .as_array()
        .filter(|v| !v.is_empty() && v.len() <= 100)
        .ok_or_else(|| Failure::input("모델 결과에 edits 또는 operations가 필요합니다"))?;
    let objects: Vec<wa_core::Object> = serde_json::from_value(job["context"]["objects"].clone())
        .map_err(|_| Failure::input("작업 문맥 형식 오류"))?;
    let mut ops = Vec::new();
    let mut fields = BTreeMap::new();
    for edit in edits {
        let id = edit["id"]
            .as_str()
            .ok_or_else(|| Failure::input("edit.id 누락"))?;
        let field = edit["field"]
            .as_str()
            .ok_or_else(|| Failure::input("edit.field 누락"))?;
        if fields
            .insert((id.to_owned(), field.to_owned()), ())
            .is_some()
        {
            return Err(Failure::input("같은 필드의 중복 edit은 허용하지 않습니다"));
        }
        if job["context"]["editableIds"]
            .as_array()
            .is_some_and(|ids| !ids.iter().any(|allowed| allowed == id))
        {
            return Err(Failure::input(
                "읽기 의존성은 모델이 수정할 수 없습니다. 명시한 선택 범위를 확인하세요",
            ));
        }
        let object = objects
            .iter()
            .find(|o| o.id == id)
            .ok_or_else(|| Failure::input("edit 대상이 선택 문맥에 없습니다"))?;
        let value = edit
            .get("value")
            .ok_or_else(|| Failure::input("edit.value 누락"))?;
        if field == "text" {
            let text = value
                .as_str()
                .ok_or_else(|| Failure::input("text는 문자열이어야 합니다"))?;
            if text != object.text {
                for operation in wa_core::text_edit_operations(id, &object.text, text) {
                    ops.push(
                        serde_json::to_value(operation)
                            .map_err(|_| Failure::input("본문 변경 직렬화 실패"))?,
                    );
                }
            }
        } else if matches!(field, "title" | "color" | "x" | "y" | "width" | "height") {
            let mut changes = serde_json::Map::new();
            let v = if matches!(field, "x" | "y" | "width" | "height") {
                if value.is_number() {
                    value.clone()
                } else {
                    let n = value
                        .as_str()
                        .and_then(|v| v.parse::<f64>().ok())
                        .filter(|n| n.is_finite())
                        .ok_or_else(|| Failure::input("기하 값은 유한한 숫자여야 합니다"))?;
                    json!(n)
                }
            } else {
                value.clone()
            };
            if serde_json::to_value(object)
                .map_err(|_| Failure::input("문맥 오브젝트 직렬화 오류"))?
                .get(field)
                == Some(&v)
            {
                continue;
            }
            changes.insert(field.into(), v);
            ops.push(json!({"type":"patch","id":id,"changes":changes}));
        } else {
            return Err(Failure::input("edits 필드는 text/title/color/x/y/width/height입니다. 다른 변경은 공통 operations를 사용하세요"));
        }
    }
    if ops.is_empty() {
        return Err(Failure::input(
            "모델이 문맥과 같은 값만 반환하여 적용할 변경이 없습니다",
        ));
    }
    Ok(json!({"summary":raw["summary"].as_str().unwrap_or(""),"operations":ops}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn profile() -> Profile {
        serde_json::from_value(json!({"id":"test","label":"Own model","model":"own","transport":"local-http","endpoint":"http://127.0.0.1:8089/v1/chat/completions","keyEnv":"MODEL_KEY"})).unwrap()
    }
    #[test]
    fn private_model_configuration_never_appears_in_advertisement() {
        let mut p = profile();
        p.validate(false).unwrap();
        let metadata = p.metadata().to_string();
        assert!(!metadata.contains("127.0.0.1"));
        assert!(!metadata.contains("MODEL_KEY"));
        assert!(!metadata.contains("endpoint"));
        p.key_env = Some("WA_TOKEN".into());
        assert!(p.validate(false).is_err());
        p.key_env = None;
        p.endpoint = Some("http://user:secret@127.0.0.1:8089".into());
        assert!(p.validate(false).is_err());
        p.endpoint = Some("https://remote.example.test/v1/chat/completions".into());
        assert!(p.validate(false).is_err());
    }
    #[test]
    fn normalize_groups_utf16_replacement_and_rejects_unselected_or_duplicate_edits() {
        let job = json!({"context":{"objects":[{"id":"o","kind":"code","x":0,"y":0,"width":100,"height":100,"text":"A😀B"}]}});
        let p = normalize(
            &json!({"edits":[{"id":"o","field":"text","value":"changed"}]}),
            &job,
        )
        .unwrap();
        assert_eq!(p["operations"][0]["length"], 4);
        assert_eq!(p["operations"][1]["type"], "textInsert");
        assert!(normalize(
            &json!({"edits":[{"id":"not-selected","field":"title","value":"x"}]}),
            &job
        )
        .is_err());
        assert!(normalize(&json!({"edits":[{"id":"o","field":"title","value":"x"},{"id":"o","field":"title","value":"y"}]}),&job).is_err());
    }
    #[test]
    fn unchanged_title_is_not_reported_as_a_generated_change() {
        let job = json!({"context":{"editableIds":["o"],"objects":[{"id":"o","kind":"sticky","x":0,"y":0,"width":100,"height":100,"title":"Same","text":"body"}]}});
        assert!(normalize(
            &json!({"edits":[{"id":"o","field":"title","value":"Same"}]}),
            &job
        )
        .is_err());
    }
}
