//! Private agent/media UI. Network requests run off the egui thread; only
//! explicit device worker actions may invoke a model, process, or media tool.
use egui::{Context, Ui};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
    sync::mpsc,
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_device::DeviceClient;

#[derive(Clone)]
enum Task {
    Canvas,
    Adapters,
    Skills,
    Runs,
    Providers,
    MediaJobs,
    Context(Vec<String>),
    Active(String),
    Create,
    Preview(String),
    Apply(String),
    Stop(String),
    SkillSave,
    SkillRemove,
    AdapterRemove,
    MediaActive(String),
    MediaCreate,
    MediaApply(String),
    MediaStop(String),
    MediaBytes(String),
    Profile(String),
    ProfileRemove(String),
    WorkerStart(String),
    Worker(String),
    WorkerStop(String),
}
impl Task {
    fn key(&self) -> String {
        match self {
            Self::Active(id) | Self::Preview(id) | Self::Apply(id) | Self::Stop(id) => format!(
                "agent:{id}:{}",
                match self {
                    Self::Active(_) => "read",
                    Self::Preview(_) => "preview",
                    Self::Apply(_) => "apply",
                    _ => "stop",
                }
            ),
            Self::MediaActive(id)
            | Self::MediaApply(id)
            | Self::MediaStop(id)
            | Self::MediaBytes(id) => format!(
                "media:{id}:{}",
                match self {
                    Self::MediaActive(_) => "read",
                    Self::MediaApply(_) => "apply",
                    Self::MediaStop(_) => "stop",
                    _ => "bytes",
                }
            ),
            Self::Worker(id) | Self::WorkerStop(id) => format!(
                "worker:{id}:{}",
                if matches!(self, Self::Worker(_)) {
                    "read"
                } else {
                    "stop"
                }
            ),
            Self::ProfileRemove(id) => format!("remove-profile:{id}"),
            Self::Profile(kind) | Self::WorkerStart(kind) => format!(
                "device:{kind}:{}",
                if matches!(self, Self::Profile(_)) {
                    "profile"
                } else {
                    "start"
                }
            ),
            Self::Canvas => "canvas-metadata".into(),
            Self::Adapters => "adapters".into(),
            Self::Skills => "skills".into(),
            Self::Runs => "runs".into(),
            Self::Providers => "providers".into(),
            Self::MediaJobs => "media-jobs".into(),
            Self::Context(_) => "context".into(),
            Self::Create => "create".into(),
            Self::SkillSave => "skill-save".into(),
            Self::SkillRemove => "skill-remove".into(),
            Self::AdapterRemove => "adapter-remove".into(),
            Self::MediaCreate => "media-create".into(),
        }
    }
}
enum Payload {
    Json(Value),
    Bytes(Vec<u8>, String),
}
struct Event {
    epoch: u64,
    task: Task,
    result: Result<Payload, String>,
}
#[derive(Default)]
struct Scope {
    identity: String,
    canvas: String,
    device: String,
}

pub struct AgentPanel {
    pub open: bool,
    scope: Scope,
    epoch: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    pending: HashSet<String>,
    last_poll: Instant,
    bound_device: Option<DeviceClient>,
    workers: HashMap<String, Value>,
    profiles: HashMap<String, Value>,
    error: String,
    notice: String,
    tab: String,
    adapters: Vec<Value>,
    skills: Vec<Value>,
    runs: Vec<Value>,
    adapter: String,
    comparison: String,
    selected: BTreeSet<String>,
    context: Value,
    context_ids: Vec<String>,
    images: BTreeSet<String>,
    files: Vec<Value>,
    context_reviewed: bool,
    prompt: String,
    mode: String,
    reasoning: String,
    task_role: String,
    comparison_role: String,
    session_id: String,
    session_name: String,
    skill: String,
    active: Value,
    groups: BTreeSet<String>,
    preview: Value,
    confirm_apply: bool,
    alternatives: Vec<Value>,
    skill_name: String,
    skill_body: String,
    project_id: String,
    share_skill: bool,
    profile_kind: String,
    profile_json: String,
    allow_process: bool,
    profile_confirm: bool,
    worker_confirm: bool,
    allow_provider_cost: bool,
    providers: Vec<Value>,
    media_jobs: Vec<Value>,
    provider: String,
    media_operation: String,
    media_prompt: String,
    media_source: String,
    dimension: u32,
    color_mode: String,
    media_active: Value,
    media_bytes: Option<(String, std::sync::Arc<[u8]>, String)>,
    media_confirm: bool,
}
impl Default for AgentPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            open: false,
            scope: Scope::default(),
            epoch: 0,
            tx,
            rx,
            pending: HashSet::new(),
            last_poll: Instant::now() - Duration::from_secs(10),
            bound_device: None,
            workers: HashMap::new(),
            profiles: HashMap::new(),
            error: String::new(),
            notice: String::new(),
            tab: "agent".into(),
            adapters: vec![],
            skills: vec![],
            runs: vec![],
            adapter: String::new(),
            comparison: String::new(),
            selected: BTreeSet::new(),
            context: Value::Null,
            context_ids: vec![],
            images: BTreeSet::new(),
            files: vec![],
            context_reviewed: false,
            prompt: String::new(),
            mode: "edit".into(),
            reasoning: String::new(),
            task_role: "작업자".into(),
            comparison_role: "검토자".into(),
            session_id: uuid::Uuid::new_v4().to_string(),
            session_name: "캔버스 작업".into(),
            skill: String::new(),
            active: Value::Null,
            groups: BTreeSet::new(),
            preview: Value::Null,
            confirm_apply: false,
            alternatives: vec![],
            skill_name: String::new(),
            skill_body: String::new(),
            project_id: String::new(),
            share_skill: false,
            profile_kind: "agent".into(),
            profile_json: agent_profile(),
            allow_process: false,
            profile_confirm: false,
            worker_confirm: false,
            allow_provider_cost: false,
            providers: vec![],
            media_jobs: vec![],
            provider: String::new(),
            media_operation: "generate".into(),
            media_prompt: String::new(),
            media_source: String::new(),
            dimension: 512,
            color_mode: "color".into(),
            media_active: Value::Null,
            media_bytes: None,
            media_confirm: false,
        }
    }
}
impl AgentPanel {
    /// Close on logout/document/device changes. Only this panel's owned worker
    /// sessions are stopped; no ambient user processes or CLI sessions are used.
    pub fn close(&mut self) {
        if let Some(client) = self.bound_device.take() {
            for id in self.workers.keys() {
                let client = client.clone();
                let path = format!("/api/canvases/{}/runtime/workers/{id}", self.scope.canvas);
                std::thread::spawn(move || {
                    let _ = client.request("DELETE", &path, None);
                });
            }
            for id in self.profiles.keys() {
                let client = client.clone();
                let path = format!(
                    "/api/canvases/{}/runtime/workers/profile/{id}",
                    self.scope.canvas
                );
                std::thread::spawn(move || {
                    let _ = client.request("DELETE", &path, None);
                });
            }
        }
        let open = self.open;
        let epoch = self.epoch + 1;
        *self = Self::default();
        self.open = open;
        self.epoch = epoch;
    }
    fn bind(&mut self, api: &ApiClient, device: Option<&DeviceClient>, session: &DocumentSession) {
        let identity = format!(
            "{}\n{}",
            api.endpoint(),
            api.auth().map(|a| a.user.id.as_str()).unwrap_or("")
        );
        let device_id = device
            .map(|d| d.descriptor().device_id.clone())
            .unwrap_or_default();
        if self.scope.identity != identity
            || self.scope.canvas != session.canvas_id()
            || self.scope.device != device_id
        {
            self.close();
            self.scope = Scope {
                identity,
                canvas: session.canvas_id().into(),
                device: device_id,
            };
            self.bound_device = device.cloned();
        }
    }
    // Explicit HTTP transport fields keep every mutation reviewable at its
    // call site; this helper performs no model/process execution itself.
    #[allow(clippy::too_many_arguments)]
    fn request(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        task: Task,
        method: &str,
        path: String,
        query: Vec<(String, String)>,
        body: Option<Value>,
    ) {
        if !self.pending.insert(task.key()) {
            return;
        }
        let epoch = self.epoch;
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        let api = api.clone();
        let method = method.to_owned();
        std::thread::spawn(move || {
            let pairs = query
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str()))
                .collect::<Vec<_>>();
            let result = api
                .request_query(&method, &path, &pairs, body.as_ref())
                .map(Payload::Json)
                .map_err(|e| e.to_string());
            let _ = tx.send(Event {
                epoch,
                task,
                result,
            });
            ctx.request_repaint();
        });
    }
    fn device_request(
        &mut self,
        ctx: &Context,
        device: &DeviceClient,
        task: Task,
        method: &str,
        path: String,
        body: Option<Value>,
    ) {
        if !self.pending.insert(task.key()) {
            return;
        }
        let epoch = self.epoch;
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        let client = device.clone();
        let method = method.to_owned();
        std::thread::spawn(move || {
            let result = client
                .request(&method, &path, body.as_ref())
                .map(Payload::Json)
                .map_err(|e| e.to_string());
            let _ = tx.send(Event {
                epoch,
                task,
                result,
            });
            ctx.request_repaint();
        });
    }
    fn refresh(&mut self, ctx: &Context, api: &ApiClient) {
        if self.project_id.is_empty() {
            self.request(
                ctx,
                api,
                Task::Canvas,
                "GET",
                format!("/api/canvases/{}", self.scope.canvas),
                vec![],
                None,
            );
        }
        for (task, path, query) in [
            (Task::Adapters, "/api/agents/adapters", vec![]),
            (
                Task::Skills,
                "/api/agents/skills",
                if self.project_id.is_empty() {
                    vec![]
                } else {
                    vec![("projectId".into(), self.project_id.clone())]
                },
            ),
            (
                Task::Runs,
                "/api/agents/runs",
                vec![("canvasId".into(), self.scope.canvas.clone())],
            ),
            (Task::Providers, "/api/media/providers", vec![]),
            (
                Task::MediaJobs,
                "/api/media/jobs",
                vec![("canvas".into(), self.scope.canvas.clone())],
            ),
        ] {
            self.request(ctx, api, task, "GET", path.into(), query, None);
        }
        self.last_poll = Instant::now();
    }
    fn poll(&mut self, ctx: &Context, api: &ApiClient, device: Option<&DeviceClient>) {
        for event in self.rx.try_iter().collect::<Vec<_>>() {
            if event.epoch != self.epoch {
                continue;
            }
            self.pending.remove(&event.task.key());
            let payload = match event.result {
                Ok(value) => value,
                Err(error) => {
                    self.error = error;
                    continue;
                }
            };
            if let Payload::Bytes(bytes, mime) = payload {
                if let Task::MediaBytes(id) = event.task {
                    if self.media_active["id"] == id {
                        self.media_bytes = Some((id, bytes.into(), mime));
                    }
                }
                continue;
            }
            let Payload::Json(value) = payload else {
                continue;
            };
            match event.task {
                Task::Canvas => {
                    self.project_id = string(&value, "projectId");
                    if !self.project_id.is_empty() {
                        self.request(
                            ctx,
                            api,
                            Task::Skills,
                            "GET",
                            "/api/agents/skills".into(),
                            vec![("projectId".into(), self.project_id.clone())],
                            None,
                        );
                    }
                }
                Task::Adapters => {
                    self.adapters = array(&value, "adapters");
                    if !self.adapters.iter().any(|a| a["id"] == self.adapter) {
                        self.adapter = self
                            .adapters
                            .first()
                            .map(|a| string(a, "id"))
                            .unwrap_or_default();
                    }
                }
                Task::Skills => self.skills = array(&value, "skills"),
                Task::Runs => self.runs = array(&value, "runs"),
                Task::Providers => {
                    self.providers = array(&value, "providers");
                    if !self.providers.iter().any(|a| a["id"] == self.provider) {
                        self.provider = self
                            .providers
                            .first()
                            .map(|a| string(a, "id"))
                            .unwrap_or_default();
                    }
                }
                Task::MediaJobs => self.media_jobs = array(&value, "jobs"),
                Task::Context(ids) => {
                    self.context = value;
                    self.context_ids = ids;
                    self.context_reviewed = false;
                    self.images.clear();
                }
                Task::Active(id) => {
                    if self.active["id"] == id {
                        self.active = value.clone();
                    }
                    if let Some(old) = self.alternatives.iter_mut().find(|a| a["id"] == id) {
                        *old = value;
                    } else if !value["alternativeGroup"].is_null()
                        && value["alternativeGroup"] == self.active["alternativeGroup"]
                    {
                        self.alternatives.push(value);
                    }
                }
                Task::Create => {
                    if !value["alternativeGroup"].is_null() {
                        self.alternatives.push(value.clone());
                    }
                    if self.active.is_null() || value["alternativeGroup"].is_null() {
                        self.choose(value);
                    }
                    self.notice="개인 작업이 준비되었습니다. 문맥·대상을 확인하고 내 기기에서 직접 실행하세요".into();
                    self.refresh(ctx, api);
                }
                Task::Preview(id) => {
                    let groups = value["groups"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect::<BTreeSet<_>>();
                    if self.active["id"] == id && groups == self.groups {
                        self.preview = value;
                        self.confirm_apply = false;
                    }
                }
                Task::Apply(id) => {
                    self.preview = Value::Null;
                    self.confirm_apply = false;
                    self.groups.clear();
                    self.notice =
                        "선택한 변경의 서버 적용이 확인되었습니다. 현재 문서에 동기화됩니다".into();
                    self.request(
                        ctx,
                        api,
                        Task::Active(id.clone()),
                        "GET",
                        format!("/api/agents/runs/{id}"),
                        vec![],
                        None,
                    );
                    self.refresh(ctx, api);
                }
                Task::Stop(id) => {
                    self.request(
                        ctx,
                        api,
                        Task::Active(id.clone()),
                        "GET",
                        format!("/api/agents/runs/{id}"),
                        vec![],
                        None,
                    );
                }
                Task::SkillSave | Task::SkillRemove | Task::AdapterRemove => self.refresh(ctx, api),
                Task::MediaCreate => {
                    self.media_active = value["job"].clone();
                    self.media_bytes = None;
                    self.media_confirm = false;
                    self.refresh(ctx, api);
                }
                Task::MediaActive(id) => {
                    if self.media_active["id"] == id {
                        self.media_active = value["job"].clone();
                    }
                }
                Task::MediaApply(id) | Task::MediaStop(id) => {
                    self.media_confirm = false;
                    self.request(
                        ctx,
                        api,
                        Task::MediaActive(id.clone()),
                        "GET",
                        format!("/api/media/jobs/{id}"),
                        vec![],
                        None,
                    );
                    self.refresh(ctx, api);
                }
                Task::Profile(kind) => {
                    let id = string(&value, "id");
                    self.profiles.insert(id.clone(), value);
                    if kind == "agent" {
                        self.adapter = id;
                    } else {
                        self.provider = id;
                    }
                    self.profile_json.clear();
                    self.profile_confirm = false;
                    self.worker_confirm = false;
                    self.notice="개인 프로필은 이 기기에만 등록되었습니다. 비밀 설정은 문서에 포함하지 않습니다".into();
                    self.refresh(ctx, api);
                }
                Task::ProfileRemove(id) => {
                    self.profiles.remove(&id);
                    self.refresh(ctx, api);
                }
                Task::WorkerStart(_) => {
                    let id = string(&value, "workerId");
                    if !id.is_empty() {
                        self.workers.insert(id, value);
                    }
                    self.worker_confirm = false;
                }
                Task::Worker(id) | Task::WorkerStop(id) => {
                    self.workers.insert(id, value);
                }
                Task::MediaBytes(_) => {}
            }
        }
        if self.last_poll.elapsed() > Duration::from_millis(1500) {
            self.refresh(ctx, api);
            if let Some(id) = self.active["id"].as_str().map(str::to_owned) {
                self.request(
                    ctx,
                    api,
                    Task::Active(id.clone()),
                    "GET",
                    format!("/api/agents/runs/{id}"),
                    vec![],
                    None,
                );
            }
            if !self.active["alternativeGroup"].is_null() {
                let group = self.active["alternativeGroup"].clone();
                for id in self
                    .runs
                    .iter()
                    .filter(|run| run["alternativeGroup"] == group)
                    .filter_map(|run| run["id"].as_str().map(str::to_owned))
                    .collect::<Vec<_>>()
                {
                    self.request(
                        ctx,
                        api,
                        Task::Active(id.clone()),
                        "GET",
                        format!("/api/agents/runs/{id}"),
                        vec![],
                        None,
                    );
                }
            }
            if let Some(id) = self.media_active["id"].as_str().map(str::to_owned) {
                self.request(
                    ctx,
                    api,
                    Task::MediaActive(id.clone()),
                    "GET",
                    format!("/api/media/jobs/{id}"),
                    vec![],
                    None,
                );
            }
            if let Some(device) = device {
                for id in self.workers.keys().cloned().collect::<Vec<_>>() {
                    self.device_request(
                        ctx,
                        device,
                        Task::Worker(id.clone()),
                        "GET",
                        format!("/api/canvases/{}/runtime/workers/{id}", self.scope.canvas),
                        None,
                    );
                }
            }
        }
    }
    fn choose(&mut self, value: Value) {
        self.active = value;
        self.groups.clear();
        self.preview = Value::Null;
        self.confirm_apply = false;
        self.worker_confirm = false;
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        api: &ApiClient,
        device: Option<&DeviceClient>,
        session: &mut DocumentSession,
    ) -> Result<(), String> {
        if api.endpoint() != session.api().endpoint()
            || api.auth().map(|a| &a.user.id) != session.api().auth().map(|a| &a.user.id)
        {
            self.close();
            return Err("에이전트와 현재 문서의 로그인·서버 범위가 다릅니다".into());
        }
        if session.status().connection == Connection::Denied {
            self.close();
            return Err("현재 문서 접근 권한이 회수되었습니다".into());
        }
        let device = device.filter(|client| {
            client.descriptor().owner_id == api.auth().map(|a| a.user.id.as_str()).unwrap_or("")
                && client.descriptor().authority.trim_end_matches('/')
                    == api.endpoint().trim_end_matches('/')
        });
        self.bind(api, device, session);
        let ctx = ui.ctx().clone();
        self.poll(&ctx, api, device);
        ui.label("기존 모델·구독·CLI·Skills를 재사용합니다. WorkAnything AI 중개료와 자동 유료 전환은 없습니다.");
        ui.horizontal(|ui| {
            ui.selectable_value(&mut self.tab, "agent".into(), "에이전트");
            ui.selectable_value(&mut self.tab, "media".into(), "미디어");
            ui.selectable_value(&mut self.tab, "connections".into(), "내 기기 연결");
            if ui.button("새로 고침").clicked() {
                self.refresh(&ctx, api);
            }
        });
        if !self.error.is_empty() {
            ui.colored_label(egui::Color32::from_rgb(180, 45, 45), &self.error);
            if ui.small_button("오류 안내 닫기").clicked() {
                self.error.clear();
            }
        }
        if !self.notice.is_empty() {
            ui.label(&self.notice);
        }
        if !self.pending.is_empty() {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.small("요청·저장 확인 중… 수동 편집과 협업은 계속 사용할 수 있습니다.");
            });
        }
        match self.tab.as_str() {
            "connections" => self.connections(ui, api, device),
            "media" => self.media(ui, api, device, session),
            _ => self.agent(ui, api, device, session),
        }
        Ok(())
    }
    fn connections(&mut self, ui: &mut Ui, api: &ApiClient, device: Option<&DeviceClient>) {
        let Some(device) = device else {
            ui.label("내 기기 실행을 먼저 연결하세요. 운영자 서버에서 대신 실행하지 않습니다.");
            return;
        };
        ui.label(format!(
            "실행 위치: 내 기기 {}",
            device.descriptor().device_id
        ));
        ui.horizontal(|ui| {
            if ui
                .selectable_value(&mut self.profile_kind, "agent".into(), "모델 / CLI 프로필")
                .changed()
            {
                self.profile_json = agent_profile();
                self.profile_confirm = false;
            }
            if ui
                .selectable_value(&mut self.profile_kind, "media".into(), "미디어 도구 프로필")
                .changed()
            {
                self.profile_json = media_profile();
                self.profile_confirm = false;
            }
        });
        ui.small("endpoint·command·keyEnv·개인 환경은 이 기기에만 둡니다. 실제 API 키는 개인 환경변수에서 읽고 공유 문서에 넣지 않습니다.");
        ui.horizontal(|ui| {
            if ui.button("개인 JSON 프로필 읽기").clicked() {
                if let Some(path) = rfd::FileDialog::new()
                    .add_filter("JSON", &["json"])
                    .pick_file()
                {
                    match read_file(&path, 65536) {
                        Ok(text) => {
                            self.profile_json = text;
                            self.profile_confirm = false;
                        }
                        Err(error) => self.error = error,
                    }
                }
            }
            if ui.button("기본 예제").clicked() {
                self.profile_json = if self.profile_kind == "agent" {
                    agent_profile()
                } else {
                    media_profile()
                };
                self.profile_confirm = false;
            }
        });
        if ui
            .add(
                egui::TextEdit::multiline(&mut self.profile_json)
                    .code_editor()
                    .desired_rows(12)
                    .desired_width(f32::INFINITY),
            )
            .changed()
        {
            self.profile_confirm = false;
        }
        ui.checkbox(
            &mut self.allow_process,
            "이 기기에서 검토한 로컬 실행 파일을 사용할 수 있도록 허용",
        );
        ui.checkbox(
            &mut self.profile_confirm,
            "프로필의 실행 대상·endpoint·요금·비밀 수명을 확인했습니다",
        );
        if ui
            .add_enabled(
                self.profile_confirm,
                egui::Button::new("내 기기에 프로필 등록"),
            )
            .clicked()
        {
            match serde_json::from_str::<Value>(&self.profile_json) {
                Ok(profile) => {
                    let kind = self.profile_kind.clone();
                    self.device_request(ui.ctx(),device,Task::Profile(kind.clone()),"POST",format!("/api/canvases/{}/runtime/workers/profile",self.scope.canvas),Some(json!({"kind":kind,"profile":profile,"allowProcess":self.allow_process,"confirm":true})));
                }
                Err(_) => self.error = "개인 프로필 JSON 형식을 확인하세요".into(),
            }
        }
        ui.separator();
        ui.label("등록된 개인 모델");
        for adapter in self.adapters.clone() {
            ui.horizontal(|ui| {
                ui.label(format!(
                    "{} · {} · {}",
                    string(&adapter, "label"),
                    string(&adapter, "model"),
                    string(&adapter, "transport")
                ));
                if ui.small_button("서버 목록에서 제거").clicked() {
                    let id = string(&adapter, "id");
                    self.request(
                        ui.ctx(),
                        api,
                        Task::AdapterRemove,
                        "DELETE",
                        format!("/api/agents/adapters/{id}"),
                        vec![],
                        None,
                    );
                }
            });
        }
        ui.small("개인 실행 프로필 전체를 해제하려면 내 기기 실행 연결을 해제하세요.");
        for (id, profile) in self.profiles.clone() {
            ui.horizontal(|ui| {
                ui.label(format!("이 기기 등록: {id}"));
                if ui.small_button("개인 프로필·worker 해제").clicked() {
                    self.device_request(
                        ui.ctx(),
                        device,
                        Task::ProfileRemove(id.clone()),
                        "DELETE",
                        format!(
                            "/api/canvases/{}/runtime/workers/profile/{id}",
                            self.scope.canvas
                        ),
                        None,
                    );
                }
            });
            json_view(ui, "검토한 개인 실행 파일·프로필 지문", &profile);
        }
        self.worker_list(ui, device);
    }
    fn agent(
        &mut self,
        ui: &mut Ui,
        api: &ApiClient,
        device: Option<&DeviceClient>,
        session: &DocumentSession,
    ) {
        let ctx = ui.ctx().clone();
        egui::CollapsingHeader::new("작업과 전달 문맥").default_open(true).show(ui,|ui|{
            ui.horizontal(|ui|{choice(ui,"agent-model","모델",&mut self.adapter,&self.adapters,"label");choice(ui,"agent-comparison","대안 모델",&mut self.comparison,&self.adapters,"label");});
            if let Some(adapter)=self.adapters.iter().find(|a|a["id"]==self.adapter){ui.small(format!("{} · {} · {}",string(adapter,"model"),string(adapter,"transport"),string(adapter,"device")));}
            ui.horizontal(|ui|{egui::ComboBox::from_id_salt("agent-mode").selected_text(&self.mode).show_ui(ui,|ui|{for value in ["edit","designToCode","codeToDesign"]{ui.selectable_value(&mut self.mode,value.into(),value);}});egui::ComboBox::from_id_salt("agent-reasoning").selected_text(if self.reasoning.is_empty(){"추론 수준 기본"}else{&self.reasoning}).show_ui(ui,|ui|{for(value,label)in[("","기본"),("low","낮음"),("medium","보통"),("high","높음")]{ui.selectable_value(&mut self.reasoning,value.into(),label);}});});
            ui.horizontal(|ui|{field(ui,"세션",&mut self.session_name);field(ui,"역할",&mut self.task_role);field(ui,"대안 역할",&mut self.comparison_role);});
            choice(ui,"agent-skill","선택 Skill",&mut self.skill,&self.skills,"name");
            ui.label("전달할 오브젝트를 직접 선택하세요. 연결된 정의·폰트·변수는 문맥 미리보기에서 함께 확인합니다.");
            egui::ScrollArea::vertical().id_salt("agent-objects").max_height(180.0).show(ui,|ui|{for object in &session.status().objects{let mut selected=self.selected.contains(&object.id);if ui.checkbox(&mut selected,format!("{} · {}",if object.title.is_empty(){&object.id}else{&object.title},object.kind)).changed(){if selected{if self.selected.len()<200{self.selected.insert(object.id.clone());}}else{self.selected.remove(&object.id);}self.context_reviewed=false;self.images.clear();}}});
            if ui.button("선택 문맥·참조 미리보기").clicked(){let ids=self.selected.iter().cloned().collect::<Vec<_>>();self.request(&ctx,api,Task::Context(ids.clone()),"POST","/api/agents/context".into(),vec![],Some(json!({"canvasId":self.scope.canvas,"ids":ids})));}
            if !self.context.is_null(){json_view(ui,"전달 문맥과 읽기 전용 참조",&self.context);
                if let Some(assets)=self.context["assets"].as_array(){for asset in assets {if asset["available"]==true&&matches!(asset["mime"].as_str(),Some("image/png"|"image/jpeg"|"image/webp")){if let Some(id)=asset["id"].as_str(){let mut selected=self.images.contains(id);if ui.checkbox(&mut selected,format!("이미지 원본 전달: {} · {}",asset["name"].as_str().unwrap_or(id),string(asset,"mime"))).changed(){if selected&&self.images.len()<4{self.images.insert(id.into());}else{self.images.remove(id);}self.context_reviewed=false;}}}}}
            }
            ui.horizontal(|ui|{
                if ui.add_enabled(self.files.len()<8,egui::Button::new("텍스트 파일 문맥 추가")).clicked(){
                    if let Some(path)=rfd::FileDialog::new().pick_file(){
                        match file_context(&path){Ok(file)=>{self.files.push(file);self.context_reviewed=false;},Err(error)=>self.error=error}
                    }
                }
                if ui.button("첨부 문맥 비우기").clicked(){self.files.clear();self.images.clear();self.context_reviewed=false;}
            });
            for file in self.files.clone(){ui.collapsing(format!("파일: {}",string(&file,"name")),|ui|{ui.monospace(string(&file,"text"));});}
            ui.checkbox(&mut self.context_reviewed,"이 오브젝트·참조·파일·이미지를 선택한 모델에 전달할 범위로 확인했습니다");
            ui.label("명시적인 작업 요청");ui.add(egui::TextEdit::multiline(&mut self.prompt).desired_rows(4).desired_width(f32::INFINITY));
            let ids=self.selected.iter().cloned().collect::<Vec<_>>();let scope_ready=self.context_reviewed&&self.context_ids==ids&&self.context["revision"]==session.status().revision&&session.status().connection==Connection::Online&&session.status().pending==0&&!self.prompt.trim().is_empty()&&!self.adapter.is_empty();
            ui.horizontal(|ui|{
                if ui.add_enabled(scope_ready,egui::Button::new("개인 작업 준비")).clicked(){self.create_run(ui.ctx(),api,false);}
                if ui.add_enabled(scope_ready&&!self.comparison.is_empty()&&self.comparison!=self.adapter,egui::Button::new("역할별 두 대안 준비")).clicked(){self.create_run(ui.ctx(),api,true);}
            });
            if !session.editable(){ui.small("내 기기의 개인 작업은 사용할 수 있습니다. 문서에 적용하려면 문서 편집 권한이 필요합니다.");}
        });
        egui::CollapsingHeader::new("Agent Skills").show(ui, |ui| {
            field(ui, "이름", &mut self.skill_name);
            ui.add(
                egui::TextEdit::multiline(&mut self.skill_body)
                    .desired_rows(5)
                    .desired_width(f32::INFINITY),
            );
            ui.add_enabled_ui(session.status().role=="admin"&&!self.project_id.is_empty(),|ui|{ui.checkbox(&mut self.share_skill,"프로젝트 구성원과 Skill 공유");});
            if session.status().role!="admin"{self.share_skill=false;}
            if ui
                .add_enabled(
                    !self.skill_name.trim().is_empty() && !self.skill_body.trim().is_empty(),
                    egui::Button::new(if self.share_skill{"프로젝트 Skill 등록"}else{"개인 Skill 등록"}),
                )
                .clicked()
            {
                self.request(
                    &ctx,
                    api,
                    Task::SkillSave,
                    "POST",
                    "/api/agents/skills".into(),
                    vec![],
                    Some(json!({"name":self.skill_name,"body":self.skill_body,"projectId":if self.share_skill{Some(self.project_id.clone())}else{None}})),
                );
            }
            for skill in self.skills.clone() {
                ui.collapsing(string(&skill, "name"), |ui| {
                    ui.monospace(string(&skill, "body"));
                    if ui.add_enabled(skill["owner"].as_str()==api.auth().map(|a|a.user.id.as_str()),egui::Button::new("내 Skill 제거")).clicked() {
                        let id = string(&skill, "id");
                        self.request(
                            ui.ctx(),
                            api,
                            Task::SkillRemove,
                            "DELETE",
                            format!("/api/agents/skills/{id}"),
                            vec![],
                            None,
                        );
                    }
                });
            }
        });
        ui.separator();
        ui.label("내 작업 · 이미 적용된 결과와 진행 중인 작업을 구분합니다");
        for run in self.runs.clone() {
            let id = string(&run, "id");
            if ui
                .selectable_label(
                    self.active["id"] == id,
                    format!(
                        "{} · {} · {}",
                        status(&string(&run, "status")),
                        string(&run, "taskRole"),
                        string(&run, "prompt")
                    ),
                )
                .clicked()
            {
                self.choose(run);
                self.request(
                    &ctx,
                    api,
                    Task::Active(id.clone()),
                    "GET",
                    format!("/api/agents/runs/{id}"),
                    vec![],
                    None,
                );
            }
        }
        if !self.active.is_null() {
            self.active_agent(ui, api, device, session);
        }
    }
    fn create_run(&mut self, ctx: &Context, api: &ApiClient, compare: bool) {
        let group = if compare {
            Some(uuid::Uuid::new_v4().to_string())
        } else {
            None
        };
        let adapters = if compare {
            vec![
                (self.adapter.clone(), self.task_role.clone()),
                (self.comparison.clone(), self.comparison_role.clone()),
            ]
        } else {
            vec![(self.adapter.clone(), self.task_role.clone())]
        };
        self.alternatives.clear();
        self.active = Value::Null;
        for (adapter, role) in adapters {
            let body = json!({"id":uuid::Uuid::new_v4().to_string(),"canvasId":self.scope.canvas,"adapterId":adapter,"prompt":self.prompt,"ids":self.selected.iter().cloned().collect::<Vec<_>>(),"imageIds":self.images.iter().cloned().collect::<Vec<_>>(),"files":self.files,"skillId":if self.skill.is_empty(){None}else{Some(self.skill.clone())},"mode":self.mode,"reasoning":if self.reasoning.is_empty(){None}else{Some(self.reasoning.clone())},"alternativeGroup":group,"sessionId":self.session_id,"sessionName":self.session_name,"taskRole":role});
            // Different create IDs must not share the request dedup key.
            self.pending.remove(&Task::Create.key());
            self.request(
                ctx,
                api,
                Task::Create,
                "POST",
                "/api/agents/runs".into(),
                vec![],
                Some(body),
            );
        }
    }
    fn active_agent(
        &mut self,
        ui: &mut Ui,
        api: &ApiClient,
        device: Option<&DeviceClient>,
        session: &DocumentSession,
    ) {
        let active = self.active.clone();
        let id = string(&active, "id");
        let state = string(&active, "status");
        ui.heading(format!(
            "{} · {}",
            status(&state),
            string(&active["adapter"], "label")
        ));
        ui.label(string(&active, "prompt"));
        ui.label(cost(&active));
        ui.small("실패·한도 초과 시 다른 모델이나 유료 API로 자동 전환하지 않습니다.");
        json_view(ui, "실제로 고정한 문맥", &active["context"]);
        if matches!(state.as_str(), "queued" | "running") {
            if let Some(device) = device {
                let profile = self
                    .profiles
                    .get(active["adapter"]["id"].as_str().unwrap_or(""))
                    .cloned();
                ui.label(format!(
                    "실행 위치: 내 기기 {} · 모델 {}",
                    device.descriptor().device_id,
                    string(&active["adapter"], "model")
                ));
                if let Some(profile) = &profile {
                    json_view(ui, "검토할 실제 실행 대상", profile);
                } else {
                    ui.label("이 기기 연결에서 개인 프로필을 먼저 등록하세요.");
                }
                ui.checkbox(
                    &mut self.worker_confirm,
                    "이 작업·모델·개인 프로필을 내 기기에서 실행합니다",
                );
                if ui
                    .add_enabled(
                        self.worker_confirm && state == "queued" && profile.is_some(),
                        egui::Button::new("내 기기에서 이 작업 실행"),
                    )
                    .clicked()
                {
                    self.device_request(ui.ctx(),device,Task::WorkerStart("agent".into()),"POST",format!("/api/canvases/{}/runtime/workers",self.scope.canvas),Some(json!({"kind":"agent","adapterId":active["adapter"]["id"],"runId":id,"configDigest":profile.as_ref().unwrap()["configDigest"],"confirm":true})));
                }
            } else {
                ui.label("내 기기 실행을 연결해야 모델을 실행할 수 있습니다.");
            }
            if ui.button("이 작업 중단").clicked() {
                self.request(
                    ui.ctx(),
                    api,
                    Task::Stop(id.clone()),
                    "POST",
                    format!("/api/agents/runs/{id}/stop"),
                    vec![],
                    None,
                );
            }
        }
        if !active["alternativeGroup"].is_null() {
            let group = active["alternativeGroup"].clone();
            ui.collapsing("같은 요청의 대안 나란히 비교", |ui| {
                let alternatives = self
                    .alternatives
                    .iter()
                    .filter(|run| run["alternativeGroup"] == group)
                    .cloned()
                    .collect::<Vec<_>>();
                ui.columns(alternatives.len().clamp(1, 3), |columns| {
                    let count = columns.len();
                    for (index, run) in alternatives.iter().enumerate() {
                        let ui = &mut columns[index % count];
                        ui.strong(format!(
                            "{} · {}",
                            string(run, "taskRole"),
                            string(&run["adapter"], "model")
                        ));
                        ui.label(status(&string(run, "status")));
                        ui.label(string(&run["proposal"], "summary"));
                        json_view(ui, "이 대안의 실제 결과", &run["proposal"]["operations"]);
                        if ui.button("이 대안 검토").clicked() {
                            let id = string(run, "id");
                            self.choose(run.clone());
                            self.request(
                                ui.ctx(),
                                api,
                                Task::Active(id.clone()),
                                "GET",
                                format!("/api/agents/runs/{id}"),
                                vec![],
                                None,
                            );
                        }
                    }
                });
            });
        }
        if !active["proposal"].is_null() {
            ui.label(string(&active["proposal"], "summary"));
            let operations = active["proposal"]["operations"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let available = proposal_groups(&operations);
            let applied = active["appliedGroups"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            ui.horizontal(|ui| {
                if ui.button("미적용 변경 모두 선택").clicked() {
                    self.groups = available
                        .iter()
                        .filter(|id| !applied.iter().any(|v| v == id.as_str()))
                        .cloned()
                        .collect();
                    self.preview = Value::Null;
                    self.confirm_apply = false;
                }
                if ui.button("선택 비우기").clicked() {
                    self.groups.clear();
                    self.preview = Value::Null;
                    self.confirm_apply = false;
                }
            });
            for group in available {
                let mut selected = self.groups.contains(&group);
                let already = applied.iter().any(|v| v == &group);
                if ui
                    .add_enabled(
                        !already,
                        egui::Checkbox::new(
                            &mut selected,
                            format!("{}{}", group, if already { " · 이미 적용됨" } else { "" }),
                        ),
                    )
                    .changed()
                {
                    if selected {
                        self.groups.insert(group);
                    } else {
                        self.groups.remove(&group);
                    }
                    self.preview = Value::Null;
                    self.confirm_apply = false;
                }
            }
            json_view(
                ui,
                "모델 원본 제안 · 아직 문서에 자동 적용하지 않음",
                &active["proposal"],
            );
            let writable = session.editable()
                && session.status().connection == Connection::Online
                && session.status().pending == 0;
            if ui
                .add_enabled(
                    writable && !self.groups.is_empty(),
                    egui::Button::new("선택한 변경의 현재 diff 검토"),
                )
                .clicked()
            {
                self.request(
                    ui.ctx(),
                    api,
                    Task::Preview(id.clone()),
                    "POST",
                    format!("/api/agents/runs/{id}/preview"),
                    vec![],
                    Some(json!({"groups":self.groups.iter().cloned().collect::<Vec<_>>()})),
                );
            }
            if !self.preview.is_null() {
                json_view(ui, "적용 전/후 차이", &self.preview["changes"]);
                ui.small(format!(
                    "검토 revision: {}",
                    string(&self.preview, "revision")
                ));
                ui.checkbox(
                    &mut self.confirm_apply,
                    "검토한 변경만 현재 문서에 적용합니다",
                );
                if ui
                    .add_enabled(
                        writable && self.confirm_apply,
                        egui::Button::new("선택한 제안 적용"),
                    )
                    .clicked()
                {
                    self.request(ui.ctx(),api,Task::Apply(id.clone()),"POST",format!("/api/agents/runs/{id}/apply"),vec![],Some(json!({"groups":self.preview["groups"],"expectedRevision":self.preview["revision"],"previewHash":self.preview["previewHash"],"idempotencyKey":uuid::Uuid::new_v4().to_string(),"confirm":true})));
                }
            }
            json_view(ui, "실행 단계·도구·사용량", &active["proposal"]["events"]);
        }
        if let Some(device) = device {
            self.worker_list(ui, device);
        }
    }
    fn media(
        &mut self,
        ui: &mut Ui,
        api: &ApiClient,
        device: Option<&DeviceClient>,
        session: &DocumentSession,
    ) {
        ui.label("배경 제거·벡터화·기존 생성 도구를 사용합니다. 원본 첨부는 보존하고 결과는 개인 미리보기 뒤에만 공유합니다.");
        choice(
            ui,
            "media-provider",
            "개인 도구",
            &mut self.provider,
            &self.providers,
            "label",
        );
        if let Some(provider) = self
            .providers
            .iter()
            .find(|p| p["id"] == self.provider)
            .cloned()
        {
            ui.small(format!(
                "{} · {} · 비용 {}",
                string(&provider, "engine"),
                string(&provider, "device"),
                string(&provider, "usageCost")
            ));
            let operations = provider["operations"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            if !operations.iter().any(|op| op == &self.media_operation) {
                self.media_operation = operations
                    .first()
                    .and_then(Value::as_str)
                    .unwrap_or("generate")
                    .into();
            }
            egui::ComboBox::from_id_salt("media-operation")
                .selected_text(media_label(&self.media_operation))
                .show_ui(ui, |ui| {
                    for op in operations.iter().filter_map(Value::as_str) {
                        ui.selectable_value(&mut self.media_operation, op.into(), media_label(op));
                    }
                });
        }
        egui::ComboBox::from_id_salt("media-source")
            .selected_text(if self.media_source.is_empty() {
                "원본 이미지 선택"
            } else {
                &self.media_source
            })
            .show_ui(ui, |ui| {
                for object in session
                    .status()
                    .objects
                    .iter()
                    .filter(|o| o.kind == "image")
                {
                    ui.selectable_value(
                        &mut self.media_source,
                        object.id.clone(),
                        if object.title.is_empty() {
                            &object.id
                        } else {
                            &object.title
                        },
                    );
                }
            });
        ui.add(
            egui::TextEdit::multiline(&mut self.media_prompt)
                .hint_text("생성 요청")
                .desired_rows(3)
                .desired_width(f32::INFINITY),
        );
        ui.horizontal(|ui| {
            egui::ComboBox::from_id_salt("media-size")
                .selected_text(self.dimension.to_string())
                .show_ui(ui, |ui| {
                    for size in [256, 512, 1024, 2048] {
                        ui.selectable_value(&mut self.dimension, size, size.to_string());
                    }
                });
            egui::ComboBox::from_id_salt("media-color")
                .selected_text(&self.color_mode)
                .show_ui(ui, |ui| {
                    for mode in ["color", "binary"] {
                        ui.selectable_value(&mut self.color_mode, mode.into(), mode);
                    }
                });
        });
        let ready = !self.provider.is_empty()
            && session.status().connection == Connection::Online
            && (if self.media_operation == "generate" {
                !self.media_prompt.trim().is_empty()
            } else {
                !self.media_source.is_empty()
            });
        if ui
            .add_enabled(ready, egui::Button::new("개인 가공 작업 준비"))
            .clicked()
        {
            self.request(ui.ctx(),api,Task::MediaCreate,"POST","/api/media/jobs".into(),vec![],Some(json!({"canvasId":self.scope.canvas,"providerId":self.provider,"operation":self.media_operation,"sourceObjectId":if self.media_source.is_empty(){None}else{Some(self.media_source.clone())},"prompt":self.media_prompt,"options":{"maxDimension":self.dimension,"colorMode":self.color_mode}})));
        }
        for job in self.media_jobs.clone() {
            let id = string(&job, "id");
            if ui
                .selectable_label(
                    self.media_active["id"] == id,
                    format!(
                        "{} · {}",
                        media_label(&string(&job, "operation")),
                        status(&string(&job, "status"))
                    ),
                )
                .clicked()
            {
                self.media_active = job;
                self.media_bytes = None;
                self.media_confirm = false;
                self.request(
                    ui.ctx(),
                    api,
                    Task::MediaActive(id.clone()),
                    "GET",
                    format!("/api/media/jobs/{id}"),
                    vec![],
                    None,
                );
            }
        }
        if self.media_active.is_null() {
            return;
        }
        let job = self.media_active.clone();
        let id = string(&job, "id");
        let job_status = string(&job, "status");
        ui.heading(format!(
            "{} · {}",
            media_label(&string(&job, "operation")),
            status(&job_status)
        ));
        json_view(ui, "실행 도구·원본·옵션과 실제 결과", &job);
        if job_status == "queued" {
            if let Some(device) = device {
                let profile = self
                    .profiles
                    .get(job["input"]["provider"]["id"].as_str().unwrap_or(""))
                    .cloned();
                if let Some(profile) = &profile {
                    json_view(ui, "검토할 실제 실행 대상", profile);
                }
                ui.checkbox(
                    &mut self.worker_confirm,
                    "검토한 이 가공 작업만 내 기기에서 실행합니다",
                );
                ui.checkbox(
                    &mut self.allow_provider_cost,
                    "선택한 외부 도구 자체의 제공자 요금이 발생할 수 있음을 확인했습니다",
                );
                if ui
                    .add_enabled(
                        self.worker_confirm && profile.is_some(),
                        egui::Button::new("내 기기에서 이 가공 실행"),
                    )
                    .clicked()
                {
                    self.device_request(ui.ctx(),device,Task::WorkerStart("media".into()),"POST",format!("/api/canvases/{}/runtime/workers",self.scope.canvas),Some(json!({"kind":"media","providerId":job["input"]["provider"]["id"],"jobId":id,"configDigest":profile.as_ref().unwrap()["configDigest"],"allowProviderCost":self.allow_provider_cost,"confirm":true})));
                }
            }
        }
        if job_status == "awaiting-external" {
            ui.label("선택한 기존 외부 도구가 만든 실제 파일을 직접 제출하세요. WorkAnything에서 자동으로 과금 도구를 호출하지 않습니다.");
            if ui.button("외부 도구의 생성 이미지 제출").clicked() {
                if let Some(path) = rfd::FileDialog::new()
                    .add_filter("이미지", &["png", "jpg", "jpeg", "webp", "svg"])
                    .pick_file()
                {
                    match media_file(&path) {
                        Ok((mime, bytes)) => {
                            use base64::Engine as _;
                            self.request(ui.ctx(),api,Task::MediaActive(id.clone()),"POST",format!("/api/media/jobs/{id}/result"),vec![],Some(json!({"mime":mime,"bytesBase64":base64::engine::general_purpose::STANDARD.encode(bytes),"engine":"사용자가 선택한 외부 도구"})));
                        }
                        Err(error) => self.error = error,
                    }
                }
            }
        }
        if job_status == "ready" || job_status == "applied" {
            if ui.button("개인 결과 미리보기 읽기").clicked() {
                self.fetch_media(ui.ctx(), api, &id);
            }
            if let Some((loaded, bytes, mime)) = &self.media_bytes {
                if loaded == &id {
                    let extension = if mime == "image/svg+xml" {
                        "svg"
                    } else {
                        "png"
                    };
                    ui.add(
                        egui::Image::from_bytes(
                            format!("bytes://media-{id}.{extension}"),
                            bytes.clone(),
                        )
                        .fit_to_exact_size(egui::vec2(260.0, 200.0))
                        .maintain_aspect_ratio(true),
                    );
                    ui.label(format!("개인 결과 {} bytes · {}", bytes.len(), mime));
                    if ui.button("미리 본 결과 파일로 저장").clicked() {
                        if let Some(path) = rfd::FileDialog::new()
                            .set_file_name(format!("media-{id}.{extension}"))
                            .save_file()
                        {
                            if std::fs::write(path, bytes).is_err() {
                                self.error = "결과 파일을 저장하지 못했습니다".into();
                            }
                        }
                    }
                }
            }
            ui.checkbox(
                &mut self.media_confirm,
                "미리 본 결과를 새 이미지로 현재 문서에 게시합니다",
            );
            let write = session.editable()
                && session.status().connection == Connection::Online
                && session.status().pending == 0;
            if ui
                .add_enabled(
                    write
                        && self.media_confirm
                        && self
                            .media_bytes
                            .as_ref()
                            .is_some_and(|(loaded, _, _)| loaded == &id)
                        && job_status == "ready",
                    egui::Button::new("미리 본 결과 문서에 적용"),
                )
                .clicked()
            {
                self.request(ui.ctx(),api,Task::MediaApply(id.clone()),"POST",format!("/api/media/jobs/{id}/apply"),vec![],Some(json!({"confirm":true,"expectedRevision":job["currentRevision"],"idempotencyKey":uuid::Uuid::new_v4().to_string()})));
            }
        }
        if !matches!(job_status.as_str(), "applied" | "stopped")
            && ui.button("이 가공 작업 중단").clicked()
        {
            self.request(
                ui.ctx(),
                api,
                Task::MediaStop(id.clone()),
                "POST",
                format!("/api/media/jobs/{id}/stop"),
                vec![],
                None,
            );
        }
        if let Some(device) = device {
            self.worker_list(ui, device);
        }
    }
    fn fetch_media(&mut self, ctx: &Context, api: &ApiClient, id: &str) {
        let task = Task::MediaBytes(id.into());
        if !self.pending.insert(task.key()) {
            return;
        }
        let api = api.clone();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        let path = format!("/api/media/jobs/{id}/file");
        std::thread::spawn(move || {
            let result = api
                .bytes(&path, 8 * 1024 * 1024)
                .map(|(bytes, mime)| Payload::Bytes(bytes, mime))
                .map_err(|e| e.to_string());
            let _ = tx.send(Event {
                epoch,
                task,
                result,
            });
            ctx.request_repaint();
        });
    }
    fn worker_list(&mut self, ui: &mut Ui, device: &DeviceClient) {
        for (id, worker) in self.workers.clone() {
            ui.horizontal(|ui| {
                ui.label(format!(
                    "내 기기 worker {} · {}",
                    id,
                    status(&string(&worker, "status"))
                ));
                if ui.small_button("worker 종료").clicked() {
                    self.device_request(
                        ui.ctx(),
                        device,
                        Task::WorkerStop(id.clone()),
                        "DELETE",
                        format!("/api/canvases/{}/runtime/workers/{id}", self.scope.canvas),
                        None,
                    );
                }
            });
            json_view(ui, "worker 실제 실행 결과", &worker);
        }
    }
}
impl Drop for AgentPanel {
    fn drop(&mut self) {
        if let Some(client) = self.bound_device.take() {
            for id in self.workers.keys() {
                let client = client.clone();
                let path = format!("/api/canvases/{}/runtime/workers/{id}", self.scope.canvas);
                std::thread::spawn(move || {
                    let _ = client.request("DELETE", &path, None);
                });
            }
        }
    }
}

fn array(value: &Value, key: &str) -> Vec<Value> {
    value[key].as_array().cloned().unwrap_or_default()
}
fn string(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().into()
}
fn field(ui: &mut Ui, label: &str, value: &mut String) {
    ui.label(label);
    ui.add(egui::TextEdit::singleline(value).desired_width(130.0));
}
fn choice(ui: &mut Ui, id: &str, label: &str, selected: &mut String, items: &[Value], name: &str) {
    let text = items
        .iter()
        .find(|v| v["id"] == *selected)
        .map(|v| string(v, name))
        .unwrap_or_else(|| "선택 안 함".into());
    egui::ComboBox::from_id_salt(id)
        .selected_text(format!("{label}: {text}"))
        .show_ui(ui, |ui| {
            ui.selectable_value(selected, String::new(), "선택 안 함");
            for item in items {
                ui.selectable_value(selected, string(item, "id"), string(item, name));
            }
        });
}
fn json_view(ui: &mut Ui, label: &str, value: &Value) {
    ui.collapsing(label, |ui| {
        let pretty = serde_json::to_string_pretty(value).unwrap_or_default();
        let mut end = pretty.len().min(32768);
        while !pretty.is_char_boundary(end) {
            end -= 1;
        }
        if end < pretty.len() {
            ui.label("화면에는 앞부분을 표시합니다. 원문 전체는 그대로 보존됩니다.");
            if ui.button("전체 JSON 복사").clicked() {
                ui.ctx().copy_text(pretty.clone());
            }
        }
        egui::ScrollArea::vertical()
            .id_salt(label)
            .max_height(240.0)
            .show(ui, |ui| {
                ui.monospace(&pretty[..end]);
            });
    });
}
fn proposal_groups(operations: &[Value]) -> BTreeSet<String> {
    operations
        .iter()
        .filter_map(|op| op["object"]["id"].as_str().or_else(|| op["id"].as_str()))
        .map(str::to_owned)
        .collect()
}
fn cost(run: &Value) -> String {
    let usage = &run["proposal"]["usage"];
    let values = (
        usage["prompt_tokens"].as_f64(),
        usage["completion_tokens"].as_f64(),
        run["adapter"]["inputRate"].as_f64(),
        run["adapter"]["outputRate"].as_f64(),
    );
    if let (Some(input), Some(output), Some(input_rate), Some(output_rate)) = values {
        format!("입력 {input:.0} · 출력 {output:.0} tokens · 개인 설정 요율 추정 ${:.6} USD · 앱 AI 중개료 없음",(input*input_rate+output*output_rate)/1_000_000.0)
    } else {
        "외부 제공자 비용 미확인 · WorkAnything AI 중개료 없음".into()
    }
}
fn status(value: &str) -> &str {
    match value {
        "queued" => "내 기기 실행 대기",
        "running" => "내 기기에서 실행 중",
        "review" => "제안 검토",
        "partial" => "일부 적용됨",
        "applied" => "문서 적용됨",
        "stopped" => "중단됨",
        "failed" => "실패 · 자동 전환 없음",
        "interrupted" => "연결 중단 · 자동 재실행 없음",
        "ready" => "개인 미리보기 준비",
        "awaiting-external" => "외부 생성 파일 대기",
        "completed" => "실행 완료",
        _ => value,
    }
}
fn media_label(value: &str) -> &str {
    match value {
        "remove-background" => "배경 제거",
        "vectorize" => "벡터화",
        "generate" => "이미지 생성",
        _ => value,
    }
}
fn read_file(path: &Path, limit: u64) -> Result<String, String> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| "개인 파일을 읽지 못했습니다")?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > limit {
        return Err("일반 파일과 크기 제한을 확인하세요".into());
    }
    std::fs::read_to_string(path).map_err(|_| "UTF-8 텍스트 파일을 선택하세요".into())
}
fn file_context(path: &Path) -> Result<Value, String> {
    let text = read_file(path, 65536)?;
    let name = path
        .file_name()
        .and_then(|v| v.to_str())
        .ok_or("파일 이름을 확인하세요")?;
    Ok(json!({"name":name,"text":text}))
}
fn media_file(path: &Path) -> Result<(String, Vec<u8>), String> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| "개인 결과 파일을 읽지 못했습니다")?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > 8 * 1024 * 1024 {
        return Err("8MiB 이하 일반 이미지 파일을 선택하세요".into());
    }
    let mime = match path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err("PNG/JPEG/WebP/SVG 파일을 선택하세요".into()),
    };
    Ok((
        mime.into(),
        std::fs::read(path).map_err(|_| "개인 결과 파일을 읽지 못했습니다")?,
    ))
}
fn agent_profile() -> String {
    serde_json::to_string_pretty(&json!({"id":"my-model","label":"내 모델","model":"default","transport":"local-http","endpoint":"http://127.0.0.1:8080/v1/chat/completions","keyEnv":null,"vision":false,"reasoning":false,"structuredJson":false,"timeoutSeconds":120,"maxTokens":2048})).unwrap()
}
fn media_profile() -> String {
    serde_json::to_string_pretty(&json!({"id":"my-media","label":"내 이미지 도구","kind":"worker","operations":["remove-background","vectorize"],"engine":"개인 도구","device":"내 기기","usageCost":"local-compute","command":"/absolute/path/to/tool","args":[],"env":{},"files":[]})).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unknown_cost_stays_unknown_and_groups_are_object_scoped() {
        assert!(cost(&json!({"proposal":{"usage":{}},"adapter":{}})).contains("미확인"));
        let groups = proposal_groups(&[
            json!({"type":"create","object":{"id":"a"}}),
            json!({"type":"patch","id":"b"}),
            json!({"type":"textInsert","id":"b"}),
        ]);
        assert_eq!(groups, BTreeSet::from(["a".into(), "b".into()]));
    }
    #[test]
    fn connection_templates_do_not_contain_auth_tokens() {
        for raw in [agent_profile(), media_profile()] {
            let value: Value = serde_json::from_str(&raw).unwrap();
            assert!(value.get("token").is_none());
            assert!(value.get("password").is_none());
        }
        assert_ne!(
            Task::Active("a".into()).key(),
            Task::Active("b".into()).key()
        );
    }

    #[test]
    #[ignore = "requires two explicit real local models and built server/CLI; task verify:rust-agent-panel"]
    fn real_models_and_media_api() {
        use sha2::Digest;
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
            thread,
        };
        use wa_device::{DeviceConfig, DeviceService};
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        fn wait(mut ready: impl FnMut() -> bool) {
            let started = Instant::now();
            while !ready() {
                assert!(
                    started.elapsed() < Duration::from_secs(60),
                    "private fixture timed out"
                );
                thread::sleep(Duration::from_millis(30));
            }
        }
        fn pump(
            panel: &mut AgentPanel,
            ctx: &Context,
            api: &ApiClient,
            device: &DeviceClient,
            ready: impl Fn(&AgentPanel) -> bool,
        ) {
            let started = Instant::now();
            loop {
                panel.poll(ctx, api, Some(device));
                assert!(panel.error.is_empty(), "panel API error: {}", panel.error);
                if ready(panel) {
                    break;
                }
                assert!(
                    started.elapsed() < Duration::from_secs(90),
                    "panel request timed out"
                );
                thread::sleep(Duration::from_millis(40));
            }
        }
        let models = [
            std::env::var("WA_NATIVE_MODEL_A").expect("explicit local model A endpoint"),
            std::env::var("WA_NATIVE_MODEL_B").expect("explicit local model B endpoint"),
        ];
        for endpoint in &models {
            let parsed = url::Url::parse(endpoint).unwrap();
            assert_eq!(parsed.host_str(), Some("127.0.0.1"));
            assert_eq!(parsed.scheme(), "http");
        }
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let server = root.join("target/debug/wa-server");
        assert!(server.is_file());
        assert!(root.join("target/debug/wa").is_file());
        let temp = tempfile::tempdir().unwrap();
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        drop(socket);
        let endpoint = format!("http://{address}");
        let child = Command::new(&server)
            .args(["--bind", &address.to_string(), "--data-dir"])
            .arg(temp.path().join("authority"))
            .arg("--web-dir")
            .arg(temp.path().join("no-web"))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let _server = Owned(child);
        let anonymous = ApiClient::new(&endpoint).unwrap();
        wait(|| anonymous.request("GET", "/api/health", None).is_ok());
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let owner = anonymous.authenticated(
            anonymous
                .register("Fixture owner", "owner@rust-agent.invalid", &password, None)
                .unwrap(),
        );
        let auth = anonymous
            .register(
                "Native editor",
                "editor@rust-agent.invalid",
                &password,
                None,
            )
            .unwrap();
        assert!(!auth.user.server_admin);
        let api = anonymous.authenticated(auth.clone());
        let project = owner
            .create_project("Private native agent verification")
            .unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        owner
            .set_member(&project, "editor@rust-agent.invalid", "editor")
            .unwrap();
        let canvas = owner.create_canvas(&project, "Rust agent API").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let source = temp.path().join("source.png");
        image::RgbaImage::from_fn(64, 64, |x, _| {
            if x < 32 {
                image::Rgba([255, 0, 0, 255])
            } else {
                image::Rgba([0, 255, 0, 255])
            }
        })
        .save(&source)
        .unwrap();
        let asset = api.upload_asset(&project, &source).unwrap()["asset"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let objects = [
            json!({"id":"one","kind":"note","x":0,"y":0,"width":200,"height":100,"title":"One","text":"Preserve first body"}),
            json!({"id":"two","kind":"note","x":300,"y":0,"width":200,"height":100,"title":"Two","text":"Preserve second body"}),
            json!({"id":"source-image","kind":"image","x":0,"y":200,"width":64,"height":64,"data":{"url":format!("/api/assets/{asset}")}}),
        ];
        api.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"expectedRevision":null,"operations":objects.iter().map(|o|json!({"type":"create","object":o})).collect::<Vec<_>>()}))).unwrap();
        let mut session =
            DocumentSession::open(api.clone(), &canvas, temp.path().join("cache")).unwrap();
        wait(|| {
            session.poll();
            session.status().connection == Connection::Online && session.status().objects.len() == 3
        });
        let mut device = DeviceService::start(DeviceConfig {
            authority: endpoint.clone(),
            token: auth.token.clone(),
            profile_dir: temp.path().join("device"),
            workspace_root: None,
            server_binary: server,
            label: "Native fixture device".into(),
        })
        .unwrap();
        let client = device.client();
        let ctx = Context::default();
        let mut panel = AgentPanel::default();
        panel.bind(&api, Some(&client), &session);
        let runtime = format!("/api/canvases/{canvas}/runtime/workers");
        let mut profiles = vec![];
        for (index, endpoint) in models.iter().enumerate() {
            let model: Value = reqwest::blocking::get(format!("{endpoint}/models"))
                .unwrap()
                .json()
                .unwrap();
            let model = model["data"][0]["id"]
                .as_str()
                .expect("explicit local model identity");
            panel.device_request(&ctx,&client,Task::Profile("agent".into()),"POST",format!("{runtime}/profile"),Some(json!({"kind":"agent","confirm":true,"allowProcess":false,"profile":{"id":format!("native-model-{index}"),"label":format!("Real local model {index}"),"model":model,"transport":"local-http","endpoint":format!("{endpoint}/chat/completions"),"structuredJson":true,"timeoutSeconds":120,"maxTokens":1024}})));
            pump(&mut panel, &ctx, &api, &client, |p| {
                p.profiles.len() == index + 1
            });
            profiles.push(panel.adapter.clone());
        }
        panel.adapter = profiles[0].clone();
        panel.comparison = profiles[1].clone();
        panel.selected = BTreeSet::from(["one".into(), "two".into()]);
        let ids = panel.selected.iter().cloned().collect::<Vec<_>>();
        panel.request(
            &ctx,
            &api,
            Task::Context(ids.clone()),
            "POST",
            "/api/agents/context".into(),
            vec![],
            Some(json!({"canvasId":canvas,"ids":ids})),
        );
        pump(&mut panel, &ctx, &api, &client, |p| !p.context.is_null());
        assert_eq!(panel.context["editableIds"].as_array().unwrap().len(), 2);
        panel.prompt="Set the title of object one to Ready for review. Set the title of object two to Deferred change. Return two edits, field title only.".into();
        panel.create_run(&ctx, &api, true);
        pump(&mut panel, &ctx, &api, &client, |p| {
            p.alternatives.len() == 2
        });
        let runs = panel.alternatives.clone();
        for run in &runs {
            let id = run["id"].as_str().unwrap();
            let profile = panel
                .profiles
                .get(run["adapter"]["id"].as_str().unwrap())
                .unwrap()
                .clone();
            let before = panel.workers.len();
            panel.device_request(&ctx,&client,Task::WorkerStart("agent".into()),"POST",runtime.clone(),Some(json!({"kind":"agent","adapterId":run["adapter"]["id"],"runId":id,"configDigest":profile["configDigest"],"confirm":true})));
            pump(&mut panel, &ctx, &api, &client, |p| {
                p.workers.len() > before
            });
        }
        let mut actual_runs = vec![];
        for run in &runs {
            let id = run["id"].as_str().unwrap();
            wait(|| {
                let value = api
                    .request("GET", &format!("/api/agents/runs/{id}"), None)
                    .unwrap();
                assert_ne!(
                    value["status"], "failed",
                    "actual local model failed: {}",
                    value["proposal"]["errorCode"]
                );
                value["status"] == "review"
            });
            actual_runs.push(
                api.request("GET", &format!("/api/agents/runs/{id}"), None)
                    .unwrap(),
            );
        }
        for run in &actual_runs {
            assert_eq!(
                proposal_groups(run["proposal"]["operations"].as_array().unwrap()),
                BTreeSet::from(["one".into(), "two".into()]),
                "real models must propose both groups before partial selection"
            );
        }
        assert_eq!(
            api.canvas(&canvas).unwrap()["objects"][0]["title"],
            "One",
            "model proposal must not auto-apply"
        );
        panel.choose(actual_runs[0].clone());
        panel.groups = BTreeSet::from(["one".into()]);
        let first = string(&panel.active, "id");
        panel.request(
            &ctx,
            &api,
            Task::Preview(first.clone()),
            "POST",
            format!("/api/agents/runs/{first}/preview"),
            vec![],
            Some(json!({"groups":["one"]})),
        );
        pump(&mut panel, &ctx, &api, &client, |p| !p.preview.is_null());
        let reviewed = panel.preview.clone();
        assert_eq!(reviewed["groups"], json!(["one"]));
        panel.request(&ctx,&api,Task::Apply(first.clone()),"POST",format!("/api/agents/runs/{first}/apply"),vec![],Some(json!({"groups":reviewed["groups"],"expectedRevision":reviewed["revision"],"previewHash":reviewed["previewHash"],"idempotencyKey":uuid::Uuid::new_v4().to_string(),"confirm":true})));
        pump(&mut panel, &ctx, &api, &client, |p| {
            p.notice.contains("서버 적용")
        });
        let document = api.canvas(&canvas).unwrap();
        let one = document["objects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["id"] == "one")
            .unwrap();
        let two = document["objects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["id"] == "two")
            .unwrap();
        assert_ne!(one["title"], "One");
        assert_eq!(two["title"], "Two");
        let python = root.join(".cache/media/venv/bin/python");
        let tool = root.join("scripts/media/worker.py");
        assert!(python.is_file(), "explicit existing media setup required");
        assert!(tool.is_file());
        let tool_hash = format!("{:x}", sha2::Sha256::digest(std::fs::read(&tool).unwrap()));
        panel.device_request(&ctx,&client,Task::Profile("media".into()),"POST",format!("{runtime}/profile"),Some(json!({"kind":"media","confirm":true,"allowProcess":true,"profile":{"id":"native-vtracer","label":"Actual vtracer CPU","kind":"worker","operations":["vectorize"],"engine":"vtracer-0.6.12/cpu","device":"native","usageCost":"local-compute","command":python,"args":[tool],"files":[{"path":tool,"sha256":tool_hash}]}})));
        pump(&mut panel, &ctx, &api, &client, |p| {
            !p.provider.is_empty() && p.profiles.contains_key(&p.provider)
        });
        let provider = panel.provider.clone();
        panel.request(&ctx,&api,Task::MediaCreate,"POST","/api/media/jobs".into(),vec![],Some(json!({"canvasId":canvas,"providerId":provider,"operation":"vectorize","sourceObjectId":"source-image","options":{"maxDimension":256,"colorMode":"color"}})));
        pump(&mut panel, &ctx, &api, &client, |p| {
            !p.media_active.is_null()
        });
        let job = string(&panel.media_active, "id");
        let profile = panel.profiles[&provider].clone();
        let before = panel.workers.len();
        panel.device_request(&ctx,&client,Task::WorkerStart("media".into()),"POST",runtime.clone(),Some(json!({"kind":"media","providerId":provider,"jobId":job,"configDigest":profile["configDigest"],"confirm":true})));
        pump(&mut panel, &ctx, &api, &client, |p| {
            p.workers.len() > before
        });
        wait(|| {
            let value = api
                .request("GET", &format!("/api/media/jobs/{job}"), None)
                .unwrap();
            assert_ne!(value["job"]["status"], "failed", "actual vtracer failed");
            value["job"]["status"] == "ready"
        });
        panel.request(
            &ctx,
            &api,
            Task::MediaActive(job.clone()),
            "GET",
            format!("/api/media/jobs/{job}"),
            vec![],
            None,
        );
        pump(&mut panel, &ctx, &api, &client, |p| {
            p.media_active["status"] == "ready"
        });
        panel.fetch_media(&ctx, &api, &job);
        pump(&mut panel, &ctx, &api, &client, |p| p.media_bytes.is_some());
        let (_, bytes, mime) = panel.media_bytes.as_ref().unwrap();
        assert_eq!(mime, "image/svg+xml");
        assert!(String::from_utf8_lossy(bytes).contains("<svg"));
        let count = document["objects"].as_array().unwrap().len();
        assert_eq!(
            api.canvas(&canvas).unwrap()["objects"]
                .as_array()
                .unwrap()
                .len(),
            count,
            "private media must not auto-publish"
        );
        let revision = panel.media_active["currentRevision"].clone();
        panel.request(&ctx,&api,Task::MediaApply(job.clone()),"POST",format!("/api/media/jobs/{job}/apply"),vec![],Some(json!({"confirm":true,"expectedRevision":revision,"idempotencyKey":uuid::Uuid::new_v4().to_string()})));
        pump(&mut panel, &ctx, &api, &client, |p| {
            p.media_active["status"] == "applied"
        });
        assert_eq!(
            api.canvas(&canvas).unwrap()["objects"]
                .as_array()
                .unwrap()
                .len(),
            count + 1
        );
        panel.close();
        device.shutdown();
        let models =
            std::fs::read_to_string(root.join("scripts/agents/local-models.lock.json")).unwrap();
        let result = json!({"schema":1,"success":true,"scope":"actual Rust AgentPanel background API plus two real local Qwen models and CPU vtracer; native pointer/IME interaction is separate","models":serde_json::from_str::<Value>(&models).unwrap()["models"],"cases":["private non-admin device model profiles","explicit scoped context review","two real local models with distinct worker profiles","proposal remains private before apply","object-group partial preview and CAS apply","deferred other-object change preserved","real device CPU vtracer with pinned worker source","private SVG byte preview before document publish","explicit media CAS apply","owned worker and private profile cleanup"],"agentPanelSourceSha256":format!("{:x}",sha2::Sha256::digest(include_bytes!("agent_panel.rs")))});
        let output = std::env::var_os("WA_NATIVE_AGENT_EVIDENCE")
            .map(std::path::PathBuf::from)
            .expect("explicit evidence output");
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("real model/media API evidence: {}", output.display());
    }
}
