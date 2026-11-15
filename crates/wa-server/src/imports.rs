//! Explicit, device-owned import jobs. Original files, request headers and decoded assets
//! stay in memory until the owner reviews and publishes them through ordinary commands.
use crate::*;
use axum::{
    extract::{Path, State},
    routing::{get, post},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashMap},
    io::Read,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        OnceLock, Weak,
    },
    time::{Duration, Instant},
};
use wa_import::{ImportReport, ResourceKind, ResourceRef};
const ASSET_LIMIT: usize = 16 * 1024 * 1024;
const TOTAL_LIMIT: usize = 64 * 1024 * 1024;
struct Asset {
    marker: String,
    source: String,
    raw: String,
    mime: String,
    name: String,
    bytes: Vec<u8>,
}
struct ResultData {
    report: ImportReport,
    original: String,
    assets: Vec<Asset>,
}
struct Job {
    host: Weak<runtime::Runtime>,
    canvas: String,
    owner: String,
    created: Instant,
    cancel: AtomicBool,
    pid: AtomicU32,
    state: Mutex<Value>,
    data: Mutex<Option<ResultData>>,
}
impl Job {
    fn stop(&self) {
        self.cancel.store(true, Ordering::Release);
        let pid = self.pid.load(Ordering::Acquire);
        #[cfg(unix)]
        if pid > 0 {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(pid as i32),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        self.data.lock().unwrap().take();
    }
}
fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<Job>>>> = OnceLock::new();
    JOBS.get_or_init(Mutex::default)
}
fn bad(message: &str) -> ApiError {
    ApiError::bad("IMPORT_REQUEST", message)
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    jobs().lock().unwrap().retain(|_, job| {
        let remove = canvas.is_none_or(|id| job.canvas == id)
            && job
                .host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime));
        if remove {
            job.stop();
        }
        !remove
    });
}
fn prune() {
    jobs().lock().unwrap().retain(|_, job| {
        let keep = job.host.upgrade().is_some() && job.created.elapsed() < Duration::from_secs(600);
        if !keep {
            job.stop();
        }
        keep
    });
}
pub fn expire() {
    prune();
}
pub fn router() -> Router<App> {
    Router::new()
        .route("/canvases/{canvas}/runtime/imports", post(create))
        .route(
            "/canvases/{canvas}/runtime/imports/{id}",
            get(status).delete(remove),
        )
        .route(
            "/canvases/{canvas}/runtime/imports/{id}/source",
            get(source),
        )
        .route(
            "/canvases/{canvas}/runtime/imports/{id}/assets",
            post(publish),
        )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InputData {
    kind: String,
    #[serde(default)]
    source: String,
    #[serde(default)]
    workspace_id: String,
    #[serde(default)]
    browser_id: String,
    #[serde(default = "body_selector")]
    selector: String,
    #[serde(default = "width")]
    width: u32,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    allow_network: bool,
    #[serde(default)]
    confirm: bool,
}
fn body_selector() -> String {
    "body".into()
}
fn width() -> u32 {
    1280
}
async fn local(app: &App, h: &HeaderMap, canvas: &str) -> ApiResult<device::Identity> {
    let actor = device::authorize(app, h, canvas).await?;
    actor.require_owner()?;
    Ok(actor)
}
fn lookup(app: &App, canvas: &str, id: &str, user: &str) -> ApiResult<Arc<Job>> {
    jobs()
        .lock()
        .unwrap()
        .get(id)
        .filter(|job| {
            job.canvas == canvas
                && job.owner == user
                && job
                    .host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .cloned()
        .ok_or_else(ApiError::not_found)
}
async fn create(
    State(app): State<App>,
    h: HeaderMap,
    Path(canvas): Path<String>,
    Input(input): Input<InputData>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    if !input.confirm {
        return Err(bad("원본·선택 범위와 기기 실행을 확인하세요"));
    }
    if input.source.len() > 16 * 1024 * 1024
        || input.headers.len() > 64
        || !matches!(
            input.kind.as_str(),
            "html" | "local" | "url" | "browser" | "figma"
        )
    {
        return Err(bad("가져오기 종류·크기·헤더 제한을 확인하세요"));
    }
    let root = if input.kind == "local" {
        Some(app.runtime.workspace(&canvas, &input.workspace_id)?)
    } else {
        None
    };
    prune();
    let id = store::id();
    let job = Arc::new(Job {
        host: Arc::downgrade(&app.runtime),
        canvas: canvas.clone(),
        owner: actor.user,
        created: Instant::now(),
        cancel: AtomicBool::new(false),
        pid: AtomicU32::new(0),
        state: Mutex::new(json!({"status":"running","private":true})),
        data: Mutex::new(None),
    });
    {
        let mut all = jobs().lock().unwrap();
        if all.len() >= 16 {
            return Err(bad(
                "개인 가져오기 작업 한도입니다. 완료된 미리보기를 폐기하세요",
            ));
        }
        all.insert(id.clone(), job.clone());
    }
    tokio::task::spawn_blocking(move || {
        let result = run(&app, &job, input, root);
        if job.cancel.load(Ordering::Acquire) {
            return;
        }
        match result {
            Ok(data) => {
                let assets: Vec<_> = data
                    .assets
                    .iter()
                    .map(|a| json!({"name":a.name,"mime":a.mime,"bytes":a.bytes.len()}))
                    .collect();
                *job.state.lock().unwrap() = json!({"status":"ready","private":true,"report":data.report,"assets":assets,"originalBytes":data.original.len()});
                *job.data.lock().unwrap() = Some(data);
            }
            Err(error) => {
                *job.state.lock().unwrap() =
                    json!({"status":"failed","code":error.code,"message":error.message});
            }
        }
    });
    Ok(Json(json!({"jobId":id,"status":"running","private":true})))
}
async fn status(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    prune();
    let job = lookup(&app, &canvas, &id, &actor.user)?;
    let value = job.state.lock().unwrap().clone();
    Ok(Json(value))
}
async fn source(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    let job = lookup(&app, &canvas, &id, &actor.user)?;
    let data = job.data.lock().unwrap();
    let data = data.as_ref().ok_or_else(|| bad("원본을 준비 중입니다"))?;
    Ok(Json(
        json!({"source":data.original,"private":true,"published":false}),
    ))
}
async fn remove(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    let job = lookup(&app, &canvas, &id, &actor.user)?;
    job.stop();
    jobs().lock().unwrap().remove(&id);
    Ok(Json(json!({"ok":true,"privateDataRemoved":true})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Publish {
    confirm: bool,
    #[serde(default)]
    include_original: bool,
}
async fn publish(
    State(app): State<App>,
    h: HeaderMap,
    Path((canvas, id)): Path<(String, String)>,
    Input(input): Input<Publish>,
) -> ApiResult<Json<Value>> {
    let actor = local(&app, &h, &canvas).await?;
    actor.require_write()?;
    if !input.confirm {
        return Err(bad("미리보기와 공유 자산을 검토한 뒤 게시하세요"));
    }
    let job = lookup(&app, &canvas, &id, &actor.user)?;
    let (mut report, assets, original) = {
        let data = job.data.lock().unwrap();
        let data = data
            .as_ref()
            .ok_or_else(|| bad("완료된 미리보기가 필요합니다"))?;
        (
            data.report.clone(),
            data.assets
                .iter()
                .map(|a| {
                    (
                        a.marker.clone(),
                        a.name.clone(),
                        a.mime.clone(),
                        a.bytes.clone(),
                    )
                })
                .collect::<Vec<_>>(),
            if input.include_original {
                Some(data.original.clone())
            } else {
                None
            },
        )
    };
    let authority = app.device.as_ref().ok_or_else(ApiError::forbidden)?;
    let token = h
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(ApiError::unauthorized)?
        .to_owned();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::internal())?;
    let mut uploaded = Vec::new();
    for (marker, name, mime, bytes) in assets {
        local(&app, &h, &canvas).await?.require_write()?;
        if job.cancel.load(Ordering::Acquire) {
            return Err(bad("작업이 취소되었습니다"));
        }
        let asset = upload(
            &client,
            authority.server_url(),
            &token,
            &actor.project,
            name,
            &mime,
            bytes,
        )
        .await?;
        let url = asset["url"].as_str().ok_or_else(ApiError::internal)?;
        for object in &mut report.objects {
            wa_import::replace_strings(&mut object.data, &marker, url);
        }
        uploaded.push(asset);
    }
    if let Some(original) = original {
        let asset = upload(
            &client,
            authority.server_url(),
            &token,
            &actor.project,
            "reviewed-original-source.txt".into(),
            "text/plain",
            original.into_bytes(),
        )
        .await?;
        for object in &mut report.objects {
            object.data["importSource"]["originalAsset"] = asset["url"].clone();
        }
        uploaded.push(asset);
    }
    local(&app, &h, &canvas).await?.require_write()?;
    if job.cancel.load(Ordering::Acquire) {
        return Err(bad("작업이 취소되었습니다"));
    }
    Ok(Json(
        json!({"objects":report.objects,"warnings":report.warnings,"assets":uploaded,"documentChanged":false,"requiresCommonCommand":true}),
    ))
}
async fn upload(
    client: &reqwest::Client,
    server: &str,
    token: &str,
    project: &str,
    name: String,
    mime: &str,
    bytes: Vec<u8>,
) -> ApiResult<Value> {
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(name)
        .mime_str(mime)
        .map_err(|_| bad("자산 MIME 형식을 확인하세요"))?;
    let response = client
        .post(format!("{server}/api/projects/{project}/assets"))
        .header("authorization", token)
        .multipart(reqwest::multipart::Form::new().part("file", part))
        .send()
        .await
        .map_err(|_| bad("공유 자산 업로드에 실패했습니다"))?;
    let status = response.status();
    let value: Value = response
        .json()
        .await
        .map_err(|_| bad("자산 응답을 확인하세요"))?;
    if !status.is_success() {
        return Err(bad(
            "공유 자산 업로드가 거부되었습니다. 현재 편집 권한을 확인하세요",
        ));
    }
    Ok(value["asset"].clone())
}
struct Resolver<'a> {
    job: &'a Job,
    root: Option<PathBuf>,
    network: bool,
    client: reqwest::blocking::Client,
    assets: Vec<Asset>,
    warnings: Vec<String>,
    bytes: usize,
    seen: std::collections::HashSet<String>,
    browser: Option<(&'a App, String)>,
}
impl Resolver<'_> {
    fn check(&self) -> ApiResult<()> {
        if self.job.cancel.load(Ordering::Acquire) {
            Err(bad("가져오기가 취소되었습니다"))
        } else {
            Ok(())
        }
    }
    fn read(&mut self, raw: &str, base: &str) -> ApiResult<(Vec<u8>, String, String)> {
        self.check()?;
        let url = if raw.starts_with("data:") {
            raw.to_owned()
        } else if let Ok(url) = reqwest::Url::parse(raw) {
            url.to_string()
        } else {
            reqwest::Url::parse(base)
                .and_then(|b| b.join(raw))
                .map_err(|_| bad("상대 자산 기준 경로를 확인하세요"))?
                .to_string()
        };
        let (bytes, mime) = if url.to_ascii_lowercase().starts_with("data:image/") {
            crate::image_input::decode(&url)?
        } else if url.starts_with("data:") {
            let data = data_url::DataUrl::process(&url).map_err(|_| bad("data URL 형식 오류"))?;
            let mime = data.mime_type().to_string();
            let (bytes, _) = data
                .decode_to_vec()
                .map_err(|_| bad("data URL 디코딩 실패"))?;
            (bytes, mime)
        } else if let Some((app, id)) = &self.browser {
            match crate::content_host::browser_import_resource(
                app,
                &self.job.canvas,
                &self.job.owner,
                id,
                &url,
            ) {
                Ok(value) => value,
                Err(_) => self.network_read(&url)?,
            }
        } else if url.starts_with("file:") {
            let path = reqwest::Url::parse(&url)
                .ok()
                .and_then(|u| u.to_file_path().ok())
                .ok_or_else(|| bad("로컬 자산 경로 오류"))?;
            let path =
                std::fs::canonicalize(path).map_err(|_| bad("로컬 자산을 찾을 수 없습니다"))?;
            let root = self
                .root
                .as_ref()
                .ok_or_else(|| bad("선택한 작업 공간 밖의 파일은 읽지 않습니다"))?;
            if !path.starts_with(root) || !path.is_file() {
                return Err(bad("로컬 자산이 선택한 작업 공간 밖에 있습니다"));
            }
            let mut bytes = Vec::new();
            std::fs::File::open(&path)
                .map_err(|_| bad("로컬 자산 읽기 실패"))?
                .take((ASSET_LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|_| bad("로컬 자산 읽기 실패"))?;
            let mime = mime(&path.to_string_lossy());
            (bytes, mime)
        } else {
            self.network_read(&url)?
        };
        if bytes.len() > ASSET_LIMIT || self.bytes + bytes.len() > TOTAL_LIMIT {
            return Err(bad("자산은 각 16MiB, 전체 64MiB까지입니다"));
        }
        self.bytes += bytes.len();
        Ok((bytes, mime, url))
    }
    fn network_read(&self, url: &str) -> ApiResult<(Vec<u8>, String)> {
        let parsed = reqwest::Url::parse(url).map_err(|_| bad("자산 URL 형식 오류"))?;
        if !self.network
            || !matches!(parsed.scheme(), "http" | "https")
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err(bad(
                "네트워크 자산 요청이 허용되지 않았거나 URL 형식이 잘못되었습니다",
            ));
        }
        let mut response = self
            .client
            .get(parsed)
            .send()
            .map_err(|_| bad("기기 네트워크·TLS 자산 요청 실패"))?;
        if !response.status().is_success() {
            return Err(bad(
                "자산 서버가 요청을 거부했습니다. 리다이렉트는 자동 추적하지 않습니다",
            ));
        }
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .to_owned();
        let mut bytes = Vec::new();
        response
            .by_ref()
            .take((ASSET_LIMIT + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| bad("자산 응답 읽기 실패"))?;
        Ok((
            bytes,
            if content_type.is_empty() {
                mime(url)
            } else {
                content_type
            },
        ))
    }
    fn prepare(
        &mut self,
        mut prepared: wa_import::PreparedHtml,
        depth: usize,
    ) -> ApiResult<String> {
        if depth > 8 || self.assets.len() > 256 {
            return Err(bad("CSS 가져오기 깊이·자산 수 한도입니다"));
        }
        self.warnings.append(&mut prepared.warnings);
        for reference in prepared.resources {
            self.check()?;
            let replacement = match self.resource(&reference, depth) {
                Ok(value) => value,
                Err(error) => {
                    self.warnings.push(format!(
                        "자산 {}: {}",
                        self.assets.len() + 1,
                        error.message
                    ));
                    if reference.kind == ResourceKind::Css {
                        String::new()
                    } else {
                        "data:,".into()
                    }
                }
            };
            prepared.html = prepared.html.replace(&reference.placeholder, &replacement);
        }
        Ok(prepared.html)
    }
    fn resource(&mut self, reference: &ResourceRef, depth: usize) -> ApiResult<String> {
        if self.assets.len() >= 256 {
            return Err(bad("가져오기 첨부는 최대 256개입니다"));
        }
        let (bytes, content_type, resolved) = self.read(&reference.url, &reference.base)?;
        if reference.kind == ResourceKind::Css {
            if !self.seen.insert(resolved.clone()) {
                return Ok(String::new());
            }
            let css = String::from_utf8(bytes).map_err(|_| bad("CSS는 UTF-8이어야 합니다"))?;
            let prepared =
                wa_import::prepare_css(&css, &resolved).map_err(|e| bad(&e.to_string()))?;
            return self.prepare(prepared, depth + 1);
        }
        if !content_type.starts_with("image/")
            && !content_type.starts_with("font/")
            && !matches!(
                content_type.as_str(),
                "application/font-woff"
                    | "application/vnd.ms-fontobject"
                    | "application/x-font-ttf"
                    | "application/octet-stream"
            )
        {
            return Err(bad("이미지·폰트 자산만 첨부합니다"));
        }
        let uri = format!("data:{content_type};base64,{}", STANDARD.encode(&bytes));
        let extension = match content_type.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/svg+xml" => "svg",
            "image/webp" => "webp",
            "font/woff2" => "woff2",
            "font/woff" => "woff",
            "font/ttf" => "ttf",
            _ => "bin",
        };
        self.assets.push(Asset {
            marker: reference.placeholder.clone(),
            source: resolved,
            raw: reference.url.clone(),
            mime: content_type,
            name: format!("import-{}.{extension}", self.assets.len() + 1),
            bytes,
        });
        Ok(uri)
    }
}
fn mime(path: &str) -> String {
    let extension = path
        .split(['?', '#'])
        .next()
        .unwrap_or(path)
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "css" => "text/css",
        _ => "application/octet-stream",
    }
    .into()
}
fn run(app: &App, job: &Job, input: InputData, root: Option<PathBuf>) -> ApiResult<ResultData> {
    if input.kind == "figma" {
        let value =
            serde_json::from_str(&input.source).map_err(|_| bad("Figma JSON 형식을 확인하세요"))?;
        return Ok(ResultData {
            report: wa_import::figma(&value).map_err(|e| bad(&e.to_string()))?,
            original: input.source,
            assets: vec![],
        });
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::internal())?;
    let mut resolver = Resolver {
        job,
        root: root.clone(),
        network: input.allow_network,
        client,
        assets: vec![],
        warnings: vec![],
        bytes: 0,
        seen: Default::default(),
        browser: None,
    };
    let (original, base, mut layout) = if input.kind == "browser" {
        let (layout, original, url) = crate::content_host::browser_import(
            app,
            &job.canvas,
            &job.owner,
            &input.browser_id,
            &input.selector,
        )?;
        resolver.browser = Some((app, input.browser_id));
        (original, url, Some(layout))
    } else if input.kind == "local" {
        let root = root.ok_or_else(|| bad("작업 공간을 먼저 연결하세요"))?;
        let path = std::fs::canonicalize(root.join(&input.source))
            .map_err(|_| bad("HTML 파일을 찾을 수 없습니다"))?;
        if !path.starts_with(&root) || !path.is_file() {
            return Err(bad("HTML 파일이 선택한 작업 공간 밖에 있습니다"));
        }
        let url = reqwest::Url::from_file_path(&path)
            .map_err(|_| bad("로컬 HTML 경로 오류"))?
            .to_string();
        let (bytes, _, _) = resolver.read(&url, "")?;
        (
            String::from_utf8(bytes).map_err(|_| bad("HTML은 UTF-8이어야 합니다"))?,
            url,
            None,
        )
    } else if input.kind == "url" {
        if !input.allow_network {
            return Err(bad(
                "URL과 상대 자산의 기기 네트워크 요청을 명시적으로 허용하세요",
            ));
        }
        let url = reqwest::Url::parse(&input.source).map_err(|_| bad("HTML URL 오류"))?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(bad("인증정보 없는 HTTP(S) URL이 필요합니다"));
        }
        let mut request = resolver.client.get(url.clone());
        for (name, value) in input.headers {
            let name = reqwest::header::HeaderName::from_bytes(name.as_bytes())
                .map_err(|_| bad("헤더 이름 오류"))?;
            if matches!(
                name.as_str(),
                "host"
                    | "connection"
                    | "content-length"
                    | "transfer-encoding"
                    | "proxy-authorization"
            ) {
                return Err(bad("전송·프록시 헤더는 지정하지 않습니다"));
            }
            request = request.header(
                name,
                reqwest::header::HeaderValue::from_str(&value).map_err(|_| bad("헤더 값 오류"))?,
            );
        }
        let response = request
            .send()
            .map_err(|_| bad("HTML URL의 기기 네트워크·TLS 요청 실패"))?;
        if !response.status().is_success() {
            return Err(bad(
                "HTML 서버가 요청을 거부했습니다. 최종 URL을 직접 지정하세요",
            ));
        }
        let mut bytes = Vec::new();
        response
            .take(5 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| bad("HTML 응답 읽기 실패"))?;
        (
            String::from_utf8(bytes).map_err(|_| bad("HTML은 UTF-8이어야 합니다"))?,
            url.to_string(),
            None,
        )
    } else {
        (input.source, "https://static-import.invalid/".into(), None)
    };
    let prepared = wa_import::prepare_html(&original, &base).map_err(|e| bad(&e.to_string()))?;
    let html = resolver.prepare(prepared, 0)?;
    if layout.is_none() {
        layout = Some(crate::content_host::measure_import(
            app,
            &html,
            &input.selector,
            input.width,
            &job.cancel,
            &job.pid,
        )?);
    }
    resolver.check()?;
    let mut report = wa_import::layout(layout.unwrap(), &base, &input.selector)
        .map_err(|e| bad(&e.to_string()))?;
    // CDP computed styles contain the embedded URI; replace them with portable references.
    for asset in &resolver.assets {
        let uri = format!(
            "data:{};base64,{}",
            asset.mime,
            STANDARD.encode(&asset.bytes)
        );
        for object in &mut report.objects {
            wa_import::replace_strings(&mut object.data, &uri, &asset.marker);
            if resolver.browser.is_some() {
                wa_import::replace_strings(&mut object.data, &asset.source, &asset.marker);
                if object.data["url"] == asset.raw {
                    object.data["url"] = json!(asset.marker);
                }
                if object.data["font"]["url"] == asset.raw {
                    object.data["font"]["url"] = json!(asset.marker);
                }
            }
        }
    }
    if resolver.browser.is_some() {
        // Loaded browser DOM still uses its original URLs.
        for object in &mut report.objects {
            if object.kind == "image"
                && object.data["url"]
                    .as_str()
                    .is_some_and(|url| !url.starts_with("wa-import://"))
            {
                report.warnings.push("일부 브라우저 이미지 URL은 세션 자산으로 변환되지 않았습니다. 원본·접근 권한을 확인하세요".into());
                object.data["url"] = Value::Null;
            }
            if let Some(style) = object.data["importStyle"].as_object_mut() {
                for value in style.values_mut() {
                    if let Some(css) = value.as_str() {
                        if css.contains("url(") {
                            if let Ok(prepared) = wa_import::prepare_css(css, &base) {
                                let mut css = css.to_owned();
                                for reference in prepared.resources {
                                    if !reference.url.starts_with("wa-import://asset/") {
                                        css = css.replace(&reference.url, "data:,");
                                    }
                                }
                                *value = json!(css);
                            }
                        }
                    }
                }
            }
            if object.kind == "font"
                && object.data["font"]["url"]
                    .as_str()
                    .is_some_and(|url| !url.starts_with("wa-import://asset/"))
            {
                object.data["font"]["url"] = Value::Null;
                report
                    .warnings
                    .push("브라우저 폰트 파일을 읽지 못해 family 이름만 보존했습니다".into());
            }
        }
    }
    report.warnings.extend(resolver.warnings);
    report.warnings.sort();
    report.warnings.dedup();
    Ok(ResultData {
        report,
        original,
        assets: resolver.assets,
    })
}
