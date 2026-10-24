//! Optional, user-device media processing. Private proposals precede shared mutations.
use crate::*;
use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::{io::Cursor, sync::OnceLock};
use wa_core::{Command, Object, Operation};

pub const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_PIXELS: u64 = 16_000_000;
pub fn initialize(db: &Connection) -> ApiResult<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS media_providers(id TEXT NOT NULL,owner TEXT NOT NULL REFERENCES users(id),metadata TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(id,owner));CREATE TABLE IF NOT EXISTS media_jobs(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,provider_id TEXT NOT NULL,operation TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,result BLOB,result_mime TEXT,result_meta TEXT NOT NULL DEFAULT '{}',lease_hash TEXT,lease_until INTEGER,applied_revision TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS media_jobs_owner ON media_jobs(owner,created);")?;
    db.execute("UPDATE media_jobs SET status='interrupted',lease_hash=NULL,lease_until=NULL,updated=? WHERE status IN ('queued','running')",[store::now()])?;
    Ok(())
}
fn bad(message: &str) -> ApiError {
    ApiError::bad("MEDIA_VALIDATION", message)
}
fn text(value: &str, limit: usize) -> ApiResult<()> {
    if value.trim().is_empty() || value.chars().count() > limit {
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
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        Err(bad("도구 식별자 형식 오류"))
    } else {
        Ok(())
    }
}
fn parse(value: String) -> ApiResult<Value> {
    serde_json::from_str(&value).map_err(|_| ApiError::internal())
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Provider {
    id: String,
    label: String,
    kind: String,
    operations: Vec<String>,
    engine: String,
    device: String,
    config_digest: String,
    usage_cost: String,
}
fn provider(db: &Connection, user: &str, id: &str) -> ApiResult<Value> {
    let raw: Option<String> = db
        .query_row(
            "SELECT metadata FROM media_providers WHERE owner=? AND id=?",
            params![user, id],
            |r| r.get(0),
        )
        .optional()?;
    parse(raw.ok_or_else(ApiError::not_found)?)
}
#[derive(Clone)]
struct Job {
    id: String,
    canvas: String,
    operation: String,
    status: String,
    body: Value,
    mime: Option<String>,
    meta: Value,
    applied: Option<String>,
    created: i64,
    updated: i64,
}
impl Job {
    fn public(&self) -> Value {
        json!({"id":self.id,"canvasId":self.canvas,"operation":self.operation,"status":self.status,"input":self.body,"result":self.meta,"resultMime":self.mime,"resultUrl":self.mime.as_ref().map(|_|format!("/api/media/jobs/{}/file",self.id)),"appliedRevision":self.applied,"createdAt":self.created,"updatedAt":self.updated})
    }
}
fn job(s: &Store, user: &str, id: &str, write: bool) -> ApiResult<Job> {
    let row=s.db.query_row("SELECT id,canvas_id,operation,status,body,result_mime,result_meta,applied_revision,created,updated FROM media_jobs WHERE id=? AND owner=?",params![id,user],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,Option<String>>(5)?,r.get::<_,String>(6)?,r.get::<_,Option<String>>(7)?,r.get::<_,i64>(8)?,r.get::<_,i64>(9)?))).optional()?.ok_or_else(ApiError::not_found)?;
    s.role(user, &s.canvas_project(&row.1)?, write)?;
    Ok(Job {
        id: row.0,
        canvas: row.1,
        operation: row.2,
        status: row.3,
        body: parse(row.4)?,
        mime: row.5,
        meta: parse(row.6)?,
        applied: row.7,
        created: row.8,
        updated: row.9,
    })
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/media/providers", get(providers).post(register))
        .route(
            "/media/providers/{id}",
            axum::routing::delete(remove_provider),
        )
        .route("/media/jobs", get(jobs).post(create))
        .route("/media/jobs/{id}", get(show))
        .route("/media/jobs/{id}/file", get(file))
        .route("/media/jobs/{id}/stop", post(stop))
        .route("/media/jobs/{id}/result", post(result))
        .route("/media/jobs/{id}/apply", post(apply))
        .route("/media/claim", post(claim))
}
async fn providers(State(app): State<App>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let mut st = s.db.prepare(
        "SELECT metadata FROM media_providers WHERE owner=? ORDER BY updated DESC LIMIT 100",
    )?;
    let values = st
        .query_map([user], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(
        json!({"providers":values.into_iter().map(parse).collect::<ApiResult<Vec<_>>>()?,"billingProxy":false,"automaticFallback":false,"requiredApiKey":false}),
    ))
}
async fn register(
    State(app): State<App>,
    h: HeaderMap,
    Input(input): Input<Provider>,
) -> ApiResult<Json<Value>> {
    key(&input.id)?;
    text(&input.label, 120)?;
    text(&input.engine, 120)?;
    text(&input.device, 120)?;
    if !matches!(input.kind.as_str(), "worker" | "external")
        || !matches!(
            input.usage_cost.as_str(),
            "local-compute" | "existing-tool" | "provider-defined"
        )
        || input.operations.is_empty()
        || input.operations.len() > 3
        || input
            .operations
            .iter()
            .any(|op| !matches!(op.as_str(), "remove-background" | "vectorize" | "generate"))
        || input.config_digest.len() != 64
        || !input.config_digest.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(bad("미디어 도구 capability 형식 오류"));
    }
    if input.kind == "external" && input.operations.iter().any(|op| op != "generate") {
        return Err(bad("외부 파일 제출 도구는 생성 작업에 사용하세요"));
    }
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let value = serde_json::to_value(&input).map_err(|_| ApiError::internal())?;
    s.db.execute("INSERT INTO media_providers VALUES(?,?,?,?) ON CONFLICT(id,owner) DO UPDATE SET metadata=excluded.metadata,updated=excluded.updated",params![input.id,user,value.to_string(),store::now()])?;
    Ok(Json(json!({"provider":value})))
}
async fn remove_provider(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    s.db.execute(
        "DELETE FROM media_providers WHERE owner=? AND id=?",
        params![user, id],
    )?;
    s.db.execute("UPDATE media_jobs SET status='stopped',lease_hash=NULL,updated=? WHERE owner=? AND provider_id=? AND status IN ('queued','running','awaiting-external')",params![store::now(),user,id])?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    #[serde(default = "default_dimension")]
    max_dimension: u32,
    #[serde(default = "default_colormode")]
    color_mode: String,
}
fn default_dimension() -> u32 {
    512
}
fn default_colormode() -> String {
    "color".into()
}
impl Default for Options {
    fn default() -> Self {
        Self {
            max_dimension: default_dimension(),
            color_mode: default_colormode(),
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    canvas_id: String,
    provider_id: String,
    operation: String,
    #[serde(default)]
    source_object_id: Option<String>,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    options: Options,
}
async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Create>,
) -> ApiResult<Json<Value>> {
    if ![256, 512, 1024, 2048].contains(&i.options.max_dimension)
        || !matches!(i.options.color_mode.as_str(), "color" | "binary")
    {
        return Err(bad("해상도·색상 옵션 범위를 확인하세요"));
    }
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let document = s.canvas(&user, &i.canvas_id)?;
    let project = s.canvas_project(&i.canvas_id)?;
    s.role(&user, &project, false)?;
    let p = provider(&s.db, &user, &i.provider_id)?;
    if !p["operations"]
        .as_array()
        .is_some_and(|ops| ops.iter().any(|op| op == &i.operation))
    {
        return Err(bad("선택 도구가 이 작업을 지원하지 않습니다"));
    }
    let count:i64=s.db.query_row("SELECT COUNT(*) FROM media_jobs WHERE owner=? AND status NOT IN ('applied','stopped','failed')",[&user],|r|r.get(0))?;
    if count >= 50 {
        return Err(bad("대기·미적용 미디어 작업은 최대 50개입니다"));
    }
    let source = if i.operation == "generate" {
        text(&i.prompt, 4000)?;
        Value::Null
    } else {
        let source = document["objects"]
            .as_array()
            .and_then(|objects| {
                objects
                    .iter()
                    .find(|o| o["id"].as_str() == i.source_object_id.as_deref())
            })
            .filter(|o| o["kind"] == "image")
            .ok_or_else(|| bad("자체 첨부가 있는 이미지 오브젝트를 선택하세요"))?;
        let asset = source["data"]["url"]
            .as_str()
            .and_then(|url| url.strip_prefix("/api/assets/"))
            .ok_or_else(|| bad("원본을 자체 서버 첨부로 저장한 뒤 가공하세요"))?;
        let (mime, bytes): (String, Vec<u8>) =
            s.db.query_row(
                "SELECT mime,bytes FROM assets WHERE id=? AND project_id=?",
                params![asset, project],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(ApiError::not_found)?;
        if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp")
            || bytes.len() > MAX_BYTES
        {
            return Err(bad("가공 입력은 PNG·JPEG·WebP, 최대 8MiB입니다"));
        }
        json!({"objectId":source["id"],"title":source["title"],"assetId":asset,"sha256":store::digest(&bytes),"bytes":bytes.len(),"mime":mime,"x":source["x"],"y":source["y"],"width":source["width"],"height":source["height"],"scope":"whole-original-attachment"})
    };
    let id = store::id();
    let body = json!({"source":source,"prompt":i.prompt,"options":i.options,"provider":p,"baselineRevision":document["revision"],"assetId":store::id(),"objectId":store::id()});
    let status = if body["provider"]["kind"] == "external" {
        "awaiting-external"
    } else {
        "queued"
    };
    s.db.execute("INSERT INTO media_jobs(id,owner,canvas_id,provider_id,operation,status,body,created,updated) VALUES(?,?,?,?,?,?,?,?,?)",params![id,user,i.canvas_id,i.provider_id,i.operation,status,body.to_string(),store::now(),store::now()])?;
    Ok(Json(json!({"job":job(&s,&user,&id,false)?.public()})))
}
#[derive(Deserialize)]
struct Filter {
    canvas: Option<String>,
}
async fn jobs(
    State(app): State<App>,
    h: HeaderMap,
    Query(filter): Query<Filter>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let mut st=s.db.prepare("SELECT id FROM media_jobs WHERE owner=? AND (? IS NULL OR canvas_id=?) ORDER BY created DESC LIMIT 100")?;
    let ids = st
        .query_map(params![user, filter.canvas, filter.canvas], |r| {
            r.get::<_, String>(0)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let values = ids
        .into_iter()
        .filter_map(|id| job(&s, &user, &id, false).ok().map(|j| j.public()))
        .collect::<Vec<_>>();
    Ok(Json(json!({"jobs":values})))
}
async fn show(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let j = job(&s, &user, &id, false)?;
    let document = s.canvas(&user, &j.canvas)?;
    let mut value = j.public();
    value["currentRevision"] = document["revision"].clone();
    Ok(Json(json!({"job":value})))
}
async fn stop(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let j = job(&s, &user, &id, false)?;
    if j.status == "applied" {
        return Err(ApiError::conflict(
            "ALREADY_APPLIED",
            "적용한 변경은 문서의 개인 실행 취소로 되돌리세요",
        ));
    }
    s.db.execute("UPDATE media_jobs SET status='stopped',lease_hash=NULL,lease_until=NULL,updated=? WHERE id=?",params![store::now(),id])?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Claim {
    provider_id: String,
    job_id: Option<String>,
}
async fn claim(
    State(app): State<App>,
    h: HeaderMap,
    Input(i): Input<Claim>,
) -> ApiResult<Json<Value>> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let p = provider(&s.db, &user, &i.provider_id)?;
    if p["kind"] != "worker" {
        return Err(bad("외부 도구는 명시적 생성 파일 제출을 사용하세요"));
    }
    let id:Option<String>=s.db.query_row("SELECT id FROM media_jobs WHERE owner=? AND provider_id=? AND status='queued' AND (? IS NULL OR id=?) ORDER BY created LIMIT 1",params![user,i.provider_id,i.job_id,i.job_id],|r|r.get(0)).optional()?;
    let Some(id) = id else {
        return Ok(Json(json!({"job":null})));
    };
    let j = job(&s, &user, &id, false)?;
    if j.body["provider"]["configDigest"] != p["configDigest"] {
        return Err(ApiError::conflict(
            "MEDIA_PROVIDER_CHANGED",
            "대기 이후 도구 설정이 변경되었습니다. 작업을 취소하고 새 설정으로 다시 준비하세요",
        ));
    }
    let lease = format!("{}{}", store::id(), store::id());
    s.db.execute("UPDATE media_jobs SET status='running',lease_hash=?,lease_until=?,updated=? WHERE id=? AND status='queued'",params![store::digest(lease.as_bytes()),store::now()+180,store::now(),id])?;
    let mut value = j.public();
    value["status"] = json!("running");
    Ok(Json(json!({"job":value,"lease":lease})))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    pub width: u32,
    pub height: u32,
    pub mime: String,
    pub vector_paths: usize,
    pub transparent_pixels: u64,
    pub opaque_pixels: u64,
}
pub fn inspect(bytes: &[u8], mime: &str) -> ApiResult<Inspection> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(bad("미디어 결과는 8MiB 이하의 파일이어야 합니다"));
    }
    if mime == "image/svg+xml" {
        return inspect_svg(bytes);
    }
    let format = match mime {
        "image/png" => image::ImageFormat::Png,
        "image/jpeg" => image::ImageFormat::Jpeg,
        "image/webp" => image::ImageFormat::WebP,
        _ => return Err(bad("결과는 PNG·JPEG·WebP·정적 SVG여야 합니다")),
    };
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits.clone());
    let (width, height) = reader
        .into_dimensions()
        .map_err(|_| bad("이미지 header·dimension이 유효하지 않습니다"))?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(bad("이미지 결과는 최대 1600만 픽셀·가로/세로 8192입니다"));
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| bad("이미지 원문을 디코드하지 못했습니다"))?;
    let rgba = image.to_rgba8();
    let transparent_pixels = rgba.pixels().filter(|pixel| pixel[3] == 0).count() as u64;
    let opaque_pixels = rgba.pixels().filter(|pixel| pixel[3] == 255).count() as u64;
    Ok(Inspection {
        width,
        height,
        mime: mime.into(),
        vector_paths: 0,
        transparent_pixels,
        opaque_pixels,
    })
}
fn inspect_svg(bytes: &[u8]) -> ApiResult<Inspection> {
    let input = std::str::from_utf8(bytes).map_err(|_| bad("SVG는 UTF-8이어야 합니다"))?;
    let options = roxmltree::ParsingOptions {
        allow_dtd: false,
        nodes_limit: 10000,
        ..Default::default()
    };
    let document = roxmltree::Document::parse_with_options(input, options)
        .map_err(|_| bad("SVG XML·크기·DTD 제한을 확인하세요"))?;
    let root = document.root_element();
    if root.tag_name().name() != "svg"
        || root.tag_name().namespace() != Some("http://www.w3.org/2000/svg")
    {
        return Err(bad("SVG root namespace가 유효하지 않습니다"));
    }
    let number = |name: &str| {
        root.attribute(name)
            .and_then(|s| s.strip_suffix("px").unwrap_or(s).parse::<f64>().ok())
    };
    let (width, height) = match (number("width"), number("height")) {
        (Some(w), Some(h)) => (w, h),
        _ => {
            let v = root
                .attribute("viewBox")
                .unwrap_or("")
                .split(|c: char| c.is_whitespace() || c == ',')
                .filter(|s| !s.is_empty())
                .map(str::parse::<f64>)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| bad("SVG viewBox 오류"))?;
            if v.len() != 4 {
                return Err(bad("SVG width/height 또는 viewBox가 필요합니다"));
            }
            (v[2], v[3])
        }
    };
    if !width.is_finite()
        || !height.is_finite()
        || width < 1.0
        || height < 1.0
        || width > 8192.0
        || height > 8192.0
        || width * height > MAX_PIXELS as f64
    {
        return Err(bad("SVG dimension 제한을 확인하세요"));
    }
    let mut paths = 0;
    for node in document.descendants().filter(|n| n.is_element()) {
        if !matches!(
            node.tag_name().name(),
            "svg"
                | "g"
                | "path"
                | "rect"
                | "circle"
                | "ellipse"
                | "polygon"
                | "polyline"
                | "line"
                | "defs"
                | "linearGradient"
                | "radialGradient"
                | "stop"
                | "clipPath"
                | "title"
                | "desc"
        ) {
            return Err(bad("미디어 SVG는 정적 geometry만 허용합니다. script·foreignObject·외부 자원은 제외하세요"));
        }
        if node.tag_name().name() == "path" {
            paths += 1
        }
        for attribute in node.attributes() {
            let name = attribute.name().to_ascii_lowercase();
            let value = attribute.value().to_ascii_lowercase();
            if name.starts_with("on")
                || name == "style"
                || name == "href"
                || value.contains("javascript:")
                || value.contains("data:")
                || value.contains("http:")
                || value.contains("https:")
                || value.contains("url(") && !value.trim_start().starts_with("url(#")
            {
                return Err(bad("SVG의 실행·외부 참조·inline style은 허용하지 않습니다"));
            }
        }
    }
    if paths == 0 {
        return Err(bad("SVG 결과에 실제 vector path가 필요합니다"));
    }
    Ok(Inspection {
        width: width.ceil() as u32,
        height: height.ceil() as u32,
        mime: "image/svg+xml".into(),
        vector_paths: paths,
        transparent_pixels: 0,
        opaque_pixels: 0,
    })
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResultInput {
    #[serde(default)]
    lease: Option<String>,
    #[serde(default)]
    bytes_base64: Option<String>,
    #[serde(default)]
    mime: Option<String>,
    #[serde(default)]
    engine: String,
    #[serde(default)]
    error: bool,
}
async fn result(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<ResultInput>,
) -> ApiResult<Json<Value>> {
    let owner = {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        let j = job(&s, &user, &id, false)?;
        validate_lease(&s, &j, i.lease.as_deref())?;
        user
    };
    if i.error {
        let s = app.store.lock().unwrap();
        let current = auth(&s, &h)?;
        if current != owner {
            return Err(ApiError::unauthorized());
        }
        let j = job(&s, &owner, &id, false)?;
        validate_lease(&s, &j, i.lease.as_deref())?;
        s.db.execute("UPDATE media_jobs SET status='failed',lease_hash=NULL,lease_until=NULL,updated=? WHERE id=?",params![store::now(),id])?;
        return Ok(Json(json!({"job":job(&s,&owner,&id,false)?.public()})));
    }
    static VALIDATION: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let permit = VALIDATION
        .get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1)))
        .clone()
        .try_acquire_owned()
        .map_err(|_| ApiError {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "MEDIA_BUSY".into(),
            message: "다른 미디어 결과를 확인하고 있습니다. 잠시 후 다시 제출하세요".into(),
        })?;
    text(&i.engine, 120)?;
    let encoded = i
        .bytes_base64
        .as_deref()
        .ok_or_else(|| bad("결과 파일이 필요합니다"))?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(bad("미디어 결과는 최대 8MiB입니다"));
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| bad("결과 base64 형식 오류"))?;
    let mime = i.mime.ok_or_else(|| bad("결과 MIME이 필요합니다"))?;
    let (bytes, mime, inspection) = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let metadata = inspect(&bytes, &mime)?;
        Ok::<_, ApiError>((bytes, mime, metadata))
    })
    .await
    .map_err(|_| ApiError::internal())??;
    let s = app.store.lock().unwrap();
    let current = auth(&s, &h)?;
    if current != owner {
        return Err(ApiError::unauthorized());
    }
    let j = job(&s, &owner, &id, false)?;
    validate_lease(&s, &j, i.lease.as_deref())?;
    let metadata = json!({"inspection":inspection,"sha256":store::digest(&bytes),"bytes":bytes.len(),"reportedEngine":i.engine,"provenance":"tool-reported"});
    s.db.execute("UPDATE media_jobs SET status='ready',result=?,result_mime=?,result_meta=?,lease_hash=NULL,lease_until=NULL,updated=? WHERE id=?",params![bytes,mime,metadata.to_string(),store::now(),id])?;
    Ok(Json(json!({"job":job(&s,&owner,&id,false)?.public()})))
}
fn validate_lease(s: &Store, j: &Job, lease: Option<&str>) -> ApiResult<()> {
    if j.status == "awaiting-external" && j.body["provider"]["kind"] == "external" {
        return Ok(());
    }
    let (hash, until): (Option<String>, Option<i64>) = s.db.query_row(
        "SELECT lease_hash,lease_until FROM media_jobs WHERE id=?",
        [&j.id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if j.status != "running"
        || until.is_none_or(|v| v < store::now())
        || lease.is_none_or(|token| hash.as_deref() != Some(&store::digest(token.as_bytes())))
    {
        return Err(ApiError::conflict(
            "MEDIA_LEASE",
            "취소·중단·만료한 작업 결과는 제출할 수 없습니다",
        ));
    }
    Ok(())
}
async fn file(State(app): State<App>, h: HeaderMap, Path(id): Path<String>) -> ApiResult<Response> {
    let s = app.store.lock().unwrap();
    let user = auth(&s, &h)?;
    let j = job(&s, &user, &id, false)?;
    let bytes: Vec<u8> =
        s.db.query_row(
            "SELECT result FROM media_jobs WHERE id=? AND result IS NOT NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(ApiError::not_found)?;
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(
        "content-type",
        j.mime
            .as_deref()
            .unwrap_or("application/octet-stream")
            .parse()
            .map_err(|_| ApiError::internal())?,
    );
    headers.insert("cache-control", "private, no-store".parse().unwrap());
    headers.insert(
        "content-security-policy",
        "default-src 'none'; sandbox".parse().unwrap(),
    );
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    Ok(response)
}

pub struct Receipt {
    pub job_id: String,
    pub owner: String,
    pub asset_id: String,
    pub project: String,
}
pub fn commit_receipt(tx: &Transaction<'_>, receipt: &Receipt, revision: &str) -> ApiResult<()> {
    let (status, mime, bytes): (String, String, Vec<u8>) = tx.query_row(
        "SELECT status,result_mime,result FROM media_jobs WHERE id=? AND owner=?",
        params![receipt.job_id, receipt.owner],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if status != "ready" {
        return Err(ApiError::conflict(
            "MEDIA_STATE",
            "미리 본 결과가 변경되었습니다",
        ));
    }
    let extension = if mime == "image/svg+xml" {
        "svg"
    } else if mime == "image/jpeg" {
        "jpg"
    } else if mime == "image/webp" {
        "webp"
    } else {
        "png"
    };
    tx.execute(
        "INSERT INTO assets VALUES(?,?,?,?,?,?)",
        params![
            receipt.asset_id,
            receipt.project,
            format!("media-{}.{}", receipt.job_id, extension),
            mime,
            bytes,
            store::now()
        ],
    )?;
    tx.execute("UPDATE media_jobs SET status='applied',applied_revision=?,updated=? WHERE id=? AND owner=?",params![revision,store::now(),receipt.job_id,receipt.owner])?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Apply {
    expected_revision: String,
    idempotency_key: String,
    confirm: bool,
}
async fn apply(
    State(app): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Input(i): Input<Apply>,
) -> ApiResult<Json<Value>> {
    if !i.confirm {
        return Err(bad("미리 본 결과의 명시적 적용 승인이 필요합니다"));
    }
    // Consult the common receipt before remote storage: a retry never needs another PUT.
    {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        let j = job(&s, &user, &id, true)?;
        let payload = json!({"mediaJob":id,"expectedRevision":i.expected_revision,"idempotencyKey":i.idempotency_key,"confirm":true});
        let previous: Option<(String, String)> =
            s.db.query_row(
                "SELECT digest,result FROM requests WHERE canvas_id=? AND user_id=? AND key=?",
                params![j.canvas, user, i.idempotency_key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((digest, raw)) = previous {
            if digest != store::digest(payload.to_string().as_bytes()) {
                return Err(ApiError::conflict(
                    "IDEMPOTENCY_CONFLICT",
                    "같은 키에 다른 요청이 저장되어 있습니다",
                ));
            }
            let mut value = parse(raw)?;
            value["replayed"] = json!(true);
            return Ok(Json(value));
        }
        if j.status == "applied" {
            return Err(ApiError::conflict(
                "ALREADY_APPLIED",
                "이 결과는 이미 적용했습니다. 개인 실행 취소를 사용하세요",
            ));
        }
    }
    let (owner, project, asset_id, bytes) = {
        let s = app.store.lock().unwrap();
        let user = auth(&s, &h)?;
        let j = job(&s, &user, &id, true)?;
        if j.status != "ready" && j.status != "applied" {
            return Err(ApiError::conflict(
                "MEDIA_STATE",
                "준비된 결과만 적용할 수 있습니다",
            ));
        }
        let bytes: Vec<u8> =
            s.db.query_row("SELECT result FROM media_jobs WHERE id=?", [&id], |r| {
                r.get(0)
            })?;
        (
            user,
            s.canvas_project(&j.canvas)?,
            j.body["assetId"]
                .as_str()
                .ok_or_else(ApiError::internal)?
                .to_string(),
            bytes,
        )
    };
    // Existing S3 write policy: explicit remote PUT precedes the durable SQL transaction.
    app.assets.put(&project, &asset_id, &bytes).await?;
    let outcome = (|| -> ApiResult<Value> {
        let mut s = app.store.lock().unwrap();
        let current = auth(&s, &h)?;
        if current != owner {
            return Err(ApiError::unauthorized());
        }
        let j = job(&s, &owner, &id, true)?;
        let document = s.canvas(&owner, &j.canvas)?;
        if j.status != "applied" && j.body["source"]["objectId"].is_string() {
            let source_id = j.body["source"]["objectId"].as_str().unwrap();
            let expected = format!(
                "/api/assets/{}",
                j.body["source"]["assetId"].as_str().unwrap_or("")
            );
            if !document["objects"].as_array().is_some_and(|objects| {
                objects
                    .iter()
                    .any(|object| object["id"] == source_id && object["data"]["url"] == expected)
            }) {
                return Err(ApiError::conflict(
                    "MEDIA_SOURCE_CHANGED",
                    "원본 이미지가 변경되거나 삭제되었습니다. 새 원본으로 다시 준비하세요",
                ));
            }
        }
        let source = &j.body["source"];
        let width = source["width"].as_f64().unwrap_or(384.0);
        let height = source["height"].as_f64().unwrap_or_else(|| {
            384.0 * j.meta["inspection"]["height"].as_f64().unwrap_or(1.0)
                / j.meta["inspection"]["width"].as_f64().unwrap_or(1.0)
        });
        let title = match j.operation.as_str() {
            "remove-background" => "배경 제거 결과",
            "vectorize" => "벡터화 결과",
            _ => "생성 이미지 결과",
        };
        let object = Object {
            id: j.body["objectId"]
                .as_str()
                .ok_or_else(ApiError::internal)?
                .into(),
            kind: "image".into(),
            title: title.into(),
            x: source["x"].as_f64().unwrap_or(48.0)
                + source["width"].as_f64().unwrap_or(0.0)
                + 32.0,
            y: source["y"].as_f64().unwrap_or(48.0),
            width,
            height,
            z: document["objects"].as_array().map_or(0, Vec::len) as f64,
            color: "transparent".into(),
            parent_id: None,
            text: String::new(),
            content_version: 1,
            data: json!({"url":format!("/api/assets/{asset_id}"),"alt":"명시적으로 적용한 미디어 결과","media":{"namespace":"workanything.media-result.v1","jobId":id,"operation":j.operation,"sourceObjectId":source["objectId"],"inputSha256":source["sha256"],"outputSha256":j.meta["sha256"],"provenance":"tool-reported"}}),
        };
        let command = Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: i.idempotency_key.clone(),
            expected_revision: Some(i.expected_revision.clone()),
            operations: vec![Operation::Create { object }],
        };
        let payload = json!({"mediaJob":id,"expectedRevision":i.expected_revision,"idempotencyKey":i.idempotency_key,"confirm":true});
        let receipt = Receipt {
            job_id: id.clone(),
            owner: owner.clone(),
            asset_id: asset_id.clone(),
            project: project.clone(),
        };
        let (value, event) = s.apply_media(
            &owner,
            &j.canvas,
            store::ApplyRequest {
                key: &i.idempotency_key,
                payload: &payload,
                expected: Some(&i.expected_revision),
                command: Some(&command),
                update: None,
            },
            &receipt,
        )?;
        if let Some(event) = event {
            let _ = app.events.send(event);
        }
        Ok(value)
    })();
    if outcome.is_err() {
        let exists = app
            .store
            .lock()
            .unwrap()
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM assets WHERE id=?)",
                [&asset_id],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(true);
        if !exists {
            app.assets
                .remove_uncommitted(&project, &asset_id, &bytes)
                .await;
        }
    }
    outcome.map(Json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageEncoder;
    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut output = Vec::new();
        image::codecs::png::PngEncoder::new(&mut output)
            .write_image(
                &vec![0; width as usize * height as usize * 4],
                width,
                height,
                image::ExtendedColorType::Rgba8,
            )
            .unwrap();
        output
    }
    #[test]
    fn raster_header_limits_precede_decode_and_real_alpha_is_inspected() {
        let inspected = inspect(&png(32, 24), "image/png").unwrap();
        assert_eq!(inspected.transparent_pixels, 768);
        assert_eq!(inspected.width, 32);
        // Tiny compressed files with oversized decoded dimensions are rejected.
        let bomb = png(20000, 1);
        assert!(bomb.len() < 8192);
        assert!(inspect(&bomb, "image/png").is_err());
        let mut webp = Vec::new();
        image::codecs::webp::WebPEncoder::new_lossless(&mut webp)
            .write_image(&vec![0; 8193 * 4], 8193, 1, image::ExtendedColorType::Rgba8)
            .unwrap();
        assert!(webp.len() < 8192);
        assert!(inspect(&webp, "image/webp").is_err());
        let many_pixels = png(4097, 4097);
        assert!(many_pixels.len() < 1024 * 1024);
        assert!(inspect(&many_pixels, "image/png").is_err());
        assert!(inspect(b"not a png", "image/png").is_err());
        assert!(inspect(&png(1, 1), "text/html").is_err());
    }
    #[test]
    fn static_svg_accepts_real_geometry_and_rejects_execution_and_external_resources() {
        let safe=br##"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><path fill="#ff0000" d="M0 0 L32 0 L16 24 Z"/></svg>"##;
        assert_eq!(inspect(safe, "image/svg+xml").unwrap().vector_paths, 1);
        for unsafe_svg in [
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><script>1</script><path d="M0 0Z"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><path onload="alert(1)" d="M0 0Z"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><image href="https://example.test/image.png"/><path d="M0 0Z"/></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY x "boom">]><svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><path d="M0 0Z"/></svg>"#,
        ] {
            assert!(inspect(unsafe_svg.as_bytes(), "image/svg+xml").is_err());
        }
    }
    #[test]
    fn invalid_shared_change_rolls_back_result_asset_and_approval_receipt() {
        let root = std::env::temp_dir().join(format!("wa-media-{}", store::id()));
        std::fs::create_dir(&root).unwrap();
        let mut s = Store::open(&root.join("workanything.db")).unwrap();
        let account = s
            .register("media@example.test", "Media", "media-password-1234")
            .unwrap();
        let user = account["user"]["id"].as_str().unwrap();
        let project = s.create_project(user, "Media").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let canvas = s.create_canvas(user, &project, "Media").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let id = store::id();
        let asset_id = store::id();
        let object_id = store::id();
        let before = s.canvas(user, &canvas).unwrap();
        let bytes = png(2, 2);
        s.db.execute("INSERT INTO media_jobs(id,owner,canvas_id,provider_id,operation,status,body,result,result_mime,created,updated) VALUES(?,?,?,?,?,'ready',?,?,?,0,0)",params![id,user,canvas,"cpu","remove-background","{}",bytes,"image/png"]).unwrap();
        let receipt = Receipt {
            job_id: id.clone(),
            owner: user.into(),
            asset_id: asset_id.clone(),
            project: project.clone(),
        };
        let key = "media-invalid";
        let payload = json!({"fixture":1});
        let command = Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: key.into(),
            expected_revision: Some(before["revision"].as_str().unwrap().into()),
            operations: vec![Operation::Delete { id: object_id }],
        };
        assert!(s
            .apply_media(
                user,
                &canvas,
                store::ApplyRequest {
                    key,
                    payload: &payload,
                    expected: before["revision"].as_str(),
                    command: Some(&command),
                    update: None
                },
                &receipt
            )
            .is_err());
        assert_eq!(
            s.canvas(user, &canvas).unwrap()["revision"],
            before["revision"]
        );
        assert_eq!(
            s.db.query_row("SELECT COUNT(*) FROM assets WHERE id=?", [asset_id], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap(),
            0
        );
        assert_eq!(job(&s, user, &id, false).unwrap().status, "ready");
        drop(s);
        std::fs::remove_dir_all(root).unwrap();
    }
}
