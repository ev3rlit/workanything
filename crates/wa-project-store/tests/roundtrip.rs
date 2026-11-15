use serde_json::json;
use wa_project_store::Project;

#[test]
fn native_roundtrip_korean_attachment_opaque_payload_and_rollback() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("project.wa");
    let project = Project::create(&path, "모바일", "iPad 실험").unwrap();
    let workspace = project.workspace().unwrap();
    let canvas = workspace["canvases"][0]["id"].as_str().unwrap();
    assert!(Project::open(&path).is_err());
    assert!(Project::create(&path, "overwrite", "iPad 실험").is_err());
    let asset = project
        .put_asset(canvas, "한글.txt", "text/plain", "첨부 원문".as_bytes())
        .unwrap();
    let command = serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"seed","operations":[{"type":"create","object":{"id":"note","kind":"sticky","title":"메모","x":1,"y":2,"width":200,"height":100,"z":0,"color":"#fff3a3","text":"한글 👋🏽","contentVersion":1,"data":{"future":{"nested":[1,"보존"]},"url":format!("personal-asset:{asset}")}}}]})).unwrap();
    let state = wa_core::command(&project.read(canvas).unwrap().0, &command)
        .unwrap()
        .0;
    let saved = project.save(canvas, &state, |_, _| Ok(())).unwrap();
    let patch = serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"patch","operations":[{"type":"patch","id":"note","changes":{"x":200}}]})).unwrap();
    let changed = wa_core::command(&saved.0, &patch).unwrap().0;
    assert!(project
        .save(canvas, &changed, |_, _| Err(
            wa_project_store::Error::Project("denied".into())
        ))
        .is_err());
    assert_eq!(project.read(canvas).unwrap(), saved);
    assert!(project.save(canvas, &[255; 20], |_, _| Ok(())).is_err());
    let canvas = canvas.to_owned();
    drop(project);
    let reopened = Project::open(&path).unwrap();
    assert_eq!(reopened.read(&canvas).unwrap(), saved);
    assert_eq!(reopened.asset(&asset).unwrap().1, "첨부 원문".as_bytes());
    let objects = wa_project_store::persisted_objects(&saved.0).unwrap();
    assert_eq!(objects[0].text, "한글 👋🏽");
    assert_eq!(objects[0].data["future"]["nested"][1], "보존");
}

#[test]
fn rejects_future_version_and_corruption_without_resetting_source() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("future.wa");
    drop(Project::create(&path, "원본", "iPad 실험").unwrap());
    let db = rusqlite::Connection::open(&path).unwrap();
    db.pragma_update(None, "user_version", 99).unwrap();
    drop(db);
    let before = std::fs::read(&path).unwrap();
    assert!(Project::open(&path).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), before);
    let corrupt = directory.path().join("corrupt.wa");
    std::fs::write(&corrupt, b"corrupt").unwrap();
    assert!(Project::open(&corrupt).is_err());
    assert_eq!(std::fs::read(&corrupt).unwrap(), b"corrupt");
}
