//! Device-private UI state. None of these values enter document persistence.
use crate::{
    content,
    jobs::{Jobs, ResultEvent},
    terminal_view::TerminalView,
};
use egui::{Color32, Ui};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    ops::{Deref, DerefMut},
    path::Path,
    time::{Duration, Instant},
};
use wa_client::DocumentSession;
use wa_core::{Object, Operation};
use wa_device::{DeviceConfig, DeviceService};

#[derive(Default)]
pub struct DevicePanel {
    pub open: bool,
    service: Option<DeviceService>,
    start_generation: String,
    canvas: String,
    workspace_root: String,
    binding: ObjectBinding,
    bindings: HashMap<String, ObjectBinding>,
    visible: HashSet<String>,
    focused: String,
}
/// A private projection for the canvas. It is never a document operation or saved preference.
#[derive(Clone)]
pub struct PrivatePreview {
    pub kind: String,
    pub status: String,
    pub text: String,
    pub result: Value,
    pub texture: Option<egui::TextureHandle>,
    pub svg: Option<String>,
    pub png: Option<Vec<u8>>,
}
/// Selecting thousands of cards must not allocate an ANSI grid for every dormant binding.
#[derive(Default)]
pub(crate) struct BoundTerminal(Option<TerminalView>);
impl BoundTerminal {
    pub fn snapshot_svg(&self) -> Option<String> {
        self.0.as_ref().map(TerminalView::snapshot_svg)
    }
    pub fn dimensions(&self) -> (usize, usize) {
        self.0
            .as_ref()
            .map(TerminalView::dimensions)
            .unwrap_or((100, 24))
    }
    pub fn text(&self) -> String {
        self.0.as_ref().map(TerminalView::text).unwrap_or_default()
    }
    pub fn resize(&mut self, cols: usize, rows: usize) {
        self.0
            .get_or_insert_with(TerminalView::default)
            .resize(cols, rows);
    }
    pub fn feed(&mut self, bytes: &[u8]) {
        self.0.get_or_insert_with(TerminalView::default).feed(bytes);
    }
    pub fn show(&mut self, ui: &mut Ui, active: bool) -> String {
        self.0
            .get_or_insert_with(TerminalView::default)
            .show(ui, active)
    }
}
pub struct ObjectBinding {
    terminal_input: crate::terminal_input::TerminalInput,
    runtime: crate::runtime_content::RuntimeContent,
    object_id: String,
    kind: String,
    token: String,
    pending: HashSet<String>,
    workspace_linked: bool,
    workspace_path: String,
    workspace_id: String,
    tab: String,
    error: String,
    engine: String,
    host: String,
    port: u16,
    database: String,
    username: String,
    password: String,
    dsn: String,
    tls: String,
    ca: String,
    sqlite: String,
    connection: String,
    connections: Vec<Value>,
    catalog: Value,
    schema: String,
    table: String,
    sort: String,
    descending: bool,
    filter_column: String,
    filter_value: String,
    offset: u32,
    sql: String,
    result: Value,
    db_job: String,
    last_poll: Instant,
    db_poll_pending: bool,
    terminal_poll_pending: bool,
    terminal_id: String,
    terminal: BoundTerminal,
    terminal_offset: u64,
    terminal_cols: u16,
    terminal_rows: u16,
    terminal_owner: String,
    terminal_input_owner: String,
    shell: String,
    private_result: Value,
    code_preview: Value,
    code_runs: HashSet<String>,
    language: String,
    share_user: String,
}
impl Deref for DevicePanel {
    type Target = ObjectBinding;
    fn deref(&self) -> &Self::Target {
        &self.binding
    }
}
impl DerefMut for DevicePanel {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.binding
    }
}
impl Default for ObjectBinding {
    fn default() -> Self {
        let token = uuid::Uuid::new_v4().to_string();
        Self {
            terminal_input: Default::default(),
            runtime: Default::default(),
            object_id: String::new(),
            kind: String::new(),
            workspace_id: format!("object-{token}"),
            token,
            pending: HashSet::new(),
            workspace_linked: false,
            workspace_path: String::new(),
            tab: "연결".into(),
            error: String::new(),
            engine: "postgres".into(),
            host: "localhost".into(),
            port: 5432,
            database: String::new(),
            username: String::new(),
            password: String::new(),
            dsn: String::new(),
            tls: "verifyFull".into(),
            ca: String::new(),
            sqlite: String::new(),
            connection: String::new(),
            connections: Vec::new(),
            catalog: Value::Null,
            schema: String::new(),
            table: String::new(),
            sort: String::new(),
            descending: false,
            filter_column: String::new(),
            filter_value: String::new(),
            offset: 0,
            sql: "SELECT 1 AS result".into(),
            result: Value::Null,
            db_job: String::new(),
            last_poll: Instant::now(),
            db_poll_pending: false,
            terminal_poll_pending: false,
            terminal_id: String::new(),
            terminal: Default::default(),
            terminal_offset: 0,
            terminal_cols: 100,
            terminal_rows: 24,
            terminal_owner: String::new(),
            terminal_input_owner: String::new(),
            shell: "bash".into(),
            private_result: Value::Null,
            code_preview: Value::Null,
            code_runs: HashSet::new(),
            language: "python".into(),
            share_user: String::new(),
        }
    }
}
impl DevicePanel {
    pub fn binding_token(&self, id: &str) -> Option<&str> {
        if self.binding.object_id == id {
            Some(&self.binding.token)
        } else {
            self.bindings.get(id).map(|b| b.token.as_str())
        }
    }
    pub fn set_external_preview(&mut self, id: &str, token: &str, result: Value) -> bool {
        let binding = if self.binding.object_id == id {
            Some(&mut self.binding)
        } else {
            self.bindings.get_mut(id)
        };
        let Some(binding) = binding.filter(|b| b.token == token) else {
            return false;
        };
        if serde_json::to_vec(&result).map_or(true, |bytes| bytes.len() > 2 * 1024 * 1024) {
            return false;
        }
        binding.private_result = result;
        true
    }
    pub fn set_visible(&mut self, ids: &HashSet<String>) {
        self.visible.clone_from(ids);
    }
    /// Selects only private state. Opening a document or selecting an object never starts execution.
    pub fn sync_objects(&mut self, objects: &[Object], selected: Option<&Object>) {
        let ids: HashSet<_> = objects.iter().map(|o| o.id.as_str()).collect();
        let kinds: HashMap<_, _> = objects
            .iter()
            .map(|o| (o.id.as_str(), o.kind.as_str()))
            .collect();
        if !self.binding.object_id.is_empty()
            && kinds
                .get(self.binding.object_id.as_str())
                .is_none_or(|kind| *kind != self.binding.kind)
        {
            let old = std::mem::take(&mut self.binding);
            self.release(old);
        }
        let removed: Vec<_> = self
            .bindings
            .keys()
            .filter(|id| {
                kinds
                    .get(id.as_str())
                    .is_none_or(|kind| *kind != self.bindings[*id].kind)
            })
            .cloned()
            .collect();
        for id in removed {
            if let Some(binding) = self.bindings.remove(&id) {
                self.release(binding);
            }
        }
        let selected = selected.filter(|o| ids.contains(o.id.as_str()));
        let id = selected.map(|o| o.id.as_str()).unwrap_or("");
        self.focused = id.to_owned();
        if self.binding.object_id != id {
            let old = std::mem::take(&mut self.binding);
            if !old.object_id.is_empty() {
                self.bindings.insert(old.object_id.clone(), old);
            }
            let existing = self.bindings.remove(id);
            let fresh = existing.is_none();
            self.binding = existing.unwrap_or_default();
            if let Some(object) = selected {
                self.binding.object_id = object.id.clone();
                self.binding.kind = object.kind.clone();
                if fresh {
                    self.binding.workspace_path = self.workspace_root.clone();
                    self.binding.tab = tab_for(&object.kind).into();
                }
            }
        }
    }
    pub fn open_object(&mut self, id: &str, kind: &str) {
        self.open = true;
        if self.binding.object_id == id {
            self.binding.tab = tab_for(kind).into();
        }
    }
    pub fn private_previews(&self) -> HashMap<String, PrivatePreview> {
        self.bindings
            .values()
            .chain(std::iter::once(&self.binding))
            .filter_map(|b| {
                if b.object_id.is_empty() {
                    return None;
                }
                let (status, text, result) = if b.kind == "terminal" {
                    (
                        if b.terminal_id.is_empty() {
                            "종료"
                        } else {
                            "실행 중"
                        },
                        b.terminal.text(),
                        Value::Null,
                    )
                } else if b.kind == "database" {
                    (
                        if !b.db_job.is_empty() {
                            "조회 중"
                        } else if b.connection.is_empty() {
                            "연결 안 됨"
                        } else {
                            "연결됨"
                        },
                        String::new(),
                        b.result.clone(),
                    )
                } else {
                    (
                        if b.code_preview.is_object() {
                            "검토·개인 실행"
                        } else {
                            "개인 조회"
                        },
                        b.private_result["text"]
                            .as_str()
                            .or_else(|| b.private_result["output"].as_str())
                            .or_else(|| b.private_result["run"]["stdout"].as_str())
                            .unwrap_or("")
                            .to_owned(),
                        b.private_result.clone(),
                    )
                };
                let runtime = b.runtime.private_preview(&b.kind);
                let (svg, png) = if b.kind == "terminal" {
                    (
                        b.terminal
                            .snapshot_svg()
                            .or_else(|| b.runtime.private_pixels(&b.kind).0),
                        None,
                    )
                } else {
                    b.runtime.private_pixels(&b.kind)
                };
                let (text, result, texture) = if text.trim().is_empty() && result.is_null() {
                    (runtime.0, runtime.1, runtime.2)
                } else {
                    (text, result, None)
                };
                if text.trim().is_empty() && result.is_null() && texture.is_none() {
                    return None;
                }
                Some((
                    b.object_id.clone(),
                    PrivatePreview {
                        kind: b.kind.clone(),
                        status: status.into(),
                        text: text.chars().take(32768).collect(),
                        result,
                        texture,
                        svg,
                        png,
                    },
                ))
            })
            .collect()
    }
    fn release(&self, binding: ObjectBinding) {
        let Some(client) = self.client() else {
            return;
        };
        let mut calls = Vec::new();
        if !binding.terminal_id.is_empty() {
            calls.push((
                "DELETE",
                self.path(&format!("terminals/{}", binding.terminal_id)),
            ));
        }
        for id in binding
            .connections
            .iter()
            .filter_map(|v| v["connectionId"].as_str())
            .chain((!binding.connection.is_empty()).then_some(binding.connection.as_str()))
        {
            calls.push(("DELETE", self.path(&format!("connections/{id}"))));
        }
        if !binding.db_job.is_empty() {
            calls.push(("DELETE", self.path(&format!("db-jobs/{}", binding.db_job))));
        }
        for id in &binding.code_runs {
            calls.push(("DELETE", self.path(&format!("code/{id}"))));
        }
        if binding.workspace_linked
            && self.binding.workspace_id != binding.workspace_id
            && !self
                .bindings
                .values()
                .any(|b| b.workspace_id == binding.workspace_id && b.workspace_linked)
        {
            calls.push((
                "DELETE",
                self.path(&format!("workspaces/{}", binding.workspace_id)),
            ));
        }
        if calls.is_empty() {
            return;
        }
        std::thread::spawn(move || {
            for (method, path) in calls {
                let _ = client.request(method, &path, Some(&json!({})));
            }
        });
    }
    fn discard_response(&self, key: &str, value: &Value) {
        let target = match key {
            "workspace" => value["workspaceId"]
                .as_str()
                .filter(|id| {
                    self.binding.workspace_id != *id
                        && !self.bindings.values().any(|b| b.workspace_id == *id)
                })
                .map(|id| ("DELETE", format!("workspaces/{id}"))),
            "connect" => value["connectionId"]
                .as_str()
                .map(|id| ("DELETE", format!("connections/{id}"))),
            "terminal-create" => value["session"]["id"]
                .as_str()
                .map(|id| ("DELETE", format!("terminals/{id}"))),
            "query" => value["jobId"]
                .as_str()
                .map(|id| ("DELETE", format!("db-jobs/{id}"))),
            "code-preview" => value["run"]["id"]
                .as_str()
                .map(|id| ("DELETE", format!("code/{id}"))),
            _ => None,
        };
        if let (Some(client), Some((method, suffix))) = (self.client(), target) {
            let path = self.path(&suffix);
            std::thread::spawn(move || {
                let _ = client.request(method, &path, Some(&json!({})));
            });
        }
    }
    pub fn workspace_id(&self) -> &str {
        &self.workspace_id
    }
    pub fn client(&self) -> Option<wa_device::DeviceClient> {
        self.service.as_ref().map(DeviceService::client)
    }
    pub fn disconnect(&mut self) {
        if let Some(mut service) = self.service.take() {
            service.shutdown();
        }
        let root = self.workspace_root.clone();
        let open = self.open;
        *self = Self::default();
        self.workspace_root = root;
        self.open = open;
    }
    pub fn started(
        &mut self,
        generation: &str,
        api: &wa_client::ApiClient,
        result: Result<DeviceService, String>,
    ) {
        if generation.is_empty() || generation != self.start_generation {
            if let Ok(mut service) = result {
                service.shutdown();
            }
            return;
        }
        self.start_generation.clear();
        match result {
            Ok(mut service) => {
                let descriptor = service.descriptor();
                if descriptor.authority != api.endpoint().trim_end_matches('/')
                    || api
                        .auth()
                        .is_none_or(|auth| auth.user.id != descriptor.owner_id)
                {
                    service.shutdown();
                    return;
                }
                if let Some(mut previous) = self.service.take() {
                    previous.shutdown();
                }
                self.service = Some(service);
                self.error.clear();
            }
            Err(e) => self.error = e,
        }
    }
    fn path(&self, suffix: &str) -> String {
        format!("/api/canvases/{}/runtime/{suffix}", self.canvas)
    }
    fn request(
        &mut self,
        ctx: &egui::Context,
        jobs: &mut Jobs,
        key: &str,
        method: &str,
        path: String,
        body: Option<Value>,
    ) {
        if let Some(service) = &self.service {
            let client = service.client();
            if !self.binding.pending.insert(key.to_owned()) {
                return;
            }
            let key = format!("device:{}:{}:{key}", self.canvas, self.binding.token);
            let method = method.to_owned();
            jobs.spawn(ctx, move || ResultEvent::Json {
                key,
                result: client
                    .request(&method, &path, body.as_ref())
                    .map_err(|e| e.to_string()),
            });
        }
    }
    pub fn received(&mut self, key: &str, result: Result<Value, String>) {
        let Some((token, key)) = key.split_once(':') else {
            return;
        };
        if token == self.binding.token {
            if self.binding.pending.contains(key) {
                self.apply_received(key, result);
            } else if let Ok(value) = result {
                self.discard_response(key, &value);
            }
        } else if let Some(id) = self
            .bindings
            .iter()
            .find_map(|(id, b)| (b.token == token).then(|| id.clone()))
        {
            let mut binding = self.bindings.remove(&id).unwrap();
            std::mem::swap(&mut binding, &mut self.binding);
            if self.binding.pending.contains(key) {
                self.apply_received(key, result);
            } else if let Ok(value) = result {
                self.discard_response(key, &value);
            }
            std::mem::swap(&mut binding, &mut self.binding);
            self.bindings.insert(id, binding);
        } else if let Ok(value) = result {
            self.discard_response(key, &value);
        }
    }
    fn apply_received(&mut self, key: &str, result: Result<Value, String>) {
        self.binding.pending.remove(key);
        if key.starts_with("terminal-input:") {
            if key != format!("terminal-input:{}", self.terminal_id) {
                return;
            }
            if result.is_err() {
                self.binding.terminal_input.clear();
            }
        }
        if key == "query-poll" {
            self.db_poll_pending = false;
        }
        if key == "terminal-poll" {
            self.terminal_poll_pending = false;
        }
        let value = match result {
            Ok(value) => {
                self.error.clear();
                value
            }
            Err(error) => {
                self.error = error;
                if key.starts_with("terminal-input:") {
                    self.error
                        .push_str(" · 대기 입력은 폐기했습니다. 출력을 확인한 뒤 다시 입력하세요.");
                }
                if key == "terminal-poll" {
                    self.binding.terminal_input.clear();
                    self.terminal_id.clear();
                    self.terminal = BoundTerminal::default();
                }
                if key == "query-poll" {
                    self.db_job.clear();
                    self.result = Value::Null;
                }
                if key == "code-poll" {
                    self.private_result = Value::Null;
                }
                return;
            }
        };
        match key {
            "workspace" => self.workspace_linked = true,
            "workspace-detach" => {
                self.binding.terminal_input.clear();
                self.workspace_linked = false;
                self.terminal_id.clear();
                self.private_result = Value::Null;
            }
            "connect" => {
                self.connection = value["connectionId"].as_str().unwrap_or("").into();
                self.connections.push(value);
                self.password.clear();
                self.dsn.clear();
            }
            "connections" => {
                self.connections = value["connections"].as_array().cloned().unwrap_or_default()
            }
            "catalog" => self.catalog = value,
            "rows" => self.result = value["result"].clone(),
            "query" => self.db_job = value["jobId"].as_str().unwrap_or("").into(),
            "query-poll" => {
                if value["status"] != "running" {
                    self.db_job.clear();
                    if value["status"] == "completed" {
                        self.result = value["result"].clone();
                    } else {
                        self.error = value["error"]["message"]
                            .as_str()
                            .unwrap_or("조회가 중지되었습니다")
                            .into();
                    }
                }
            }
            "terminal-create" => {
                self.binding.terminal_input.clear();
                self.terminal_id = value["session"]["id"].as_str().unwrap_or("").into();
                self.terminal = BoundTerminal::default();
                self.binding.terminal.resize(
                    self.binding.terminal_cols as usize,
                    self.binding.terminal_rows as usize,
                );
                self.terminal_offset = 0;
                self.terminal_owner = value["session"]["ownerId"].as_str().unwrap_or("").into();
                self.terminal_input_owner =
                    value["session"]["inputOwner"].as_str().unwrap_or("").into();
            }
            "terminal-poll" => {
                use base64::Engine;
                let value = &value["session"];
                if let Some((cols, rows)) = value["cols"].as_u64().zip(value["rows"].as_u64()) {
                    if (1..=500).contains(&cols)
                        && (1..=500).contains(&rows)
                        && self.terminal.dimensions() != (cols as usize, rows as usize)
                    {
                        self.terminal.resize(cols as usize, rows as usize);
                        self.terminal_cols = cols as u16;
                        self.terminal_rows = rows as u16;
                    }
                }
                self.terminal_offset = value["nextOffset"].as_u64().unwrap_or(self.terminal_offset);
                self.terminal_input_owner = value["inputOwner"].as_str().unwrap_or("").into();
                if value["truncated"] == true {
                    self.terminal = BoundTerminal::default();
                    self.binding.terminal.resize(
                        self.binding.terminal_cols as usize,
                        self.binding.terminal_rows as usize,
                    );
                    self.error = "터미널 보관 한도를 넘긴 이전 출력은 생략되었습니다".into();
                }
                if let Some(bytes) = value["output"]
                    .as_str()
                    .and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok())
                {
                    self.terminal.feed(&bytes);
                }
                if value["status"] != "running" {
                    self.terminal_id.clear();
                }
                if self.terminal_id.is_empty() || self.terminal_input_owner != self.terminal_owner {
                    self.binding.terminal_input.clear();
                }
            }
            "terminal-stop" => {
                self.binding.terminal_input.clear();
                self.terminal_id.clear();
                self.binding
                    .pending
                    .retain(|key| !key.starts_with("terminal-"));
                self.terminal_poll_pending = false;
            }
            "terminal-control" | "terminal-access" => {
                self.terminal_input_owner =
                    value["session"]["inputOwner"].as_str().unwrap_or("").into();
                if self.terminal_input_owner != self.terminal_owner {
                    self.binding.terminal_input.clear();
                }
            }
            key if key.starts_with("terminal-resize:") => {
                let fields: Vec<_> = key.split(':').collect();
                if let (Some(cols), Some(rows)) = (
                    fields.get(1).and_then(|v| v.parse().ok()),
                    fields.get(2).and_then(|v| v.parse().ok()),
                ) {
                    self.terminal.resize(cols, rows);
                }
            }
            "code-preview" => {
                if let Some(id) = value["run"]["id"].as_str() {
                    self.binding.code_runs.insert(id.into());
                }
                self.code_preview = value["run"].clone();
            }
            "code-start" | "code-poll" => self.private_result = value,
            "disconnect-db" => {
                self.connection.clear();
                self.catalog = Value::Null;
                self.result = Value::Null;
                self.connections.clear();
                self.db_job.clear();
                self.db_poll_pending = false;
                self.binding.pending.retain(|key| {
                    !matches!(
                        key.as_str(),
                        "rows" | "query" | "query-poll" | "catalog" | "connect"
                    )
                });
            }
            "private" => self.private_result = value,
            _ => {}
        }
    }
    fn db_rows(&mut self, ctx: &egui::Context, jobs: &mut Jobs) {
        let filter = if self.filter_column.is_empty() {
            Value::Null
        } else {
            json!({"column":self.filter_column,"value":self.filter_value})
        };
        self.request(ctx,jobs,"rows","POST",self.path(&format!("connections/{}/rows",self.connection)),Some(json!({"schema":self.schema,"table":self.table,"sort":if self.sort.is_empty(){None}else{Some(&self.sort)},"descending":self.descending,"filter":filter,"limit":100,"offset":self.offset})));
    }
    pub fn show(
        &mut self,
        ctx: &egui::Context,
        jobs: &mut Jobs,
        profile: &Path,
        session: &DocumentSession,
        object: Option<&Object>,
    ) -> Vec<Operation> {
        let api = session.api();
        let canvas = session.canvas_id();
        let revision = &session.status().revision;
        let editable = session.editable();
        if self.canvas != canvas {
            self.disconnect();
            self.canvas = canvas.into();
        }
        if self
            .service
            .as_mut()
            .is_some_and(|service| !service.is_running())
        {
            self.disconnect();
            self.canvas = canvas.into();
            self.error = "기기 실행 연결이 종료되어 개인 연결과 표시 결과를 지웠습니다".into();
        }
        self.sync_objects(&session.status().objects, object);
        let mut ops = Vec::new();
        let mut open = self.open;
        egui::Window::new("내 기기 연결·실행").open(&mut open).default_size([1040.0,680.0]).resizable(true).show(ctx,|ui|{
            if let Some(service)=&self.service{ui.horizontal_wrapped(|ui|{ui.colored_label(Color32::from_rgb(23,114,69),"이 컴퓨터에서 실행 중");ui.monospace(&service.descriptor().device_id);});}
            else{ui.label("기기 연결이 꺼져 있습니다. 문서를 열어도 자동으로 실행하지 않습니다.");}
            if !self.error.is_empty(){ui.colored_label(Color32::DARK_RED,&self.error);}
            if let Some(object)=object {ui.horizontal(|ui|{ui.label(format!("개인 연결 대상: {} · {}",object.title,object.id));if ui.button("이 오브젝트의 개인 연결 해제").clicked(){let old=std::mem::take(&mut self.binding);self.release(old);self.sync_objects(&session.status().objects,Some(object));}});}
            ui.horizontal_wrapped(|ui|{for tab in ["연결","DB","터미널","코드","파일·Git","브라우저·창·HTTP"]{ui.selectable_value(&mut self.tab,tab.into(),tab);}});ui.separator();
            if self.tab=="연결" {
                ui.label("작업 폴더 범위 (DB 원격 연결에는 필요 없음)");ui.add_enabled_ui(self.service.is_none()&&self.start_generation.is_empty(),|ui|{ui.horizontal(|ui|{ui.text_edit_singleline(&mut self.workspace_root);if ui.button("폴더 선택").clicked(){if let Some(p)=rfd::FileDialog::new().pick_folder(){self.workspace_root=p.display().to_string();self.workspace_path=self.workspace_root.clone();}}});});
                if self.service.is_some() || !self.start_generation.is_empty() {ui.small("승인한 폴더 범위를 바꾸려면 기기 연결을 해제한 뒤 다시 연결하세요.");}
                if self.service.is_none(){if ui.add_enabled(jobs.pending==0,egui::Button::new("내 기기 실행 연결")).clicked(){
                    if let Some(auth)=api.auth(){let canvas=self.canvas.clone();let generation=uuid::Uuid::new_v4().to_string();self.start_generation=generation.clone();let config=DeviceConfig{authority:api.endpoint().into(),token:auth.token.clone(),profile_dir:profile.join("device"),workspace_root:if self.workspace_root.is_empty(){None}else{Some(self.workspace_root.clone().into())},server_binary:std::env::current_exe().unwrap_or_default().with_file_name(if cfg!(windows){"wa-server.exe"}else{"wa-server"}),label:"Rust 데스크톱".into()};jobs.spawn(ctx,move||ResultEvent::DeviceStart{canvas,generation,result:DeviceService::start(config).map_err(|e|e.to_string())});}
                }}else if ui.button("연결 해제 · 실행 종료").clicked(){self.disconnect();}
                ui.add_space(16.0);ui.label("개인 경로, 로그인, DB 비밀번호와 프로세스는 이 기기에만 둡니다. 로그아웃·연결 해제·앱 종료 시 실행 서비스를 닫습니다.");
                ui.small("기기 연결과 DB 비밀번호는 재시작 후 자동 복구하지 않습니다. CLI는 이 기기의 인증된 descriptor를 사용합니다.");
                if let Some(service)=&self.service{ui.label("CLI 기기 descriptor");ui.monospace(service.descriptor_path().display().to_string());}
            }else if self.service.is_none(){ui.label("먼저 연결 탭에서 내 기기 실행을 연결하세요.");}
            else if object.is_none() && self.tab != "브라우저·창·HTTP" {ui.label("캔버스에서 실행 결과를 연결할 오브젝트를 선택하세요.");}
            else{match self.tab.as_str(){
                "DB"=>self.db_ui(ui,jobs,&mut ops,object,editable),
                "터미널"=>self.terminal_ui(ui,jobs),
                "코드"=>self.code_ui(ui,jobs,object,revision),
                "파일·Git"=>self.files_ui(ui,jobs),
                "브라우저·창·HTTP"=>{if let Some(client)=self.client() {let canvas=self.canvas.clone();ops.extend(self.binding.runtime.show(ui,&client,&canvas,object,editable));}},
                _=>{},
            }}
        });
        self.open = open;
        ops.extend(self.poll_binding(ctx, jobs));
        let ids: Vec<_> = self.bindings.keys().cloned().collect();
        for id in ids {
            let mut binding = self.bindings.remove(&id).unwrap();
            std::mem::swap(&mut binding, &mut self.binding);
            ops.extend(self.poll_binding(ctx, jobs));
            std::mem::swap(&mut binding, &mut self.binding);
            self.bindings.insert(id, binding);
        }
        ops
    }
    fn poll_binding(&mut self, ctx: &egui::Context, jobs: &mut Jobs) -> Vec<Operation> {
        let mut ops = Vec::new();
        self.drain_terminal_input(ctx, jobs);
        if let Some(client) = self.client() {
            let canvas = self.canvas.clone();
            let visible = self.visible.contains(&self.binding.object_id)
                || (self.open && self.binding.object_id == self.focused);
            ops.extend(self.binding.runtime.tick(ctx, &client, &canvas, visible));
        }
        if self.service.is_some() && self.last_poll.elapsed() > Duration::from_millis(250) {
            if !self.db_job.is_empty() && !self.db_poll_pending {
                self.request(
                    ctx,
                    jobs,
                    "query-poll",
                    "GET",
                    self.path(&format!("db-jobs/{}", self.db_job)),
                    None,
                );
                self.db_poll_pending = true;
            }
            if !self.terminal_id.is_empty() && !self.terminal_poll_pending {
                self.request(
                    ctx,
                    jobs,
                    "terminal-poll",
                    "GET",
                    self.path(&format!(
                        "terminals/{}?after={}",
                        self.terminal_id, self.terminal_offset
                    )),
                    None,
                );
                self.terminal_poll_pending = true;
            }
            if self.private_result["run"]["status"] == "running" {
                if let Some(id) = self.code_preview["id"].as_str().map(str::to_owned) {
                    self.request(
                        ctx,
                        jobs,
                        "code-poll",
                        "GET",
                        self.path(&format!("code/{id}")),
                        None,
                    );
                }
            }
            self.last_poll = Instant::now();
        }
        ops
    }
    fn db_ui(
        &mut self,
        ui: &mut Ui,
        jobs: &mut Jobs,
        ops: &mut Vec<Operation>,
        object: Option<&Object>,
        editable: bool,
    ) {
        if self.connection.is_empty() {
            ui.horizontal(|ui| {
                if ui
                    .selectable_value(&mut self.engine, "postgres".into(), "PostgreSQL")
                    .clicked()
                {
                    self.port = 5432;
                }
                if ui
                    .selectable_value(&mut self.engine, "mysql".into(), "MySQL")
                    .clicked()
                {
                    self.port = 3306;
                }
                ui.selectable_value(&mut self.engine, "sqlite".into(), "SQLite");
            });
            if self.engine == "sqlite" {
                ui.horizontal(|ui| {
                    ui.label("SQLite 파일");
                    ui.text_edit_singleline(&mut self.sqlite);
                    if ui.button("파일 선택").clicked() {
                        if let Some(path) = rfd::FileDialog::new().pick_file() {
                            self.sqlite = path.display().to_string();
                        }
                    }
                });
            } else {
                ui.label("DSN (선택 · 메모리에만 보관)");
                ui.add(
                    egui::TextEdit::singleline(&mut self.dsn)
                        .password(true)
                        .desired_width(f32::INFINITY),
                );
                egui::Grid::new("db-connection")
                    .num_columns(2)
                    .show(ui, |ui| {
                        ui.label("호스트");
                        ui.text_edit_singleline(&mut self.host);
                        ui.end_row();
                        ui.label("포트");
                        ui.add(egui::DragValue::new(&mut self.port).range(1..=65535));
                        ui.end_row();
                        ui.label("DB 이름");
                        ui.text_edit_singleline(&mut self.database);
                        ui.end_row();
                        ui.label("계정");
                        ui.text_edit_singleline(&mut self.username);
                        ui.end_row();
                        ui.label("비밀번호");
                        ui.add(egui::TextEdit::singleline(&mut self.password).password(true));
                        ui.end_row();
                    });
                egui::ComboBox::from_label("TLS")
                    .selected_text(&self.tls)
                    .show_ui(ui, |ui| {
                        for (id, name) in [
                            ("verifyFull", "인증서와 호스트 확인"),
                            ("verifyCa", "CA 확인"),
                            ("required", "암호화 필수"),
                            ("disabled", "사용 안 함"),
                        ] {
                            ui.selectable_value(&mut self.tls, id.into(), name);
                        }
                    });
                ui.horizontal(|ui| {
                    ui.label("CA 파일 (선택)");
                    ui.text_edit_singleline(&mut self.ca);
                });
                ui.small("DSN의 query 옵션은 받지 않습니다. TLS는 위 옵션으로 지정합니다. 읽기 전용 최소 권한 DB 계정을 사용하세요.");
            }
            if ui.button("연결 확인").clicked() {
                let body = json!({"engine":self.engine,"dsn":optional(&self.dsn),"host":optional(&self.host),"port":self.port,"database":optional(&self.database),"username":optional(&self.username),"password":optional(&self.password),"sqlitePath":if self.engine=="sqlite"{optional(&self.sqlite)}else{None},"tls":self.tls,"tlsCa":optional(&self.ca)});
                self.request(
                    ui.ctx(),
                    jobs,
                    "connect",
                    "POST",
                    self.path("connections"),
                    Some(body),
                );
                self.password.clear();
                self.dsn.clear();
            }
        } else {
            ui.horizontal(|ui| {
                ui.label(format!("{} · 개인 연결", self.engine));
                if ui.button("DB·테이블 탐색").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "catalog",
                        "GET",
                        self.path(&format!("connections/{}/catalog", self.connection)),
                        None,
                    );
                }
                if ui.button("연결 해제").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "disconnect-db",
                        "DELETE",
                        self.path(&format!("connections/{}", self.connection)),
                        None,
                    );
                }
            });
            let catalog = self.catalog.clone();
            if catalog.is_object() {
                ui.small(format!(
                    "현재 DB: {} · PostgreSQL schema와 MySQL database를 구분합니다",
                    catalog["currentDatabase"].as_str().unwrap_or("")
                ));
            }
            if let Some(tables) = catalog["tables"].as_array() {
                egui::ComboBox::from_label("테이블")
                    .selected_text(format!("{}.{}", self.schema, self.table))
                    .show_ui(ui, |ui| {
                        for table in tables {
                            let schema = table["schema"].as_str().unwrap_or("");
                            let name = table["name"].as_str().unwrap_or("");
                            if ui
                                .selectable_label(
                                    self.schema == schema && self.table == name,
                                    format!("{schema}.{name}"),
                                )
                                .clicked()
                            {
                                self.schema = schema.into();
                                self.table = name.into();
                                self.offset = 0;
                                self.db_rows(ui.ctx(), jobs);
                            }
                        }
                    });
            }
            ui.horizontal(|ui| {
                ui.label("정렬 열");
                ui.text_edit_singleline(&mut self.sort);
                ui.checkbox(&mut self.descending, "내림차순");
            });
            ui.horizontal(|ui| {
                ui.label("필터 열");
                ui.text_edit_singleline(&mut self.filter_column);
                ui.label("값");
                ui.text_edit_singleline(&mut self.filter_value);
            });
            ui.horizontal(|ui| {
                if ui
                    .add_enabled(!self.table.is_empty(), egui::Button::new("행 조회"))
                    .clicked()
                {
                    self.offset = 0;
                    self.db_rows(ui.ctx(), jobs);
                }
                if ui
                    .add_enabled(self.offset > 0, egui::Button::new("이전 100행"))
                    .clicked()
                {
                    self.offset = self.offset.saturating_sub(100);
                    self.db_rows(ui.ctx(), jobs);
                }
                if ui
                    .add_enabled(!self.table.is_empty(), egui::Button::new("다음 100행"))
                    .clicked()
                {
                    self.offset = self.offset.saturating_add(100);
                    self.db_rows(ui.ctx(), jobs);
                }
                ui.small(format!("시작 행 {}", self.offset));
            });
            ui.separator();
            ui.label("읽기 전용 SQL");
            egui_code_editor::CodeEditor::default()
                .id_source("sql-editor")
                .with_syntax(egui_code_editor::Syntax::sql())
                .with_theme(if ui.visuals().dark_mode {
                    egui_code_editor::ColorTheme::GITHUB_DARK
                } else {
                    egui_code_editor::ColorTheme::GITHUB_LIGHT
                })
                .with_rows(5)
                .show(ui, &mut self.sql);
            ui.horizontal(|ui|{
                if ui.add_enabled(self.db_job.is_empty(),egui::Button::new("SQL 실행")).clicked(){self.request(ui.ctx(),jobs,"query","POST",self.path(&format!("connections/{}/query",self.connection)),Some(json!({"sql":self.sql,"limits":{"timeoutMs":5000,"maxRows":500,"maxCellBytes":65536,"maxResultBytes":2097152}})));}
                if !self.db_job.is_empty(){ui.spinner();if ui.button("조회 취소").clicked(){self.request(ui.ctx(),jobs,"cancel","DELETE",self.path(&format!("db-jobs/{}",self.db_job)),None);}}
                if ui.add_enabled(editable&&object.is_some()&&self.result.is_object(),egui::Button::new("검토한 결과를 문서에 공유")).clicked(){if let Some(object)=object{let mut data=object.data.clone();data["snapshot"]=json!({"kind":"database","engine":self.engine,"result":self.result,"sharedByUser":true});ops.push(crate::canvas::patch(&object.id,"data",data));}}
            });
            result_table(ui, &self.result);
        }
    }
    fn workspace_ui(&mut self, ui: &mut Ui, jobs: &mut Jobs) {
        ui.horizontal(|ui| {
            ui.label("연결 이름");
            let linked = self.workspace_linked;
            ui.add_enabled(!linked, egui::TextEdit::singleline(&mut self.workspace_id));
            ui.label("폴더");
            ui.text_edit_singleline(&mut self.workspace_path);
            if ui.button("폴더 연결").clicked() {
                self.request(
                    ui.ctx(),
                    jobs,
                    "workspace",
                    "POST",
                    self.path("workspaces"),
                    Some(json!({"workspaceId":self.workspace_id,"path":self.workspace_path})),
                );
            }
        });
    }
    fn terminal_ui(&mut self, ui: &mut Ui, jobs: &mut Jobs) {
        self.workspace_ui(ui, jobs);
        ui.horizontal(|ui|{
            ui.label("셸");ui.text_edit_singleline(&mut self.shell);
            if self.terminal_id.is_empty(){if ui.button("개인 터미널 시작").clicked(){self.request(ui.ctx(),jobs,"terminal-create","POST",self.path("terminals"),Some(json!({"workspaceId":self.workspace_id,"shell":self.shell,"cols":self.terminal_cols,"rows":self.terminal_rows})));}}
            else if ui.button("종료").clicked(){self.binding.terminal_input.clear();self.request(ui.ctx(),jobs,"terminal-stop","DELETE",self.path(&format!("terminals/{}",self.terminal_id)),None);}
        });
        let controls = self.terminal_input_owner == self.terminal_owner;
        ui.horizontal(|ui| {
            ui.add(
                egui::DragValue::new(&mut self.terminal_cols)
                    .range(1..=500)
                    .prefix("열 "),
            );
            ui.add(
                egui::DragValue::new(&mut self.terminal_rows)
                    .range(1..=500)
                    .prefix("행 "),
            );
            if ui
                .add_enabled(
                    !self.terminal_id.is_empty() && controls,
                    egui::Button::new("크기 적용"),
                )
                .clicked()
            {
                self.request(
                    ui.ctx(),
                    jobs,
                    &format!(
                        "terminal-resize:{}:{}",
                        self.terminal_cols, self.terminal_rows
                    ),
                    "POST",
                    self.path(&format!("terminals/{}/resize", self.terminal_id)),
                    Some(json!({"cols":self.terminal_cols,"rows":self.terminal_rows})),
                );
            }
        });
        if !self.terminal_id.is_empty() {
            ui.small(format!(
                "입력 담당자: {}",
                if controls {
                    "나"
                } else {
                    &self.terminal_input_owner
                }
            ));
        }
        let input = self
            .binding
            .terminal
            .show(ui, !self.binding.terminal_id.is_empty() && controls);
        if !input.is_empty() {
            let route = self.terminal_id.clone();
            self.binding.terminal_input.bind(&route);
            if let Err(error) = self.binding.terminal_input.push(&input) {
                self.error = error.into();
            }
        }
        self.drain_terminal_input(ui.ctx(), jobs);
        if !self.terminal_id.is_empty() {
            ui.horizontal(|ui| {
                ui.label("공유할 사용자 ID");
                ui.text_edit_singleline(&mut self.share_user);
                for (name, allow) in [("관찰 허용", true), ("공유 회수", false)] {
                    if ui.button(name).clicked() {
                        self.request(
                            ui.ctx(),
                            jobs,
                            "terminal-access",
                            "POST",
                            self.path(&format!("terminals/{}/access", self.terminal_id)),
                            Some(json!({"userId":self.share_user,"allow":allow})),
                        );
                    }
                }
                if ui.button("입력 담당자로 지정").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "terminal-control",
                        "POST",
                        self.path(&format!("terminals/{}/control", self.terminal_id)),
                        Some(json!({"userId":self.share_user})),
                    );
                }
                if ui.button("내가 입력 제어 회수").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "terminal-control",
                        "POST",
                        self.path(&format!("terminals/{}/control", self.terminal_id)),
                        Some(json!({"userId":self.terminal_owner})),
                    );
                }
            });
        }
    }
    fn drain_terminal_input(&mut self, ctx: &egui::Context, jobs: &mut Jobs) {
        if self.service.is_none()
            || self.terminal_id.is_empty()
            || self.terminal_input_owner != self.terminal_owner
            || self.binding.pending.contains("terminal-stop")
        {
            self.binding.terminal_input.clear();
            return;
        }
        let key = format!("terminal-input:{}", self.terminal_id);
        if !self.binding.pending.contains(&key) {
            if let Some(input) = self.binding.terminal_input.next() {
                self.request(
                    ctx,
                    jobs,
                    &key,
                    "POST",
                    self.path(&format!("terminals/{}/input", self.terminal_id)),
                    Some(json!({"text":input})),
                );
            }
        }
    }
    fn code_ui(&mut self, ui: &mut Ui, jobs: &mut Jobs, object: Option<&Object>, revision: &str) {
        self.workspace_ui(ui, jobs);
        ui.horizontal(|ui| {
            ui.label("언어");
            egui::ComboBox::from_id_salt("code-language")
                .selected_text(&self.language)
                .show_ui(ui, |ui| {
                    for value in ["python", "javascript", "bash"] {
                        ui.selectable_value(&mut self.language, value.into(), value);
                    }
                });
        });
        if let Some(object) = object {
            ui.label(format!("실행할 문서 오브젝트: {}", object.title));
            if ui
                .add_enabled(
                    self.private_result["run"]["status"] != "running"
                        && !self.binding.pending.contains("code-start"),
                    egui::Button::new("현재 소스와 명령 검토"),
                )
                .clicked()
            {
                self.request(ui.ctx(),jobs,"code-preview","POST",self.path("code/preview"),Some(json!({"objectId":object.id,"language":self.language,"workspaceId":self.workspace_id,"expectedRevision":revision,"timeoutMs":10000})));
            }
        } else {
            ui.label("캔버스에서 실행할 코드 오브젝트를 선택하세요.");
        }
        if self.code_preview.is_object() {
            content::json_tree(ui, "실행 전 검토", &self.code_preview);
            let preview = self.code_preview.clone();
            let id = preview["id"]
                .as_str()
                .or_else(|| preview["run"]["id"].as_str())
                .unwrap_or("");
            if ui.button("검토한 명령을 이 기기에서 실행").clicked() {
                self.request(ui.ctx(),jobs,"code-start","POST",self.path(&format!("code/{id}/start")),Some(json!({"confirm":true,"expectedRevision":preview["sourceRevision"],"digest":preview["digest"]})));
            }
            ui.horizontal(|ui| {
                if ui.button("결과 새로고침").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "code-poll",
                        "GET",
                        self.path(&format!("code/{id}")),
                        None,
                    );
                }
                if ui.button("실행 취소").clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "code-cancel",
                        "POST",
                        self.path(&format!("code/{id}/cancel")),
                        Some(json!({})),
                    );
                }
            });
        }
        content::json_tree(ui, "개인 실행 결과", &self.private_result);
    }
    fn files_ui(&mut self, ui: &mut Ui, jobs: &mut Jobs) {
        self.workspace_ui(ui, jobs);
        ui.horizontal(|ui| {
            if ui.button("파일 목록").clicked() {
                self.request(
                    ui.ctx(),
                    jobs,
                    "private",
                    "GET",
                    self.path(&format!("workspaces/{}/files", self.workspace_id)),
                    None,
                );
            }
            for (label, view) in [
                ("Git 상태", "status"),
                ("Git 이력", "log"),
                ("Git 브랜치", "branches"),
            ] {
                if ui.button(label).clicked() {
                    self.request(
                        ui.ctx(),
                        jobs,
                        "private",
                        "GET",
                        self.path(&format!("git/{}?view={view}", self.workspace_id)),
                        None,
                    );
                }
            }
            if ui.button("폴더 연결 해제").clicked() {
                self.request(
                    ui.ctx(),
                    jobs,
                    "workspace-detach",
                    "DELETE",
                    self.path(&format!("workspaces/{}", self.workspace_id)),
                    None,
                );
            }
        });
        egui::ScrollArea::vertical().show(ui, |ui| {
            content::json_tree(ui, "개인 파일·Git", &self.private_result)
        });
    }
}
fn tab_for(kind: &str) -> &'static str {
    match kind {
        "database" => "DB",
        "terminal" => "터미널",
        "code" => "코드",
        "workspace" | "git" => "파일·Git",
        "browser" | "native-window" | "request" | "openapi" => "브라우저·창·HTTP",
        _ => "연결",
    }
}
fn optional(value: &str) -> Option<&str> {
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

fn result_table(ui: &mut Ui, result: &Value) {
    let Some(columns) = result["columns"].as_array() else {
        return;
    };
    let Some(rows) = result["rows"].as_array() else {
        return;
    };
    ui.small(format!(
        "개인 결과 · {}행 · {} bytes{}",
        rows.len(),
        result["bytes"],
        if result["truncated"] == true {
            " · 크기 한도에서 중단됨"
        } else {
            ""
        }
    ));
    if columns.is_empty() {
        ui.label("반환된 열이 없습니다.");
        return;
    }
    egui::ScrollArea::horizontal().show(ui, |ui| {
        egui_extras::TableBuilder::new(ui)
            .striped(true)
            .resizable(true)
            .max_scroll_height(280.0)
            .columns(
                egui_extras::Column::initial(140.0).at_least(70.0),
                columns.len(),
            )
            .header(36.0, |mut row| {
                for c in columns {
                    row.col(|ui| {
                        ui.strong(c["name"].as_str().unwrap_or(""));
                        ui.small(c["dataType"].as_str().unwrap_or(""));
                    });
                }
            })
            .body(|body| {
                body.rows(26.0, rows.len(), |mut row| {
                    for i in 0..columns.len() {
                        let v = &rows[row.index()][i];
                        row.col(|ui| {
                            if v.is_null() {
                                ui.weak("NULL");
                            } else {
                                ui.label(
                                    v.as_str()
                                        .map(str::to_owned)
                                        .unwrap_or_else(|| v.to_string()),
                                );
                            }
                        });
                    }
                })
            });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    fn object(id: &str, kind: &str) -> Object {
        serde_json::from_value(json!({"id":id,"kind":kind,"x":0,"y":0,"width":200,"height":100}))
            .unwrap()
    }
    fn respond(panel: &mut DevicePanel, key: &str, value: Value) {
        panel.binding.pending.insert(key.into());
        panel.received(&format!("{}:{key}", panel.binding.token), Ok(value));
    }
    #[test]
    fn disconnected_or_replaced_start_does_not_overwrite_current_state() {
        let api = wa_client::ApiClient::new("http://127.0.0.1:4780").unwrap();
        let mut panel = DevicePanel {
            start_generation: "current-login".into(),
            binding: ObjectBinding {
                error: "current state".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        panel.started("previous-login", &api, Err("stale failure".into()));
        assert_eq!(panel.error, "current state");
        assert_eq!(panel.start_generation, "current-login");
        panel.disconnect();
        panel.started("current-login", &api, Err("late failure".into()));
        assert!(panel.error.is_empty());
        panel.start_generation = "new-login".into();
        panel.started("new-login", &api, Err("current failure".into()));
        assert_eq!(panel.error, "current failure");
        assert!(panel.start_generation.is_empty());
    }
    #[test]
    fn object_bindings_keep_late_terminal_and_database_results_on_their_origin() {
        let mut p = DevicePanel::default();
        let a = object("terminal-a", "terminal");
        let b = object("database-b", "database");
        let objects = vec![a.clone(), b.clone()];
        p.sync_objects(&objects, Some(&a));
        let terminal_token = p.binding.token.clone();
        let workspace = p.workspace_id().to_owned();
        p.binding.pending.insert("terminal-create".into());
        p.workspace_path = "private/custom-subfolder".into();
        p.sync_objects(&objects, Some(&b));
        assert_ne!(p.workspace_id(), workspace);
        respond(&mut p, "connect", json!({"connectionId":"private-db"}));
        respond(
            &mut p,
            "rows",
            json!({"result":{"columns":[{"name":"n"}],"rows":[[7]]}}),
        );
        p.received(
            &format!("{terminal_token}:terminal-create"),
            Ok(json!({"session":{"id":"private-pty","ownerId":"me","inputOwner":"me"}})),
        );
        assert!(p.terminal_id.is_empty());
        assert_eq!(p.connection, "private-db");
        p.sync_objects(&objects, Some(&a));
        assert_eq!(p.terminal_id, "private-pty");
        assert!(p.connection.is_empty());
        assert_eq!(p.workspace_id(), workspace);
        assert_eq!(p.workspace_path, "private/custom-subfolder");
        respond(
            &mut p,
            "terminal-poll",
            json!({"session":{"status":"running","inputOwner":"me","nextOffset":5,"output":base64::engine::general_purpose::STANDARD.encode(b"own terminal")}}),
        );
        let preview = p.private_previews();
        assert!(preview["terminal-a"].text.starts_with("own terminal"));
        assert_eq!(preview["database-b"].result["rows"][0][0], 7);
        assert_eq!(objects[0].data, json!({}));
        assert_eq!(objects[1].data, json!({}));
    }
    #[test]
    fn deletion_recreation_and_disconnect_drop_tokens_credentials_and_late_results() {
        let mut p = DevicePanel::default();
        let object = object("db", "database");
        p.sync_objects(std::slice::from_ref(&object), Some(&object));
        let old = p.binding.token.clone();
        p.password = "private-secret".into();
        p.binding.pending.insert("connect".into());
        p.sync_objects(&[], None);
        assert!(p.bindings.is_empty());
        assert!(p.password.is_empty());
        p.sync_objects(std::slice::from_ref(&object), Some(&object));
        assert_ne!(p.binding.token, old);
        p.received(
            &format!("{old}:connect"),
            Ok(json!({"connectionId":"deleted-db"})),
        );
        assert!(p.connection.is_empty());
        assert!(p.private_previews().is_empty());
        respond(&mut p, "connect", json!({"connectionId":"new-db"}));
        p.binding.pending.insert("rows".into());
        respond(&mut p, "disconnect-db", json!({"ok":true}));
        p.received(
            &format!("{}:rows", p.binding.token),
            Ok(json!({"result":{"rows":[["late-secret"]]}})),
        );
        assert!(p.result.is_null());
        p.disconnect();
        assert!(p.bindings.is_empty());
        assert!(p.connection.is_empty());
        assert!(p.private_previews().is_empty());
    }
    #[test]
    fn server_terminal_envelope_keeps_session_and_ansi_output() {
        let mut panel = DevicePanel::default();
        panel.apply_received("terminal-create",Ok(json!({"session":{"id":"terminal","ownerId":"owner","inputOwner":"owner","status":"running"},"runtimeOnly":true})));
        assert_eq!(panel.terminal_id, "terminal");
        panel.apply_received("terminal-poll",Ok(json!({"session":{"id":"terminal","status":"running","inputOwner":"owner","nextOffset":23,"output":base64::engine::general_purpose::STANDARD.encode(b"\x1b[2J\x1b[1;1Hnative terminal")}})));
        assert_eq!(panel.terminal_id, "terminal");
        assert_eq!(panel.terminal_offset, 23);
        assert!(panel.terminal.text().starts_with("native terminal"));
        panel.apply_received(
            "terminal-control",
            Ok(json!({"session":{"inputOwner":"peer"}})),
        );
        assert_ne!(panel.terminal_input_owner, panel.terminal_owner);
        panel.apply_received("terminal-stop", Ok(json!({"session":{"status":"stopped"}})));
        assert!(panel.terminal_id.is_empty());
    }
}
