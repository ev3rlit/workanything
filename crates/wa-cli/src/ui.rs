//! Explicit file proposals and the same scoped command used by the app. No model execution.
use crate::{
    api::{Api, Failure, Result},
    apply,
    plugins::write,
    read_json,
};
use clap::{Subcommand, ValueEnum};
use reqwest::Method;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use wa_core::{Command, Object, Operation, UiChangeScope, UiScopedChangeV1, UiScopedCreateOptions};

#[derive(Clone, ValueEnum)]
pub enum Scope {
    Text,
    Layout,
    Style,
    Elements,
    Screen,
    /// 개인 초안의 원래 정본→최종 후보 누적 변경을 명시 검토합니다. 생성 요청 범위가 아닙니다.
    Accumulated,
}
impl From<&Scope> for UiChangeScope {
    fn from(value: &Scope) -> Self {
        match value {
            Scope::Text => Self::Text,
            Scope::Layout => Self::Layout,
            Scope::Style => Self::Style,
            Scope::Elements => Self::Elements,
            Scope::Screen => Self::Screen,
            Scope::Accumulated => Self::Accumulated,
        }
    }
}
#[derive(Subcommand)]
pub enum Action {
    /// 지정한 두 전체 UiScreen JSON에서만 제안합니다. 서버·설정·checkout·모델을 읽거나 실행하지 않습니다.
    #[command(
        long_about = "명시한 --base/--candidate 전체 UiScreen JSON만 읽어 앱과 같은 uiApply 변경안을 만듭니다. children은 외부 배열 형식입니다. --output은 0600 새 파일이며 기존 파일을 덮어쓰지 않습니다. 모델의 UiSpec 출력 자체는 명령이 아닙니다. 기준 문서와 합쳐 candidate를 만든 뒤 범위 위반을 검토하세요."
    )]
    Propose {
        #[arg(long)]
        base: PathBuf,
        #[arg(long)]
        candidate: PathBuf,
        #[arg(long)]
        object: String,
        #[arg(long, value_enum)]
        scope: Scope,
        /// elements 범위는 기준 subtree ID가 필요합니다. 생략한 text/layout/style은 화면 전체가 대상입니다.
        #[arg(long = "element", num_args = 1..)]
        elements: Vec<String>,
        #[arg(long)]
        request_id: Option<String>,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 서버의 현재 권한·revision을 조회해 해당 대상의 값·충돌만 출력합니다. 변경하지 않습니다.
    Review {
        #[arg(long)]
        canvas: String,
        /// uiApply Operation 또는 workanything.ui-scoped-change.v1. 모델 출력·공개 prompt·개인 복구 bundle과 다릅니다.
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 현재 값을 다시 조회·검토한 뒤 한 uiApply 명령으로 적용합니다. 자동 재시도·모델 호출·다른 서버 전환 없음.
    Apply {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
}

/** Called before the generic CLI config/owner/auth setup. */
pub fn offline(action: &Action) -> Option<Result<Value>> {
    let Action::Propose {
        base,
        candidate,
        object,
        scope,
        elements,
        request_id,
        output,
    } = action
    else {
        return None;
    };
    Some((|| {
        if base == Path::new("-") && candidate == Path::new("-") {
            return Err(Failure::input(
                "base와 candidate를 동시에 stdin으로 읽을 수 없습니다. 한쪽은 파일로 지정하세요",
            ));
        }
        let proposal = wa_core::create_ui_scoped_change(
            &read_json(base)?,
            &read_json(candidate)?,
            UiScopedCreateOptions {
                request_id: request_id
                    .clone()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                object_id: object.clone(),
                scope: scope.into(),
                element_ids: elements.clone(),
            },
        )
        .map_err(|error| Failure::input(error.to_string()))?;
        let operation = serde_json::to_value(Operation::UiApply {
            id: object.clone(),
            change: proposal.change,
            design_context: None,
            foundation: None,
            source_guard: None,
        })
        .map_err(|_| Failure::local("제안 직렬화 실패"))?;
        if let Some(path) = output {
            write(path, &operation)?;
        }
        Ok(
            json!({"offline":true,"serverContacted":false,"modelCalled":false,"valid":proposal.violations.is_empty(),"violations":proposal.violations,"operation":operation,"output":output}),
        )
    })())
}
fn proposal(path: &Path) -> Result<Operation> {
    let value = read_json(path)?;
    let operation = if value["format"] == "workanything.ui-scoped-change.v1" {
        let change: UiScopedChangeV1 = serde_json::from_value(value)
            .map_err(|_| Failure::input("부분 변경안의 필드·버전을 확인하세요"))?;
        Operation::UiApply {
            id: change.target_object_id.clone(),
            change,
            design_context: None,
            foundation: None,
            source_guard: None,
        }
    } else {
        serde_json::from_value(value).map_err(|_| Failure::input("uiApply Operation 또는 부분 변경안 JSON만 지원합니다. 모델 출력·생성 prompt·개인 복구 자료를 명령으로 적용하지 마세요"))?
    };
    let Operation::UiApply { id, change, .. } = &operation else {
        return Err(Failure::input("uiApply Operation만 지원합니다"));
    };
    if id != &change.target_object_id {
        return Err(Failure::input("Operation과 변경안의 대상 ID가 다릅니다"));
    }
    Ok(operation)
}
fn inspect(api: &Api, canvas: &str, operation: &Operation) -> Result<(Value, Value)> {
    let Operation::UiApply {
        id,
        change,
        design_context,
        foundation,
        source_guard,
    } = operation
    else {
        unreachable!()
    };
    let document = api.request(Method::GET, &["api", "canvases", canvas], None, true)?;
    let current = document["objects"]
        .as_array()
        .and_then(|objects| objects.iter().find(|object| object["id"] == *id))
        .ok_or_else(|| Failure::input("대상 오브젝트가 삭제되었거나 현재 문서에 없습니다"))?;
    let object: Object = serde_json::from_value(current.clone())
        .map_err(|_| Failure::local("서버 대상 오브젝트 형식 오류"))?;
    let review = wa_core::review_ui_scoped_change(&object, change, design_context.as_ref());
    let mut foundation_conflicts = Vec::new();
    if let Err(error) = wa_core::design_foundation::check_change(
        &object,
        foundation.as_ref(),
        source_guard.as_ref(),
    ) {
        foundation_conflicts.push(error.to_string());
    }
    if let Some(guard) = source_guard {
        let source = document["objects"]
            .as_array()
            .and_then(|objects| objects.iter().find(|value| value["id"] == guard.id));
        match source {
            Some(value) => {
                let source: Object = serde_json::from_value(value.clone())
                    .map_err(|_| Failure::local("디자인 원문 오브젝트 형식 오류"))?;
                if let Err(error) = wa_core::design_foundation::verify_source(&source, guard) {
                    foundation_conflicts.push(error.to_string());
                }
            }
            None => {
                foundation_conflicts.push("디자인 원문이 삭제되었거나 현재 문서에 없습니다".into())
            }
        }
    }
    let result = json!({"canvasId":canvas,"objectId":id,"screenId":change.target_screen_id,"requestId":change.request_id,"scope":change.scope,"revision":document["revision"],"role":document["role"],"valid":review.conflicts.is_empty() && foundation_conflicts.is_empty(),"changes":review.changes,"conflicts":review.conflicts,"foundationConflicts":foundation_conflicts,"modelCalled":false,"mutated":false});
    Ok((document, result))
}
pub fn run(api: &Api, action: Action) -> Result<Value> {
    match action {
        action @ Action::Propose { .. } => offline(&action).unwrap(),
        Action::Review {
            canvas,
            input,
            output,
        } => {
            let operation = proposal(&input)?;
            let (_, result) = inspect(api, &canvas, &operation)?;
            if let Some(path) = output {
                write(&path, &result)?;
            }
            Ok(result)
        }
        Action::Apply { canvas, input } => {
            let operation = proposal(&input)?;
            let (document, review) = inspect(api, &canvas, &operation)?;
            if review["valid"] != true {
                return Err(Failure {
                    code: "UI_SCOPE_CONFLICT".into(),
                    message: "기준·범위·현재 값이 다릅니다. 제안을 보존하고 충돌을 다시 검토하세요"
                        .into(),
                    exit: 4,
                    details: Some(review),
                });
            }
            if !matches!(document["role"].as_str(), Some("admin" | "editor")) {
                return Err(Failure {
                    code: "FORBIDDEN".into(),
                    message: "현재 문서의 편집 권한이 필요합니다".into(),
                    exit: 3,
                    details: None,
                });
            }
            let revision = document["revision"]
                .as_str()
                .ok_or_else(|| Failure::local("현재 서버 revision이 없습니다"))?;
            let command = Command {
                protocol_version: 1,
                schema_version: 1,
                idempotency_key: uuid::Uuid::new_v4().to_string(),
                expected_revision: Some(revision.into()),
                operations: vec![operation],
            };
            let result = apply(api, &canvas, command)?;
            Ok(
                json!({"canvasId":canvas,"objectId":review["objectId"],"requestId":review["requestId"],"operation":"uiApply","submitted":true,"revision":result["revision"],"idempotencyKey":result["idempotencyKey"],"storage":result["storage"],"peerDisplay":"not-observed","modelCalled":false,"automaticRetry":false}),
            )
        }
    }
}
