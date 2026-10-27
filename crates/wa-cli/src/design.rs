//! UI design source operations through the same permission/revision/undo contract.
use crate::{
    api::{Api, Failure, Result},
    apply,
    plugins::write,
    read_json,
};
use clap::Subcommand;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use wa_core::{Command, Object, Operation};

#[derive(Subcommand)]
pub enum Action {
    /// 브라우저 개인 작업에서 발급한 일회용 파일로 연결합니다. 기존 팀 인증은 유지합니다.
    Connect {
        #[arg(long)]
        input: PathBuf,
    },
    /// 연결된 브라우저 창의 현재 개인 캔버스·연결 상태를 읽습니다.
    Status,
    /// 브라우저 CLI 연결을 종료합니다. 개인 문서는 삭제하지 않습니다.
    Disconnect,
    /// 앱에서 선택한 내부 요소와 공통 원문을 읽습니다. 여러 창은 임의로 고르지 않습니다.
    Selection {
        #[arg(long)]
        canvas: Option<String>,
        #[arg(long)]
        window: Option<String>,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// 자유 생성 ui-design 오브젝트 JSON(또는 배열)을 현재 캔버스에 추가합니다.
    Create {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        input: PathBuf,
    },
    /// selection 결과와 changes를 읽어 같은 요소에 바로 반영합니다. 값 충돌은 중단합니다.
    Apply {
        #[arg(long)]
        input: PathBuf,
        /// 공통 원문 대신 선택한 상태 변형에만 예외를 저장합니다. 명시적 요청에만 사용하세요.
        #[arg(long)]
        variant: bool,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Feedback {
    selection: Value,
    changes: serde_json::Map<String, Value>,
}
fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value[key]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| Failure::input(format!("{key} 값이 없습니다")))
}
fn command(api: &Api, canvas: &str, document: &Value, operations: Vec<Operation>) -> Result<Value> {
    let command = Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        // A new personal owner document has the valid baseline revision "".
        expected_revision: Some(
            document["revision"]
                .as_str()
                .ok_or_else(|| Failure::input("현재 문서 revision이 없습니다"))?
                .to_owned(),
        ),
        operations,
    };
    apply(api, canvas, command)
}
fn patched_object(
    document: &Value,
    selection: &Value,
    changes: &serde_json::Map<String, Value>,
    variant: bool,
) -> Result<Object> {
    if selection["format"] != "workanything.ui-design-selection.v1" {
        return Err(Failure::input("design selection의 실제 결과가 필요합니다"));
    }
    if changes.is_empty()
        || changes.keys().any(|key| {
            ![
                "tag",
                "name",
                "text",
                "className",
                "attrs",
                "style",
                "children",
                "when",
                "bind",
                "on",
            ]
            .contains(&key.as_str())
        })
    {
        return Err(Failure::input(
            "선택 요소의 명시된 필드만 변경할 수 있습니다. 범위 밖 변경은 먼저 질문하세요",
        ));
    }
    let id = field(
        selection,
        if variant {
            "objectId"
        } else {
            "sourceObjectId"
        },
    )?;
    let element_id = field(selection, "elementId")?;
    let value = document["objects"]
        .as_array()
        .and_then(|objects| objects.iter().find(|object| object["id"] == id))
        .ok_or_else(|| Failure::input("대상 시안이 삭제되었습니다"))?;
    let mut object: Object = serde_json::from_value(value.clone())
        .map_err(|_| Failure::input("대상 오브젝트 형식 오류"))?;
    if object.data["locked"] == true {
        return Err(Failure::input("잠긴 시안은 수정할 수 없습니다"));
    }
    let is_variant = variant && object.data["uiDesign"]["baseId"].is_string();
    let section = if is_variant { "overrides" } else { "elements" };
    let baseline = if is_variant {
        &selection["variant"]["overrides"][element_id]
    } else {
        &selection["element"]
    };
    let current = &object.data["uiDesign"][section][element_id];
    if !is_variant && !current.is_object() {
        return Err(Failure::input("선택 요소가 삭제되었습니다"));
    }
    let conflicts: Vec<_> = changes
        .keys()
        .filter(|key| current.get(*key) != baseline.get(*key))
        .cloned()
        .collect();
    if !conflicts.is_empty() {
        return Err(Failure {
            code: "UI_DESIGN_CONFLICT".into(),
            message: "선택 요소가 다른 작성자에 의해 수정되었습니다. 차이를 확인하고 질문하세요"
                .into(),
            exit: 4,
            details: Some(
                json!({"fields":conflicts,"base":baseline,"current":current,"requested":changes}),
            ),
        });
    }
    if !object.data["uiDesign"][section].is_object() {
        object.data["uiDesign"][section] = json!({});
    }
    if !object.data["uiDesign"][section][element_id].is_object() {
        object.data["uiDesign"][section][element_id] = json!({});
    }
    let target = object.data["uiDesign"][section][element_id]
        .as_object_mut()
        .unwrap();
    for (key, value) in changes {
        if value.is_null() {
            target.remove(key);
        } else {
            target.insert(key.clone(), value.clone());
        }
    }
    wa_core::validate_objects(std::slice::from_ref(&object))
        .map_err(|error| Failure::input(error.to_string()))?;
    Ok(object)
}
pub fn run(
    api: &Api,
    action: Action,
    path: &Path,
    config: &mut crate::config::Config,
    timeout: u64,
) -> Result<Value> {
    match action {
        Action::Connect { input } => {
            let descriptor = read_json(&input)?;
            if descriptor["format"] != "workanything.browser-design-link.v1" {
                return Err(Failure::input(
                    "브라우저가 발급한 CLI 연결 파일이 필요합니다",
                ));
            }
            let target = Api::new(field(&descriptor, "server")?, None, timeout)?;
            let paired = target.request(
                Method::POST,
                &["api", "ui-design", "browser", "pair"],
                Some(&json!({"id":descriptor["id"],"pairSecret":descriptor["pairSecret"]})),
                false,
            )?;
            config.browser_design = Some(crate::config::BrowserDesignLink {
                id: field(&paired, "id")?.into(),
                server: target.server.clone(),
                token: field(&paired, "token")?.into(),
            });
            crate::config::save(path, config)?;
            Ok(
                json!({"connected":true,"server":target.server,"canvasId":paired["canvasId"],"title":paired["title"],"storage":"browser-indexeddb","credentialSavedPrivately":true,"teamCredentialsUnchanged":true,"defaultFor":"design commands without explicit server/token/local-owner","modelCalled":false}),
            )
        }
        Action::Status => api.request(
            Method::GET,
            &["api", "ui-design", "browser", "status"],
            None,
            true,
        ),
        Action::Disconnect => {
            let link = config
                .browser_design
                .as_ref()
                .ok_or_else(|| Failure::input("저장된 브라우저 연결이 없습니다"))?;
            let target = Api::new(&link.server, Some(link.token.clone()), timeout)?;
            let result = target.request(
                Method::DELETE,
                &["api", "ui-design", "browser", &link.id],
                None,
                true,
            );
            config.browser_design = None;
            crate::config::save(path, config)?;
            match result {
                Ok(value) => Ok(value),
                Err(error) if error.exit == 3 => {
                    Ok(json!({"disconnected":true,"alreadyExpired":true,"documentDeleted":false}))
                }
                Err(error) => Err(error),
            }
        }
        Action::Selection {
            canvas,
            window,
            output,
        } => {
            let result =
                api.request(Method::GET, &["api", "ui-design", "selection"], None, true)?;
            let selections: Vec<_> = result["selections"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|selection| {
                    canvas
                        .as_ref()
                        .is_none_or(|id| selection["canvasId"] == *id)
                        && window
                            .as_ref()
                            .is_none_or(|id| selection["windowId"] == *id)
                })
                .cloned()
                .collect();
            if selections.len() != 1 {
                return Err(Failure { code:if selections.is_empty() {"NO_SELECTION"} else {"AMBIGUOUS_SELECTION"}.into(), message:if selections.is_empty() {"앱에서 UI 시안의 내부 요소를 선택하세요. 열린 창과 CLI의 저장 owner/계정이 같아야 합니다"} else {"여러 창의 선택이 있습니다. 작업할 문서 또는 창을 확인하세요"}.into(), exit:4, details:Some(json!({"selections":selections})) });
            }
            let selected = &selections[0];
            if selected.get("error").is_some() {
                return Err(Failure {
                    code: "SELECTION_GONE".into(),
                    message: "선택 대상이 변경되거나 삭제되었습니다. 다시 선택하세요".into(),
                    exit: 4,
                    details: Some(selected.clone()),
                });
            }
            if let Some(path) = output {
                write(&path, selected)?;
            }
            Ok(selected.clone())
        }
        Action::Create { canvas, input } => {
            let value = read_json(&input)?;
            let objects: Vec<Object> = serde_json::from_value(if value.is_array() {
                value
            } else {
                json!([value])
            })
            .map_err(|_| Failure::input("ui-design 오브젝트 또는 배열 JSON을 입력하세요"))?;
            if objects.is_empty() || objects.iter().any(|object| object.kind != "ui-design") {
                return Err(Failure::input(
                    "이 명령은 새 UI 시안만 추가합니다. 일반 문서는 기존 create 명령을 사용하세요",
                ));
            }
            wa_core::validate_objects(&objects)
                .map_err(|error| Failure::input(error.to_string()))?;
            let document = api.request(Method::GET, &["api", "canvases", &canvas], None, true)?;
            let ids: Vec<_> = objects.iter().map(|object| object.id.clone()).collect();
            let result = command(
                api,
                &canvas,
                &document,
                objects
                    .into_iter()
                    .map(|object| Operation::Create { object })
                    .collect(),
            )?;
            Ok(json!({"objectIds":ids,"result":result,"modelCalled":false}))
        }
        Action::Apply { input, variant } => {
            let feedback: Feedback = serde_json::from_value(read_json(&input)?).map_err(|_| {
                Failure::input("{selection: 조회결과, changes: 변경할필드} JSON을 입력하세요")
            })?;
            let canvas = field(&feedback.selection, "canvasId")?;
            let document = api.request(Method::GET, &["api", "canvases", canvas], None, true)?;
            let object =
                patched_object(&document, &feedback.selection, &feedback.changes, variant)?;
            let result = command(
                api,
                canvas,
                &document,
                vec![Operation::Patch {
                    id: object.id.clone(),
                    changes: serde_json::from_value(json!({"data":object.data})).unwrap(),
                }],
            )?;
            Ok(
                json!({"objectId":object.id,"elementId":feedback.selection["elementId"],"scope":if variant {"selected-state"} else {"responsive-source"},"result":result,"modelCalled":false,"automaticRetry":false}),
            )
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn feedback_preserves_other_authors_fields_and_rejects_target_conflicts() {
        let element = json!({"tag":"h1","text":"before","className":"text-xl"});
        let selection = json!({"format":"workanything.ui-design-selection.v1","sourceObjectId":"home","elementId":"title","element":element});
        let document = json!({"objects":[{"id":"home","kind":"ui-design","title":"Home","x":0,"y":0,"width":1440,"height":400,"z":0,"color":"white","text":"","data":{"uiDesign":{"format":"workanything.ui-design.v1","root":"title","elements":{"title":{"tag":"h1","text":"before","className":"text-3xl"}}}}}]});
        let changes = serde_json::from_value(json!({"text":"after"})).unwrap();
        let object = patched_object(&document, &selection, &changes, false).unwrap();
        assert_eq!(
            object.data["uiDesign"]["elements"]["title"]["className"],
            "text-3xl"
        );
        assert_eq!(
            object.data["uiDesign"]["elements"]["title"]["text"],
            "after"
        );
        assert!(patched_object(
            &document,
            &selection,
            &serde_json::from_value(json!({"className":"text-4xl"})).unwrap(),
            false
        )
        .is_err());
    }
}
