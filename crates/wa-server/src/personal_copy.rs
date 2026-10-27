//! Explicit personal-to-team copies. One durable transaction owns the document,
//! attachment bytes and retry receipt; logging in never invokes this route.
use crate::{auth, store, ApiError, ApiResult, App, Input};
use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::HeaderMap,
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS personal_copies(user_id TEXT NOT NULL REFERENCES users(id),project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,request_id TEXT NOT NULL,digest TEXT NOT NULL,canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,PRIMARY KEY(user_id,project_id,request_id));")?;
    Ok(())
}
pub fn router() -> Router<App> {
    Router::new()
        .route(
            "/projects/{id}/personal-copies",
            post(copy).layer(DefaultBodyLimit::max(40 * 1024 * 1024)),
        )
        .route("/projects/{id}/personal-copies/{request}", get(lookup))
}
async fn lookup(
    State(app): State<App>,
    h: HeaderMap,
    Path((project, request)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.role(&user, &project, true)?;
    let canvas:Option<Value>=s.db.query_row("SELECT c.id,c.title FROM personal_copies p JOIN canvases c ON c.id=p.canvas_id WHERE p.user_id=? AND p.project_id=? AND p.request_id=?",params![user,project,request],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"projectId":project}))).optional()?;
    Ok(Json(json!({"canvas":canvas,"reused":canvas.is_some()})))
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CopyInput {
    request_id: String,
    title: String,
    objects: Vec<wa_core::Object>,
    assets: Vec<Attachment>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Attachment {
    #[serde(rename = "ref")]
    reference: String,
    name: String,
    mime: String,
    base64: String,
}
async fn copy(
    State(app): State<App>,
    h: HeaderMap,
    Path(project): Path<String>,
    Input(input): Input<CopyInput>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(commit(&s, &user, &project, input)?))
}
fn rewrite(
    value: &mut Value,
    mapping: &HashMap<String, String>,
    seen: &mut HashSet<String>,
) -> ApiResult<()> {
    match value {
        Value::String(text) => {
            // Includes Markdown and CSS references, not just exact URL fields.
            for (source, target) in mapping {
                if text.contains(source) {
                    seen.insert(source.clone());
                    *text = text.replace(source, target);
                }
            }
            if text.contains("personal-asset:") {
                return Err(ApiError::bad(
                    "ASSET_MISSING",
                    "개인 첨부가 빠졌습니다. 원본에서 다시 공유하세요",
                ));
            }
        }
        Value::Array(items) => {
            for item in items {
                rewrite(item, mapping, seen)?;
            }
        }
        Value::Object(fields) => {
            if fields.get("kind").and_then(Value::as_str) == Some("ui-design") {
                let mut object: wa_core::Object =
                    serde_json::from_value(Value::Object(fields.clone())).map_err(|_| {
                        ApiError::bad("UI_DESIGN_ASSETS", "시안 자산 형식을 확인하세요")
                    })?;
                for reference in wa_core::ui_design::asset_references(&object) {
                    if mapping.contains_key(&reference) {
                        seen.insert(reference);
                    } else if reference.starts_with("personal-asset:") {
                        return Err(ApiError::bad(
                            "ASSET_MISSING",
                            "개인 시안 첨부가 빠졌습니다",
                        ));
                    }
                }
                wa_core::ui_design::remap_assets(&mut object, |reference| {
                    mapping
                        .get(reference)
                        .cloned()
                        .unwrap_or_else(|| reference.to_owned())
                });
                let design = object.data["uiDesign"].clone();
                let data = fields
                    .get_mut("data")
                    .and_then(Value::as_object_mut)
                    .ok_or_else(ApiError::internal)?;
                for (key, value) in data.iter_mut() {
                    if key != "uiDesign" {
                        rewrite(value, mapping, seen)?;
                    }
                }
                data.insert("uiDesign".into(), design);
                return Ok(());
            }
            let ui_screen = fields.get("kind").and_then(Value::as_str) == Some("ui-screen");
            if ui_screen {
                let mut object: wa_core::Object =
                    serde_json::from_value(Value::Object(fields.clone())).map_err(|_| {
                        ApiError::bad("UI_DESIGN_ASSETS", "UI 화면의 자산 문서 형식을 확인하세요")
                    })?;
                let references = wa_core::ui_design_assets::references(&object)
                    .map_err(|error| ApiError::bad("UI_DESIGN_ASSETS", &error.to_string()))?;
                for reference in references {
                    if mapping.contains_key(&reference) {
                        seen.insert(reference);
                    } else if reference.starts_with("personal-asset:") {
                        return Err(ApiError::bad(
                            "ASSET_MISSING",
                            "개인 디자인 규칙 첨부가 빠졌습니다. 원본에서 다시 공유하세요",
                        ));
                    }
                }
                wa_core::ui_design_assets::remap(&mut object, |reference| {
                    mapping
                        .get(reference)
                        .cloned()
                        .unwrap_or_else(|| reference.to_owned())
                })
                .map_err(|error| ApiError::bad("UI_DESIGN_ASSETS", &error.to_string()))?;
                if let Some(aliases) = object.data.get("designRuleAssets") {
                    fields
                        .get_mut("data")
                        .and_then(Value::as_object_mut)
                        .ok_or_else(|| {
                            ApiError::bad("UI_DESIGN_ASSETS", "UI 화면 데이터를 확인하세요")
                        })?
                        .insert("designRuleAssets".into(), aliases.clone());
                }
            }
            // Managed source is literal bytes; runtime assets belong to file metadata.
            // Rewriting asset-looking strings in code corrupts the shared file.
            let source_file = fields.get("kind").and_then(Value::as_str) == Some("html")
                || (fields.get("kind").and_then(Value::as_str) == Some("ide-file")
                    && fields
                        .get("data")
                        .and_then(|data| data.get("ideFile"))
                        .and_then(|file| file.get("namespace"))
                        .and_then(Value::as_str)
                        == Some(wa_core::canvas_ide::FILE_NAMESPACE));
            for (key, item) in fields.iter_mut() {
                if source_file && key == "text" {
                    continue;
                }
                if ui_screen && key == "data" {
                    if let Some(data) = item.as_object_mut() {
                        for (field, value) in data {
                            if !["designContext", "progressiveUi", "designRuleAssets"]
                                .contains(&field.as_str())
                            {
                                rewrite(value, mapping, seen)?;
                            }
                        }
                    }
                    continue;
                }
                rewrite(item, mapping, seen)?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn commit(s: &store::Store, user: &str, project: &str, input: CopyInput) -> ApiResult<Value> {
    store::valid_title(&input.title)?;
    uuid::Uuid::parse_str(&input.request_id)
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "공유 요청 ID를 확인하세요"))?;
    // Permission precedes receipt lookup, including retries after revocation.
    s.role(user, project, true)?;
    let digest = store::digest(&serde_json::to_vec(&input).map_err(|_| ApiError::internal())?);
    let tx = rusqlite::Transaction::new_unchecked(&s.db, rusqlite::TransactionBehavior::Immediate)?;
    let old: Option<(String, String)> = tx.query_row("SELECT digest,canvas_id FROM personal_copies WHERE user_id=? AND project_id=? AND request_id=?", params![user,project,input.request_id], |r| Ok((r.get(0)?,r.get(1)?))).optional()?;
    if let Some((previous, id)) = old {
        if previous != digest {
            return Err(ApiError::conflict(
                "IDEMPOTENCY_CONFLICT",
                "이미 처리한 공유 요청의 내용이 다릅니다. 기존 사본을 확인하세요",
            ));
        }
        return Ok(
            json!({"canvas":{"id":id,"title":input.title,"projectId":project},"reused":true}),
        );
    }
    if input.assets.len() > 256 {
        return Err(ApiError::bad("ASSET_LIMIT", "첨부 수가 너무 많습니다"));
    }
    let mut mapping = HashMap::new();
    for asset in &input.assets {
        let Some(id) = asset.reference.strip_prefix("personal-asset:") else {
            return Err(ApiError::bad(
                "ASSET_REFERENCE",
                "개인 첨부 주소가 아닙니다",
            ));
        };
        uuid::Uuid::parse_str(id)
            .map_err(|_| ApiError::bad("ASSET_REFERENCE", "개인 첨부 ID를 확인하세요"))?;
        if mapping.contains_key(&asset.reference)
            || asset.name.len() > 500
            || asset.mime.len() > 200
            || asset.mime.contains(['\r', '\n'])
        {
            return Err(ApiError::bad(
                "ASSET_REFERENCE",
                "중복 첨부 또는 잘못된 파일 정보입니다",
            ));
        }
        let bytes = STANDARD
            .decode(&asset.base64)
            .map_err(|_| ApiError::bad("ASSET_BYTES", "첨부 내용을 읽을 수 없습니다"))?;
        if bytes.len() > 16 * 1024 * 1024 {
            return Err(ApiError::bad(
                "ASSET_TOO_LARGE",
                "첨부파일은 최대 16MiB입니다",
            ));
        }
        let id = store::id();
        // Canonical SQLite copy works with the existing optional remote-storage
        // fallback reader, without a partial external upload before commit.
        tx.execute(
            "INSERT INTO assets VALUES(?,?,?,?,?,?)",
            params![id, project, asset.name, asset.mime, bytes, store::now()],
        )?;
        mapping.insert(asset.reference.clone(), format!("/api/assets/{id}"));
    }
    let mut objects = serde_json::to_value(&input.objects).map_err(|_| ApiError::internal())?;
    let mut seen = HashSet::new();
    rewrite(&mut objects, &mapping, &mut seen)?;
    if seen.len() != mapping.len() {
        return Err(ApiError::bad(
            "ASSET_UNUSED",
            "문서에서 사용하지 않는 첨부는 공유할 수 없습니다",
        ));
    }
    let mut objects: Vec<wa_core::Object> = serde_json::from_value(objects)
        .map_err(|_| ApiError::bad("VALIDATION_FAILED", "문서 형식을 확인하세요"))?;
    // Personal authors are not identities on the destination server. Preserve
    // provenance as unverified imported material, never as team votes/comments.
    for object in &mut objects {
        if let Some(review) = object
            .data
            .get_mut("review")
            .filter(|r| r["namespace"] == "workanything.review.v1")
        {
            let source = review.clone();
            *review = json!({"namespace":"workanything.review.v1","comments":{},"votes":{},"imported":{"source":"personal-copy","verified":false,"review":source}});
        }
    }
    wa_core::validate_objects(&objects)?;
    let canvas = store::id();
    let revision = store::id();
    let empty = wa_core::state(&wa_core::new_doc());
    let (state, _, objects) = wa_core::restore(&empty, &objects)?;
    crate::plugins::validate_change(&s.db, &canvas, &empty, &objects, None)?;
    crate::review::validate_change(&s.db, &canvas, user, &[], &objects, false)?;
    tx.execute(
        "INSERT INTO canvases VALUES(?,?,?,?,?,?)",
        params![
            canvas,
            project,
            input.title.trim(),
            state,
            revision,
            store::now()
        ],
    )?;
    tx.execute("INSERT INTO history(canvas_id,user_id,revision,reason,state,created) VALUES(?,?,?,'personal-copy',?,?)",params![canvas,user,revision,state,store::now()])?;
    tx.execute(
        "INSERT INTO personal_copies VALUES(?,?,?,?,?)",
        params![user, project, input.request_id, digest, canvas],
    )?;
    tx.commit()?;
    Ok(
        json!({"canvas":{"id":canvas,"title":input.title.trim(),"projectId":project},"reused":false}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ui_rule_asset_alias_targets_change_without_rewriting_hashed_source() {
        let original = "personal-asset:11111111-1111-4111-8111-111111111111";
        let current = "personal-asset:22222222-2222-4222-8222-222222222222";
        let text = format!("![문화센터]({original})\r\n");
        let context = json!({"format":"workanything.ui-design-context.v1","rules":{"rule":{"sourceRevision":null,"text":text,"sha256":store::digest(text.as_bytes())}}});
        let ui = json!({"catalog":{"version":"future"},"literal":current});
        let mut value = json!({"id":"ui","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"designContext":context,"progressiveUi":ui,"designRuleAssets":{"format":"workanything.ui-design-rule-assets.v1","aliases":{original:current}}}});
        let mut seen = HashSet::new();
        rewrite(
            &mut value,
            &HashMap::from([(current.into(), "/api/assets/copied-image".into())]),
            &mut seen,
        )
        .unwrap();
        assert_eq!(value["data"]["designContext"], context);
        assert_eq!(value["data"]["progressiveUi"], ui);
        assert_eq!(
            value["data"]["designRuleAssets"]["aliases"][original],
            "/api/assets/copied-image"
        );
        assert_eq!(seen, HashSet::from([current.into()]));
        let mut missing = json!({"id":"ui","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"designContext":context,"progressiveUi":ui}});
        assert_eq!(
            rewrite(&mut missing, &HashMap::new(), &mut HashSet::new())
                .unwrap_err()
                .code,
            "ASSET_MISSING"
        );
        missing["data"]["designContext"]["format"] = json!("workanything.ui-design-context.v2");
        assert_eq!(
            rewrite(&mut missing, &HashMap::new(), &mut HashSet::new())
                .unwrap_err()
                .code,
            "UI_DESIGN_ASSETS"
        );
    }
    fn input() -> CopyInput {
        serde_json::from_value(json!({"requestId":store::id(),"title":"개인 사본","objects":[{"id":"note","kind":"sticky","x":0,"y":0,"width":200,"height":150,"text":"원본 보존"}],"assets":[]})).unwrap()
    }
    #[test]
    fn personal_copy_atomic_retry_and_current_permission() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store::Store::open(&dir.path().join("test.db")).unwrap();
        let a = s
            .register("owner@example.test", "소유자", "test-password-123")
            .unwrap();
        let user = a["user"]["id"].as_str().unwrap();
        let p = s.create_project(user, "팀").unwrap();
        let project = p["project"]["id"].as_str().unwrap();
        let request = input();
        let saved = serde_json::to_value(&request).unwrap();
        let result = commit(&s, user, project, request).unwrap();
        let replay = commit(
            &s,
            user,
            project,
            serde_json::from_value(saved.clone()).unwrap(),
        )
        .unwrap();
        assert_eq!(result["canvas"]["id"], replay["canvas"]["id"]);
        assert_eq!(replay["reused"], true);
        let mut changed = saved.clone();
        changed["title"] = json!("변경");
        assert_eq!(
            commit(&s, user, project, serde_json::from_value(changed).unwrap())
                .unwrap_err()
                .code,
            "IDEMPOTENCY_CONFLICT"
        );
        s.db.execute(
            "UPDATE members SET role='viewer' WHERE project_id=?",
            [project],
        )
        .unwrap();
        assert!(commit(&s, user, project, serde_json::from_value(saved).unwrap()).is_err());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM canvases", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn missing_asset_rolls_back_document_and_attachments() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store::Store::open(&dir.path().join("test.db")).unwrap();
        let a = s
            .register("owner@example.test", "소유자", "test-password-123")
            .unwrap();
        let user = a["user"]["id"].as_str().unwrap();
        let p = s.create_project(user, "팀").unwrap();
        let project = p["project"]["id"].as_str().unwrap();
        let mut request = input();
        request.objects[0].text = "personal-asset:missing".into();
        request.assets.push(Attachment {
            reference: format!("personal-asset:{}", store::id()),
            name: "image".into(),
            mime: "image/png".into(),
            base64: STANDARD.encode(b"bytes"),
        });
        assert!(commit(&s, user, project, request).is_err());
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM assets", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            s.db.query_row("SELECT count(*) FROM canvases", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn managed_source_is_literal_and_binary_reference_is_copied() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = store::Store::open(&dir.path().join("test.db")).unwrap();
        let a = s
            .register("ide-owner@example.test", "소유자", "test-password-123")
            .unwrap();
        let user = a["user"]["id"].as_str().unwrap();
        let p = s.create_project(user, "팀").unwrap();
        let project = p["project"]["id"].as_str().unwrap();
        let reference = format!("personal-asset:{}", store::id());
        let literal = format!(
            "const example = '{reference}';\r\nconst unused = 'personal-asset:literal-only';"
        );
        let make = |id: &str, kind: &str, text: &str, data: Value| {
            serde_json::from_value::<wa_core::Object>(json!({"id":id,"kind":kind,"x":0,"y":0,"width":200,"height":150,"text":text,"data":data})).unwrap()
        };
        let request = CopyInput {
            request_id: store::id(),
            title: "관리형 프로젝트 사본".into(),
            objects: vec![
                make(
                    "managed-project",
                    "ide-project",
                    "",
                    json!({"ide":{"namespace":wa_core::canvas_ide::PROJECT_NAMESPACE,"version":1,"source":"managed","entries":{},"profiles":{"static":{"id":"static","kind":"web-static","version":1}}}}),
                ),
                make(
                    "source-file",
                    "ide-file",
                    &literal,
                    json!({"ideFile":{"namespace":wa_core::canvas_ide::FILE_NAMESPACE,"projectId":"managed-project","path":"src/main.js","mediaType":"text/javascript","encoding":"utf-8"}}),
                ),
                make(
                    "binary-file",
                    "ide-file",
                    "",
                    json!({"ideFile":{"namespace":wa_core::canvas_ide::FILE_NAMESPACE,"projectId":"managed-project","path":"assets/a.bin","mediaType":"application/octet-stream","encoding":"binary","assetRef":reference}}),
                ),
            ],
            assets: vec![Attachment {
                reference,
                name: "a.bin".into(),
                mime: "application/octet-stream".into(),
                base64: STANDARD.encode(b"source bytes"),
            }],
        };
        let result = commit(&s, user, project, request).unwrap();
        let document = s
            .canvas(user, result["canvas"]["id"].as_str().unwrap())
            .unwrap();
        let objects = document["objects"].as_array().unwrap();
        assert_eq!(
            objects.iter().find(|o| o["id"] == "source-file").unwrap()["text"],
            literal
        );
        assert!(
            objects.iter().find(|o| o["id"] == "binary-file").unwrap()["data"]["ideFile"]
                ["assetRef"]
                .as_str()
                .unwrap()
                .starts_with("/api/assets/")
        );
    }
}
