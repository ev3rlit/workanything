use crate::{
    canvas::{patch, CanvasView},
    content::{self, Content},
    dock_layout::{DockLayout, Panel},
    jobs::{DocumentScope, Jobs, ResultEvent},
    settings::{self, Settings},
};
use egui::{Color32, RichText};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::{Object, Operation};

pub struct WorkAnything {
    repaint_context: egui::Context,
    profile: PathBuf,
    settings: Settings,
    api: Option<ApiClient>,
    account_api: Option<(String, ApiClient)>,
    jobs: Jobs,
    server: String,
    email: String,
    password: String,
    name: String,
    registering: bool,
    invitation: String,
    auth: crate::auth_panel::AuthPanel,
    account: crate::account_panel::AccountPanel,
    public_link: String,
    projects: Vec<Value>,
    canvases: Vec<Value>,
    project: String,
    canvas_id: String,
    canvas_title: String,
    session: Option<DocumentSession>,
    view: CanvasView,
    content: Content,
    error: String,
    search: String,
    new_title: String,
    show_settings: bool,
    show_share: bool,
    share_email: String,
    share_role: String,
    members: Vec<Value>,
    history: Value,
    import_preview: Option<wa_canvas::ImportedDocument>,
    notice: String,
    export_scale: f32,
    export_selection: bool,
    history_preview: Value,
    restore_reason: String,
    restore_confirm: bool,
    manage: Option<(String, String)>,
    manage_name: String,
    manage_delete: bool,
    show_history: bool,
    data_draft: String,
    data_baseline: Value,
    data_request: Option<String>,
    draft_id: String,
    allow_close: bool,
    close_requested: bool,
    close_after_store: bool,
    dock: DockLayout,
    composing: bool,
    device: crate::device_panel::DevicePanel,
    editors: crate::text_editor::Editors,
    ime_frame: crate::text_editor::ImeFrame,
    web: crate::web_panel::WebPanel,
    graph: crate::graph::Graph,
    data_panel: crate::data_panel::DataPanel,
    design_panel: crate::design_panel::DesignPanel,
    agent: crate::agent_panel::AgentPanel,
    presentation: crate::presentation::Presentation,
    material: crate::material_panel::MaterialPanel,
    extensions: crate::extension_panel::ExtensionPanel,
    image_panel: crate::image_panel::ImagePanel,
    plugin_generation: u64,
    recovery: crate::recovery_panel::RecoveryPanel,
    dashboard: crate::dashboard::Dashboard,
    visited_canvas: String,
    follow_peer: String,
    sent_presence: Value,
    last_presence: std::time::Instant,
    code_reference: crate::code_reference::CodeReferencePanel,
    git_panel: crate::git_panel::GitPanel,
    layers: crate::layers_panel::LayersPanel,
    web_request: u64,
    canvas_snapshot: std::sync::Arc<Vec<Object>>,
    canvas_snapshot_key: String,
    path_request: Option<(String, String)>,
    document_epoch: u64,
    compare: crate::compare_panel::ComparePanel,
    evidence: crate::evidence_panel::EvidencePanel,
    json_panel: crate::json_panel::JsonPanel,
}

struct AppPanels<'a> {
    app: &'a mut WorkAnything,
    requested_focus: Option<Panel>,
}
impl egui_dock::TabViewer for AppPanels<'_> {
    type Tab = Panel;
    fn title(&mut self, tab: &mut Panel) -> egui::WidgetText {
        tab.title().into()
    }
    fn id(&mut self, tab: &mut Panel) -> egui::Id {
        egui::Id::new(("workanything-panel", *tab))
    }
    fn ui(&mut self, ui: &mut egui::Ui, tab: &mut Panel) {
        match tab {
            Panel::Navigation => self.app.navigation(ui),
            Panel::Canvas => self.app.canvas_panel(ui),
            Panel::Inspector => self.app.inspector(ui),
        }
    }
    fn is_closeable(&self, tab: &Panel) -> bool {
        tab.closeable()
    }
    fn allowed_in_windows(&self, _tab: &mut Panel) -> bool {
        false
    }
    fn scroll_bars(&self, _tab: &Panel) -> [bool; 2] {
        [false, false]
    }
    fn on_tab_button(&mut self, tab: &mut Panel, response: &egui::Response) {
        if self.requested_focus == Some(*tab) {
            // Navigation/inspector start keyboard traversal at their tab;
            // canvas commands keep a clear text focus and retain their keys.
            if *tab == Panel::Canvas {
                response.ctx.memory_mut(|memory| {
                    if let Some(id) = memory.focused() {
                        memory.surrender_focus(id);
                    }
                });
            } else {
                response.request_focus();
            }
        }
        response
            .clone()
            .on_hover_text("탭을 끌어 이동·분할 · F6으로 다음 패널");
    }
}

impl WorkAnything {
    pub fn new(cc: &eframe::CreationContext<'_>, server: String, profile: PathBuf) -> Self {
        let settings = Settings::load(&profile);
        let dock = DockLayout::restore(settings.dock_layout.as_ref());
        settings::install_fonts(&cc.egui_ctx);
        settings.apply(&cc.egui_ctx);
        egui_extras::install_image_loaders(&cc.egui_ctx);
        let server = if server == "http://127.0.0.1:4780" && !settings.server.is_empty() {
            settings.server.clone()
        } else {
            server
        };
        Self {
            repaint_context: cc.egui_ctx.clone(),
            profile,
            settings,
            api: None,
            account_api: None,
            jobs: Jobs::default(),
            server,
            email: String::new(),
            password: String::new(),
            name: String::new(),
            registering: false,
            invitation: String::new(),
            auth: Default::default(),
            account: Default::default(),
            public_link: String::new(),
            projects: Vec::new(),
            canvases: Vec::new(),
            project: String::new(),
            canvas_id: String::new(),
            canvas_title: String::new(),
            session: None,
            view: CanvasView::default(),
            content: Content::interactive(),
            error: String::new(),
            search: String::new(),
            new_title: String::new(),
            show_settings: false,
            show_share: false,
            share_email: String::new(),
            share_role: "editor".into(),
            members: Vec::new(),
            history: Value::Null,
            import_preview: None,
            notice: String::new(),
            export_scale: 1.0,
            export_selection: false,
            history_preview: Value::Null,
            restore_reason: String::new(),
            restore_confirm: false,
            manage: None,
            manage_name: String::new(),
            manage_delete: false,
            show_history: false,
            data_draft: String::new(),
            data_baseline: Value::Null,
            data_request: None,
            draft_id: String::new(),
            allow_close: false,
            close_requested: false,
            close_after_store: false,
            dock,
            composing: false,
            device: Default::default(),
            editors: Default::default(),
            ime_frame: Default::default(),
            web: Default::default(),
            graph: Default::default(),
            data_panel: Default::default(),
            design_panel: Default::default(),
            agent: Default::default(),
            presentation: Default::default(),
            material: Default::default(),
            extensions: Default::default(),
            image_panel: Default::default(),
            plugin_generation: 0,
            recovery: Default::default(),
            dashboard: Default::default(),
            visited_canvas: String::new(),
            follow_peer: String::new(),
            sent_presence: Value::Null,
            last_presence: std::time::Instant::now(),
            code_reference: Default::default(),
            git_panel: Default::default(),
            layers: Default::default(),
            web_request: 0,
            canvas_snapshot: Default::default(),
            canvas_snapshot_key: String::new(),
            path_request: None,
            document_epoch: 0,
            compare: Default::default(),
            evidence: Default::default(),
            json_panel: Default::default(),
        }
    }
    fn call(
        &mut self,
        ctx: &egui::Context,
        key: &str,
        method: &str,
        path: String,
        body: Option<Value>,
    ) {
        if let Some(api) = &self.api {
            let key = if matches!(key, "canvases" | "members" | "share" | "create-canvas") {
                format!("{key}:{}", self.project)
            } else if key == "history" {
                format!("history:{}", self.canvas_id)
            } else {
                key.into()
            };
            self.jobs.api(ctx, api.clone(), key, method, path, body);
        }
    }
    fn refresh_projects(&mut self, ctx: &egui::Context) {
        self.call(ctx, "projects", "GET", "/api/projects".into(), None);
    }
    fn accept_auth(
        &mut self,
        ctx: &egui::Context,
        api: ApiClient,
        auth: wa_client::Auth,
    ) -> Result<(), String> {
        if let Some(session) = &mut self.session {
            if let Err(error) = session.flush() {
                let rejected = api.authenticated(auth);
                self.jobs.spawn(ctx, move || ResultEvent::Json {
                    key: "previous-logout".into(),
                    result: rejected.logout().map_err(|e| e.to_string()),
                });
                return Err(error.to_string());
            }
        }
        let old = self.api.clone();
        let same = old.as_ref().is_some_and(|old| {
            old.endpoint() == api.endpoint()
                && old.auth().is_some_and(|a| a.user.id == auth.user.id)
        });
        let reopen = if same && !self.canvas_id.is_empty() {
            Some((self.canvas_id.clone(), self.canvas_title.clone()))
        } else {
            None
        };
        self.auth.close();
        ctx.forget_all_images();
        self.design_panel.close();
        self.json_panel.close();
        self.recovery.close();
        self.data_panel = Default::default();
        self.account.close();
        self.dashboard.close();
        self.visited_canvas.clear();
        self.agent.close();
        self.device.disconnect();
        self.web.close();
        self.design_panel.cancel_scripts();
        self.material.reset();
        self.image_panel.close();
        self.code_reference.close();
        self.git_panel.close();
        self.compare.close();
        self.evidence.close();
        self.session = None;
        self.import_preview = None;
        self.content = Content::interactive();
        self.jobs = Jobs::default();
        if !same {
            self.device = Default::default();
            self.project.clear();
            self.canvases.clear();
            self.members.clear();
            self.canvas_id.clear();
            self.canvas_title.clear();
        }
        self.server = api.endpoint().trim_end_matches('/').into();
        self.settings.server = self.server.clone();
        self.password.clear();
        self.invitation.clear();
        if let Some(old) = old.filter(|old| old.auth().is_some_and(|a| a.token != auth.token)) {
            self.jobs.spawn(ctx, move || ResultEvent::Json {
                key: "previous-logout".into(),
                result: old.logout().map_err(|e| e.to_string()),
            });
        }
        self.api = Some(api.authenticated(auth));
        self.error.clear();
        self.refresh_projects(ctx);
        if let Some((id, title)) = reopen {
            self.open_canvas(id, title);
        }
        Ok(())
    }
    fn select_project(&mut self, ctx: &egui::Context, id: String) {
        if self.project != id {
            if let Some(session) = &mut self.session {
                if let Err(error) = session.flush() {
                    self.error = error.to_string();
                    return;
                }
            }
            self.device.disconnect();
            self.web.close();
            self.agent.close();
            self.design_panel.cancel_scripts();
            self.material.reset();
            self.image_panel.close();
            self.code_reference.close();
            self.git_panel.close();
            self.compare.close();
            self.evidence.close();
            self.import_preview = None;
            self.content = Content::interactive();
            self.session = None;
            self.canvas_id.clear();
            self.canvas_title.clear();
            self.canvases.clear();
            self.members.clear();
            self.graph.open = false;
        }
        self.project = id;
        self.settings.last_project = self.project.clone();
        self.call(
            ctx,
            "canvases",
            "GET",
            format!("/api/projects/{}/canvases", self.project),
            None,
        );
        self.call(
            ctx,
            "members",
            "GET",
            format!("/api/projects/{}/members", self.project),
            None,
        );
    }
    fn open_canvas(&mut self, id: String, title: String) {
        self.canvas_snapshot = Default::default();
        self.canvas_snapshot_key.clear();
        self.import_preview = None;
        self.design_panel.cancel_scripts();
        self.material.reset();
        self.image_panel.close();
        self.code_reference.close();
        self.git_panel.close();
        self.compare.close();
        self.evidence.close();
        self.agent.close();
        if let Some(session) = &mut self.session {
            if let Err(e) = session.flush() {
                self.error = e.to_string();
                return;
            }
        }
        self.session = None;
        self.document_epoch = self.document_epoch.wrapping_add(1);
        self.content = Content::interactive();
        self.device.disconnect();
        self.web.close();
        self.editors = Default::default();
        if let Some(api) = &self.api {
            match DocumentSession::open(api.clone(), &id, self.profile.join("documents")) {
                Ok(mut session) => {
                    let ctx = self.repaint_context.clone();
                    if let Err(error) =
                        session.enable_background_storage(std::sync::Arc::new(move || {
                            ctx.request_repaint()
                        }))
                    {
                        self.error = error.to_string();
                        return;
                    }
                    self.session = Some(session);
                    self.canvas_id = id;
                    self.canvas_title = title;
                    self.settings.last_canvas = self.canvas_id.clone();
                    self.view = CanvasView::default();
                    self.follow_peer.clear();
                    self.sent_presence = Value::Null;
                    self.draft_id.clear();
                }
                Err(e) => self.error = e.to_string(),
            }
        }
    }
    fn leave_canvas(&mut self, ctx: &egui::Context) {
        if let Some(session) = &mut self.session {
            if let Err(e) = session.flush() {
                self.error = e.to_string();
                return;
            }
        }
        self.presentation.reset(ctx, self.session.as_mut());
        self.session = None;
        self.canvas_id.clear();
        self.canvas_title.clear();
        self.visited_canvas.clear();
        self.device.disconnect();
        self.web.close();
        self.agent.close();
        self.design_panel.cancel_scripts();
        self.material.reset();
        self.image_panel.close();
        self.code_reference.close();
        self.git_panel.close();
        self.compare.close();
        self.evidence.close();
        self.graph.open = false;
        self.import_preview = None;
        self.dashboard.invalidate();
    }
    fn poll(&mut self, ctx: &egui::Context) {
        while let Some(event) = self.jobs.poll() {
            match event {
                ResultEvent::ImportReady { canvas, result } => {
                    if canvas == self.canvas_id {
                        match result {
                            Ok(preview) => self.import_preview = Some(preview),
                            Err(e) => self.error = e,
                        }
                    }
                }
                ResultEvent::ImportAssets { canvas, result } => {
                    if canvas == self.canvas_id {
                        match result {
                            Ok((objects, warnings)) => {
                                if let Some(session) = &mut self.session {
                                    match session.import_objects(objects) {
                                        Ok(()) => {
                                            self.notice = if warnings.is_empty() {
                                                "문서 변경을 기기에 저장했습니다. 서버 확인 상태를 확인하세요.".into()
                                            } else {
                                                warnings.join("\n")
                                            }
                                        }
                                        Err(e) => self.error = e.to_string(),
                                    }
                                }
                            }
                            Err(e) => self.error = e,
                        }
                    }
                }
                ResultEvent::Json { key, result } if key.starts_with("managed:") => match result {
                    Err(error) => self.error = error,
                    Ok(_) => {
                        let parts: Vec<_> = key.split(':').collect();
                        if parts.len() == 4 {
                            let kind = parts[1];
                            let id = parts[2];
                            let deleted = parts[3] == "DELETE";
                            if deleted
                                && ((kind == "project" && self.project == id)
                                    || (kind == "canvas" && self.canvas_id == id))
                            {
                                self.agent.close();
                                self.device.disconnect();
                                self.web.close();
                                self.session = None;
                                self.canvas_id.clear();
                                self.canvas_title.clear();
                                if kind == "project" {
                                    self.project.clear();
                                    self.canvases.clear();
                                }
                            }
                            if self
                                .manage
                                .as_ref()
                                .is_some_and(|m| m.0 == kind && m.1 == id)
                            {
                                if kind == "canvas" && self.canvas_id == id && !deleted {
                                    self.canvas_title = self.manage_name.clone();
                                }
                                self.manage = None;
                            }
                            self.refresh_projects(ctx);
                            if !self.project.is_empty() {
                                self.select_project(ctx, self.project.clone());
                            }
                        }
                    }
                },
                ResultEvent::Json { key, result } if key.starts_with("history-preview:") => {
                    if key[16..] == self.canvas_id {
                        match result {
                            Ok(value) => {
                                self.history_preview = value;
                                self.restore_confirm = false;
                            }
                            Err(e) => self.error = e,
                        }
                    }
                }
                ResultEvent::Json { key, result }
                    if [
                        "canvases:",
                        "members:",
                        "share:",
                        "create-canvas:",
                        "history:",
                    ]
                    .iter()
                    .any(|prefix| key.starts_with(prefix)) =>
                {
                    if let Some((kind, scope)) = key.split_once(':') {
                        if scope
                            == if kind == "history" {
                                &self.canvas_id
                            } else {
                                &self.project
                            }
                        {
                            match result {
                                Ok(value) => match kind {
                                    "canvases" => {
                                        self.canvases = value["canvases"]
                                            .as_array()
                                            .cloned()
                                            .unwrap_or_default()
                                    }
                                    "members" => {
                                        self.members =
                                            value["members"].as_array().cloned().unwrap_or_default()
                                    }
                                    "share" => {
                                        self.share_email.clear();
                                        self.call(
                                            ctx,
                                            "members",
                                            "GET",
                                            format!("/api/projects/{}/members", self.project),
                                            None,
                                        );
                                    }
                                    "history" => self.history = value,
                                    "create-canvas" => {
                                        if let Some(error) = value["metadataError"].as_str() {
                                            self.notice = error.into();
                                        }
                                        let c = &value["canvas"];
                                        self.open_canvas(
                                            c["id"].as_str().unwrap_or("").into(),
                                            c["title"].as_str().unwrap_or("캔버스").into(),
                                        );
                                        self.select_project(ctx, self.project.clone());
                                        self.new_title.clear();
                                    }
                                    _ => {}
                                },
                                Err(e) => self.error = e,
                            }
                        }
                    }
                }
                ResultEvent::WebAsset {
                    canvas,
                    object_id,
                    source,
                    source_identity,
                    subject,
                    request,
                    result,
                } => {
                    if canvas == self.canvas_id
                        && request == self.web_request
                        && self.session.as_ref().is_some_and(|s| {
                            s.api().auth().is_some_and(|auth| {
                                format!("{}:{}", s.api().endpoint(), auth.user.id) == subject
                            }) && s
                                .status()
                                .objects
                                .iter()
                                .find(|o| o.id == object_id)
                                .is_some_and(|o| {
                                    crate::web_panel::WebPanel::content_source(o) == source
                                        && crate::web_panel::WebPanel::content_identity(o)
                                            == source_identity
                                })
                        })
                    {
                        match result {
                            Ok((bytes, mime)) => {
                                if let Some(s) = &self.session {
                                    if let Err(e) = self.web.open_asset(s, &object_id, &mime, bytes)
                                    {
                                        self.error = e;
                                    }
                                }
                            }
                            Err(e) => self.error = e,
                        }
                    }
                }
                ResultEvent::Json { key, result } if key.starts_with("web-plugin:") => {
                    if let Some((canvas, object_id)) = key[11..].split_once(':') {
                        if canvas == self.canvas_id {
                            match result {
                                Ok(value) => {
                                    if let Some(s) = &self.session {
                                        if let Err(e) = self.web.open_plugin(s, object_id, value) {
                                            self.error = e;
                                        }
                                    }
                                }
                                Err(e) => self.error = e,
                            }
                        }
                    }
                }
                ResultEvent::DeviceStart {
                    canvas,
                    generation,
                    result,
                } => {
                    if let Some(api) = self.api.as_ref().filter(|_| canvas == self.canvas_id) {
                        self.device.started(&generation, api, result);
                    } else if let Ok(mut service) = result {
                        service.shutdown();
                    }
                }
                ResultEvent::Json { key, result } if key.starts_with("device:") => {
                    if let Some((canvas, key)) = key[7..].split_once(':') {
                        if canvas == self.canvas_id {
                            self.device.received(key, result);
                        }
                    }
                }
                ResultEvent::Auth(Ok((api, auth))) => {
                    if let Err(error) = self.accept_auth(ctx, api, auth) {
                        self.error = error;
                    }
                }
                ResultEvent::Auth(Err(error)) => {
                    self.error = error;
                    self.password.clear();
                }
                ResultEvent::Json {
                    key,
                    result: Ok(value),
                } => match key.as_str() {
                    "exported" => {
                        self.notice = format!(
                            "저장했습니다: {}\n{}",
                            value["path"].as_str().unwrap_or(""),
                            value["warnings"]
                                .as_array()
                                .map(|a| a
                                    .iter()
                                    .filter_map(Value::as_str)
                                    .collect::<Vec<_>>()
                                    .join("\n"))
                                .unwrap_or_default()
                        )
                    }
                    "projects" => {
                        self.projects = value["projects"].as_array().cloned().unwrap_or_default();
                        if self.project.is_empty() {
                            if let Some(p) = self.projects.first() {
                                self.select_project(ctx, p["id"].as_str().unwrap_or("").into());
                            }
                        }
                    }
                    "canvases" => {
                        self.canvases = value["canvases"].as_array().cloned().unwrap_or_default()
                    }
                    "create-project" => {
                        let project = value["project"]["id"].as_str().unwrap_or("").into();
                        self.refresh_projects(ctx);
                        self.select_project(ctx, project);
                        self.new_title.clear();
                    }
                    "create-canvas" => {
                        let c = &value["canvas"];
                        self.open_canvas(
                            c["id"].as_str().unwrap_or("").into(),
                            c["title"].as_str().unwrap_or("캔버스").into(),
                        );
                        self.select_project(ctx, self.project.clone());
                        self.new_title.clear();
                    }
                    "members" => {
                        self.members = value["members"].as_array().cloned().unwrap_or_default()
                    }
                    "share" => {
                        self.share_email.clear();
                        self.call(
                            ctx,
                            "members",
                            "GET",
                            format!("/api/projects/{}/members", self.project),
                            None,
                        );
                    }
                    "history" => self.history = value,
                    "rename-canvas" => {
                        self.select_project(ctx, self.project.clone());
                    }
                    "delete-canvas" => {
                        self.session = None;
                        self.canvas_id.clear();
                        self.select_project(ctx, self.project.clone());
                    }
                    _ => {}
                },
                ResultEvent::Json {
                    result: Err(error), ..
                } => self.error = error,
                ResultEvent::Asset { scope, id, result } => {
                    if self.document_scope().as_ref() == Some(&scope) {
                        for evicted in self.content.loaded_asset(id, result) {
                            ctx.forget_image(&format!("bytes://asset-{evicted}"));
                        }
                    }
                }
                ResultEvent::Attachment {
                    scope,
                    kind,
                    result,
                } => {
                    if self.document_scope().as_ref() != Some(&scope) {
                        continue;
                    }
                    match result {
                        Ok(value) => {
                            let asset = &value["asset"];
                            if let Some(id) = asset["id"].as_str() {
                                let mut data = crate::data_panel::defaults(&kind);
                                data["url"] = json!(format!("/api/assets/{id}"));
                                data["mime"] = asset["mime"].clone();
                                self.add_object(&kind, Some(data));
                            } else {
                                self.error = "첨부 응답에 원본 식별자가 없습니다".into();
                            }
                        }
                        Err(error) => self.error = error,
                    }
                }
            }
        }
        let scope = self.document_scope();
        if let Some(session) = &mut self.session {
            session.poll();
            let allowed = session.status().connection != Connection::Denied;
            self.content.set_asset_scope(
                ctx,
                session.api().endpoint(),
                session
                    .api()
                    .auth()
                    .map_or("", |auth| auth.user.id.as_str()),
                allowed,
            );
            for o in &session.status().objects {
                if !allowed {
                    break;
                }
                if !self.view.selection.contains(&o.id)
                    && !self.view.scene.intersects(egui::Rect::from_min_size(
                        egui::pos2(o.x as f32, o.y as f32),
                        egui::vec2(o.width as f32, o.height as f32),
                    ))
                {
                    continue;
                }
                let mut references = wa_canvas::asset_references(std::slice::from_ref(o));
                references.extend(self.content.markdown_asset_references(o));
                for source in references {
                    if let Some(id) = source.strip_prefix("/api/assets/") {
                        self.content.touch_asset(id);
                        if self.content.inflight_assets.len() >= 4 {
                            break;
                        }
                        if self.content.requested.insert(id.into()) {
                            self.content.inflight_assets.insert(id.into());
                            let id = id.to_owned();
                            let api = session.api().clone();
                            let Some(scope) = scope.clone() else { continue };
                            self.jobs.spawn(ctx, move || ResultEvent::Asset {
                                scope,
                                id: id.clone(),
                                result: api.asset(&id).map_err(|e| e.to_string()),
                            });
                        }
                    }
                }
            }
        }
    }
    fn document_scope(&self) -> Option<DocumentScope> {
        self.session.as_ref()?;
        let api = self.api.as_ref()?;
        Some(DocumentScope {
            epoch: self.document_epoch,
            canvas: self.canvas_id.clone(),
            project: self.project.clone(),
            subject: format!("{}:{}", api.endpoint(), api.auth()?.user.id),
        })
    }
    fn execute(&mut self, ops: Vec<Operation>) {
        if ops.is_empty() {
            return;
        }
        if let Some(session) = &mut self.session {
            if let Err(e) = session.execute(ops) {
                self.error = e.to_string();
            }
        }
    }
    fn add_object(&mut self, kind: &str, data: Option<Value>) {
        let id = uuid::Uuid::new_v4().to_string();
        let (text, color) = match kind {
            "markdown" => ("# 기획서\n\n목적과 동작을 함께 적어 보세요.", "#ffffff"),
            "code" => ("// 코드를 입력하세요", "#ffffff"),
            "mermaid" => (
                "flowchart LR\n  A[아이디어] --> B[검토] --> C[구현]",
                "#ffffff",
            ),
            "emoji" => ("🙂", "#ffffff"),
            "json" => ("{\n  \"message\": \"안녕하세요\"\n}", "#ffffff"),
            "jsonschema"=>("{\n  \"$schema\": \"https://json-schema.org/draft/2020-12/schema\",\n  \"type\": \"object\"\n}","#ffffff"),
            "openapi"=>("{\n  \"openapi\": \"3.1.0\",\n  \"info\": {\"title\": \"API 명세\", \"version\": \"1.0.0\"},\n  \"paths\": {}\n}","#ffffff"),
            "shader"=>(wa_material::DEFAULT_SHADER,"#ffffff"),
            "script"=>("(inputs, canvas) => [{ id: 'card', kind: 'shape', x: 12, y: 12, width: canvas.width - 24, height: canvas.height - 24, color: '#dce9ff', text: '함께 만드는 캔버스' }]","#ffffff"),
            _ => ("", "#fff4b8"),
        };
        let count = self
            .session
            .as_ref()
            .map(|s| s.status().objects.len())
            .unwrap_or_default();
        let object = Object {
            id: id.clone(),
            kind: kind.into(),
            title: content::label(kind).into(),
            x: f64::from(self.view.scene.center().x - 160.0),
            y: f64::from(self.view.scene.center().y - 100.0),
            width: 320.0,
            height: 220.0,
            z: count as f64,
            color: color.into(),
            parent_id: None,
            text: text.into(),
            data: data.unwrap_or_else(|| crate::data_panel::defaults(kind)),
            content_version: 1,
        };
        self.execute(vec![Operation::Create { object }]);
        self.view.selection = std::collections::BTreeSet::from([id]);
    }
    fn login(&mut self, ui: &mut egui::Ui) {
        ui.add_space(48.0);
        ui.vertical_centered(|ui| {
            ui.heading(RichText::new("WorkAnything").size(28.0));
            ui.label("같은 캔버스에서 함께 만들고 검토하세요.");
            ui.add_space(24.0);
            ui.allocate_ui(egui::vec2(420.0,400.0),|ui| {
                let label=ui.label("협업 서버");if ui.add(egui::TextEdit::singleline(&mut self.server).id_salt("login-server")).labelled_by(label.id).changed(){self.auth.close();}
                let label=ui.label("이메일");ui.add(egui::TextEdit::singleline(&mut self.email).id_salt("login-email")).labelled_by(label.id);
                if self.registering {let label=ui.label("이름");ui.add(egui::TextEdit::singleline(&mut self.name).id_salt("login-name")).labelled_by(label.id);let label=ui.label("초대 코드 (있는 경우)");ui.add(egui::TextEdit::singleline(&mut self.invitation).id_salt("login-invitation").password(true)).labelled_by(label.id);}
                let label=ui.label("비밀번호");let password=ui.add(egui::TextEdit::singleline(&mut self.password).id_salt("login-password").password(true)).labelled_by(label.id);
                let submit=ui.add_enabled(self.jobs.pending==0,egui::Button::new(if self.registering{"계정 만들기"}else{"로그인"})).clicked()
                    ||password.lost_focus()&&ui.input(|i|i.key_pressed(egui::Key::Enter));
                if submit {
                    self.auth.close();let endpoint=self.server.clone();let email=self.email.clone();let password=std::mem::take(&mut self.password);let name=self.name.clone();let register=self.registering;let invitation=self.invitation.clone();
                    self.jobs.spawn(ui.ctx(),move||ResultEvent::Auth((||{let api=ApiClient::new(endpoint).map_err(|e|e.to_string())?;let auth=if register{api.register(&name,&email,&password,if invitation.is_empty(){None}else{Some(&invitation)})}else{api.login(&email,&password)}.map_err(|e|e.to_string())?;Ok((api,auth))})()));
                }
                if ui.add_enabled(self.jobs.pending==0,egui::Button::new("조직 계정으로 로그인")).clicked(){match ApiClient::new(&self.server){Ok(api)=>if let Err(e)=self.auth.begin(ui.ctx(),&api,&self.invitation,false){self.error=e;},Err(e)=>self.error=e.to_string()}}
                if ui.button(if self.registering{"기존 계정으로 로그인"}else{"새 계정 만들기"}).clicked(){self.registering = !self.registering;}
                ui.separator();let label=ui.label("공유된 고정 버전 링크");ui.add(egui::TextEdit::singleline(&mut self.public_link).id_salt("login-public-link").password(true)).labelled_by(label.id);
                if ui.button("로그인 없이 고정 버전 열기").clicked(){if let Err(e)=self.account.open_public(ui.ctx(),&self.public_link){self.error=e;}self.public_link.clear();}
                ui.add_space(20.0);ui.small("인증과 문서는 지정한 자체 서버에 저장됩니다. 비밀번호와 로그인 토큰은 앱 종료 후 보관하지 않습니다.");
                if self.jobs.pending>0{ui.spinner();}
            });
        });
    }
    fn toolbar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::top("top")
            .frame(
                egui::Frame::new()
                    .fill(ctx.style().visuals.panel_fill)
                    .inner_margin(egui::Margin::symmetric(12, 8)),
            )
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.menu_button(RichText::new("WorkAnything").strong(), |ui| {
                        if ui.button("문서함으로 이동").clicked() {
                            self.leave_canvas(ctx);
                            ui.close();
                        }
                        ui.separator();
                        self.workspace_menu(ui, ctx);
                    });
                    ui.separator();
                    // Reserve the actions before laying out the title. Long document
                    // names truncate instead of pushing collaboration controls away.
                    let title_width = (ui.available_width() - 238.).clamp(32., 360.);
                    ui.add_sized(
                        egui::vec2(title_width, 28.),
                        egui::Label::new(
                            RichText::new(if self.canvas_title.is_empty() {
                                "문서함"
                            } else {
                                &self.canvas_title
                            })
                            .strong(),
                        )
                        .truncate(),
                    )
                    .on_hover_text(&self.canvas_title);
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        if !self.project.is_empty()
                            && ui
                                .add(
                                    egui::Button::new(RichText::new("공유").color(Color32::WHITE))
                                        .fill(Color32::from_rgb(37, 89, 214)),
                                )
                                .clicked()
                        {
                            self.show_share = true;
                            self.call(
                                ctx,
                                "members",
                                "GET",
                                format!("/api/projects/{}/members", self.project),
                                None,
                            );
                        }
                        if self.api.is_some() {
                            ui.menu_button("보기", |ui| {
                                self.panel_menu(ui);
                                if self.session.is_some() {
                                    ui.separator();
                                    if ui.button("변경 이력").clicked() {
                                        self.open_history(ctx);
                                        ui.close();
                                    }
                                }
                            });
                        }
                        if let Some(s) = &self.session {
                            let status = s.status();
                            ui.colored_label(
                                match status.connection {
                                    Connection::Online => {
                                        if self.settings.dark {
                                            Color32::from_rgb(92, 196, 135)
                                        } else {
                                            Color32::from_rgb(23, 114, 69)
                                        }
                                    }
                                    Connection::Denied => {
                                        if self.settings.dark {
                                            Color32::from_rgb(255, 130, 120)
                                        } else {
                                            Color32::from_rgb(180, 35, 24)
                                        }
                                    }
                                    _ => {
                                        if self.settings.dark {
                                            Color32::from_rgb(235, 190, 95)
                                        } else {
                                            Color32::from_rgb(132, 92, 0)
                                        }
                                    }
                                },
                                match status.connection {
                                    Connection::Online => "연결됨",
                                    Connection::Connecting => "연결 중",
                                    Connection::Offline => "오프라인",
                                    Connection::Denied => "권한 회수됨",
                                },
                            )
                            .on_hover_text(format!(
                                "{} · 참여자 {}명",
                                status.role,
                                status.peers.len() + 1
                            ));
                        }
                    });
                });
            });
    }
    fn panel_menu(&mut self, ui: &mut egui::Ui) {
        for panel in Panel::ALL {
            let mut visible = self.dock.contains(panel);
            if ui
                .add_enabled(
                    panel.closeable(),
                    egui::Checkbox::new(&mut visible, panel.title()),
                )
                .changed()
            {
                self.dock.set_visible(panel, visible);
            }
        }
        ui.separator();
        if ui.button("캔버스만 보기").clicked() {
            self.dock.focus_canvas();
            ui.close();
        }
        if ui.button("기본 패널 배치로 복원").clicked() {
            self.dock = DockLayout::default();
            ui.close();
        }
        ui.small("탭을 끌어 이동·분할 · F6으로 다음 패널");
    }
    fn workspace_menu(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        if self.api.is_some() {
            if ui.button("계정·관리·고정 버전").clicked() {
                self.account.open = true;
                ui.close();
            }
            if ui.button("확장").clicked() {
                self.extensions.open = true;
                ui.close();
            }
        }
        if self.session.is_some() {
            if ui.button("내 기기 연결").clicked() {
                self.device.open = true;
                ui.close();
            }
            if ui.button("에이전트·미디어").clicked() {
                self.agent.open = true;
                ui.close();
            }
        }
        if self.web.is_open()
            && ui
                .button("콘텐츠 닫기")
                .on_hover_text(self.web.object_id().unwrap_or(""))
                .clicked()
        {
            self.web.close();
            ui.close();
        }
        ui.separator();
        if ui.button("설정").clicked() {
            self.show_settings = true;
            ui.close();
        }
        if self.api.is_some() {
            ui.separator();
            if ui.button("로그아웃").clicked() {
                self.logout(ctx);
                ui.close();
            }
        }
    }
    fn open_history(&mut self, ctx: &egui::Context) {
        self.show_history = true;
        self.call(
            ctx,
            "history",
            "GET",
            format!("/api/canvases/{}/history", self.canvas_id),
            None,
        );
    }
    fn logout(&mut self, ctx: &egui::Context) {
        if let Some(session) = &mut self.session {
            if let Err(error) = session.flush() {
                self.error=format!("문서 사본을 저장하지 못해 로그아웃을 보류했습니다. JSON 내보내기로 변경을 보존하세요: {error}");
                return;
            }
        }
        ctx.forget_all_images();
        self.auth.close();
        self.design_panel.close();
        self.json_panel.close();
        self.recovery.close();
        self.data_panel = Default::default();
        self.account.close();
        self.dashboard.close();
        self.visited_canvas.clear();
        self.import_preview = None;
        self.design_panel.cancel_scripts();
        self.material.reset();
        self.image_panel.close();
        self.code_reference.close();
        self.git_panel.close();
        self.compare.close();
        self.evidence.close();
        self.agent.close();
        self.device.disconnect();
        self.device = Default::default();
        self.web.close();
        self.jobs = Jobs::default();
        if let Some(api) = self.api.take() {
            self.jobs.spawn(ctx, move || ResultEvent::Json {
                key: "logout".into(),
                result: api.logout().map_err(|e| e.to_string()),
            });
        }
        self.session = None;
        self.content = Content::interactive();
        self.projects.clear();
        self.canvases.clear();
        self.canvas_id.clear();
        self.project.clear();
    }
    fn show_dashboard(&mut self, ui: &mut egui::Ui) {
        let Some(api) = self.api.clone() else {
            return;
        };
        let Some(action) = self.dashboard.show(ui, &api, &self.profile) else {
            return;
        };
        match action {
            crate::dashboard::Action::Open {
                project,
                canvas,
                title,
            } => {
                self.select_project(ui.ctx(), project);
                self.open_canvas(canvas, title);
            }
            crate::dashboard::Action::Create { category } => {
                if self.project.is_empty() {
                    self.error = "새 문서를 만들 프로젝트를 왼쪽에서 선택하세요.".into();
                    return;
                }
                let project = self.project.clone();
                self.jobs.spawn(ui.ctx(),move||{
                    let result=(||{let mut value=api.request("POST",&format!("/api/projects/{project}/canvases"),Some(&json!({"title":if category=="design-system"{"새 디자인 시스템"}else{"새 캔버스"}}))).map_err(|e|e.to_string())?;let id=value["canvas"]["id"].as_str().ok_or("캔버스 응답 오류")?;if let Err(error)=crate::dashboard::seed_new_document(&api,id,&category){value["metadataError"]=json!(format!("문서는 생성됐지만 분류를 저장하지 못했습니다: {error}"));}Ok(value)})();
                    ResultEvent::Json{key:format!("create-canvas:{project}"),result}
                });
            }
        }
    }
    fn navigation(&mut self, ui: &mut egui::Ui) {
        let context = ui.ctx().clone();
        let ctx = &context;
        ui.horizontal(|ui| {
            ui.heading("문서함");
            if ui.small_button("새로고침").clicked() {
                self.refresh_projects(ctx);
            }
        });
        ui.add(egui::TextEdit::singleline(&mut self.search).hint_text("문서 · 오브젝트 검색"));
        egui::ScrollArea::vertical()
            .id_salt("navigation-scroll")
            .show(ui, |ui| {
                ui.add_space(10.0);
                for p in self.projects.clone() {
                    let id = p["id"].as_str().unwrap_or("");
                    let response = ui.selectable_label(
                        self.project == id,
                        p["title"].as_str().unwrap_or("프로젝트"),
                    );
                    response.context_menu(|ui| {
                        if ui
                            .add_enabled(p["role"] == "admin", egui::Button::new("이름 변경·삭제"))
                            .clicked()
                        {
                            self.manage = Some(("project".into(), id.into()));
                            self.manage_name = p["title"].as_str().unwrap_or("").into();
                            self.manage_delete = false;
                            ui.close();
                        }
                    });
                    if response.clicked() {
                        self.select_project(ctx, id.into());
                    }
                }
                ui.separator();
                for c in self.canvases.clone() {
                    let title = c["title"].as_str().unwrap_or("캔버스");
                    if !self.search.is_empty() && !title.contains(&self.search) {
                        continue;
                    }
                    let id = c["id"].as_str().unwrap_or("");
                    let response = ui.selectable_label(self.canvas_id == id, title);
                    response.context_menu(|ui| {
                        if ui.button("이름 변경·삭제").clicked() {
                            self.manage = Some(("canvas".into(), id.into()));
                            self.manage_name = title.into();
                            self.manage_delete = false;
                            ui.close();
                        }
                    });
                    if response.clicked() {
                        self.open_canvas(id.into(), title.into());
                    }
                }
                ui.add_space(12.0);
                ui.add(egui::TextEdit::singleline(&mut self.new_title).hint_text("새 이름"));
                ui.horizontal(|ui| {
                    if ui
                        .add_enabled(
                            !self.new_title.trim().is_empty(),
                            egui::Button::new("프로젝트 추가"),
                        )
                        .clicked()
                    {
                        self.call(
                            ctx,
                            "create-project",
                            "POST",
                            "/api/projects".into(),
                            Some(json!({"title":self.new_title})),
                        );
                    }
                    if ui
                        .add_enabled(
                            !self.project.is_empty() && !self.new_title.trim().is_empty(),
                            egui::Button::new("캔버스 추가"),
                        )
                        .clicked()
                    {
                        self.call(
                            ctx,
                            "create-canvas",
                            "POST",
                            format!("/api/projects/{}/canvases", self.project),
                            Some(json!({"title":self.new_title})),
                        );
                    }
                });
                if let Some(session) = &self.session {
                    ui.separator();
                    self.layers.show(
                        ui,
                        &self.canvas_id,
                        &session.status().objects,
                        &self.search,
                        &mut self.view,
                    );
                }
            });
    }
    fn inspector(&mut self, ui: &mut egui::Ui) {
        let context = ui.ctx().clone();
        let ctx = &context;
        let object = self
            .session
            .as_ref()
            .and_then(|s| {
                s.status()
                    .objects
                    .iter()
                    .find(|o| self.view.selection.contains(&o.id))
            })
            .cloned();
        let editable = self.session.as_ref().is_some_and(|s| s.editable());
        ui.heading("속성");
        egui::ScrollArea::vertical().show(ui, |ui| {
            if let Some(session) = &mut self.session {
                if let Err(error) = self.recovery.show(ui, session) {
                    self.error = error;
                }
                if let Some(id) = self.recovery.take_selection() {
                    self.view.selection = std::collections::BTreeSet::from([id]);
                }
            }
            if let Some(session) = &mut self.session {
                if let Err(error) = self.design_panel.show_document(ui, session, &self.profile) {
                    self.error = error;
                }
                if let Some(id) = self.design_panel.take_selection() {
                    self.view.selection = std::collections::BTreeSet::from([id]);
                }
            }
            let Some(mut o) = object else {
                ui.add_space(16.0);
                ui.label("캔버스에서 오브젝트를 선택하세요.");
                ui.small("중간 버튼으로 이동 · 휠로 확대 · Shift로 다중 선택");
                return;
            };
            ui.small(format!("{} · {}", content::label(&o.kind), o.id));
            if !editable {
                ui.label("문서는 읽기 전용입니다. 개인 기기 실행 권한은 별도로 적용됩니다.");
            }
            if let Some(session) = &mut self.session {
                if let Err(error) = self
                    .design_panel
                    .show_review_initialization(ui, session, &o)
                {
                    self.error = error;
                }
            }
            if (o.kind.starts_with("plugin:")
                || matches!(
                    o.kind.as_str(),
                    "browser" | "html" | "video" | "audio" | "pdf"
                ))
                && ui.button("콘텐츠 보기 열기").clicked()
            {
                self.open_web_object(ctx, &o);
            }
            ui.add_enabled_ui(editable, |ui| {
                let mut ops = Vec::new();
                ui.label("제목");
                if ui.text_edit_singleline(&mut o.title).changed() {
                    ops.push(patch(&o.id, "title", json!(o.title)));
                }
                egui::Grid::new("geometry").num_columns(4).show(ui, |ui| {
                    for (name, key, v) in [
                        ("X", "x", &mut o.x),
                        ("Y", "y", &mut o.y),
                        ("너비", "width", &mut o.width),
                        ("높이", "height", &mut o.height),
                    ] {
                        ui.label(name);
                        let before = *v;
                        if ui.add(egui::DragValue::new(v).speed(1.0)).changed() {
                            if matches!(key, "x" | "y") {
                                if let Some(session) = &self.session {
                                    ops.extend(crate::selection::translate(
                                        &session.status().objects,
                                        &std::collections::BTreeSet::from([o.id.clone()]),
                                        if key == "x" { *v - before } else { 0. },
                                        if key == "y" { *v - before } else { 0. },
                                    ));
                                }
                            } else {
                                ops.push(patch(&o.id, key, json!(*v)));
                            }
                        }
                        ui.end_row();
                    }
                });
                let mut color = content::color(&o.color);
                if ui.color_edit_button_srgba(&mut color).changed() {
                    ops.push(patch(
                        &o.id,
                        "color",
                        json!(format!(
                            "#{:02x}{:02x}{:02x}{:02x}",
                            color.r(),
                            color.g(),
                            color.b(),
                            color.a()
                        )),
                    ));
                }
                self.execute(ops);
                ui.separator();
                ui.label("본문");
                if let Some(s) = &mut self.session {
                    if let Err(error) = self.editors.show(ui, s, &o, self.ime_frame) {
                        self.error = error;
                    }
                    if self.view.editing.as_deref() == Some(o.id.as_str()) {
                        self.editors.request_focus(ctx, &o.id);
                        self.view.editing = None;
                    }
                }
                ui.horizontal(|ui| {
                    if ui
                        .button("복제")
                        .on_hover_text("선택한 오브젝트 복제")
                        .clicked()
                    {
                        self.selection_action("duplicate");
                    }
                    if ui.button("삭제").clicked() {
                        self.selection_action("delete");
                    }
                });
                if self.draft_id != o.id {
                    self.data_draft = serde_json::to_string_pretty(&o.data).unwrap_or_default();
                    self.draft_id = o.id.clone();
                    self.data_baseline = o.data.clone();
                    self.data_request = None;
                }
                if let Some(request) = self.data_request.as_deref() {
                    if let Some(result) = self
                        .session
                        .as_ref()
                        .and_then(|s| s.command_result(request))
                    {
                        if result["ok"] == true {
                            self.data_baseline = o.data.clone();
                            self.data_draft =
                                serde_json::to_string_pretty(&o.data).unwrap_or_default();
                        } else {
                            self.error = result["message"]
                                .as_str()
                                .unwrap_or("원본 데이터 적용 실패")
                                .into();
                        }
                        self.data_request = None;
                    }
                }
                if let Some(session) = &mut self.session {
                    if let Err(error) = self.design_panel.show(ui, session, &o.id, &self.profile) {
                        self.error = error;
                    }
                    if let Some(id) = self.design_panel.take_selection() {
                        self.view.selection = std::collections::BTreeSet::from([id]);
                    }
                }
                egui::CollapsingHeader::new("오브젝트 원본 데이터").show(ui, |ui| {
                    ui.small("확장과 고급 속성의 원본입니다. 적용 전 공통 문서 검증을 거칩니다.");
                    ui.add(
                        egui::TextEdit::multiline(&mut self.data_draft)
                            .code_editor()
                            .desired_rows(12),
                    );
                    let stale = o.data != self.data_baseline;
                    if stale {
                        ui.colored_label(
                            Color32::DARK_RED,
                            "원본 데이터가 바뀌었습니다. 현재 값을 다시 읽고 검토하세요.",
                        );
                    }
                    if ui.button("현재 데이터 다시 읽기").clicked() {
                        self.data_baseline = o.data.clone();
                        self.data_draft = serde_json::to_string_pretty(&o.data).unwrap_or_default();
                    }
                    if ui
                        .add_enabled(
                            !stale && self.data_request.is_none(),
                            egui::Button::new("검토한 데이터 적용"),
                        )
                        .clicked()
                    {
                        match serde_json::from_str::<Value>(&self.data_draft) {
                            Ok(data) => {
                                if let Some(session) = &mut self.session {
                                    match session.execute_at_revision(
                                        vec![patch(&o.id, "data", data)],
                                        session.status().revision.clone(),
                                    ) {
                                        Ok(id) => self.data_request = Some(id),
                                        Err(e) => self.error = e.to_string(),
                                    }
                                }
                            }
                            Err(e) => self.error = e.to_string(),
                        }
                    }
                });
            });
            if let Some(session) = &mut self.session {
                if let Err(error) = self.data_panel.show(ui, session, &o, &self.members) {
                    self.error = error;
                }
                if let Err(error) = self.json_panel.show(ui, session, &o) {
                    self.error = error;
                }
                if let Err(error) =
                    self.image_panel
                        .show(ui, session, &o, &mut self.content, &self.project)
                {
                    self.error = error;
                }
                let device = self.device.client();
                if let Err(error) = self.code_reference.show(
                    ui,
                    crate::code_reference::CodeContext {
                        device: device.as_ref(),
                        workspace_id: self.device.workspace_id(),
                        binding_token: self.device.binding_token(&o.id).unwrap_or("").to_owned(),
                    },
                    session,
                    &o,
                ) {
                    self.error = error;
                }
                if let Some((id, token, result)) = self.code_reference.take_private_preview() {
                    self.device.set_external_preview(&id, &token, result);
                }
                if let Err(error) = self.git_panel.show(
                    ui,
                    crate::git_panel::GitContext {
                        device: device.as_ref(),
                        workspace_id: self.device.workspace_id(),
                        binding_token: self.device.binding_token(&o.id).unwrap_or("").to_owned(),
                    },
                    session,
                    &o,
                ) {
                    self.error = error;
                }
                if let Some((id, token, result)) = self.git_panel.take_private_preview() {
                    self.device.set_external_preview(&id, &token, result);
                }
            }
            if let Some(session) = &self.session {
                let objects = session.status().objects.clone();
                let api = session.api().clone();
                let ops = self.material.show(
                    ui,
                    &o,
                    crate::material_panel::MaterialContext {
                        scope: &self.canvas_id,
                        objects: &objects,
                        api: &api,
                        project: &self.project,
                        editable,
                    },
                );
                self.execute(ops);
            }
        });
    }
    fn dock_ui(&mut self, ui: &mut egui::Ui) {
        let ctx = ui.ctx().clone();
        if !self.ime_frame.composing
            && !self.ime_frame.ongoing
            && ctx.input_mut(|i| i.consume_key(egui::Modifiers::NONE, egui::Key::F6))
        {
            self.dock.next_panel();
            ctx.memory_mut(|memory| {
                if let Some(id) = memory.focused() {
                    memory.surrender_focus(id);
                }
            });
        }
        let mut dock = std::mem::take(&mut self.dock);
        let requested_focus = dock.take_focus_request();
        let mut dock_style = egui_dock::Style::from_egui(ui.style());
        dock_style.tab_bar.height = 28.;
        dock_style.tab_bar.bg_fill = ui.visuals().panel_fill;
        dock_style.tab_bar.hline_color = ui.visuals().widgets.noninteractive.bg_stroke.color;
        dock_style.tab.tab_body.inner_margin = egui::Margin::same(8);
        dock_style.tab.tab_body.stroke = egui::Stroke::NONE;
        dock_style.tab.focused.bg_fill = ui.visuals().panel_fill;
        dock_style.tab.focused.text_color = ui.visuals().selection.bg_fill;
        egui_dock::DockArea::new(&mut dock.state)
            .style(dock_style)
            .id(egui::Id::new("workanything-panels"))
            .show_leaf_collapse_buttons(false)
            .show_inside(
                ui,
                &mut AppPanels {
                    app: self,
                    requested_focus,
                },
            );
        self.dock = dock;
        // An explicit canvas double-click must reopen a previously closed or
        // inactive inspector before directing focus to its existing editor.
        if self.view.editing.is_some() {
            self.dock.open(Panel::Inspector);
        }
        // An editor may remain visible while the canvas is an inactive tab.
        // Its presence still follows the existing collaboration connection.
        self.view.presence["editing"] = json!(self.editors.focused_id(&ctx));
        if self.view.presence != self.sent_presence
            && self.last_presence.elapsed() >= Duration::from_millis(50)
        {
            if let Some(session) = &mut self.session {
                session.presence(self.view.presence.clone());
            }
            self.sent_presence = self.view.presence.clone();
            self.last_presence = std::time::Instant::now();
        }
    }
    fn save_profile_settings(&mut self) -> Result<(), String> {
        self.settings.dock_layout = Some(self.dock.snapshot());
        self.settings.save(&self.profile)
    }
    fn canvas_panel(&mut self, ui: &mut egui::Ui) {
        let context = ui.ctx().clone();
        let ctx = &context;
        if self.session.is_some() {
            self.editing_toolbar(ui);
            ui.separator();
            let session = self.session.as_ref().unwrap();
            let snapshot_key = format!(
                "{}:{}:{}:{}:{}",
                session.api().endpoint(),
                session.api().auth().map_or("", |a| a.user.id.as_str()),
                session.canvas_id(),
                session.status().revision,
                session.status().document_generation
            );
            if self.canvas_snapshot_key != snapshot_key {
                self.canvas_snapshot = std::sync::Arc::new(session.status().objects.clone());
                self.canvas_snapshot_key = snapshot_key;
            }
            let objects = self.canvas_snapshot.clone();
            self.content.retain_document(&objects);
            self.view.peers = self.session.as_ref().unwrap().status().peers.clone();
            if !self.follow_peer.is_empty() {
                if let Some(peer) = self
                    .view
                    .peers
                    .iter()
                    .find(|p| p["clientId"].as_str() == Some(self.follow_peer.as_str()))
                {
                    let camera = &peer["camera"];
                    let values: [Option<f64>; 5] =
                        ["x", "y", "zoom", "width", "height"].map(|key| camera[key].as_f64());
                    if let [Some(x), Some(y), Some(zoom), Some(width), Some(height)] = values {
                        if [x, y, zoom, width, height].iter().all(|v| v.is_finite())
                            && (0.01..=10.).contains(&zoom)
                            && (1.0..=20000.).contains(&width)
                            && (1.0..=20000.).contains(&height)
                        {
                            self.view.scene = egui::Rect::from_min_size(
                                egui::pos2((-x / zoom) as f32, (-y / zoom) as f32),
                                egui::vec2((width / zoom) as f32, (height / zoom) as f32),
                            );
                        }
                    }
                } else {
                    self.follow_peer.clear();
                }
            }
            let document_generation = format!(
                "{}:{}:{}",
                self.canvas_id,
                self.session.as_ref().unwrap().status().revision,
                self.session.as_ref().unwrap().status().document_generation,
            );
            let visible = self.view.visible_source_ids(&objects, &document_generation);
            self.device.set_visible(&visible);
            let scripts: Vec<_> = objects
                .iter()
                .filter(|o| o.kind == "script" && visible.contains(&o.id))
                .cloned()
                .collect();
            self.view.derived = self.design_panel.prepare_scripts(ctx, &scripts);
            self.material.set_script_previews(
                &self.view.derived,
                &self.design_panel.scripts_generation().to_string(),
            );
            let private_widgets = self
                .content
                .private_widget_rasters(&objects, &document_generation);
            self.material.set_private_widgets(&private_widgets);
            let external_revision = self.content.external_revision();
            if self.material.needs_external_assets(external_revision) {
                self.material
                    .set_external_assets(&self.content.external_assets(), external_revision);
            }
            self.material.update(
                ctx,
                &self.canvas_id,
                &objects,
                self.session.as_ref().unwrap().api(),
                &visible,
            );
            self.content.material_textures = self.material.textures().clone();
            self.content.material_bounds = self.material.bounds();
            self.content.material_covered_ids = self.material.covered_ids();
            let editable = self.session.as_ref().unwrap().editable();
            let generation = format!(
                "{}:{}:{}",
                self.canvas_id,
                self.session.as_ref().unwrap().status().revision,
                self.session.as_ref().unwrap().status().document_generation
            );
            let ops = self.view.show(
                ui,
                &objects,
                &mut self.content,
                &self.settings,
                editable,
                &generation,
            );
            self.execute(ops);
            if let Some(ops) = self.view.take_path_command() {
                if let Some(session) = &mut self.session {
                    match session.execute_at_revision(ops, session.status().revision.clone()) {
                        Ok(id) => self.path_request = Some((self.canvas_id.clone(), id)),
                        Err(error) => self.view.set_path_error(error.to_string()),
                    }
                }
            }
            if let Some(id) = self.view.editing.as_deref() {
                if let Some(object) = objects.iter().find(|o| o.id == id) {
                    if matches!(
                        object.kind.as_str(),
                        "terminal"
                            | "database"
                            | "workspace"
                            | "git"
                            | "browser"
                            | "native-window"
                            | "request"
                    ) {
                        self.device.open_object(&object.id, &object.kind);
                        self.view.editing = None;
                    }
                }
            }
            if self.view.navigated {
                self.follow_peer.clear();
            }
            self.canvas_keys(ctx, &objects, editable);
        } else {
            self.show_dashboard(ui);
        }
    }
    fn editing_toolbar(&mut self, ui: &mut egui::Ui) {
        let editable = self.session.as_ref().is_some_and(|s| s.editable());
        // The toolbar never adds another row. Small or manually narrowed dock
        // panes can scroll this group without taking space from the canvas.
        egui::ScrollArea::horizontal()
            .id_salt("canvas-tool-scroll")
            .auto_shrink([false, true])
            .show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 4.;
                    ui.selectable_value(&mut self.view.tool, crate::canvas::Tool::Select, "선택")
                        .on_hover_text("오브젝트 선택 · 드래그 이동");
                    ui.add_enabled_ui(editable, |ui| {
                        ui.selectable_value(&mut self.view.tool, crate::canvas::Tool::Pen, "펜")
                            .on_hover_text("자유롭게 그리기");
                        ui.selectable_value(
                            &mut self.view.tool,
                            crate::canvas::Tool::Connector,
                            "연결선",
                        )
                        .on_hover_text("두 오브젝트 연결");
                    });
                    ui.separator();
                    ui.add_enabled_ui(editable, |ui| {
                        ui.menu_button("추가", |ui| {
                            ui.menu_button("오브젝트", |ui| {
                                for (kind, label) in content::KINDS {
                                    if ui.button(*label).clicked() {
                                        self.add_object(kind, None);
                                        ui.close();
                                    }
                                }
                            });
                            ui.menu_button("캔버스 템플릿", |ui| {
                                for (kind, title) in crate::templates::TEMPLATES {
                                    if ui.button(*title).clicked() {
                                        let center = self.view.scene.center();
                                        let z = self.session.as_ref().map_or(0., |s| {
                                            s.status()
                                                .objects
                                                .iter()
                                                .map(|o| o.z)
                                                .fold(0., f64::max)
                                                + 1.
                                        });
                                        match crate::templates::create(
                                            kind,
                                            center.x as f64,
                                            center.y as f64,
                                            z,
                                        ) {
                                            Ok(objects) => {
                                                if let Some(session) = &mut self.session {
                                                    let root = objects[0].clone();
                                                    match session.import_objects(objects) {
                                                        Ok(()) => self.view.focus(&root),
                                                        Err(e) => self.error = e.to_string(),
                                                    }
                                                }
                                            }
                                            Err(e) => self.error = e,
                                        };
                                        ui.close();
                                    }
                                }
                            });
                            if ui
                                .button("파일 첨부")
                                .on_hover_text("이미지 · PDF · 음성 · 동영상, 최대 16MiB")
                                .clicked()
                            {
                                if let Some(path) = rfd::FileDialog::new()
                                    .add_filter("이미지", &["png", "jpg", "jpeg", "webp", "svg"])
                                    .add_filter("PDF", &["pdf"])
                                    .add_filter("음성", &["mp3", "wav", "ogg", "m4a", "flac"])
                                    .add_filter("동영상", &["mp4", "webm", "mov"])
                                    .pick_file()
                                {
                                    if let (Some(api), Some(scope)) =
                                        (self.api.clone(), self.document_scope())
                                    {
                                        match crate::transfer::attachment_kind(&path) {
                                            Ok(kind) => {
                                                let kind = kind.to_owned();
                                                self.jobs.spawn(ui.ctx(), move || {
                                                    let result = api
                                                        .upload_asset(&scope.project, &path)
                                                        .map_err(|e| e.to_string());
                                                    ResultEvent::Attachment {
                                                        scope,
                                                        kind,
                                                        result,
                                                    }
                                                });
                                            }
                                            Err(error) => self.error = error,
                                        }
                                    }
                                }
                            }
                        });
                        ui.menu_button("편집", |ui| {
                            for (key, label) in [
                                ("duplicate", "복제  ⌘D"),
                                ("group", "그룹  ⌘G"),
                                ("ungroup", "그룹 해제  ⇧⌘G"),
                                ("front", "맨 앞으로"),
                                ("back", "맨 뒤로"),
                                ("delete", "삭제"),
                            ] {
                                let label = if cfg!(target_os = "macos") {
                                    label.to_owned()
                                } else {
                                    label.replace('⇧', "Shift+").replace('⌘', "Ctrl+")
                                };
                                if ui
                                    .add_enabled(
                                        !self.view.selection.is_empty(),
                                        egui::Button::new(label),
                                    )
                                    .clicked()
                                {
                                    self.selection_action(key);
                                    ui.close();
                                }
                            }
                            ui.small(format!(
                                "화살표: {}px 이동 · Shift: {}px · {}C/X/V: 복사/잘라내기/붙여넣기",
                                self.settings.nudge,
                                self.settings.nudge * 10.,
                                if cfg!(target_os = "macos") {
                                    "⌘"
                                } else {
                                    "Ctrl+"
                                }
                            ));
                        });
                        if let Some(s) = &mut self.session {
                            if ui
                                .add_enabled(s.status().undo, egui::Button::new("실행 취소"))
                                .clicked()
                            {
                                if let Err(e) = s.undo() {
                                    self.error = e.to_string();
                                }
                            }
                            if ui
                                .add_enabled(s.status().redo, egui::Button::new("다시 실행"))
                                .clicked()
                            {
                                if let Err(e) = s.redo() {
                                    self.error = e.to_string();
                                }
                            }
                        }
                    });
                    ui.separator();
                    if ui.button("전체 보기").clicked() {
                        if let Some(s) = &self.session {
                            self.view.fit(&s.status().objects);
                        }
                    }
                    ui.menu_button("도구", |ui| {
                        if ui.button("노드 보기").clicked() {
                            self.graph.open = true;
                            ui.close();
                        }
                        if ui.button("발표").clicked() {
                            self.presentation.open = true;
                            ui.close();
                        }
                        if ui.button("시안·실행 비교").clicked() {
                            self.compare.open = true;
                            ui.close();
                        }
                        if ui.button("테스트·CI 근거").clicked() {
                            self.evidence.open = true;
                            ui.close();
                        }
                        if let Some(session) = &self.session {
                            egui::ComboBox::from_id_salt("follow-peer")
                                .selected_text(if self.follow_peer.is_empty() {
                                    "참여자 따라가기"
                                } else {
                                    "따라가는 중"
                                })
                                .show_ui(ui, |ui| {
                                    ui.selectable_value(
                                        &mut self.follow_peer,
                                        String::new(),
                                        "내 화면",
                                    );
                                    for peer in &session.status().peers {
                                        if let Some(id) = peer["clientId"].as_str() {
                                            ui.selectable_value(
                                                &mut self.follow_peer,
                                                id.into(),
                                                peer["name"].as_str().unwrap_or("참여자"),
                                            );
                                        }
                                    }
                                });
                        }

                        ui.separator();
                        if let Some(s) = &mut self.session {
                            let mut online = s.status().connection != Connection::Offline;
                            if ui.checkbox(&mut online, "연결").changed() {
                                s.set_online(online);
                            }
                            if s.status().connection == Connection::Denied
                                && ui.button("권한 다시 확인").clicked()
                            {
                                s.retry();
                            }
                        }
                    });
                    ui.menu_button("입출력", |ui| {
                        if ui.button("JSON 내보내기").clicked() {
                            self.export_json();
                            ui.close();
                        }
                        ui.separator();
                        ui.add(
                            egui::Slider::new(&mut self.export_scale, 0.25..=4.0)
                                .text("래스터 배율"),
                        );
                        ui.add_enabled(
                            !self.view.selection.is_empty(),
                            egui::Checkbox::new(&mut self.export_selection, "선택한 오브젝트만"),
                        );
                        for (label, kind) in [
                            ("Portable Bundle", wa_render::Format::Bundle),
                            ("SVG", wa_render::Format::Svg),
                            ("HTML + CSS", wa_render::Format::Html),
                            ("HTML + Tailwind", wa_render::Format::Tailwind),
                            ("PNG", wa_render::Format::Png),
                            ("JPEG", wa_render::Format::Jpeg),
                            ("WebP", wa_render::Format::Webp),
                            ("PDF", wa_render::Format::Pdf),
                        ] {
                            if ui
                                .add_enabled(self.jobs.pending == 0, egui::Button::new(label))
                                .clicked()
                            {
                                self.export_file(ui.ctx(), kind);
                                ui.close();
                            }
                        }
                        ui.separator();
                        if ui
                            .add_enabled(
                                editable,
                                egui::Button::new("Bundle · SVG · JSON 가져오기"),
                            )
                            .clicked()
                        {
                            self.import_file(ui.ctx());
                            ui.close();
                        }
                    });
                });
            });
    }
    fn selection_action(&mut self, action: &str) {
        let Some(session) = self.session.as_ref().filter(|s| s.editable()) else {
            return;
        };
        let objects = &session.status().objects;
        let selected = &self.view.selection;
        let ops = match action {
            "group" => match crate::selection::group(objects, selected) {
                Ok((id, ops)) => {
                    self.view.selection = std::collections::BTreeSet::from([id]);
                    ops
                }
                Err(error) => {
                    self.error = error;
                    return;
                }
            },
            "ungroup" => {
                let (next, ops) = crate::selection::ungroup(objects, selected);
                self.view.selection = next;
                ops
            }
            "duplicate" => match crate::selection::duplicate(objects, selected) {
                Ok(copies) => {
                    self.view.selection = copies.iter().map(|o| o.id.clone()).collect();
                    copies
                        .into_iter()
                        .map(|object| Operation::Create { object })
                        .collect()
                }
                Err(error) => {
                    self.error = error;
                    return;
                }
            },
            "front" | "back" => crate::selection::order(objects, selected, action == "front"),
            "delete" => {
                let ops = crate::selection::delete(objects, selected);
                self.view.selection.clear();
                ops
            }
            _ => Vec::new(),
        };
        self.execute(ops);
    }
    fn dialog_open(&self) -> bool {
        self.show_settings
            || self.show_share
            || self.show_history
            || self.close_requested
            || self.device.open
            || self.agent.open
            || self.graph.open
            || self.account.open
            || self.extensions.open
            || self.image_panel.is_open()
            || self.compare.open
            || self.evidence.open
            || self.presentation.open
            || self.presentation.active
            || self.auth.is_open()
            || self.import_preview.is_some()
            || self.manage.is_some()
    }
    fn canvas_keys(&mut self, ctx: &egui::Context, objects: &[Object], editable: bool) {
        if (ctx.wants_keyboard_input() && !self.layers.focused(ctx))
            || self.composing
            || self.dialog_open()
        {
            return;
        }
        if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::A)) {
            self.view.selection = objects
                .iter()
                .filter(|o| o.data["hidden"] != true)
                .map(|o| o.id.clone())
                .collect();
        }
        let events = ctx.input(|i| i.events.clone());
        for event in events {
            match event {
                egui::Event::Copy | egui::Event::Cut => {
                    let ids = crate::selection::subtree(objects, &self.view.selection);
                    if !ids.is_empty() {
                        let values: Vec<_> =
                            objects.iter().filter(|o| ids.contains(&o.id)).collect();
                        let text=json!({"namespace":"workanything.clipboard.v1","endpoint":self.api.as_ref().map(|a|a.endpoint()),"objects":values}).to_string();
                        if text.len() <= 4 * 1024 * 1024 {
                            ctx.copy_text(text);
                            if editable && matches!(event, egui::Event::Cut) {
                                self.selection_action("delete");
                            }
                        } else {
                            self.error =
                                "복사할 문서가 큽니다. Bundle 내보내기를 사용하세요.".into();
                        }
                    }
                }
                egui::Event::Paste(text) if editable => {
                    if let Some(api) = self.api.clone() {
                        let canvas = self.canvas_id.clone();
                        self.jobs.spawn(ctx, move || ResultEvent::ImportReady {
                            canvas,
                            result: crate::transfer::clipboard(&api, &text),
                        });
                    }
                }
                _ => {}
            }
        }
        if editable {
            if ctx.input(|i| i.key_pressed(egui::Key::Enter)) {
                self.view.editing = self.view.selection.first().cloned();
            }
            let ungroup = ctx.input_mut(|i| {
                i.consume_key(
                    egui::Modifiers::COMMAND | egui::Modifiers::SHIFT,
                    egui::Key::G,
                )
            });
            if ungroup {
                self.selection_action("ungroup");
            } else if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::G)) {
                self.selection_action("group");
            }
            if ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::D)) {
                self.selection_action("duplicate");
            }
            if ctx
                .input(|i| i.key_pressed(egui::Key::Delete) || i.key_pressed(egui::Key::Backspace))
            {
                self.selection_action("delete");
            }
            let delta = ctx.input(|i| {
                let step = self.settings.nudge * if i.modifiers.shift { 10.0 } else { 1.0 };
                let dx = (i.key_pressed(egui::Key::ArrowRight) as i32
                    - i.key_pressed(egui::Key::ArrowLeft) as i32) as f64
                    * step;
                let dy = (i.key_pressed(egui::Key::ArrowDown) as i32
                    - i.key_pressed(egui::Key::ArrowUp) as i32) as f64
                    * step;
                (dx, dy)
            });
            if delta != (0., 0.) {
                self.execute(crate::selection::translate(
                    objects,
                    &self.view.selection,
                    delta.0,
                    delta.1,
                ));
            }
        }
        if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
            self.view.selection.clear();
            self.view.cancel_interaction();
        }
    }
    fn export_json(&mut self) {
        if let Some(s) = &self.session {
            if let Some(path) = rfd::FileDialog::new()
                .set_file_name("canvas.json")
                .save_file()
            {
                match wa_canvas::export_document_json(&s.status().objects, &self.canvas_title) {
                    Ok(content) => {
                        if let Err(e) = std::fs::write(path, content) {
                            self.error = e.to_string();
                        }
                    }
                    Err(e) => self.error = e.to_string(),
                }
            }
        }
    }
    fn export_file(&mut self, ctx: &egui::Context, format: wa_render::Format) {
        let Some(session) = &self.session else {
            return;
        };
        if let Some(path) = rfd::FileDialog::new()
            .set_file_name(format!("canvas.{}", format.extension()))
            .save_file()
        {
            let api = session.api().clone();
            let objects = session.status().objects.clone();
            let state = session.export_state();
            let title = self.canvas_title.clone();
            let scale = self.export_scale;
            let selection = if self.export_selection {
                self.view.selection.iter().cloned().collect()
            } else {
                Default::default()
            };
            self.jobs.spawn(ctx, move || ResultEvent::Json {
                key: "exported".into(),
                result: crate::transfer::export(
                    api,
                    objects,
                    title,
                    state,
                    wa_render::RenderOptions {
                        format,
                        scale,
                        selection,
                    },
                    path,
                ),
            });
        }
    }
    fn export_slides(&mut self, ctx: &egui::Context, frames: Vec<String>) {
        let Some(session) = &self.session else {
            return;
        };
        if let Some(path) = rfd::FileDialog::new()
            .set_file_name("presentation.pdf")
            .save_file()
        {
            let api = session.api().clone();
            let objects = session.status().objects.clone();
            let title = self.canvas_title.clone();
            self.jobs.spawn(ctx, move || ResultEvent::Json {
                key: "exported".into(),
                result: crate::transfer::slides(api, objects, title, frames, path),
            });
        }
    }
    fn import_file(&mut self, ctx: &egui::Context) {
        if self.session.as_ref().is_none_or(|s| !s.editable()) {
            return;
        }
        if let Some(path) = rfd::FileDialog::new()
            .add_filter("WorkAnything Bundle · JSON · SVG", &["zip", "json", "svg"])
            .pick_file()
        {
            let canvas = self.canvas_id.clone();
            self.jobs.spawn(ctx, move || ResultEvent::ImportReady {
                canvas,
                result: crate::transfer::read(&path),
            });
        }
    }
    fn open_web_object(&mut self, ctx: &egui::Context, object: &Object) {
        self.web_request = self.web_request.wrapping_add(1);
        let request = self.web_request;
        let Some(session) = &self.session else {
            return;
        };
        let subject = format!(
            "{}:{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map_or("", |auth| auth.user.id.as_str())
        );
        if object.kind.starts_with("plugin:") {
            self.call(
                ctx,
                &format!("web-plugin:{}:{}", self.canvas_id, object.id),
                "GET",
                format!(
                    "/api/canvases/{}/plugins/{}/resolve",
                    self.canvas_id, object.id
                ),
                None,
            );
            return;
        }
        let source = crate::web_panel::WebPanel::content_source(object);
        let source_identity = crate::web_panel::WebPanel::content_identity(object);
        if let Some(asset) = source.strip_prefix("/api/assets/") {
            let api = session.api().clone();
            let asset = asset.to_owned();
            let canvas = self.canvas_id.clone();
            let object_id = object.id.clone();
            self.jobs.spawn(ctx, move || ResultEvent::WebAsset {
                canvas,
                object_id,
                source,
                source_identity,
                subject,
                request,
                result: api
                    .bytes(&format!("/api/assets/{asset}"), 64 * 1024 * 1024)
                    .map(|(bytes, mime)| {
                        (
                            bytes,
                            mime.split(';').next().unwrap_or("").trim().to_owned(),
                        )
                    })
                    .map_err(|e| e.to_string()),
            });
        } else if matches!(object.kind.as_str(), "pdf" | "video" | "audio") {
            let canvas = self.canvas_id.clone();
            let object_id = object.id.clone();
            let mime = object.data["mime"]
                .as_str()
                .unwrap_or(match object.kind.as_str() {
                    "pdf" => "application/pdf",
                    "video" => "video/mp4",
                    _ => "audio/wav",
                })
                .to_owned();
            self.jobs.spawn(ctx, move || ResultEvent::WebAsset {
                canvas,
                object_id,
                source: source.clone(),
                source_identity,
                subject,
                request,
                result: crate::transfer::remote_media(&source, &mime),
            });
        } else {
            let result = if object.kind == "html" {
                self.web.open_html(session, &object.id, &object.text)
            } else {
                self.web.open_remote(session, &object.id, &source)
            };
            if let Err(e) = result {
                self.error = e;
            }
        }
    }
    fn dialogs(&mut self, ctx: &egui::Context) {
        if let Some(preview) = &self.import_preview {
            let mut open = true;
            let mut apply = false;
            egui::Window::new("가져올 문서 검토")
                .open(&mut open)
                .default_width(600.0)
                .show(ctx, |ui| {
                    ui.heading(&preview.title);
                    ui.label(format!(
                        "오브젝트 {}개 · 첨부 {}개",
                        preview.objects.len(),
                        preview.assets.len()
                    ));
                    for warning in &preview.warnings {
                        ui.colored_label(Color32::from_rgb(132, 92, 0), warning);
                    }
                    egui::ScrollArea::vertical()
                        .max_height(220.0)
                        .show(ui, |ui| {
                            for o in &preview.objects {
                                ui.label(format!("{} · {}", content::label(&o.kind), o.title));
                            }
                        });
                    ui.label("적용하면 첨부와 편집 가능한 오브젝트가 현재 공유 문서에 추가됩니다.");
                    apply = ui
                        .add_enabled(
                            self.session.as_ref().is_some_and(|s| s.editable())
                                && self.jobs.pending == 0,
                            egui::Button::new("검토한 문서 가져오기"),
                        )
                        .clicked();
                });
            if apply {
                if let (Some(preview), Some(api)) = (self.import_preview.take(), self.api.clone()) {
                    let canvas = self.canvas_id.clone();
                    let project = self.project.clone();
                    self.jobs.spawn(ctx, move || ResultEvent::ImportAssets {
                        canvas,
                        result: crate::transfer::publish_assets(api, project, preview),
                    });
                }
            } else if !open {
                self.import_preview = None;
            }
        }
        if let Some((kind, id)) = self.manage.clone() {
            let mut open = true;
            egui::Window::new(if kind=="project"{"프로젝트 관리"}else{"캔버스 관리"}).open(&mut open).show(ctx,|ui|{
                ui.label("이름");ui.text_edit_singleline(&mut self.manage_name);
                if ui.add_enabled(!self.manage_name.trim().is_empty()&&self.jobs.pending==0,egui::Button::new("이름 저장")).clicked(){self.call(ctx,&format!("managed:{kind}:{id}:PATCH"),"PATCH",format!("/api/{kind}s/{id}"),Some(json!({"title":self.manage_name})));}
                ui.separator();ui.label("삭제하면 서버의 대상과 연결된 데이터가 제거됩니다. 필요한 사본을 먼저 내보내세요.");ui.checkbox(&mut self.manage_delete,"이 대상을 삭제하는 것을 확인했습니다");
                if ui.add_enabled(self.manage_delete&&self.jobs.pending==0,egui::Button::new("삭제")).clicked(){self.call(ctx,&format!("managed:{kind}:{id}:DELETE"),"DELETE",format!("/api/{kind}s/{id}"),None);}
            });
            if !open {
                self.manage = None;
            }
        }
        let mut settings_open = self.show_settings;
        egui::Window::new("설정 · 이 기기")
            .open(&mut settings_open)
            .show(ctx, |ui| {
                ui.checkbox(&mut self.settings.dark, "어두운 테마");
                ui.checkbox(&mut self.settings.high_contrast, "고대비 UI");
                ui.checkbox(&mut self.settings.grid, "캔버스 격자");
                ui.checkbox(&mut self.settings.snap, "8px 격자에 맞추기");
                ui.add(
                    egui::DragValue::new(&mut self.settings.nudge)
                        .range(0.1..=100.0)
                        .speed(0.1)
                        .prefix("방향키 이동 ")
                        .suffix("px"),
                );
                ui.small("Shift를 누르면 설정한 이동 거리의 10배로 이동합니다.");
                ui.add(
                    egui::Slider::new(&mut self.settings.font_size, 12.0..=22.0).text("글자 크기"),
                );
                ui.separator();
                ui.label("패널 배치");
                ui.small("탭을 끌어 이동·분할하고 F6으로 다음 패널을 선택합니다. 닫은 패널은 상단 패널 메뉴에서 다시 여세요.");
                if ui.button("기본 패널 배치로 복원").clicked() {
                    self.dock = DockLayout::default();
                }
                ui.separator();
                ui.label("개인 프로필");
                if let Some(api) = &self.api {
                    if ui.button("조직 계정 연결").clicked() {
                        if let Err(e) = self.auth.begin(ctx, api, "", true) {
                            self.error = e;
                        }
                    }
                }
                ui.monospace(self.profile.display().to_string());
                ui.small(
                    "문서 사본과 화면 설정은 이 프로필에 저장합니다. 서버 데이터와 구분됩니다.",
                );
                if ui.button("설정 저장").clicked() {
                    self.settings.apply(ctx);
                    if let Err(e) = self.save_profile_settings() {
                        self.error = e;
                    }
                }
            });
        self.show_settings = settings_open;
        let mut share_open = self.show_share;
        egui::Window::new("프로젝트 공유")
            .open(&mut share_open)
            .show(ctx, |ui| {
                for member in self.members.clone() {
                    ui.horizontal(|ui| {
                        ui.label(member["name"].as_str().unwrap_or("참여자"));
                        ui.small(member["role"].as_str().unwrap_or(""));
                        if ui.button("접근 회수").clicked() {
                            self.call(
                                ctx,
                                "share",
                                "POST",
                                format!("/api/projects/{}/members", self.project),
                                Some(json!({"email":member["email"],"role":"none"})),
                            );
                        }
                    });
                }
                ui.separator();
                ui.label("가입한 참여자 이메일");
                ui.text_edit_singleline(&mut self.share_email);
                egui::ComboBox::from_label("문서 권한")
                    .selected_text(&self.share_role)
                    .show_ui(ui, |ui| {
                        for role in ["viewer", "editor", "admin"] {
                            ui.selectable_value(&mut self.share_role, role.into(), role);
                        }
                    });
                ui.small("개인 기기 실행 허용은 다른 사람의 파일·세션 접근을 허용하지 않습니다.");
                if ui.button("권한 적용").clicked() {
                    self.call(
                        ctx,
                        "share",
                        "POST",
                        format!("/api/projects/{}/members", self.project),
                        Some(json!({"email":self.share_email,"role":self.share_role})),
                    );
                }
            });
        self.show_share = share_open;
        let mut history_open = self.show_history;
        egui::Window::new("변경 이력")
            .open(&mut history_open)
            .default_width(600.0)
            .show(ctx, |ui| {
                ui.label("복원 이유");
                ui.text_edit_singleline(&mut self.restore_reason);
                egui::ScrollArea::vertical()
                    .max_height(260.0)
                    .show(ui, |ui| {
                        for item in self.history["history"]
                            .as_array()
                            .cloned()
                            .unwrap_or_default()
                        {
                            ui.horizontal_wrapped(|ui| {
                                ui.strong(item["name"].as_str().unwrap_or("작성자"));
                                ui.label(item["reason"].as_str().unwrap_or(""));
                                ui.monospace(item["revision"].as_str().unwrap_or(""));
                                if ui.button("차이 검토").clicked() {
                                    self.call(
                                        ctx,
                                        &format!("history-preview:{}", self.canvas_id),
                                        "POST",
                                        format!(
                                            "/api/canvases/{}/history/{}/preview",
                                            self.canvas_id,
                                            item["revision"].as_str().unwrap_or("")
                                        ),
                                        Some(json!({"reason":self.restore_reason})),
                                    );
                                }
                            });
                        }
                    });
                if self.history_preview.is_object() {
                    content::json_tree(
                        ui,
                        "이전 버전으로 바뀔 내용",
                        &self.history_preview["changes"],
                    );
                    ui.checkbox(
                        &mut self.restore_confirm,
                        "위 차이와 복원 이유를 검토했습니다",
                    );
                    if ui
                        .add_enabled(
                            self.restore_confirm
                                && !self.restore_reason.trim().is_empty()
                                && self
                                    .session
                                    .as_ref()
                                    .is_some_and(|s| s.status().role == "admin"),
                            egui::Button::new("검토한 버전으로 복원"),
                        )
                        .clicked()
                    {
                        if let Some(s) = &mut self.session {
                            match s.execute_at_revision(
                                vec![Operation::Restore {
                                    source_revision: self.history_preview["sourceRevision"]
                                        .as_str()
                                        .unwrap_or("")
                                        .into(),
                                    reason: self.restore_reason.clone(),
                                    confirm: true,
                                }],
                                self.history_preview["currentRevision"]
                                    .as_str()
                                    .unwrap_or(""),
                            ) {
                                Ok(_) => {
                                    self.restore_confirm = false;
                                    self.history_preview = Value::Null;
                                }
                                Err(e) => self.error = e.to_string(),
                            }
                        }
                    }
                }
            });
        self.show_history = history_open;
        if self.close_requested {
            egui::Window::new("저장 상태를 확인하세요").collapsible(false).show(ctx,|ui|{
            ui.label("서버에 전달되지 않은 변경이 있습니다. 기기 사본을 보존한 뒤 종료하거나 JSON으로 내보낼 수 있습니다.");
            if ui.button("편집 계속").clicked(){self.close_requested=false;self.close_after_store=false;}
            if ui.button("JSON 사본 내보내기").clicked(){self.export_json();}
            if ui.button("기기 저장 확인 후 종료").clicked(){let result=self.session.as_mut().map(|s|s.flush()).transpose();match result{Ok(_)=>{self.close_after_store=true;},Err(e)=>self.error=e.to_string()}}
            if self.close_after_store {ui.label("기기 저장을 기다리고 있습니다.");}
        });
        }
    }
}

impl eframe::App for WorkAnything {
    fn persist_egui_memory(&self) -> bool {
        false
    }
    fn update(&mut self, ctx: &egui::Context, frame: &mut eframe::Frame) {
        let mut metrics = crate::frame_metrics::FrameMetrics::begin();
        // Keep remote changes out of an active OS composition; commit local text
        // before draining it. Permission messages continue to be processed.
        let ime = ctx.input(|i| crate::text_editor::ime_frame(self.composing, &i.events));
        self.composing = ime.composing;
        self.ime_frame = ime;
        let ime_end = ime.commit || ime.cancel;
        if let Some(session) = &mut self.session {
            session.set_composing(ime.composing && self.editors.focused(ctx));
        }
        if let Some(s) = &mut self.session {
            s.mark_presented();
        }
        self.poll(ctx);
        if self.close_after_store
            && self
                .session
                .as_ref()
                .is_none_or(|session| session.status().local_stored)
        {
            self.allow_close = true;
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        }
        metrics.mark("transport-and-jobs");
        if let Some((canvas, request)) = &self.path_request {
            if canvas != &self.canvas_id || self.session.is_none() {
                self.path_request = None;
            } else if let Some(result) = self
                .session
                .as_ref()
                .and_then(|s| s.command_result(request))
                .cloned()
            {
                if result["ok"] != true {
                    self.view.set_path_error(
                        result["message"]
                            .as_str()
                            .unwrap_or("경로 변경이 거부되었습니다. 현재 원문을 다시 확인하세요.")
                            .into(),
                    );
                }
                self.path_request = None;
            }
        }
        if self.session.is_none() {
            self.canvas_snapshot = Default::default();
            self.canvas_snapshot_key.clear();
        }
        if let Some(session) = &self.session {
            let objects = &session.status().objects;
            self.image_panel.retain_object(objects);
            let selected = objects.iter().find(|o| self.view.selection.contains(&o.id));
            self.device.sync_objects(objects, selected);
            self.content.private_previews = self.device.private_previews();
        }
        if !self.composing
            && self.editors.focused(ctx)
            && ctx.input(|i| i.key_pressed(egui::Key::Escape))
        {
            ctx.memory_mut(|m| {
                if let Some(id) = m.focused() {
                    m.surrender_focus(id);
                }
            });
            if let Some(session) = &mut self.session {
                session.clear_text_selection();
            }
            self.view.editing = None;
        }
        if let Some(session) = &self.session {
            if session.status().connection == Connection::Online
                && self.visited_canvas != self.canvas_id
            {
                self.dashboard
                    .mark_visited(ctx, session.api(), &self.profile, session);
                self.visited_canvas = self.canvas_id.clone();
            }
        }
        if let Some(session) = &self.session {
            if self.plugin_generation != session.status().metadata_generation {
                self.plugin_generation = session.status().metadata_generation;
                self.web.close();
                self.extensions.invalidate(ctx, session.api());
            }
        }
        if let Some(session) = &self.session {
            if self.design_panel.prepare_fonts(ctx, session) {
                if let Err(error) = self
                    .content
                    .fonts(self.design_panel.font_assets(), &session.status().objects)
                {
                    self.error = error;
                }
            }
        } else {
            self.design_panel.clear_fonts(ctx);
        }
        // Shared editor undo uses Yrs; private search/SQL fields keep their own undo.
        if self.editors.focused(ctx)
            || ((!ctx.wants_keyboard_input() || self.layers.focused(ctx)) && !self.dialog_open())
        {
            if let Some(session) = &mut self.session {
                let redo = ctx.input_mut(|i| {
                    i.consume_key(
                        egui::Modifiers::COMMAND | egui::Modifiers::SHIFT,
                        egui::Key::Z,
                    ) | i.consume_key(egui::Modifiers::COMMAND, egui::Key::Y)
                });
                let undo = ctx.input_mut(|i| i.consume_key(egui::Modifiers::COMMAND, egui::Key::Z));
                if (undo || redo) && !self.composing {
                    if let Err(error) = if redo { session.redo() } else { session.undo() } {
                        self.error = error.to_string();
                    }
                }
            }
        }
        metrics.mark("device-font-state");
        self.toolbar(ctx);
        if !self.error.is_empty() {
            egui::TopBottomPanel::top("error").show(ctx, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.colored_label(Color32::from_rgb(180, 35, 24), &self.error);
                    if ui.small_button("닫기").clicked() {
                        self.error.clear();
                    }
                });
            });
        }
        if !self.notice.is_empty() {
            egui::TopBottomPanel::top("notice").show(ctx, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.label(&self.notice);
                    if ui.small_button("안내 닫기").clicked() {
                        self.notice.clear();
                    }
                });
            });
        }
        if self.api.is_none() {
            egui::CentralPanel::default().show(ctx, |ui| self.login(ui));
        } else {
            metrics.mark("navigation-inspector");
            egui::TopBottomPanel::bottom("storage").show(ctx, |ui| {
                if let Some(s) = &self.session {
                    let status = s.status();
                    ui.horizontal_wrapped(|ui| {
                        ui.small(if !status.local_error.is_empty() {
                            "기기 저장 실패"
                        } else if status.local_stored {
                            "기기 사본 저장 완료"
                        } else {
                            "기기 저장 중"
                        });
                        ui.separator();
                        ui.small(if status.pending == 0 && status.storage.is_some() {
                            "서버 저장 확인"
                        } else {
                            "서버 저장 대기"
                        });
                        ui.small(format!(
                            "대기 변경 {} · 참여자 {}",
                            status.pending,
                            status.peers.len()
                        ));
                        let reflected = status
                            .peers
                            .iter()
                            .filter(|p| {
                                p["appliedRevision"].as_str() == Some(status.revision.as_str())
                            })
                            .count();
                        ui.small(format!(
                            "현재 버전 적용 확인 {reflected}/{}",
                            status.peers.len()
                        ));
                        if !status.error.is_empty() {
                            ui.colored_label(Color32::DARK_RED, &status.error);
                        }
                        if !status.local_error.is_empty() {
                            ui.colored_label(Color32::DARK_RED, &status.local_error);
                        }
                    });
                }
            });
            egui::CentralPanel::default()
                .frame(egui::Frame::new().fill(ctx.style().visuals.panel_fill))
                .show(ctx, |ui| self.dock_ui(ui));
        }
        metrics.mark("canvas-plan-paint");
        self.dialogs(ctx);
        self.compare.show(ctx, self.session.as_ref());
        self.evidence
            .show(ctx, self.session.as_mut(), &self.view.selection);
        self.image_panel
            .show_window(ctx, self.session.as_mut(), &self.content);
        if let Some(api) = &self.api {
            self.extensions
                .show(ctx, api, self.session.as_mut(), &self.view.selection);
            if self.extensions.take_changed() {
                self.web.close();
            }
            if let Some(id) = self.extensions.take_open_renderer() {
                if let Some(object) = self
                    .session
                    .as_ref()
                    .and_then(|s| s.status().objects.iter().find(|o| o.id == id))
                    .cloned()
                {
                    self.open_web_object(ctx, &object);
                }
            }
        } else {
            self.extensions.close();
        }
        if let Some(api) = self.api.as_ref() {
            self.account_api = None;
            self.account
                .show(ctx, api, self.session.as_mut(), &self.settings);
        } else if self.account.open {
            // A blocking reqwest client owns an internal runtime. Construct it
            // only when this panel needs it, never on every login-screen frame.
            if self
                .account_api
                .as_ref()
                .is_none_or(|(endpoint, _)| endpoint != &self.server)
            {
                match ApiClient::new(&self.server) {
                    Ok(api) => self.account_api = Some((self.server.clone(), api)),
                    Err(error) => {
                        self.account.close();
                        self.account_api = None;
                        self.error = error.to_string();
                    }
                }
            }
            if let Some((_, api)) = &self.account_api {
                self.account.show(ctx, api, None, &self.settings);
            }
        } else {
            self.account_api = None;
        }
        if self.session.is_some() {
            let mut open = self.agent.open;
            egui::Window::new("에이전트·미디어")
                .open(&mut open)
                .default_size([1020.0, 700.0])
                .show(ctx, |ui| {
                    if let Some(session) = &mut self.session {
                        let api = session.api().clone();
                        let device = self.device.client();
                        if let Err(error) = self.agent.show(ui, &api, device.as_ref(), session) {
                            self.error = error;
                        }
                    }
                });
            if !open && self.agent.open {
                self.agent.close();
            }
            self.agent.open = open;
        } else {
            self.agent.close();
        }
        if let Some(session) = &self.session {
            let ops = self.graph.show(
                ctx,
                &session.status().objects,
                &format!(
                    "{}:{}:{}",
                    self.canvas_id,
                    session.status().revision,
                    session.status().document_generation
                ),
                session.editable(),
            );
            self.execute(ops);
        }
        if let Some(session) = &mut self.session {
            if let Some(frames) =
                self.presentation
                    .show(ctx, session, &mut self.content, &self.settings)
            {
                self.export_slides(ctx, frames);
            }
        } else {
            self.presentation.reset(ctx, None);
        }
        if let Some(session) = &mut self.session {
            self.web.set_device(self.device.client());
            self.web.show(
                ctx,
                frame,
                session,
                self.show_settings
                    || self.show_share
                    || self.show_history
                    || self.close_requested
                    || self.device.open
                    || self.auth.is_open()
                    || self.account.open
                    || self.extensions.open
                    || self.image_panel.is_open()
                    || self.compare.open
                    || self.evidence.open
                    || self.presentation.active
                    || self.presentation.open
                    || self.agent.open
                    || self.graph.open
                    || self.import_preview.is_some()
                    || self.manage.is_some(),
            );
        } else {
            self.web.close();
        }
        if let (Some(_), Some(session)) = (&self.api, &self.session) {
            let object = session
                .status()
                .objects
                .iter()
                .find(|o| self.view.selection.contains(&o.id));
            let ops = self
                .device
                .show(ctx, &mut self.jobs, &self.profile, session, object);
            self.execute(ops);
        }
        self.composing = ime.ongoing;
        if ime_end && !ime.ongoing {
            self.composing = false;
            if let Some(s) = &mut self.session {
                s.set_composing(false);
            }
        }
        metrics.mark("dialogs-web-device");
        self.auth.show(ctx, frame);
        if let Some((api, auth)) = self.auth.take_auth() {
            if let Err(e) = self.accept_auth(ctx, api, auth) {
                self.error = e;
            }
        }
        if ctx.input(|i| i.viewport().close_requested()) && !self.allow_close {
            let unsafe_close = self
                .session
                .as_ref()
                .is_some_and(|s| s.status().pending > 0 || !s.status().local_stored);
            if unsafe_close {
                ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
                self.close_requested = true;
            }
        }
        ctx.request_repaint_after(Duration::from_millis(40));
        metrics.mark("auth-close");
        metrics.finish(
            self.session
                .as_ref()
                .map_or(0, |s| s.status().objects.len()),
            ctx.input(|i| i.events.len()),
            frame.info().cpu_usage,
        );
    }
    fn save(&mut self, _storage: &mut dyn eframe::Storage) {
        if let Err(e) = self.save_profile_settings() {
            self.error = e;
        }
        if let Some(s) = &mut self.session {
            if let Err(e) = s.flush() {
                self.error = e.to_string();
            }
        }
    }
}
