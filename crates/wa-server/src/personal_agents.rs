//! Account-free agent jobs. The existing CLI worker owns model credentials and
//! execution; the private document owner owns frozen context, review and apply.
use crate::{agents, personal_owner as owner, store, ApiError, ApiResult, App};
use axum::{
    body::to_bytes,
    extract::{FromRequestParts, Path, Request, State},
    http::Method,
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{collections::BTreeSet, sync::Arc};
use wa_core::{Command, Object};

const ADAPTERS: &str = "agents.adapters";
const SKILLS: &str = "agents.skills";
const RUNS: &str = "agents.runs";
const RECEIPTS: &str = "agents.receipts";
fn bad(message: &str) -> ApiError {
    ApiError::bad("AGENT_VALIDATION", message)
}
fn text<'a>(value: &'a Value, key: &str, max: usize) -> ApiResult<&'a str> {
    value[key]
        .as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= max)
        .ok_or_else(|| bad("필수 입력과 길이 제한을 확인하세요"))
}
fn strings(value: &Value, key: &str, max: usize) -> ApiResult<Vec<String>> {
    if value[key].is_null() {
        return Ok(vec![]);
    }
    let items: Vec<String> =
        serde_json::from_value(value[key].clone()).map_err(|_| bad("문맥 ID 배열을 확인하세요"))?;
    if items.len() > max || items.iter().any(|id| id.is_empty() || id.len() > 128) {
        return Err(bad("문맥 ID 수와 길이 제한을 확인하세요"));
    }
    Ok(items)
}
fn key(value: &str) -> ApiResult<()> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
    {
        return Err(bad("식별자 형식 오류"));
    }
    Ok(())
}
fn canvas(db: &Connection, id: &str) -> ApiResult<Value> {
    owner::execute_uncommitted(db, "documentContext", &json!({"id":id}))
}
fn worker(db: &Connection) -> ApiResult<String> {
    owner::execute_uncommitted(db, "personalAuth", &Value::Null)?["user"]["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(ApiError::internal)
}
fn adapter(db: &Connection, id: &str) -> ApiResult<Value> {
    owner::get(db, ADAPTERS, id)?.ok_or_else(ApiError::not_found)
}
fn save_job(db: &Connection, job: &mut Value) -> ApiResult<()> {
    job["updatedAt"] = json!(store::now());
    owner::put(db, RUNS, text(job, "id", 128)?, job)
}
fn expire(db: &Connection) -> ApiResult<()> {
    for mut job in owner::all(db, RUNS)? {
        if job["status"] == "running" && job["leaseUntil"].as_i64().unwrap_or(0) < store::now() {
            job["status"] = json!("interrupted");
            job["leaseHash"] = Value::Null;
            save_job(db, &mut job)?;
        }
    }
    Ok(())
}
pub fn initialize(db: &Connection) -> ApiResult<()> {
    for mut job in owner::all(db, RUNS)? {
        if matches!(job["status"].as_str(), Some("queued" | "running")) {
            job["status"] = json!("interrupted");
            job["leaseHash"] = Value::Null;
            save_job(db, &mut job)?;
        }
    }
    Ok(())
}
pub(crate) fn remove_canvas(db: &Connection, canvas: &str) -> ApiResult<()> {
    for bucket in [RUNS, RECEIPTS] {
        for value in owner::all(db, bucket)? {
            if value["canvasId"] == canvas {
                let id = if bucket == RUNS {
                    text(&value, "id", 128)?
                } else {
                    text(&value, "receiptKey", 1024)?
                };
                delete(db, bucket, id)?;
            }
        }
    }
    Ok(())
}
fn job(db: &Connection, id: &str) -> ApiResult<Value> {
    expire(db)?;
    let job = owner::get(db, RUNS, id)?.ok_or_else(ApiError::not_found)?;
    canvas(db, text(&job, "canvasId", 128)?)?;
    Ok(job)
}
fn public_job(mut job: Value) -> Value {
    job.as_object_mut().unwrap().remove("leaseHash");
    job
}

/// A capability-gated branch before the existing team agent routes. Ordinary
/// team requests retain their existing authentication and storage implementation.
pub async fn dispatch(State(app): State<App>, request: Request, next: Next) -> Response {
    let path = request
        .uri()
        .path()
        .strip_prefix("/api/agents/")
        .map(str::to_owned);
    let capability = request.extensions().get::<Arc<owner::Capability>>();
    if path.is_none() || !owner::authorized(capability.map(AsRef::as_ref), request.headers()) {
        return next.run(request).await;
    }
    let mut path = path.unwrap();
    let method = request.method().clone();
    let query = request.uri().query().unwrap_or("").to_owned();
    let project_session = request
        .headers()
        .get("x-wa-project-session")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let (mut parts, body) = request.into_parts();
    if let Ok(Path(parameters)) =
        Path::<std::collections::HashMap<String, String>>::from_request_parts(&mut parts, &app)
            .await
    {
        if let Some(id) = parameters.get("id") {
            if id.contains(['/', '\\', '\0']) {
                return bad("식별자 경로 형식 오류").into_response();
            }
            let mut segments: Vec<_> = path.split('/').map(str::to_owned).collect();
            if segments.len() > 1 {
                segments[1] = id.clone();
                path = segments.join("/");
            }
        }
    }
    let body = match to_bytes(body, 12 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => return bad("에이전트 요청 크기 제한 초과").into_response(),
    };
    let input = if body.is_empty() {
        Value::Null
    } else {
        match serde_json::from_slice(&body) {
            Ok(value) => value,
            Err(_) => return bad("에이전트 요청 JSON 형식 오류").into_response(),
        }
    };
    let result = (|| {
        let s = app.store.lock().unwrap();
        let db = s
            .project_files
            .connection(project_session.as_deref())?
            .unwrap_or(&s.db);
        let tx = db.unchecked_transaction()?;
        let user = worker(db)?;
        let result = execute(db, &user, &method, &path, &query, &input)?;
        tx.commit()?;
        s.project_files.committed(project_session.as_deref());
        Ok::<_, ApiError>(Json(result))
    })();
    result.into_response()
}
fn query(query: &str, name: &str) -> Option<String> {
    reqwest::Url::parse(&format!("http://localhost/?{query}"))
        .ok()?
        .query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}
fn delete(db: &Connection, bucket: &str, id: &str) -> ApiResult<()> {
    let (table, bucket) = crate::project_files::record_location(db, bucket, id);
    db.execute(
        &format!("DELETE FROM {table} WHERE bucket=? AND id=?"),
        params![bucket, id],
    )?;
    Ok(())
}
fn personal_refs(value: &Value, refs: &mut BTreeSet<String>) -> ApiResult<()> {
    match value {
        Value::String(value) => {
            for part in value.split("personal-asset:").skip(1) {
                if let Some(id) = part
                    .get(..36)
                    .filter(|id| uuid::Uuid::parse_str(id).is_ok())
                {
                    refs.insert(format!("personal-asset:{id}"));
                }
            }
        }
        Value::Array(values) => {
            for value in values {
                personal_refs(value, refs)?;
            }
        }
        Value::Object(values) => {
            if values.get("kind").and_then(Value::as_str) == Some("ui-design") {
                let object: Object = serde_json::from_value(value.clone()).map_err(|_| {
                    ApiError::bad("UI_DESIGN_ASSETS", "시안 자산 형식을 확인하세요")
                })?;
                for reference in wa_core::ui_design::asset_references(&object) {
                    personal_refs(&Value::String(reference), refs)?;
                }
                for (key, value) in object.data.as_object().into_iter().flatten() {
                    if key != "uiDesign" {
                        personal_refs(value, refs)?;
                    }
                }
                return Ok(());
            }
            let ui_screen = values.get("kind").and_then(Value::as_str) == Some("ui-screen");
            if ui_screen {
                let object: Object = serde_json::from_value(value.clone()).map_err(|_| {
                    ApiError::bad("UI_DESIGN_ASSETS", "UI 화면의 자산 문서 형식을 확인하세요")
                })?;
                for reference in wa_core::ui_design_assets::references(&object)
                    .map_err(|error| ApiError::bad("UI_DESIGN_ASSETS", &error.to_string()))?
                {
                    personal_refs(&Value::String(reference), refs)?;
                }
            }
            for (key, value) in values {
                if ui_screen && key == "data" {
                    if let Some(data) = value.as_object() {
                        for (field, value) in data {
                            if !["designContext", "progressiveUi", "designRuleAssets"]
                                .contains(&field.as_str())
                            {
                                personal_refs(value, refs)?;
                            }
                        }
                    }
                    continue;
                }
                personal_refs(value, refs)?;
            }
        }
        _ => (),
    }
    Ok(())
}
fn context(db: &Connection, input: &Value) -> ApiResult<Value> {
    let current = canvas(db, text(input, "canvasId", 128)?)?;
    let all: Vec<Object> =
        serde_json::from_value(current["objects"].clone()).map_err(|_| ApiError::internal())?;
    let scope = wa_core::scoped_context(&all, &strings(input, "ids", 200)?)?;
    let mut value = serde_json::to_value(scope).map_err(|_| ApiError::internal())?;
    value["revision"] = current["revision"].clone();
    let mut refs = BTreeSet::new();
    personal_refs(&value["objects"], &mut refs)?;
    let mut assets = vec![];
    for reference in refs {
        let id = reference.trim_start_matches("personal-asset:");
        let row: Option<(String, String, i64)> = db
            .query_row(
                "SELECT name,mime,length(bytes) FROM personal_assets WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        assets.push(match row { Some((name,mime,size)) => json!({"id":id,"ref":reference,"name":name,"mime":mime,"bytes":size,"available":true}), None => json!({"ref":reference,"available":false}) });
    }
    value["assets"] = json!(assets);
    Ok(value)
}
fn create(db: &Connection, user: &str, input: &Value, external: bool) -> ApiResult<Value> {
    let id = text(input, "id", 128)?;
    key(id)?;
    let digest = store::digest(input.to_string().as_bytes());
    if let Some(old) = owner::get(db, RUNS, id)? {
        if old["requestDigest"] != digest {
            return Err(ApiError::conflict(
                "IDEMPOTENCY_CONFLICT",
                "같은 작업 ID에 다른 요청이 있습니다",
            ));
        }
        return job(db, id);
    }
    let prompt = text(input, "prompt", 20000)?;
    let a = adapter(db, text(input, "adapterId", 128)?)?;
    if (a["transport"] == "external") != external {
        return Err(bad("외부 에이전트 제안과 장치 worker 요청을 구분하세요"));
    }
    let mode = input["mode"].as_str().unwrap_or("edit");
    if !matches!(mode, "edit" | "designToCode" | "codeToDesign") {
        return Err(bad("작업 종류를 확인하세요"));
    }
    if let Some(reasoning) = input["reasoning"].as_str() {
        if a["reasoning"] != true || !matches!(reasoning, "low" | "medium" | "high") {
            return Err(bad("선택한 어댑터가 지원하지 않는 reasoning 설정입니다"));
        }
    }
    let mut scope = context(db, input)?;
    let files = input["files"].as_array().cloned().unwrap_or_default();
    if files.len() > 8 {
        return Err(bad("추가 파일은 8개까지입니다"));
    }
    let mut scoped_files = vec![];
    for file in files {
        let name = text(&file, "name", 160)?;
        let body = file["text"]
            .as_str()
            .filter(|s| s.len() <= 65536)
            .ok_or_else(|| bad("파일은 64KiB 이하 UTF-8 내용이어야 합니다"))?;
        if name.contains(['/', '\\']) {
            return Err(bad("파일에는 논리 이름만 전달하세요"));
        }
        scoped_files.push(json!({"name":name,"text":body,"sha256":store::digest(body.as_bytes())}));
    }
    scope["files"] = json!(scoped_files);
    let mut images = vec![];
    for id in strings(input, "imageIds", 4)? {
        if a["vision"] != true
            || !scope["assets"]
                .as_array()
                .unwrap()
                .iter()
                .any(|asset| asset["id"] == id && asset["available"] == true)
        {
            return Err(bad("선택 문맥의 이미지와 이미지 지원 모델을 확인하세요"));
        }
        let (mime, bytes): (String, Vec<u8>) = db.query_row(
            "SELECT mime,bytes FROM personal_assets WHERE id=?",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp")
            || bytes.len() > 2 * 1024 * 1024
        {
            return Err(bad("이미지는 PNG/JPEG/WebP, 파일별 2MiB 이하여야 합니다"));
        }
        images.push(json!({"id":id,"mime":mime,"base64":STANDARD.encode(&bytes),"sha256":store::digest(&bytes)}));
    }
    scope["images"] = json!(images);
    scope["skill"] = if let Some(id) = input["skillId"].as_str() {
        let skill = owner::get(db, SKILLS, id)?.ok_or_else(ApiError::not_found)?;
        let current = canvas(db, text(input, "canvasId", 128)?)?;
        if !skill["projectId"].is_null() && skill["projectId"] != current["projectId"] {
            return Err(bad("선택한 개인 프로젝트의 skill이 아닙니다"));
        }
        skill
    } else {
        Value::Null
    };
    if json!({"objects":scope["objects"],"files":scope["files"]})
        .to_string()
        .len()
        > 512 * 1024
    {
        return Err(bad("선택 문맥은 512KiB 이하여야 합니다"));
    }
    if owner::all(db, RUNS)?
        .iter()
        .filter(|r| matches!(r["status"].as_str(), Some("queued" | "running")))
        .count()
        >= 8
    {
        return Err(bad("동시에 대기·실행하는 작업은 8개까지입니다"));
    }
    for (field, max) in [
        ("sessionId", 128),
        ("sessionName", 100),
        ("taskRole", 80),
        ("alternativeGroup", 128),
    ] {
        if input[field].as_str().is_some_and(|v| v.len() > max) {
            return Err(bad("작업 이름과 역할 길이를 확인하세요"));
        }
    }
    let mut job = json!({"id":id,"owner":user,"canvasId":input["canvasId"],"adapterId":input["adapterId"],"adapter":a,"prompt":prompt,"mode":mode,"reasoning":input["reasoning"],"alternativeGroup":input["alternativeGroup"],"sessionId":input["sessionId"].as_str().unwrap_or(id),"sessionName":input["sessionName"].as_str().unwrap_or("개인 캔버스 작업"),"taskRole":input["taskRole"].as_str().unwrap_or("작업자"),"context":scope,"baseline":scope["revision"],"status":"queued","proposal":null,"appliedGroups":[],"requestDigest":digest,"createdAt":store::now(),"events":[{"stage":"queued","at":store::now()}]});
    save_job(db, &mut job)?;
    Ok(job)
}
fn lease(db: &Connection, id: &str, input: &Value) -> ApiResult<Value> {
    let job = job(db, id)?;
    if job["status"] != "running"
        || job["leaseUntil"].as_i64().unwrap_or(0) < store::now()
        || job["leaseHash"] != store::digest(text(input, "lease", 128)?.as_bytes())
    {
        return Err(ApiError::forbidden());
    }
    let a = adapter(db, text(&job["adapter"], "id", 128)?)?;
    if a["configDigest"] != job["adapter"]["configDigest"] {
        return Err(ApiError::conflict(
            "ADAPTER_CHANGED",
            "개인 모델 설정이 바뀌었습니다. 자동 재실행하지 않습니다",
        ));
    }
    Ok(job)
}
fn selection(
    db: &Connection,
    id: &str,
    input: &Value,
) -> ApiResult<(Value, Command, Value, Vec<String>)> {
    let job = job(db, id)?;
    if !matches!(job["status"].as_str(), Some("review" | "partial")) {
        return Err(ApiError::conflict(
            "AGENT_STATE",
            "검토할 수 있는 변경안이 아닙니다",
        ));
    }
    let current = canvas(db, text(&job, "canvasId", 128)?)?;
    if current["revision"] != job["baseline"] {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "원문이 바뀌었습니다. 이전 변경안을 보존하고 새 문맥으로 다시 요청하세요",
        ));
    }
    let ops = agents::proposal_ops(&job["proposal"])?;
    agents::validate_scope(&ops, &job)?;
    let available: BTreeSet<String> = ops
        .iter()
        .map(agents::operation_group)
        .collect::<ApiResult<_>>()?;
    let applied = strings(&job, "appliedGroups", 200)?;
    let groups = strings(input, "groups", 200)?;
    let chosen: BTreeSet<String> = if groups.is_empty() {
        available
            .iter()
            .filter(|id| !applied.contains(id))
            .cloned()
            .collect()
    } else {
        groups.into_iter().collect()
    };
    if chosen.is_empty()
        || !chosen.is_subset(&available)
        || chosen.iter().any(|id| applied.contains(id))
    {
        return Err(bad("미처리 오브젝트 그룹을 선택하세요"));
    }
    let selected = ops
        .into_iter()
        .filter(|op| chosen.contains(&agents::operation_group(op).unwrap()))
        .collect();
    let command = agents::command(
        selected,
        current["revision"].as_str().unwrap_or(""),
        "preview",
    );
    let bytes = STANDARD
        .decode(current["state"].as_str().unwrap_or(""))
        .map_err(|_| ApiError::internal())?;
    let (_, _, after) = wa_core::command(&bytes, &command)?;
    let before: Vec<Object> =
        serde_json::from_value(current["objects"].clone()).map_err(|_| ApiError::internal())?;
    let index = |objects: Vec<Object>| {
        Value::Object(
            objects
                .into_iter()
                .map(|o| (o.id.clone(), serde_json::to_value(o).unwrap()))
                .collect(),
        )
    };
    let diff = serde_json::to_value(json_patch::diff(&index(before), &index(after)))
        .map_err(|_| ApiError::internal())?;
    if diff.as_array().is_none_or(Vec::is_empty) {
        return Err(ApiError::bad(
            "AGENT_NO_CHANGES",
            "현재 문서에 적용할 변경이 없습니다",
        ));
    }
    Ok((job, command, diff, chosen.into_iter().collect()))
}
fn preview(db: &Connection, id: &str, input: &Value) -> ApiResult<Value> {
    let (job, command, diff, groups) = selection(db, id, input)?;
    let hash = store::digest(
        json!({"command":command,"diff":diff,"run":id})
            .to_string()
            .as_bytes(),
    );
    Ok(
        json!({"runId":id,"revision":job["baseline"],"groups":groups,"changes":diff,"command":command,"previewHash":hash}),
    )
}
fn execute(
    db: &Connection,
    user: &str,
    method: &Method,
    path: &str,
    query_string: &str,
    input: &Value,
) -> ApiResult<Value> {
    expire(db)?;
    let parts: Vec<_> = path.split('/').collect();
    match (method.as_str(), parts.as_slice()) {
        ("GET", ["adapters"]) => Ok(
            json!({"adapters":owner::all(db,ADAPTERS)?,"billingProxy":false,"automaticFallback":false}),
        ),
        ("POST", ["adapters"]) => {
            let id = text(input, "id", 128)?;
            key(id)?;
            text(input, "label", 120)?;
            text(input, "model", 200)?;
            text(input, "device", 120)?;
            let transport = text(input, "transport", 30)?;
            if !matches!(
                transport,
                "stdio" | "local-http" | "remote-http" | "external"
            ) || text(input, "configDigest", 64)?.len() != 64
                || !input["configDigest"]
                    .as_str()
                    .unwrap()
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit())
            {
                return Err(bad("어댑터 종류와 설정 해시를 확인하세요"));
            }
            if input.as_object().is_none_or(|o| {
                o.keys().any(|k| {
                    ![
                        "id",
                        "label",
                        "model",
                        "transport",
                        "device",
                        "configDigest",
                        "vision",
                        "reasoning",
                        "inputRate",
                        "outputRate",
                        "source",
                    ]
                    .contains(&k.as_str())
                })
            }) {
                return Err(bad(
                    "모델 키·endpoint·실행 경로는 장치 profile에만 저장하세요",
                ));
            }
            if !input["source"].is_null() {
                return Err(bad(
                    "개인 확장 어댑터는 현재 로컬 profile로 직접 등록하세요",
                ));
            }
            for rate in ["inputRate", "outputRate"] {
                if !input[rate].is_null()
                    && input[rate]
                        .as_f64()
                        .is_none_or(|n| !n.is_finite() || !(0.0..=10000.0).contains(&n))
                {
                    return Err(bad("개인 요율 설정을 확인하세요"));
                }
            }
            let mut a = input.clone();
            a["updatedAt"] = json!(store::now());
            owner::put(db, ADAPTERS, id, &a)?;
            Ok(json!({"adapter":a}))
        }
        ("DELETE", ["adapters", id]) => {
            delete(db, ADAPTERS, id)?;
            for mut job in owner::all(db, RUNS)? {
                if job["adapter"]["id"] == *id
                    && matches!(job["status"].as_str(), Some("queued" | "running"))
                {
                    job["status"] = json!("stopped");
                    job["leaseHash"] = Value::Null;
                    save_job(db, &mut job)?;
                }
            }
            Ok(json!({"ok":true}))
        }
        ("GET", ["skills"]) => {
            let project = query(query_string, "projectId");
            Ok(
                json!({"skills":owner::all(db,SKILLS)?.into_iter().filter(|s|s["projectId"].is_null()||project.as_ref().is_some_and(|p|s["projectId"]==*p)).collect::<Vec<_>>()}),
            )
        }
        ("POST", ["skills"]) => {
            let name = text(input, "name", 120)?;
            let body = text(input, "body", 32768)?;
            if owner::all(db, SKILLS)?.len() >= 100 {
                return Err(bad("개인 skill은 100개까지 저장합니다"));
            }
            if let Some(project) = input["projectId"].as_str() {
                owner::get(db, "projects", project)?.ok_or_else(ApiError::not_found)?;
            }
            let id = store::id();
            let skill = json!({"id":id,"owner":user,"name":name,"body":body,"digest":store::digest(body.as_bytes()),"projectId":input["projectId"]});
            owner::put(db, SKILLS, &id, &skill)?;
            Ok(json!({"skill":skill}))
        }
        ("DELETE", ["skills", id]) => {
            delete(db, SKILLS, id)?;
            Ok(json!({"ok":true}))
        }
        ("POST", ["context"]) => context(db, input),
        ("POST", ["runs"]) => Ok(public_job(create(db, user, input, false)?)),
        ("GET", ["runs"]) => {
            let filter = query(query_string, "canvasId");
            let mut jobs = owner::all(db, RUNS)?;
            jobs.reverse();
            let jobs = jobs
                .into_iter()
                .filter(|j| filter.as_ref().is_none_or(|id| j["canvasId"] == *id))
                .take(100)
                .filter_map(|j| job(db, j["id"].as_str()?).ok())
                .map(|j| {
                    let mut j = public_job(j);
                    j.as_object_mut().unwrap().remove("context");
                    j.as_object_mut().unwrap().remove("proposal");
                    j
                })
                .collect::<Vec<_>>();
            Ok(json!({"runs":jobs}))
        }
        ("GET", ["runs", id]) => Ok(public_job(job(db, id)?)),
        ("POST", ["runs", id, "stop"]) => {
            let mut job = job(db, id)?;
            let canceled = matches!(job["status"].as_str(), Some("queued" | "running"));
            if canceled {
                job["status"] = json!("stopped");
                job["leaseHash"] = Value::Null;
                save_job(db, &mut job)?;
            }
            Ok(json!({"ok":true,"status":job["status"],"canceled":canceled,"automaticRetry":false}))
        }
        ("POST", ["claim"]) => {
            let a = adapter(db, text(input, "adapterId", 128)?)?;
            if a["configDigest"] != input["configDigest"] {
                return Err(ApiError::conflict(
                    "ADAPTER_CHANGED",
                    "모델 profile이 바뀌었습니다. 다시 등록하고 새 작업을 요청하세요",
                ));
            }
            let candidate = owner::all(db, RUNS)?.into_iter().find(|j| {
                j["status"] == "queued"
                    && j["adapter"]["id"] == input["adapterId"]
                    && (input["runId"].is_null() || j["id"] == input["runId"])
            });
            let Some(mut j) = candidate else {
                return Ok(json!({"run":null}));
            };
            canvas(db, text(&j, "canvasId", 128)?)?;
            if j["adapter"]["configDigest"] != input["configDigest"] {
                return Err(ApiError::conflict(
                    "ADAPTER_CHANGED",
                    "대기 작업의 모델 profile이 현재 설정과 다릅니다",
                ));
            }
            let lease = store::id();
            j["leaseHash"] = json!(store::digest(lease.as_bytes()));
            j["leaseUntil"] = json!(store::now() + 30);
            j["status"] = json!("running");
            save_job(db, &mut j)?;
            Ok(json!({"run":public_job(j),"lease":lease,"leaseUntil":store::now()+30}))
        }
        ("POST", ["runs", id, "heartbeat"]) => {
            let mut j = lease(db, id, input)?;
            j["leaseUntil"] = json!(store::now() + 30);
            save_job(db, &mut j)?;
            Ok(json!({"ok":true,"leaseUntil":store::now()+30}))
        }
        ("POST", ["runs", id, "result"]) => {
            let mut j = lease(db, id, input)?;
            let events = input["events"].as_array().cloned().unwrap_or_default();
            if events.len() > 30
                || serde_json::to_vec(&events)
                    .map_err(|_| ApiError::internal())?
                    .len()
                    > 16384
                || input["usage"].to_string().len() > 2000
            {
                return Err(bad("모델 결과 이력 크기 초과"));
            }
            if let Some(code) = input["errorCode"].as_str() {
                if ![
                    "MODEL_UNAVAILABLE",
                    "MODEL_LIMIT",
                    "MODEL_TIMEOUT",
                    "MODEL_OUTPUT_LIMIT",
                    "INVALID_PROPOSAL",
                    "MODEL_FAILED",
                    "LOCAL_PERMISSION",
                    "STOPPED",
                ]
                .contains(&code)
                {
                    return Err(bad("모델 실패 코드를 확인하세요"));
                }
                j["status"] = json!("failed");
                j["proposal"] = json!({"errorCode":code,"events":events,"automaticFallback":false});
            } else {
                let p = &input["proposal"];
                agents::validate_scope(&agents::proposal_ops(p)?, &j)?;
                j["proposal"] = json!({"operations":p["operations"],"summary":p["summary"].as_str().unwrap_or("").chars().take(4000).collect::<String>(),"events":events,"usage":input["usage"]});
                j["status"] = json!("review");
            }
            j["leaseHash"] = Value::Null;
            save_job(db, &mut j)?;
            Ok(public_job(j))
        }
        ("POST", ["runs", id, "preview"]) => preview(db, id, input),
        ("POST", ["runs", id, "apply"]) => {
            if input["confirm"] != true {
                return Err(bad("미리 본 diff의 명시적 적용 승인이 필요합니다"));
            }
            let request_key = text(input, "idempotencyKey", 128)?;
            key(request_key)?;
            let receipt_key = json!([id, request_key]).to_string();
            let digest = store::digest(input.to_string().as_bytes());
            let existing_job = job(db, id)?;
            if let Some(receipt) = owner::get(db, RECEIPTS, &receipt_key)? {
                if receipt["digest"] != digest {
                    return Err(ApiError::conflict(
                        "IDEMPOTENCY_CONFLICT",
                        "같은 적용 ID의 내용이 다릅니다",
                    ));
                }
                return Ok(receipt["result"].clone());
            }
            let proposed = preview(db, id, input)?;
            if proposed["revision"] != input["expectedRevision"]
                || proposed["previewHash"] != input["previewHash"]
            {
                return Err(ApiError::conflict(
                    "PREVIEW_CHANGED",
                    "현재 원문과 diff를 다시 검토하세요",
                ));
            }
            let mut command: Command = serde_json::from_value(proposed["command"].clone())
                .map_err(|_| ApiError::internal())?;
            command.idempotency_key = request_key.into();
            let result = owner::execute_uncommitted(
                db,
                "command",
                &json!({"id":existing_job["canvasId"],"command":command}),
            )?;
            let mut j = existing_job;
            let mut applied = strings(&j, "appliedGroups", 200)?;
            for group in strings(&proposed, "groups", 200)? {
                if !applied.contains(&group) {
                    applied.push(group);
                }
            }
            let all: BTreeSet<String> = agents::proposal_ops(&j["proposal"])?
                .iter()
                .map(agents::operation_group)
                .collect::<ApiResult<_>>()?;
            j["status"] = json!(if all.iter().all(|id| applied.contains(id)) {
                "applied"
            } else {
                "partial"
            });
            j["appliedGroups"] = json!(applied);
            j["baseline"] = result["revision"].clone();
            save_job(db, &mut j)?;
            owner::put(
                db,
                RECEIPTS,
                &receipt_key,
                &json!({"canvasId":j["canvasId"],"receiptKey":receipt_key,"digest":digest,"result":result}),
            )?;
            Ok(result)
        }
        ("POST", ["proposals"]) => {
            let mut j = create(db, user, &input["request"], true)?;
            if j["context"]["revision"] != input["expectedRevision"] {
                return Err(ApiError::conflict(
                    "REVISION_CONFLICT",
                    "읽은 원문이 바뀌었습니다",
                ));
            }
            agents::validate_scope(&agents::proposal_ops(&input["proposal"])?, &j)?;
            if !j["proposal"].is_null() {
                if j["proposal"]["operations"] != input["proposal"]["operations"] {
                    return Err(ApiError::conflict(
                        "IDEMPOTENCY_CONFLICT",
                        "같은 작업의 제안이 다릅니다",
                    ));
                }
                return Ok(public_job(j));
            }
            j["status"] = json!("review");
            j["proposal"] = json!({"operations":input["proposal"]["operations"],"summary":input["proposal"]["summary"],"usage":input["usage"],"external":true,"events":[{"stage":"externalProposalSubmitted","autoApplied":false}]});
            save_job(db, &mut j)?;
            Ok(public_job(j))
        }
        _ => Err(ApiError::not_found()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ui_rule_asset_context_resolves_aliases_without_scanning_opaque_ui_literals() {
        let original = "personal-asset:11111111-1111-4111-8111-111111111111";
        let current = "personal-asset:22222222-2222-4222-8222-222222222222";
        let literal = "personal-asset:33333333-3333-4333-8333-333333333333";
        let text = format!("![문화센터]({original})\r\n`{literal}`\r\n");
        let value = json!({"id":"ui","kind":"ui-screen","x":0,"y":0,"width":420,"height":560,"data":{"designContext":{"format":"workanything.ui-design-context.v1","rules":{"rule":{"sourceRevision":null,"text":text,"sha256":store::digest(text.as_bytes())}}},"progressiveUi":{"future":{"text":literal}},"designRuleAssets":{"format":"workanything.ui-design-rule-assets.v1","aliases":{original:current}}}});
        let mut refs = BTreeSet::new();
        personal_refs(&value, &mut refs).unwrap();
        assert_eq!(refs, BTreeSet::from([current.into()]));
    }
    fn request(db: &Connection, method: &str, path: &str, input: Value) -> ApiResult<Value> {
        let tx = db.unchecked_transaction()?;
        let user = worker(db)?;
        let result = execute(
            db,
            &user,
            &Method::from_bytes(method.as_bytes()).unwrap(),
            path,
            "",
            &input,
        )?;
        tx.commit()?;
        Ok(result)
    }
    fn fixture() -> (tempfile::TempDir, crate::Store, String) {
        let dir = tempfile::tempdir().unwrap();
        let s = crate::Store::open(&dir.path().join("owner.db")).unwrap();
        let workspace = owner::execute(&s.db, "ensurePersonalWorkspace", &Value::Null).unwrap();
        let canvas = workspace["lastCanvasId"].as_str().unwrap().to_owned();
        owner::execute(&s.db,"command",&json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"setup","operations":[{"type":"create","object":{"id":"one","kind":"sticky","x":0,"y":0,"width":200,"height":120,"title":"before"}},{"type":"create","object":{"id":"outside","kind":"sticky","x":240,"y":0,"width":200,"height":120,"title":"untouched"}}]}})).unwrap();
        request(&s.db,"POST","adapters",json!({"id":"own","label":"선택한 개인 모델","model":"fixture","transport":"stdio","device":"내 기기","configDigest":"a".repeat(64),"vision":false,"reasoning":false})).unwrap();
        (dir, s, canvas)
    }
    fn queued(db: &Connection, canvas: &str, id: &str) -> Value {
        request(db,"POST","runs",json!({"id":id,"canvasId":canvas,"adapterId":"own","prompt":"제목을 고쳐줘","ids":["one"]})).unwrap()
    }
    fn review(db: &Connection, id: &str) {
        let claim = request(
            db,
            "POST",
            "claim",
            json!({"adapterId":"own","configDigest":"a".repeat(64),"runId":id}),
        )
        .unwrap();
        request(db,"POST",&format!("runs/{id}/result"),json!({"lease":claim["lease"],"proposal":{"summary":"검토가 필요합니다","operations":[{"type":"patch","id":"one","changes":{"title":"after"}}]}})).unwrap();
    }
    #[test]
    fn private_agent_review_apply_cas_retry_and_no_accounts() {
        let (_dir, s, canvas) = fixture();
        queued(&s.db, &canvas, "run-one");
        review(&s.db, "run-one");
        let before = owner::execute(&s.db, "documentContext", &json!({"id":canvas})).unwrap();
        assert_eq!(before["objects"][0]["title"], "before");
        let p = request(
            &s.db,
            "POST",
            "runs/run-one/preview",
            json!({"groups":["one"]}),
        )
        .unwrap();
        let input = json!({"groups":p["groups"],"expectedRevision":p["revision"],"previewHash":p["previewHash"],"idempotencyKey":"apply-once","confirm":true});
        let mut unconfirmed = input.clone();
        unconfirmed["confirm"] = json!(false);
        assert!(request(&s.db, "POST", "runs/run-one/apply", unconfirmed).is_err());
        let first = request(&s.db, "POST", "runs/run-one/apply", input.clone()).unwrap();
        assert_eq!(
            request(&s.db, "POST", "runs/run-one/apply", input).unwrap(),
            first
        );
        let after = owner::execute(&s.db, "documentContext", &json!({"id":canvas})).unwrap();
        assert!(after["objects"]
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["id"] == "one" && o["title"] == "after"));
        assert_eq!(
            request(&s.db, "GET", "runs/run-one", Value::Null).unwrap()["status"],
            "applied"
        );
        assert_eq!(
            s.db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            s.db.query_row("SELECT COUNT(*) FROM canvases", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        owner::execute(&s.db, "deletePersonalCanvas", &json!({"id":canvas})).unwrap();
        assert!(owner::all(&s.db, RUNS).unwrap().is_empty());
        assert!(owner::all(&s.db, RECEIPTS).unwrap().is_empty());
    }
    #[test]
    fn private_agent_rejects_bad_lease_outside_scope_and_stale_preview() {
        let (_dir, s, canvas) = fixture();
        queued(&s.db, &canvas, "run-scope");
        let claim = request(
            &s.db,
            "POST",
            "claim",
            json!({"adapterId":"own","configDigest":"a".repeat(64),"runId":"run-scope"}),
        )
        .unwrap();
        assert!(request(
            &s.db,
            "POST",
            "runs/run-scope/result",
            json!({"lease":"wrong","proposal":{"operations":[{"type":"delete","id":"one"}]}})
        )
        .is_err());
        assert!(request(&s.db,"POST","runs/run-scope/result",json!({"lease":claim["lease"],"proposal":{"operations":[{"type":"delete","id":"outside"}]}})).is_err());
        request(&s.db,"POST","runs/run-scope/result",json!({"lease":claim["lease"],"proposal":{"operations":[{"type":"patch","id":"one","changes":{"title":"generated"}}]}})).unwrap();
        let p = request(&s.db, "POST", "runs/run-scope/preview", Value::Null).unwrap();
        owner::execute(&s.db,"command",&json!({"id":canvas,"command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"user-new-edit","operations":[{"type":"patch","id":"one","changes":{"title":"new user edit"}}]}})).unwrap();
        assert!(request(&s.db,"POST","runs/run-scope/apply",json!({"groups":p["groups"],"expectedRevision":p["revision"],"previewHash":p["previewHash"],"idempotencyKey":"stale","confirm":true})).is_err());
        assert_eq!(
            request(&s.db, "GET", "runs/run-scope", Value::Null).unwrap()["status"],
            "review"
        );
    }
    #[test]
    fn private_agent_stop_restart_and_metadata_never_automatically_rerun() {
        let (_dir, s, canvas) = fixture();
        queued(&s.db, &canvas, "run-stop");
        let claim = request(
            &s.db,
            "POST",
            "claim",
            json!({"adapterId":"own","configDigest":"a".repeat(64),"runId":"run-stop"}),
        )
        .unwrap();
        request(&s.db, "POST", "runs/run-stop/stop", Value::Null).unwrap();
        assert!(request(
            &s.db,
            "POST",
            "runs/run-stop/heartbeat",
            json!({"lease":claim["lease"]})
        )
        .is_err());
        queued(&s.db, &canvas, "run-restart");
        initialize(&s.db).unwrap();
        assert_eq!(
            request(&s.db, "GET", "runs/run-restart", Value::Null).unwrap()["status"],
            "interrupted"
        );
        assert!(request(
            &s.db,
            "POST",
            "claim",
            json!({"adapterId":"own","configDigest":"a".repeat(64)})
        )
        .unwrap()["run"]
            .is_null());
        let mut metadata = json!({"id":"bad","label":"bad","model":"model","transport":"remote-http","device":"own","configDigest":"a".repeat(64)});
        metadata["apiKey"] = json!("private-fixture-key");
        assert!(request(&s.db, "POST", "adapters", metadata).is_err());
        assert!(!request(&s.db, "GET", "adapters", Value::Null)
            .unwrap()
            .to_string()
            .contains("private-fixture-key"));
    }
}
