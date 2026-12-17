//! Work on the chosen canvas copy. All writes go through the normal command API.
use crate::api::{Api, Failure, Result};
use clap::Subcommand;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf};
use wa_core::{builtin_conversion, Command, Object, Operation};

#[derive(Subcommand)]
pub enum Action {
    /// 템플릿 종류와 오브젝트 목록을 조회합니다. --object로 선택한 데이터만 읽습니다.
    Inspect {
        #[arg(long)]
        canvas: String,
        #[arg(long)]
        object: Option<String>,
        /// 선택한 오브젝트의 JSON Pointer. 예: /data/ade/design 또는 /text
        #[arg(long, requires = "object")]
        path: Option<String>,
    },
    /// 지정한 사본의 필드들을 한 번에 수정합니다. 수정한 코드를 실행하지 않습니다.
    Edit {
        #[arg(long)]
        canvas: String,
        /// inspect로 읽은 revision. 충돌 시 최신 상태를 다시 확인합니다.
        #[arg(long)]
        expected_revision: String,
        /// JSON 배열 [{"id":"ID","path":"/data/ade/value","value":3}]. 문자열은 find를 추가하면 일치하는 한 곳만 바꿉니다.
        #[arg(long)]
        input: PathBuf,
        /// 변경을 저장하지 않고 대상과 형식을 검사합니다.
        #[arg(long)]
        dry_run: bool,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    id: String,
    path: String,
    value: Value,
    find: Option<String>,
}

fn roots(o: &Value) -> Vec<&'static str> {
    let mut paths = vec![];
    match o["kind"].as_str() {
        Some("code" | "markdown" | "html") => paths.push("/text"),
        Some("ui-screen") => paths.push("/data/progressiveUi"),
        Some("ui-design") => paths.push("/data/uiDesign"),
        Some("table") => paths.push("/data/table"),
        Some("ade") if o["data"]["ade"]["tool"] != "record" => paths.push("/data/ade"),
        _ => return paths,
    }
    paths.push("/title");
    paths
}

fn objects(state: &Value) -> Result<&[Value]> {
    state["objects"]
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| Failure::local("캔버스 오브젝트 목록을 읽지 못했습니다."))
}

fn inspect(state: &Value, id: Option<String>, path: Option<String>) -> Result<Value> {
    let items = objects(state)?;
    let origin = items
        .iter()
        .find(|o| o["kind"] == "canvas-info")
        .and_then(|o| o.pointer("/data/canvasTemplate/id"));
    let mut out = json!({"revision":state["revision"], "template":origin});
    if let Some(id) = id {
        let item = items
            .iter()
            .find(|o| o["id"] == id)
            .ok_or_else(|| Failure::input("대상 ID를 확인하세요."))?;
        out["id"] = json!(id);
        out["value"] = match path {
            Some(p) => item
                .pointer(&p)
                .ok_or_else(|| Failure::input("존재하지 않는 경로입니다."))?
                .clone(),
            None => item.clone(),
        };
    } else {
        let cards = items.iter().filter_map(|o| {
            let paths = roots(o);
            if paths.is_empty() {
                return None;
            }
            let ade = &o["data"]["ade"];
            Some(json!({
                "id": o["id"], "title": o["title"], "kind": o["kind"],
                "locked": o["data"]["locked"] == true, "paths": paths,
                "tool": ade["tool"], "view": ade["view"],
                "baseId": o.pointer("/data/uiDesign/baseId")
            }))
        });
        out["objects"] = Value::Array(cards.collect());
    }
    Ok(out)
}

fn change(item: &mut Value, edit: Edit) -> Result<()> {
    let p = edit.path.as_str();
    let allowed = roots(item).into_iter().any(|root| {
        if root == "/title" || root == "/text" {
            p == root
        } else {
            p.strip_prefix(root)
                .is_some_and(|tail| tail.starts_with('/'))
        }
    });
    if !allowed
        || item["data"]["locked"] == true
        || matches!(
            p,
            "/data/ade/tool"
                | "/data/ade/namespace"
                | "/data/ade/renderer"
                | "/data/ade/levelSource"
                | "/data/ade/levelSource/version"
                | "/data/ade/levelSource/files"
                | "/data/ade/entryId"
                | "/data/ade/sourceId"
                | "/data/ade/targetId"
                | "/data/uiDesign/baseId"
                | "/data/uiDesign/format"
        )
    {
        return Err(Failure::input("잠금 또는 변경할 수 없는 경로입니다."));
    }
    let slot = item
        .pointer_mut(p)
        .ok_or_else(|| Failure::input(format!("존재하지 않는 경로입니다 · {p}")))?;
    if let Some(needle) = edit.find {
        let text = slot
            .as_str()
            .ok_or_else(|| Failure::input("find 대상은 문자열이어야 합니다."))?;
        let replacement = edit
            .value
            .as_str()
            .ok_or_else(|| Failure::input("대체 값은 문자열이어야 합니다."))?;
        if needle.is_empty() || text.matches(&needle).count() != 1 {
            return Err(Failure::input(
                "find는 원문에서 정확히 한 번 일치해야 합니다.",
            ));
        }
        *slot = Value::String(text.replacen(&needle, replacement, 1));
    } else {
        if std::mem::discriminant(slot) != std::mem::discriminant(&edit.value) {
            return Err(Failure::input(format!("기존 값과 형식이 다릅니다 · {p}")));
        }
        *slot = edit.value;
    }
    Ok(())
}

fn prepare(state: &Value, revision: &str, edits: Vec<Edit>) -> Result<Vec<Operation>> {
    if state["revision"] != revision {
        return Err(Failure {
            code: "REVISION_CONFLICT".into(),
            message: "캔버스가 변경되었습니다. 다시 조회하세요.".into(),
            exit: 1,
            details: None,
        });
    }
    if edits.is_empty() || edits.len() > 256 {
        return Err(Failure::input("한 번에 1~256개 변경을 지정하세요."));
    }
    let items = objects(state)?;
    let mut draft = BTreeMap::new();
    for edit in edits {
        let item = items
            .iter()
            .find(|o| o["id"] == edit.id)
            .ok_or_else(|| Failure::input("대상 ID를 확인하세요."))?;
        let (_, next) = draft
            .entry(edit.id.clone())
            .or_insert_with(|| (item, item.clone()));
        change(next, edit)?;
    }
    let mut operations = vec![];
    let parse = |v| serde_json::from_value::<Object>(v).map_err(|e| Failure::input(e.to_string()));
    for (old, new) in draft.into_values() {
        if old == &new {
            continue;
        }
        // Preserve unrelated fields and the shared text identity, including UTF-16 offsets.
        operations.extend(
            builtin_conversion(&parse(old.clone())?, &parse(new)?)
                .map_err(|e| Failure::input(e.to_string()))?,
        );
    }
    Ok(operations)
}

pub fn run(api: &Api, action: Action) -> Result<Value> {
    match action {
        Action::Inspect {
            canvas,
            object,
            path,
        } => inspect(&crate::show(api, &canvas)?, object, path),
        Action::Edit {
            canvas,
            expected_revision,
            input,
            dry_run,
        } => {
            let edits = serde_json::from_value(crate::read_json(&input)?)
                .map_err(|e| Failure::input(e.to_string()))?;
            let state = crate::show(api, &canvas)?;
            let operations = prepare(&state, &expected_revision, edits)?;
            if dry_run || operations.is_empty() {
                return Ok(
                    json!({"revision":expected_revision,"dryRun":dry_run,"operations":operations.len(),"saved":false}),
                );
            }
            crate::apply(
                api,
                &canvas,
                Command {
                    protocol_version: 1,
                    schema_version: 1,
                    expected_revision: Some(expected_revision),
                    idempotency_key: uuid::Uuid::new_v4().to_string(),
                    operations,
                },
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> Value {
        json!({"revision":"r1","objects":[
            {"kind":"canvas-info","data":{"canvasTemplate":{"id":"ade-web"}}},
            {"kind":"html","id":"h","x":0,"y":0,"width":400,"height":300,"text":"🌙 abc abc","data":{"htmlExperience":"session"}},
            {"kind":"table","id":"t","title":"표","x":0,"y":0,"width":200,"height":150,"data":{"table":{"rows":{"r":{"cells":{"c":"1"}}}},"other":{"keep":true}}}
        ]})
    }
    fn edits(input: Value) -> Vec<Edit> {
        serde_json::from_value(input).unwrap()
    }
    #[test]
    fn compact_inspection_does_not_return_unselected_source() {
        let doc = state();
        let list = inspect(&doc, None, None).unwrap();
        assert_eq!(list["template"], "ade-web");
        assert_eq!(list["objects"].as_array().unwrap().len(), 2);
        assert!(!list.to_string().contains("abc"));
        let selection = inspect(&doc, Some("h".into()), Some("/text".into())).unwrap();
        assert_eq!(selection["value"], "🌙 abc abc");
    }
    #[test]
    fn multi_object_edit_preserves_other_fields_and_utf16_offsets() {
        let cmd = prepare(
            &state(),
            "r1",
            edits(json!([
                {"id":"h","path":"/text","find":"abc abc","value":"안녕"},
                {"id":"t","path":"/data/table/rows/r/cells/c","value":"7"},
                {"id":"t","path":"/title","value":"변경한 표"}
            ])),
        )
        .unwrap();
        assert!(matches!(
            cmd[0],
            Operation::TextDelete {
                index: 3,
                length: 7,
                ..
            }
        ));
        assert!(matches!(cmd[1], Operation::TextInsert { index: 3, .. }));
        let Operation::Patch { changes, .. } = &cmd[2] else {
            panic!("expected one data patch")
        };
        assert_eq!(changes["data"]["other"]["keep"], true);
        assert_eq!(changes["data"]["table"]["rows"]["r"]["cells"]["c"], "7");
        assert_eq!(changes["title"], "변경한 표");
    }
    #[test]
    fn invalid_batch_lock_ambiguous_match_or_stale_revision_cannot_write() {
        let mut doc = state();
        let input = json!([{"id":"h","path":"/text","value":"changed"}]);
        assert_eq!(
            prepare(&doc, "old", edits(input.clone())).unwrap_err().code,
            "REVISION_CONFLICT"
        );
        for bad in [
            json!({"id":"h","path":"/text","find":"abc","value":"x"}),
            json!({"id":"h","path":"/data/locked","value":false}),
            json!({"id":"t","path":"/data/table/missing","value":"x"}),
            json!({"id":"t","path":"/data/table/rows/r/cells/c","value":7}),
        ] {
            assert!(prepare(&doc, "r1", edits(json!([input[0], bad]))).is_err());
        }
        doc["objects"][1]["data"]["locked"] = json!(true);
        assert!(prepare(&doc, "r1", edits(input)).is_err());
    }
}
