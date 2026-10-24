use crate::{
    api::{Api, Result},
    browser::save,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;
#[derive(Subcommand)]
pub enum Action {
    /// 실제 설치 언어·운영자 opt-in·프로세스 종료 조건. 실행은 별도 확인이 필요합니다.
    Capabilities,
    Preview {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        object: String,
        #[arg(long)]
        workspace: String,
        #[arg(long,value_parser=["javascript","python","bash"])]
        language: String,
        #[arg(long)]
        expected_revision: String,
        #[arg(long,default_value_t=10000,value_parser=clap::value_parser!(u64).range(1000..=30000))]
        timeout_ms: u64,
    },
    /// 출력은 개인 미리보기입니다. 공유 고정은 publish로 별도 승인합니다. OS sandbox가 아닙니다.
    Start {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        expected_revision: String,
        #[arg(long)]
        digest: String,
        #[arg(long, required = true)]
        confirm: bool,
    },
    Show {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    Cancel {
        id: String,
        #[arg(long)]
        canvas: String,
    },
    /// 실제 원문 결과를 새 공유 JSON 오브젝트로 고정. CAS·idempotency·개인 undo 공통 계약.
    Publish {
        id: String,
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        expected_revision: String,
        #[arg(long)]
        idempotency_key: String,
        #[arg(long, required = true)]
        confirm: bool,
    },
}
fn request(
    api: &Api,
    canvas: &str,
    id: &str,
    action: Option<&str>,
    body: Option<Value>,
) -> Result<Value> {
    let mut path = vec!["api", "canvases", canvas, "runtime", "code", id];
    if let Some(action) = action {
        path.push(action);
    }
    api.request(
        if body.is_some() {
            Method::POST
        } else {
            Method::GET
        },
        &path,
        body.as_ref(),
        true,
    )
}
pub fn run(api: &Api, action: Action) -> Result<Value> {
    match action {
        Action::Capabilities => api.request(Method::GET, &["api", "runtime", "code"], None, true),
        Action::Preview {
            canvas,
            object,
            workspace,
            language,
            expected_revision,
            timeout_ms,
        } => request(
            api,
            &canvas,
            "preview",
            None,
            Some(
                json!({"objectId":object,"workspaceId":workspace,"language":language,"expectedRevision":expected_revision,"timeoutMs":timeout_ms}),
            ),
        ),
        Action::Start {
            id,
            canvas,
            expected_revision,
            digest,
            confirm,
        } => request(
            api,
            &canvas,
            &id,
            Some("start"),
            Some(json!({"expectedRevision":expected_revision,"digest":digest,"confirm":confirm})),
        ),
        Action::Show { id, canvas, output } => {
            let mut value = request(api, &canvas, &id, None, None)?;
            if let Some(output) = output {
                let bytes = serde_json::to_vec_pretty(&value)
                    .map_err(|_| crate::api::Failure::local("실행 결과 JSON 직렬화 실패"))?;
                value["outputFile"] = save(&output, &bytes, false)?;
            }
            Ok(value)
        }
        Action::Cancel { id, canvas } => {
            request(api, &canvas, &id, Some("cancel"), Some(json!({})))
        }
        Action::Publish {
            id,
            canvas,
            expected_revision,
            idempotency_key,
            confirm,
        } => request(
            api,
            &canvas,
            &id,
            Some("publish"),
            Some(
                json!({"expectedRevision":expected_revision,"idempotencyKey":idempotency_key,"confirm":confirm}),
            ),
        ),
    }
}
