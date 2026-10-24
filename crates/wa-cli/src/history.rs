use crate::{
    api::{Api, Failure, Result},
    apply,
    plugins::write,
    read_json,
};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Subcommand)]
pub enum HistoryAction {
    List {
        #[arg(long)]
        canvas: String,
    },
    Show {
        #[arg(long)]
        canvas: String,
        revision: String,
    },
    /// 저장 이력과 현재 문서의 diff 및 미확인 복원 command를 출력합니다.
    Preview {
        #[arg(long)]
        canvas: String,
        revision: String,
        #[arg(long)]
        reason: String,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 검토한 preview만 관리자 확인 후 공통 command API에 적용합니다.
    Restore {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        confirm: bool,
    },
}
pub fn run(api: &Api, action: HistoryAction) -> Result<Value> {
    match action {
        HistoryAction::List { canvas } => api.request(
            Method::GET,
            &["api", "canvases", &canvas, "history"],
            None,
            true,
        ),
        HistoryAction::Show { canvas, revision } => api.request(
            Method::GET,
            &["api", "canvases", &canvas, "history", &revision],
            None,
            true,
        ),
        HistoryAction::Preview {
            canvas,
            revision,
            reason,
            output,
        } => {
            let value = api.request(
                Method::POST,
                &["api", "canvases", &canvas, "history", &revision, "preview"],
                Some(&json!({"reason":reason})),
                true,
            )?;
            if let Some(path) = output {
                write(&path, &value)?;
                Ok(
                    json!({"output":path,"sourceRevision":revision,"currentRevision":value["currentRevision"],"changes":value["changes"]}),
                )
            } else {
                Ok(value)
            }
        }
        HistoryAction::Restore {
            canvas,
            input,
            confirm,
        } => {
            if !confirm {
                return Err(Failure::input(
                    "preview diff 검토 후 --confirm을 명시하세요",
                ));
            }
            let input = read_json(&input)?;
            let mut command: wa_core::Command =
                serde_json::from_value(input.get("command").unwrap_or(&input).clone())
                    .map_err(|_| Failure::input("history preview command 형식 오류"))?;
            let [wa_core::Operation::Restore { confirm, .. }] = command.operations.as_mut_slice()
            else {
                return Err(Failure::input("단독 restore command만 허용합니다"));
            };
            *confirm = true;
            apply(api, &canvas, command)
        }
    }
}
