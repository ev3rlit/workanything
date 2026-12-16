//! Rust-owned browser sessions. Chromium is a content engine, never the product UI.
//! CDP remains on an ephemeral loopback socket in a private, disposable profile.
use crate::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::HashMap,
    net::TcpStream,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{OnceLock, Weak},
    thread,
    time::{Duration, Instant},
};
use tungstenite::{stream::MaybeTlsStream, Message, WebSocket};
#[path = "content_debugger.rs"]
mod debugger;

struct Cdp {
    socket: WebSocket<MaybeTlsStream<TcpStream>>,
    next: u64,
    navigation: u64,
    snapshot: Option<SnapshotPolicy>,
    blocked_requests: u64,
    debugger: Option<debugger::DebugSession>,
}

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SnapshotIsolation {
    kind: String,
    pub snapshot_id: String,
    pub project_id: String,
    pub entry_id: String,
    pub profile_id: String,
    profile_version: u32,
}

#[derive(Clone)]
pub(crate) struct SnapshotPolicy {
    pub isolation: SnapshotIsolation,
    prefix: String,
    pub entry_path: String,
}

fn snapshot_origin() -> ApiResult<reqwest::Url> {
    let configured = std::env::var("WA_IDE_HOST_ORIGIN").map_err(|_| {
        bad(
            "BROWSER_SNAPSHOT_DISABLED",
            "운영자가 WA_IDE_HOST_ORIGIN의 전용 정적 호스트를 명시적으로 연결해야 합니다",
        )
    })?;
    let origin = reqwest::Url::parse(&configured).map_err(|_| {
        bad(
            "BROWSER_SNAPSHOT_CONFIG",
            "전용 정적 호스트 origin을 확인하세요",
        )
    })?;
    if origin.scheme() != "http"
        || origin.host_str() != Some("localhost")
        || !origin.username().is_empty()
        || origin.password().is_some()
        || origin.path() != "/"
        || origin.query().is_some()
        || origin.fragment().is_some()
        || origin.origin().ascii_serialization() != configured
    {
        return Err(bad("BROWSER_SNAPSHOT_CONFIG", "전용 정적 호스트는 정확한 http://localhost:PORT origin이어야 합니다. 앱·다른 기기 주소를 허용하지 않습니다"));
    }
    Ok(origin)
}

pub(crate) fn snapshot_available() -> bool {
    snapshot_origin().is_ok() && browser_available()
}

pub(crate) fn snapshot_policy(input: &Value) -> ApiResult<Option<SnapshotPolicy>> {
    let Some(value) = input.get("isolation") else {
        return Ok(None);
    };
    let isolation: SnapshotIsolation = serde_json::from_value(value.clone()).map_err(|_| {
        bad(
            "BROWSER_SNAPSHOT_INPUT",
            "snapshot 실행 격리 형식을 확인하세요",
        )
    })?;
    if isolation.kind != "snapshot-only"
        || isolation.profile_version != 1
        || isolation.snapshot_id.len() != 64
        || !isolation
            .snapshot_id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(bad(
            "BROWSER_SNAPSHOT_INPUT",
            "web-static v1의 정확한 snapshot 식별이 필요합니다",
        ));
    }
    for value in [
        &isolation.project_id,
        &isolation.entry_id,
        &isolation.profile_id,
    ] {
        if value.is_empty()
            || value.len() > 128
            || !value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
        {
            return Err(bad(
                "BROWSER_SNAPSHOT_INPUT",
                "프로젝트·entry·profile ID 형식을 확인하세요",
            ));
        }
    }
    let origin = snapshot_origin()?;
    let target = reqwest::Url::parse(input["url"].as_str().unwrap_or(""))
        .map_err(|_| bad("BROWSER_SNAPSHOT_URL", "snapshot 실행 URL이 필요합니다"))?;
    if target.origin() != origin.origin()
        || !target.username().is_empty()
        || target.password().is_some()
        || target.query().is_some()
        || target.fragment().is_some()
    {
        return Err(bad(
            "BROWSER_SNAPSHOT_URL",
            "운영자가 연결한 전용 정적 호스트의 snapshot만 실행합니다",
        ));
    }
    let parts: Vec<_> = target.path().split('/').collect();
    if parts.len() < 4
        || !parts[0].is_empty()
        || parts[1] != "r"
        || parts[2].len() != 64
        || !parts[2]
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(bad(
            "BROWSER_SNAPSHOT_URL",
            "한 snapshot의 /r/<capability>/ 상대 파일 URL이 필요합니다",
        ));
    }
    let entry_path = percent_encoding::percent_decode_str(&parts[3..].join("/"))
        .decode_utf8()
        .map_err(|_| bad("BROWSER_SNAPSHOT_URL", "UTF-8 entry 경로가 필요합니다"))?
        .into_owned();
    if !wa_core::canvas_ide::valid_relative_path(&entry_path) {
        return Err(bad(
            "BROWSER_SNAPSHOT_URL",
            "snapshot entry 상대 경로를 확인하세요",
        ));
    }
    Ok(Some(SnapshotPolicy {
        isolation,
        prefix: format!("{}/r/{}/", origin.origin().ascii_serialization(), parts[2]),
        entry_path,
    }))
}

impl SnapshotPolicy {
    fn allows(&self, target: &str, method: &str) -> bool {
        if !matches!(method, "GET" | "HEAD" | "OPTIONS") {
            return false;
        }
        reqwest::Url::parse(target).is_ok_and(|url| {
            url.username().is_empty()
                && url.password().is_none()
                && url.as_str().starts_with(&self.prefix)
        })
    }
    fn verify_host(&self, target: &str) -> ApiResult<()> {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(5))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| ApiError::internal())?;
        let response = client.head(target).send().map_err(|_| {
            bad(
                "BROWSER_SNAPSHOT_HOST",
                "전용 정적 호스트의 snapshot을 확인할 수 없습니다",
            )
        })?;
        let csp = response
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let directives: Vec<_> = csp.split(';').map(str::trim).collect();
        if !response.status().is_success()
            || response
                .headers()
                .get("x-wa-ide-snapshot")
                .and_then(|v| v.to_str().ok())
                != Some(self.isolation.snapshot_id.as_str())
            || response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_none_or(|v| v.split(';').next() != Some("text/html"))
            || ![
                "sandbox allow-scripts",
                "frame-src 'none'",
                "worker-src 'none'",
                "object-src 'none'",
                "form-action 'none'",
            ]
            .iter()
            .all(|value| directives.contains(value))
        {
            return Err(bad("BROWSER_SNAPSHOT_HOST", "호스트의 snapshot ID·HTML·sandbox 정책이 요청과 다릅니다. 실행을 시작하지 않았습니다"));
        }
        Ok(())
    }
    fn metadata(&self, blocked_requests: u64) -> Value {
        json!({"kind":"snapshot-only","label":"HTTP snapshot 자원 필터","snapshotId":self.isolation.snapshot_id,"projectId":self.isolation.project_id,"entryId":self.isolation.entry_id,"profileId":self.isolation.profile_id,"profile":"web-static","profileVersion":1,"httpRequestPolicy":"exact-snapshot-prefix","osNetworkIsolation":false,"blockedRequests":blocked_requests,"transport":"authenticated-jpeg-and-typed-input","frameIntervalMs":500,"heldKeys":false,"idleRequests":"paused-until-state-or-frame-pump","runtimeOnly":true})
    }
}
impl Cdp {
    fn connect(url: &str) -> ApiResult<Self> {
        let config = tungstenite::protocol::WebSocketConfig::default()
            .max_message_size(Some(100 * 1024 * 1024))
            .max_frame_size(Some(100 * 1024 * 1024));
        let (mut socket, _) = tungstenite::client::connect_with_config(url, Some(config), 0)
            .map_err(|_| bad("BROWSER_CDP", "콘텐츠 엔진에 연결하지 못했습니다"))?;
        if let MaybeTlsStream::Plain(stream) = socket.get_mut() {
            stream
                .set_read_timeout(Some(Duration::from_secs(8)))
                .map_err(|_| ApiError::internal())?;
            stream
                .set_write_timeout(Some(Duration::from_secs(3)))
                .map_err(|_| ApiError::internal())?;
        }
        Ok(Self {
            socket,
            next: 0,
            navigation: 0,
            snapshot: None,
            blocked_requests: 0,
            debugger: None,
        })
    }
    fn call(&mut self, method: &str, params: Value) -> ApiResult<Value> {
        self.next += 1;
        let id = self.next;
        self.socket
            .send(Message::Text(
                json!({"id":id,"method":method,"params":params})
                    .to_string()
                    .into(),
            ))
            .map_err(|_| bad("BROWSER_CDP", "브라우저 연결이 끊겼습니다"))?;
        // Input ACKs can wait for a paused handler to resume. Release events
        // already belonging to that input are queued without holding the RPC mutex.
        if self.debug_paused() && method.starts_with("Input.") {
            return Ok(json!({"queued":true,"paused":true}));
        }
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(10) {
            let message = self.socket.read().map_err(|_| {
                bad(
                    "BROWSER_CDP",
                    &format!("콘텐츠 엔진 응답이 끊겼습니다 ({method})"),
                )
            })?;
            if let Message::Text(text) = message {
                if text.len() > 96 * 1024 * 1024 {
                    return Err(bad("BROWSER_LIMIT", "콘텐츠 응답 크기 제한 초과"));
                }
                let value: Value = serde_json::from_str(&text).map_err(|_| ApiError::internal())?;
                self.debug_event(&value);
                if value["method"] == "Debugger.paused" && method.starts_with("Input.") {
                    return Ok(json!({"accepted":true,"paused":true}));
                }
                if value["method"] == "Fetch.requestPaused" {
                    let request = &value["params"];
                    let allowed = self.snapshot.as_ref().is_some_and(|policy| {
                        policy.allows(
                            request["request"]["url"].as_str().unwrap_or(""),
                            request["request"]["method"].as_str().unwrap_or(""),
                        )
                    });
                    self.next += 1;
                    if !allowed {
                        self.blocked_requests += 1;
                    }
                    let (method, params) = if allowed {
                        (
                            "Fetch.continueRequest",
                            json!({"requestId":request["requestId"]}),
                        )
                    } else {
                        (
                            "Fetch.failRequest",
                            json!({"requestId":request["requestId"],"errorReason":"BlockedByClient"}),
                        )
                    };
                    self.socket
                        .send(Message::Text(
                            json!({"id":self.next,"method":method,"params":params})
                                .to_string()
                                .into(),
                        ))
                        .map_err(|_| bad("BROWSER_CDP", "snapshot 요청 격리 연결이 끊겼습니다"))?;
                    continue;
                }
                if value["method"] == "Page.frameNavigated"
                    && value["params"]["frame"].get("parentId").is_none()
                {
                    self.navigation += 1;
                }
                if value["method"] == "Page.javascriptDialogOpening" {
                    self.next += 1;
                    let _=self.socket.send(Message::Text(json!({"id":self.next,"method":"Page.handleJavaScriptDialog","params":{"accept":false}}).to_string().into()));
                }
                if value["id"] == id {
                    if value.get("error").is_some() {
                        return Err(bad("BROWSER_ACTION", "브라우저가 작업을 거부했습니다"));
                    }
                    return Ok(value["result"].clone());
                }
            }
        }
        Err(bad("BROWSER_TIMEOUT", "브라우저 작업 시간 초과"))
    }
    fn eval(&mut self, expression: &str) -> ApiResult<Value> {
        let value=self.call("Runtime.evaluate",json!({"expression":expression,"returnByValue":true,"awaitPromise":true,"timeout":5000}))?;
        if value.get("exceptionDetails").is_some() {
            return Err(bad("BROWSER_CONTENT", "페이지 상태를 읽을 수 없습니다"));
        }
        Ok(value["result"]["value"].clone())
    }
    fn safe_page_metadata(&mut self) -> ApiResult<Value> {
        let tree = self.call("Page.getFrameTree", json!({}))?;
        let history = self.call("Page.getNavigationHistory", json!({}))?;
        let entry = history["currentIndex"]
            .as_u64()
            .and_then(|index| history["entries"].get(index as usize));
        Ok(
            json!({"title":entry.and_then(|entry|entry["title"].as_str()).unwrap_or(""),"url":tree["frameTree"]["frame"]["url"],"marker":null}),
        )
    }
}
struct BrowserProcess {
    child: Child,
    _profile: tempfile::TempDir,
    port: u16,
}
impl Drop for BrowserProcess {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            let _ = nix::sys::signal::killpg(
                nix::unistd::Pid::from_raw(self.child.id() as i32),
                nix::sys::signal::Signal::SIGKILL,
            );
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
struct Tab {
    id: String,
    cdp: Cdp,
}
struct Browser {
    host: Weak<runtime::Runtime>,
    canvas: String,
    object: String,
    owner: String,
    owner_name: String,
    controller: String,
    shared: bool,
    process: BrowserProcess,
    tabs: HashMap<String, Tab>,
    active: String,
    device: Value,
    revision: u64,
    seen: Instant,
    frame: Option<(Instant, Value)>,
    workspace: Option<String>,
    last_pick: Option<Value>,
    snapshot: Option<SnapshotPolicy>,
}
fn browsers() -> &'static Mutex<HashMap<String, Browser>> {
    static VALUE: OnceLock<Mutex<HashMap<String, Browser>>> = OnceLock::new();
    VALUE.get_or_init(Mutex::default)
}
fn bad(code: &str, message: &str) -> ApiError {
    ApiError::bad(code, message)
}
pub fn browser_binary() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("WA_CHROMIUM_BINARY") {
        let path = PathBuf::from(path);
        return path.is_file().then_some(path);
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    for name in [
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
    ] {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ]
    .iter()
    .map(PathBuf::from)
    .find(|p| p.is_file())
}
pub fn browser_available() -> bool {
    browser_binary().is_some()
}
fn valid_id(value: &Value) -> ApiResult<String> {
    value
        .as_str()
        .filter(|v| {
            !v.is_empty()
                && v.len() <= 128
                && v.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        })
        .map(str::to_owned)
        .ok_or_else(|| bad("BROWSER_INPUT", "ID 형식을 확인하세요"))
}
// The device authority scopes a personal file's actor as user:project-session.
// Keep both components for ownership checks; object and canvas IDs stay unscoped.
fn browser_actor_id(value: &Value) -> ApiResult<String> {
    if let Some((user, session)) = value.as_str().and_then(|s| s.split_once(':')) {
        valid_id(&Value::String(user.to_owned()))?;
        valid_id(&Value::String(session.to_owned()))?;
        return Ok(format!("{user}:{session}"));
    }
    valid_id(value)
}
fn url(value: &Value) -> ApiResult<String> {
    let text = value
        .as_str()
        .filter(|v| v.len() <= 8192)
        .ok_or_else(|| bad("BROWSER_URL", "HTTP(S) URL이 필요합니다"))?;
    let url =
        reqwest::Url::parse(text).map_err(|_| bad("BROWSER_URL", "HTTP(S) URL이 필요합니다"))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(bad("BROWSER_URL", "계정정보 없는 HTTP(S) URL이 필요합니다"));
    }
    Ok(url.to_string())
}
fn public_url(text: &str) -> String {
    if let Ok(mut url) = reqwest::Url::parse(text) {
        url.set_query(None);
        url.set_fragment(None);
        let _ = url.set_username("");
        let _ = url.set_password(None);
        url.to_string()
    } else {
        String::new()
    }
}
fn number(input: &Value, name: &str, default: f64, min: f64, max: f64) -> ApiResult<f64> {
    let value = input
        .get(name)
        .map_or(Some(default), Value::as_f64)
        .filter(|v| v.is_finite() && *v >= min && *v <= max)
        .ok_or_else(|| bad("BROWSER_INPUT", "숫자 입력 범위를 확인하세요"))?;
    Ok(value)
}
fn viewport(input: &Value) -> ApiResult<Value> {
    let preset = input["device"].as_str().unwrap_or("desktop");
    let (w, h) = match preset {
        "phone" => (390., 844.),
        "tablet" => (768., 1024.),
        _ => (1280., 800.),
    };
    Ok(
        json!({"device":preset,"width":number(input,"width",w,240.,1920.)?.round(),"height":number(input,"height",h,200.,1440.)?.round(),"zoom":number(input,"zoom",1.,0.5,2.)?}),
    )
}
fn start_process() -> ApiResult<BrowserProcess> {
    let binary = browser_binary().ok_or_else(|| {
        bad(
            "BROWSER_DISABLED",
            "Chromium을 설치하거나 WA_CHROMIUM_BINARY를 지정하세요",
        )
    })?;
    let profile =
        crate::device::private_tempdir("wa-browser-private-").map_err(|_| ApiError::internal())?;
    let mut command = Command::new(binary);
    command.env_clear();
    for key in [
        "PATH",
        "LANG",
        "LC_ALL",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XDG_RUNTIME_DIR",
        "TMPDIR",
        "TEMP",
        "TMP",
        "SystemRoot",
        "WINDIR",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    command
        .args([
            "--headless=new",
            "--remote-debugging-port=0",
            "--remote-debugging-address=127.0.0.1",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
            "--disable-extensions",
            "--disable-features=Translate,MediaRouter",
            "--password-store=basic",
            "--disable-client-side-phishing-detection",
        ])
        .arg(format!("--user-data-dir={}", profile.path().display()))
        .arg("about:blank")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(
            if std::env::var("WA_DEVICE_DIAGNOSTICS").as_deref() == Ok("1") {
                Stdio::inherit()
            } else {
                Stdio::null()
            },
        );
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let child = command
        .spawn()
        .map_err(|_| bad("BROWSER_START", "격리 Chromium을 시작할 수 없습니다"))?;
    let mut process = BrowserProcess {
        child,
        _profile: profile,
        port: 0,
    };
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(15) {
        if process
            .child
            .try_wait()
            .map_err(|_| ApiError::internal())?
            .is_some()
        {
            return Err(bad(
                "BROWSER_START",
                "Chromium OS sandbox·설치 상태를 확인하세요",
            ));
        }
        if let Ok(text) =
            std::fs::read_to_string(process._profile.path().join("DevToolsActivePort"))
        {
            if let Some(port) = text
                .lines()
                .next()
                .and_then(|p| p.parse::<u16>().ok())
                .filter(|p| *p > 0)
            {
                process.port = port;
                return Ok(process);
            }
        }
        thread::sleep(Duration::from_millis(30));
    }
    Err(bad("BROWSER_START", "Chromium 시작 시간이 초과되었습니다"))
}
impl Browser {
    fn sync_tabs(&mut self) -> ApiResult<()> {
        let http = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(3))
            .no_proxy()
            .build()
            .map_err(|_| ApiError::internal())?;
        let values: Value = http
            .get(format!("http://127.0.0.1:{}/json/list", self.process.port))
            .send()
            .map_err(|_| bad("BROWSER_GONE", "브라우저가 종료되었습니다"))?
            .json()
            .map_err(|_| ApiError::internal())?;
        let values = values.as_array().ok_or_else(ApiError::internal)?;
        let mut active = std::collections::HashSet::new();
        for value in values.iter().filter(|v| v["type"] == "page") {
            let id = valid_id(&value["id"])?;
            active.insert(id.clone());
            if self.tabs.contains_key(&id) {
                continue;
            }
            let target = value["webSocketDebuggerUrl"]
                .as_str()
                .ok_or_else(ApiError::internal)?;
            let mut cdp = Cdp::connect(target)?;
            if self.tabs.len() >= 3 || (self.snapshot.is_some() && !self.tabs.is_empty()) {
                let _ = cdp.call("Page.close", json!({}));
                continue;
            }
            cdp.call("Page.enable", json!({}))?;
            cdp.call("Network.enable", json!({}))?;
            if let Some(policy) = &self.snapshot {
                cdp.snapshot = Some(policy.clone());
                cdp.call("Network.setBypassServiceWorker", json!({"bypass":true}))?;
                cdp.call("Network.setCacheDisabled", json!({"cacheDisabled":true}))?;
                // Request-stage interception also covers main-frame navigation;
                // Network.setBlockedURLs alone does not block that route.
                cdp.call(
                    "Fetch.enable",
                    json!({"patterns":[{"urlPattern":"*","requestStage":"Request"}]}),
                )?;
            }
            cdp.call(
                "Network.setBlockedURLs",
                json!({"urls":["file://*","ftp://*","chrome://*","devtools://*"]}),
            )?;
            cdp.call(
                "Page.setInterceptFileChooserDialog",
                json!({"enabled":true}),
            )?;
            cdp.call("Browser.setDownloadBehavior", json!({"behavior":"deny"}))?;
            let _ = cdp.call("Browser.resetPermissions", json!({}));
            for permission in [
                "geolocation",
                "notifications",
                "audioCapture",
                "videoCapture",
                "clipboardReadWrite",
                "clipboardSanitizedWrite",
                "midi",
                "idleDetection",
            ] {
                let _ = cdp.call(
                    "Browser.setPermission",
                    json!({"permission":{"name":permission},"setting":"denied"}),
                );
            }
            self.tabs.insert(
                id.clone(),
                Tab {
                    id: id.clone(),
                    cdp,
                },
            );
            self.active = id;
        }
        self.tabs.retain(|id, _| active.contains(id));
        if !self.tabs.contains_key(&self.active) {
            self.active = self
                .tabs
                .keys()
                .next()
                .cloned()
                .ok_or_else(|| bad("BROWSER_GONE", "열린 탭이 없습니다"))?;
        }
        self.apply_viewport()
    }
    fn tab(&mut self) -> ApiResult<&mut Tab> {
        self.tabs
            .get_mut(&self.active)
            .ok_or_else(|| bad("BROWSER_GONE", "열린 탭이 없습니다"))
    }
    fn apply_viewport(&mut self) -> ApiResult<()> {
        let width = self.device["width"].as_f64().unwrap();
        let height = self.device["height"].as_f64().unwrap();
        let zoom = self.device["zoom"].as_f64().unwrap();
        self.tab()?.cdp.call("Emulation.setDeviceMetricsOverride",json!({"width":(width/zoom).round() as u32,"height":(height/zoom).round() as u32,"deviceScaleFactor":zoom,"mobile":false}))?;
        Ok(())
    }
    fn navigate(&mut self, target: &str) -> ApiResult<()> {
        if self
            .snapshot
            .as_ref()
            .is_some_and(|policy| !policy.allows(target, "GET"))
        {
            return Err(bad(
                "BROWSER_SNAPSHOT_NAVIGATION",
                "이 실행은 같은 snapshot의 자원만 탐색할 수 있습니다",
            ));
        }
        let navigation = self
            .tab()?
            .cdp
            .call("Page.navigate", json!({"url":target}))?;
        if navigation["errorText"]
            .as_str()
            .is_some_and(|message| !message.is_empty())
        {
            return Err(bad(
                "BROWSER_NAVIGATION",
                "웹 화면에 연결하지 못했습니다. 주소와 개발 서버 상태를 확인하세요.",
            ));
        }
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(10) {
            if self
                .tab()?
                .cdp
                .eval("document.readyState")
                .is_ok_and(|v| v == "interactive" || v == "complete")
            {
                self.revision += 1;
                self.frame = None;
                self.last_pick = None;
                return Ok(());
            }
            thread::sleep(Duration::from_millis(30));
        }
        Err(bad("BROWSER_TIMEOUT", "페이지 로드 시간 초과"))
    }
    fn state(&mut self, who: &Value, id: &str) -> ApiResult<Value> {
        self.sync_tabs()?;
        let metadata = if self.tab()?.cdp.debug_enabled() {
            self.tab()?.cdp.safe_page_metadata()?
        } else {
            self.tab()?.cdp.eval("({title:document.title,url:location.href,marker:document.querySelector('script#workanything-preview[type=\"application/json\"]')?.textContent?.slice(0,65536)??null})")?
        };
        let current = metadata["url"].as_str().unwrap_or("");
        let source = if let Some(policy) = &self.snapshot {
            if policy.allows(current, "GET") {
                json!({"status":"reported","revision":policy.isolation.snapshot_id,"fingerprint":policy.isolation.snapshot_id,"snapshotId":policy.isolation.snapshot_id,"verification":"snapshot-host-header","entryId":policy.isolation.entry_id})
            } else {
                json!({"status":"unknown","snapshotId":policy.isolation.snapshot_id,"reason":"snapshot 밖 탐색이 차단되었거나 현재 페이지가 로드되지 않았습니다"})
            }
        } else {
            metadata["marker"].as_str().and_then(|text|serde_json::from_str::<Value>(text).ok()).filter(|v|v["schemaVersion"]==1&&v["revision"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=256)&&v["fingerprint"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=256)).map(|v|json!({"status":"reported","revision":v["revision"],"fingerprint":v["fingerprint"],"verification":"loaded-page-marker","workspaceId":self.workspace})).unwrap_or_else(||json!({"status":"unknown","workspaceId":self.workspace,"reason":"로드된 페이지에 반영 소스 표식이 없습니다"}))
        };
        let mut tabs = Vec::new();
        for tab in self.tabs.values_mut() {
            let info = if tab.cdp.debug_enabled() {
                tab.cdp.safe_page_metadata()?
            } else {
                tab.cdp.eval("({title:document.title,url:location.href})")?
            };
            tabs.push(json!({"id":tab.id,"title":info["title"].as_str().unwrap_or("").chars().take(200).collect::<String>(),"url":if self.snapshot.is_some() { String::new() } else { public_url(info["url"].as_str().unwrap_or("")) }}));
        }
        let mut state = json!({"id":id,"objectId":self.object,"owner":self.owner,"ownerName":self.owner_name,"controller":self.controller,"shared":self.shared,"canControl":who["id"]==self.controller&&who["editor"]==true,"canManage":who["id"]==self.owner&&who["operator"]==true,"url":if self.snapshot.is_some() {String::new()} else if who["id"]==self.owner||who["id"]==self.controller{current.to_owned()}else{public_url(current)},"publicUrl":if self.snapshot.is_some(){String::new()}else{public_url(current)},"title":metadata["title"],"device":self.device,"revision":self.revision,"tabs":tabs,"activeTab":self.active,"source":source,"runtimeOnly":true});
        if let Some(policy) = &self.snapshot {
            let count = self.tabs.values().map(|tab| tab.cdp.blocked_requests).sum();
            state["isolation"] = policy.metadata(count);
            if count > 0 {
                state["notice"] = json!("snapshot 자원 범위 밖 요청을 차단했습니다");
            }
        }
        state["debugger"] = self.tab()?.cdp.debug_summary();
        Ok(state)
    }
    fn capture(&mut self, format: &str, element: bool) -> ApiResult<Value> {
        self.apply_viewport()?;
        if element {
            self.tab()?.cdp.eval("0")?;
        }
        let navigation = self.tab()?.cdp.navigation;
        let mut options =
            json!({"format":format,"fromSurface":true,"captureBeyondViewport":element});
        if format == "jpeg" {
            options["quality"] = json!(70);
        }
        if element {
            let pick = self
                .last_pick
                .as_ref()
                .filter(|v| {
                    v["revision"] == self.revision && v["navigation"].as_u64() == Some(navigation)
                })
                .ok_or_else(|| bad("BROWSER_PICK_STALE", "요소를 다시 선택하세요"))?;
            let bounds = pick["bounds"].clone();
            let metrics = self.tab()?.cdp.call("Page.getLayoutMetrics", json!({}))?;
            options["clip"] = json!({"x":bounds["x"].as_f64().unwrap()+metrics["cssVisualViewport"]["pageX"].as_f64().unwrap_or(0.),"y":bounds["y"].as_f64().unwrap()+metrics["cssVisualViewport"]["pageY"].as_f64().unwrap_or(0.),"width":bounds["width"],"height":bounds["height"],"scale":1});
        }
        let value = self.tab()?.cdp.call("Page.captureScreenshot", options)?;
        if element && self.tab()?.cdp.navigation != navigation {
            return Err(bad(
                "BROWSER_PICK_STALE",
                "페이지가 바뀌었습니다. 요소를 다시 선택하세요",
            ));
        }
        let mut image = value["data"]
            .as_str()
            .ok_or_else(ApiError::internal)?
            .to_owned();
        let mut bytes = STANDARD.decode(&image).map_err(|_| ApiError::internal())?;
        if bytes.len()
            > if format == "jpeg" {
                2 * 1024 * 1024
            } else {
                5 * 1024 * 1024
            }
        {
            return Err(bad("BROWSER_FRAME_LIMIT", "캡처 크기 제한 초과"));
        }
        let mut dimensions = image::ImageReader::new(std::io::Cursor::new(&bytes))
            .with_guessed_format()
            .ok()
            .and_then(|reader| reader.into_dimensions().ok())
            .ok_or_else(|| bad("BROWSER_FRAME_LIMIT", "캡처 이미지 크기를 읽지 못했습니다"))?;
        if !element {
            let expected = (
                self.device["width"].as_f64().unwrap() as u32,
                self.device["height"].as_f64().unwrap() as u32,
            );
            if dimensions != expected {
                if dimensions.0 < expected.0
                    || dimensions.1 < expected.1
                    || dimensions.0 > expected.0 + 2
                    || dimensions.1 > expected.1 + 2
                {
                    return Err(bad(
                        "BROWSER_FRAME_SIZE",
                        "브라우저 화면 크기가 바뀌었습니다. 화면 크기를 다시 선택하세요",
                    ));
                }
                // CDP metrics require integer CSS sizes. Fractional zoom can
                // add a physical edge pixel, and CDP fractional clipping rounds
                // differently across platforms. Crop only that extra edge;
                // never rescale or relax the renderer's coordinate checks.
                let viewport = image::load_from_memory(&bytes)
                    .map_err(|_| ApiError::internal())?
                    .crop_imm(0, 0, expected.0, expected.1);
                let mut output = std::io::Cursor::new(Vec::new());
                if format == "jpeg" {
                    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, 70)
                        .encode_image(&viewport.to_rgb8())
                        .map_err(|_| ApiError::internal())?;
                } else {
                    viewport
                        .write_to(&mut output, image::ImageFormat::Png)
                        .map_err(|_| ApiError::internal())?;
                }
                bytes = output.into_inner();
                if bytes.len()
                    > if format == "jpeg" {
                        2 * 1024 * 1024
                    } else {
                        5 * 1024 * 1024
                    }
                {
                    return Err(bad("BROWSER_FRAME_LIMIT", "캡처 크기 제한 초과"));
                }
                image = STANDARD.encode(&bytes);
                dimensions = expected;
            }
        }
        Ok(
            json!({"image":image,"mime":if format=="jpeg"{"image/jpeg"}else{"image/png"},"width":dimensions.0,"height":dimensions.1,"zoom":self.device["zoom"],"revision":self.revision,"capturedAt":store::now()}),
        )
    }
}
fn readable(s: &Browser, who: &Value, canvas: &str) -> ApiResult<()> {
    if s.canvas != canvas {
        return Err(ApiError::not_found());
    }
    if who["id"] != s.owner && !s.shared {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
fn owned(s: &Browser, who: &Value) -> ApiResult<()> {
    if who["id"] != s.owner || who["operator"] != true {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
fn controlled(s: &Browser, who: &Value) -> ApiResult<()> {
    if who["id"] != s.controller || who["editor"] != true {
        return Err(ApiError::forbidden());
    }
    Ok(())
}
pub fn revoke_canvas(app: &App, canvas: Option<&str>) {
    browsers().lock().unwrap().retain(|_, s| {
        !s.host
            .upgrade()
            .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime))
            || canvas.is_some_and(|c| s.canvas != c)
    });
}
/// The existing general browser retains its own execution policy. Only the
/// managed IDE adapter requires the document to remain writable while running.
pub fn revoke_readonly_snapshots(app: &App, canvas: &str) {
    browsers().lock().unwrap().retain(|_, s| {
        s.snapshot.is_none()
            || s.canvas != canvas
            || !s
                .host
                .upgrade()
                .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
    });
}
pub fn browser_rpc(app: &App, input: Value) -> ApiResult<Value> {
    let who = &input["actor"];
    let actor = match crate::device::scoped_personal_actor(&who["id"]) {
        Some(actor) => actor,
        None => browser_actor_id(&who["id"])?,
    };
    let canvas = valid_id(&input["canvasId"])?;
    let mut all = browsers().lock().unwrap();
    all.retain(|_, s| s.host.upgrade().is_some() && s.seen.elapsed() < Duration::from_secs(300));
    if input["action"] == "create" {
        if who["operator"] != true || who["editor"] != true {
            return Err(ApiError::forbidden());
        }
        if all.len() >= 4 {
            return Err(bad("BROWSER_LIMIT", "기기당 세션은 최대 4개입니다"));
        }
        let target = url(&input["url"])?;
        let snapshot = snapshot_policy(&input)?;
        if snapshot.is_some() && who["documentWritable"] != true {
            return Err(ApiError::forbidden());
        }
        if let Some(policy) = &snapshot {
            policy.verify_host(&target)?;
        }
        let object = valid_id(&input["objectId"])?;
        let process = start_process()?;
        let device = viewport(&input)?;
        let mut browser = Browser {
            host: Arc::downgrade(&app.runtime),
            canvas,
            object,
            owner: actor.clone(),
            owner_name: who["name"]
                .as_str()
                .unwrap_or("참여자")
                .chars()
                .take(100)
                .collect(),
            controller: actor,
            shared: input["shared"] == true,
            process,
            tabs: HashMap::new(),
            active: String::new(),
            device,
            revision: 0,
            seen: Instant::now(),
            frame: None,
            workspace: input["workspaceId"].as_str().map(str::to_owned),
            last_pick: None,
            snapshot,
        };
        browser.sync_tabs()?;
        browser.navigate(&target)?;
        let id = store::id();
        let state = browser.state(who, &id)?;
        all.insert(id, browser);
        return Ok(json!({"session":state}));
    }
    if input["action"] == "list" {
        let mut sessions = Vec::new();
        for (id, s) in all.iter_mut().filter(|(_, s)| {
            s.canvas == canvas
                && (s.owner == actor || s.shared)
                && s.host
                    .upgrade()
                    .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime))
        }) {
            sessions.push(s.state(who, id)?);
        }
        return Ok(
            json!({"sessions":sessions,"host":{"implementation":"rust-cdp","sandbox":true,"maxSessions":4,"maxTabs":3,"frameIntervalMs":500,"profiles":"private-temporary-profile","runtimeOnly":true}}),
        );
    }
    let id = valid_id(&input["sessionId"])?;
    let s = all
        .get_mut(&id)
        .filter(|s| {
            s.host
                .upgrade()
                .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime))
        })
        .ok_or_else(ApiError::not_found)?;
    readable(s, who, &canvas)?;
    if s.snapshot.is_some() && s.owner == actor && who["documentWritable"] != true {
        all.remove(&id);
        return Err(ApiError::forbidden());
    }
    s.seen = Instant::now();
    match input["action"].as_str().unwrap_or("") {
        "state" => return Ok(json!({"session":s.state(who,&id)?})),
        "frame" => {
            if let Some((at, frame)) = &s.frame {
                if at.elapsed() < Duration::from_millis(500) {
                    return Ok(json!({"frame":frame}));
                }
            }
            let frame = s.capture("jpeg", false)?;
            s.frame = Some((Instant::now(), frame.clone()));
            return Ok(json!({"frame":frame}));
        }
        "delete" => {
            owned(s, who)?;
            all.remove(&id);
            return Ok(json!({"ok":true}));
        }
        "action" => {}
        _ => return Err(bad("BROWSER_INPUT", "지원하지 않는 요청")),
    }
    let op = &input["operation"];
    let kind = op["type"].as_str().unwrap_or("");
    if kind == "debug" {
        owned(s, who)?;
        if who["documentWritable"] != true {
            return Err(ApiError::forbidden());
        }
        let policy = s.snapshot.clone().ok_or_else(|| {
            bad(
                "BROWSER_DEBUGGER_PROFILE",
                "디버거는 명시한 IDE snapshot 기기 실행에서만 지원합니다",
            )
        })?;
        let document = input.get("debugDocument").ok_or_else(ApiError::forbidden)?;
        let objects = document["objects"]
            .as_array()
            .ok_or_else(ApiError::forbidden)?;
        let view = objects
            .iter()
            .find(|object| object["id"] == s.object)
            .ok_or_else(ApiError::forbidden)?;
        let project = objects
            .iter()
            .find(|object| object["id"] == policy.isolation.project_id)
            .ok_or_else(ApiError::forbidden)?;
        if view["kind"] != "ide-view"
            || view["data"]["ideView"]["view"] != "runtime"
            || view["data"]["ideView"]["projectId"] != policy.isolation.project_id
            || view["data"]["ideView"]["targetId"] != policy.isolation.entry_id
            || project["data"]["ide"]["entries"][&policy.isolation.entry_id]["profileId"]
                != policy.isolation.profile_id
        {
            return Err(ApiError::conflict(
                "BROWSER_DEBUGGER_STALE",
                "실행 대상이 변경되었습니다. 이전 디버거에 연결하지 않습니다",
            ));
        }
        let value = s.tab()?.cdp.debug_action(op, document, &policy)?;
        return Ok(json!({"debugger":value,"state":s.state(who,&id)?}));
    }
    if matches!(kind, "share" | "control" | "close") {
        owned(s, who)?;
    } else {
        controlled(s, who)?;
    }
    if s.tab()?.cdp.debug_enabled()
        && (matches!(
            kind,
            "navigate" | "reload" | "back" | "forward" | "tab" | "pick" | "source"
        ) || (kind == "capture" && op["element"] == true))
    {
        return Err(bad(
            "BROWSER_DEBUGGER_MODE",
            "디버깅 중 탐색·요소 평가는 제공하지 않습니다. 새 소스는 실행 버튼으로 다시 시작하세요",
        ));
    }
    if s.tab()?.cdp.debug_paused()
        && matches!(kind, "key" | "text" | "mouse" | "scroll")
        && !(kind == "mouse" && op["event"] == "up")
    {
        return Err(bad(
            "BROWSER_DEBUGGER_PAUSED",
            "디버거가 일시정지한 동안 프로젝트 입력을 멈췄습니다",
        ));
    }
    match kind {
        "share" => {
            s.shared = op["shared"]
                .as_bool()
                .ok_or_else(|| bad("BROWSER_INPUT", "공유 여부가 필요합니다"))?;
            if !s.shared {
                s.controller = s.owner.clone();
            }
        }
        "control" => {
            let target = valid_id(&op["userId"])?;
            if !s.shared && target != s.owner {
                return Err(ApiError::forbidden());
            }
            s.controller = target;
        }
        "navigate" => s.navigate(&url(&op["url"])?)?,
        "reload" => {
            s.tab()?
                .cdp
                .call("Page.reload", json!({"ignoreCache":false}))?;
        }
        "back" | "forward" => {
            let history = s.tab()?.cdp.call("Page.getNavigationHistory", json!({}))?;
            let current = history["currentIndex"].as_i64().unwrap_or(0);
            let index = current + if kind == "back" { -1 } else { 1 };
            if let Some(entry) = history["entries"]
                .as_array()
                .and_then(|e| usize::try_from(index).ok().and_then(|i| e.get(i)))
            {
                s.tab()?.cdp.call(
                    "Page.navigateToHistoryEntry",
                    json!({"entryId":entry["id"]}),
                )?;
            }
        }
        "viewport" | "zoom" => {
            let mut merged = s.device.clone();
            for key in ["device", "width", "height", "zoom"] {
                if let Some(v) = op.get(key) {
                    merged[key] = v.clone();
                }
            }
            s.device = viewport(&merged)?;
            s.apply_viewport()?;
        }
        "tab" => {
            let target = valid_id(&op["tabId"])?;
            if !s.tabs.contains_key(&target) {
                return Err(ApiError::not_found());
            }
            s.active = target;
            s.apply_viewport()?;
        }
        "text" => {
            let text = op["text"]
                .as_str()
                .filter(|v| v.len() <= 16384)
                .ok_or_else(|| bad("BROWSER_INPUT", "텍스트는 최대 16KiB입니다"))?;
            s.tab()?
                .cdp
                .call("Input.insertText", json!({"text":text}))?;
        }
        "key" => {
            let text = op["key"]
                .as_str()
                .filter(|v| v.len() <= 80)
                .ok_or_else(|| bad("BROWSER_INPUT", "키 형식 오류"))?;
            let mut parts: Vec<_> = text.split('+').collect();
            let key = parts.pop().ok_or_else(ApiError::forbidden)?;
            let mut modifiers = 0;
            for part in parts {
                modifiers |= match part {
                    "Alt" => 1,
                    "Control" => 2,
                    "Meta" => 4,
                    "Shift" => 8,
                    _ => return Err(bad("BROWSER_INPUT", "키 modifier 형식 오류")),
                };
            }
            let code = match key {
                "Enter" => 13,
                "Tab" => 9,
                "Escape" => 27,
                "Backspace" => 8,
                "Delete" => 46,
                "ArrowUp" => 38,
                "ArrowDown" => 40,
                "ArrowLeft" => 37,
                "ArrowRight" => 39,
                "Home" => 36,
                "End" => 35,
                "PageUp" => 33,
                "PageDown" => 34,
                "Space" => 32,
                _ if key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric() => {
                    key.as_bytes()[0].to_ascii_uppercase() as u32
                }
                _ => return Err(bad("BROWSER_INPUT", "허용된 키가 아닙니다")),
            };
            let key = if key == "Space" { " " } else { key };
            for kind in ["keyDown", "keyUp"] {
                s.tab()?.cdp.call("Input.dispatchKeyEvent",json!({"type":kind,"key":key,"windowsVirtualKeyCode":code,"nativeVirtualKeyCode":code,"modifiers":modifiers}))?;
            }
        }
        "mouse" | "scroll" => {
            let width = s.device["width"].as_f64().unwrap();
            let height = s.device["height"].as_f64().unwrap();
            let zoom = s.device["zoom"].as_f64().unwrap();
            let x = number(op, "x", width / 2., 0., width)? / zoom;
            let y = number(op, "y", height / 2., 0., height)? / zoom;
            if kind == "scroll" {
                s.tab()?.cdp.call("Input.dispatchMouseEvent",json!({"type":"mouseWheel","x":x,"y":y,"deltaX":number(op,"deltaX",0.,-3000.,3000.)?,"deltaY":number(op,"deltaY",0.,-3000.,3000.)?}))?;
            } else {
                let button = op["button"]
                    .as_str()
                    .filter(|v| matches!(*v, "left" | "right" | "middle"))
                    .unwrap_or("left");
                let events: &[&str] = match op["event"].as_str().unwrap_or("") {
                    "click" => &["mousePressed", "mouseReleased"],
                    "down" => &["mousePressed"],
                    "up" => &["mouseReleased"],
                    "move" => &["mouseMoved"],
                    _ => return Err(bad("BROWSER_INPUT", "마우스 동작 형식 오류")),
                };
                for event in events {
                    s.tab()?.cdp.call("Input.dispatchMouseEvent",json!({"type":event,"x":x,"y":y,"button":button,"clickCount":if *event=="mouseMoved"{0}else{1}}))?;
                }
            }
        }
        "pick" => {
            let zoom = s.device["zoom"].as_f64().unwrap();
            let x = number(op, "x", 0., 0., s.device["width"].as_f64().unwrap())? / zoom;
            let y = number(op, "y", 0., 0., s.device["height"].as_f64().unwrap())? / zoom;
            let expression=format!("(()=>{{const e=document.elementFromPoint({x},{y});if(!e)return null;const b=e.getBoundingClientRect();let n=e,p=[];for(let i=0;n&&i<12;i++,n=n.parentElement){{if(n.id&&document.querySelectorAll('#'+CSS.escape(n.id)).length===1){{p.unshift('#'+CSS.escape(n.id));break;}}let k=1;for(let s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.tagName===n.tagName)k++;p.unshift(n.tagName.toLowerCase()+':nth-of-type('+k+')');}}return{{selector:p.join(' > '),tag:e.tagName.toLowerCase(),text:(e.textContent||'').slice(0,300),bounds:{{x:b.x,y:b.y,width:b.width,height:b.height}}}};}})()");
            let mut pick = s.tab()?.cdp.eval(&expression)?;
            if !pick.is_object() {
                return Err(bad("BROWSER_PICK", "선택할 요소가 없습니다"));
            }
            pick["revision"] = json!(s.revision);
            pick["navigation"] = json!(s.tab()?.cdp.navigation);
            s.last_pick = Some(pick.clone());
            return Ok(json!({"pick":pick,"state":s.state(who,&id)?}));
        }
        "capture" => {
            let before = s.state(who, &id)?;
            let navigation = s.tab()?.cdp.navigation;
            let mut capture = s.capture("png", op["element"] == true)?;
            let state = s.state(who, &id)?;
            if navigation != s.tab()?.cdp.navigation
                || before["publicUrl"] != state["publicUrl"]
                || before["source"] != state["source"]
            {
                return Err(bad(
                    "BROWSER_CAPTURE_STALE",
                    "캡처 중 페이지·출처 표식이 바뀌었습니다. 현재 화면을 확인하고 다시 캡처하세요",
                ));
            }
            let mut source = state["source"].clone();
            if let Some(source) = source.as_object_mut() {
                source.remove("workspaceId");
            }
            for key in ["revision", "fingerprint"] {
                if source[key].as_str().is_some_and(|v| {
                    v.starts_with('/')
                        || v.starts_with("file:")
                        || v.contains('\\')
                        || v.contains('?')
                        || v.contains('@')
                }) {
                    source = json!({"status":"unknown","reason":"페이지 출처 표식에 공유하지 않는 경로·비밀 형식이 포함되어 원문을 제외했습니다"});
                    break;
                }
            }
            capture["source"] = source;
            capture["publicUrl"] = state["publicUrl"].clone();
            if op["element"] == true {
                capture["element"] = s.last_pick.clone().unwrap_or(Value::Null);
                // React uses the BrowserHost capture contract; retain the Rust client's field too.
                capture["pick"] = capture["element"].clone();
            }
            return Ok(json!({"capture":capture,"state":state}));
        }
        "source" => return Ok(json!({"state":s.state(who,&id)?})),
        _ => return Err(bad("BROWSER_INPUT", "지원하지 않는 브라우저 동작")),
    }
    s.revision += 1;
    s.frame = None;
    if kind != "pick" {
        s.last_pick = None;
    }
    Ok(json!({"state":s.state(who,&id)?}))
}

const IMPORT_STYLES: &[&str] = &[
    "background-color",
    "background-image",
    "background-size",
    "background-position",
    "background-repeat",
    "color",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "text-align",
    "border-radius",
    "border-top-left-radius",
    "border-color",
    "border-width",
    "border-style",
    "box-shadow",
    "opacity",
    "mix-blend-mode",
    "filter",
    "overflow",
    "padding",
    "object-fit",
    "object-position",
    "display",
    "visibility",
    "transform",
    "fill",
    "stroke",
    "stroke-width",
];
fn snapshot(browser: &mut Browser, selector: &str) -> ApiResult<wa_import::LayoutSnapshot> {
    if selector.is_empty() || selector.len() > 4096 {
        return Err(bad("IMPORT_SELECTOR", "CSS 선택자 범위를 확인하세요"));
    }
    let tree = browser
        .tab()?
        .cdp
        .call("DOM.getDocument", json!({"depth":0}))?;
    let root = browser.tab()?.cdp.call(
        "DOM.querySelector",
        json!({"nodeId":tree["root"]["nodeId"],"selector":selector}),
    )?;
    if root["nodeId"].as_i64().unwrap_or(0) == 0 {
        return Err(bad("IMPORT_SELECTOR", "선택자에 해당하는 요소가 없습니다"));
    }
    let root = browser
        .tab()?
        .cdp
        .call("DOM.describeNode", json!({"nodeId":root["nodeId"]}))?["node"]["backendNodeId"]
        .as_u64()
        .ok_or_else(ApiError::internal)?;
    let value = browser.tab()?.cdp.call(
        "DOMSnapshot.captureSnapshot",
        json!({"computedStyles":IMPORT_STYLES,"includePaintOrder":true,"includeDOMRects":true}),
    )?;
    let strings = value["strings"].as_array().ok_or_else(ApiError::internal)?;
    let text = |v: &Value| {
        v.as_u64()
            .and_then(|i| strings.get(i as usize))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned()
    };
    let document = value["documents"]
        .as_array()
        .and_then(|d| d.first())
        .ok_or_else(ApiError::internal)?;
    let nodes = &document["nodes"];
    let backends = nodes["backendNodeId"]
        .as_array()
        .ok_or_else(ApiError::internal)?;
    let selected = backends
        .iter()
        .position(|v| v.as_u64() == Some(root))
        .ok_or_else(ApiError::not_found)?;
    let parents = nodes["parentIndex"]
        .as_array()
        .ok_or_else(ApiError::internal)?;
    let layouts = &document["layout"];
    let indices = layouts["nodeIndex"]
        .as_array()
        .ok_or_else(ApiError::internal)?;
    let positions: HashMap<usize, usize> = indices
        .iter()
        .enumerate()
        .filter_map(|(index, n)| n.as_u64().map(|n| (n as usize, index)))
        .collect();
    let origin = positions
        .get(&selected)
        .and_then(|i| layouts["bounds"].get(*i))
        .ok_or_else(|| bad("IMPORT_HIDDEN", "선택한 요소는 표시할 bounds가 없습니다"))?;
    let ox = origin[0].as_f64().unwrap_or(0.);
    let oy = origin[1].as_f64().unwrap_or(0.);
    let descendant = |mut index: usize| {
        for _ in 0..129 {
            if index == selected {
                return true;
            }
            let Some(parent) = parents
                .get(index)
                .and_then(Value::as_i64)
                .filter(|v| *v >= 0)
            else {
                return false;
            };
            index = parent as usize;
        }
        false
    };
    let mut result = wa_import::LayoutSnapshot {
        nodes: vec![],
        fonts: vec![],
        warnings: vec![],
    };
    let mut svg_descendants = std::collections::HashSet::new();
    let mut converted = std::collections::HashSet::new();
    for index in selected..backends.len() {
        if !descendant(index) || nodes["nodeType"][index] != 1 {
            continue;
        }
        let tag = text(&nodes["nodeName"][index]).to_ascii_lowercase();
        if matches!(
            tag.as_str(),
            "script" | "style" | "link" | "meta" | "head" | "noscript"
        ) {
            continue;
        }
        let mut ancestor = parents[index].as_i64().unwrap_or(-1);
        let mut nested_svg = false;
        for _ in 0..129 {
            if ancestor < 0 {
                break;
            }
            if svg_descendants.contains(&(ancestor as usize)) {
                nested_svg = true;
                break;
            }
            ancestor = parents
                .get(ancestor as usize)
                .and_then(Value::as_i64)
                .unwrap_or(-1);
        }
        if nested_svg && !matches!(tag.as_str(), "text" | "tspan" | "image") {
            continue;
        }
        let Some(layout) = positions.get(&index).copied() else {
            continue;
        };
        let b = &layouts["bounds"][layout];
        let mut attrs = std::collections::BTreeMap::new();
        if let Some(values) = nodes["attributes"][index].as_array() {
            for pair in values.chunks_exact(2) {
                attrs.insert(text(&pair[0]), text(&pair[1]));
            }
        }
        if tag == "input"
            && attrs
                .get("type")
                .is_some_and(|v| v.eq_ignore_ascii_case("password"))
        {
            continue;
        }
        let mut style = std::collections::BTreeMap::new();
        for (property, value) in IMPORT_STYLES
            .iter()
            .zip(layouts["styles"][layout].as_array().into_iter().flatten())
        {
            style.insert((*property).to_owned(), text(value));
        }
        if style.get("display").is_some_and(|v| v == "none")
            || style.get("visibility").is_some_and(|v| v == "hidden")
        {
            continue;
        }
        let w = b[2].as_f64().unwrap_or(0.);
        let h = b[3].as_f64().unwrap_or(0.);
        if w < 1. || h < 1. {
            continue;
        }
        if result.nodes.len() >= wa_import::MAX_NODES {
            result
                .warnings
                .push("한 번에 최대 1000개 HTML 요소를 변환합니다".into());
            break;
        }
        let direct = parents
            .iter()
            .enumerate()
            .filter(|(child, parent)| {
                parent.as_u64() == Some(index as u64) && nodes["nodeType"][*child] == 3
            })
            .map(|(child, _)| text(&nodes["nodeValue"][child]))
            .collect::<String>();
        let title = attrs
            .get("aria-label")
            .or_else(|| attrs.get("id"))
            .or_else(|| attrs.get("alt"))
            .cloned()
            .unwrap_or_else(|| tag.clone());
        let svg = if tag == "svg" {
            svg_descendants.insert(index);
            let resolved = browser
                .tab()?
                .cdp
                .call("DOM.resolveNode", json!({"backendNodeId":backends[index]}))?;
            let source=browser.tab()?.cdp.call("Runtime.callFunctionOn",json!({"objectId":resolved["object"]["objectId"],"functionDeclaration":"function(){const box=this.getBoundingClientRect(),out=this.cloneNode(false);for(const a of [...out.attributes])if(!['xmlns','width','height','viewBox','preserveAspectRatio'].includes(a.name))out.removeAttribute(a.name);out.setAttribute('xmlns','http://www.w3.org/2000/svg');out.setAttribute('width',box.width);out.setAttribute('height',box.height);out.setAttribute('viewBox','0 0 '+box.width+' '+box.height);for(const e of this.querySelectorAll('path,rect,line,circle,ellipse,polygon,polyline')){if(e.closest('defs,clipPath,mask,symbol'))continue;const n=e.cloneNode(false),m=e.getScreenCTM(),s=getComputedStyle(e);for(const a of [...n.attributes])if(!['id','d','x','y','width','height','rx','ry','cx','cy','r','points','x1','x2','y1','y2','fill-rule','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','vector-effect'].includes(a.name))n.removeAttribute(a.name);if(m)n.setAttribute('transform','matrix('+[m.a,m.b,m.c,m.d,m.e-box.x,m.f-box.y].join(' ')+')');n.setAttribute('fill',s.fill);n.setAttribute('stroke',s.stroke);n.setAttribute('stroke-width',parseFloat(s.strokeWidth)*(s.vectorEffect==='non-scaling-stroke'||!m?1:Math.sqrt(Math.abs(m.a*m.d-m.b*m.c))));out.append(n)}return out.outerHTML}","returnByValue":true}))?["result"]["value"].as_str().unwrap_or("").to_owned();
            Some(source)
        } else {
            None
        };
        let mut ancestor = parents[index].as_i64().unwrap_or(-1);
        let mut parent = None;
        for _ in 0..129 {
            if ancestor < selected as i64 {
                break;
            }
            if converted.contains(&(ancestor as usize)) {
                parent = Some(ancestor as u32);
                break;
            }
            ancestor = parents
                .get(ancestor as usize)
                .and_then(Value::as_i64)
                .unwrap_or(-1);
        }
        result.nodes.push(wa_import::LayoutNode {
            index: index as u32,
            parent,
            tag: tag.clone(),
            title,
            text: direct.trim().chars().take(65536).collect(),
            x: b[0].as_f64().unwrap_or(0.) - ox,
            y: b[1].as_f64().unwrap_or(0.) - oy,
            width: w,
            height: h,
            style,
            image: if matches!(tag.as_str(), "img" | "image") {
                attrs.get("src").or_else(|| attrs.get("href")).cloned()
            } else {
                None
            },
            alt: attrs.get("alt").cloned(),
            svg,
        });
        converted.insert(index);
    }
    let fonts=browser.tab()?.cdp.eval("(()=>{const result=[];const visit=rules=>{for(const r of rules){if(r.type===5)result.push({family:r.style.getPropertyValue('font-family').replace(/^['\"]|['\"]$/g,''),src:r.style.getPropertyValue('src'),weight:r.style.getPropertyValue('font-weight')||null,style:r.style.getPropertyValue('font-style')||null});try{if(r.cssRules)visit(r.cssRules)}catch{}}};for(const s of document.styleSheets){try{visit(s.cssRules)}catch{}}return result.slice(0,64)})()")?;
    result.fonts = serde_json::from_value(fonts).unwrap_or_default();
    Ok(result)
}
pub fn measure_import(
    app: &App,
    html: &str,
    selector: &str,
    width: u32,
    cancel: &std::sync::atomic::AtomicBool,
    pid: &std::sync::atomic::AtomicU32,
) -> ApiResult<wa_import::LayoutSnapshot> {
    use std::sync::atomic::Ordering;
    if cancel.load(Ordering::Acquire) {
        return Err(bad("IMPORT_CANCELLED", "가져오기가 취소되었습니다"));
    }
    let process = start_process()?;
    pid.store(process.child.id(), Ordering::Release);
    struct ResetPid<'a>(&'a std::sync::atomic::AtomicU32);
    impl Drop for ResetPid<'_> {
        fn drop(&mut self) {
            self.0.store(0, Ordering::Release);
        }
    }
    let reset = ResetPid(pid);
    if cancel.load(Ordering::Acquire) {
        return Err(bad("IMPORT_CANCELLED", "가져오기가 취소되었습니다"));
    }
    let mut browser = Browser {
        host: Arc::downgrade(&app.runtime),
        canvas: String::new(),
        object: String::new(),
        owner: String::new(),
        owner_name: String::new(),
        controller: String::new(),
        shared: false,
        process,
        tabs: HashMap::new(),
        active: String::new(),
        device: viewport(&json!({"width":width.clamp(240,1920),"height":900}))?,
        revision: 0,
        seen: Instant::now(),
        frame: None,
        workspace: None,
        last_pick: None,
        snapshot: None,
    };
    browser.sync_tabs()?;
    let tree = browser.tab()?.cdp.call("Page.getFrameTree", json!({}))?;
    browser.tab()?.cdp.call(
        "Page.setDocumentContent",
        json!({"frameId":tree["frameTree"]["frame"]["id"],"html":html}),
    )?;
    let _ = browser.tab()?.cdp.eval(
        "Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,2000))]).then(()=>true)",
    );
    let result = snapshot(&mut browser, selector);
    pid.store(0, Ordering::Release);
    drop(reset);
    result
}
pub fn browser_import(
    app: &App,
    canvas: &str,
    user: &str,
    id: &str,
    selector: &str,
) -> ApiResult<(wa_import::LayoutSnapshot, String, String)> {
    let mut all = browsers().lock().unwrap();
    let s = all
        .get_mut(id)
        .filter(|s| {
            s.canvas == canvas
                && s.owner == user
                && s.host
                    .upgrade()
                    .is_some_and(|host| Arc::ptr_eq(&host, &app.runtime))
        })
        .ok_or_else(ApiError::forbidden)?;
    if s.snapshot.is_some() {
        return Err(bad("BROWSER_SNAPSHOT_IMPORT", "관리형 실행의 원문은 프로젝트 파일 보기에서 엽니다. 실행 capability를 가져오기 출처로 공개하지 않습니다"));
    }
    let state = s
        .tab()?
        .cdp
        .eval("({html:document.documentElement.outerHTML,url:location.href})")?;
    let navigation = s.tab()?.cdp.navigation;
    let html = state["html"]
        .as_str()
        .filter(|v| v.len() <= 5 * 1024 * 1024)
        .ok_or_else(|| bad("IMPORT_LIMIT", "현재 HTML은 최대 5MiB입니다"))?
        .to_owned();
    let url = state["url"].as_str().unwrap_or("").to_owned();
    let layout = snapshot(s, selector)?;
    if navigation != s.tab()?.cdp.navigation {
        return Err(bad(
            "IMPORT_NAVIGATION",
            "가져오는 동안 페이지가 이동했습니다. 현재 화면을 다시 확인하세요",
        ));
    }
    Ok((layout, html, url))
}

pub fn browser_import_resource(
    app: &App,
    canvas: &str,
    user: &str,
    id: &str,
    url: &str,
) -> ApiResult<(Vec<u8>, String)> {
    let mut all = browsers().lock().unwrap();
    let browser = all
        .get_mut(id)
        .filter(|b| {
            b.canvas == canvas
                && b.owner == user
                && b.host
                    .upgrade()
                    .is_some_and(|h| Arc::ptr_eq(&h, &app.runtime))
        })
        .ok_or_else(ApiError::forbidden)?;
    if browser.snapshot.is_some() {
        return Err(bad(
            "BROWSER_SNAPSHOT_IMPORT",
            "관리형 실행의 자산은 프로젝트 파일에서 참조합니다",
        ));
    }
    let tree = browser.tab()?.cdp.call("Page.getResourceTree", json!({}))?;
    let resource = tree["frameTree"]["resources"]
        .as_array()
        .and_then(|list| list.iter().find(|r| r["url"] == url))
        .ok_or_else(ApiError::not_found)?;
    let mime = resource["mimeType"]
        .as_str()
        .unwrap_or("application/octet-stream")
        .to_owned();
    let content = browser.tab()?.cdp.call(
        "Page.getResourceContent",
        json!({"frameId":tree["frameTree"]["frame"]["id"],"url":url}),
    )?;
    let text = content["content"]
        .as_str()
        .ok_or_else(ApiError::not_found)?;
    let bytes = if content["base64Encoded"] == true {
        STANDARD.decode(text).map_err(|_| ApiError::internal())?
    } else {
        text.as_bytes().to_vec()
    };
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(bad("IMPORT_LIMIT", "자산은 최대 16MiB입니다"));
    }
    Ok((bytes, mime))
}

#[cfg(test)]
#[path = "content_host_tests.rs"]
mod tests;
