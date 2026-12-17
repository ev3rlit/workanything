mod ade;
mod agent;
mod agent_worker;
mod api;
mod browser;
mod capabilities;
mod config;
mod design;
mod device_session;
mod history;
mod ide;
mod identity;
mod media;
mod native_window;
mod owner;
mod personal;
mod plugins;
mod process_guard;
mod progressive_stream;
mod runtime;
mod snapshots;
mod template;
mod ui;

use api::{Api, Failure, Result};
use clap::{Args, Parser, Subcommand};
use reqwest::Method;
use serde_json::{json, Value};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Command as ProcessCommand;
use wa_core::{Command, Object, Operation};

/// WorkAnything: 자체 서버의 문서·권한 API를 사용하는 headless CLI.
#[derive(Parser)]
#[command(
    version,
    about,
    long_about = "WorkAnything 서버에 연결하여 프로젝트·캔버스·오브젝트를 조회하고 변경합니다.\n모든 실행 결과는 JSON envelope입니다. --help는 명령 설명을 출력합니다.\n외부 에이전트는 자신의 모델·계정으로 이 CLI를 호출합니다. AI 중개나 자동 유료 API 전환은 없습니다."
)]
struct Cli {
    #[arg(
        long,
        env = "WA_SERVER",
        default_value = "http://127.0.0.1:4780",
        global = true
    )]
    server: String,
    /// 장치별 저장 owner를 잠금+instance로 확인한 뒤 기존 인증으로 연결합니다. DB 직접 쓰기 없음.
    #[arg(long, global = true, conflicts_with = "server")]
    local_owner: Option<PathBuf>,
    /// 개인 owner의 private capability 파일. loopback owner 검증 후에만 사용합니다.
    #[arg(
        long,
        global = true,
        requires = "local_owner",
        conflicts_with = "token"
    )]
    personal_secret_file: Option<PathBuf>,
    /// 로컬 owner가 열어 편집할 .wa 프로젝트 파일. CLI는 DB를 직접 열지 않습니다.
    #[arg(long, global = true)]
    project_file: Option<PathBuf>,
    /// design connect로 허용한 브라우저 개인 캔버스에 공통 조회/명령을 전달합니다. 팀 인증을 덮어쓰지 않습니다.
    #[arg(long,global=true,conflicts_with_all=["local_owner","personal_secret_file","token","server"])]
    browser: bool,
    /// 데스크톱의 0600 device.json. 실행만 이 기기로 보내고 문서는 --server에 저장합니다.
    #[arg(long, env = "WA_DEVICE_DESCRIPTOR", global = true)]
    device_descriptor: Option<PathBuf>,
    /// 환경변수 WA_TOKEN 사용 권장. 명령줄 token은 프로세스 목록에 보일 수 있습니다.
    #[arg(long, env = "WA_TOKEN", global = true, hide_env_values = true)]
    token: Option<String>,
    /// 장치 전용 설정 파일. 기본 WA_CONFIG_HOME/config.json 또는 XDG 설정 폴더.
    #[arg(long, global = true)]
    config: Option<PathBuf>,
    #[arg(long, default_value_t = 30, global = true, value_parser = clap::value_parser!(u64).range(1..=300))]
    timeout: u64,
    /// 결과는 기본으로 JSON입니다. 자동화 호환용 명시 플래그.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Action,
}

#[derive(Subcommand)]
enum Action {
    /// 검토한 ADE 요청·응답과 결과 연결. 문서 접근 권한은 외부 도구에 전달하지 않습니다.
    #[command(subcommand)]
    Ade(ade::Action),
    /// 자유 생성 Tailwind 시안의 생성·실제 내부 선택 조회·즉시 수정입니다.
    #[command(subcommand)]
    Design(design::Action),
    /// UI 화면의 명시 파일 제안·필드별 충돌 검토·공통 uiApply 적용. 모델 출력은 명령이 아닙니다.
    #[command(subcommand)]
    Ui(ui::Action),
    /// 관리형 IDE 파일의 조회·검색과 원문 SHA/revision을 확인한 편집 제안입니다.
    #[command(subcommand)]
    Ide(ide::Action),
    /// 로그인 없이 private owner의 개인 문서를 공통 명령으로 조회·편집합니다.
    Personal(personal::Options),
    /// 기존 Electron의 명시 승인 뒤 Rust 개인 실행을 소유합니다. token은 stdin만 사용합니다.
    #[command(subcommand)]
    Device(device_session::Action),
    /// WA_PASSWORD 또는 --password-stdin으로 자체 서버 계정을 생성합니다.
    Register {
        #[arg(long)]
        name: String,
        #[arg(long)]
        email: String,
        /// 초대 token. 프로세스 인자 노출을 피하려면 WA_INVITE를 사용하세요.
        #[arg(long, env = "WA_INVITE", hide_env_values = true)]
        invite: Option<String>,
        #[command(flatten)]
        auth: PasswordArgs,
    },
    /// 로그인. --save는 token을 0600 로컬 설정에 저장하고 출력에서 제외합니다.
    Login {
        #[arg(long)]
        email: String,
        #[command(flatten)]
        auth: PasswordArgs,
    },
    /// OIDC 계정 등에서 발급한 WorkAnything token을 stdin으로 읽고 검증 후 이 장치에 저장합니다.
    LoginToken {
        #[arg(long, required = true)]
        token_stdin: bool,
    },
    /// 현재 서버 세션을 회수하고 장치에 저장한 인증정보를 제거합니다.
    Logout,
    Capabilities(capabilities::Options),
    #[command(subcommand)]
    Owner(owner::OwnerAction),
    #[command(subcommand)]
    Project(ProjectAction),
    #[command(subcommand)]
    Canvas(CanvasAction),
    /// 생성된 템플릿 사본의 데이터와 소스를 조회하고 앱 재빌드 없이 수정합니다.
    #[command(subcommand)]
    Template(template::Action),
    #[command(subcommand)]
    Object(ObjectAction),
    /// wa-core Command JSON을 원자적으로 적용합니다. --input - 는 stdin.
    Apply {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    /// 필요한 오브젝트·소스·의견만 필터링합니다. CRDT 원본은 출력하지 않습니다.
    Context {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        query: Option<String>,
        #[arg(long)]
        kind: Option<String>,
        #[arg(long, value_delimiter = ',')]
        ids: Vec<String>,
        #[arg(long)]
        unresolved: bool,
        #[arg(long, default_value_t = 100, value_parser = clap::value_parser!(u32).range(1..=5000))]
        limit: u32,
    },
    /// 현재 캔버스를 JSON으로 내보냅니다. 협업 원본 state와 schemaVersion을 포함합니다.
    Export {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        output: Option<PathBuf>,
        #[arg(long)]
        force: bool,
    },
    #[command(subcommand)]
    Workspace(WorkspaceAction),
    #[command(subcommand)]
    Skill(SkillAction),
    #[command(subcommand)]
    Plugin(plugins::PluginAction),
    #[command(subcommand)]
    Runtime(runtime::RuntimeAction),
    #[command(subcommand)]
    Admin(identity::AdminAction),
    #[command(subcommand)]
    Identity(identity::IdentityAction),
    #[command(subcommand)]
    History(history::HistoryAction),
    #[command(subcommand)]
    Snapshot(snapshots::SnapshotAction),
    /// 사용자의 기존 모델·외부 에이전트 연결과 승인형 변경안 실행.
    #[command(subcommand)]
    Agent(agent::AgentAction),
    /// 선택적인 장치 미디어 공급자와 검토 후 적용할 결과를 관리합니다.
    #[command(subcommand)]
    Media(media::MediaAction),
}

#[derive(Args)]
struct PasswordArgs {
    /// 개행 하나를 제외한 stdin을 비밀번호로 읽습니다. 기본은 WA_PASSWORD.
    #[arg(long)]
    password_stdin: bool,
    /// 인증정보를 이 장치 설정에 저장합니다. 미지정 시 token이 JSON 결과에 출력됩니다.
    #[arg(long)]
    save: bool,
}

#[derive(Subcommand)]
enum ProjectAction {
    List,
    Delete {
        id: String,
    },
    Create {
        #[arg(long)]
        title: String,
    },
    Rename {
        id: String,
        #[arg(long)]
        title: String,
    },
    Members {
        id: String,
    },
    /// role=none은 접근 권한을 회수합니다.
    Member {
        id: String,
        #[arg(long)]
        email: String,
        #[arg(long, value_parser = ["admin", "editor", "viewer", "none"])]
        role: String,
    },
}

#[derive(Subcommand)]
enum CanvasAction {
    Delete {
        id: String,
    },
    List {
        #[arg(long)]
        project: String,
    },
    Create {
        #[arg(long)]
        project: String,
        #[arg(long)]
        title: String,
    },
    Show {
        id: String,
    },
    Rename {
        id: String,
        #[arg(long)]
        title: String,
    },
    History {
        id: String,
    },
}

#[derive(Args)]
struct MutationArgs {
    #[arg(long)]
    canvas: String,
    /// 마지막 조회에서 받은 revision. 충돌하면 재조회 후 의도를 조정하세요.
    #[arg(long)]
    expected_revision: Option<String>,
    /// 성공 여부를 알 수 없는 재시도에는 처음 사용한 key를 그대로 전달하세요.
    #[arg(long)]
    idempotency_key: Option<String>,
}

#[derive(Subcommand)]
enum ObjectAction {
    /// Object JSON. id·kind·x·y·width·height는 필수입니다.
    Create {
        #[arg(long)]
        input: PathBuf,
        #[command(flatten)]
        mutation: MutationArgs,
    },
    /// changes JSON 객체. 본문 변경에는 text-insert/text-delete를 사용합니다.
    Patch {
        id: String,
        #[arg(long)]
        input: PathBuf,
        #[command(flatten)]
        mutation: MutationArgs,
    },
    Delete {
        id: String,
        #[command(flatten)]
        mutation: MutationArgs,
    },
    /// index는 UTF-16 code unit 기준입니다. 이모지 내부 경계는 허용하지 않습니다.
    TextInsert {
        id: String,
        #[arg(long)]
        index: u32,
        #[arg(long)]
        text: String,
        #[command(flatten)]
        mutation: MutationArgs,
    },
    TextDelete {
        id: String,
        #[arg(long)]
        index: u32,
        #[arg(long)]
        length: u32,
        #[command(flatten)]
        mutation: MutationArgs,
    },
}

#[derive(Subcommand)]
enum WorkspaceAction {
    /// 경로를 장치 설정에만 연결합니다. 실행·worktree 생성·문서 변경은 하지 않습니다.
    Attach {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
        #[arg(long)]
        path: PathBuf,
    },
    List {
        #[arg(long)]
        canvas: Option<String>,
    },
    Status {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
    },
    Detach {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
    },
}

#[derive(Subcommand)]
enum SkillAction {
    /// 사용자 SKILL.md를 이 장치에 등록합니다. 실행 권한을 추가하지 않습니다.
    Register {
        #[arg(long)]
        name: String,
        #[arg(long)]
        path: PathBuf,
    },
    List,
    Show {
        name: String,
    },
    Remove {
        name: String,
    },
}

fn main() {
    process_guard::start();
    let request_id = uuid::Uuid::new_v4().to_string();
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) => {
            if matches!(
                error.kind(),
                clap::error::ErrorKind::DisplayHelp | clap::error::ErrorKind::DisplayVersion
            ) {
                print!("{error}");
                return;
            }
            // Do not echo clap's argument excerpts: they may contain a --token value.
            emit_failure(
                &request_id,
                Failure::input("명령 인자가 유효하지 않습니다. wa --help를 확인하세요"),
            );
        }
    };
    let progressive = matches!(
        &cli.command,
        Action::Agent(agent::AgentAction::UiStream { .. })
    );
    match run(cli) {
        Ok(_) if progressive => (),
        Ok(result) => println!(
            "{}",
            json!({"protocolVersion":1,"requestId":request_id,"ok":true,"result":result})
        ),
        Err(error) if progressive && error.code == "UI_STREAM_ENDED" => {
            std::process::exit(error.exit)
        }
        Err(error) => emit_failure(&request_id, error),
    }
}

fn emit_failure(request_id: &str, error: Failure) -> ! {
    println!(
        "{}",
        json!({"protocolVersion":1,"requestId":request_id,"ok":false,"error":{"code":error.code,"message":error.message,"details":error.details}})
    );
    std::process::exit(error.exit)
}

fn run(cli: Cli) -> Result<Value> {
    if let Action::Ade(action) = &cli.command {
        if let Some(result) = ade::offline(action, cli.timeout) {
            return result;
        }
    }
    if let Action::Ui(action) = &cli.command {
        if let Some(result) = ui::offline(action) {
            return result;
        }
    }
    if let Action::Personal(options) = &cli.command {
        return personal::run(options, cli.timeout, cli.project_file.as_deref());
    }
    if let Action::Device(action) = &cli.command {
        return device_session::run(&cli.server, action);
    }
    let path = config::location(cli.config.as_deref())?;
    let mut config = config::load(&path)?;
    if cli.browser && config.browser_design.is_none() {
        return Err(Failure::input(
            "브라우저 개인 작업에서 CLI 연결 파일을 발급하고 wa design connect로 먼저 연결하세요",
        ));
    }
    let explicit_authority = cli.local_owner.is_some()
        || cli.personal_secret_file.is_some()
        || cli.token.is_some()
        || std::env::var_os("WA_SERVER").is_some()
        || std::env::args()
            .any(|argument| argument == "--server" || argument.starts_with("--server="));
    let browser_link =
        if cli.browser || (!explicit_authority && matches!(&cli.command, Action::Design(_))) {
            config.browser_design.as_ref()
        } else {
            None
        };
    let local_only = matches!(&cli.command,Action::Capabilities(options) if options.local_only);
    let mut _project_owner = None;
    let (server, delivery) = if let Some(root) = &cli.local_owner {
        if local_only {
            (
                cli.server.clone(),
                Some(
                    json!({"mode":"local-owner-unchecked","contacted":false,"databaseOpenedByCLI":false}),
                ),
            )
        } else {
            if cli.project_file.is_some() {
                let secret = cli.personal_secret_file.as_deref().ok_or_else(|| {
                    Failure::input("프로젝트 파일에는 --personal-secret-file이 필요합니다")
                })?;
                let (_, guard) = personal::ensure_file_owner(root, secret)?;
                _project_owner = guard;
            }
            let (endpoint, details) = owner::resolve(root)?;
            (endpoint, Some(details))
        }
    } else {
        (
            browser_link
                .map(|link| link.server.clone())
                .unwrap_or_else(|| cli.server.clone()),
            None,
        )
    };
    let normalized = Api::new(&server, None, cli.timeout)?.server;
    let token = if let Some(file) = cli.personal_secret_file.as_deref() {
        Some(personal::read_token(file)?)
    } else {
        cli.token
            .or_else(|| browser_link.map(|link| link.token.clone()))
            .or_else(|| config.credentials.get(&normalized).cloned())
    };
    let mut api =
        Api::new(&normalized, token, cli.timeout)?.with_device(cli.device_descriptor.as_deref())?;
    if let Some(file) = cli.project_file.as_deref() {
        if cli.personal_secret_file.is_none() {
            return Err(Failure::input(
                "--project-file에는 --local-owner와 --personal-secret-file이 필요합니다",
            ));
        }
        api = api.with_project_file(file)?;
    }
    match cli.command {
        Action::Design(action) => design::run(&api, action, &path, &mut config, cli.timeout),
        Action::Ui(action) => ui::run(&api, action),
        Action::Ade(action) => ade::run(&api, action),
        Action::Template(action) => template::run(&api, action),
        Action::Ide(action) => ide::run(&api, action),
        Action::Personal(_) => unreachable!(),
        Action::Device(_) => unreachable!(),
        Action::Agent(action) => agent::run(&api, action, &path, &mut config),
        Action::Media(action) => media::run(&api, action),
        Action::Admin(action) => identity::admin(&api, action),
        Action::Identity(action) => identity::identity(&api, action),
        Action::History(action) => history::run(&api, action),
        Action::Snapshot(action) => snapshots::run(&api, action),
        Action::Runtime(action) => runtime::run(&api, action),
        Action::Register {
            name,
            email,
            auth,
            invite,
        } => {
            let mut body = json!({"name":name,"email":email});
            if let Some(invite) = invite {
                body["invite"] = json!(invite);
            }
            authenticate(&api, &path, &mut config, "register", body, auth)
        }
        Action::Login { email, auth } => authenticate(
            &api,
            &path,
            &mut config,
            "login",
            json!({"email":email}),
            auth,
        ),
        Action::LoginToken { token_stdin } => {
            if !token_stdin {
                return Err(Failure::input("--token-stdin이 필요합니다"));
            }
            let mut token = String::new();
            io::stdin()
                .take(8193)
                .read_to_string(&mut token)
                .map_err(|_| Failure::input("stdin token 읽기 실패"))?;
            if token.ends_with('\n') {
                token.pop();
                if token.ends_with('\r') {
                    token.pop();
                }
            }
            if token.is_empty()
                || token.len() > 8192
                || !token.is_ascii()
                || token
                    .chars()
                    .any(|value| value.is_whitespace() || value.is_control())
            {
                return Err(Failure::input(
                    "token 형식·길이를 확인하세요. 한 줄의 token 원문만 전달해야 합니다",
                ));
            }
            let authenticated = Api::new(&api.server, Some(token.clone()), cli.timeout)?;
            let me = authenticated.request(Method::GET, &["api", "me"], None, true)?;
            if me["user"]["id"].as_str().is_none_or(str::is_empty) {
                return Err(Failure::local("인증 응답의 사용자 정보가 없습니다"));
            }
            config.credentials.insert(api.server.clone(), token);
            config::save(&path, &config)?;
            Ok(json!({"credentialsSaved":true,"server":api.server,"user":me["user"]}))
        }
        Action::Logout => {
            let remote = if api.has_token() {
                Some(api.request(Method::POST, &["api", "logout"], Some(&json!({})), true))
            } else {
                None
            };
            config.credentials.remove(&api.server);
            config::save(&path, &config)?;
            match remote {
                None=>Ok(json!({"credentialsRemoved":true,"remoteSession":"notPresent","server":api.server})),
                Some(Ok(_))=>Ok(json!({"credentialsRemoved":true,"remoteSession":"revoked","server":api.server})),
                Some(Err(error)) if matches!(error.code.as_str(),"UNAUTHENTICATED"|"NOT_AUTHENTICATED")=>Ok(json!({"credentialsRemoved":true,"remoteSession":"alreadyInvalid","server":api.server})),
                Some(Err(error))=>Err(Failure{code:"LOGOUT_REMOTE_UNCONFIRMED".into(),message:"장치 인증정보는 제거했지만 서버 세션 회수는 확인하지 못했습니다. 연결을 확인한 뒤 같은 token으로 로그아웃을 재시도하거나 계정에서 회수하세요".into(),exit:error.exit,details:Some(json!({"credentialsRemoved":true,"remoteSession":"unconfirmed","remoteCode":error.code,"server":api.server}))}),
            }
        }
        Action::Capabilities(options) => capabilities::run(&api, options, delivery),
        Action::Owner(action) => owner::run(action),
        Action::Project(action) => match action {
            ProjectAction::Delete { id } => {
                api.request(Method::DELETE, &["api", "projects", &id], None, true)
            }
            ProjectAction::List => api.request(Method::GET, &["api", "projects"], None, true),
            ProjectAction::Create { title } => api.request(
                Method::POST,
                &["api", "projects"],
                Some(&json!({"title":title})),
                true,
            ),
            ProjectAction::Rename { id, title } => api.request(
                Method::PATCH,
                &["api", "projects", &id],
                Some(&json!({"title":title})),
                true,
            ),
            ProjectAction::Members { id } => api.request(
                Method::GET,
                &["api", "projects", &id, "members"],
                None,
                true,
            ),
            ProjectAction::Member { id, email, role } => api.request(
                Method::POST,
                &["api", "projects", &id, "members"],
                Some(&json!({"email":email,"role":role})),
                true,
            ),
        },
        Action::Canvas(action) => match action {
            CanvasAction::Delete { id } => {
                api.request(Method::DELETE, &["api", "canvases", &id], None, true)
            }
            CanvasAction::List { project } => api.request(
                Method::GET,
                &["api", "projects", &project, "canvases"],
                None,
                true,
            ),
            CanvasAction::Create { project, title } => api.request(
                Method::POST,
                &["api", "projects", &project, "canvases"],
                Some(&json!({"title":title})),
                true,
            ),
            CanvasAction::Show { id } => show(&api, &id),
            CanvasAction::Rename { id, title } => api.request(
                Method::PATCH,
                &["api", "canvases", &id],
                Some(&json!({"title":title})),
                true,
            ),
            CanvasAction::History { id } => api.request(
                Method::GET,
                &["api", "canvases", &id, "history"],
                None,
                true,
            ),
        },
        Action::Object(action) => {
            let (operation, mutation) = match action {
                ObjectAction::Create { input, mutation } => {
                    let object: Object = serde_json::from_value(read_json(&input)?)
                        .map_err(|e| Failure::input(format!("Object 형식 오류: {e}")))?;
                    (Operation::Create { object }, mutation)
                }
                ObjectAction::Patch {
                    id,
                    input,
                    mutation,
                } => {
                    let changes = read_json(&input)?
                        .as_object()
                        .cloned()
                        .ok_or_else(|| Failure::input("patch 입력은 JSON 객체여야 합니다"))?;
                    (Operation::Patch { id, changes }, mutation)
                }
                ObjectAction::Delete { id, mutation } => (Operation::Delete { id }, mutation),
                ObjectAction::TextInsert {
                    id,
                    index,
                    text,
                    mutation,
                } => (Operation::TextInsert { id, index, text }, mutation),
                ObjectAction::TextDelete {
                    id,
                    index,
                    length,
                    mutation,
                } => (Operation::TextDelete { id, index, length }, mutation),
            };
            let command = Command {
                protocol_version: 1,
                schema_version: 1,
                idempotency_key: mutation
                    .idempotency_key
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                expected_revision: mutation.expected_revision,
                operations: vec![operation],
            };
            apply(&api, &mutation.canvas, command)
        }
        Action::Apply { canvas, input } => {
            let command = serde_json::from_value(read_json(&input)?)
                .map_err(|e| Failure::input(format!("Command 형식 오류: {e}")))?;
            apply(&api, &canvas, command)
        }
        Action::Context {
            canvas,
            query,
            kind,
            ids,
            unresolved,
            limit,
        } => {
            let state = show(&api, &canvas)?;
            let query = query.map(|s| s.to_lowercase());
            let all = state
                .get("objects")
                .and_then(Value::as_array)
                .ok_or_else(|| Failure::local("서버 objects 형식 오류"))?;
            let filtered: Vec<Value> = all
                .iter()
                .filter(|object| {
                    kind.as_ref().is_none_or(|kind| {
                        object.get("kind").and_then(Value::as_str) == Some(kind.as_str())
                    }) && (ids.is_empty()
                        || object
                            .get("id")
                            .and_then(Value::as_str)
                            .is_some_and(|id| ids.iter().any(|i| i == id)))
                        && query
                            .as_ref()
                            .is_none_or(|q| object.to_string().to_lowercase().contains(q))
                        && (!unresolved
                            || (object.get("kind").and_then(Value::as_str) == Some("comment")
                                && !matches!(
                                    object.pointer("/data/status").and_then(Value::as_str),
                                    Some("resolved")
                                )))
                })
                .cloned()
                .collect();
            let total = filtered.len();
            let selected: Vec<String> = filtered
                .into_iter()
                .take(limit as usize)
                .filter_map(|o| o["id"].as_str().map(str::to_owned))
                .collect();
            let all: Vec<Object> = serde_json::from_value(state["objects"].clone())
                .map_err(|_| Failure::local("서버 objects 형식 오류"))?;
            let scope = wa_core::scoped_context(&all, &selected)
                .map_err(|e| Failure::input(e.to_string()))?;
            let mut result =
                serde_json::to_value(scope).map_err(|_| Failure::local("문맥 직렬화 실패"))?;
            result["canvasId"] = json!(canvas);
            result["title"] = state["title"].clone();
            result["projectId"] = state["projectId"].clone();
            result["revision"] = state["revision"].clone();
            result["matched"] = json!(total);
            result["truncated"] = json!(total > limit as usize);
            Ok(result)
        }
        Action::Export {
            canvas,
            output,
            force,
        } => {
            let mut document = show(&api, &canvas)?;
            document["schemaVersion"] = json!(1);
            if let Some(output) = output {
                let bytes = serde_json::to_vec_pretty(&document)
                    .map_err(|_| Failure::local("JSON 내보내기 실패"))?;
                let file = browser::save(&output, &bytes, force)?;
                Ok(
                    json!({"canvasId":canvas,"revision":document["revision"],"format":"json","output":absolute(&output)?,"bytes":bytes.len(),"file":file,"storage":{"server":{"status":"read-existing-revision","revision":document["revision"]},"device":{"status":"file-written","scope":"this-cli-output","sha256":file["sha256"]},"peerDisplay":{"status":"not-observed","waited":false}}}),
                )
            } else {
                Ok(document)
            }
        }
        Action::Workspace(action) => match action {
            WorkspaceAction::Attach {
                canvas,
                workspace,
                path: workspace_path,
            } => {
                show(&api, &canvas)?;
                if workspace.is_empty() || workspace.len() > 128 {
                    return Err(Failure::input("workspace ID는 1~128 byte여야 합니다"));
                }
                let workspace_path = fs::canonicalize(&workspace_path)
                    .map_err(|_| Failure::input("작업 공간 경로가 존재하지 않습니다"))?;
                if !workspace_path.is_dir() {
                    return Err(Failure::input("작업 공간은 디렉터리여야 합니다"));
                }
                let binding = config::Binding {
                    server: api.server.clone(),
                    canvas_id: canvas.clone(),
                    workspace_id: workspace.clone(),
                    path: workspace_path,
                };
                let value = binding_status(&binding);
                config
                    .workspaces
                    .insert(config::key(&api.server, &canvas, &workspace), binding);
                config::save(&path, &config)?;
                Ok(value)
            }
            WorkspaceAction::List { canvas } => {
                let bindings: Vec<_> = config
                    .workspaces
                    .values()
                    .filter(|b| {
                        b.server == api.server && canvas.as_ref().is_none_or(|c| c == &b.canvas_id)
                    })
                    .map(binding_status)
                    .collect();
                Ok(json!({"localOnly":true,"workspaces":bindings}))
            }
            WorkspaceAction::Status { canvas, workspace } => {
                let binding = config
                    .workspaces
                    .get(&config::key(&api.server, &canvas, &workspace))
                    .ok_or_else(|| Failure::input("로컬 작업 공간 연결을 찾을 수 없습니다"))?;
                Ok(binding_status(binding))
            }
            WorkspaceAction::Detach { canvas, workspace } => {
                let removed = config
                    .workspaces
                    .remove(&config::key(&api.server, &canvas, &workspace))
                    .is_some();
                config::save(&path, &config)?;
                Ok(json!({"localOnly":true,"removed":removed}))
            }
        },
        Action::Plugin(action) => plugins::run(&api, action),
        Action::Skill(action) => match action {
            SkillAction::Register {
                name,
                path: skill_path,
            } => {
                if name.is_empty()
                    || name.len() > 64
                    || !name
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                {
                    return Err(Failure::input(
                        "skill 이름은 영소문자·숫자·하이픈 1~64자입니다",
                    ));
                }
                let skill_path = fs::canonicalize(&skill_path)
                    .map_err(|_| Failure::input("SKILL.md 경로를 찾을 수 없습니다"))?;
                if skill_path.file_name().is_none_or(|n| n != "SKILL.md") || !skill_path.is_file() {
                    return Err(Failure::input("실제 SKILL.md 파일을 지정하세요"));
                }
                config.skills.insert(name.clone(), skill_path.clone());
                config::save(&path, &config)?;
                Ok(json!({"localOnly":true,"name":name,"path":skill_path,"registered":true}))
            }
            SkillAction::List => Ok(json!({"localOnly":true,"skills":config.skills})),
            SkillAction::Show { name } => {
                let skill_path = config
                    .skills
                    .get(&name)
                    .ok_or_else(|| Failure::input("등록된 skill을 찾을 수 없습니다"))?;
                let content = fs::read_to_string(skill_path)
                    .map_err(|_| Failure::local("SKILL.md 읽기 실패"))?;
                if content.len() > 1_000_000 {
                    return Err(Failure::input("skill은 최대 1 MB입니다"));
                }
                Ok(json!({"localOnly":true,"name":name,"path":skill_path,"content":content}))
            }
            SkillAction::Remove { name } => {
                let removed = config.skills.remove(&name).is_some();
                config::save(&path, &config)?;
                Ok(json!({"localOnly":true,"name":name,"removed":removed}))
            }
        },
    }
}

fn authenticate(
    api: &Api,
    path: &Path,
    config: &mut config::Config,
    endpoint: &str,
    mut body: Value,
    auth: PasswordArgs,
) -> Result<Value> {
    let password = if auth.password_stdin {
        let mut value = String::new();
        io::stdin()
            .take(8193)
            .read_to_string(&mut value)
            .map_err(|_| Failure::input("stdin 비밀번호 읽기 실패"))?;
        if value.ends_with('\n') {
            value.pop();
            if value.ends_with('\r') {
                value.pop();
            }
        }
        value
    } else {
        std::env::var("WA_PASSWORD")
            .map_err(|_| Failure::input("WA_PASSWORD 또는 --password-stdin이 필요합니다"))?
    };
    if password.is_empty() || password.len() > 8192 {
        return Err(Failure::input("비밀번호 길이가 유효하지 않습니다"));
    }
    body["password"] = json!(password);
    let mut response = api.request(Method::POST, &["api", endpoint], Some(&body), false)?;
    if auth.save {
        let token = response
            .get("token")
            .and_then(Value::as_str)
            .ok_or_else(|| Failure::local("인증 응답에 token이 없습니다"))?;
        config.credentials.insert(api.server.clone(), token.into());
        config::save(path, config)?;
        if let Some(object) = response.as_object_mut() {
            object.remove("token");
            object.insert("credentialsSaved".into(), json!(true));
        }
    }
    Ok(response)
}

fn show(api: &Api, canvas: &str) -> Result<Value> {
    api.request(Method::GET, &["api", "canvases", canvas], None, true)
}
fn apply(api: &Api, canvas: &str, command: Command) -> Result<Value> {
    let key = command.idempotency_key.clone();
    let value = serde_json::to_value(command).map_err(|_| Failure::input("Command 직렬화 실패"))?;
    let mut result = api
        .request(
            Method::POST,
            &["api", "canvases", canvas, "commands"],
            Some(&value),
            true,
        )
        .map_err(|mut failure| {
            failure.details = Some(json!({"canvasId":canvas,"idempotencyKey":key}));
            failure
        })?;
    result["idempotencyKey"] = json!(key);
    Ok(result)
}
fn read_json(path: &Path) -> Result<Value> {
    let mut bytes = Vec::new();
    if path == Path::new("-") {
        io::stdin()
            .take(16 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::local("stdin 읽기 실패"))?;
    } else {
        let file = fs::File::open(path).map_err(|_| Failure::local("입력 파일 읽기 실패"))?;
        file.take(16 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::local("입력 파일 읽기 실패"))?;
    }
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(Failure::input("입력은 최대 16 MiB입니다"));
    }
    serde_json::from_slice(&bytes).map_err(|e| Failure::input(format!("JSON 형식 오류: {e}")))
}
fn absolute(path: &Path) -> Result<PathBuf> {
    if path.is_absolute() {
        Ok(path.into())
    } else {
        Ok(std::env::current_dir()
            .map_err(|_| Failure::local("현재 경로 읽기 실패"))?
            .join(path))
    }
}
fn git(path: &Path, args: &[&str]) -> Option<String> {
    let output = ProcessCommand::new("git")
        .arg("-C")
        .arg(path)
        .args(args)
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}
fn binding_status(binding: &config::Binding) -> Value {
    json!({"localOnly":true,"server":binding.server,"canvasId":binding.canvas_id,"workspaceId":binding.workspace_id,"path":binding.path,
        "exists":binding.path.is_dir(),"sourceRevision":git(&binding.path,&["rev-parse","HEAD"]),
        "repositoryRoot":git(&binding.path,&["rev-parse","--show-toplevel"]),"worktreeRoot":git(&binding.path,&["rev-parse","--git-common-dir"])})
}
