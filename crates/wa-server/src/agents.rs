//! Private, device-executed agent jobs. The server never receives model credentials.
use crate::*;
use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use wa_core::{Command, Object, Operation};

pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS agent_adapters(id TEXT NOT NULL,owner TEXT NOT NULL REFERENCES users(id),metadata TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(id,owner)); CREATE TABLE IF NOT EXISTS agent_skills(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,name TEXT NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,created INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS agent_runs(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,adapter_id TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,proposal TEXT,applied TEXT NOT NULL DEFAULT '[]',baseline TEXT NOT NULL,lease_hash TEXT,lease_until INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS agent_runs_owner ON agent_runs(owner,created);")?;
    // A restarted host cannot know whether a model request was charged. Never retry it.
    db.execute("UPDATE agent_runs SET status='interrupted',lease_hash=NULL,lease_until=NULL,updated=? WHERE status IN ('queued','running')", [store::now()])?;
    Ok(())
}
fn bad(message: &str) -> ApiError {
    ApiError::bad("AGENT_VALIDATION", message)
}
fn bounded(value: &str, max: usize) -> ApiResult<()> {
    if value.trim().is_empty() || value.len() > max {
        Err(bad("입력 길이 제한을 확인하세요"))
    } else {
        Ok(())
    }
}
fn key(value: &str) -> ApiResult<()> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
    {
        Err(bad("식별자 형식 오류"))
    } else {
        Ok(())
    }
}
fn parse(raw: String) -> ApiResult<Value> {
    serde_json::from_str(&raw).map_err(|_| ApiError::internal())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Adapter {
    id: String,
    label: String,
    model: String,
    transport: String,
    device: String,
    config_digest: String,
    #[serde(default)]
    vision: bool,
    #[serde(default)]
    reasoning: bool,
    #[serde(default)]
    input_rate: Option<f64>,
    #[serde(default)]
    output_rate: Option<f64>,
    #[serde(default)]
    source: Option<Value>,
}
pub fn validate_templates(manifest: &Value) -> ApiResult<()> {
    for (field, max) in [("agentAdapters", 16), ("skills", 32)] {
        let Some(items) = manifest.get(field) else {
            continue;
        };
        let items = items
            .as_array()
            .filter(|a| a.len() <= max)
            .ok_or_else(|| bad("어댑터·skill template은 크기가 제한된 배열이어야 합니다"))?;
        let mut seen = BTreeSet::new();
        for item in items {
            let id = item["id"].as_str().ok_or_else(|| bad("template.id 누락"))?;
            key(id)?;
            if !seen.insert(id) {
                return Err(bad("중복 template.id"));
            }
            bounded(item["title"].as_str().unwrap_or(id), 120)?;
            if field == "agentAdapters" {
                if !matches!(
                    item["transport"].as_str(),
                    Some("local-http" | "remote-http" | "stdio" | "external")
                ) {
                    return Err(bad("어댑터 transport 형식 오류"));
                }
                if item.get("endpoint").is_some()
                    || item.get("apiKey").is_some()
                    || item.get("command").is_some()
                {
                    return Err(bad("확장 template에 endpoint·비밀 키·실행 경로를 넣을 수 없습니다. 장치 profile에서 명시하세요"));
                }
            }
            if let Some(entry) = item.get("entry") {
                let path = entry
                    .as_str()
                    .ok_or_else(|| bad("template.entry 형식 오류"))?;
                if !manifest["assets"].as_array().is_some_and(|assets| {
                    assets.iter().any(|a| {
                        a["path"] == path && a["bytes"].as_u64().is_some_and(|n| n <= 65536)
                    })
                }) {
                    return Err(bad(
                        "template.entry는 패키지의 64KiB 이하 자산이어야 합니다",
                    ));
                }
            } else if field == "skills" {
                return Err(bad("skill 원문 entry가 필요합니다"));
            }
            if item.to_string().len() > 4096 {
                return Err(bad("template 크기 제한 초과"));
            }
        }
    }
    Ok(())
}
fn validate_source(s: &Store, source: &Value) -> ApiResult<()> {
    let package = source["packageId"]
        .as_str()
        .ok_or_else(|| bad("확장 출처 오류"))?;
    let version = source["packageVersion"]
        .as_str()
        .ok_or_else(|| bad("확장 버전 오류"))?;
    let template = source["template"]
        .as_str()
        .ok_or_else(|| bad("확장 template 오류"))?;
    if source.as_object().is_none_or(|s| s.len() != 4) {
        return Err(bad("확장 출처 필드 오류"));
    }
    let raw:Option<String>=s.db.query_row("SELECT manifest FROM plugin_versions WHERE id=? AND package_version=? AND enabled=1 AND installed=1",params![package,version],|r|r.get(0)).optional()?;
    let manifest = parse(raw.ok_or_else(|| {
        ApiError::conflict(
            "ADAPTER_DISABLED",
            "어댑터 확장이 비활성화되었거나 제거되었습니다",
        )
    })?)?;
    let t = manifest["agentAdapters"]
        .as_array()
        .and_then(|a| a.iter().find(|t| t["id"] == template))
        .ok_or_else(|| bad("설치한 확장의 template이 아닙니다"))?;
    if source["sha256"] != store::digest(t.to_string().as_bytes()) {
        return Err(bad("어댑터 template 해시가 다릅니다"));
    }
    Ok(())
}
fn adapter(s: &Store, user: &str, id: &str) -> ApiResult<Value> {
    let raw: Option<String> =
        s.db.query_row(
            "SELECT metadata FROM agent_adapters WHERE owner=? AND id=?",
            params![user, id],
            |r| r.get(0),
        )
        .optional()?;
    let value = parse(raw.ok_or_else(ApiError::not_found)?)?;
    if let Some(source) = value.get("source").filter(|v| !v.is_null()) {
        validate_source(s, source)?;
    }
    Ok(value)
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/agents/adapters", get(adapters).post(register_adapter))
        .route(
            "/agents/adapters/{id}",
            axum::routing::delete(remove_adapter),
        )
        .route("/agents/skills", get(skills).post(register_skill))
        .route("/agents/skills/{id}", axum::routing::delete(remove_skill))
        .route("/agents/runs", get(runs).post(create))
        .route("/agents/proposals", post(submit))
        .route("/agents/context", post(context_preview))
        .route("/agents/runs/{id}", get(show))
        .route("/agents/runs/{id}/stop", post(stop))
        .route("/agents/claim", post(claim))
        .route("/agents/runs/{id}/heartbeat", post(heartbeat))
        .route("/agents/runs/{id}/result", post(result))
        .route("/agents/runs/{id}/preview", post(preview))
        .route("/agents/runs/{id}/apply", post(apply))
}
async fn adapters(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let mut st = s.db.prepare(
        "SELECT metadata FROM agent_adapters WHERE owner=? ORDER BY updated DESC LIMIT 100",
    )?;
    let rows = st
        .query_map([user], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(
        json!({"adapters":rows.into_iter().map(parse).collect::<ApiResult<Vec<_>>>()?,"billingProxy":false,"automaticFallback":false}),
    ))
}
async fn register_adapter(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Adapter>,
) -> ApiResult<Json<Value>> {
    key(&i.id)?;
    bounded(&i.label, 120)?;
    bounded(&i.model, 200)?;
    bounded(&i.device, 120)?;
    if !matches!(
        i.transport.as_str(),
        "local-http" | "remote-http" | "stdio" | "external"
    ) || i.config_digest.len() != 64
        || !i.config_digest.bytes().all(|b| b.is_ascii_hexdigit())
        || [i.input_rate, i.output_rate]
            .into_iter()
            .flatten()
            .any(|v| !v.is_finite() || !(0.0..=10000.0).contains(&v))
    {
        return Err(bad("어댑터 기능·요율 형식 오류"));
    }
    if i.source
        .as_ref()
        .is_some_and(|v| v.to_string().len() > 1000)
    {
        return Err(bad("확장 출처 크기 초과"));
    }
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    if let Some(source) = &i.source {
        validate_source(&s, source)?;
    }
    let value = json!({"id":i.id,"label":i.label,"model":i.model,"transport":i.transport,"device":i.device,"configDigest":i.config_digest,"vision":i.vision,"reasoning":i.reasoning,"inputRate":i.input_rate,"outputRate":i.output_rate,"source":i.source,"updatedAt":store::now()});
    s.db.execute("INSERT INTO agent_adapters VALUES(?,?,?,?) ON CONFLICT(id,owner) DO UPDATE SET metadata=excluded.metadata,updated=excluded.updated",params![i.id,user,value.to_string(),store::now()])?;
    adapter(&s, &user, &i.id)?;
    Ok(Json(json!({"adapter":value})))
}
async fn remove_adapter(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.db.execute(
        "DELETE FROM agent_adapters WHERE owner=? AND id=?",
        params![user, id],
    )?;
    s.db.execute("UPDATE agent_runs SET status='stopped',lease_hash=NULL,updated=? WHERE owner=? AND adapter_id=? AND status IN ('queued','running')",params![store::now(),user,id])?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SkillInput {
    name: String,
    body: String,
    #[serde(default)]
    project_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scope {
    project_id: Option<String>,
    canvas_id: Option<String>,
}
async fn register_skill(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<SkillInput>,
) -> ApiResult<Json<Value>> {
    bounded(&i.name, 120)?;
    bounded(&i.body, 32768)?;
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    if let Some(p) = &i.project_id {
        s.admin(&user, p)?;
    }
    let count: i64 = s.db.query_row(
        "SELECT COUNT(*) FROM agent_skills WHERE owner=?",
        [&user],
        |r| r.get(0),
    )?;
    if count >= 100 {
        return Err(bad("개인 skill 보관 한도 100개"));
    }
    let id = store::id();
    let digest = store::digest(i.body.as_bytes());
    s.db.execute(
        "INSERT INTO agent_skills VALUES(?,?,?,?,?,?,?)",
        params![id, user, i.project_id, i.name, i.body, digest, store::now()],
    )?;
    Ok(Json(
        json!({"skill":{"id":id,"name":i.name,"digest":digest,"projectId":i.project_id,"body":i.body}}),
    ))
}
async fn skills(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Scope>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    if let Some(p) = &q.project_id {
        s.role(&user, p, false)?;
    }
    let mut st=s.db.prepare("SELECT id,name,body,digest,project_id,owner FROM agent_skills WHERE (owner=? AND project_id IS NULL) OR project_id=? ORDER BY created DESC LIMIT 200")?;
    let rows=st.query_map(params![user,q.project_id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"body":r.get::<_,String>(2)?,"digest":r.get::<_,String>(3)?,"projectId":r.get::<_,Option<String>>(4)?,"owner":r.get::<_,String>(5)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(json!({"skills":rows})))
}
async fn remove_skill(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let row: Option<(String, Option<String>)> =
        s.db.query_row(
            "SELECT owner,project_id FROM agent_skills WHERE id=?",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (owner, project) = row.ok_or_else(ApiError::not_found)?;
    if let Some(project) = project {
        s.admin(&user, &project)?;
    } else if owner != user {
        return Err(ApiError::forbidden());
    }
    s.db.execute("DELETE FROM agent_skills WHERE id=?", [id])?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileContext {
    name: String,
    text: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    id: String,
    canvas_id: String,
    adapter_id: String,
    prompt: String,
    #[serde(default)]
    ids: Vec<String>,
    #[serde(default)]
    image_ids: Vec<String>,
    #[serde(default)]
    files: Vec<FileContext>,
    #[serde(default)]
    skill_id: Option<String>,
    #[serde(default = "edit")]
    mode: String,
    #[serde(default)]
    reasoning: Option<String>,
    #[serde(default)]
    alternative_group: Option<String>,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    session_name: Option<String>,
    #[serde(default)]
    task_role: Option<String>,
}
fn edit() -> String {
    "edit".into()
}
async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Create>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(create_run(&s, &user, i, false)?))
}
fn create_run(s: &Store, user: &str, i: Create, external: bool) -> ApiResult<Value> {
    key(&i.id)?;
    let request_digest = store::digest(&serde_json::to_vec(&i).map_err(|_| ApiError::internal())?);
    bounded(&i.prompt, 20000)?;
    if let Some(session) = &i.session_id {
        key(session)?;
    }
    if let Some(name) = &i.session_name {
        bounded(name, 100)?;
    }
    if let Some(role) = &i.task_role {
        bounded(role, 80)?;
    }

    if i.ids.len() > 200
        || i.files.len() > 8
        || i.image_ids.len() > 4
        || !matches!(i.mode.as_str(), "edit" | "designToCode" | "codeToDesign")
    {
        return Err(bad("문맥 또는 작업 종류 제한 초과"));
    }
    let project = s.canvas_project(&i.canvas_id)?;
    s.role(user, &project, false)?;
    let a = adapter(s, user, &i.adapter_id)?;
    if (a["transport"] == "external") != external {
        return Err(bad(
            "외부 도구는 proposal 제출 경로를 사용하고 장치 worker 작업과 구분해야 합니다",
        ));
    }
    if let Some(reasoning) = &i.reasoning {
        if a["reasoning"] != true || !matches!(reasoning.as_str(), "low" | "medium" | "high") {
            return Err(bad("이 어댑터에서 reasoning 설정을 지원하지 않습니다"));
        }
    }
    if !i.image_ids.is_empty() && a["vision"] != true {
        return Err(bad(
            "이미지를 지원하는 어댑터를 직접 선택하세요. 자동 모델 전환은 없습니다",
        ));
    }
    let current = s.canvas(user, &i.canvas_id)?;
    let all: Vec<Object> =
        serde_json::from_value(current["objects"].clone()).map_err(|_| ApiError::internal())?;
    let scope = wa_core::scoped_context(&all, &i.ids)?;
    let selected = scope.objects.clone();
    let mut files = Vec::new();
    for file in &i.files {
        bounded(&file.name, 160)?;
        if file.name.contains(['/', '\\']) || file.text.len() > 65536 {
            return Err(bad("파일은 논리 이름과 64KiB 이하 UTF-8 내용만 전달하세요"));
        }
        files.push(
            json!({"name":file.name,"text":file.text,"sha256":store::digest(file.text.as_bytes())}),
        );
    }
    let mut images = Vec::new();
    for id in &i.image_ids {
        let row: Option<(String, Vec<u8>)> =
            s.db.query_row(
                "SELECT mime,bytes FROM assets WHERE id=? AND project_id=?",
                params![id, project],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (mime, bytes) = row.ok_or_else(ApiError::not_found)?;
        if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp")
            || bytes.len() > 2 * 1024 * 1024
        {
            return Err(bad("이미지는 PNG/JPEG/WebP, 각각 2MiB 이하만 지원합니다"));
        }
        images.push(json!({"id":id,"mime":mime,"base64":STANDARD.encode(&bytes),"sha256":store::digest(&bytes)}));
    }
    let skill = if let Some(id) = &i.skill_id {
        let row: Option<(String, String, String, Option<String>, String)> =
            s.db.query_row(
                "SELECT name,body,digest,project_id,owner FROM agent_skills WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;
        let (name, body, digest, p, owner) = row.ok_or_else(ApiError::not_found)?;
        if p.as_deref() != Some(&project) && !(p.is_none() && owner == user) {
            return Err(ApiError::forbidden());
        }
        Some(json!({"id":id,"name":name,"body":body,"digest":digest}))
    } else {
        None
    };
    let body = json!({"requestDigest":request_digest,"id":i.id,"canvasId":i.canvas_id,"adapter":a,"prompt":i.prompt,"mode":i.mode,"reasoning":i.reasoning,"alternativeGroup":i.alternative_group,"sessionId":i.session_id.as_deref().unwrap_or(&i.id),"sessionName":i.session_name.as_deref().unwrap_or("캔버스 작업"),"taskRole":i.task_role.as_deref().unwrap_or("작업자"),"context":{"revision":current["revision"],"objects":selected,"selectedIds":scope.selected_ids,"editableIds":scope.editable_ids,"dependencies":scope.dependencies,"missingDependencies":scope.missing_dependencies,"assetRefs":scope.asset_refs,"files":files,"images":images,"skill":skill},"events":[{"stage":"queued","at":store::now()}]});
    if body.to_string().len() > 12 * 1024 * 1024
        || json!({"objects":selected,"files":files}).to_string().len() > 512 * 1024
    {
        return Err(bad("선택 문맥 크기 제한 초과"));
    }
    let existing: Option<(String, String)> =
        s.db.query_row(
            "SELECT owner,body FROM agent_runs WHERE id=?",
            [&i.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((owner, old)) = existing {
        if owner != user || parse(old)?["requestDigest"] != request_digest {
            return Err(ApiError::conflict(
                "IDEMPOTENCY_CONFLICT",
                "같은 작업 ID에 다른 요청이 있습니다",
            ));
        }
        return run(s, user, &i.id);
    }
    let count: i64 = s.db.query_row(
        "SELECT COUNT(*) FROM agent_runs WHERE owner=? AND status IN ('queued','running')",
        [&user],
        |r| r.get(0),
    )?;
    if count >= 8 {
        return Err(bad("동시 대기·실행은 사용자당 8개까지입니다"));
    }
    s.db.execute("INSERT INTO agent_runs(id,owner,canvas_id,adapter_id,status,body,baseline,created,updated) VALUES(?,?,?,?,'queued',?,?,?,?)",params![i.id,user,i.canvas_id,i.adapter_id,body.to_string(),current["revision"].as_str(),store::now(),store::now()])?;
    run(s, user, &i.id)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Submission {
    request: Create,
    expected_revision: String,
    proposal: Value,
    #[serde(default)]
    usage: Option<Value>,
}
async fn submit(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Submission>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let canvas = s.canvas(&user, &i.request.canvas_id)?;
    proposal_ops(&i.proposal)?;
    if i.usage.as_ref().is_some_and(|v| v.to_string().len() > 2000) {
        return Err(bad("usage 크기 초과"));
    }
    let request_digest =
        store::digest(&serde_json::to_vec(&i.request).map_err(|_| ApiError::internal())?);
    let existing: bool = s.db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_runs WHERE id=?)",
        [&i.request.id],
        |r| r.get(0),
    )?;
    if existing {
        let old = run(&s, &user, &i.request.id)?;
        if old["requestDigest"] != request_digest
            || old["context"]["revision"] != i.expected_revision
            || old["proposal"]["operations"] != i.proposal["operations"]
            || old["proposal"]["summary"]
                != i.proposal["summary"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(4000)
                    .collect::<String>()
            || old["proposal"]["usage"] != i.usage.clone().unwrap_or(Value::Null)
        {
            return Err(ApiError::conflict(
                "IDEMPOTENCY_CONFLICT",
                "같은 작업 ID에 다른 제안이 있습니다",
            ));
        }
        return Ok(Json(old));
    }
    if canvas["revision"] != i.expected_revision {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "외부 에이전트가 읽은 문맥 후 문서가 변경되었습니다",
        ));
    }
    let id = i.request.id.clone();
    let tx = s.db.unchecked_transaction()?;
    let job = create_run(&s, &user, i.request, true)?;
    validate_scope(&proposal_ops(&i.proposal)?, &job)?;
    let value = json!({"operations":i.proposal["operations"],"summary":i.proposal["summary"].as_str().unwrap_or("").chars().take(4000).collect::<String>(),"usage":i.usage,"external":true,"events":[{"stage":"externalProposalSubmitted","at":store::now(),"verifiedModel":false},{"stage":"proposalNormalized","autoApplied":false}]});
    tx.execute(
        "UPDATE agent_runs SET status='review',proposal=?,updated=? WHERE id=?",
        params![value.to_string(), store::now(), id],
    )?;
    tx.commit()?;
    Ok(Json(run(&s, &user, &id)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ContextRequest {
    canvas_id: String,
    ids: Vec<String>,
}
async fn context_preview(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<ContextRequest>,
) -> ApiResult<Json<Value>> {
    if i.ids.len() > 200 {
        return Err(bad("명시 선택은 200개까지입니다"));
    }
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let canvas = s.canvas(&user, &i.canvas_id)?;
    let project = s.canvas_project(&i.canvas_id)?;
    let objects: Vec<Object> =
        serde_json::from_value(canvas["objects"].clone()).map_err(|_| ApiError::internal())?;
    let scope = wa_core::scoped_context(&objects, &i.ids)?;
    let mut value = serde_json::to_value(&scope).map_err(|_| ApiError::internal())?;
    value["revision"] = canvas["revision"].clone();
    let mut assets = Vec::new();
    for reference in &scope.asset_refs {
        let id = reference.trim_start_matches("/api/assets/");
        let row: Option<(String, String, i64)> =
            s.db.query_row(
                "SELECT name,mime,length(bytes) FROM assets WHERE id=? AND project_id=?",
                params![id, project],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        assets.push(match row{Some((name,mime,size))=>json!({"ref":reference,"id":id,"name":name,"mime":mime,"bytes":size,"available":true}),None=>json!({"ref":reference,"available":false})});
    }
    value["assets"] = json!(assets);
    Ok(Json(value))
}
pub(crate) fn validate_scope(operations: &[Operation], job: &Value) -> ApiResult<()> {
    let ids: Vec<String> = serde_json::from_value(
        job["context"]["editableIds"]
            .as_array()
            .cloned()
            .map(Value::Array)
            .unwrap_or_else(|| {
                Value::Array(
                    job["context"]["objects"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|o| o["id"].clone())
                        .collect(),
                )
            }),
    )
    .map_err(|_| ApiError::internal())?;
    let creates: BTreeSet<&str> = operations
        .iter()
        .filter_map(|op| {
            if let Operation::Create { object } = op {
                Some(object.id.as_str())
            } else {
                None
            }
        })
        .collect();
    for op in operations {
        if let Operation::Create { object } = op {
            if object
                .parent_id
                .as_ref()
                .is_some_and(|parent| !ids.contains(parent) && !creates.contains(parent.as_str()))
            {
                return Err(bad("새 오브젝트는 선택 범위·새 부모 아래에만 추가할 수 있습니다. 읽기 의존성의 원본 트리는 바꾸지 않습니다"));
            }
        }
        if !matches!(op, Operation::Create { .. }) {
            let id = operation_group(op)?;
            if !ids.contains(&id) && !creates.contains(id.as_str()) {
                return Err(bad("모델 변경은 명시한 선택·하위 오브젝트 범위만 허용합니다. 읽기 의존성은 수정할 수 없습니다"));
            }
        }
    }
    Ok(())
}

fn expire(s: &Store) -> ApiResult<()> {
    s.db.execute("UPDATE agent_runs SET status='interrupted',lease_hash=NULL,updated=? WHERE status='running' AND lease_until<?",params![store::now(),store::now()])?;
    Ok(())
}
fn run(s: &Store, user: &str, id: &str) -> ApiResult<Value> {
    expire(s)?;
    type RunRow = (
        String,
        String,
        String,
        Option<String>,
        String,
        String,
        i64,
        i64,
    );
    let row:Option<RunRow>=s.db.query_row("SELECT owner,canvas_id,status,proposal,applied,body,created,updated FROM agent_runs WHERE id=?",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?))).optional()?;
    let (owner, canvas, status, proposal, applied, body, created, updated) =
        row.ok_or_else(ApiError::not_found)?;
    if owner != user {
        return Err(ApiError::not_found());
    }
    s.role(user, &s.canvas_project(&canvas)?, false)?;
    let mut value = parse(body)?;
    value["status"] = json!(status);
    value["proposal"] = proposal.map(parse).transpose()?.unwrap_or(Value::Null);
    value["appliedGroups"] = parse(applied)?;
    value["createdAt"] = json!(created);
    value["updatedAt"] = json!(updated);
    let baseline: String =
        s.db.query_row("SELECT baseline FROM agent_runs WHERE id=?", [id], |r| {
            r.get(0)
        })?;
    value["baseline"] = json!(baseline);
    Ok(value)
}
async fn runs(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Scope>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let mut st=s.db.prepare("SELECT id FROM agent_runs WHERE owner=? AND (? IS NULL OR canvas_id=?) ORDER BY created DESC LIMIT 100")?;
    let ids = st
        .query_map(params![user, q.canvas_id, q.canvas_id], |r| {
            r.get::<_, String>(0)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut values = Vec::new();
    for id in ids {
        if let Ok(mut r) = run(&s, &user, &id) {
            r.as_object_mut().unwrap().remove("context");
            r.as_object_mut().unwrap().remove("proposal");
            values.push(r);
        }
    }
    Ok(Json(json!({"runs":values})))
}
async fn show(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    Ok(Json(run(&s, &user, &id)?))
}
async fn stop(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?; // Stopping spend remains possible after project access is revoked.
    let status: Option<String> =
        s.db.query_row(
            "SELECT status FROM agent_runs WHERE id=? AND owner=?",
            params![id, user],
            |r| r.get(0),
        )
        .optional()?;
    let status = status.ok_or_else(ApiError::not_found)?;
    let canceled = matches!(status.as_str(), "queued" | "running");
    if canceled {
        s.db.execute("UPDATE agent_runs SET status='stopped',lease_hash=NULL,updated=? WHERE id=? AND owner=?",params![store::now(),id,user])?;
    }
    Ok(Json(
        json!({"ok":true,"status":if canceled{"stopped"}else{&status},"canceled":canceled,"automaticRetry":false}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Claim {
    adapter_id: String,
    config_digest: String,
    #[serde(default)]
    run_id: Option<String>,
}
async fn claim(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Claim>,
) -> ApiResult<Json<Value>> {
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    expire(&s)?;
    let a = adapter(&s, &user, &i.adapter_id)?;
    if a["configDigest"] != i.config_digest {
        return Err(ApiError::conflict(
            "ADAPTER_CHANGED",
            "장치 설정이 변경되었습니다. 다시 등록하고 작업을 새로 요청하세요",
        ));
    }
    let id:Option<String>=s.db.query_row("SELECT id FROM agent_runs WHERE owner=? AND adapter_id=? AND status='queued' AND (? IS NULL OR id=?) ORDER BY created LIMIT 1",params![user,i.adapter_id,i.run_id,i.run_id],|r|r.get(0)).optional()?;
    let Some(id) = id else {
        return Ok(Json(json!({"run":null})));
    };
    let job = run(&s, &user, &id)?;
    s.role(
        &user,
        &s.canvas_project(job["canvasId"].as_str().unwrap())?,
        false,
    )?;
    if job["adapter"]["configDigest"] != i.config_digest {
        return Err(ApiError::conflict(
            "ADAPTER_CHANGED",
            "대기 작업의 장치 설정과 현재 설정이 다릅니다",
        ));
    }
    let lease = store::id();
    let until = store::now() + 30;
    let tx = s.db.transaction()?;
    tx.execute("UPDATE agent_runs SET status='running',lease_hash=?,lease_until=?,updated=? WHERE id=? AND status='queued'",params![store::digest(lease.as_bytes()),until,store::now(),id])?;
    tx.commit()?;
    Ok(Json(
        json!({"run":run(&s,&user,&id)?,"lease":lease,"leaseUntil":until}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lease {
    lease: String,
}
fn authorize_lease(s: &Store, user: &str, id: &str, lease: &str) -> ApiResult<Value> {
    let job = run(s, user, id)?;
    s.role(
        user,
        &s.canvas_project(job["canvasId"].as_str().unwrap())?,
        false,
    )?;
    adapter(s, user, job["adapter"]["id"].as_str().unwrap())?;
    let valid: bool = s.db.query_row(
        "SELECT status='running' AND lease_hash=? AND lease_until>=? FROM agent_runs WHERE id=?",
        params![store::digest(lease.as_bytes()), store::now(), id],
        |r| r.get(0),
    )?;
    if !valid {
        return Err(ApiError::conflict(
            "AGENT_STOPPED",
            "작업이 중지·만료되었습니다. 모델 요청을 중단하세요",
        ));
    }
    Ok(job)
}
async fn heartbeat(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<Lease>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    authorize_lease(&s, &user, &id, &i.lease)?;
    s.db.execute(
        "UPDATE agent_runs SET lease_until=?,updated=? WHERE id=?",
        params![store::now() + 30, store::now(), id],
    )?;
    Ok(Json(json!({"ok":true,"leaseUntil":store::now()+30})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResultInput {
    lease: String,
    #[serde(default)]
    proposal: Option<Value>,
    #[serde(default)]
    error_code: Option<String>,
    #[serde(default)]
    usage: Option<Value>,
    #[serde(default)]
    events: Vec<Value>,
}
pub(crate) fn operation_group(op: &Operation) -> ApiResult<String> {
    Ok(match op {
        Operation::Create { object } => object.id.clone(),
        Operation::Patch { id, .. }
        | Operation::UiApply { id, .. }
        | Operation::Delete { id }
        | Operation::TextInsert { id, .. }
        | Operation::TextDelete { id, .. } => id.clone(),
        _ => {
            return Err(bad(
                "모델은 이력 복원·확장 migration을 자동 제안할 수 없습니다",
            ))
        }
    })
}
pub(crate) fn proposal_ops(value: &Value) -> ApiResult<Vec<Operation>> {
    let ops: Vec<Operation> = serde_json::from_value(
        value
            .get("operations")
            .cloned()
            .ok_or_else(|| bad("operations 배열이 필요합니다"))?,
    )
    .map_err(|_| bad("공통 명령 형식이 아닙니다"))?;
    if ops.is_empty() || ops.len() > 200 || value.to_string().len() > 512 * 1024 {
        return Err(bad("변경안은 1~200 operation, 512KiB 이하여야 합니다"));
    }
    for op in &ops {
        operation_group(op)?;
    }
    Ok(ops)
}
pub(crate) fn command(ops: Vec<Operation>, revision: &str, key: &str) -> Command {
    Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: key.into(),
        expected_revision: Some(revision.into()),
        operations: ops,
    }
}
fn validate_candidate(
    s: &Store,
    user: &str,
    canvas: &str,
    cmd: &Command,
) -> ApiResult<(Vec<Object>, Value)> {
    let bytes: Vec<u8> =
        s.db.query_row("SELECT state FROM canvases WHERE id=?", [canvas], |r| {
            r.get(0)
        })?;
    let before = wa_core::objects(&wa_core::load(&bytes)?)?;
    let (_, _, after) = wa_core::command(&bytes, cmd)?;
    crate::plugins::validate_change(&s.db, canvas, &bytes, &after, Some(cmd))?;
    crate::review::validate_change(&s.db, canvas, user, &before, &after, false)?;
    let indexed = |objects: &[Object]| -> Value {
        Value::Object(
            objects
                .iter()
                .map(|o| (o.id.clone(), serde_json::to_value(o).unwrap()))
                .collect(),
        )
    };
    let diff = json_patch::diff(&indexed(&before), &indexed(&after));
    Ok((after, serde_json::to_value(diff).unwrap()))
}
async fn result(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<ResultInput>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let job = authorize_lease(&s, &user, &id, &i.lease)?;
    if i.events.len() > 30 || serde_json::to_vec(&i.events).unwrap().len() > 16384 {
        return Err(bad("도구 이력 크기 초과"));
    }
    let (status, proposal) = if let Some(code) = i.error_code {
        if !matches!(
            code.as_str(),
            "MODEL_UNAVAILABLE"
                | "MODEL_LIMIT"
                | "MODEL_TIMEOUT"
                | "MODEL_OUTPUT_LIMIT"
                | "INVALID_PROPOSAL"
                | "MODEL_FAILED"
                | "LOCAL_PERMISSION"
                | "STOPPED"
        ) {
            return Err(bad("실패 코드 형식 오류"));
        }
        (
            "failed",
            json!({"errorCode":code,"events":i.events,"automaticFallback":false}),
        )
    } else {
        let p = i
            .proposal
            .ok_or_else(|| bad("결과 또는 실패 코드가 필요합니다"))?;
        validate_scope(&proposal_ops(&p)?, &job)?; // Full validation happens against the exact current revision at review, without side effects.
        if i.usage.as_ref().is_some_and(|u| u.to_string().len() > 2000) {
            return Err(bad("usage 크기 초과"));
        }
        (
            "review",
            json!({"operations":p["operations"],"summary":p["summary"].as_str().unwrap_or("").chars().take(4000).collect::<String>(),"usage":i.usage,"events":i.events,"adapter":job["adapter"]}),
        )
    };
    s.db.execute("UPDATE agent_runs SET status=?,proposal=?,lease_hash=NULL,lease_until=NULL,updated=? WHERE id=?",params![status,proposal.to_string(),store::now(),id])?;
    Ok(Json(run(&s, &user, &id)?))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    #[serde(default)]
    groups: Vec<String>,
}
fn selection(
    s: &Store,
    user: &str,
    id: &str,
    groups: &[String],
) -> ApiResult<(Value, Command, Value, Vec<String>)> {
    let job = run(s, user, id)?;
    if !matches!(job["status"].as_str(), Some("review" | "partial")) {
        return Err(ApiError::conflict(
            "AGENT_STATE",
            "검토 가능한 변경안이 아닙니다",
        ));
    }
    let canvas = job["canvasId"].as_str().unwrap();
    s.role(user, &s.canvas_project(canvas)?, false)?;
    let current = s.canvas(user, canvas)?;
    let revision = job["baseline"].as_str().unwrap();
    if current["revision"] != revision {
        return Err(ApiError::conflict(
            "REVISION_CONFLICT",
            "문서가 변경되었습니다. 새 문맥으로 다시 생성하세요. 이전 변경안은 보존됩니다",
        ));
    }
    let ops = proposal_ops(&job["proposal"])?;
    validate_scope(&ops, &job)?;
    let applied: Vec<String> =
        serde_json::from_value(job["appliedGroups"].clone()).map_err(|_| ApiError::internal())?;
    let available: BTreeSet<String> = ops.iter().map(operation_group).collect::<ApiResult<_>>()?;
    let chosen: BTreeSet<String> = if groups.is_empty() {
        available
            .iter()
            .filter(|g| !applied.contains(g))
            .cloned()
            .collect()
    } else {
        groups.iter().cloned().collect()
    };
    if chosen.is_empty()
        || !chosen.is_subset(&available)
        || chosen.iter().any(|g| applied.contains(g))
    {
        return Err(bad("적용할 미처리 오브젝트 그룹을 선택하세요"));
    }
    let ops = ops
        .into_iter()
        .filter(|op| chosen.contains(&operation_group(op).unwrap()))
        .collect();
    let cmd = command(ops, revision, "preview");
    let (_, diff) = validate_candidate(s, user, canvas, &cmd)?;
    if diff.as_array().is_none_or(Vec::is_empty) {
        return Err(ApiError::bad(
            "AGENT_NO_CHANGES",
            "현재 문서와 같은 변경안입니다. 적용할 실제 diff가 없습니다",
        ));
    }

    Ok((job, cmd, diff, chosen.into_iter().collect()))
}
async fn preview(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<Selection>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let (job, cmd, diff, groups) = selection(&s, &user, &id, &i.groups)?;
    let hash = store::digest(
        json!({"command":cmd,"diff":diff,"run":id})
            .to_string()
            .as_bytes(),
    );
    Ok(Json(
        json!({"runId":id,"revision":job["baseline"],"groups":groups,"changes":diff,"command":cmd,"previewHash":hash}),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Apply {
    groups: Vec<String>,
    expected_revision: String,
    preview_hash: String,
    idempotency_key: String,
    confirm: bool,
}
pub struct Receipt {
    pub run_id: String,
    pub owner: String,
    pub groups: Vec<String>,
}
pub fn commit_receipt(tx: &Transaction<'_>, receipt: &Receipt, revision: &str) -> ApiResult<()> {
    let (proposal, applied): (String, String) = tx.query_row(
        "SELECT proposal,applied FROM agent_runs WHERE id=? AND owner=?",
        params![receipt.run_id, receipt.owner],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut applied: Vec<String> =
        serde_json::from_str(&applied).map_err(|_| ApiError::internal())?;
    for group in &receipt.groups {
        if !applied.contains(group) {
            applied.push(group.clone());
        }
    }
    let all: BTreeSet<_> = proposal_ops(&parse(proposal)?)?
        .iter()
        .map(operation_group)
        .collect::<ApiResult<_>>()?;
    let status = if all.iter().all(|g| applied.contains(g)) {
        "applied"
    } else {
        "partial"
    };
    tx.execute(
        "UPDATE agent_runs SET applied=?,status=?,baseline=?,updated=? WHERE id=? AND owner=?",
        params![
            serde_json::to_string(&applied).unwrap(),
            status,
            revision,
            store::now(),
            receipt.run_id,
            receipt.owner
        ],
    )?;
    Ok(())
}
async fn apply(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<Apply>,
) -> ApiResult<Json<Value>> {
    if !i.confirm {
        return Err(bad("검토한 diff의 명시적 적용 승인이 필요합니다"));
    }
    let mut s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    // Recover a successful retry before selecting already-applied groups. Verify full submitted payload.
    let payload = json!({"agentRun":id,"groups":i.groups,"expectedRevision":i.expected_revision,"previewHash":i.preview_hash,"idempotencyKey":i.idempotency_key,"confirm":true});
    let canvas: String =
        s.db.query_row(
            "SELECT canvas_id FROM agent_runs WHERE id=? AND owner=?",
            params![id, user],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(ApiError::not_found)?;
    s.role(&user, &s.canvas_project(&canvas)?, true)?;
    let old: Option<(String, String)> =
        s.db.query_row(
            "SELECT digest,result FROM requests WHERE canvas_id=? AND user_id=? AND key=?",
            params![canvas, user, i.idempotency_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((digest, result)) = old {
        s.role(&user, &s.canvas_project(&canvas)?, true)?;
        if digest != store::digest(payload.to_string().as_bytes()) {
            return Err(ApiError::conflict(
                "IDEMPOTENCY_CONFLICT",
                "같은 키의 다른 요청",
            ));
        }
        let mut result = parse(result)?;
        result["replayed"] = json!(true);
        return Ok(Json(result));
    }
    let (job, mut cmd, diff, groups) = selection(&s, &user, &id, &i.groups)?;
    let hash = store::digest(
        json!({"command":cmd,"diff":diff,"run":id})
            .to_string()
            .as_bytes(),
    );
    if job["baseline"] != i.expected_revision || hash != i.preview_hash {
        return Err(ApiError::conflict(
            "PREVIEW_CHANGED",
            "현재 문서의 diff를 다시 검토하세요",
        ));
    }
    cmd.idempotency_key = i.idempotency_key.clone();
    let receipt = Receipt {
        run_id: id,
        owner: user.clone(),
        groups,
    };
    let (value, event) = s.apply_agent(
        &user,
        &canvas,
        store::ApplyRequest {
            key: &i.idempotency_key,
            payload: &payload,
            expected: Some(&i.expected_revision),
            command: Some(&cmd),
            update: None,
        },
        &receipt,
    )?;
    if let Some(event) = event {
        let _ = app.events.send(event);
    }
    Ok(Json(value))
}

#[cfg(test)]
#[path = "agents_tests.rs"]
mod tests;
