use crate::{
    api::{Api, Result},
    read_json,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;
#[path = "runtime_code.rs"]
mod code;
#[path = "runtime_connection.rs"]
mod connection;

#[derive(Subcommand)]
pub enum RuntimeAction {
    /// 현재 문서 코드의 소스/revision 검토 후 내 기기에서 별도 실행.
    #[command(subcommand)]
    Code(code::Action),
    /// 내 기기의 실행 서비스·shell·제한 조회. OS sandbox와는 구분합니다.
    Host,
    #[command(subcommand)]
    Workspace(Workspace),
    #[command(subcommand)]
    Terminal(Terminal),
    #[command(subcommand)]
    Database(Database),
    /// 내 기기의 SQLite/MySQL/PostgreSQL 읽기 전용 연결.
    #[command(subcommand)]
    Connection(connection::Action),
    #[command(subcommand)]
    Job(Job),
    /// 별도 sandbox browser host를 통한 실제 페이지·요소 조작과 파일 캡처.
    #[command(subcommand)]
    Browser(crate::browser::Browser),
    /// 운영자가 등록한 Linux X11 창의 명시적 공유·입력 제어와 캡처.
    #[command(subcommand)]
    NativeWindow(crate::native_window::NativeWindow),
    /// 내 기기에 연결된 checkout/worktree를 고정된 읽기 전용 Git 명령으로 조회합니다.
    Git {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
        #[arg(long,default_value="status",value_parser=["status","log","branches","diff"])]
        view: String,
        #[arg(long)]
        base: Option<String>,
        #[arg(long)]
        head: Option<String>,
    },
}
#[derive(Subcommand)]
pub enum Workspace {
    /// 내 기기에서 허용한 폴더를 개인 메모리에 연결합니다. viewer도 사용할 수 있습니다.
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
        canvas: String,
    },
    Detach {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
    },
}
#[derive(Subcommand)]
pub enum Terminal {
    Create {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        workspace: String,
        #[arg(long)]
        shell: Option<String>,
        #[arg(long, default_value_t = 80)]
        cols: u16,
        #[arg(long, default_value_t = 24)]
        rows: u16,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    /// base64 출력과 byte offset을 조회합니다. 다음 조회에 nextOffset을 전달하세요.
    Show {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long, default_value_t = 0)]
        after: u64,
        #[arg(long, default_value = "cli")]
        observer: String,
    },
    /// 입력 담당자만 사용합니다. 실제 shell 입력이므로 실행 요청을 확인하고 사용하세요.
    Input {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        text: String,
    },
    Resize {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        cols: u16,
        #[arg(long)]
        rows: u16,
    },
    /// 세션 소유자가 입력 담당자를 지정합니다. 다른 참여자의 입력에는 문서 쓰기 권한도 필요합니다.
    Control {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        user: String,
    },
    /// 소유자가 live 관찰을 명시적으로 허용하거나 회수합니다.
    Access {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        user: String,
        #[arg(long,action=clap::ArgAction::Set)]
        allow: bool,
    },
    Stop {
        id: String,
        #[arg(long)]
        canvas: String,
    },
}
#[derive(Subcommand)]
pub enum Database {
    /// SQLite 파일의 작업 공간 상대 경로. 연결 정보는 공유 문서에 저장하지 않습니다.
    Attach {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        database: String,
        #[arg(long)]
        workspace: String,
        #[arg(long)]
        path: PathBuf,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    Detach {
        id: String,
        #[arg(long)]
        canvas: String,
    },
    Schema {
        id: String,
        #[arg(long)]
        canvas: String,
    },
    Rows {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        table: String,
        #[arg(long)]
        sort: Option<String>,
        #[arg(long)]
        descending: bool,
        #[arg(long)]
        filter_column: Option<String>,
        #[arg(long)]
        filter_value: Option<String>,
        #[arg(long, default_value_t = 100)]
        limit: u16,
        #[arg(long, default_value_t = 0)]
        offset: u32,
    },
    /// {sql,params?,limit?,timeoutMs?} JSON 입력. 비동기 읽기 전용 job을 반환합니다.
    Query {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    /// 연결 데이터 읽기 권한을 별도로 부여합니다. --allow=false는 회수입니다.
    Access {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        user: String,
        #[arg(long,action=clap::ArgAction::Set)]
        allow: bool,
    },
}
#[derive(Subcommand)]
pub enum Job {
    Show {
        id: String,
        #[arg(long)]
        canvas: String,
    },
    Cancel {
        id: String,
        #[arg(long)]
        canvas: String,
    },
}
fn request(
    api: &Api,
    method: Method,
    canvas: &str,
    resource: &str,
    id: Option<&str>,
    operation: Option<&str>,
    body: Option<Value>,
) -> Result<Value> {
    let mut path = vec!["api", "canvases", canvas, "runtime", resource];
    if let Some(id) = id {
        path.push(id);
    }
    if let Some(operation) = operation {
        path.push(operation);
    }
    api.request(method, &path, body.as_ref(), true)
}
pub fn run(api: &Api, action: RuntimeAction) -> Result<Value> {
    match action {
        RuntimeAction::Code(action) => code::run(api, action),
        RuntimeAction::Connection(action) => connection::run(api, action),
        RuntimeAction::Browser(action) => crate::browser::run(api, action),
        RuntimeAction::NativeWindow(action) => crate::native_window::run(api, action),
        RuntimeAction::Host => api.request(Method::GET, &["api", "runtime"], None, true),
        RuntimeAction::Workspace(action) => match action {
            Workspace::Attach {
                canvas,
                workspace,
                path,
            } => request(
                api,
                Method::POST,
                &canvas,
                "workspaces",
                None,
                None,
                Some(json!({"workspaceId":workspace,"path":path})),
            ),
            Workspace::List { canvas } => {
                request(api, Method::GET, &canvas, "workspaces", None, None, None)
            }
            Workspace::Detach { canvas, workspace } => request(
                api,
                Method::DELETE,
                &canvas,
                "workspaces",
                Some(&workspace),
                None,
                None,
            ),
        },
        RuntimeAction::Terminal(action) => match action {
            Terminal::Create {
                canvas,
                workspace,
                shell,
                cols,
                rows,
            } => request(
                api,
                Method::POST,
                &canvas,
                "terminals",
                None,
                None,
                Some(json!({"workspaceId":workspace,"shell":shell,"cols":cols,"rows":rows})),
            ),
            Terminal::List { canvas } => {
                request(api, Method::GET, &canvas, "terminals", None, None, None)
            }
            Terminal::Show {
                id,
                canvas,
                after,
                observer,
            } => api.request_query(
                Method::GET,
                &["api", "canvases", &canvas, "runtime", "terminals", &id],
                None,
                true,
                &[("after", after.to_string()), ("observer", observer)],
            ),
            Terminal::Input { id, canvas, text } => request(
                api,
                Method::POST,
                &canvas,
                "terminals",
                Some(&id),
                Some("input"),
                Some(json!({"text":text})),
            ),
            Terminal::Resize {
                id,
                canvas,
                cols,
                rows,
            } => request(
                api,
                Method::POST,
                &canvas,
                "terminals",
                Some(&id),
                Some("resize"),
                Some(json!({"cols":cols,"rows":rows})),
            ),
            Terminal::Control { id, canvas, user } => request(
                api,
                Method::POST,
                &canvas,
                "terminals",
                Some(&id),
                Some("control"),
                Some(json!({"userId":user})),
            ),
            Terminal::Stop { id, canvas } => request(
                api,
                Method::DELETE,
                &canvas,
                "terminals",
                Some(&id),
                None,
                None,
            ),
            Terminal::Access {
                id,
                canvas,
                user,
                allow,
            } => request(
                api,
                Method::POST,
                &canvas,
                "terminals",
                Some(&id),
                Some("access"),
                Some(json!({"userId":user,"allow":allow})),
            ),
        },
        RuntimeAction::Database(action) => match action {
            Database::Attach {
                canvas,
                database,
                workspace,
                path,
            } => request(
                api,
                Method::POST,
                &canvas,
                "databases",
                None,
                None,
                Some(json!({"databaseId":database,"workspaceId":workspace,"path":path})),
            ),
            Database::List { canvas } => {
                request(api, Method::GET, &canvas, "databases", None, None, None)
            }
            Database::Detach { id, canvas } => request(
                api,
                Method::DELETE,
                &canvas,
                "databases",
                Some(&id),
                None,
                None,
            ),
            Database::Schema { id, canvas } => request(
                api,
                Method::GET,
                &canvas,
                "databases",
                Some(&id),
                Some("schema"),
                None,
            ),
            Database::Rows {
                id,
                canvas,
                table,
                sort,
                descending,
                filter_column,
                filter_value,
                limit,
                offset,
            } => request(
                api,
                Method::POST,
                &canvas,
                "databases",
                Some(&id),
                Some("rows"),
                Some(
                    json!({"table":table,"sort":sort,"descending":descending,"filterColumn":filter_column,"filterValue":filter_value,"limit":limit,"offset":offset}),
                ),
            ),
            Database::Query { id, canvas, input } => request(
                api,
                Method::POST,
                &canvas,
                "databases",
                Some(&id),
                Some("query"),
                Some(read_json(&input)?),
            ),
            Database::Access {
                id,
                canvas,
                user,
                allow,
            } => request(
                api,
                Method::POST,
                &canvas,
                "databases",
                Some(&id),
                Some("access"),
                Some(json!({"userId":user,"allow":allow})),
            ),
        },
        RuntimeAction::Job(action) => match action {
            Job::Show { id, canvas } => {
                request(api, Method::GET, &canvas, "jobs", Some(&id), None, None)
            }
            Job::Cancel { id, canvas } => {
                request(api, Method::DELETE, &canvas, "jobs", Some(&id), None, None)
            }
        },
        RuntimeAction::Git {
            canvas,
            workspace,
            view,
            base,
            head,
        } => {
            let mut query = vec![("view", view)];
            if let Some(base) = base {
                query.push(("base", base));
            }
            if let Some(head) = head {
                query.push(("head", head));
            }
            api.request_query(
                Method::GET,
                &["api", "canvases", &canvas, "runtime", "git", &workspace],
                None,
                true,
                &query,
            )
        }
    }
}
