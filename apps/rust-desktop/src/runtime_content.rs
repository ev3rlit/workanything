//! Device-private content controls. Only an explicit reviewed publish returns document operations.
use base64::{engine::general_purpose::STANDARD, Engine};
use egui::{Color32, TextureHandle, Ui, Vec2};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    sync::mpsc::{self, Receiver, Sender},
    time::{Duration, Instant},
};
use wa_core::{Object, Operation};
use wa_device::{DeviceClient, DeviceError};

enum Payload {
    Json(Value),
    Frame(Vec<u8>),
    Published { asset: Value, source: Value },
}
struct Event {
    scope: String,
    key: String,
    value: Result<Payload, String>,
}
struct SharedTerminal {
    input: crate::terminal_input::TerminalInput,
    sessions: Vec<Value>,
    id: String,
    state: Value,
    view: crate::device_panel::BoundTerminal,
    after: u64,
    tick: Instant,
    cols: u16,
    rows: u16,
}
impl Default for SharedTerminal {
    fn default() -> Self {
        Self {
            input: Default::default(),
            sessions: vec![],
            id: String::new(),
            state: Value::Null,
            view: Default::default(),
            after: 0,
            tick: Instant::now(),
            cols: 100,
            rows: 24,
        }
    }
}
struct ImportUi {
    kind: String,
    source: String,
    workspace: String,
    browser: String,
    selector: String,
    width: u32,
    headers: String,
    network: bool,
    confirm: bool,
    include_original: bool,
    job: String,
    result: Value,
    original: String,
    tick: Instant,
    published: bool,
    client: Option<(DeviceClient, String)>,
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl Default for ImportUi {
    fn default() -> Self {
        Self {
            kind: "html".into(),
            source: String::new(),
            workspace: String::new(),
            browser: String::new(),
            selector: "body".into(),
            width: 1280,
            headers: "{}".into(),
            network: false,
            confirm: false,
            include_original: false,
            job: String::new(),
            result: Value::Null,
            original: String::new(),
            tick: Instant::now(),
            published: false,
            client: None,
            cancelled: Default::default(),
        }
    }
}
impl ImportUi {
    fn cancel_job(&mut self) {
        self.cancelled
            .store(true, std::sync::atomic::Ordering::Release);
        if !self.job.is_empty() {
            if let Some((client, canvas)) = self.client.clone() {
                let id = std::mem::take(&mut self.job);
                std::thread::spawn(move || {
                    let _ = client.request(
                        "DELETE",
                        &format!("/api/canvases/{canvas}/runtime/imports/{id}"),
                        None,
                    );
                });
            }
        }
    }
}
impl Drop for ImportUi {
    fn drop(&mut self) {
        self.cancel_job();
    }
}
pub struct RuntimeContent {
    lifetime: std::sync::Arc<std::sync::atomic::AtomicBool>,
    owner: Option<(DeviceClient, String)>,
    owned: HashSet<String>,
    terminal: SharedTerminal,
    imports: ImportUi,
    scope: String,
    tx: Sender<Event>,
    rx: Receiver<Event>,
    pending: HashSet<String>,
    error: String,
    tab: String,
    target: String,
    devices: Vec<Value>,
    browser: String,
    browsers: Vec<Value>,
    browser_state: Value,
    url: String,
    width: u32,
    height: u32,
    browser_preset: String,
    zoom: f32,
    browser_texture: Option<TextureHandle>,
    browser_png: Option<Vec<u8>>,
    browser_tick: Instant,
    pick_mode: bool,
    picked: Value,
    native: String,
    natives: Vec<Value>,
    native_state: Value,
    native_texture: Option<TextureHandle>,
    native_png: Option<Vec<u8>>,
    native_tick: Instant,
    registrations: Vec<Value>,
    registration: String,
    window_id: String,
    pid: String,
    title: String,
    label: String,
    register_confirm: bool,
    controller: String,
    input: String,
    capture: Value,
    capture_bytes: Vec<u8>,
    capture_texture: Option<TextureHandle>,
    method: String,
    http_url: String,
    headers: String,
    show_headers: bool,
    body: String,
    confirm_write: bool,
    http_result: Value,
    http_source: Value,
    http_share_body: String,
    http_share_url: String,
    operations: Vec<Operation>,
}
impl Default for RuntimeContent {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            lifetime: Default::default(),
            owner: None,
            owned: HashSet::new(),
            terminal: SharedTerminal::default(),
            imports: ImportUi::default(),
            scope: String::new(),
            tx,
            rx,
            pending: HashSet::new(),
            error: String::new(),
            tab: "브라우저".into(),
            target: String::new(),
            devices: vec![],
            browser: String::new(),
            browsers: vec![],
            browser_state: Value::Null,
            url: "http://localhost:3000".into(),
            width: 1280,
            height: 800,
            browser_preset: "desktop".into(),
            zoom: 1.,
            browser_texture: None,
            browser_png: None,
            browser_tick: Instant::now(),
            pick_mode: false,
            picked: Value::Null,
            native: String::new(),
            natives: vec![],
            native_state: Value::Null,
            native_texture: None,
            native_png: None,
            native_tick: Instant::now(),
            registrations: vec![],
            registration: String::new(),
            window_id: String::new(),
            pid: String::new(),
            title: String::new(),
            label: String::new(),
            register_confirm: false,
            controller: String::new(),
            input: String::new(),
            capture: Value::Null,
            capture_bytes: vec![],
            capture_texture: None,
            method: "GET".into(),
            http_url: String::new(),
            headers: "{}".into(),
            show_headers: false,
            body: String::new(),
            confirm_write: false,
            http_result: Value::Null,
            http_source: Value::Null,
            http_share_body: String::new(),
            http_share_url: String::new(),
            operations: vec![],
        }
    }
}
impl RuntimeContent {
    pub fn private_pixels(&self, kind: &str) -> (Option<String>, Option<Vec<u8>>) {
        if kind == "terminal" {
            return (self.terminal.view.snapshot_svg(), None);
        }
        (
            None,
            match kind {
                "browser" | "preview" => self.browser_png.clone(),
                "native-window" => self.native_png.clone(),
                _ => None,
            },
        )
    }
    pub fn tick(
        &mut self,
        ctx: &egui::Context,
        client: &DeviceClient,
        canvas: &str,
        visible: bool,
    ) -> Vec<Operation> {
        if self.scope.is_empty() {
            return Vec::new();
        }
        self.owner = Some((client.clone(), canvas.to_owned()));
        self.receive(ctx);
        self.drain_shared_terminal_input(ctx, client, canvas);
        if visible && self.browser_tick.elapsed() > Duration::from_millis(600) {
            self.browser_tick = Instant::now();
            self.frame_ctx(ctx, client, canvas, false);
        }
        if visible && self.native_tick.elapsed() > Duration::from_millis(600) {
            self.native_tick = Instant::now();
            self.frame_ctx(ctx, client, canvas, true);
        }
        if !self.imports.job.is_empty()
            && !matches!(
                self.imports.result["status"].as_str(),
                Some("ready" | "failed")
            )
            && self.imports.tick.elapsed() > Duration::from_millis(500)
        {
            self.imports.tick = Instant::now();
            let path = format!(
                "/api/canvases/{canvas}/runtime/imports/{}",
                self.imports.job
            );
            self.submit_ctx(ctx, client, "import-status", move |c| {
                Ok(Payload::Json(c.request("GET", &path, None)?))
            });
        }
        std::mem::take(&mut self.operations)
    }
    pub fn private_preview(&self, kind: &str) -> (String, Value, Option<TextureHandle>) {
        let texture = if kind == "native-window" {
            self.native_texture.clone()
        } else if matches!(kind, "browser" | "preview") {
            self.browser_texture.clone()
        } else {
            None
        };
        if texture.is_some() {
            return ("이 기기의 개인 live 화면".into(), Value::Null, texture);
        }
        if kind == "terminal" && !self.terminal.id.is_empty() {
            return (self.terminal.view.text(), Value::Null, None);
        }
        if matches!(kind, "request" | "openapi") && !self.http_result.is_null() {
            return (String::new(), self.http_result.clone(), None);
        }
        (String::new(), Value::Null, None)
    }
    pub fn reset(&mut self) {
        *self = Self::default();
    }
    fn submit(
        &mut self,
        ui: &Ui,
        client: &DeviceClient,
        key: &str,
        job: impl FnOnce(DeviceClient) -> Result<Payload, DeviceError> + Send + 'static,
    ) {
        self.submit_ctx(ui.ctx(), client, key, job);
    }
    fn submit_ctx(
        &mut self,
        ctx: &egui::Context,
        client: &DeviceClient,
        key: &str,
        job: impl FnOnce(DeviceClient) -> Result<Payload, DeviceError> + Send + 'static,
    ) {
        if self.pending.contains(key) || self.pending.len() >= 6 {
            return;
        }
        self.pending.insert(key.into());
        let scope = self.scope.clone();
        let key = key.to_owned();
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        let client = client.clone();
        let cleanup_client = client.clone();
        let owner = self.owner.clone();
        let lifetime = self.lifetime.clone();
        std::thread::spawn(move || {
            let value = job(client).map_err(|e| e.to_string());
            if lifetime.load(std::sync::atomic::Ordering::Acquire) {
                if let Some((_, canvas)) = owner {
                    cleanup_created(&cleanup_client, &canvas, &key, &value);
                }
                return;
            }
            if let Err(error) = tx.send(Event { scope, key, value }) {
                if let Some((_, canvas)) = owner {
                    cleanup_created(&cleanup_client, &canvas, &error.0.key, &error.0.value);
                }
            }
            ctx.request_repaint();
        });
    }
    fn request(
        &mut self,
        ui: &Ui,
        client: &DeviceClient,
        canvas: &str,
        request_kind: (&str, &str),
        resource: String,
        body: Option<Value>,
    ) {
        let (key, method) = request_kind;
        let target = self.target.clone();
        let canvas = canvas.to_owned();
        let method = method.to_owned();
        self.submit(ui, client, key, move |client| {
            let value = if target.is_empty() {
                client.request(
                    &method,
                    &format!("/api/canvases/{canvas}/runtime/{resource}"),
                    body.as_ref(),
                )?
            } else {
                client.relay(&target, &canvas, &method, &resource, body.as_ref())?
            };
            Ok(Payload::Json(value))
        });
    }
    fn frame(&mut self, ui: &Ui, client: &DeviceClient, canvas: &str, native: bool) {
        self.frame_ctx(ui.ctx(), client, canvas, native);
    }
    fn frame_ctx(
        &mut self,
        ctx: &egui::Context,
        client: &DeviceClient,
        canvas: &str,
        native: bool,
    ) {
        let id = if native {
            self.native.clone()
        } else {
            self.browser.clone()
        };
        if id.is_empty() {
            return;
        }
        let target = self.target.clone();
        let canvas = canvas.to_owned();
        let kind = if native { "native-windows" } else { "browsers" };
        self.submit_ctx(
            ctx,
            client,
            if native {
                "native-frame"
            } else {
                "browser-frame"
            },
            move |client| {
                let path = format!("{kind}/{id}/frame");
                let (bytes, _) = if target.is_empty() {
                    client.binary(&format!("/api/canvases/{canvas}/runtime/{path}"))?
                } else {
                    client.relay_binary(&target, &canvas, &path)?
                };
                Ok(Payload::Frame(bytes))
            },
        );
    }
    fn receive(&mut self, ctx: &egui::Context) {
        while let Ok(event) = self.rx.try_recv() {
            if event.scope != self.scope {
                continue;
            }
            self.pending.remove(&event.key);
            match event.value {
                Err(error) => {
                    self.error = error;
                    if event.key.starts_with("shared-terminal-input:") {
                        self.terminal.input.clear();
                        self.error.push_str(
                            " · 대기 입력은 폐기했습니다. 출력을 확인한 뒤 다시 입력하세요.",
                        );
                    }
                    if event.key == "browser-frame" {
                        self.browser_texture = None;
                        self.browser_png = None;
                    }
                    if event.key == "native-frame" {
                        self.native_texture = None;
                        self.native_png = None;
                    }
                    if event.key == "shared-terminal-poll" {
                        self.terminal = SharedTerminal::default();
                    }
                }
                Ok(Payload::Frame(bytes)) => match texture(ctx, &bytes, &event.key) {
                    Ok(texture) => {
                        if event.key == "native-frame" {
                            self.native_texture = Some(texture);
                            self.native_png = preview_png(&bytes).ok();
                        } else {
                            self.browser_texture = Some(texture);
                            self.browser_png = preview_png(&bytes).ok();
                        }
                    }
                    Err(error) => self.error = error,
                },
                Ok(Payload::Published { asset, source }) => {
                    if let Some(url) = asset["asset"]["url"].as_str() {
                        let mut object = new_object(
                            "image",
                            "검토한 실행 화면 PNG",
                            String::new(),
                            json!({"url":url,"runtimeSnapshot":source}),
                        );
                        if source["kind"] == "browser" {
                            object.data["snapshot"] = json!({"kind":"browser","url":url,"assetId":asset["asset"]["id"],"observedAt":source["capturedAt"],"sourceRef":source["publicUrl"],"source":source["source"],"browserRevision":source["revision"],"element":source["element"]});
                        }
                        object.width = source["width"].as_f64().unwrap_or(640.).min(800.);
                        let w = source["width"].as_f64().unwrap_or(640.);
                        let h = source["height"].as_f64().unwrap_or(480.);
                        object.height = object.width * h / w.max(1.);
                        self.operations.push(Operation::Create { object });
                        if self.capture["capturedAt"] == source["capturedAt"] {
                            self.capture_bytes.clear();
                            self.capture_texture = None;
                        }
                    }
                }
                Ok(Payload::Json(value)) => {
                    if matches!(event.key.as_str(), "browser-create" | "native-create") {
                        if let Some(id) = value["session"]["id"].as_str() {
                            self.owned.insert(format!(
                                "{}/{id}",
                                if event.key == "browser-create" {
                                    "browsers"
                                } else {
                                    "native-windows"
                                }
                            ));
                        }
                    }
                    match event.key.as_str() {
                        "devices" => {
                            self.devices = value["devices"].as_array().cloned().unwrap_or_default()
                        }
                        "shared-terminal-list" => {
                            self.terminal.sessions =
                                value["sessions"].as_array().cloned().unwrap_or_default()
                        }
                        "shared-terminal-poll" => {
                            let session = &value["session"];
                            if session["id"].as_str() != Some(self.terminal.id.as_str()) {
                                continue;
                            }
                            let cols = session["cols"].as_u64().unwrap_or(100) as u16;
                            let rows = session["rows"].as_u64().unwrap_or(24) as u16;
                            if self.terminal.state["cols"] != session["cols"]
                                || self.terminal.state["rows"] != session["rows"]
                            {
                                self.terminal.cols = cols;
                                self.terminal.rows = rows;
                                self.terminal.view.resize(cols as usize, rows as usize);
                            }
                            if session["truncated"] == true {
                                self.terminal.view = Default::default();
                                self.terminal.view.resize(
                                    self.terminal.cols as usize,
                                    self.terminal.rows as usize,
                                );
                            }
                            if let Some(output) = session["output"]
                                .as_str()
                                .and_then(|v| STANDARD.decode(v).ok())
                            {
                                self.terminal.view.feed(&output);
                            }
                            self.terminal.after = session["nextOffset"]
                                .as_u64()
                                .unwrap_or(self.terminal.after);
                            self.terminal.state = session.clone();
                        }
                        "browser-list" => {
                            self.browsers =
                                value["sessions"].as_array().cloned().unwrap_or_default()
                        }
                        "native-list" => {
                            self.natives = value["sessions"].as_array().cloned().unwrap_or_default()
                        }
                        "native-register" => {
                            self.registration = value["id"].as_str().unwrap_or("").into();
                            self.register_confirm = false;
                        }
                        "native-registrations" => {
                            self.registrations = value["registrations"]
                                .as_array()
                                .cloned()
                                .unwrap_or_default()
                        }
                        "browser-close" => {
                            self.browser.clear();
                            self.browser_state = Value::Null;
                            self.browser_texture = None;
                            self.browser_png = None;
                        }
                        "native-close" => {
                            self.native.clear();
                            self.native_state = Value::Null;
                            self.native_texture = None;
                            self.native_png = None;
                        }
                        "http" => {
                            self.http_result = value["response"].clone();
                            self.http_source = value["source"].clone();
                            self.http_source["observedAt"] = json!(chrono::Utc::now().to_rfc3339());
                            self.http_share_body = self.http_result["body"]
                                .as_str()
                                .unwrap_or("")
                                .chars()
                                .take(256 * 1024)
                                .collect();
                            self.http_share_url =
                                self.http_source["publicUrl"].as_str().unwrap_or("").into();
                        }
                        "import-create" => {
                            self.imports.job = value["jobId"].as_str().unwrap_or("").into();
                            self.imports.result = Value::Null;
                            self.imports.tick = Instant::now() - Duration::from_secs(1);
                        }
                        "import-status" => self.imports.result = value.clone(),
                        "import-source" => {
                            self.imports.original = value["source"].as_str().unwrap_or("").into()
                        }
                        "import-remove" => {
                            self.imports.job.clear();
                            self.imports.result = Value::Null;
                            self.imports.original.clear();
                        }
                        "import-publish" => {
                            match serde_json::from_value::<Vec<Object>>(value["objects"].clone()) {
                                Ok(objects) => {
                                    self.operations.extend(
                                        objects
                                            .into_iter()
                                            .map(|object| Operation::Create { object }),
                                    );
                                    self.imports.published = true;
                                }
                                Err(_) => {
                                    self.error = "게시할 편집 레이어 응답을 확인하세요".into()
                                }
                            }
                        }
                        _ => {}
                    }
                    if event.key.starts_with("browser-") {
                        if let Some(pick) = value.get("pick") {
                            self.picked = pick.clone();
                        }
                        if let Some(state) = value.get("session").or_else(|| value.get("state")) {
                            self.browser_state = state.clone();
                            self.browser = state["id"].as_str().unwrap_or("").into();
                        }
                    }
                    if event.key.starts_with("native-") {
                        if let Some(state) = value.get("session").or_else(|| value.get("state")) {
                            self.native_state = state.clone();
                            self.native = state["id"].as_str().unwrap_or("").into();
                        }
                    }
                    if let Some(capture) = value.get("capture") {
                        match capture["image"]
                            .as_str()
                            .and_then(|v| STANDARD.decode(v).ok())
                        {
                            Some(bytes) => match texture(ctx, &bytes, "reviewed-png") {
                                Ok(texture) => {
                                    self.capture_texture = Some(texture);
                                    self.capture_bytes = bytes;
                                    self.capture = capture.clone();
                                    self.capture["sourceKind"] =
                                        json!(if event.key.starts_with("native-") {
                                            "native-window"
                                        } else {
                                            "browser"
                                        });
                                    let state = if event.key.starts_with("native-") {
                                        &self.native_state
                                    } else {
                                        &self.browser_state
                                    };
                                    self.capture["sourceObjectId"] = state["objectId"].clone();
                                    self.capture["publicUrl"] = state["publicUrl"].clone();
                                }
                                Err(error) => self.error = error,
                            },
                            None => {
                                self.error = "PNG 응답을 읽지 못했습니다. 다시 캡처하세요.".into()
                            }
                        }
                    }
                }
            }
        }
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        selected: Option<&Object>,
        editable: bool,
    ) -> Vec<Operation> {
        let d = client.descriptor();
        let scope = format!("{}|{}|{}|{canvas}", d.authority, d.owner_id, d.device_id);
        if self.scope != scope {
            self.reset();
            self.scope = scope;
            self.tab = match selected.map(|object| object.kind.as_str()) {
                Some("request" | "openapi") => "HTTP · OpenAPI",
                Some("native-window") => "외부 창",
                Some("terminal") => "공유 터미널",
                _ => "브라우저",
            }
            .into();
        }
        self.owner = Some((client.clone(), canvas.to_owned()));
        self.receive(ui.ctx());
        ui.horizontal_wrapped(|ui| {
            for tab in [
                "브라우저",
                "외부 창",
                "공유 터미널",
                "HTTP · OpenAPI",
                "가져오기",
            ] {
                ui.selectable_value(&mut self.tab, tab.into(), tab);
            }
        });
        ui.separator();
        if !self.error.is_empty() {
            ui.horizontal_wrapped(|ui| {
                ui.colored_label(Color32::from_rgb(180, 35, 24), &self.error);
                if ui.small_button("오류 닫기").clicked() {
                    self.error.clear();
                }
            });
        }
        if !self.pending.is_empty() {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label("기기 응답을 기다리는 중");
            });
        }
        if !matches!(self.tab.as_str(), "HTTP · OpenAPI" | "가져오기") {
            ui.horizontal_wrapped(|ui| {
                ui.label("실행 위치");
                let before = self.target.clone();
                egui::ComboBox::from_id_salt("content-target")
                    .selected_text(if self.target.is_empty() {
                        "내 기기"
                    } else {
                        &self.target
                    })
                    .show_ui(ui, |ui| {
                        ui.selectable_value(&mut self.target, String::new(), "내 기기");
                        for d in &self.devices {
                            if let Some(id) = d["id"].as_str() {
                                ui.selectable_value(
                                    &mut self.target,
                                    id.to_owned(),
                                    format!(
                                        "{} · {}",
                                        d["label"].as_str().unwrap_or("기기"),
                                        d["ownerId"].as_str().unwrap_or("")
                                    ),
                                );
                            }
                        }
                    });
                if before != self.target {
                    let target = self.target.clone();
                    let scope = self.scope.clone();
                    let tab = self.tab.clone();
                    let devices = self.devices.clone();
                    self.reset();
                    self.target = target;
                    self.scope = scope;
                    self.tab = tab;
                    self.devices = devices;
                }
                if ui.button("참여자 기기 조회").clicked() {
                    let canvas = canvas.to_owned();
                    self.submit(ui, client, "devices", move |c| {
                        Ok(Payload::Json(c.devices(&canvas)?))
                    });
                }
            });
            ui.small(if self.target.is_empty() {
                "내 기기의 개인 live 화면입니다. 공유는 소유자가 별도로 허용합니다."
            } else {
                "소유자가 공유한 live 세션만 볼 수 있습니다. 입력은 지정받은 한 사람만 가능합니다."
            });
        }
        match self.tab.as_str() {
            "브라우저" => self.browser_ui(ui, client, canvas, selected),
            "외부 창" => self.native_ui(ui, client, canvas, selected),
            "공유 터미널" => self.shared_terminal_ui(ui, client, canvas, editable),
            "가져오기" => self.import_ui(ui, client, canvas, selected, editable),
            _ => self.http_ui(ui, client, canvas, selected, editable),
        }
        if let Some(texture) = &self.capture_texture {
            ui.separator();
            ui.strong("게시 전 PNG 검토");
            show_texture(ui, texture, 320.);
            ui.collapsing("공유할 출처 표식·선택 요소 검토",|ui|{ui.monospace(serde_json::to_string_pretty(&json!({"publicUrl":self.capture["publicUrl"],"source":self.capture["source"],"element":self.capture["element"]})).unwrap_or_default());});
            ui.small("아래 동작을 누르면 현재 캔버스의 공유 첨부와 이미지 오브젝트로 게시합니다.");
            ui.horizontal(|ui|{if ui.add_enabled(editable&&!self.capture_bytes.is_empty(),egui::Button::new("검토한 PNG를 문서에 공유")).clicked(){let png=self.capture_bytes.clone();let canvas=canvas.to_owned();let source=json!({"namespace":"workanything.runtime-snapshot.v1","kind":self.capture["sourceKind"],"sourceObjectId":self.capture["sourceObjectId"],"publicUrl":self.capture["publicUrl"],"revision":self.capture["revision"],"capturedAt":self.capture["capturedAt"],"source":self.capture["source"],"element":self.capture["element"],"width":self.capture["width"],"height":self.capture["height"],"reviewed":true});self.submit(ui,client,"publish",move|c|Ok(Payload::Published{asset:c.upload_snapshot(&canvas,png)?,source}));}
if ui.button("개인 캡처 폐기").clicked(){self.capture_bytes.clear();self.capture_texture=None;self.capture=Value::Null;}});
        }
        ui.ctx().request_repaint_after(Duration::from_millis(500));
        std::mem::take(&mut self.operations)
    }
    fn import_ui(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        selected: Option<&Object>,
        editable: bool,
    ) {
        self.imports.client = Some((client.clone(), canvas.to_owned()));
        let before = json!([
            self.imports.kind,
            self.imports.source,
            self.imports.workspace,
            self.imports.browser,
            self.imports.selector,
            self.imports.width,
            self.imports.headers,
            self.imports.network
        ]);
        ui.strong("HTML · Figma를 편집 가능한 레이어로");
        ui.small("원본·경로·개인 헤더는 내 기기에만 둡니다. 미리보기 후 게시할 때 자산을 공유 저장소에 올리고 공통 변경으로 추가합니다.");
        ui.horizontal_wrapped(|ui| {
            ui.label("원본");
            for (kind, label) in [
                ("html", "HTML 원문"),
                ("url", "URL · localhost"),
                ("local", "로컬 HTML"),
                ("browser", "열린 브라우저"),
                ("figma", "Figma JSON"),
            ] {
                if ui
                    .selectable_value(&mut self.imports.kind, kind.into(), label)
                    .changed()
                {
                    self.imports.confirm = false;
                }
            }
        });
        if self.imports.kind == "local" {
            ui.horizontal(|ui| {
                ui.label("연결된 작업 공간 ID");
                ui.text_edit_singleline(&mut self.imports.workspace);
                if let Some(object) =
                    selected.filter(|o| o.kind == "terminal" || o.kind == "git" || o.kind == "code")
                {
                    if ui.small_button("선택 오브젝트 ID").clicked() {
                        self.imports.workspace = object.id.clone();
                    }
                }
            });
            ui.small(
                "기기 패널의 폴더 연결에서 승인한 작업 공간 안의 상대 HTML 파일과 자산만 읽습니다.",
            );
        }
        if self.imports.kind == "browser" {
            ui.horizontal_wrapped(|ui| {
                ui.label("내 브라우저 세션 ID");
                ui.text_edit_singleline(&mut self.imports.browser);
                if ui.small_button("현재 내 브라우저").clicked() && self.target.is_empty() {
                    self.imports.browser = self.browser.clone();
                    if let Some(selector) = self.picked["selector"].as_str() {
                        self.imports.selector = selector.into();
                    }
                }
            });
            ui.small("브라우저 탭에서 URL을 명시적으로 열어 스크립트 렌더링·로그인을 마친 뒤 선택합니다. 다른 사람의 세션은 가져오지 않습니다.");
        } else if matches!(self.imports.kind.as_str(), "html" | "figma") {
            ui.add(
                egui::TextEdit::multiline(&mut self.imports.source)
                    .desired_rows(7)
                    .desired_width(f32::INFINITY)
                    .hint_text(if self.imports.kind == "figma" {
                        "Figma REST document/nodes 또는 선택 레이어 JSON"
                    } else {
                        "<section>…</section>"
                    }),
            );
        } else {
            ui.add(
                egui::TextEdit::singleline(&mut self.imports.source)
                    .desired_width(f32::INFINITY)
                    .hint_text(if self.imports.kind == "local" {
                        "pages/index.html"
                    } else {
                        "http://localhost:3000/page"
                    }),
            );
        }
        if self.imports.kind != "figma" {
            ui.horizontal(|ui| {
                ui.label("CSS 선택 범위");
                ui.text_edit_singleline(&mut self.imports.selector);
                ui.label("측정 폭");
                ui.add(egui::DragValue::new(&mut self.imports.width).range(240..=1920));
            });
        }
        if matches!(self.imports.kind.as_str(), "url" | "html" | "browser") {
            ui.checkbox(
                &mut self.imports.network,
                "내 기기에서 URL·상대 이미지·CSS·폰트의 네트워크 요청을 허용합니다",
            );
        }
        if self.imports.kind == "url" {
            ui.label("개인 요청 헤더 JSON · 첫 HTML 요청에만 사용");
            ui.add(
                egui::TextEdit::multiline(&mut self.imports.headers)
                    .password(true)
                    .desired_rows(2)
                    .desired_width(f32::INFINITY),
            );
        }
        if before
            != json!([
                self.imports.kind,
                self.imports.source,
                self.imports.workspace,
                self.imports.browser,
                self.imports.selector,
                self.imports.width,
                self.imports.headers,
                self.imports.network
            ])
        {
            self.imports.confirm = false;
        }
        ui.checkbox(
            &mut self.imports.confirm,
            "원본·선택 범위와 내 기기에서의 읽기·격리 측정을 승인합니다",
        );
        if ui
            .add_enabled(
                self.imports.confirm && !self.pending.contains("import-create"),
                egui::Button::new("개인 미리보기 변환"),
            )
            .clicked()
        {
            match serde_json::from_str::<Value>(&self.imports.headers) {
                Ok(headers)
                    if headers
                        .as_object()
                        .is_some_and(|h| h.values().all(Value::is_string)) =>
                {
                    self.imports.cancel_job();
                    self.imports.cancelled =
                        std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                    self.imports.published = false;
                    self.imports.original.clear();
                    let cancelled = self.imports.cancelled.clone();
                    let canvas = canvas.to_owned();
                    let body = json!({"kind":self.imports.kind,"source":self.imports.source,"workspaceId":self.imports.workspace,"browserId":self.imports.browser,"selector":self.imports.selector,"width":self.imports.width,"headers":headers,"allowNetwork":self.imports.network,"confirm":true});
                    self.submit(ui, client, "import-create", move |c| {
                        let result = c.request(
                            "POST",
                            &format!("/api/canvases/{canvas}/runtime/imports"),
                            Some(&body),
                        )?;
                        if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                            if let Some(id) = result["jobId"].as_str() {
                                let _ = c.request(
                                    "DELETE",
                                    &format!("/api/canvases/{canvas}/runtime/imports/{id}"),
                                    None,
                                );
                            }
                            return Err(DeviceError::Unavailable);
                        }
                        Ok(Payload::Json(result))
                    });
                }
                _ => self.error = "헤더는 문자열 값의 JSON 오브젝트여야 합니다".into(),
            }
        }
        if self.imports.job.is_empty() {
            return;
        }
        let path = format!(
            "/api/canvases/{canvas}/runtime/imports/{}",
            self.imports.job
        );
        if !matches!(
            self.imports.result["status"].as_str(),
            Some("ready" | "failed")
        ) && self.imports.tick.elapsed() > Duration::from_millis(500)
        {
            self.imports.tick = Instant::now();
            let path = path.clone();
            self.submit(ui, client, "import-status", move |c| {
                Ok(Payload::Json(c.request("GET", &path, None)?))
            });
        }
        ui.horizontal(|ui| {
            ui.label(format!(
                "상태: {}",
                self.imports.result["status"].as_str().unwrap_or("running")
            ));
            if ui.button("취소 · 개인 데이터 폐기").clicked() {
                let path = path.clone();
                self.submit(ui, client, "import-remove", move |c| {
                    Ok(Payload::Json(c.request("DELETE", &path, None)?))
                });
            }
        });
        if self.imports.result["status"] == "failed" {
            ui.colored_label(
                Color32::from_rgb(180, 35, 24),
                self.imports.result["message"]
                    .as_str()
                    .unwrap_or("변환 실패"),
            );
            return;
        }
        if self.imports.result["status"] != "ready" {
            return;
        }
        let report = &self.imports.result["report"];
        let objects: Vec<Object> =
            serde_json::from_value(report["objects"].clone()).unwrap_or_default();
        ui.label(format!(
            "편집 레이어 {}개 · 첨부 {}개",
            objects.len(),
            self.imports.result["assets"].as_array().map_or(0, Vec::len)
        ));
        import_preview(ui, &objects);
        egui::ScrollArea::vertical()
            .id_salt("import-warnings")
            .max_height(130.)
            .show(ui, |ui| {
                for warning in report["warnings"].as_array().into_iter().flatten() {
                    ui.small(warning.as_str().unwrap_or(""));
                }
                for asset in self.imports.result["assets"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    ui.small(format!(
                        "{} · {} · {} bytes",
                        asset["name"].as_str().unwrap_or(""),
                        asset["mime"].as_str().unwrap_or(""),
                        asset["bytes"]
                    ));
                }
            });
        ui.horizontal_wrapped(|ui| {
            if ui.button("기기에 보존한 원본 보기").clicked() {
                let path = format!("{path}/source");
                self.submit(ui, client, "import-source", move |c| {
                    Ok(Payload::Json(c.request("GET", &path, None)?))
                });
            }
            ui.checkbox(
                &mut self.imports.include_original,
                "원본 HTML/JSON도 공유 첨부로 게시 · 원본에 포함된 비밀을 먼저 확인",
            );
        });
        if !self.imports.original.is_empty() {
            ui.collapsing("개인 원본 · 자동 게시하지 않음", |ui| {
                egui::ScrollArea::vertical()
                    .max_height(180.)
                    .show(ui, |ui| {
                        ui.monospace(&self.imports.original);
                    });
            });
        }
        if ui
            .add_enabled(
                editable && !self.imports.published && !self.pending.contains("import-publish"),
                egui::Button::new("검토한 레이어·자산을 캔버스에 게시"),
            )
            .clicked()
        {
            let path = format!("{path}/assets");
            let body = json!({"confirm":true,"includeOriginal":self.imports.include_original});
            self.submit(ui, client, "import-publish", move |c| {
                Ok(Payload::Json(c.request("POST", &path, Some(&body))?))
            });
        }
        if self.imports.published {
            ui.label("공통 변경으로 추가했습니다. 캔버스 undo로 되돌릴 수 있습니다.");
        }
        if !editable {
            ui.small("개인 변환은 가능하며, 공유 캔버스 게시에는 현재 편집 권한이 필요합니다.");
        }
    }
    fn shared_terminal_ui(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        editable: bool,
    ) {
        ui.strong("선택 기기의 명시 공유 PTY");
        ui.small("소유자가 허용한 출력만 읽습니다. 단일 입력 담당자와 현재 문서 쓰기 권한을 다시 검사합니다. 새 PTY 생성·폴더 연결·grant 변경은 소유자의 기기 패널에서 수행합니다.");
        if ui.button("공유 세션 조회").clicked() {
            self.request(
                ui,
                client,
                canvas,
                ("shared-terminal-list", "GET"),
                "terminals".into(),
                None,
            );
        }
        let before = self.terminal.id.clone();
        egui::ComboBox::from_id_salt("shared-pty-selection")
            .selected_text(if self.terminal.id.is_empty() {
                "PTY 선택"
            } else {
                &self.terminal.id
            })
            .show_ui(ui, |ui| {
                for session in &self.terminal.sessions {
                    if let Some(id) = session["id"].as_str() {
                        ui.selectable_value(
                            &mut self.terminal.id,
                            id.into(),
                            format!("{} · {}", id, session["ownerId"].as_str().unwrap_or("")),
                        );
                    }
                }
            });
        if before != self.terminal.id {
            self.terminal.input.clear();
            self.terminal.view = Default::default();
            self.terminal.after = 0;
            self.terminal.state = Value::Null;
            self.terminal.tick = Instant::now() - Duration::from_secs(1);
        }
        if self.terminal.id.is_empty() {
            return;
        }
        let user = &client.descriptor().owner_id;
        let owner = self.terminal.state["ownerId"].as_str().unwrap_or("");
        let controller = self.terminal.state["inputOwner"].as_str().unwrap_or("");
        let can_input = controller == user
            && (owner == user || editable)
            && self.terminal.state["status"] == "running";
        if !can_input {
            self.terminal.input.clear();
        }
        ui.label(format!(
            "소유자 {owner} · 입력 담당 {controller} · {}",
            self.terminal.state["status"].as_str().unwrap_or("조회 중")
        ));
        if self.terminal.tick.elapsed() > Duration::from_millis(250) {
            self.terminal.tick = Instant::now();
            self.request(
                ui,
                client,
                canvas,
                ("shared-terminal-poll", "GET"),
                format!(
                    "terminals/{}?after={}&observer=rust-desktop",
                    self.terminal.id, self.terminal.after
                ),
                None,
            );
        }
        ui.horizontal(|ui| {
            ui.label("열·행");
            ui.add(egui::DragValue::new(&mut self.terminal.cols).range(20..=300));
            ui.add(egui::DragValue::new(&mut self.terminal.rows).range(5..=120));
            if ui
                .add_enabled(can_input, egui::Button::new("PTY 크기 적용"))
                .clicked()
            {
                self.terminal
                    .view
                    .resize(self.terminal.cols as usize, self.terminal.rows as usize);
                self.request(
                    ui,
                    client,
                    canvas,
                    ("shared-terminal-resize", "POST"),
                    format!("terminals/{}/resize", self.terminal.id),
                    Some(json!({"cols":self.terminal.cols,"rows":self.terminal.rows})),
                );
            }
        });
        let input = self.terminal.view.show(ui, can_input);
        if !input.is_empty() {
            self.terminal
                .input
                .bind(&format!("{}:{}", self.target, self.terminal.id));
            if let Err(error) = self.terminal.input.push(&input) {
                self.error = error.into();
            }
        }
        self.drain_shared_terminal_input(ui.ctx(), client, canvas);
    }
    fn drain_shared_terminal_input(
        &mut self,
        ctx: &egui::Context,
        client: &DeviceClient,
        canvas: &str,
    ) {
        if self.terminal.id.is_empty()
            || self.terminal.state["inputOwner"] != client.descriptor().owner_id
            || self.terminal.state["status"] != "running"
        {
            self.terminal.input.clear();
            return;
        }
        let key = format!("shared-terminal-input:{}:{}", self.target, self.terminal.id);
        if self.pending.len() >= 6 || self.pending.contains(&key) {
            return;
        }
        if let Some(input) = self.terminal.input.next() {
            let target = self.target.clone();
            let canvas = canvas.to_owned();
            let suffix = format!("terminals/{}/input", self.terminal.id);
            self.submit_ctx(ctx, client, &key, move |client| {
                let body = json!({"text":input});
                let value = if target.is_empty() {
                    client.request(
                        "POST",
                        &format!("/api/canvases/{canvas}/runtime/{suffix}"),
                        Some(&body),
                    )?
                } else {
                    client.relay(&target, &canvas, "POST", &suffix, Some(&body))?
                };
                Ok(Payload::Json(value))
            });
        }
    }
    fn browser_ui(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        selected: Option<&Object>,
    ) {
        egui::ComboBox::from_label("화면 프리셋")
            .selected_text(match self.browser_preset.as_str() {
                "phone" => "휴대폰",
                "tablet" => "태블릿",
                _ => "데스크톱",
            })
            .show_ui(ui, |ui| {
                for (preset, label, width, height) in [
                    ("desktop", "데스크톱", 1280, 800),
                    ("tablet", "태블릿", 768, 1024),
                    ("phone", "휴대폰", 390, 844),
                ] {
                    if ui
                        .selectable_value(&mut self.browser_preset, preset.into(), label)
                        .changed()
                    {
                        self.width = width;
                        self.height = height;
                        self.zoom = 1.;
                    }
                }
            });
        ui.small("프리셋은 화면 치수입니다. 실제 휴대폰의 터치·하드웨어 동작과는 차이가 있습니다.");
        ui.horizontal_wrapped(|ui|{ui.label("페이지 URL");ui.add(egui::TextEdit::singleline(&mut self.url).desired_width(350.));let can_create=self.target.is_empty()&&selected.is_some_and(|o|matches!(o.kind.as_str(),"browser"|"preview"));if ui.add_enabled(can_create,egui::Button::new("개인 브라우저 시작")).clicked(){let object=selected.unwrap();self.request(ui,client,canvas,("browser-create","POST"),"browsers".into(),Some(json!({"objectId":object.id,"url":self.url,"device":self.browser_preset,"width":self.width,"height":self.height,"zoom":self.zoom})));}
if ui.button("세션 조회").clicked(){self.request(ui,client,canvas,("browser-list","GET"),"browsers".into(),None);}});
        if self.browser.is_empty() {
            ui.label("캔버스에서 브라우저 오브젝트를 선택하고 URL을 검토한 뒤 시작하세요.");
        }
        let sessions = self.browsers.clone();
        for state in sessions {
            ui.horizontal_wrapped(|ui| {
                ui.label(state["title"].as_str().unwrap_or("페이지"));
                ui.small(if state["shared"] == true {
                    "공유 live"
                } else {
                    "개인 live"
                });
                if ui.button("이 세션 열기").clicked() {
                    self.browser = state["id"].as_str().unwrap_or("").into();
                    self.browser_state = state;
                    self.browser_texture = None;
                }
            });
        }
        if self.browser.is_empty() {
            return;
        }
        let id = self.browser.clone();
        let state = self.browser_state.clone();
        let control = state["canControl"] == true;
        let manage = state["canManage"] == true;
        ui.horizontal_wrapped(|ui| {
            for (label, kind) in [
                ("뒤로", "back"),
                ("앞으로", "forward"),
                ("새로 고침", "reload"),
            ] {
                if ui.add_enabled(control, egui::Button::new(label)).clicked() {
                    self.browser_action(ui, client, canvas, json!({"type":kind}));
                }
            }
            if ui
                .add_enabled(control, egui::Button::new("입력 URL로 이동"))
                .clicked()
            {
                self.browser_action(
                    ui,
                    client,
                    canvas,
                    json!({"type":"navigate","url":self.url}),
                );
            }
            if ui
                .add_enabled(manage, egui::Button::new("세션 종료"))
                .clicked()
            {
                self.request(
                    ui,
                    client,
                    canvas,
                    ("browser-close", "DELETE"),
                    format!("browsers/{id}"),
                    None,
                );
            }
        });
        ui.horizontal_wrapped(|ui|{ui.label("너비");ui.add(egui::DragValue::new(&mut self.width).range(240..=1920));ui.label("높이");ui.add(egui::DragValue::new(&mut self.height).range(200..=1440));ui.label("확대");ui.add(egui::DragValue::new(&mut self.zoom).speed(0.05).range(0.5..=2.0));if ui.add_enabled(control,egui::Button::new("화면 크기 적용")).clicked(){self.browser_action(ui,client,canvas,json!({"type":"viewport","device":self.browser_preset,"width":self.width,"height":self.height,"zoom":self.zoom}));}});
        if let Some(tabs) = state["tabs"].as_array() {
            ui.horizontal_wrapped(|ui| {
                for tab in tabs {
                    if ui
                        .selectable_label(
                            state["activeTab"] == tab["id"],
                            tab["title"].as_str().unwrap_or("탭"),
                        )
                        .clicked()
                        && control
                    {
                        self.browser_action(
                            ui,
                            client,
                            canvas,
                            json!({"type":"tab","tabId":tab["id"]}),
                        );
                    }
                }
            });
        }
        self.sharing(ui, client, canvas, false, &state);
        self.input_controls(ui, client, canvas, false, control);
        if let Some(texture) = &self.browser_texture {
            let size = texture.size_vec2();
            let response = show_texture(ui, texture, ui.available_width().min(900.));
            if control && response.clicked() {
                if let Some(point) = response.interact_pointer_pos() {
                    let p = (point - response.rect.min) * size / response.rect.size();
                    self.browser_action(
                        ui,
                        client,
                        canvas,
                        if self.pick_mode {
                            json!({"type":"pick","x":p.x,"y":p.y})
                        } else {
                            json!({"type":"mouse","event":"click","x":p.x,"y":p.y})
                        },
                    );
                }
            }
            if control && response.hovered() {
                let delta = ui.input(|i| i.raw_scroll_delta);
                if delta != Vec2::ZERO && !self.pending.contains("browser-action") {
                    self.browser_action(
                        ui,
                        client,
                        canvas,
                        json!({"type":"scroll","deltaX":-delta.x,"deltaY":-delta.y}),
                    );
                }
            }
        } else {
            ui.label("개인 프레임을 불러오는 중");
        }
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(control, egui::Button::new("전체 PNG 준비"))
                .clicked()
            {
                self.browser_action(ui, client, canvas, json!({"type":"capture"}));
            }
            ui.add_enabled_ui(control, |ui| {
                ui.checkbox(&mut self.pick_mode, "화면에서 요소 선택");
            });
            if ui
                .add_enabled(
                    control && !self.picked.is_null(),
                    egui::Button::new("선택 요소 PNG 준비"),
                )
                .clicked()
            {
                self.browser_action(ui, client, canvas, json!({"type":"capture","element":true}));
            }
        });
        if let Some(selector) = self.picked["selector"].as_str() {
            ui.monospace(selector);
        }
        if self.browser_tick.elapsed() > Duration::from_millis(600) {
            self.browser_tick = Instant::now();
            self.frame(ui, client, canvas, false);
        }
        if state.is_null() {
            self.request(
                ui,
                client,
                canvas,
                ("browser-state", "GET"),
                format!("browsers/{id}/state"),
                None,
            );
        }
    }
    fn browser_action(&mut self, ui: &Ui, client: &DeviceClient, canvas: &str, body: Value) {
        self.request(
            ui,
            client,
            canvas,
            ("browser-action", "POST"),
            format!("browsers/{}/actions", self.browser),
            Some(body),
        );
    }
    fn native_ui(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        selected: Option<&Object>,
    ) {
        ui.small("지원 플랫폼: Linux X11. 정확히 선택한 창만 등록하며, 원래 앱은 연결 해제 후에도 유지됩니다.");
        if self.target.is_empty() {
            egui::Grid::new("exact-window-register")
                .num_columns(2)
                .show(ui, |ui| {
                    ui.label("창 ID");
                    if ui.text_edit_singleline(&mut self.window_id).changed() {
                        self.register_confirm = false;
                    }
                    ui.end_row();
                    ui.label("PID");
                    if ui.text_edit_singleline(&mut self.pid).changed() {
                        self.register_confirm = false;
                    }
                    ui.end_row();
                    ui.label("정확한 창 제목");
                    if ui.text_edit_singleline(&mut self.title).changed() {
                        self.register_confirm = false;
                    }
                    ui.end_row();
                    ui.label("연결 이름");
                    ui.text_edit_singleline(&mut self.label);
                    ui.end_row();
                });
            ui.checkbox(
                &mut self.register_confirm,
                "이 창 ID·PID·제목을 내 기기에서 직접 확인했습니다",
            );
            if ui
                .add_enabled(self.register_confirm, egui::Button::new("정확한 창 등록"))
                .clicked()
            {
                match(self.window_id.parse::<u32>(),self.pid.parse::<u32>()){(Ok(window),Ok(pid))=>self.request(ui,client,canvas,("native-register","POST"),"native-windows/registrations".into(),Some(json!({"windowId":window,"pid":pid,"title":self.title,"label":if self.label.is_empty(){&self.title}else{&self.label},"confirmation":"register-exact-window"}))),_=>self.error="창 ID와 PID에 양의 정수를 입력하세요.".into()}
            }
            ui.horizontal_wrapped(|ui|{if ui.button("내 등록 목록").clicked(){self.request(ui,client,canvas,("native-registrations","GET"),"native-windows/registrations".into(),None);}egui::ComboBox::from_id_salt("exact-window-choice").selected_text(if self.registration.is_empty(){"등록한 창 선택"}else{&self.registration}).show_ui(ui,|ui|{for r in &self.registrations{if let Some(id)=r["id"].as_str(){ui.selectable_value(&mut self.registration,id.to_owned(),r["label"].as_str().unwrap_or("창"));}}});if ui.add_enabled(!self.registration.is_empty()&&selected.is_some_and(|o|o.kind=="native-window"),egui::Button::new("선택 오브젝트에 개인 연결")).clicked(){self.request(ui,client,canvas,("native-create","POST"),"native-windows".into(),Some(json!({"objectId":selected.unwrap().id,"registrationId":self.registration})));}});
        }
        if ui.button("창 세션 조회").clicked() {
            self.request(
                ui,
                client,
                canvas,
                ("native-list", "GET"),
                "native-windows".into(),
                None,
            );
        }
        for state in self.natives.clone() {
            if ui
                .button(format!("열기: {}", state["label"].as_str().unwrap_or("창")))
                .clicked()
            {
                self.native = state["id"].as_str().unwrap_or("").into();
                self.native_state = state;
                self.native_texture = None;
            }
        }
        if self.native.is_empty() {
            return;
        }
        let state = self.native_state.clone();
        let control = state["canControl"] == true;
        self.sharing(ui, client, canvas, true, &state);
        self.input_controls(ui, client, canvas, true, control);
        if let Some(texture) = &self.native_texture {
            let size = texture.size_vec2();
            let response = show_texture(ui, texture, ui.available_width().min(900.));
            if control && response.clicked() {
                if let Some(point) = response.interact_pointer_pos() {
                    let p = (point - response.rect.min) * size / response.rect.size();
                    self.native_action(ui, client, canvas, json!({"type":"click","x":p.x,"y":p.y}));
                }
            }
        }
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(control, egui::Button::new("창 PNG 준비"))
                .clicked()
            {
                self.native_action(ui, client, canvas, json!({"type":"snapshot"}));
            }
            if ui
                .add_enabled(
                    state["canManage"] == true,
                    egui::Button::new("창 연결 해제"),
                )
                .clicked()
            {
                self.request(
                    ui,
                    client,
                    canvas,
                    ("native-close", "DELETE"),
                    format!("native-windows/{}", self.native),
                    None,
                );
            }
        });
        if self.native_tick.elapsed() > Duration::from_millis(600) {
            self.native_tick = Instant::now();
            self.frame(ui, client, canvas, true);
        }
        if state.is_null() {
            self.request(
                ui,
                client,
                canvas,
                ("native-state", "GET"),
                format!("native-windows/{}/state", self.native),
                None,
            );
        }
    }
    fn native_action(&mut self, ui: &Ui, client: &DeviceClient, canvas: &str, body: Value) {
        self.request(
            ui,
            client,
            canvas,
            ("native-action", "POST"),
            format!("native-windows/{}/actions", self.native),
            Some(body),
        );
    }
    fn sharing(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        native: bool,
        state: &Value,
    ) {
        ui.horizontal_wrapped(|ui| {
            ui.label(if state["shared"] == true {
                "공유 live"
            } else {
                "개인 live"
            });
            if ui
                .add_enabled(
                    state["canManage"] == true,
                    egui::Button::new(if state["shared"] == true {
                        "공유 회수"
                    } else {
                        "live 관찰 허용"
                    }),
                )
                .clicked()
            {
                let body = json!({"type":"share","shared":state["shared"]!=true});
                if native {
                    self.native_action(ui, client, canvas, body);
                } else {
                    self.browser_action(ui, client, canvas, body);
                }
            }
            ui.label("입력 담당 사용자 ID");
            ui.add(egui::TextEdit::singleline(&mut self.controller).desired_width(210.));
            if ui
                .add_enabled(
                    state["canManage"] == true && !self.controller.is_empty(),
                    egui::Button::new("입력 제어 전달"),
                )
                .clicked()
            {
                let body = json!({"type":"control","userId":self.controller});
                if native {
                    self.native_action(ui, client, canvas, body);
                } else {
                    self.browser_action(ui, client, canvas, body);
                }
            }
        });
    }
    fn input_controls(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        native: bool,
        control: bool,
    ) {
        ui.horizontal_wrapped(|ui| {
            ui.label("보낼 텍스트");
            ui.add(egui::TextEdit::singleline(&mut self.input).desired_width(300.));
            if ui
                .add_enabled(
                    control && !self.input.is_empty(),
                    egui::Button::new("텍스트 입력"),
                )
                .clicked()
            {
                let body = json!({"type":"text","text":self.input});
                if native {
                    self.native_action(ui, client, canvas, body);
                } else {
                    self.browser_action(ui, client, canvas, body);
                }
            }
            for (label, key, native_key) in [
                ("Enter", "Enter", "Return"),
                ("Tab", "Tab", "Tab"),
                ("지우기", "Backspace", "BackSpace"),
                ("Escape", "Escape", "Escape"),
            ] {
                if ui.add_enabled(control, egui::Button::new(label)).clicked() {
                    let body = json!({"type":"key","key":if native{native_key}else{key}});
                    if native {
                        self.native_action(ui, client, canvas, body);
                    } else {
                        self.browser_action(ui, client, canvas, body);
                    }
                }
            }
        });
    }
    fn http_ui(
        &mut self,
        ui: &mut Ui,
        client: &DeviceClient,
        canvas: &str,
        selected: Option<&Object>,
        editable: bool,
    ) {
        ui.label("요청 위치: 내 기기 · 헤더와 live 결과는 개인 메모리에만 보관합니다.");
        if let Some(object) = selected.filter(|object| object.kind == "request") {
            ui.label(format!("선택한 요청: {}", object.title));
            if ui
                .add_enabled(
                    !self.pending.contains("http"),
                    egui::Button::new("공유 템플릿을 개인 요청으로 불러오기"),
                )
                .clicked()
            {
                match crate::request_panel::template(object) {
                    Ok((method, url)) => self.load_http_template(method, url),
                    Err(error) => self.error = error,
                }
            }
            ui.small("불러오면 이전 개인 헤더·본문과 실행 승인이 초기화됩니다. URL의 변수를 채운 뒤 요청하세요.");
        }
        if let Some(object) = selected.filter(|o| o.kind == "openapi") {
            if let Ok(spec) = serde_json::from_str::<Value>(&object.text) {
                egui::CollapsingHeader::new("선택 OpenAPI의 작업").show(ui, |ui| {
                    if let Some(paths) = spec["paths"].as_object() {
                        for (path, operations) in paths {
                            if let Some(operations) = operations.as_object() {
                                for (method, _) in operations.iter().filter(|(m, _)| {
                                    matches!(
                                        m.as_str(),
                                        "get"
                                            | "head"
                                            | "post"
                                            | "put"
                                            | "patch"
                                            | "delete"
                                            | "options"
                                    )
                                }) {
                                    if ui
                                        .button(format!("{} {path}", method.to_uppercase()))
                                        .clicked()
                                    {
                                        let base = spec["servers"][0]["url"]
                                            .as_str()
                                            .unwrap_or("")
                                            .trim_end_matches('/');
                                        self.load_http_template(
                                            method.to_uppercase(),
                                            format!("{base}{path}"),
                                        );
                                    }
                                }
                            }
                        }
                    }
                });
            }
        }
        ui.horizontal_wrapped(|ui| {
            egui::ComboBox::from_id_salt("private-http-method")
                .selected_text(&self.method)
                .show_ui(ui, |ui| {
                    for method in crate::request_panel::METHODS {
                        if ui
                            .selectable_value(&mut self.method, method.into(), method)
                            .changed()
                        {
                            self.confirm_write = false;
                        }
                    }
                });
            if ui
                .add(
                    egui::TextEdit::singleline(&mut self.http_url)
                        .hint_text("https:// 또는 http://localhost")
                        .desired_width(400.),
                )
                .changed()
            {
                self.confirm_write = false;
            }
        });
        ui.label("개인 헤더 JSON");
        ui.checkbox(&mut self.show_headers, "헤더 원문 표시");
        if ui
            .add(
                egui::TextEdit::multiline(&mut self.headers)
                    .password(!self.show_headers)
                    .desired_rows(3)
                    .desired_width(f32::INFINITY),
            )
            .changed()
        {
            self.confirm_write = false;
        }
        ui.label("요청 본문");
        if ui
            .add(
                egui::TextEdit::multiline(&mut self.body)
                    .desired_rows(4)
                    .desired_width(f32::INFINITY),
            )
            .changed()
        {
            self.confirm_write = false;
        }
        let write = !matches!(self.method.as_str(), "GET" | "HEAD" | "OPTIONS");
        if write {
            ui.checkbox(
                &mut self.confirm_write,
                "이 주소·메서드·본문의 외부 상태 변경을 검토하고 승인합니다",
            );
        }
        if ui
            .add_enabled(
                !self.pending.contains("http")
                    && !self.http_url.is_empty()
                    && !self.http_url.contains(['{', '}'])
                    && (!write || self.confirm_write),
                egui::Button::new("내 기기에서 명시 요청"),
            )
            .clicked()
        {
            match serde_json::from_str::<Value>(&self.headers) {
                Ok(headers)
                    if headers
                        .as_object()
                        .is_some_and(|h| h.values().all(Value::is_string)) =>
                {
                    let canvas = canvas.to_owned();
                    let source = json!({"method":self.method,"reviewed":true,"objectId":selected.map(|object|&object.id),"publicUrl":crate::request_panel::public_url(&self.http_url)});
                    let body = json!({"url":self.http_url,"method":self.method,"headers":headers,"body":if self.body.is_empty(){Value::Null}else{json!(self.body)},"confirmWrite":self.confirm_write});
                    self.http_result = Value::Null;
                    self.http_share_body.clear();
                    self.http_share_url.clear();
                    self.submit(ui, client, "http", move |c| {
                        Ok(Payload::Json(json!({"source":source,"response":c.request(
                            "POST",
                            &format!("/api/canvases/{canvas}/runtime/http"),
                            Some(&body),
                        )?})))
                    });
                }
                _ => self.error = "헤더는 문자열 값으로 구성한 JSON 오브젝트를 입력하세요.".into(),
            }
        }
        if !self.http_result.is_null() {
            ui.separator();
            ui.strong("개인 응답");
            egui::ScrollArea::vertical()
                .id_salt("private-http-result")
                .max_height(280.)
                .show(ui, |ui| {
                    ui.monospace(
                        serde_json::to_string_pretty(&self.http_result)
                            .unwrap_or_default()
                            .chars()
                            .take(20000)
                            .collect::<String>(),
                    );
                });
            if self.http_result["binary"] == true {
                ui.label("바이너리 응답은 텍스트 스냅샷으로 공유하지 않습니다.");
            } else {
                ui.label("공유할 URL·본문을 검토하고 비밀정보를 제거하세요. 요청 헤더는 공유하지 않습니다.");
                ui.label("공유 스냅샷 URL");
                ui.add(
                    egui::TextEdit::singleline(&mut self.http_share_url)
                        .id_salt("http-share-url")
                        .desired_width(f32::INFINITY),
                );
                ui.label("공유 스냅샷 본문 · 최대 256KiB");
                ui.add(
                    egui::TextEdit::multiline(&mut self.http_share_body)
                        .id_salt("http-share-body")
                        .desired_rows(5)
                        .desired_width(f32::INFINITY),
                );
                if ui
                    .add_enabled(
                        editable && self.http_share_body.len() <= 256 * 1024,
                        egui::Button::new("검토한 응답을 문서에 공유"),
                    )
                    .clicked()
                {
                    if let Some(object) = selected.filter(|object| object.kind == "request") {
                        match crate::request_panel::snapshot_operation(
                            object,
                            &self.http_result,
                            &self.http_source,
                            &self.http_share_body,
                            &self.http_share_url,
                        ) {
                            Ok(operation) => self.operations.push(operation),
                            Err(error) => self.error = error,
                        }
                    } else {
                        self.operations.push(Operation::Create{object:new_object("json","검토한 HTTP 응답",self.http_share_body.clone(),json!({"httpSnapshot":{"namespace":"workanything.http-snapshot.v1","method":self.http_source["method"],"publicUrl":self.http_share_url,"status":self.http_result["status"],"reviewed":true}}))});
                    }
                }
            }
        }
    }
    fn load_http_template(&mut self, method: String, url: String) {
        self.method = method;
        self.http_url = url;
        self.headers = "{}".into();
        self.body.clear();
        self.confirm_write = false;
        self.http_result = Value::Null;
        self.http_source = Value::Null;
        self.http_share_body.clear();
        self.http_share_url.clear();
    }
}
fn new_object(kind: &str, title: &str, text: String, data: Value) -> Object {
    Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: kind.into(),
        title: title.into(),
        x: 80.,
        y: 80.,
        width: 600.,
        height: 360.,
        z: 0.,
        color: "#ffffff".into(),
        parent_id: None,
        text,
        data,
        content_version: 1,
    }
}
fn import_preview(ui: &mut Ui, objects: &[Object]) {
    if objects.is_empty() {
        return;
    }
    let minx = objects.iter().map(|o| o.x).fold(f64::INFINITY, f64::min);
    let miny = objects.iter().map(|o| o.y).fold(f64::INFINITY, f64::min);
    let maxx = objects
        .iter()
        .map(|o| o.x + o.width)
        .fold(f64::NEG_INFINITY, f64::max);
    let maxy = objects
        .iter()
        .map(|o| o.y + o.height)
        .fold(f64::NEG_INFINITY, f64::max);
    let width = ui.available_width().clamp(80., 580.);
    let scale = (width / (maxx - minx).max(1.) as f32).min(260. / (maxy - miny).max(1.) as f32);
    let (rect, _) = ui.allocate_exact_size(
        Vec2::new(width, ((maxy - miny) as f32 * scale).clamp(40., 260.)),
        egui::Sense::hover(),
    );
    ui.painter().rect_filled(rect, 4., Color32::from_gray(245));
    for object in objects.iter().filter(|o| o.kind != "font") {
        let p = rect.min
            + Vec2::new(
                (object.x - minx) as f32 * scale,
                (object.y - miny) as f32 * scale,
            );
        let r = egui::Rect::from_min_size(
            p,
            Vec2::new(object.width as f32 * scale, object.height as f32 * scale),
        );
        ui.painter().rect_stroke(
            r,
            0.,
            egui::Stroke::new(0.6, Color32::from_rgb(111, 128, 151)),
            egui::StrokeKind::Inside,
        );
        if !object.text.is_empty() {
            ui.painter().text(
                p,
                egui::Align2::LEFT_TOP,
                object.text.chars().take(80).collect::<String>(),
                egui::FontId::proportional((14. * scale).clamp(6., 18.)),
                Color32::from_gray(40),
            );
        }
    }
}
impl Drop for RuntimeContent {
    fn drop(&mut self) {
        self.lifetime
            .store(true, std::sync::atomic::Ordering::Release);
        if let Some((client, canvas)) = self.owner.clone() {
            let owned = std::mem::take(&mut self.owned);
            std::thread::spawn(move || {
                for suffix in owned {
                    let _ = client.request(
                        "DELETE",
                        &format!("/api/canvases/{canvas}/runtime/{suffix}"),
                        None,
                    );
                }
            });
        }
    }
}
fn cleanup_created(
    client: &DeviceClient,
    canvas: &str,
    key: &str,
    result: &Result<Payload, String>,
) {
    let Ok(Payload::Json(value)) = result else {
        return;
    };
    let suffix = match key {
        "browser-create" => value["session"]["id"]
            .as_str()
            .map(|id| format!("browsers/{id}")),
        "native-create" => value["session"]["id"]
            .as_str()
            .map(|id| format!("native-windows/{id}")),
        "import-create" => value["jobId"].as_str().map(|id| format!("imports/{id}")),
        _ => None,
    };
    if let Some(suffix) = suffix {
        let _ = client.request(
            "DELETE",
            &format!("/api/canvases/{canvas}/runtime/{suffix}"),
            None,
        );
    }
}
fn texture(ctx: &egui::Context, bytes: &[u8], name: &str) -> Result<TextureHandle, String> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "화면 이미지 형식을 읽을 수 없습니다.".to_owned())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "화면 이미지를 읽을 수 없습니다. 프레임을 다시 조회하세요.".to_owned())?
        .to_rgba8();
    if image.width() > 4096 || image.height() > 4096 {
        return Err("화면 크기 제한을 초과했습니다.".into());
    }
    let size = [image.width() as usize, image.height() as usize];
    Ok(ctx.load_texture(
        name,
        egui::ColorImage::from_rgba_unmultiplied(size, &image),
        egui::TextureOptions::LINEAR,
    ))
}
fn preview_png(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "개인frame형식오류")?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let mut image = reader.decode().map_err(|_| "개인frame읽기실패")?;
    if image.width() > 1024 || image.height() > 1024 {
        image = image.thumbnail(1024, 1024);
    }
    let mut png = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|_| "개인framePNG오류")?;
    Ok(png.into_inner())
}
fn show_texture(ui: &mut Ui, texture: &TextureHandle, max_width: f32) -> egui::Response {
    let actual = texture.size_vec2();
    let width = actual.x.min(max_width).max(1.);
    let size = actual * (width / actual.x.max(1.));
    ui.add(egui::Image::new((texture.id(), size)).sense(egui::Sense::click()))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loading_http_template_resets_private_secrets_and_never_submits() {
        let mut runtime = RuntimeContent::default();
        runtime.headers = r#"{"Authorization":"private"}"#.into();
        runtime.body = "private body".into();
        runtime.confirm_write = true;
        runtime.http_result = json!({"status":200,"body":"old"});
        runtime.load_http_template("POST".into(), "http://localhost/new".into());
        assert_eq!(runtime.method, "POST");
        assert_eq!(runtime.http_url, "http://localhost/new");
        assert_eq!(runtime.headers, "{}");
        assert!(runtime.body.is_empty());
        assert!(!runtime.confirm_write);
        assert!(runtime.http_result.is_null());
        assert!(runtime.pending.is_empty());
        assert!(runtime.operations.is_empty());
    }
    #[test]
    fn independent_object_channels_keep_request_headers_and_late_http_results_private() {
        let mut a = RuntimeContent::default();
        let mut b = RuntimeContent::default();
        a.scope = "same-device-canvas".into();
        b.scope = a.scope.clone();
        a.http_url = "http://localhost/a".into();
        a.headers = r#"{"Authorization":"private-a"}"#.into();
        b.http_url = "http://localhost/b".into();
        b.headers = r#"{"Authorization":"private-b"}"#.into();
        a.tx.send(Event {
            scope: a.scope.clone(),
            key: "http".into(),
            value: Ok(Payload::Json(
                json!({"response":{"body":"a-only"},"source":{}}),
            )),
        })
        .unwrap();
        b.receive(&egui::Context::default());
        assert!(b.http_result.is_null());
        a.receive(&egui::Context::default());
        assert_eq!(a.http_result["body"], "a-only");
        assert!(b.http_result.is_null());
        assert!(b.headers.contains("private-b"));
        assert!(!b.headers.contains("private-a"));
        assert_eq!(a.private_preview("request").1["body"], "a-only");
        let cancelled = a.lifetime.clone();
        let tx = a.tx.clone();
        drop(a);
        assert!(cancelled.load(std::sync::atomic::Ordering::Acquire));
        assert!(tx
            .send(Event {
                scope: String::new(),
                key: "http".into(),
                value: Ok(Payload::Json(json!({})))
            })
            .is_err());
        assert_eq!(b.http_url, "http://localhost/b");
    }
}
