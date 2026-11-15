use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use wa_project_store::Project;

pub fn snapshot(project: &Project, action: &str, payload: &Value) -> Result<Value, String> {
    let field = |key: &str| {
        payload[key]
            .as_str()
            .ok_or_else(|| format!("필수 입력: {key}"))
    };
    let result: wa_project_store::Result<Value> = (|| {
        match action {
            "readPersonalWorkspace" => project.workspace(),
            "readDocument" | "saveDocument" => {
                let id = field("id").map_err(wa_project_store::Error::Project)?;
                let (bytes, revision) = if action == "saveDocument" {
                    if field("state")
                        .map_err(wa_project_store::Error::Project)?
                        .len()
                        > 24 * 1024 * 1024
                    {
                        return Err(wa_project_store::Error::Project(
                            "문서 크기 제한 초과".into(),
                        ));
                    }
                    let state = STANDARD
                        .decode(field("state").map_err(wa_project_store::Error::Project)?)
                        .map_err(|e| wa_project_store::Error::Project(e.to_string()))?;
                    project.save(id, &state, |before, after| {
                        // This spike only edits existing sticky/text objects. Everything else is opaque.
                        if before.len() != after.len() {
                            return Err(wa_project_store::Error::Project(
                                "실험에서는 기존 오브젝트만 편집합니다".into(),
                            ));
                        }
                        for old in before {
                            let Some(new) = after.iter().find(|o| o.id == old.id) else {
                                return Err(wa_project_store::Error::Project(
                                    "오브젝트 삭제는 지원하지 않습니다".into(),
                                ));
                            };
                            let old = serde_json::to_value(old)?;
                            let mut new = serde_json::to_value(new)?;
                            if matches!(old["kind"].as_str(), Some("sticky" | "text")) {
                                for key in ["text", "x", "y"] {
                                    new[key] = old[key].clone();
                                }
                            }
                            if old != new {
                                return Err(wa_project_store::Error::Project(
                                    "미지원 내용은 원본 그대로 보존합니다".into(),
                                ));
                            }
                        }
                        Ok(())
                    })?
                } else {
                    project.read(id)?
                };
                Ok(
                    json!({"state":STANDARD.encode(&bytes),"revision":revision,"objects":wa_project_store::persisted_objects(&bytes)?}),
                )
            }
            "readPersonalAsset" => {
                let url = field("url").map_err(wa_project_store::Error::Project)?;
                let id = url
                    .strip_prefix("personal-asset:")
                    .ok_or_else(|| wa_project_store::Error::Project("첨부 주소 오류".into()))?;
                let (mime, bytes) = project.asset(id)?;
                Ok(json!({"mime":mime,"base64":STANDARD.encode(bytes)}))
            }
            _ => Err(wa_project_store::Error::Project(
                "실험에서 지원하지 않는 동작입니다".into(),
            )),
        }
    })();
    result.map_err(|e| e.to_string())
}

pub fn seed(project: &Project) -> Result<(), Box<dyn std::error::Error>> {
    let workspace = project.workspace()?;
    let canvas = workspace["canvases"][0]["id"]
        .as_str()
        .ok_or("캔버스 없음")?;
    let bytes = include_bytes!("../icons/32x32.png");
    let asset = project.put_asset(canvas, "workanything.png", "image/png", bytes)?;
    let object = |id: &str, kind: &str, x: i32, y: i32, text: &str, data: Value| json!({"type":"create","object":{"id":id,"kind":kind,"title":id,"x":x,"y":y,"width":320,"height":if kind=="image" {320} else {200},"z":0,"color":"#fff3a3","text":text,"data":data,"contentVersion":1}});
    let cmd = serde_json::from_value(
        json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"mobile-fixture","operations":[
            object("note","sticky",40,40,"iPad에서 한글을 입력하세요",json!({})),
            object("image","image",420,40,"",json!({"url":format!("personal-asset:{asset}"),"imageSize":{"width":32,"height":32,"sourceUrl":format!("personal-asset:{asset}")}})),
            object("opaque","plugin:future.card",40,300,"원본 보존",json!({"future":{"value":[1,2,3]}}))
        ]}),
    )?;
    let state = wa_core::command(&project.read(canvas)?.0, &cmd)?.0;
    project.save(canvas, &state, |_, _| Ok(()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn same_native_adapter_preserves_unsupported_objects_and_rejects_privileged_actions() {
        let dir = tempfile::tempdir().unwrap();
        let project = Project::create(&dir.path().join("test.wa"), "실험", "iPad 실험").unwrap();
        seed(&project).unwrap();
        let ws = snapshot(&project, "readPersonalWorkspace", &json!({})).unwrap();
        let id = ws["canvases"][0]["id"].as_str().unwrap();
        let before = snapshot(&project, "readDocument", &json!({"id":id})).unwrap();
        for (object, changes, allowed) in [
            ("note", json!({"x":120}), true),
            ("opaque", json!({"x":500}), false),
            (
                "image",
                json!({"data":{"url":"https://example.com/private"}}),
                false,
            ),
        ] {
            let saved = project.read(id).unwrap();
            let command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"test","operations":[{"type":"patch","id":object,"changes":changes}]})).unwrap();
            let next = wa_core::command(&saved.0, &command).unwrap().0;
            let result = snapshot(
                &project,
                "saveDocument",
                &json!({"id":id,"state":STANDARD.encode(next)}),
            );
            assert_eq!(result.is_ok(), allowed);
            if !allowed {
                assert_eq!(project.read(id).unwrap(), saved);
            }
        }
        let after = snapshot(&project, "readDocument", &json!({"id":id})).unwrap();
        assert_eq!(
            before["objects"]
                .as_array()
                .unwrap()
                .iter()
                .find(|o| o["id"] == "opaque"),
            after["objects"]
                .as_array()
                .unwrap()
                .iter()
                .find(|o| o["id"] == "opaque")
        );
        for action in [
            "command",
            "pluginRequest",
            "openProjectFile",
            "putPersonalAsset",
            "setProjectBindings",
        ] {
            assert!(snapshot(&project, action, &json!({})).is_err());
        }
    }
}
