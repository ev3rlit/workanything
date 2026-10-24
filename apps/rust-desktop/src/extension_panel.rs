//! Versioned extension management using the existing package and document APIs.
//! Server package ownership, document ACL, and private device capabilities are
//! distinct. No source is executed while installing or reviewing a package.
use egui::{Context, Ui};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    io::Read,
    path::PathBuf,
    sync::mpsc,
    time::{Duration, Instant},
};
use wa_client::{ApiClient, Connection, DocumentSession};
use wa_core::{Command, Object, Operation};

const MAX_PACKAGE: usize = 12 * 1024 * 1024;
struct Event {
    epoch: u64,
    kind: Kind,
    result: Result<Value, String>,
}
enum Kind {
    List,
    Mutated,
    File,
    Exported,
    Resolved(String),
    Migration(String, String),
}
struct Migration {
    canvas: String,
    plugin: String,
    target: String,
    expected: String,
    operations: Vec<Operation>,
    changes: Value,
}
struct Pending {
    request: String,
    label: &'static str,
}
pub struct ExtensionPanel {
    pub open: bool,
    epoch: u64,
    scope: String,
    canvas: String,
    tx: mpsc::Sender<Event>,
    rx: mpsc::Receiver<Event>,
    pending: usize,
    packages: Vec<Value>,
    manifest: String,
    review: Option<Value>,
    confirmed: bool,
    object: String,
    resolved: Value,
    draft: String,
    draft_revision: String,
    migration: Option<Migration>,
    migration_confirmed: bool,
    command: Option<Pending>,
    error: String,
    notice: String,
    changed: bool,
    open_renderer: Option<String>,
    last_refresh: Instant,
    needs_resolve: bool,
}
impl Default for ExtensionPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            open: false,
            epoch: 0,
            scope: String::new(),
            canvas: String::new(),
            tx,
            rx,
            pending: 0,
            packages: Vec::new(),
            manifest: String::new(),
            review: None,
            confirmed: false,
            object: String::new(),
            resolved: Value::Null,
            draft: String::new(),
            draft_revision: String::new(),
            migration: None,
            migration_confirmed: false,
            command: None,
            error: String::new(),
            notice: String::new(),
            changed: false,
            open_renderer: None,
            last_refresh: Instant::now() - Duration::from_secs(30),
            needs_resolve: false,
        }
    }
}
fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or("").into()
}
fn path(plugin: &Value) -> Result<String, String> {
    fn part(value: &str) -> Result<&str, String> {
        if value.is_empty()
            || value.len() > 128
            || !value
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-+".contains(&c))
        {
            Err("확장 식별자·버전 형식 오류".into())
        } else {
            Ok(value)
        }
    }
    Ok(format!(
        "/api/plugins/{}/versions/{}",
        part(plugin["id"].as_str().ok_or("확장 ID가 없습니다")?)?,
        part(
            plugin["packageVersion"]
                .as_str()
                .ok_or("패키지 버전이 없습니다")?
        )?
    ))
}
fn declared(plugin: &Value, permission: &str) -> bool {
    plugin["permissions"]
        .as_array()
        .is_some_and(|p| p.iter().any(|p| p == permission))
}
fn parse_package(raw: &str) -> Result<Value, String> {
    if raw.len() > MAX_PACKAGE {
        return Err("확장 JSON은 최대 12MiB입니다".into());
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| "유효한 확장 JSON을 입력하세요")?;
    if !value.is_object() {
        return Err("확장 JSON은 객체여야 합니다".into());
    }
    path(
        &json!({"id":value["id"],"packageVersion":value.get("packageVersion").or_else(||value.get("version")).cloned().unwrap_or(Value::Null)}),
    )?;
    Ok(value)
}
fn read_package(path: PathBuf) -> Result<Value, String> {
    let file = std::fs::File::open(path).map_err(|_| "확장 패키지 파일을 열지 못했습니다")?;
    let mut bytes = vec![];
    file.take(MAX_PACKAGE as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "확장 파일 읽기 오류")?;
    if bytes.len() > MAX_PACKAGE {
        return Err("확장 JSON은 최대12MiB입니다".into());
    }
    let raw = String::from_utf8(bytes).map_err(|_| "UTF-8 확장 JSON이 필요합니다")?;
    parse_package(&raw)
}
fn save_package(path: PathBuf, value: &Value) -> Result<Value, String> {
    use std::io::Write;
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| "패키지 직렬화 오류")?;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("저장 폴더 오류")?)
        .map_err(|_| "저장 폴더를 열지 못했습니다")?;
    temp.write_all(&bytes).map_err(|_| "패키지 쓰기 오류")?;
    temp.as_file()
        .sync_all()
        .map_err(|_| "패키지 동기화 오류")?;
    temp.persist(path).map_err(|_| "패키지 저장 오류")?;
    Ok(json!({"saved":true}))
}
fn migration(
    value: Value,
    canvas: &str,
    plugin: String,
    target: String,
) -> Result<Migration, String> {
    if value["previewOnly"] != true {
        return Err("서버의 migration 검토 결과가 아닙니다".into());
    }
    let command: Command =
        serde_json::from_value(value["command"].clone()).map_err(|_| "migration 명령 형식 오류")?;
    let expected = text(&value, "expectedRevision");
    if expected.is_empty()||command.expected_revision.as_deref()!=Some(&expected)||command.protocol_version!=1||command.schema_version!=1||command.operations.len()>5000||command.operations.iter().any(|op|!matches!(op,Operation::Migrate{to_package_version,..} if to_package_version==&target)){return Err("검토 범위·버전·revision이 일치하지 않습니다".into());}
    Ok(Migration {
        canvas: canvas.into(),
        plugin,
        target,
        expected,
        operations: command.operations,
        changes: value["changes"].clone(),
    })
}
impl ExtensionPanel {
    pub fn close(&mut self) {
        self.open = false;
        self.epoch = self.epoch.wrapping_add(1);
        self.scope.clear();
        self.canvas.clear();
        self.pending = 0;
        let (tx, rx) = mpsc::channel();
        self.tx = tx;
        self.rx = rx;
        self.packages.clear();
        self.manifest.clear();
        self.review = None;
        self.confirmed = false;
        self.object.clear();
        self.resolved = Value::Null;
        self.draft.clear();
        self.draft_revision.clear();
        self.migration = None;
        self.command = None;
        self.open_renderer = None;
        self.error.clear();
        self.notice.clear();
    }
    /// Call on server plugin metadata invalidation or reconnection.
    pub fn invalidate(&mut self, ctx: &Context, api: &ApiClient) {
        // Responses started before the server invalidation must not restore an
        // older available/installed view after a revoke event.
        self.epoch = self.epoch.wrapping_add(1);
        self.pending = 0;
        self.last_refresh = Instant::now() - Duration::from_secs(30);
        self.needs_resolve = false;
        self.resolved = Value::Null;
        self.migration = None;
        self.migration_confirmed = false;
        if self.open {
            self.refresh(ctx, api);
            self.resolve(ctx, api);
        }
    }
    pub fn take_changed(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }
    pub fn take_open_renderer(&mut self) -> Option<String> {
        self.open_renderer.take()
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
            let _ = tx.send(Event {
                epoch,
                kind,
                result: work(),
            });
            ctx.request_repaint();
        });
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
    fn refresh(&mut self, ctx: &Context, api: &ApiClient) {
        self.last_refresh = Instant::now();
        self.request(ctx, api, Kind::List, "GET", "/api/plugins".into(), None);
    }
    fn resolve(&mut self, ctx: &Context, api: &ApiClient) {
        if !self.object.is_empty() && !self.canvas.is_empty() {
            self.request(
                ctx,
                api,
                Kind::Resolved(self.object.clone()),
                "GET",
                format!(
                    "/api/canvases/{}/plugins/{}/resolve",
                    self.canvas, self.object
                ),
                None,
            );
        }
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
                Kind::List => {
                    let packages = value["packages"].as_array().cloned().unwrap_or_default();
                    if !self.packages.is_empty() && self.packages != packages {
                        self.changed = true;
                        self.resolved = Value::Null;
                        self.resolve(ctx, api);
                    }
                    self.packages = packages;
                }
                Kind::Mutated => {
                    self.changed = true;
                    self.review = None;
                    self.confirmed = false;
                    self.migration = None;
                    self.notice = if value["documentDataPreserved"] == true {
                        "패키지를 보관했습니다. 문서의 확장 원문은 유지됩니다"
                    } else {
                        "서버가 확장 패키지 변경을 확인했습니다"
                    }
                    .into();
                    self.refresh(ctx, api);
                    self.resolve(ctx, api);
                }
                Kind::File => {
                    self.manifest = serde_json::to_string_pretty(&value).unwrap_or_default();
                    self.review = Some(value);
                    self.confirmed = false;
                }
                Kind::Exported => {
                    self.notice = "원본 자산·checksum을 포함한 패키지를 저장했습니다".into()
                }
                Kind::Resolved(id) => {
                    if id == self.object {
                        self.resolved = value;
                    }
                }
                Kind::Migration(plugin, target) => {
                    match migration(value, &self.canvas, plugin, target) {
                        Ok(plan) => {
                            self.migration = Some(plan);
                            self.migration_confirmed = false;
                        }
                        Err(e) => self.error = e,
                    }
                }
            }
        }
    }
    fn poll_command(&mut self, session: &DocumentSession) {
        if let Some(pending) = &self.command {
            if let Some(result) = session.command_result(&pending.request) {
                if result["ok"] == true {
                    self.notice = format!(
                        "{}: 서버 저장 확인 · revision {}",
                        pending.label,
                        result["revision"].as_str().unwrap_or("")
                    );
                    self.changed = true;
                    self.migration = None;
                    self.draft.clear();
                    self.draft_revision.clear();
                } else {
                    self.error = format!(
                        "{}: {}",
                        result["code"].as_str().unwrap_or("COMMAND_REJECTED"),
                        result["message"]
                            .as_str()
                            .unwrap_or("변경을 다시 검토하세요")
                    );
                }
                self.command = None;
            }
        }
    }
    fn execute(
        &mut self,
        session: &mut DocumentSession,
        ops: Vec<Operation>,
        expected: &str,
        label: &'static str,
    ) {
        match session.execute_at_revision(ops, expected) {
            Ok(request) => self.command = Some(Pending { request, label }),
            Err(e) => self.error = e.to_string(),
        }
    }
    pub fn show(
        &mut self,
        ctx: &Context,
        api: &ApiClient,
        mut session: Option<&mut DocumentSession>,
        selected: &BTreeSet<String>,
    ) {
        if !self.open {
            return;
        }
        let Some(auth) = api.auth() else {
            self.close();
            return;
        };
        if session.as_ref().is_some_and(|session| {
            session.api().endpoint() != api.endpoint()
                || session.api().auth().map(|a| &a.user.id) != Some(&auth.user.id)
        }) {
            self.close();
            return;
        }
        let canvas = session.as_ref().map(|s| s.canvas_id()).unwrap_or("");
        let scope = format!("{}:{}", api.endpoint(), auth.user.id);
        if self.scope.is_empty() {
            self.scope = scope;
            self.canvas = canvas.into();
            self.refresh(ctx, api);
        } else if self.scope != scope || self.canvas != canvas {
            self.close();
            return;
        }
        self.poll(ctx, api);
        if let Some(session) = session.as_deref() {
            self.poll_command(session);
        }
        if self.pending == 0 && self.last_refresh.elapsed() > Duration::from_secs(5) {
            self.refresh(ctx, api);
        }
        if self.needs_resolve {
            self.needs_resolve = false;
            self.resolve(ctx, api);
        }
        let mut open = self.open;
        egui::Window::new("오브젝트 확장").id(egui::Id::new("native-extension-manager")).open(&mut open).default_size([900.0,760.0]).show(ctx,|ui|{
            if self.pending>0||self.command.is_some(){ui.spinner();ctx.request_repaint_after(Duration::from_millis(50));}
if !self.error.is_empty(){ui.colored_label(egui::Color32::DARK_RED,&self.error);}
if !self.notice.is_empty(){ui.label(&self.notice);}
            egui::ScrollArea::vertical().id_salt("native-extension-scroll").show(ui,|ui|{
                ui.label("확장은 서버에 공유되는 자료입니다. 인증 사용자가 새 ID를 설치하고 최초 소유자가 같은 ID의 버전·활성·제거를 관리합니다.");ui.small("renderer의 payload 변경은 현재 프로젝트의 editor/admin과 manifest document.write의 교집합입니다. 직접 삽입·migration은 공통 문서 편집 권한을 따릅니다. 별도 프로젝트 승인을 새로 만들거나 문서 권한을 완화하지 않습니다. 파일·프로세스·네트워크 실행은 개인 기기 capability 경계이며 이 화면에서 부여하지 않습니다. 확장이 기기 동작을 요청하면 별도의 Rust 개인 요청 검토 창에서 대상·지문·고정 원본을 승인하고 결과 전달도 따로 선택하세요.");
                self.install_ui(ui,ctx,api);
                ui.separator();ui.heading("설치된 버전·보관 패키지");if ui.add_enabled(self.pending==0,egui::Button::new("패키지 새로고침")).clicked(){self.refresh(ctx,api);}
                for plugin in self.packages.clone(){ui.push_id(format!("{}@{}",text(&plugin,"id"),text(&plugin,"packageVersion")),|ui|{self.package_ui(ui,ctx,api,session.as_deref_mut(),selected,&plugin);});}
                if self.packages.is_empty(){ui.label("설치된 패키지가 없습니다. 원본 JSON을 검토한 뒤 설치하세요.");}
                if let Some(session)=session{self.migration_ui(ui,session);self.object_ui(ui,ctx,api,session,selected);}
            });
        });
        if !open {
            self.close();
        }
    }
    fn install_ui(&mut self, ui: &mut Ui, ctx: &Context, api: &ApiClient) {
        egui::CollapsingHeader::new("확장 JSON 설치·재설치").show(ui,|ui|{
            ui.horizontal(|ui|{if ui.add_enabled(self.pending==0,egui::Button::new("UTF-8 패키지 파일 읽기")).clicked(){if let Some(path)=rfd::FileDialog::new().add_filter("확장 JSON",&["json"]).pick_file(){self.job(ctx,Kind::File,move||read_package(path));}}
if ui.button("카운터 예제").clicked(){self.manifest=include_str!("../../../crates/wa-server/tests/fixtures/counter-v1.json").into();self.review=None;self.confirmed=false;}});
            if ui.add(egui::TextEdit::multiline(&mut self.manifest).code_editor().desired_rows(8).char_limit(MAX_PACKAGE)).changed(){self.review=None;self.confirmed=false;}
            if ui.add_enabled(self.pending==0,egui::Button::new("권한·버전·원본 검토")).clicked(){match parse_package(&self.manifest){Ok(v)=>{self.review=Some(v);self.confirmed=false;},Err(e)=>self.error=e}}
            if let Some(package)=self.review.clone(){ui.strong(format!("{} @ {} · 콘텐츠 {} · Host API {}",text(&package,"id"),package.get("packageVersion").or_else(||package.get("version")).unwrap_or(&Value::Null),package["schemaVersion"],package["hostApiVersion"]));ui.label(format!("선언한 권한: {}",package["permissions"]));ui.small("설치는 소스를 실행하지 않습니다. 같은 패키지 버전은 불변이며 새 소스는 새 버전이 필요합니다.");ui.checkbox(&mut self.confirmed,"이 서버의 공유 확장 패키지로 설치합니다");if ui.add_enabled(self.pending==0&&self.confirmed,egui::Button::new("검토한 패키지 설치")).clicked(){self.request(ctx,api,Kind::Mutated,"POST","/api/plugins".into(),Some(package));}}
        });
    }
    fn package_ui(
        &mut self,
        ui: &mut Ui,
        ctx: &Context,
        api: &ApiClient,
        session: Option<&mut DocumentSession>,
        selected: &BTreeSet<String>,
        plugin: &Value,
    ) {
        let active = plugin["installed"] == true && plugin["enabled"] == true;
        let owner = api.auth().is_some_and(|a| plugin["owner"] == a.user.id);
        let path = match path(plugin) {
            Ok(v) => v,
            Err(e) => {
                ui.label(e);
                return;
            }
        };
        ui.group(|ui|{
            ui.strong(format!("{} · {}@{}",text(plugin,"title"),text(plugin,"id"),text(plugin,"packageVersion")));ui.label(format!("Host API {} · 콘텐츠 {} · {}{}",plugin["hostApiVersion"],plugin["schemaVersion"],if plugin["installed"]!=true{"보관"}else if active{"활성"}else{"비활성"},if plugin["recommended"]==true{" · 새 삽입 추천"}else{""}));ui.small(format!("소유자 {} · 선언 권한 {} · license {}",text(plugin,"owner"),plugin["permissions"],text(plugin,"license")));
            ui.horizontal_wrapped(|ui|{
                if owner&&plugin["installed"]==true{
                    if ui.add_enabled(self.pending==0,egui::Button::new(if active{"비활성화"}else{"활성화"})).clicked(){self.request(ctx,api,Kind::Mutated,"POST",path.clone(),Some(json!({"enabled":!active})));}
                    if ui.add_enabled(self.pending==0,egui::Button::new("제거 · 원문 보존")).clicked(){self.request(ctx,api,Kind::Mutated,"DELETE",path.clone(),None);}
                }
                if ui.add_enabled(self.pending==0,egui::Button::new("원본 패키지 저장")).clicked(){if let Some(output)=rfd::FileDialog::new().set_file_name(format!("{}-{}.json",text(plugin,"id"),text(plugin,"packageVersion"))).save_file(){let api=api.clone();let path=format!("{path}/export");self.job(ctx,Kind::Exported,move||{let value=api.request("GET",&path,None).map_err(|e|e.to_string())?;save_package(output,&value)});}}
                if owner&&!active&&plugin["installed"]!=true&&ui.add_enabled(self.pending==0,egui::Button::new("보관 원본 재설치 검토")).clicked(){self.request(ctx,api,Kind::File,"GET",format!("{path}/export"),None);}
            });
            if let Some(session)=session{
                let editable=session.editable()&&session.status().connection==Connection::Online&&session.status().pending==0;
                ui.small(if selected.is_empty(){"버전 변환 범위: 캔버스의 해당 확장 오브젝트 전체"}else{"버전 변환 범위: 현재 선택 중인 해당 확장 오브젝트"});ui.small(format!("manifest 읽기 선언 {} · 현재 role에서 renderer 쓰기 {}",declared(plugin,"document.read"),declared(plugin,"document.write")&&editable));
                ui.horizontal_wrapped(|ui|{
                    if ui.add_enabled(active&&editable&&self.command.is_none(),egui::Button::new("이 버전 오브젝트 삽입")).clicked(){match insertion(plugin,session.status().objects.len()){Ok(object)=>{let expected=session.status().revision.clone();self.execute(session,vec![Operation::Create{object}],&expected,"확장 오브젝트 삽입");},Err(e)=>self.error=e}}
                    if ui.add_enabled(active&&self.pending==0,egui::Button::new("캔버스 버전 전환 검토")).clicked(){self.request(ctx,api,Kind::Migration(text(plugin,"id"),text(plugin,"packageVersion")),"POST",format!("/api/canvases/{}/plugins/migrations/preview",self.canvas),Some(json!({"pluginId":plugin["id"],"targetPackageVersion":plugin["packageVersion"],"objectIds":if selected.is_empty(){Value::Null}else{json!(selected)}})));}
                });
            }
        });
    }
    fn migration_ui(&mut self, ui: &mut Ui, session: &mut DocumentSession) {
        let mut apply = false;
        let mut close = false;
        if let Some(plan) = &self.migration {
            ui.separator();
            ui.heading(format!(
                "{} → {} 콘텐츠 변환 검토",
                plan.plugin, plan.target
            ));
            let stale =
                plan.canvas != session.canvas_id() || plan.expected != session.status().revision;
            ui.label(format!(
                "검토 revision {} · {}개 오브젝트",
                plan.expected,
                plan.operations.len()
            ));
            if stale {
                ui.colored_label(
                    egui::Color32::DARK_RED,
                    "검토 이후 문서가 바뀌었습니다. 다시 검토하세요.",
                );
            }
            crate::content::json_tree(ui, "변환 diff", &plan.changes);
            ui.checkbox(
                &mut self.migration_confirmed,
                "위 콘텐츠 변환을 공동 편집 문서에 적용합니다",
            );
            apply = ui
                .add_enabled(
                    !stale
                        && self.command.is_none()
                        && self.pending == 0
                        && self.migration_confirmed
                        && !plan.operations.is_empty()
                        && session.editable(),
                    egui::Button::new("검토한 변환 적용"),
                )
                .clicked();
            close = ui.button("검토 닫기").clicked();
        }
        if apply {
            let plan = self.migration.as_ref().unwrap();
            let ops = plan.operations.clone();
            let expected = plan.expected.clone();
            self.execute(session, ops, &expected, "확장 migration");
        }
        if close {
            self.migration = None;
        }
    }
    fn object_ui(
        &mut self,
        ui: &mut Ui,
        ctx: &Context,
        api: &ApiClient,
        session: &mut DocumentSession,
        selected: &BTreeSet<String>,
    ) {
        ui.separator();
        ui.heading("캔버스 확장 오브젝트·원문");
        let objects = session
            .status()
            .objects
            .iter()
            .filter(|o| o.kind.starts_with("plugin:"))
            .cloned()
            .collect::<Vec<_>>();
        if self.object.is_empty() {
            if let Some(object) = objects.iter().find(|o| selected.contains(&o.id)) {
                self.object = object.id.clone();
                self.resolve(ctx, api);
            }
        }
        for object in &objects {
            if ui
                .selectable_label(
                    self.object == object.id,
                    format!(
                        "{} · {} · pin {} · 콘텐츠 {}",
                        object.title,
                        object.kind,
                        object.data["pluginVersion"],
                        object.content_version
                    ),
                )
                .clicked()
            {
                self.object = object.id.clone();
                self.resolved = Value::Null;
                self.draft.clear();
                self.draft_revision.clear();
                self.resolve(ctx, api);
            }
        }
        let Some(object) = objects.iter().find(|o| o.id == self.object) else {
            return;
        };
        let available = self.resolved["available"] == true;
        if !available {
            ui.label(format!(
                "전용 renderer 사용 불가: {} · 원문을 보존합니다",
                self.resolved["reason"].as_str().unwrap_or("조회 중")
            ));
            ui.small("설치·활성·호환 버전을 복구하거나 명시적 migration을 검토하세요. geometry·제목·레이어·삭제/undo는 공통 문서 권한을 따릅니다.");
        }
        crate::content::json_tree(
            ui,
            "보존된 오브젝트 원문",
            &serde_json::to_value(object).unwrap_or(Value::Null),
        );
        ui.horizontal(|ui| {
            if ui
                .add_enabled(self.pending == 0, egui::Button::new("가용성 다시 확인"))
                .clicked()
            {
                self.resolve(ctx, api);
            }
            if ui.button("원문 JSON 복사").clicked() {
                if let Ok(raw) = serde_json::to_string_pretty(object) {
                    ctx.copy_text(raw);
                }
            }
            if ui
                .add_enabled(
                    available && self.resolved["plugin"]["renderer"]["kind"] == "iframe",
                    egui::Button::new("격리 renderer 명시 열기"),
                )
                .clicked()
            {
                self.open_renderer = Some(object.id.clone());
            }
        });
        let can_edit = available
            && declared(&self.resolved["plugin"], "document.write")
            && session.editable()
            && session.status().connection == Connection::Online
            && session.status().pending == 0
            && self.command.is_none();
        if can_edit {
            if self.draft_revision.is_empty() {
                self.draft = serde_json::to_string_pretty(&object.data).unwrap_or_default();
                self.draft_revision = session.status().revision.clone();
            }
            ui.label("확장 payload 편집 · 예약 버전은 변경하지 않습니다");
            ui.add(
                egui::TextEdit::multiline(&mut self.draft)
                    .code_editor()
                    .desired_rows(6)
                    .char_limit(1_000_000),
            );
            let stale = self.draft_revision != session.status().revision;
            if stale {
                ui.label("편집 시작 이후 문서가 변경됐습니다. 최신 원문으로 다시 시작하세요.");
            }
            if ui.button("최신 원문으로 편집 다시 시작").clicked() {
                self.draft = serde_json::to_string_pretty(&object.data).unwrap_or_default();
                self.draft_revision = session.status().revision.clone();
            }
            if ui
                .add_enabled(!stale, egui::Button::new("검토한 payload 적용"))
                .clicked()
            {
                match payload_patch(object, &self.draft) {
                    Ok(op) => {
                        let expected = self.draft_revision.clone();
                        self.execute(session, vec![op], &expected, "확장 payload 변경");
                    }
                    Err(e) => self.error = e,
                }
            }
        }
    }
}
impl Drop for ExtensionPanel {
    fn drop(&mut self) {
        self.close();
    }
}
fn insertion(plugin: &Value, count: usize) -> Result<Object, String> {
    let mut data = plugin["defaults"].as_object().cloned().unwrap_or_default();
    data.insert("pluginId".into(), plugin["id"].clone());
    data.insert("pluginVersion".into(), plugin["packageVersion"].clone());
    let object = Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: format!("plugin:{}", plugin["id"].as_str().ok_or("확장 ID 오류")?),
        title: text(plugin, "title"),
        x: 40.0 + (count % 8) as f64 * 28.0,
        y: 40.0 + (count % 8) as f64 * 28.0,
        width: 320.0,
        height: 200.0,
        z: count as f64,
        color: "#f6f8fb".into(),
        parent_id: None,
        text: String::new(),
        data: Value::Object(data),
        content_version: plugin["schemaVersion"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= 100000)
            .ok_or("schemaVersion 오류")? as u32,
    };
    wa_core::restore(
        &wa_core::state(&wa_core::new_doc()),
        std::slice::from_ref(&object),
    )
    .map_err(|e| e.to_string())?;
    Ok(object)
}
fn payload_patch(object: &Object, raw: &str) -> Result<Operation, String> {
    if raw.len() > 1_000_000 {
        return Err("확장 payload는 최대1MiB입니다".into());
    }
    let data: Value = serde_json::from_str(raw).map_err(|_| "확장 payload JSON 오류")?;
    if !data.is_object()
        || ["pluginId", "pluginVersion", "review"]
            .iter()
            .any(|key| data.get(*key) != object.data.get(*key))
    {
        return Err("예약된 확장 버전·공통 주석을 원문과 다르게 변경할 수 없습니다".into());
    }
    Ok(Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([("data".into(), data)]),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reviewed_migration_rejects_non_migrate_or_wrong_revision() {
        let plan = json!({"previewOnly":true,"expectedRevision":"r1","command":{"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"x","expectedRevision":"r2","operations":[]},"changes":[]});
        assert!(migration(plan, "c", "p".into(), "2.0.0".into()).is_err());
    }
    #[test]
    fn insertion_pins_package_and_payload_cannot_change_reserved_metadata() {
        let package: Value = serde_json::from_str(include_str!(
            "../../../crates/wa-server/tests/fixtures/counter-v1.json"
        ))
        .unwrap();
        let object = insertion(&package, 0).unwrap();
        assert_eq!(object.data["count"], 0);
        assert_eq!(object.data["pluginVersion"], "1.0.0");
        let mut changed = object.data.clone();
        changed["pluginVersion"] = json!("2.0.0");
        assert!(payload_patch(&object, &changed.to_string()).is_err());
        changed = object.data.clone();
        changed["count"] = json!(2);
        assert!(payload_patch(&object, &changed.to_string()).is_ok());
    }
    #[test]
    #[ignore = "fresh actual authority and WS clients; task verify:rust-extension-panel"]
    fn real_extension_lifecycle_api() {
        use sha2::{Digest, Sha256};
        use std::{
            net::TcpListener,
            process::{Child, Command as Process, Stdio},
            thread,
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
                assert!(
                    start.elapsed() < Duration::from_secs(30),
                    "extension fixture timeout"
                );
                thread::sleep(Duration::from_millis(20));
            }
        }
        fn pump(panel: &mut ExtensionPanel, ctx: &Context, api: &ApiClient) {
            wait(|| {
                panel.poll(ctx, api);
                assert!(
                    panel.error.is_empty(),
                    "extension job failed: {}",
                    panel.error
                );
                panel.pending == 0
            });
        }
        fn receipt(session: &mut DocumentSession, id: &str) -> Value {
            let mut result = Value::Null;
            wait(|| {
                session.poll();
                if let Some(value) = session.command_result(id) {
                    result = value.clone();
                    true
                } else {
                    false
                }
            });
            result
        }
        fn apply(session: &mut DocumentSession, ops: Vec<Operation>) -> Value {
            let expected = session.status().revision.clone();
            let id = session.execute_at_revision(ops, expected).unwrap();
            receipt(session, &id)
        }
        let started = Instant::now();
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        drop(socket);
        let mut command = Process::new(&binary);
        for (key, _) in std::env::vars().filter(|(k, _)| k.starts_with("WA_")) {
            command.env_remove(key);
        }
        let _owned = Owned(
            command
                .args(["--bind", &address.to_string(), "--data-dir"])
                .arg(temp.path().join("authority"))
                .arg("--web-dir")
                .arg(temp.path().join("no-web"))
                .env("WA_PUBLIC_SIGNUP", "true")
                .env("RUST_LOG", "error")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let anon = ApiClient::new(format!("http://{address}")).unwrap();
        wait(|| anon.request("GET", "/api/health", None).is_ok());
        let password = format!("fixture-{}", uuid::Uuid::new_v4());
        let owner = anon.authenticated(
            anon.register("Owner", "owner@native-extension.invalid", &password, None)
                .unwrap(),
        );
        let editor = anon.authenticated(
            anon.register("Editor", "editor@native-extension.invalid", &password, None)
                .unwrap(),
        );
        let viewer = anon.authenticated(
            anon.register("Viewer", "viewer@native-extension.invalid", &password, None)
                .unwrap(),
        );
        let project = text(
            &owner
                .create_project("Native extension verification")
                .unwrap()["project"],
            "id",
        );
        owner
            .set_member(&project, "editor@native-extension.invalid", "editor")
            .unwrap();
        owner
            .set_member(&project, "viewer@native-extension.invalid", "viewer")
            .unwrap();
        let canvas = text(
            &owner
                .create_canvas(&project, "Versioned extension document")
                .unwrap()["canvas"],
            "id",
        );
        let ctx = Context::default();
        let mut panel = ExtensionPanel::default();
        panel.scope.push_str(&format!(
            "{}:{}",
            owner.endpoint(),
            owner.auth().unwrap().user.id
        ));
        panel.canvas.clone_from(&canvas);
        panel.open = true;
        let v1: Value = serde_json::from_str(include_str!(
            "../../../crates/wa-server/tests/fixtures/counter-v1.json"
        ))
        .unwrap();
        let v2: Value = serde_json::from_str(include_str!(
            "../../../crates/wa-server/tests/fixtures/counter-v2.json"
        ))
        .unwrap();
        panel.request(
            &ctx,
            &owner,
            Kind::Mutated,
            "POST",
            "/api/plugins".into(),
            Some(v1.clone()),
        );
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.packages.len(), 1);
        assert!(panel.take_changed());
        let mut a = DocumentSession::open(owner.clone(), &canvas, temp.path().join("a")).unwrap();
        let mut b = DocumentSession::open(editor.clone(), &canvas, temp.path().join("b")).unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().connection == Connection::Online
                && b.status().connection == Connection::Online
        });
        let object = insertion(&v1, 0).unwrap();
        let id = object.id.clone();
        assert_eq!(
            apply(&mut a, vec![Operation::Create { object }])["ok"],
            true
        );
        wait(|| {
            b.poll();
            b.status().objects.len() == 1
        });
        let mut data = a.status().objects[0].data.clone();
        data["count"] = json!(4);
        let op = payload_patch(&a.status().objects[0], &data.to_string()).unwrap();
        assert_eq!(apply(&mut a, vec![op])["ok"], true);
        wait(|| {
            b.poll();
            b.status().objects[0].data["count"] == 4
        });
        panel.object = id.clone();
        panel.resolve(&ctx, &owner);
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.resolved["available"], true);
        assert!(declared(&panel.resolved["plugin"], "document.write"));
        panel.request(
            &ctx,
            &owner,
            Kind::Mutated,
            "POST",
            "/api/plugins".into(),
            Some(v2.clone()),
        );
        pump(&mut panel, &ctx, &owner);
        assert_eq!(
            panel
                .packages
                .iter()
                .find(|p| p["recommended"] == true)
                .unwrap()["packageVersion"],
            "2.0.0"
        );
        assert_eq!(a.status().objects[0].data["pluginVersion"], "1.0.0");
        assert!(editor.request("POST", "/api/plugins", Some(&v1)).is_err());
        let mut altered = v2.clone();
        altered["title"] = json!("Changed immutable source");
        assert!(owner
            .request("POST", "/api/plugins", Some(&altered))
            .is_err());
        let mut invalid = v1.clone();
        invalid["id"] = json!("org.workanything.invalid-capability");
        invalid["permissions"] = json!(["filesystem"]);
        assert!(owner
            .request("POST", "/api/plugins", Some(&invalid))
            .is_err());
        let preview_path = format!("/api/canvases/{canvas}/plugins/migrations/preview");
        let body = json!({"pluginId":v2["id"],"targetPackageVersion":"2.0.0","objectIds":[id]});
        panel.request(
            &ctx,
            &owner,
            Kind::Migration(text(&v2, "id"), "2.0.0".into()),
            "POST",
            preview_path.clone(),
            Some(body.clone()),
        );
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.migration.as_ref().unwrap().operations.len(), 1);
        let before = a.status().objects[0].data.clone();
        assert_eq!(before["count"], 4);
        let stale = panel.migration.as_ref().unwrap().expected.clone();
        assert_eq!(
            apply(
                &mut b,
                vec![Operation::Patch {
                    id: id.clone(),
                    changes: serde_json::Map::from_iter([("x".into(), json!(777.0))])
                }]
            )["ok"],
            true
        );
        wait(|| {
            a.poll();
            a.status().objects[0].x == 777.0
        });
        assert!(a
            .execute_at_revision(panel.migration.as_ref().unwrap().operations.clone(), stale)
            .is_err());
        panel.request(
            &ctx,
            &owner,
            Kind::Migration(text(&v2, "id"), "2.0.0".into()),
            "POST",
            preview_path.clone(),
            Some(body.clone()),
        );
        pump(&mut panel, &ctx, &owner);
        let plan = panel.migration.as_ref().unwrap();
        let viewer_plan = viewer.request("POST", &preview_path, Some(&body)).unwrap();
        assert!(viewer
            .request(
                "POST",
                &format!("/api/canvases/{canvas}/commands"),
                Some(&viewer_plan["command"])
            )
            .is_err());
        let operations = plan.operations.clone();
        let expected = plan.expected.clone();
        panel.execute(&mut a, operations, &expected, "migration fixture");
        wait(|| {
            a.poll();
            b.poll();
            panel.poll_command(&a);
            panel.command.is_none()
        });
        assert!(panel.error.is_empty());
        assert_eq!(a.status().objects[0].data["total"], 4);
        assert_eq!(a.status().objects[0].content_version, 2);
        assert_eq!(a.status().objects[0].x, 777.0);
        wait(|| {
            b.poll();
            b.status().objects[0].data["total"] == 4
        });
        a.undo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0
                && a.status().objects[0].content_version == 1
                && b.status().objects[0].content_version == 1
        });
        assert_eq!(a.status().objects[0].data["count"], 4);
        assert_eq!(a.status().objects[0].x, 777.0);
        a.redo().unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().pending == 0 && a.status().objects[0].content_version == 2
        });
        let v2path = path(&v2).unwrap();
        assert!(viewer.request("DELETE", &v2path, None).is_err());
        panel.request(&ctx, &owner, Kind::Mutated, "DELETE", v2path.clone(), None);
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.resolved["available"], false);
        assert_eq!(panel.resolved["dataPreserved"], true);
        let preserved = a.status().objects[0].data.clone();
        assert_eq!(
            apply(
                &mut a,
                vec![Operation::Patch {
                    id: id.clone(),
                    changes: serde_json::Map::from_iter([("y".into(), json!(333.0))])
                }]
            )["ok"],
            true
        );
        let mut forbidden = preserved.clone();
        forbidden["total"] = json!(55);
        assert_eq!(
            apply(
                &mut a,
                vec![Operation::Patch {
                    id: id.clone(),
                    changes: serde_json::Map::from_iter([("data".into(), forbidden)])
                }]
            )["ok"],
            false
        );
        assert_eq!(a.status().objects[0].data, preserved);
        assert_eq!(
            apply(&mut a, vec![Operation::Delete { id: id.clone() }])["ok"],
            true
        );
        assert!(a.status().objects.is_empty());
        a.undo().unwrap();
        wait(|| {
            a.poll();
            a.status().pending == 0 && a.status().objects.len() == 1
        });
        assert_eq!(a.status().objects[0].data, preserved);
        assert_eq!(a.status().objects[0].y, 333.0);
        let archived = viewer
            .request("GET", &format!("{v2path}/export"), None)
            .unwrap();
        assert_eq!(archived["assets"][0]["sha256"].as_str().unwrap().len(), 64);
        let file = temp.path().join("archived.json");
        save_package(file.clone(), &archived).unwrap();
        let read = read_package(file).unwrap();
        assert_eq!(read, archived);
        panel.request(
            &ctx,
            &owner,
            Kind::Mutated,
            "POST",
            "/api/plugins".into(),
            Some(read),
        );
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.resolved["available"], true);
        assert_eq!(a.status().objects[0].data, preserved);
        a.poll();
        b.poll();
        let generation = a.status().metadata_generation;
        owner
            .request("POST", &v2path, Some(&json!({"enabled":false})))
            .unwrap();
        wait(|| {
            a.poll();
            b.poll();
            a.status().metadata_generation > generation
        });
        panel.invalidate(&ctx, &owner);
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.resolved["available"], false);
        assert_eq!(a.status().objects[0].data, preserved);
        owner
            .request("POST", &v2path, Some(&json!({"enabled":true})))
            .unwrap();
        panel.invalidate(&ctx, &owner);
        pump(&mut panel, &ctx, &owner);
        assert_eq!(panel.resolved["available"], true);
        let unknown = Object {
            id: "missing-package".into(),
            kind: "plugin:unknown.native".into(),
            data: json!({"nested":{"raw":[1,"literal",{"__resolvedChildren":"not interpreted"}]}}),
            ..a.status().objects[0].clone()
        };
        let raw = unknown.data.clone();
        assert_eq!(
            apply(&mut a, vec![Operation::Create { object: unknown }])["ok"],
            true
        );
        let resolved = owner
            .request(
                "GET",
                &format!("/api/canvases/{canvas}/plugins/missing-package/resolve"),
                None,
            )
            .unwrap();
        assert_eq!(resolved["available"], false);
        assert_eq!(
            a.status()
                .objects
                .iter()
                .find(|o| o.id == "missing-package")
                .unwrap()
                .data,
            wa_core::canonical_shared_data(&raw)
        );
        panel.close();
        assert!(
            panel.manifest.is_empty() && panel.packages.is_empty() && panel.migration.is_none()
        );
        let result = json!({"schema":1,"success":true,"elapsedMs":started.elapsed().as_millis(),"scope":"Rust ExtensionPanel background API and two native DocumentSession WS clients against frozen fresh authority; renderer pointer interaction and new GUI are not executed on locked Mac","cases":["review-install-source-without-execution","pinned insertion and renderer resolve","native payload CAS and two-user convergence","SemVer recommendation preserves old object pin","owner-only immutable lifecycle","unsupported filesystem permission rejected","migration preview without document mutation","stale migration rejected","viewer apply denied","actual WS CAS migration and remote convergence","personal migration undo/redo preserves another user geometry","uninstall preserves data and geometry access","missing renderer payload mutation rejected","delete undo preserves missing-package data","archived portable package export/read/reinstall","unknown nested payload preserved","remote plugin metadata event invalidates renderer availability"],"panelSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("extension_panel.rs"))),"serverBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"permissions":"Existing manifest document.read/write and project role retained; no implicit new grant and no private device capability granted","secrets":"No credential or source profile printed"});
        let output = std::env::var_os("WA_NATIVE_EXTENSION_EVIDENCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                root.join(".analysis/task-runs")
                    .join(format!("rust-extension-{}.json", uuid::Uuid::new_v4()))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&result).unwrap()).unwrap();
        println!("{result}");
        println!("근거: {}", output.display());
    }
}
