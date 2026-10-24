use crate::{
    api::{Api, Failure, Result},
    read_json,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Subcommand)]
pub enum Action {
    /// 비밀을 CLI 인자에 넣지 않습니다. 0600 JSON 연결 옵션 파일을 사용합니다.
    Connect {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    List {
        #[arg(long)]
        canvas: String,
    },
    Catalog {
        id: String,
        #[arg(long)]
        canvas: String,
    },
    Columns {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        schema: String,
        #[arg(long)]
        table: String,
    },
    /// {schema,table,sort?,descending?,filter?,limit?,offset?} 입력.
    Rows {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    /// {sql,params?,limits?} 입력. 취소 가능한 개인 job을 반환합니다.
    Query {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    Job {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        cancel: bool,
    },
    Disconnect {
        id: String,
        #[arg(long)]
        canvas: String,
    },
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
fn call(
    api: &Api,
    method: Method,
    canvas: &str,
    id: Option<&str>,
    op: Option<&str>,
    body: Option<Value>,
) -> Result<Value> {
    let mut path = vec!["api", "canvases", canvas, "runtime", "connections"];
    if let Some(id) = id {
        path.push(id);
    }
    if let Some(op) = op {
        path.push(op);
    }
    api.request(method, &path, body.as_ref(), true)
}
pub fn run(api: &Api, action: Action) -> Result<Value> {
    match action {
        Action::Connect { canvas, input } => {
            let meta = std::fs::symlink_metadata(&input)
                .map_err(|_| Failure::local("연결 옵션 파일을 읽을 수 없습니다"))?;
            if !meta.is_file() || meta.len() > 65536 {
                return Err(Failure::input("연결 옵션은 최대 64KiB 일반 파일입니다"));
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if meta.permissions().mode() & 0o077 != 0 {
                    return Err(Failure::input(
                        "연결 비밀 파일은 본인만 읽을 수 있어야 합니다 (0600)",
                    ));
                }
            }
            call(
                api,
                Method::POST,
                &canvas,
                None,
                None,
                Some(read_json(&input)?),
            )
        }
        Action::List { canvas } => call(api, Method::GET, &canvas, None, None, None),
        Action::Catalog { id, canvas } => {
            call(api, Method::GET, &canvas, Some(&id), Some("catalog"), None)
        }
        Action::Columns {
            id,
            canvas,
            schema,
            table,
        } => api.request_query(
            Method::GET,
            &[
                "api",
                "canvases",
                &canvas,
                "runtime",
                "connections",
                &id,
                "columns",
            ],
            None,
            true,
            &[("schema", schema), ("table", table)],
        ),
        Action::Rows { id, canvas, input } => call(
            api,
            Method::POST,
            &canvas,
            Some(&id),
            Some("rows"),
            Some(read_json(&input)?),
        ),
        Action::Query { id, canvas, input } => call(
            api,
            Method::POST,
            &canvas,
            Some(&id),
            Some("query"),
            Some(read_json(&input)?),
        ),
        Action::Job { id, canvas, cancel } => api.request(
            if cancel { Method::DELETE } else { Method::GET },
            &["api", "canvases", &canvas, "runtime", "db-jobs", &id],
            None,
            true,
        ),
        Action::Disconnect { id, canvas } => {
            call(api, Method::DELETE, &canvas, Some(&id), None, None)
        }
        Action::Access {
            id,
            canvas,
            user,
            allow,
        } => call(
            api,
            Method::POST,
            &canvas,
            Some(&id),
            Some("access"),
            Some(json!({"userId":user,"allow":allow})),
        ),
    }
}
