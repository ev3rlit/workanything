//! Native account administration and immutable snapshot sharing. All HTTP and
//! file writes run in scoped background jobs. Snapshot preview never owns a
//! DocumentSession, so it cannot execute document or device commands.
use crate::{canvas::CanvasView, content::Content, settings::Settings};
use base64::{engine::general_purpose::STANDARD, Engine};
use egui::{Context, Ui};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::mpsc};
use wa_client::{ApiClient, DocumentSession};
use wa_core::Object;

struct Event {
    epoch: u64,
    kind: Kind,
    result: Result<Value, String>,
}
#[derive(Clone)]
enum Kind {
    Refresh,
    Members,
    Mutate,
    Snapshots,
    Publish,
    Rotate(String, u32),
    Preview,
    Save,
}
struct Preview {
    document: Value,
    objects: Vec<Object>,
    canvas: CanvasView,
    content: Content,
    id: String,
}
impl Preview {
    fn new(value: Value) -> Result<Self, String> {
        if value["readOnly"] != true || value["protocolVersion"] != 1 || value["schemaVersion"] != 1
        {
            return Err("지원하는 읽기 전용 고정 버전이 아닙니다".into());
        }
        let objects: Vec<Object> = serde_json::from_value(value["objects"].clone())
            .map_err(|_| "고정 버전 오브젝트 형식을 확인하세요")?;
        if objects.len() > 5_000 {
            return Err("고정 버전 오브젝트 수 제한 초과".into());
        }
        wa_core::restore(&wa_core::state(&wa_core::new_doc()), &objects)
            .map_err(|e| e.to_string())?;
        let mut content = Content::default();
        let mut total = 0usize;
        let mut fonts = Vec::new();
        for asset in value["assets"].as_array().into_iter().flatten() {
            let id = asset["id"].as_str().ok_or("첨부 ID가 없습니다")?;
            if id.is_empty() || id.len() > 128 || content.assets.contains_key(id) {
                return Err("첨부 ID 중복·길이 오류".into());
            }
            let bytes = STANDARD
                .decode(asset["base64"].as_str().ok_or("첨부 본문이 없습니다")?)
                .map_err(|_| "첨부 인코딩 오류")?;
            total = total.saturating_add(bytes.len());
            if total > 100 * 1024 * 1024 {
                return Err("네이티브 고정 버전 첨부 미리보기는 합계 100MiB까지 지원합니다".into());
            }
            let reference = format!("/api/assets/{id}");
            let mime = asset["mime"].as_str().unwrap_or("application/octet-stream");
            if mime.starts_with("font/")
                || objects.iter().any(|object| {
                    object.kind == "font"
                        && object.data["font"]["url"].as_str() == Some(reference.as_str())
                })
            {
                fonts.push(wa_canvas::Asset {
                    reference,
                    mime: mime.into(),
                    bytes: bytes.clone(),
                });
            }
            content.assets.insert(id.into(), Ok(bytes));
        }
        content.fonts(&fonts, &objects)?;
        let mut canvas = CanvasView::default();
        canvas.fit(&objects);
        Ok(Self {
            id: format!(
                "{}:{}",
                value["snapshot"]["id"], value["snapshot"]["generation"]
            ),
            document: value,
            objects,
            canvas,
            content,
        })
    }
}

pub struct AccountPanel {
    pub open: bool,
    epoch: u64,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    scope: String,
    canvas: String,
    public: bool,
    pending: usize,
    error: String,
    notice: String,
    data: Value,
    members: Value,
    snapshots: Value,
    token_label: String,
    token_hours: u32,
    issued_token: String,
    invite_token: String,
    shared_link: String,
    selected_project: String,
    selected_user: String,
    member_role: String,
    invite_email: String,
    invite_role: String,
    invite_hours: u32,
    visibility: String,
    snapshot_title: String,
    preview: Option<Preview>,
}
impl Default for AccountPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            open: false,
            epoch: 0,
            tx,
            rx,
            scope: String::new(),
            canvas: String::new(),
            public: false,
            pending: 0,
            error: String::new(),
            notice: String::new(),
            data: Value::Null,
            members: Value::Null,
            snapshots: Value::Null,
            token_label: String::new(),
            token_hours: 168,
            issued_token: String::new(),
            invite_token: String::new(),
            shared_link: String::new(),
            selected_project: String::new(),
            selected_user: String::new(),
            member_role: "viewer".into(),
            invite_email: String::new(),
            invite_role: "viewer".into(),
            invite_hours: 48,
            visibility: "members".into(),
            snapshot_title: String::new(),
            preview: None,
        }
    }
}
fn secret_clear(value: &mut String) {
    if !value.is_empty() {
        value.replace_range(.., &"\0".repeat(value.len()));
        value.clear();
    }
}
fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or("").into()
}
fn array(value: &Value, key: &str) -> Vec<Value> {
    value[key].as_array().cloned().unwrap_or_default()
}
fn segment(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    {
        Err("식별자가 유효하지 않습니다".into())
    } else {
        Ok(value)
    }
}
fn link(api: &ApiClient, id: &str, generation: u32, ticket: &str) -> Result<String, String> {
    segment(id)?;
    if generation == 0 || generation > 100 {
        return Err("고정 버전 세대를 확인하세요".into());
    }
    let mut url = url::Url::parse(api.endpoint()).map_err(|_| "서버 주소 오류")?;
    let mut form = url::form_urlencoded::Serializer::new(String::new());
    form.append_pair("snapshot", id)
        .append_pair("generation", &generation.to_string());
    if !ticket.is_empty() {
        if ticket.len() > 256 || ticket.contains(['\r', '\n']) {
            return Err("읽기 티켓 오류".into());
        }
        form.append_pair("ticket", ticket);
    }
    url.set_fragment(Some(&form.finish()));
    Ok(url.to_string())
}
fn parse_link(raw: &str) -> Result<(ApiClient, String, u32, String), String> {
    if raw.len() > 16_384 {
        return Err("고정 공유 링크가 너무 깁니다".into());
    }
    let mut url = url::Url::parse(raw).map_err(|_| "고정 공유 링크를 확인하세요")?;
    if url.path() != "/" || url.query().is_some() {
        return Err("서버 루트의 고정 공유 링크를 사용하세요".into());
    }
    let pairs = url::form_urlencoded::parse(
        url.fragment()
            .ok_or("snapshot fragment가 없습니다")?
            .as_bytes(),
    )
    .collect::<Vec<_>>();
    let get = |name: &str| -> Result<String, String> {
        let values = pairs.iter().filter(|(k, _)| k == name).collect::<Vec<_>>();
        if values.len() != 1 {
            Err("고정 링크 매개변수 중복·누락".into())
        } else {
            Ok(values[0].1.to_string())
        }
    };
    if pairs.len() != 3 {
        return Err("익명 미리보기는 snapshot·generation·ticket 링크가 필요합니다".into());
    }
    let id = get("snapshot")?;
    segment(&id)?;
    let generation = get("generation")?
        .parse::<u32>()
        .map_err(|_| "세대 번호 오류")?;
    if generation == 0 || generation > 100 {
        return Err("세대 번호 오류".into());
    }
    let ticket = get("ticket")?;
    if !(32..=256).contains(&ticket.len())
        || !ticket
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    {
        return Err("읽기 티켓 형식 오류".into());
    }
    url.set_fragment(None);
    let api = ApiClient::new(url.as_str()).map_err(|e| e.to_string())?;
    Ok((api, id, generation, ticket))
}
fn bundle(api: &ApiClient) -> Result<Value, String> {
    let me = api.me().map_err(|e| e.to_string())?;
    let config = api
        .request("GET", "/api/identity/config", None)
        .map_err(|e| e.to_string())?;
    let tokens = api
        .request("GET", "/api/identity/cli-tokens", None)
        .map_err(|e| e.to_string())?;
    let mut result = json!({"me":me["user"],"config":config,"tokens":tokens["tokens"]});
    if me["user"]["serverAdmin"] == true {
        for (key, path) in [
            ("users", "/api/admin/users"),
            ("projects", "/api/admin/projects"),
            ("invites", "/api/admin/invites"),
        ] {
            result[key] = api.request("GET", path, None).map_err(|e| e.to_string())?[key].clone();
        }
    }
    Ok(result)
}
impl AccountPanel {
    pub fn close(&mut self) {
        self.open = false;
        self.epoch = self.epoch.wrapping_add(1);
        self.pending = 0;
        self.public = false;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.scope.clear();
        self.canvas.clear();
        self.data = Value::Null;
        self.members = Value::Null;
        self.snapshots = Value::Null;
        self.preview = None;
        secret_clear(&mut self.issued_token);
        secret_clear(&mut self.invite_token);
        secret_clear(&mut self.shared_link);
        self.invite_email.clear();
        self.error.clear();
        self.notice.clear();
    }
    fn job(
        &mut self,
        ctx: &Context,
        kind: Kind,
        work: impl FnOnce() -> Result<Value, String> + Send + 'static,
    ) {
        self.pending += 1;
        self.error.clear();
        let tx = self.tx.clone();
        let epoch = self.epoch;
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let result = work();
            let _ = tx.send(Event {
                epoch,
                kind,
                result,
            });
            ctx.request_repaint();
        });
    }
    fn refresh(&mut self, ctx: &Context, api: &ApiClient) {
        let api = api.clone();
        self.job(ctx, Kind::Refresh, move || bundle(&api));
    }
    fn request(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        kind: Kind,
        method: &str,
        path: String,
        body: Option<Value>,
    ) {
        let api = api.clone();
        let method = method.to_owned();
        self.job(ctx, kind, move || {
            api.request(&method, &path, body.as_ref())
                .map_err(|e| e.to_string())
        });
    }
    /// Explicitly opens an anonymous ticket link. Existing bearer credentials
    /// are not attached; the server is pinned to the supplied HTTPS/loopback URL.
    pub fn open_public(&mut self, ctx: &Context, raw: &str) -> Result<(), String> {
        let (api, id, generation, mut ticket) = parse_link(raw)?;
        self.close();
        self.open = true;
        self.public = true;
        self.job(ctx, Kind::Preview, move || {
            let result = api
                .public_snapshot(&id, generation, &ticket)
                .map_err(|e| e.to_string());
            secret_clear(&mut ticket);
            result
        });
        Ok(())
    }
    fn poll(&mut self, ctx: &Context, api: &ApiClient) {
        for event in self.rx.try_iter().collect::<Vec<_>>() {
            if event.epoch != self.epoch {
                continue;
            }
            self.pending = self.pending.saturating_sub(1);
            let value = match event.result {
                Ok(v) => v,
                Err(e) => {
                    self.error = e;
                    continue;
                }
            };
            match event.kind {
                Kind::Refresh => {
                    self.data = value;
                    if self.selected_project.is_empty() {
                        self.selected_project = array(&self.data, "projects")
                            .first()
                            .map(|p| text(p, "id"))
                            .unwrap_or_default();
                    }
                    if self.selected_user.is_empty() {
                        self.selected_user = array(&self.data, "users")
                            .first()
                            .map(|p| text(p, "id"))
                            .unwrap_or_default();
                    }
                }
                Kind::Members => self.members = value,
                Kind::Snapshots => self.snapshots = value,
                Kind::Preview => match Preview::new(value) {
                    Ok(preview) => self.preview = Some(preview),
                    Err(e) => self.error = e,
                },
                Kind::Mutate => {
                    if let Some(token) = value["token"].as_str() {
                        if value.get("entry").is_some() {
                            secret_clear(&mut self.issued_token);
                            self.issued_token = token.into();
                        } else {
                            secret_clear(&mut self.invite_token);
                            self.invite_token = token.into();
                        }
                    }
                    self.notice = "서버가 변경을 확인했습니다".into();
                    self.refresh(ctx, api);
                    self.load_snapshots(ctx, api);
                }
                Kind::Publish => {
                    let id = text(&value["snapshot"], "id");
                    let generation = value["snapshot"]["generation"].as_u64().unwrap_or(0) as u32;
                    let previous_ticket = parse_link(&self.shared_link)
                        .ok()
                        .filter(|(_, old_id, _, _)| old_id == &id)
                        .map(|(_, _, _, ticket)| ticket);
                    let mut ticket = value["ticket"]
                        .as_str()
                        .map(str::to_owned)
                        .or(previous_ticket)
                        .unwrap_or_default();
                    if value["snapshot"]["visibility"] == "ticket" && ticket.is_empty() {
                        secret_clear(&mut self.shared_link);
                        self.notice =
                            "새 세대를 게시했습니다. 읽기 링크를 새로 받으려면 티켓을 회전하세요"
                                .into();
                    } else {
                        match link(api, &id, generation, &ticket) {
                            Ok(v) => {
                                secret_clear(&mut self.shared_link);
                                self.shared_link = v;
                            }
                            Err(e) => self.error = e,
                        }
                    }
                    secret_clear(&mut ticket);
                    self.load_snapshots(ctx, api);
                }
                Kind::Rotate(id, generation) => {
                    match link(api, &id, generation, value["ticket"].as_str().unwrap_or("")) {
                        Ok(v) => {
                            secret_clear(&mut self.shared_link);
                            self.shared_link = v;
                        }
                        Err(e) => self.error = e,
                    }
                    self.notice =
                        "새 읽기 티켓을 발급했습니다. 이전 티켓은 서버에서 회수되었습니다".into();
                }
                Kind::Save => self.notice = "고정 버전 사본을 저장했습니다".into(),
            }
        }
    }
    fn load_snapshots(&mut self, ctx: &Context, api: &ApiClient) {
        if !self.canvas.is_empty() {
            self.request(
                ctx,
                api,
                Kind::Snapshots,
                "GET",
                format!("/api/canvases/{}/snapshots", self.canvas),
                None,
            );
        }
    }
    pub fn show(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        session: Option<&mut DocumentSession>,
        settings: &Settings,
    ) {
        if !self.open {
            return;
        }
        let canvas = session.as_ref().map(|s| s.canvas_id()).unwrap_or("");
        if !self.public {
            let Some(auth) = api.auth() else {
                self.close();
                return;
            };
            let scope = format!("{}:{}", api.endpoint(), auth.user.id);
            if self.scope.is_empty() {
                self.scope = scope;
                self.canvas = canvas.into();
                self.refresh(ctx, api);
                self.load_snapshots(ctx, api);
            } else if self.scope != scope || self.canvas != canvas {
                self.close();
                return;
            }
        }
        self.poll(ctx, api);
        let mut open = self.open;
        egui::Window::new(if self.public {"고정 공유 · 읽기 전용"} else {"계정·서버 관리·고정 공유"}).id(egui::Id::new("native-account")).open(&mut open).default_size([900.0,720.0]).show(ctx,|ui|{
            if self.pending != 0 {ui.spinner();ctx.request_repaint_after(std::time::Duration::from_millis(50));}
            if !self.error.is_empty(){ui.colored_label(egui::Color32::DARK_RED,&self.error);}
            if !self.notice.is_empty(){ui.label(&self.notice);}
            egui::ScrollArea::vertical().id_salt("account-scroll").show(ui,|ui|{
                if !self.public {self.account_ui(ui,ctx,api); if let Some(session)=session {self.snapshot_ui(ui,ctx,api,session);}}
                if let Some(preview)=&mut self.preview {
                    ui.separator();ui.heading(preview.document["snapshot"]["title"].as_str().unwrap_or("고정 버전"));
                    ui.label(format!("세대 {} · 원본 {} · 읽기 전용",preview.document["snapshot"]["generation"],preview.document["snapshot"]["sourceRevision"]));
                    ui.small("기기 실행과 문서 변경은 제공하지 않습니다. 외부 콘텐츠는 자동으로 연결하지 않습니다.");
                    ui.horizontal(|ui|{if ui.button("전체 보기").clicked(){preview.canvas.fit(&preview.objects);}
if ui.button("JSON·첨부 사본 저장").clicked(){if let Some(path)=rfd::FileDialog::new().set_file_name("workanything-snapshot.json").save_file(){let value=preview.document.clone();let tx=self.tx.clone();let epoch=self.epoch;let ctx=ctx.clone();std::thread::spawn(move||{let result=save(path,&value);let _=tx.send(Event{epoch,kind:Kind::Save,result});ctx.request_repaint();});}}});
                    ui.allocate_ui(egui::vec2(ui.available_width(),460.0),|ui|{let _=preview.canvas.show(ui,&preview.objects,&mut preview.content,settings,false,&preview.id);});
                    for object in &preview.objects {if preview.canvas.selection.contains(&object.id){egui::CollapsingHeader::new(format!("{} · 원본",object.title)).show(ui,|ui|crate::content::json_tree(ui,"오브젝트",&serde_json::to_value(object).unwrap_or(Value::Null)));}}
                }
            });
        });
        if !open {
            self.close();
        }
    }
    fn account_ui(&mut self, ui: &mut Ui, ctx: &Context, api: &ApiClient) {
        ui.heading(format!(
            "{} · {}",
            text(&self.data["me"], "name"),
            text(&self.data["me"], "email")
        ));
        if ui
            .add_enabled(self.pending == 0, egui::Button::new("계정 목록 새로고침"))
            .clicked()
        {
            self.refresh(ctx, api);
        }
        ui.separator();
        ui.heading("개인 CLI·에이전트 토큰");
        ui.small(
            "현재 계정의 동일한 문서 권한을 사용합니다. 발급된 원문은 이 창 메모리에만 표시합니다.",
        );
        ui.horizontal(|ui| {
            ui.label("이름");
            ui.add(egui::TextEdit::singleline(&mut self.token_label).char_limit(80));
            ui.label("시간");
            ui.add(egui::DragValue::new(&mut self.token_hours).range(1..=720));
            if ui
                .add_enabled(
                    self.pending == 0 && !self.token_label.trim().is_empty(),
                    egui::Button::new("토큰 발급"),
                )
                .clicked()
            {
                secret_clear(&mut self.issued_token);
                self.request(
                    ctx,
                    api,
                    Kind::Mutate,
                    "POST",
                    "/api/identity/cli-tokens".into(),
                    Some(json!({"label":self.token_label,"ttlHours":self.token_hours})),
                );
            }
        });
        secret_ui(ui, "새 CLI 토큰", &mut self.issued_token);
        for entry in array(&self.data, "tokens") {
            ui.horizontal(|ui| {
                ui.label(format!(
                    "{} · {} · 만료 {}",
                    text(&entry, "label"),
                    text(&entry, "fingerprint"),
                    entry["expiresAt"]
                ));
                if ui
                    .add_enabled(self.pending == 0, egui::Button::new("회수"))
                    .clicked()
                {
                    secret_clear(&mut self.issued_token);
                    self.request(
                        ctx,
                        api,
                        Kind::Mutate,
                        "DELETE",
                        format!("/api/identity/cli-tokens/{}", text(&entry, "id")),
                        None,
                    );
                }
            });
        }
        if self.data["me"]["serverAdmin"] != true {
            return;
        }
        ui.separator();
        ui.heading("서버 가입 정책");
        let mut public = self.data["config"]["publicSignup"] == true;
        if ui
            .add_enabled(
                self.pending == 0 && self.data["config"]["operatorAllowsPublicSignup"] == true,
                egui::Checkbox::new(&mut public, "공개 가입 허용"),
            )
            .changed()
        {
            self.request(
                ctx,
                api,
                Kind::Mutate,
                "PATCH",
                "/api/admin/settings".into(),
                Some(json!({"publicSignup":public})),
            );
        }
        ui.small("운영자 환경 설정이 차단한 공개 가입은 여기서 완화할 수 없습니다.");
        egui::CollapsingHeader::new("사용자 활성 상태·서버 관리자").show(ui, |ui| {
            for user in array(&self.data, "users") {
                ui.push_id(text(&user, "id"), |ui| {
                    ui.horizontal(|ui| {
                        ui.label(format!(
                            "{} · {}",
                            text(&user, "name"),
                            text(&user, "email")
                        ));
                        let mut admin = user["serverAdmin"] == true;
                        let mut disabled = user["disabled"] == true;
                        if ui
                            .add_enabled(
                                self.pending == 0,
                                egui::Checkbox::new(&mut admin, "서버 관리자"),
                            )
                            .changed()
                        {
                            self.request(
                                ctx,
                                api,
                                Kind::Mutate,
                                "PATCH",
                                format!("/api/admin/users/{}", text(&user, "id")),
                                Some(json!({"serverAdmin":admin})),
                            );
                        }
                        if ui
                            .add_enabled(
                                self.pending == 0,
                                egui::Checkbox::new(&mut disabled, "비활성"),
                            )
                            .changed()
                        {
                            self.request(
                                ctx,
                                api,
                                Kind::Mutate,
                                "PATCH",
                                format!("/api/admin/users/{}", text(&user, "id")),
                                Some(json!({"disabled":disabled})),
                            );
                        }
                    });
                });
            }
            ui.small("마지막 활성 관리자 보호·세션 회수는 서버가 검증합니다.");
        });
        egui::CollapsingHeader::new("프로젝트 멤버 권한").show(ui, |ui| {
            choose(
                ui,
                "프로젝트",
                &mut self.selected_project,
                &array(&self.data, "projects"),
                "title",
            );
            choose(
                ui,
                "사용자",
                &mut self.selected_user,
                &array(&self.data, "users"),
                "email",
            );
            role(ui, "프로젝트 역할", &mut self.member_role, true);
            ui.horizontal(|ui| {
                if ui
                    .add_enabled(
                        self.pending == 0 && !self.selected_project.is_empty(),
                        egui::Button::new("현재 멤버 조회"),
                    )
                    .clicked()
                {
                    self.request(
                        ctx,
                        api,
                        Kind::Members,
                        "GET",
                        format!("/api/projects/{}/members", self.selected_project),
                        None,
                    );
                }
                if ui
                    .add_enabled(
                        self.pending == 0
                            && !self.selected_user.is_empty()
                            && !self.selected_project.is_empty(),
                        egui::Button::new("선택 역할 적용"),
                    )
                    .clicked()
                {
                    self.request(
                        ctx,
                        api,
                        Kind::Mutate,
                        "POST",
                        format!("/api/admin/projects/{}/members", self.selected_project),
                        Some(json!({"userId":self.selected_user,"role":self.member_role})),
                    );
                }
            });
            for member in array(&self.members, "members") {
                ui.label(format!(
                    "{} · {}",
                    text(&member, "email"),
                    text(&member, "role")
                ));
            }
        });
        egui::CollapsingHeader::new("초대 발급·회수").show(ui,|ui|{
            ui.label("이메일");ui.add(egui::TextEdit::singleline(&mut self.invite_email).char_limit(254));role(ui,"초대 역할",&mut self.invite_role,false);ui.label("유효 시간");ui.add(egui::DragValue::new(&mut self.invite_hours).range(1..=168));
            if ui.add_enabled(self.pending == 0&&self.invite_email.contains('@'),egui::Button::new("선택 프로젝트에 초대 발급")).clicked(){secret_clear(&mut self.invite_token);self.request(ctx,api,Kind::Mutate,"POST","/api/admin/invites".into(),Some(json!({"email":self.invite_email,"role":self.invite_role,"projectId":if self.selected_project.is_empty(){Value::Null}else{json!(self.selected_project)},"expiresHours":self.invite_hours})));}
            secret_ui(ui,"새 초대 토큰",&mut self.invite_token);
            for invitation in array(&self.data,"invites"){ui.horizontal(|ui|{ui.label(format!("{} · {} · 만료 {} · 사용 {}",text(&invitation,"email"),text(&invitation,"role"),invitation["expiresAt"],invitation["usedAt"]));if ui.add_enabled(self.pending == 0,egui::Button::new("초대 회수")).clicked(){secret_clear(&mut self.invite_token);self.request(ctx,api,Kind::Mutate,"DELETE",format!("/api/admin/invites/{}",text(&invitation,"id")),None);}});}
        });
    }
    fn snapshot_ui(
        &mut self,
        ui: &mut Ui,
        ctx: &Context,
        api: &ApiClient,
        session: &DocumentSession,
    ) {
        ui.separator();
        ui.heading("고정 버전 공유");
        ui.small(
            "게시된 세대의 내용·첨부는 고정됩니다. 회수해도 다운로드한 사본은 삭제되지 않습니다.",
        );
        let saved = session.status().connection == wa_client::Connection::Online
            && session.status().pending == 0
            && !session.status().revision.is_empty();
        let admin = session.status().role == "admin";
        ui.horizontal(|ui| {
            ui.label("게시 제목");
            ui.add(egui::TextEdit::singleline(&mut self.snapshot_title).char_limit(200));
            egui::ComboBox::from_id_salt("snapshot-visibility")
                .selected_text(&self.visibility)
                .show_ui(ui, |ui| {
                    ui.selectable_value(
                        &mut self.visibility,
                        "members".into(),
                        "현재 프로젝트 팀원",
                    );
                    ui.selectable_value(&mut self.visibility, "ticket".into(), "링크를 가진 사람");
                });
        });
        ui.horizontal(|ui|{if ui.add_enabled(self.pending == 0,egui::Button::new("고정 공유 새로고침")).clicked(){self.load_snapshots(ctx,api);}
if ui.add_enabled(self.pending == 0&&saved&&admin,egui::Button::new("저장된 현재 버전 게시")).clicked(){self.request(ctx,api,Kind::Publish,"POST",format!("/api/canvases/{}/snapshots",self.canvas),Some(json!({"revision":session.status().revision,"title":if self.snapshot_title.trim().is_empty(){Value::Null}else{json!(self.snapshot_title)},"visibility":self.visibility})));}});
        secret_ui(ui, "새 고정 공유 링크", &mut self.shared_link);
        for snapshot in array(&self.snapshots, "snapshots") {
            ui.push_id(text(&snapshot,"id"),|ui|{ui.group(|ui|{
            let id=text(&snapshot,"id");let generation=snapshot["generation"].as_u64().unwrap_or(0) as u32;let active=snapshot["revoked"]!=true;
            ui.strong(format!("{} · 세대 {} · {}",text(&snapshot,"title"),generation,if active{"활성"}else{"회수"}));
            ui.horizontal_wrapped(|ui|{
                if ui.add_enabled(self.pending == 0&&active,egui::Button::new("읽기 전용 미리보기·다운로드")).clicked(){let api=api.clone();let preview_id=id.clone();self.job(ctx,Kind::Preview,move||api.authenticated_snapshot(&preview_id,generation).map_err(|e|e.to_string()));}
                if ui.add_enabled(self.pending == 0&&active&&admin&&saved,egui::Button::new("최신 문서로 새 세대 게시")).clicked(){self.request(ctx,api,Kind::Publish,"PATCH",format!("/api/snapshots/{id}"),Some(json!({"expectedGeneration":generation,"revision":session.status().revision,"title":if self.snapshot_title.trim().is_empty(){Value::Null}else{json!(self.snapshot_title)}})));}
                if ui.add_enabled(self.pending == 0&&active&&admin&&snapshot["visibility"]=="ticket",egui::Button::new("읽기 링크 회전")).clicked(){self.request(ctx,api,Kind::Rotate(id.clone(),generation),"POST",format!("/api/snapshots/{id}/ticket"),None);}
                if ui.add_enabled(self.pending == 0&&active&&admin,egui::Button::new("공유 회수")).clicked(){secret_clear(&mut self.shared_link);self.preview=None;self.request(ctx,api,Kind::Mutate,"DELETE",format!("/api/snapshots/{id}"),None);}
            });
            if snapshot["visibility"]=="members"&&active && ui.button("팀원 링크 복사").clicked(){if let Ok(link)=link(api,&id,generation,""){ctx.copy_text(link);}}
        });});
        }
    }
}
impl Drop for AccountPanel {
    fn drop(&mut self) {
        self.close();
    }
}
fn save(path: PathBuf, value: &Value) -> Result<Value, String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| "고정 버전 직렬화 오류")?;
    let parent = path.parent().ok_or("저장 폴더 오류")?;
    use std::io::Write;
    let mut temp =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "저장 폴더를 열 수 없습니다")?;
    temp.write_all(&bytes)
        .map_err(|_| "고정 버전 사본 쓰기 오류")?;
    temp.as_file().sync_all().map_err(|_| "사본 동기화 오류")?;
    temp.persist(path).map_err(|_| "사본 저장 오류")?;
    Ok(json!({"saved":true}))
}
fn secret_ui(ui: &mut Ui, label: &str, value: &mut String) {
    if !value.is_empty() {
        ui.label(label);
        let mut display = value.clone();
        ui.add(
            egui::TextEdit::singleline(&mut display)
                .password(true)
                .interactive(false),
        );
        secret_clear(&mut display);
        ui.horizontal(|ui| {
            if ui.button(format!("{label} 복사")).clicked() {
                ui.ctx().copy_text(value.clone());
            }
            if ui.button("메모리에서 지우기").clicked() {
                secret_clear(value);
            }
        });
    }
}
fn choose(ui: &mut Ui, label: &str, current: &mut String, items: &[Value], field: &str) {
    egui::ComboBox::from_id_salt(label)
        .selected_text(
            items
                .iter()
                .find(|i| i["id"] == *current)
                .map(|i| text(i, field))
                .unwrap_or_else(|| "선택".into()),
        )
        .show_ui(ui, |ui| {
            for item in items {
                ui.selectable_value(current, text(item, "id"), text(item, field));
            }
        });
}
fn role(ui: &mut Ui, label: &str, current: &mut String, remove: bool) {
    egui::ComboBox::from_id_salt(label)
        .selected_text(current.as_str())
        .show_ui(ui, |ui| {
            for value in ["viewer", "editor", "admin"]
                .into_iter()
                .chain(remove.then_some("none"))
            {
                ui.selectable_value(current, value.into(), value);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_link_has_pinned_origin_and_private_ticket() {
        let api = ApiClient::new("https://app.invalid").unwrap();
        let raw = link(&api, "id-1", 2, &"a".repeat(64)).unwrap();
        let (client, id, generation, ticket) = parse_link(&raw).unwrap();
        assert_eq!(client.endpoint(), api.endpoint());
        assert_eq!(id, "id-1");
        assert_eq!(generation, 2);
        assert_eq!(ticket.len(), 64);
        assert!(!client.endpoint().contains("ticket"));
        assert!(
            parse_link("http://remote.invalid/#snapshot=x&generation=1&ticket=secret").is_err()
        );
        assert!(parse_link(&(raw + "&snapshot=x")).is_err());
    }
    #[test]
    fn snapshot_preview_is_read_only_and_assets_are_local() {
        assert!(Preview::new(json!({"readOnly":false})).is_err());
        let preview=Preview::new(json!({"readOnly":true,"protocolVersion":1,"schemaVersion":1,"objects":[],"snapshot":{"id":"x","generation":1},"assets":[{"id":"image","base64":"aGk="}]})).unwrap();
        assert_eq!(preview.content.assets["image"].as_ref().unwrap(), b"hi");
    }
    #[test]
    #[ignore = "fresh authority binary and real HTTP; task verify:rust-account-panel"]
    fn real_account_snapshot_api() {
        use sha2::{Digest, Sha256};
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
            thread,
            time::{Duration, Instant},
        };
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        fn wait(mut ready: impl FnMut() -> bool) {
            let start = Instant::now();
            while !ready() {
                assert!(start.elapsed() < Duration::from_secs(30), "fixture timeout");
                thread::sleep(Duration::from_millis(20));
            }
        }
        fn pump(panel: &mut AccountPanel, ctx: &Context, api: &ApiClient) {
            wait(|| {
                panel.poll(ctx, api);
                assert!(panel.error.is_empty(), "panel API failed: {}", panel.error);
                panel.pending == 0
            });
        }
        let started = Instant::now();
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let data = temp.path().join("data");
        let clean = || {
            let mut command = Command::new(&binary);
            for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
                command.env_remove(key);
            }
            command
                .env("RUST_LOG", "error")
                .env("WA_PUBLIC_SIGNUP", "true");
            command
        };
        assert!(clean()
            .arg("--data-dir")
            .arg(&data)
            .args([
                "bootstrap-admin",
                "--email",
                "admin@native-account.invalid",
                "--name",
                "Native admin"
            ])
            .env("WA_BOOTSTRAP_PASSWORD", &password)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap()
            .success());
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        drop(socket);
        let _owned = Owned(
            clean()
                .args(["--bind", &address.to_string(), "--data-dir"])
                .arg(&data)
                .arg("--web-dir")
                .arg(temp.path().join("no-web"))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let anon = ApiClient::new(format!("http://{address}")).unwrap();
        wait(|| anon.request("GET", "/api/health", None).is_ok());
        let admin = anon.authenticated(
            anon.login("admin@native-account.invalid", &password)
                .unwrap(),
        );
        let editor_auth = anon
            .register("User", "user@native-account.invalid", &password, None)
            .unwrap();
        let user_id = editor_auth.user.id.clone();
        let user = anon.authenticated(editor_auth);
        let project = text(
            &admin.create_project("Native account test").unwrap()["project"],
            "id",
        );
        let canvas = text(
            &admin.create_canvas(&project, "Immutable document").unwrap()["canvas"],
            "id",
        );
        let mut panel = AccountPanel::default();
        panel.scope.push_str(&format!(
            "{}:{}",
            admin.endpoint(),
            admin.auth().unwrap().user.id
        ));
        panel.canvas.clone_from(&canvas);
        panel.open = true;
        let ctx = Context::default();
        panel.refresh(&ctx, &admin);
        pump(&mut panel, &ctx, &admin);
        assert_eq!(panel.data["me"]["serverAdmin"], true);
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "POST",
            format!("/api/admin/projects/{project}/members"),
            Some(json!({"userId":user_id,"role":"viewer"})),
        );
        pump(&mut panel, &ctx, &admin);
        assert!(user.canvases(&project).is_ok());
        assert!(user.request("GET", "/api/admin/users", None).is_err());
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "POST",
            "/api/identity/cli-tokens".into(),
            Some(json!({"label":"Actual native CLI","ttlHours":1})),
        );
        pump(&mut panel, &ctx, &admin);
        assert!(!panel.issued_token.is_empty());
        let cli = anon.authenticated(wa_client::Auth {
            token: panel.issued_token.clone(),
            user: admin.auth().unwrap().user.clone(),
        });
        assert!(cli.me().is_ok());
        let token_id = text(&array(&panel.data, "tokens")[0], "id");
        assert!(user
            .request(
                "DELETE",
                &format!("/api/identity/cli-tokens/{token_id}"),
                None
            )
            .is_err());
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "DELETE",
            format!("/api/identity/cli-tokens/{token_id}"),
            None,
        );
        pump(&mut panel, &ctx, &admin);
        assert!(cli.me().is_err());
        assert!(admin
            .request(
                "PATCH",
                &format!("/api/admin/users/{}", admin.auth().unwrap().user.id),
                Some(&json!({"disabled":true}))
            )
            .is_err());
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "PATCH",
            format!("/api/admin/users/{user_id}"),
            Some(json!({"disabled":true})),
        );
        pump(&mut panel, &ctx, &admin);
        assert!(user.me().is_err());
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "PATCH",
            format!("/api/admin/users/{user_id}"),
            Some(json!({"disabled":false})),
        );
        pump(&mut panel, &ctx, &admin);
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "PATCH",
            "/api/admin/settings".into(),
            Some(json!({"publicSignup":false})),
        );
        pump(&mut panel, &ctx, &admin);
        assert!(anon
            .register("Closed", "closed@native-account.invalid", &password, None)
            .is_err());
        panel.request(&ctx,&admin,Kind::Mutate,"POST","/api/admin/invites".into(),Some(json!({"email":"invited@native-account.invalid","projectId":project,"role":"viewer","expiresHours":1})));
        pump(&mut panel, &ctx, &admin);
        assert!(anon
            .register(
                "Mismatch",
                "mismatch@native-account.invalid",
                &password,
                Some(&panel.invite_token)
            )
            .is_err());
        let invited = anon.authenticated(
            anon.register(
                "Invited",
                "invited@native-account.invalid",
                &password,
                Some(&panel.invite_token),
            )
            .unwrap(),
        );
        assert!(invited.canvases(&project).is_ok());
        assert!(anon
            .register(
                "Replay",
                "invited@native-account.invalid",
                &password,
                Some(&panel.invite_token)
            )
            .is_err());
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "POST",
            "/api/admin/invites".into(),
            Some(
                json!({"email":"revoked@native-account.invalid","role":"viewer","expiresHours":1}),
            ),
        );
        pump(&mut panel, &ctx, &admin);
        let invite_id = array(&panel.data, "invites")
            .into_iter()
            .find(|i| i["email"] == "revoked@native-account.invalid")
            .map(|i| text(&i, "id"))
            .unwrap();
        panel.request(
            &ctx,
            &admin,
            Kind::Mutate,
            "DELETE",
            format!("/api/admin/invites/{invite_id}"),
            None,
        );
        pump(&mut panel, &ctx, &admin);
        assert!(anon
            .register(
                "Revoked",
                "revoked@native-account.invalid",
                &password,
                Some(&panel.invite_token)
            )
            .is_err());
        let asset_bytes = b"snapshot private attachment".to_vec();
        let asset = text(
            &admin
                .upload_bytes(&project, "fixture.txt", "text/plain", asset_bytes.clone())
                .unwrap()["asset"],
            "id",
        );
        let apply = |title: &str, create: bool| {
            admin.request("POST",&format!("/api/canvases/{canvas}/commands"),Some(&json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":uuid::Uuid::new_v4().to_string(),"operations":if create{json!([{"type":"create","object":{"id":"fixed","kind":"sticky","title":title,"x":0,"y":0,"width":200,"height":100,"text":"shared body","data":{"attachment":format!("/api/assets/{asset}")}}}])}else{json!([{"type":"patch","id":"fixed","changes":{"title":title}}])}}))).unwrap()
        };
        apply("Before", true);
        panel.request(
            &ctx,
            &admin,
            Kind::Publish,
            "POST",
            format!("/api/canvases/{canvas}/snapshots"),
            Some(json!({"title":"Native immutable","visibility":"ticket"})),
        );
        pump(&mut panel, &ctx, &admin);
        let first_link = panel.shared_link.clone();
        let (public, id, generation, ticket) = parse_link(&first_link).unwrap();
        assert_eq!(generation, 1);
        let original = public.public_snapshot(&id, generation, &ticket).unwrap();
        assert_eq!(original["objects"][0]["title"], "Before");
        assert_eq!(
            STANDARD
                .decode(original["assets"][0]["base64"].as_str().unwrap())
                .unwrap(),
            asset_bytes
        );
        panel.open_public(&ctx, &first_link).unwrap();
        pump(&mut panel, &ctx, &anon);
        assert_eq!(panel.preview.as_ref().unwrap().objects[0].title, "Before");
        assert!(panel.scope.is_empty());
        let path = temp.path().join("download.json");
        save(path.clone(), &panel.preview.as_ref().unwrap().document).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&std::fs::read(path).unwrap()).unwrap()["readOnly"],
            true
        );
        apply("After", false);
        assert_eq!(
            public.public_snapshot(&id, 1, &ticket).unwrap()["objects"][0]["title"],
            "Before"
        );
        let updated = admin
            .request(
                "PATCH",
                &format!("/api/snapshots/{id}"),
                Some(&json!({"expectedGeneration":1,"title":"New generation"})),
            )
            .unwrap();
        assert_eq!(updated["snapshot"]["generation"], 2);
        assert!(admin
            .request(
                "PATCH",
                &format!("/api/snapshots/{id}"),
                Some(&json!({"expectedGeneration":1}))
            )
            .is_err());
        assert_eq!(
            public.public_snapshot(&id, 2, &ticket).unwrap()["objects"][0]["title"],
            "After"
        );
        assert_eq!(
            public.public_snapshot(&id, 1, &ticket).unwrap()["objects"][0]["title"],
            "Before"
        );
        assert!(invited
            .request(
                "PATCH",
                &format!("/api/snapshots/{id}"),
                Some(&json!({"expectedGeneration":2}))
            )
            .is_err());
        let rotated = admin
            .request("POST", &format!("/api/snapshots/{id}/ticket"), None)
            .unwrap();
        let rotated_ticket = text(&rotated, "ticket");
        assert!(public.public_snapshot(&id, 1, &ticket).is_err());
        assert!(public.public_snapshot(&id, 1, &rotated_ticket).is_ok());
        admin
            .request("DELETE", &format!("/api/snapshots/{id}"), None)
            .unwrap();
        assert!(public.public_snapshot(&id, 2, &rotated_ticket).is_err());
        panel.close();
        assert!(
            panel.issued_token.is_empty()
                && panel.invite_token.is_empty()
                && panel.shared_link.is_empty()
                && panel.preview.is_none()
        );
        let result = json!({"schema":1,"success":true,"scope":"Rust AccountPanel background jobs and native read-only preview model against fresh actual authority; pointer/IME GUI interaction excluded","elapsedMs":started.elapsed().as_millis(),"cases":["CLI token mint-list-owner-revoke","non-admin forbidden administration","last-admin protection","disabled user session revocation","project viewer membership","closed signup","email-bound invitation consume/replay/revoke","snapshot inline asset download","anonymous Rust preview without account scope","immutable generation and CAS conflict","viewer publish denied","ticket rotation invalidates old link","snapshot revoke denies public download","scope close clears private UI"],"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"panelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("account_panel.rs"))),"secrets":"No credentials or snapshot ticket included"});
        let output = std::env::var_os("WA_NATIVE_ACCOUNT_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-account-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
