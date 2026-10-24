//! Native property controls. Every accepted change uses the existing document
//! operations; no executable source or device capability is granted by a field.
use egui::{Color32, ComboBox, DragValue, Id, TextEdit, Ui};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::Path};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::{Duration, Instant},
};
use wa_client::DocumentSession;
use wa_core::{Object, Operation};

#[derive(Default)]
struct Draft {
    value: String,
    source: String,
}
#[derive(Default)]
pub struct DesignPanel {
    drafts: HashMap<Id, Draft>,
    paint_kind: String,
    new_name: String,
    binding_field: String,
    binding_variable: String,
    instance_targets: HashMap<String, String>,
    condition_axis: String,
    condition_value: String,
    theme_axis: String,
    theme_values: String,
    next_selection: Option<String>,
    composing: bool,
    composition_owner: Option<Id>,
    notice: String,
    scripts: HashMap<String, ScriptPreview>,
    scripts_signature: Vec<u8>,
    scripts_generation: u64,
    path_pages: HashMap<String, usize>,
    script_cas: Option<String>,
    document_id: String,
    tokens_css: String,
    tokens_preview: Option<wa_canvas::TokenPreview>,
    tokens_selected: std::collections::HashSet<String>,
    tokens_revision: String,
    tokens_request: Option<String>,
    tokens_message: String,
    library_source: Option<Value>,
    library_namespace: String,
    library_existing: Option<String>,
    library_preview: Option<wa_canvas::LibraryPreview>,
    library_overwrite: bool,
    library_revision: String,
    library_request: Option<String>,
    library_message: String,
    library_query: String,
    library_canvas: String,
    library_projects: Vec<Value>,
    library_project: String,
    library_canvases: Vec<Value>,
    library_job: Option<(String, mpsc::Receiver<Result<LibraryJob, String>>)>,
    font_family: String,
    font_query: String,
    icon_query: String,
    fonts_document: String,
    native_fonts: HashMap<String, NativeFont>,
    font_assets: Vec<wa_canvas::Asset>,
    fonts_dirty: bool,
    font_base: Option<egui::FontDefinitions>,
    applied_font_signature: Vec<u8>,
    document_fonts_installed: bool,
    font_generation: u64,
    review_init_scope: String,
    review_init_request: Option<String>,
    review_init_message: String,
}
struct NativeFont {
    source: String,
    family: String,
    reference: String,
    data: Option<Arc<egui::FontData>>,
    digest: [u8; 32],
    error: String,
    rx: Option<mpsc::Receiver<Result<Vec<u8>, String>>>,
}
enum LibraryJob {
    Source(Value),
    Preview(wa_canvas::LibraryPreview),
    Copied(wa_canvas::LibraryPreview),
    Projects(Vec<Value>),
    Canvases(Vec<Value>),
    FontUploaded(Object),
}
struct ScriptPreview {
    key: String,
    root: Object,
    since: Instant,
    cancel: Arc<AtomicBool>,
    rx: Option<mpsc::Receiver<Result<Vec<Object>, String>>>,
    nodes: Vec<Object>,
    error: String,
    done: bool,
}
fn script_key(root: &Object) -> String {
    format!("{:x}",Sha256::digest(serde_json::to_vec(&json!({"source":root.text,"spec":root.data["script"],"width":root.width,"height":root.height})).unwrap_or_default()))
}
struct Change {
    path: Vec<String>,
    value: Option<Value>,
}
impl Change {
    fn set(path: &[&str], value: Value) -> Self {
        Self {
            path: path.iter().map(|v| (*v).into()).collect(),
            value: Some(value),
        }
    }
    fn remove(path: &[&str]) -> Self {
        Self {
            path: path.iter().map(|v| (*v).into()).collect(),
            value: None,
        }
    }
}
fn at<'a>(data: &'a Value, path: &[&str]) -> &'a Value {
    let mut value = data;
    for key in path {
        value = &value[*key];
    }
    value
}
fn number(value: &Value, default: f64) -> f64 {
    value.as_f64().filter(|v| v.is_finite()).unwrap_or(default)
}
fn ordered(value: &Value) -> Vec<(String, Value)> {
    let mut values: Vec<_> = value
        .as_object()
        .into_iter()
        .flat_map(|v| v.iter())
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    values.sort_by(|a, b| {
        number(&a.1["order"], 0.)
            .total_cmp(&number(&b.1["order"], 0.))
            .then(a.0.cmp(&b.0))
    });
    values
}
fn field(
    ui: &mut Ui,
    changes: &mut Vec<Change>,
    data: &Value,
    path: &[&str],
    label: &str,
    default: f64,
    range: (f64, f64),
) {
    let mut value = number(at(data, path), default);
    ui.horizontal(|ui| {
        ui.label(label);
        if ui
            .add(
                DragValue::new(&mut value)
                    .speed(0.25)
                    .range(range.0..=range.1),
            )
            .changed()
        {
            changes.push(Change::set(path, json!(value)));
        }
    });
}
fn toggle(ui: &mut Ui, changes: &mut Vec<Change>, data: &Value, path: &[&str], label: &str) {
    let mut value = at(data, path).as_bool().unwrap_or(false);
    if ui.checkbox(&mut value, label).changed() {
        changes.push(Change::set(path, json!(value)));
    }
}
fn combo_info(ui: &Ui, response: &egui::Response, label: &str, value: &str) {
    response.widget_info(|| {
        let mut info = egui::WidgetInfo::labeled(
            egui::WidgetType::ComboBox,
            ui.is_enabled(),
            format!("{label}: {value}"),
        );
        info.current_text_value = Some(value.to_owned());
        info
    });
}
fn choice(
    ui: &mut Ui,
    changes: &mut Vec<Change>,
    data: &Value,
    path: &[&str],
    label: &str,
    default: &str,
    options: &[(&str, &str)],
) {
    let mut value = at(data, path).as_str().unwrap_or(default).to_owned();
    let old = value.clone();
    let response = ComboBox::from_id_salt(path)
        .selected_text(format!(
            "{label}: {}",
            options
                .iter()
                .find(|(_, id)| *id == value)
                .map(|(label, _)| *label)
                .unwrap_or(&value)
        ))
        .show_ui(ui, |ui| {
            for (label, id) in options {
                ui.selectable_value(&mut value, (*id).into(), *label);
            }
        });
    combo_info(
        ui,
        &response.response,
        label,
        options
            .iter()
            .find(|(_, id)| *id == value)
            .map(|(label, _)| *label)
            .unwrap_or(&value),
    );
    if value != old {
        changes.push(Change::set(path, json!(value)));
    }
}
fn color(
    ui: &mut Ui,
    changes: &mut Vec<Change>,
    data: &Value,
    path: &[&str],
    label: &str,
    default: &str,
) {
    let source = at(data, path).as_str().unwrap_or(default);
    let rgba = wa_canvas::color_rgba(source, 1.).unwrap_or([1., 1., 1., 1.]);
    let mut value = Color32::from_rgba_unmultiplied(
        (rgba[0] * 255.) as u8,
        (rgba[1] * 255.) as u8,
        (rgba[2] * 255.) as u8,
        (rgba[3] * 255.) as u8,
    );
    ui.horizontal(|ui| {
        ui.label(label);
        if ui.color_edit_button_srgba(&mut value).changed() {
            changes.push(Change::set(
                path,
                json!(format!(
                    "#{:02x}{:02x}{:02x}{:02x}",
                    value.r(),
                    value.g(),
                    value.b(),
                    value.a()
                )),
            ));
        }
        ui.small(source);
    });
}
fn set_path(data: &mut Value, path: &[String], value: Option<Value>) {
    if path.is_empty() {
        return;
    }
    let mut target = data;
    for key in &path[..path.len() - 1] {
        if !target.is_object() {
            *target = json!({});
        }
        target = target
            .as_object_mut()
            .unwrap()
            .entry(key.clone())
            .or_insert_with(|| json!({}));
    }
    if !target.is_object() {
        *target = json!({});
    }
    if let Some(value) = value {
        target[path.last().unwrap()] = value;
    } else {
        target.as_object_mut().unwrap().remove(path.last().unwrap());
    }
}
fn make_object(kind: &str, title: &str, x: f64, y: f64, z: f64, data: Value) -> Object {
    Object {
        id: uuid::Uuid::new_v4().to_string(),
        kind: kind.into(),
        title: title.into(),
        x,
        y,
        width: 240.,
        height: 160.,
        z,
        color: "#ffffff".into(),
        parent_id: None,
        text: String::new(),
        data,
        content_version: 1,
    }
}
fn paint(kind: &str, order: f64) -> Value {
    let id = uuid::Uuid::new_v4().to_string();
    let mut paint = json!({"id":id,"order":order,"type":kind,"color":"#2559d6","opacity":1,"blend":"normal","angle":if kind=="angular"{0}else{90},"cx":50,"cy":50,"length":100,"rx":50,"ry":50,"rotation":0});
    if kind == "mesh" {
        paint["mesh"] = mesh(3, 3);
    } else if !matches!(kind, "solid" | "shader") {
        paint["stops"] = json!({"start":{"id":"start","order":0,"offset":0,"color":"#2559d6","opacity":1},"end":{"id":"end","order":1,"offset":1,"color":"#ef6c93","opacity":1}});
    }
    paint
}
fn paint_defaults(fill: &Value, kind: &str) -> Vec<(&'static str, Value)> {
    let defaults = paint(kind, number(&fill["order"], 0.));
    let mut values = Vec::new();
    if kind == "mesh" && !fill["mesh"].is_object() {
        values.push(("mesh", defaults["mesh"].clone()));
    }
    if matches!(kind, "linear" | "radial" | "angular")
        && fill["stops"]
            .as_object()
            .is_none_or(|stops| stops.len() < 2)
    {
        values.push(("stops", defaults["stops"].clone()));
    }
    values
}
fn mesh(rows: usize, columns: usize) -> Value {
    let palette = [
        "#ef6c93", "#ffc56a", "#68d1c5", "#8295ff", "#e6b8f5", "#6899f1", "#6b79f0", "#77c9e5",
        "#b4dbb6",
    ];
    let mut points = serde_json::Map::new();
    for row in 0..rows {
        for column in 0..columns {
            let id = uuid::Uuid::new_v4().to_string();
            points.insert(id.clone(),json!({"id":id,"row":row,"column":column,"x":column as f64/(columns-1)as f64*100.,"y":row as f64/(rows-1)as f64*100.,"color":palette[(row*columns+column)%palette.len()],"opacity":1}));
        }
    }
    json!({"rows":rows,"columns":columns,"points":points})
}
fn valid_theme_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && !matches!(value, "__proto__" | "prototype" | "constructor")
        && !value
            .chars()
            .any(|character| character.is_control() || matches!(character, '.' | '%' | '/' | '|'))
}
impl DesignPanel {
    /// Common inspector preparation; deliberately independent of object kind.
    pub fn show_review_initialization(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
    ) -> Result<(), String> {
        let scope = format!(
            "{}|{}|{}|{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map(|auth| auth.user.id.as_str())
                .unwrap_or_default(),
            session.canvas_id(),
            object.id
        );
        if self.review_init_scope != scope {
            self.review_init_scope = scope;
            self.review_init_request = None;
            self.review_init_message.clear();
        }
        if let Some(request) = self.review_init_request.as_ref() {
            if let Some(result) = session.command_result(request) {
                self.review_init_message = if result["ok"] == true {
                    "공동 의견의 기본 맵을 서버에 준비했습니다. 첫 댓글·투표를 작성할 수 있습니다"
                        .into()
                } else {
                    result["message"]
                        .as_str()
                        .unwrap_or("공동 의견 초기화 실패")
                        .into()
                };
                self.review_init_request = None;
            }
        }
        let missing = object.data.get("review").is_none()
            || (object.data["review"]["namespace"] == wa_core::REVIEW_NAMESPACE
                && ["comments", "votes"]
                    .into_iter()
                    .any(|key| object.data["review"].get(key).is_none()));
        if missing {
            ui.small("이전 문서의 공동 의견 준비가 필요합니다. 원본·revision을 보존한 명시 명령이며 일반 스타일·좌표 편집은 계속 사용할 수 있습니다.");
            let ready = session.editable()
                && session.status().connection == wa_client::Connection::Online
                && session.status().pending == 0
                && self.review_init_request.is_none();
            if ui
                .add_enabled(
                    ready,
                    egui::Button::new("공동 의견 기본 맵 준비 · 원본 보존"),
                )
                .clicked()
            {
                match session.execute_at_revision(
                    vec![Operation::InitializeReview {
                        id: object.id.clone(),
                    }],
                    session.status().revision.clone(),
                ) {
                    Ok(request) => self.review_init_request = Some(request),
                    Err(error) => return Err(error.to_string()),
                }
            }
        }
        if self.review_init_request.is_some() {
            ui.spinner();
            ui.small("서버 초기화 ACK 확인 중");
        }
        if !self.review_init_message.is_empty() {
            ui.small(&self.review_init_message);
        }
        Ok(())
    }
    pub fn close(&mut self) {
        self.cancel_scripts();
        let base = self.font_base.take();
        let signature = std::mem::take(&mut self.applied_font_signature);
        let installed = self.document_fonts_installed;
        let generation = self.font_generation;
        *self = Self::default();
        // Keep only the context restoration state until clear/next document.
        // Decoded document fonts, assets, jobs and account drafts are dropped.
        self.font_base = base;
        self.applied_font_signature = signature;
        self.document_fonts_installed = installed;
        self.font_generation = generation;
    }
    /// Document metadata tools are available even when no canvas object is selected.
    pub fn show_document(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        _profile: &Path,
    ) -> Result<(), String> {
        let document_key = format!(
            "{}|{}|{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map(|auth| auth.user.id.as_str())
                .unwrap_or_default(),
            session.canvas_id()
        );
        if self.document_id != document_key {
            self.document_id = document_key;
            self.drafts.clear();
            self.new_name.clear();
            self.binding_variable.clear();
            self.composing = false;
            self.composition_owner = None;
            self.tokens_css.clear();
            self.font_family.clear();
            self.script_cas = None;
            self.cancel_scripts();
            self.tokens_preview = None;
            self.tokens_selected.clear();
            self.tokens_request = None;
            self.tokens_message.clear();
            self.library_source = None;
            self.library_preview = None;
            self.library_existing = None;
            self.library_job = None;
            self.library_request = None;
            self.library_message.clear();
            self.library_projects.clear();
            self.library_project.clear();
            self.library_canvases.clear();
            self.library_canvas.clear();
            self.instance_targets.clear();
        }
        if let Some(request) = self.tokens_request.clone() {
            if let Some(result) = session.command_result(&request) {
                self.tokens_message = if result["ok"] == true {
                    "선택한 CSS 토큰을 서버에 저장했습니다".into()
                } else {
                    result["message"]
                        .as_str()
                        .unwrap_or("토큰 적용 실패")
                        .into()
                };
                self.tokens_request = None;
            }
        }
        ui.collapsing("CSS 토큰 가져오기 · 비교 · 내보내기",|ui|{
            ui.small("CSS를 적용하거나 외부 리소스를 다운로드하지 않습니다. 변경을 비교하고 선택한 토큰만 게시합니다.");
            ui.horizontal(|ui|{if ui.button("CSS 파일 열기").clicked(){if let Some(path)=rfd::FileDialog::new().add_filter("CSS",&["css"]).pick_file(){match std::fs::metadata(&path).and_then(|meta|if meta.len()>1_000_000{Err(std::io::Error::other("CSS 입력은최대1MB입니다"))}else{std::fs::read_to_string(&path)}){Ok(source)=>{self.tokens_css=source;self.tokens_preview=None;},Err(error)=>self.tokens_message=error.to_string()}}}
if ui.button("현재 토큰 CSS 복사").clicked(){match wa_canvas::export_css_tokens(&session.status().objects){Ok(css)=>{ui.ctx().copy_text(css);self.tokens_message="현재 변수·테마 CSS를 클립보드에 복사했습니다".into();},Err(error)=>self.tokens_message=error.to_string()}}});
            egui_code_editor::CodeEditor::default().id_source("native-css-token-source").with_rows(8).show(ui,&mut self.tokens_css);
            if ui.button("변경 비교").clicked(){match wa_canvas::preview_css_tokens(&self.tokens_css,&session.status().objects){Ok(preview)=>{self.tokens_selected=preview.changes.iter().filter(|change|change.changed).map(|change|change.id.clone()).collect();self.tokens_revision=session.status().revision.clone();self.tokens_preview=Some(preview);self.tokens_message.clear();},Err(error)=>self.tokens_message=error.to_string()}}
            if let Some(preview)=&self.tokens_preview{
                ui.horizontal(|ui|{if ui.small_button("변경 모두 선택").clicked(){self.tokens_selected=preview.changes.iter().filter(|change|change.changed).map(|change|change.id.clone()).collect();}
if ui.small_button("선택 해제").clicked(){self.tokens_selected.clear();}});
                for change in &preview.changes{ui.push_id(&change.id,|ui|{let mut selected=self.tokens_selected.contains(&change.id);ui.horizontal_wrapped(|ui|{if ui.add_enabled(change.changed,egui::Checkbox::new(&mut selected,&change.name)).changed(){if selected{self.tokens_selected.insert(change.id.clone());}else{self.tokens_selected.remove(&change.id);}}ui.small(if change.before.is_none(){"추가"}else if change.changed{"변경"}else{"동일"});});if change.changed{ui.small(format!("{} → {}",change.before.as_ref().map(|v|v["value"].to_string()).unwrap_or_else(||"없음".into()),change.after["value"]));ui.small(format!("타입: {} · 테마 값 {}개",change.after["type"].as_str().unwrap_or(""),change.after["values"].as_object().map(|v|v.len()).unwrap_or(0)));}});}
                for warning in &preview.warnings{ui.small(warning);}
if !preview.missing.is_empty(){ui.small(format!("입력에 없는 기존 토큰 {}개는 그대로 보존합니다",preview.missing.len()));}
                let ready=session.editable()&&session.status().pending==0&&self.tokens_request.is_none()&&!self.tokens_selected.is_empty();
                if ui.add_enabled(ready,egui::Button::new("선택한 토큰 적용")).clicked(){match wa_canvas::css_token_operations(&session.status().objects,preview,&self.tokens_selected){Ok(operations)if !operations.is_empty()=>match session.execute_at_revision(operations,&self.tokens_revision){Ok(request)=>self.tokens_request=Some(request),Err(error)=>self.tokens_message=error.to_string()},Ok(_)=>self.tokens_message="적용할 변경이 없습니다".into(),Err(error)=>self.tokens_message=error.to_string()}}
            }
            if self.tokens_request.is_some(){ui.spinner();ui.label("서버 저장 확인 중");}
if !self.tokens_message.is_empty(){ui.label(&self.tokens_message);}
        });
        self.team_fonts(ui, session);
        self.library(ui, session);
        Ok(())
    }
    fn library_job(
        &mut self,
        ctx: &egui::Context,
        job: impl FnOnce() -> Result<LibraryJob, String> + Send + 'static,
    ) {
        let (tx, rx) = mpsc::channel();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let result = job();
            let _ = tx.send(result);
            ctx.request_repaint();
        });
        self.library_job = Some((self.document_id.clone(), rx));
    }
    fn library_apply(&mut self, session: &mut DocumentSession, preview: wa_canvas::LibraryPreview) {
        match wa_canvas::library_operations(
            &session.status().objects,
            &preview,
            self.library_overwrite,
        ) {
            Ok(operations) => match session.execute_at_revision(operations, &self.library_revision)
            {
                Ok(request) => self.library_request = Some(request),
                Err(error) => self.library_message = error.to_string(),
            },
            Err(error) => self.library_message = error.to_string(),
        }
        self.library_preview = Some(preview);
    }
    fn library(&mut self, ui: &mut Ui, session: &mut DocumentSession) {
        let response = self
            .library_job
            .as_ref()
            .and_then(|(key, rx)| rx.try_recv().ok().map(|result| (key.clone(), result)));
        if let Some((key, result)) = response {
            self.library_job = None;
            if key == self.document_id {
                match result {
                    Ok(LibraryJob::Source(source)) => {
                        self.library_overwrite = false;
                        if self.library_existing.is_none() {
                            self.library_namespace = source["title"]
                                .as_str()
                                .unwrap_or("library")
                                .chars()
                                .filter(|c| c.is_alphanumeric() || matches!(c, '_' | '-'))
                                .take(48)
                                .collect();
                        }
                        self.library_source = Some(source);
                        self.library_preview = None;
                        self.library_message.clear();
                    }
                    Ok(LibraryJob::Preview(preview)) => {
                        self.library_overwrite = false;
                        self.library_preview = Some(preview);
                        self.library_message.clear();
                    }
                    Ok(LibraryJob::Copied(preview)) => self.library_apply(session, preview),
                    Ok(LibraryJob::Projects(projects)) => {
                        self.library_projects = projects;
                        self.library_message.clear();
                    }
                    Ok(LibraryJob::Canvases(canvases)) => {
                        self.library_canvases = canvases;
                        self.library_message.clear();
                    }
                    Ok(LibraryJob::FontUploaded(font)) => {
                        match session.execute(vec![Operation::Create { object: font }]) {
                            Ok(()) => {
                                self.library_message = "팀 폰트 첨부를 문서에 등록했습니다".into();
                                self.font_family.clear();
                            }
                            Err(error) => self.library_message = error.to_string(),
                        }
                    }
                    Err(error) => self.library_message = error,
                }
            }
        }
        if let Some(request) = self.library_request.clone() {
            if let Some(result) = session.command_result(&request) {
                self.library_message = if result["ok"] == true {
                    "라이브러리 고정 버전을 저장했습니다".into()
                } else {
                    result["message"]
                        .as_str()
                        .unwrap_or("라이브러리 저장 실패")
                        .into()
                };
                self.library_request = None;
            }
        }
        ui.collapsing("UI 라이브러리 · 고정 버전 · 업데이트",|ui|{
            ui.small("원본 정의·변수·테마·폰트와 출처를 복제합니다. 실제 React 이벤트·반응형 동작은 실행하지 않습니다.");let busy=self.library_job.is_some()||self.library_request.is_some();
            ui.add_enabled_ui(!busy,|ui|{
                ui.horizontal_wrapped(|ui|{
                    if ui.button("기본 shadcn/ui 불러오기").clicked(){self.library_job(ui.ctx(),||{let package=include_str!("../../web/public/libraries/shadcn-new-york-v4.json");let catalog:Value=serde_json::from_str(include_str!("../../web/public/libraries/catalog.json")).map_err(|e|e.to_string())?;let expected=catalog["libraries"].as_array().and_then(|list|list.iter().find(|v|v["id"]=="shadcn-ui")).and_then(|v|v["sha256"].as_str()).ok_or("catalog hash 누락")?;if format!("{:x}",Sha256::digest(package.as_bytes()))!=expected{return Err("기본 라이브러리 package와 검토한 source lock이 다릅니다".into());}wa_canvas::read_library_package(package).map(LibraryJob::Source).map_err(|e|e.to_string())});}
                    if ui.button("라이브러리 파일 열기").clicked(){if let Some(path)=rfd::FileDialog::new().add_filter("WorkAnything library",&["json"]).pick_file(){self.library_job(ui.ctx(),move||{use std::io::Read;let mut bytes=Vec::new();std::fs::File::open(path).map_err(|e|e.to_string())?.take(16_000_001).read_to_end(&mut bytes).map_err(|e|e.to_string())?;if bytes.len()>16_000_000{return Err("라이브러리는최대16MB입니다".into());}let source=String::from_utf8(bytes).map_err(|e|e.to_string())?;wa_canvas::read_library_package(&source).map(LibraryJob::Source).map_err(|e|e.to_string())});}}
                });
                ui.horizontal_wrapped(|ui| {
                    if ui.button("접근 가능한 프로젝트 조회").clicked() {
                        let api = session.api().clone();
                        self.library_job(ui.ctx(), move || {
                            let response = api.projects().map_err(|e| e.to_string())?;
                            Ok(LibraryJob::Projects(response["projects"].as_array().cloned().ok_or("프로젝트 응답 오류")?))
                        });
                    }
                    if ui.button("새 라이브러리로 추가").clicked() {
                        self.library_existing = None;
                        self.library_preview = None;
                        self.library_overwrite = false;
                    }
                });
                if !self.library_projects.is_empty() {
                    let before = self.library_project.clone();
                    let combo=ComboBox::from_id_salt("library-source-project").selected_text(self.library_projects.iter().find(|project|project["id"]==self.library_project).and_then(|project|project["title"].as_str()).unwrap_or("원본 프로젝트 선택")).show_ui(ui, |ui| {
                        for project in &self.library_projects {
                            if let Some(id)=project["id"].as_str(){ui.selectable_value(&mut self.library_project,id.into(),project["title"].as_str().unwrap_or(id));}
                        }
                    });
                    combo_info(ui,&combo.response,"원본 프로젝트",self.library_projects.iter().find(|project|project["id"]==self.library_project).and_then(|project|project["title"].as_str()).unwrap_or("선택 안 함"));
                    if before != self.library_project {
                        self.library_canvases.clear();
                        self.library_canvas.clear();
                        let api = session.api().clone();
                        let project = self.library_project.clone();
                        self.library_job(ui.ctx(), move || {
                            let response = api.canvases(&project).map_err(|e| e.to_string())?;
                            Ok(LibraryJob::Canvases(response["canvases"].as_array().cloned().ok_or("캔버스 응답 오류")?))
                        });
                    }
                }
                if !self.library_canvases.is_empty() {
                    let combo=ComboBox::from_id_salt("library-source-canvas").selected_text(self.library_canvases.iter().find(|canvas|canvas["id"]==self.library_canvas).and_then(|canvas|canvas["title"].as_str()).unwrap_or("원본 캔버스 선택")).show_ui(ui, |ui| {
                        for canvas in &self.library_canvases {
                            if let Some(id)=canvas["id"].as_str(){ui.selectable_value(&mut self.library_canvas,id.into(),canvas["title"].as_str().unwrap_or(id));}
                        }
                    });
                    combo_info(ui,&combo.response,"원본 캔버스",self.library_canvases.iter().find(|canvas|canvas["id"]==self.library_canvas).and_then(|canvas|canvas["title"].as_str()).unwrap_or("선택 안 함"));
                }
                ui.horizontal(|ui|{ui.label("원본 캔버스 ID");ui.text_edit_singleline(&mut self.library_canvas);if ui.button("서버에서 불러오기").clicked()&&!self.library_canvas.is_empty(){let api=session.api().clone();let id=self.library_canvas.clone();self.library_job(ui.ctx(),move||{let canvas=api.canvas(&id).map_err(|e|e.to_string())?;let objects:Vec<Object>=serde_json::from_value(canvas["objects"].clone()).map_err(|e|e.to_string())?;let objects=wa_canvas::collect_library(&objects).map_err(|e|e.to_string())?;Ok(LibraryJob::Source(json!({"format":"workanything.library.v1","title":canvas["title"],"revision":canvas["revision"],"canvasId":canvas["id"],"projectId":canvas["projectId"],"objects":objects})))});}});
                ui.small("Solaris · Halo UI · Nitro는 원본·버전·재배포 조건 확인 후 제공하는 후속 항목입니다.");
                if let Some(source)=&self.library_source{ui.label(format!("{} · revision {}",source["title"].as_str().unwrap_or(""),source["revision"].as_str().unwrap_or("")));if let Some(provenance)=source.get("provenance"){ui.small(format!("출처: {} · {} · {}",provenance["url"].as_str().unwrap_or(""),provenance["version"].as_str().unwrap_or(""),provenance["license"].as_str().unwrap_or("")));}ui.horizontal(|ui|{ui.label("문서 라이브러리 이름");ui.text_edit_singleline(&mut self.library_namespace);});if ui.button("추가 · 업데이트 diff 확인").clicked(){let source=source.clone();let current=session.status().objects.clone();let namespace=self.library_namespace.clone();let existing=self.library_existing.clone();self.library_revision=session.status().revision.clone();self.library_job(ui.ctx(),move||wa_canvas::preview_library(&source,&current,&namespace,existing.as_deref()).map(LibraryJob::Preview).map_err(|e|e.to_string()));}}
                if let Some(preview)=&self.library_preview{for change in &preview.changes{ui.horizontal_wrapped(|ui|{ui.label(format!("{} · {}",change.kind,change.title));if change.local_modified{ui.colored_label(Color32::DARK_RED,"로컬 수정 있음");}});}for warning in &preview.warnings{ui.small(warning);}ui.checkbox(&mut self.library_overwrite,"직접 수정한 라이브러리 정의도 덮어쓰기");let source_objects:Vec<Object>=serde_json::from_value(preview.source["objects"].clone()).unwrap_or_default();let refs=wa_canvas::asset_references(&source_objects);ui.small(format!("참조 첨부 {}개를 이 프로젝트로 복제한 뒤 공유합니다",refs.len()));
                    if ui.add_enabled(session.editable()&&session.status().pending==0,egui::Button::new("검토한 고정 버전 적용")).clicked(){let preview=preview.clone();if refs.iter().any(|reference|preview.record["assets"].get(reference).is_none()){let api=session.api().clone();let canvas=session.canvas_id().to_owned();self.library_job(ui.ctx(),move||{let project=api.canvas(&canvas).map_err(|e|e.to_string())?["projectId"].as_str().ok_or("목적 프로젝트 누락")?.to_owned();let mut preview=preview;let mut mapping=std::collections::BTreeMap::new();for reference in refs{if preview.record["assets"].get(&reference).is_some(){continue;}let(bytes,mime)=api.bytes(&reference,16*1024*1024).map_err(|e|e.to_string())?;let name=format!("library-{}",reference.rsplit('/').next().unwrap_or("asset"));let uploaded=api.upload_bytes(&project,&name,&mime,bytes).map_err(|e|e.to_string())?;let url=uploaded["asset"]["url"].as_str().ok_or("첨부 URL 누락")?;mapping.insert(reference,url.into());}wa_canvas::library_rebind_assets(&mut preview,&mapping).map_err(|e|e.to_string())?;Ok(LibraryJob::Copied(preview))});}else{self.library_apply(session,preview);}}
                }
            });
            if busy{ui.spinner();ui.label("라이브러리 원본 · 첨부 · 서버 저장 확인 중");}
if !self.library_message.is_empty(){ui.label(&self.library_message);}
            ui.separator();ui.label("이 문서의 고정 라이브러리");let libraries:Vec<_>=session.status().objects.iter().filter(|o|o.kind=="library").cloned().collect();for library in libraries{ui.push_id(&library.id,|ui|{ui.horizontal(|ui|{ui.strong(&library.title);ui.small(library.data["library"]["source"]["revision"].as_str().unwrap_or("형식 확인 필요"));if ui.small_button("갱신 대상으로 선택").clicked(){self.library_existing=Some(library.id.clone());self.library_namespace=library.data["library"]["namespace"].as_str().unwrap_or(&library.title).into();self.library_preview=None;self.library_source=None;}
if ui.add_enabled(session.editable()&&!busy,egui::Button::new("연결 해제 · 사본 보존")).clicked(){match wa_canvas::clear_library_operations(&session.status().objects,&library.id).and_then(|operations|session.execute_at_revision(operations,session.status().revision.clone()).map_err(|e|wa_canvas::Error::Invalid(e.to_string()))){Ok(request)=>self.library_request=Some(request),Err(error)=>self.library_message=error.to_string()}}});});}
            ui.horizontal(|ui|{ui.label("컴포넌트 검색");ui.text_edit_singleline(&mut self.library_query);});let components:Vec<_>=session.status().objects.iter().filter(|o|o.kind=="component"&&o.data["libraryMember"]["namespace"]=="workanything.library-member.v1"&&o.data["libraryMember"]["missing"]!=true&&o.title.to_lowercase().contains(&self.library_query.to_lowercase())).cloned().collect();for component in components{ui.push_id(&component.id,|ui|{ui.horizontal_wrapped(|ui|{ui.label(&component.title);for(label,independent)in [("인스턴스 삽입",false),("독립 복사",true)]{if ui.add_enabled(session.editable(),egui::Button::new(label)).clicked(){match wa_canvas::insert_library_component(&session.status().objects,&component.id,independent,120.,120.){Ok(operations)=>{let selected=operations.iter().find_map(|op|if let Operation::Create{object}=op{Some(object.id.clone())}else{None});match session.execute(operations){Ok(())=>self.next_selection=selected,Err(error)=>self.library_message=error.to_string()}},Err(error)=>self.library_message=error.to_string()}}}});});}
        });
    }
    pub fn cancel_scripts(&mut self) {
        for state in self.scripts.values() {
            state.cancel.store(true, Ordering::Relaxed);
        }
        self.scripts.clear();
        if !self.scripts_signature.is_empty() {
            self.scripts_signature.clear();
            self.scripts_generation = self.scripts_generation.wrapping_add(1);
        }
    }
    pub fn scripts_generation(&self) -> u64 {
        self.scripts_generation
    }
    fn team_fonts(&mut self, ui: &mut Ui, session: &mut DocumentSession) {
        ui.collapsing("팀 폰트 첨부 · 문서에 공유",|ui| {
            ui.small("사용 권한이 있는 TTF·OTF·WOFF·WOFF2 원본을 자체 서버에 첨부합니다. 등록과 다운로드에는 기존 프로젝트 권한이 적용됩니다.");
            ui.horizontal(|ui|{ui.label("폰트 이름");ui.text_edit_singleline(&mut self.font_family);});
            let ready=session.editable()&&self.library_job.is_none()&&!self.font_family.trim().is_empty()&&self.font_family.len()<=128;
            if ui.add_enabled(ready,egui::Button::new("폰트 파일 선택 · 검증 · 첨부")).clicked() {
                if let Some(path)=rfd::FileDialog::new().add_filter("팀 폰트",&["ttf","otf","woff","woff2"]).pick_file() {
                    let api=session.api().clone();let canvas=session.canvas_id().to_owned();let family=self.font_family.trim().to_owned();
                    self.library_job(ui.ctx(),move|| {
                        use std::io::Read;
                        let mut bytes=Vec::new();std::fs::File::open(&path).map_err(|e|e.to_string())?.take(16*1024*1024+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
                        wa_canvas::decode_font(&bytes).map_err(|e|e.to_string())?;
                        let mime=match &bytes[..4]{b"wOFF"=>"font/woff",b"wOF2"=>"font/woff2",b"OTTO"=>"font/otf",_=>"font/ttf"};
                        let project=api.canvas(&canvas).map_err(|e|e.to_string())?["projectId"].as_str().ok_or("목적 프로젝트 누락")?.to_owned();
                        let name=path.file_name().and_then(|v|v.to_str()).unwrap_or("team-font.ttf");
                        let response=api.upload_bytes(&project,name,mime,bytes).map_err(|e|e.to_string())?;
                        let asset=&response["asset"];
                        let url=asset["url"].as_str().ok_or("첨부 URL 누락")?;
                        Ok(LibraryJob::FontUploaded(make_object("font",&family,0.,0.,0.,json!({"font":{"family":family,"url":url,"assetId":asset["id"],"name":name}}))))
                    });
                }
            }
            let fonts:Vec<_>=session.status().objects.iter().filter(|object|object.kind=="font").cloned().collect();
            for font in fonts {ui.push_id(&font.id,|ui| {
                ui.horizontal_wrapped(|ui|{ui.label(font.data["font"]["family"].as_str().unwrap_or(&font.title));
                    if let Some(state)=self.native_fonts.get(&font.id){if state.rx.is_some(){ui.spinner();}else if !state.error.is_empty(){ui.colored_label(Color32::DARK_RED,&state.error);}else if state.data.is_some(){ui.small("native 폰트 검증 완료");}}
                    if ui.add_enabled(session.editable(),egui::Button::new("등록 제거")).clicked(){if let Err(error)=session.execute(vec![Operation::Delete{id:font.id.clone()}]){self.library_message=error.to_string();}}
                    if ui.small_button("다시 읽기").clicked(){self.native_fonts.remove(&font.id);self.fonts_dirty=true;}
                });
            });}
        });
    }
    /// Call before painting document content. A `true` result invalidates native
    /// SVG/text caches. Font IO and decoding run in bounded background jobs.
    pub fn prepare_fonts(&mut self, ctx: &egui::Context, session: &DocumentSession) -> bool {
        let key = format!(
            "{}|{}|{}",
            session.api().endpoint(),
            session
                .api()
                .auth()
                .map(|auth| auth.user.id.as_str())
                .unwrap_or_default(),
            session.canvas_id()
        );
        if self.fonts_document != key {
            self.fonts_document = key;
            self.native_fonts.clear();
            self.font_assets.clear();
            self.fonts_dirty = true;
        }
        let mut fonts: Vec<_> = session
            .status()
            .objects
            .iter()
            .filter(|object| object.kind == "font")
            .collect();
        fonts.sort_by(|a, b| a.id.cmp(&b.id));
        let ids: std::collections::HashSet<_> =
            fonts.iter().take(32).map(|font| font.id.clone()).collect();
        let before = self.native_fonts.len();
        self.native_fonts.retain(|id, _| ids.contains(id));
        self.fonts_dirty |= before != self.native_fonts.len();
        let mut active = self
            .native_fonts
            .values()
            .filter(|state| state.rx.is_some())
            .count();
        for font in fonts.into_iter().take(32) {
            let Some(family) = font.data["font"]["family"]
                .as_str()
                .filter(|value| !value.is_empty() && value.len() <= 128)
            else {
                continue;
            };
            let Some(reference) = font.data["font"]["url"].as_str().filter(|value| {
                wa_canvas::asset_references(std::slice::from_ref(font)).contains(*value)
            }) else {
                continue;
            };
            let source = format!("{family}|{reference}");
            if self
                .native_fonts
                .get(&font.id)
                .is_some_and(|state| state.source != source)
            {
                self.native_fonts.remove(&font.id);
                self.fonts_dirty = true;
            }
            if !self.native_fonts.contains_key(&font.id) && active < 2 {
                let api = session.api().clone();
                let reference_owned = reference.to_owned();
                let repaint = ctx.clone();
                let (tx, rx) = mpsc::channel();
                std::thread::spawn(move || {
                    let result = api
                        .bytes(&reference_owned, 16 * 1024 * 1024)
                        .map_err(|e| e.to_string())
                        .and_then(|(bytes, _)| {
                            wa_canvas::decode_font(&bytes).map_err(|e| e.to_string())
                        });
                    let _ = tx.send(result);
                    repaint.request_repaint();
                });
                self.native_fonts.insert(
                    font.id.clone(),
                    NativeFont {
                        source,
                        family: family.into(),
                        reference: reference.into(),
                        data: None,
                        digest: [0; 32],
                        error: String::new(),
                        rx: Some(rx),
                    },
                );
                active += 1;
            }
        }
        let mut total = self
            .native_fonts
            .values()
            .map(|state| state.data.as_ref().map_or(0, |data| data.font.len()))
            .sum::<usize>();
        for state in self.native_fonts.values_mut() {
            if let Some(result) = state.rx.as_ref().and_then(|rx| rx.try_recv().ok()) {
                state.rx = None;
                match result {
                    Ok(bytes) if total + bytes.len() <= 64 * 1024 * 1024 => {
                        total += bytes.len();
                        state.digest = Sha256::digest(&bytes).into();
                        state.data = Some(Arc::new(egui::FontData::from_owned(bytes)));
                        self.fonts_dirty = true;
                    }
                    Ok(_) => state.error = "문서 native 폰트 합계64MiB 제한".into(),
                    Err(error) => state.error = error,
                }
            }
        }
        if !self.fonts_dirty {
            return false;
        }
        let mut ready: Vec<_> = self
            .native_fonts
            .iter()
            .filter(|(_, state)| state.data.is_some())
            .collect();
        ready.sort_by(|a, b| a.0.cmp(b.0));
        let signature = if ready.is_empty() {
            Vec::new()
        } else {
            let mut digest = Sha256::new();
            for (id, state) in &ready {
                for value in [id.as_str(), state.family.as_str(), state.reference.as_str()] {
                    digest.update(value.len().to_le_bytes());
                    digest.update(value.as_bytes());
                }
                digest.update(state.digest);
            }
            digest.finalize().to_vec()
        };
        self.fonts_dirty = false;
        if signature == self.applied_font_signature {
            return false;
        }
        let installed = !ready.is_empty();
        let mut definitions = self
            .font_base
            .get_or_insert_with(crate::settings::base_fonts)
            .clone();
        self.font_assets.clear();
        for (id, state) in ready {
            let name = format!("wa-document-{id}");
            definitions
                .font_data
                .insert(name.clone(), state.data.as_ref().unwrap().clone());
            let mut fallbacks = definitions
                .families
                .get(&egui::FontFamily::Proportional)
                .cloned()
                .unwrap_or_default();
            fallbacks.insert(0, name);
            definitions.families.insert(
                egui::FontFamily::Name(state.family.clone().into()),
                fallbacks,
            );
            self.font_assets.push(wa_canvas::Asset {
                reference: state.reference.clone(),
                mime: "font/ttf".into(),
                bytes: state.data.as_ref().unwrap().font.to_vec(),
            });
        }
        ctx.set_fonts(definitions);
        self.applied_font_signature = signature;
        self.document_fonts_installed = installed;
        self.font_generation = self.font_generation.wrapping_add(1);
        true
    }
    pub fn font_assets(&self) -> &[wa_canvas::Asset] {
        &self.font_assets
    }
    pub fn clear_fonts(&mut self, ctx: &egui::Context) {
        let restore = self.document_fonts_installed;
        self.native_fonts.clear();
        self.font_assets.clear();
        self.fonts_document.clear();
        self.fonts_dirty = false;
        self.applied_font_signature.clear();
        self.document_fonts_installed = false;
        if !restore {
            return;
        }
        ctx.set_fonts(
            self.font_base
                .get_or_insert_with(crate::settings::base_fonts)
                .clone(),
        );
        self.font_generation = self.font_generation.wrapping_add(1);
    }
    /// Call with visible Script roots before drawing the canvas. Pure document
    /// generation is debounced; source changes cancel and invalidate late jobs.
    pub fn prepare_scripts(&mut self, ctx: &egui::Context, visible: &[Object]) -> Vec<Object> {
        let ids: std::collections::HashSet<_> = visible
            .iter()
            .filter(|root| root.kind == "script")
            .map(|root| root.id.clone())
            .collect();
        self.scripts.retain(|id, state| {
            let keep = ids.contains(id);
            if !keep {
                state.cancel.store(true, Ordering::Relaxed);
            }
            keep
        });
        for root in visible
            .iter()
            .filter(|root| root.kind == "script")
            .take(128)
        {
            let key = script_key(root);
            if self
                .scripts
                .get(&root.id)
                .is_none_or(|state| state.key != key)
            {
                if let Some(old) = self.scripts.remove(&root.id) {
                    old.cancel.store(true, Ordering::Relaxed);
                }
                self.scripts.insert(
                    root.id.clone(),
                    ScriptPreview {
                        key,
                        root: root.clone(),
                        since: Instant::now(),
                        cancel: Arc::new(AtomicBool::new(false)),
                        rx: None,
                        nodes: Vec::new(),
                        error: String::new(),
                        done: false,
                    },
                );
            }
        }
        for state in self.scripts.values_mut() {
            if let Some(rx) = &state.rx {
                if let Ok(result) = rx.try_recv() {
                    state.rx = None;
                    state.done = true;
                    match result {
                        Ok(nodes) => {
                            state.nodes = nodes;
                            state.error.clear();
                        }
                        Err(error) => state.error = error,
                    }
                }
            }
        }
        let mut active = self
            .scripts
            .values()
            .filter(|state| state.rx.is_some())
            .count();
        for state in self.scripts.values_mut() {
            if active >= 4 {
                break;
            }
            if !state.done
                && state.rx.is_none()
                && state.since.elapsed() >= Duration::from_millis(150)
            {
                let worker = std::env::var_os("WA_SCRIPT_WORKER")
                    .map(std::path::PathBuf::from)
                    .or_else(|| {
                        std::env::current_exe().ok().and_then(|path| {
                            path.parent().map(|parent| {
                                parent.join(if cfg!(windows) {
                                    "wa-script-worker.exe"
                                } else {
                                    "wa-script-worker"
                                })
                            })
                        })
                    });
                let Some(worker) = worker else {
                    state.done = true;
                    state.error = "Script worker 경로를 찾을 수 없습니다".into();
                    continue;
                };
                let (tx, rx) = mpsc::channel();
                let root = state.root.clone();
                let cancel = state.cancel.clone();
                let ctx = ctx.clone();
                std::thread::spawn(move || {
                    let result = wa_canvas::run_script_isolated(&worker, &root, cancel)
                        .map_err(|error| error.to_string());
                    let _ = tx.send(result);
                    ctx.request_repaint();
                });
                state.rx = Some(rx);
                active += 1;
            }
        }
        if self.scripts.values().any(|state| !state.done) {
            ctx.request_repaint_after(Duration::from_millis(30));
        }
        let mut output = Vec::new();
        for root in visible {
            if let Some(state) = self.scripts.get(&root.id) {
                if state.key == script_key(root) && state.error.is_empty() {
                    for node in &state.nodes {
                        let mut node = node.clone();
                        node.x += root.x - state.root.x;
                        node.y += root.y - state.root.y;
                        output.push(node);
                    }
                }
            }
        }
        let signature = Sha256::digest(serde_json::to_vec(&output).unwrap_or_default()).to_vec();
        if signature != self.scripts_signature {
            self.scripts_signature = signature;
            self.scripts_generation = self.scripts_generation.wrapping_add(1);
        }
        output
    }
    pub fn take_selection(&mut self) -> Option<String> {
        self.next_selection.take()
    }
    fn text(
        &mut self,
        ui: &mut Ui,
        changes: &mut Vec<Change>,
        object: &Object,
        path: &[&str],
        label: &str,
    ) {
        let id = ui.make_persistent_id((&object.id, path));
        let source = at(&object.data, path).as_str().unwrap_or_default();
        let focused = ui.memory(|m| m.focused() == Some(id));
        let draft = self.drafts.entry(id).or_insert_with(|| Draft {
            value: source.into(),
            source: source.into(),
        });
        if !focused && draft.source != source {
            draft.source = source.into();
            draft.value = source.into();
        }
        if self.composition_owner == Some(id)
            && !self.composing
            && ui.input(|i| {
                i.events
                    .iter()
                    .any(|event| matches!(event, egui::Event::Ime(egui::ImeEvent::Disabled)))
            })
        {
            draft.value = source.into();
        }
        ui.horizontal(|ui| {
            ui.label(label);
            let response = ui.add(
                TextEdit::singleline(&mut draft.value)
                    .id(id)
                    .desired_width(140.),
            );
            let committed = response.lost_focus()
                || (response.has_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)));
            if committed && !self.composing && draft.value != source {
                changes.push(Change::set(path, json!(draft.value)));
                draft.source = draft.value.clone();
            }
        });
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        selected_id: &str,
        _profile: &Path,
    ) -> Result<(), String> {
        let Some(object) = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == selected_id)
            .cloned()
        else {
            return Ok(());
        };
        for event in ui.input(|i| i.events.clone()) {
            match event {
                egui::Event::Ime(egui::ImeEvent::Preedit(value)) if !value.is_empty() => {
                    self.composing = true;
                    self.composition_owner = ui.memory(|m| m.focused());
                }
                egui::Event::Ime(egui::ImeEvent::Commit(_) | egui::ImeEvent::Disabled) => {
                    self.composing = false
                }
                _ => {}
            }
        }
        let mut changes = Vec::new();
        let mut operations = Vec::new();
        ui.add_enabled_ui(session.editable(), |ui| {
            ui.collapsing("채우기 · 그라디언트 · 메시", |ui| {
                self.paints(ui, &object, &mut changes)
            });
            ui.collapsing("테두리 · 그림자 · 블러", |ui| {
                self.effects(ui, &object, &mut changes)
            });
            ui.collapsing("서체 · 본문 스타일", |ui| {
                self.typography(ui, &object, &mut changes)
            });
            ui.collapsing("아이콘 검색 · 삽입", |ui| {
                self.icons(ui, &object, &mut changes, &mut operations)
            });
            ui.collapsing("자동 레이아웃 · 크기 · 자르기", |ui| {
                self.layout(ui, &object, &mut changes)
            });
            ui.collapsing("벡터 · 도형 · 편집 점", |ui| {
                self.path(ui, &object, &mut changes)
            });
            ui.collapsing("컴포넌트 · 인스턴스 · 슬롯", |ui| {
                self.components(ui, session, &object, &mut changes, &mut operations)
            });
            ui.collapsing("변수 · 테마 · 바인딩", |ui| {
                self.variables(ui, session, &object, &mut changes, &mut operations)
            });
            if object.kind == "script" || object.kind == "shader" {
                ui.collapsing("프로그램 입력 · 실행 경계", |ui| {
                    self.program(ui, session, &object, &mut changes)
                });
            }
        });
        if !self.notice.is_empty() {
            ui.colored_label(Color32::RED, &self.notice);
        }
        if !changes.is_empty() {
            let mut data = session
                .status()
                .objects
                .iter()
                .find(|o| o.id == object.id)
                .ok_or("선택한 오브젝트가 삭제되었습니다")?
                .data
                .clone();
            for change in changes {
                set_path(&mut data, &change.path, change.value);
            }
            operations.push(Operation::Patch {
                id: object.id.clone(),
                changes: serde_json::Map::from_iter([("data".into(), data)]),
            });
        }
        if !operations.is_empty() {
            session.execute(operations).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    fn paints(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>) {
        let data = &o.data;
        let fills = ordered(&data["design"]["fills"]);
        for (id, fill) in &fills {
            egui::CollapsingHeader::new(format!("{} · {}",fill["type"].as_str().unwrap_or("solid"),id.chars().take(8).collect::<String>())).id_salt(id).show(ui,|ui|{
            let previous_changes = changes.len();
            choice(ui,changes,data,&["design","fills",id,"type"],"종류","solid",&[("단색","solid"),("선형","linear"),("방사형","radial"),("각도","angular"),("메시","mesh"),("Shader","shader")]);
            if changes.len() != previous_changes {
                let kind = changes.last().and_then(|change|change.value.as_ref()).and_then(Value::as_str).unwrap_or("solid").to_owned();
                for (field,value) in paint_defaults(fill,&kind) {
                    changes.push(Change::set(&["design","fills",id,field],value));
                }
            }
            field(ui, changes, data, &["design","fills",id,"order"], "순서", 0., (-10000., 10000.));field(ui, changes, data, &["design","fills",id,"opacity"], "불투명도", 1., (0., 1.));
            choice(ui,changes,data,&["design","fills",id,"blend"],"혼합","normal",&[("보통","normal"),("곱하기","multiply"),("스크린","screen"),("오버레이","overlay"),("어둡게","darken"),("밝게","lighten"),("차이","difference")]);
            let kind=fill["type"].as_str().unwrap_or("solid");if kind=="solid"{color(ui,changes,data,&["design","fills",id,"color"],"색상","#2559d6");}
            if matches!(kind,"linear"|"radial"|"angular"){for(key,label,default,min,max)in [("cx","중심 X %",50.,-1000.,1000.),("cy","중심 Y %",50.,-1000.,1000.),("angle","각도",if kind=="angular"{0.}else{90.},-3600.,3600.),("length","길이 %",100.,0.,1000.),("rx","반경 X %",50.,0.0001,1000.),("ry","반경 Y %",50.,0.0001,1000.),("rotation","반경 회전",0.,-3600.,3600.)]{field(ui, changes, data, &["design","fills",id,key], label, default, (min, max));}
                for(stop_id,_)in ordered(&fill["stops"]){ui.push_id(&stop_id,|ui|{field(ui, changes, data, &["design","fills",id,"stops",&stop_id,"offset"], "색상점 위치", 0., (0., 1.));color(ui,changes,data,&["design","fills",id,"stops",&stop_id,"color"],"색상점","#ffffff");field(ui, changes, data, &["design","fills",id,"stops",&stop_id,"opacity"], "색상점 불투명도", 1., (0., 1.));if ui.small_button("색상점 제거").clicked(){changes.push(Change::remove(&["design","fills",id,"stops",&stop_id]));}});}
                if ui.button("색상점 추가").clicked(){let stop=uuid::Uuid::new_v4().to_string();changes.push(Change::set(&["design","fills",id,"stops",&stop],json!({"id":stop,"order":fill["stops"].as_object().map(|v|v.len()).unwrap_or(0),"offset":0.5,"color":"#ffffff","opacity":1})));}
            }
            if kind=="mesh"{let mesh_data=&fill["mesh"];let mut rows=mesh_data["rows"].as_u64().unwrap_or(3).clamp(2,8)as usize;let mut columns=mesh_data["columns"].as_u64().unwrap_or(3).clamp(2,8)as usize;ui.horizontal(|ui|{ui.label("행/열");ui.add(DragValue::new(&mut rows).range(2..=8));ui.add(DragValue::new(&mut columns).range(2..=8));if ui.button("새 격자로 만들기").clicked(){changes.push(Change::set(&["design","fills",id,"mesh"],mesh(rows,columns)));}});
                if let Err(error)=wa_canvas::mesh_triangles(mesh_data,2){ui.colored_label(Color32::RED,error.to_string());}
                for(point_id,point)in ordered(&mesh_data["points"]){egui::CollapsingHeader::new(format!("메시 점 {}:{}",point["row"],point["column"])).id_salt((&id,&point_id)).show(ui,|ui|{field(ui, changes, data, &["design","fills",id,"mesh","points",&point_id,"x"], "X %", 0., (-50., 150.));field(ui, changes, data, &["design","fills",id,"mesh","points",&point_id,"y"], "Y %", 0., (-50., 150.));color(ui,changes,data,&["design","fills",id,"mesh","points",&point_id,"color"],"색상","#ffffff");field(ui, changes, data, &["design","fills",id,"mesh","points",&point_id,"opacity"], "불투명도", 1., (0., 1.));});}
            }
            if kind=="shader"{self.text(ui,changes,o,&["design","fills",id,"shaderId"],"Shader 오브젝트 ID");ui.small("Shader 소스·uniform은 해당 오브젝트에서 편집하고 Shader 패널에서 미리보기·정지·캡처합니다.");}
            if ui.button("이 채우기 제거").clicked(){changes.push(Change::remove(&["design","fills",id]));}
        });
        }
        if self.paint_kind.is_empty() {
            self.paint_kind = "solid".into();
        }
        let combo = ComboBox::from_id_salt("new-paint-kind")
            .selected_text(&self.paint_kind)
            .show_ui(ui, |ui| {
                for kind in ["solid", "linear", "radial", "angular", "mesh", "shader"] {
                    ui.selectable_value(&mut self.paint_kind, kind.into(), kind);
                }
            });
        combo_info(ui, &combo.response, "새 채우기 종류", &self.paint_kind);
        if ui.button("채우기 추가").clicked() {
            let paint = paint(
                &self.paint_kind,
                fills
                    .iter()
                    .map(|(_, p)| number(&p["order"], 0.))
                    .fold(-1., f64::max)
                    + 1.,
            );
            let id = paint["id"].as_str().unwrap().to_owned();
            changes.push(Change::set(&["design", "fills", &id], paint));
        }
    }
    fn effects(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>) {
        let data = &o.data;
        color(
            ui,
            changes,
            data,
            &["design", "stroke", "color"],
            "테두리 색",
            "#202631",
        );
        field(
            ui,
            changes,
            data,
            &["design", "stroke", "width"],
            "두께",
            0.,
            (0., 1000.),
        );
        choice(
            ui,
            changes,
            data,
            &["design", "stroke", "align"],
            "정렬",
            "center",
            &[
                ("안쪽", "inside"),
                ("중앙", "center"),
                ("바깥쪽", "outside"),
            ],
        );
        field(
            ui,
            changes,
            data,
            &["design", "radius"],
            "모서리 반경",
            0.,
            (0., 10000.),
        );
        field(
            ui,
            changes,
            data,
            &["design", "opacity"],
            "전체 불투명도",
            1.,
            (0., 1.),
        );
        field(
            ui,
            changes,
            data,
            &["design", "blur"],
            "블러",
            0.,
            (0., 100.),
        );
        for (id, _) in ordered(&data["design"]["shadows"]) {
            egui::CollapsingHeader::new(format!(
                "그림자 {}",
                id.chars().take(8).collect::<String>()
            ))
            .id_salt(&id)
            .show(ui, |ui| {
                for (key, label, min, max) in [
                    ("x", "X", -10000., 10000.),
                    ("y", "Y", -10000., 10000.),
                    ("blur", "블러", 0., 200.),
                    ("spread", "확장", -1000., 1000.),
                ] {
                    field(
                        ui,
                        changes,
                        data,
                        &["design", "shadows", &id, key],
                        label,
                        0.,
                        (min, max),
                    );
                }
                color(
                    ui,
                    changes,
                    data,
                    &["design", "shadows", &id, "color"],
                    "그림자 색",
                    "#00000066",
                );
                toggle(
                    ui,
                    changes,
                    data,
                    &["design", "shadows", &id, "inset"],
                    "안쪽 그림자",
                );
                if ui.button("그림자 제거").clicked() {
                    changes.push(Change::remove(&["design", "shadows", &id]));
                }
            });
        }
        if ui.button("그림자 추가").clicked() {
            let id = uuid::Uuid::new_v4().to_string();
            changes.push(Change::set(&["design","shadows",&id],json!({"id":id,"order":data["design"]["shadows"].as_object().map(|v|v.len()).unwrap_or(0),"x":0,"y":4,"blur":12,"spread":0,"color":"#00000033","inset":false})));
        }
    }
    fn typography(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>) {
        self.text(ui, changes, o, &["design", "typography", "family"], "서체");
        ui.horizontal(|ui| {
            ui.label("폰트 검색");
            ui.text_edit_singleline(&mut self.font_query);
        });
        let mut families = vec![
            "system-ui".to_owned(),
            "Arial".into(),
            "Georgia".into(),
            "monospace".into(),
        ];
        families.extend(self.native_fonts.values().map(|font| font.family.clone()));
        families.sort();
        families.dedup();
        for family in families
            .into_iter()
            .filter(|family| {
                family
                    .to_lowercase()
                    .contains(&self.font_query.to_lowercase())
            })
            .take(32)
        {
            if ui
                .selectable_label(o.data["design"]["typography"]["family"] == family, &family)
                .clicked()
            {
                changes.push(Change::set(
                    &["design", "typography", "family"],
                    json!(family),
                ));
            }
        }
        field(
            ui,
            changes,
            &o.data,
            &["design", "typography", "size"],
            "크기",
            16.,
            (1., 1000.),
        );
        field(
            ui,
            changes,
            &o.data,
            &["design", "typography", "weight"],
            "굵기",
            400.,
            (100., 1000.),
        );
        field(
            ui,
            changes,
            &o.data,
            &["design", "typography", "lineHeight"],
            "줄 높이",
            1.4,
            (0.1, 10.),
        );
        choice(
            ui,
            changes,
            &o.data,
            &["design", "typography", "align"],
            "본문 정렬",
            "left",
            &[("왼쪽", "left"), ("가운데", "center"), ("오른쪽", "right")],
        );
        color(
            ui,
            changes,
            &o.data,
            &["design", "foreground"],
            "글자 색",
            "#202631",
        );
        ui.small("사용자 폰트 파일은 font 오브젝트와 인증 첨부 업로드가 필요합니다. 이름 입력은 폰트 설치를 뜻하지 않습니다.");
    }
    fn icons(
        &mut self,
        ui: &mut Ui,
        o: &Object,
        changes: &mut Vec<Change>,
        operations: &mut Vec<Operation>,
    ) {
        ui.horizontal(|ui| {
            ui.label("아이콘 검색");
            ui.text_edit_singleline(&mut self.icon_query);
        });
        ui.small("기존 문서와 같은 Lucide12개 catalog · ISC/FeatherMIT 원본 고지 보존");
        for icon in wa_canvas::icon_catalog().iter().filter(|icon| {
            icon.name
                .to_lowercase()
                .contains(&self.icon_query.to_lowercase())
        }) {
            ui.horizontal(|ui| {
                if let Ok(svg) = wa_canvas::icon_svg(&icon.id) {
                    ui.add(
                        egui::Image::from_bytes(
                            format!("bytes://wa-native-icon-{}.svg", icon.id),
                            svg.into_bytes(),
                        )
                        .fit_to_exact_size(egui::vec2(24., 24.)),
                    );
                }
                if ui.button(&icon.name).clicked() {
                    if o.kind == "icon" {
                        changes.push(Change::set(&["design", "icon"], json!(icon.id)));
                    } else {
                        let mut node = make_object(
                            "icon",
                            &icon.name,
                            o.x + o.width + 24.,
                            o.y,
                            o.z + 1.,
                            json!({"design":{"icon":icon.id,"foreground":"#2559d6"}}),
                        );
                        node.width = 64.;
                        node.height = 64.;
                        node.parent_id = o.parent_id.clone();
                        self.next_selection = Some(node.id.clone());
                        operations.push(Operation::Create { object: node });
                    }
                }
            });
        }
    }
    fn layout(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>) {
        let data = &o.data;
        choice(
            ui,
            changes,
            data,
            &["design", "layout", "direction"],
            "흐름",
            "none",
            &[
                ("자유 배치", "none"),
                ("가로", "horizontal"),
                ("세로", "vertical"),
            ],
        );
        field(
            ui,
            changes,
            data,
            &["design", "layout", "gap"],
            "간격",
            0.,
            (0., 10000.),
        );
        let padding = &data["design"]["layout"]["padding"];
        if let Some(values) = padding.as_array().filter(|v| v.len() == 4) {
            let mut next = values.clone();
            let mut changed = false;
            for (i, label) in ["위 여백", "오른쪽 여백", "아래 여백", "왼쪽 여백"]
                .iter()
                .enumerate()
            {
                ui.horizontal(|ui| {
                    ui.label(*label);
                    let mut value = number(&values[i], 0.);
                    if ui
                        .add(DragValue::new(&mut value).range(0.0..=10000.))
                        .changed()
                    {
                        next[i] = json!(value);
                        changed = true;
                    }
                });
            }
            if changed {
                changes.push(Change::set(&["design", "layout", "padding"], json!(next)));
            }
            if ui.small_button("같은 여백으로 전환").clicked() {
                changes.push(Change::set(
                    &["design", "layout", "padding"],
                    values[0].clone(),
                ));
            }
        } else {
            field(
                ui,
                changes,
                data,
                &["design", "layout", "padding"],
                "안쪽 여백",
                0.,
                (0., 10000.),
            );
            if ui.small_button("네 방향 여백으로 전환").clicked() {
                changes.push(Change::set(
                    &["design", "layout", "padding"],
                    json!(vec![number(padding, 0.); 4]),
                ));
            }
        }
        choice(
            ui,
            changes,
            data,
            &["design", "layout", "justify"],
            "주축 정렬",
            "start",
            &[
                ("시작", "start"),
                ("중앙", "center"),
                ("끝", "end"),
                ("사이 균등", "space-between"),
                ("주변 균등", "space-around"),
            ],
        );
        choice(
            ui,
            changes,
            data,
            &["design", "layout", "align"],
            "교차축 정렬",
            "start",
            &[
                ("시작", "start"),
                ("중앙", "center"),
                ("끝", "end"),
                ("늘리기", "stretch"),
            ],
        );
        for (key, label) in [("widthMode", "너비"), ("heightMode", "높이")] {
            choice(
                ui,
                changes,
                data,
                &["design", "layout", key],
                label,
                "fixed",
                &[
                    ("고정", "fixed"),
                    ("내용에 맞춤", "hug"),
                    ("남은 공간 채움", "fill"),
                ],
            );
        }
        toggle(
            ui,
            changes,
            data,
            &["design", "layout", "absolute"],
            "자동 흐름에서 제외",
        );
        toggle(
            ui,
            changes,
            data,
            &["design", "layout", "clip"],
            "부모 영역으로 자르기",
        );
    }
    fn path(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>) {
        if o.kind == "shape" {
            choice(
                ui,
                changes,
                &o.data,
                &["shape"],
                "도형",
                "rectangle",
                &[
                    ("사각형", "rectangle"),
                    ("타원", "ellipse"),
                    ("마름모", "diamond"),
                    ("삼각형", "triangle"),
                    ("직선", "line"),
                ],
            );
        }
        if o.kind != "path" && o.data["design"]["path"].is_null() {
            ui.small("경로 오브젝트를 선택하면 제어점을 편집합니다.");
            return;
        }
        if o.data["design"]["path"]["pathD"].is_null() {
            toggle(
                ui,
                changes,
                &o.data,
                &["design", "path", "closed"],
                "닫힌 경로",
            );
        }
        let path = &o.data["design"]["path"];
        if path["pathD"].is_string() {
            self.text(
                ui,
                changes,
                o,
                &["design", "path", "pathD"],
                "SVG 경로 원문",
            );
            self.path_segments(ui, o, changes, path["pathD"].as_str().unwrap());
        }
        for (id, _) in ordered(&path["points"]) {
            egui::CollapsingHeader::new(format!("점 {id}"))
                .id_salt(&id)
                .show(ui, |ui| {
                    for (key, label) in [
                        ("order", "순서"),
                        ("x", "X"),
                        ("y", "Y"),
                        ("inX", "들어오는 손잡이 X"),
                        ("inY", "들어오는 손잡이 Y"),
                        ("outX", "나가는 손잡이 X"),
                        ("outY", "나가는 손잡이 Y"),
                    ] {
                        field(
                            ui,
                            changes,
                            &o.data,
                            &["design", "path", "points", &id, key],
                            label,
                            0.,
                            (-10_000_000., 10_000_000.),
                        );
                    }
                    if ui.button("점 제거").clicked() {
                        changes.push(Change::remove(&["design", "path", "points", &id]));
                    }
                });
        }
        if path["pathD"].is_null() && ui.button("점 추가").clicked() {
            let id = uuid::Uuid::new_v4().to_string();
            changes.push(Change::set(&["design","path","points",&id],json!({"id":id,"order":path["points"].as_object().map(|v|v.len()).unwrap_or(0),"x":o.width/2.,"y":o.height/2.})));
        }
        if let Err(error) = wa_canvas::path_to_svg(&o.data) {
            ui.colored_label(Color32::RED, error.to_string());
        }
    }
    fn path_segments(&mut self, ui: &mut Ui, o: &Object, changes: &mut Vec<Change>, source: &str) {
        use wa_canvas::SvgSegment;
        ui.small("절대 좌표 세그먼트 편집 · H/V/S/T는 확장하고 Arc는 cubic Bézier로 정규화합니다. 첫 구조 변경 전 원문을 originalPathD에 보존합니다.");
        let Ok(mut segments) = wa_canvas::parse_path_segments(source) else {
            ui.small("현재 경로는 구조 편집 한도를 넘거나 유효하지 않습니다. 위 원문을 보존해 수정하세요.");
            return;
        };
        let page = self.path_pages.entry(o.id.clone()).or_default();
        *page = (*page).min(segments.len().saturating_sub(1) / 32);
        ui.horizontal(|ui| {
            if ui
                .add_enabled(*page > 0, egui::Button::new("이전 32개"))
                .clicked()
            {
                *page -= 1;
            }
            ui.label(format!(
                "{}–{} / {}",
                *page * 32 + 1,
                ((*page + 1) * 32).min(segments.len()),
                segments.len()
            ));
            if ui
                .add_enabled(
                    (*page + 1) * 32 < segments.len(),
                    egui::Button::new("다음 32개"),
                )
                .clicked()
            {
                *page += 1;
            }
        });
        let mut changed = false;
        let mut remove = None;
        fn point(ui: &mut Ui, label: &str, x: &mut f64, y: &mut f64) -> bool {
            let mut changed = false;
            ui.horizontal(|ui| {
                ui.label(label);
                changed |= ui
                    .add(
                        DragValue::new(x)
                            .speed(0.5)
                            .range(-10_000_000.0..=10_000_000.0)
                            .prefix("X "),
                    )
                    .changed();
                changed |= ui
                    .add(
                        DragValue::new(y)
                            .speed(0.5)
                            .range(-10_000_000.0..=10_000_000.0)
                            .prefix("Y "),
                    )
                    .changed();
            });
            changed
        }
        for (index, segment) in segments.iter_mut().enumerate().skip(*page * 32).take(32) {
            let kind = match segment {
                SvgSegment::MoveTo { .. } => "M 이동",
                SvgSegment::LineTo { .. } => "L 직선",
                SvgSegment::CurveTo { .. } => "C cubic",
                SvgSegment::Quadratic { .. } => "Q quadratic",
                SvgSegment::ClosePath => "Z 닫기",
            };
            egui::CollapsingHeader::new(format!("{} · {kind}", index + 1))
                .id_salt((&o.id, "svg-segment", index))
                .show(ui, |ui| {
                    match segment {
                        SvgSegment::MoveTo { x, y } | SvgSegment::LineTo { x, y } => {
                            changed |= point(ui, "끝점", x, y)
                        }
                        SvgSegment::CurveTo {
                            x1,
                            y1,
                            x2,
                            y2,
                            x,
                            y,
                        } => {
                            changed |= point(ui, "제어점 1", x1, y1);
                            changed |= point(ui, "제어점 2", x2, y2);
                            changed |= point(ui, "끝점", x, y);
                        }
                        SvgSegment::Quadratic { x1, y1, x, y } => {
                            changed |= point(ui, "제어점", x1, y1);
                            changed |= point(ui, "끝점", x, y);
                        }
                        SvgSegment::ClosePath => {
                            ui.label("현재 contour의 시작점으로 닫습니다.");
                        }
                    }
                    if ui
                        .add_enabled(index > 0, egui::Button::new("세그먼트 제거"))
                        .clicked()
                    {
                        remove = Some(index);
                    }
                    if index > 0 {
                        let end = segment
                            .endpoint()
                            .unwrap_or(wa_canvas::Point { x: 0., y: 0. });
                        ui.horizontal(|ui| {
                            if ui.button("직선으로").clicked() {
                                *segment = SvgSegment::LineTo { x: end.x, y: end.y };
                                changed = true;
                            }
                            if ui.button("Cubic으로").clicked() {
                                *segment = SvgSegment::CurveTo {
                                    x1: end.x - 16.,
                                    y1: end.y,
                                    x2: end.x - 8.,
                                    y2: end.y,
                                    x: end.x,
                                    y: end.y,
                                };
                                changed = true;
                            }
                        });
                    }
                });
        }
        if let Some(index) = remove {
            segments.remove(index);
            changed = true;
        }
        ui.horizontal_wrapped(|ui| {
            let end = segments
                .iter()
                .rev()
                .find_map(SvgSegment::endpoint)
                .unwrap_or(wa_canvas::Point { x: 0., y: 0. });
            for (kind, label) in [
                ("L", "직선 추가"),
                ("C", "Cubic 추가"),
                ("Q", "Quadratic 추가"),
                ("M", "새 contour"),
                ("Z", "contour 닫기"),
            ] {
                if ui
                    .add_enabled(segments.len() < 4096, egui::Button::new(label))
                    .clicked()
                {
                    segments.push(match kind {
                        "L" => SvgSegment::LineTo {
                            x: end.x + 16.,
                            y: end.y,
                        },
                        "C" => SvgSegment::CurveTo {
                            x1: end.x + 8.,
                            y1: end.y - 8.,
                            x2: end.x + 16.,
                            y2: end.y - 8.,
                            x: end.x + 24.,
                            y: end.y,
                        },
                        "Q" => SvgSegment::Quadratic {
                            x1: end.x + 8.,
                            y1: end.y - 8.,
                            x: end.x + 16.,
                            y: end.y,
                        },
                        "M" => SvgSegment::MoveTo {
                            x: end.x + 16.,
                            y: end.y + 16.,
                        },
                        _ => SvgSegment::ClosePath,
                    });
                    changed = true;
                }
            }
        });
        if changed {
            match wa_canvas::path_segments_svg(&segments) {
                Ok(path) => {
                    if o.data["design"]["path"]["originalPathD"].is_null() {
                        changes.push(Change::set(
                            &["design", "path", "originalPathD"],
                            json!(source),
                        ));
                    }
                    changes.push(Change::set(&["design", "path", "pathD"], json!(path)));
                }
                Err(error) => self.notice = error.to_string(),
            }
        }
    }
    fn components(
        &mut self,
        ui: &mut Ui,
        session: &DocumentSession,
        o: &Object,
        changes: &mut Vec<Change>,
        ops: &mut Vec<Operation>,
    ) {
        if o.kind == "component" {
            if ui.button("연결된 인스턴스 만들기").clicked() {
                let mut instance = make_object(
                    "instance",
                    &format!("{} 인스턴스", o.title),
                    o.x + o.width + 40.,
                    o.y,
                    o.z + 1.,
                    json!({"instance":{"sourceId":o.id,"overrides":{}}}),
                );
                instance.width = o.width;
                instance.height = o.height;
                self.next_selection = Some(instance.id.clone());
                ops.push(Operation::Create { object: instance });
            }
            if ui.button("콘텐츠 슬롯 추가").clicked() {
                let mut slot = make_object(
                    "slot",
                    "콘텐츠 슬롯",
                    o.x + 16.,
                    o.y + 16.,
                    o.z + 1.,
                    json!({"design":{"slot":{"name":"content"}}}),
                );
                slot.parent_id = Some(o.id.clone());
                slot.width = (o.width - 32.).max(1.);
                slot.height = (o.height - 32.).max(1.);
                ops.push(Operation::Create { object: slot });
            }
        } else if o.kind == "instance" {
            if ui.button("연결 해제 · 독립 오브젝트로 전환").clicked() {
                match wa_canvas::detach_instance(&session.status().objects, &o.id) {
                    Ok(batch) => {
                        ops.extend(batch);
                        self.notice.clear();
                    }
                    Err(error) => self.notice = error.to_string(),
                }
            }
            self.text(
                ui,
                changes,
                o,
                &["instance", "sourceId"],
                "원본 컴포넌트 ID",
            );
            let source = o.data["instance"]["sourceId"]
                .as_str()
                .and_then(|id| session.status().objects.iter().find(|value| value.id == id));
            if let Some(source) = source {
                ui.label(format!("연결된 원본: {}", source.title));
                if ui.button("원본 선택").clicked() {
                    self.next_selection = Some(source.id.clone());
                }
            } else {
                ui.colored_label(Color32::RED, "원본 컴포넌트가 없습니다. 원문을 보존합니다.");
            }
            for (path, fields) in o.data["instance"]["overrides"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.iter())
            {
                ui.collapsing(format!("override: {path}"), |ui| {
                    for (field, value) in fields.as_object().into_iter().flat_map(|v| v.iter()) {
                        ui.horizontal(|ui| {
                            ui.label(format!("{field}: {value}"));
                            if ui.small_button("해제").clicked() {
                                changes.push(Change::remove(&[
                                    "instance",
                                    "overrides",
                                    path,
                                    field,
                                ]));
                            }
                        });
                    }
                });
            }
            for (key, value) in o.data["instance"]["overrideFields"]
                .as_object()
                .into_iter()
                .flat_map(|fields| fields.iter())
            {
                ui.horizontal_wrapped(|ui| {
                    ui.label(format!("{key}: {value}"));
                    if ui.small_button("override 해제").clicked() {
                        changes.push(Change::remove(&["instance", "overrideFields", key]));
                    }
                });
            }
            if let Ok(roots) = wa_canvas::compute_layout(&session.status().objects) {
                fn visit(
                    nodes: &[wa_canvas::ResolvedObject],
                    instance: &str,
                    out: &mut Vec<(String, Object)>,
                ) {
                    for node in nodes {
                        if node.object.id == instance
                            || node.object.id.starts_with(&format!("{instance}/"))
                        {
                            out.push((
                                if node.object.id == instance {
                                    "$root".into()
                                } else {
                                    node.object
                                        .id
                                        .trim_start_matches(&format!("{instance}/"))
                                        .to_owned()
                                },
                                node.object.clone(),
                            ));
                        }
                        visit(&node.children, instance, out);
                    }
                }
                let mut targets = Vec::new();
                visit(&roots, &o.id, &mut targets);
                let path = self
                    .instance_targets
                    .entry(o.id.clone())
                    .or_insert_with(|| "$root".into());
                if !targets.iter().any(|(key, _)| key == path) {
                    *path = "$root".into();
                }
                let combo = ComboBox::from_id_salt(("instance-target", &o.id))
                    .selected_text(format!("편집 대상: {path}"))
                    .show_ui(ui, |ui| {
                        for (key, target) in &targets {
                            ui.selectable_value(
                                path,
                                key.clone(),
                                format!("{} · {key}", target.title),
                            );
                        }
                    });
                combo_info(ui, &combo.response, "인스턴스 편집 대상", path);
                let path = path.clone();
                if let Some((_, target)) = targets.iter().find(|(key, _)| key == &path) {
                    let mut target = target.clone();
                    target.data["__overrideText"] = json!(target.text);
                    target.data["__overrideWidth"] = json!(target.width);
                    target.data["__overrideHeight"] = json!(target.height);
                    let mut local = Vec::new();
                    ui.push_id(("override-controls", &o.id, &path), |ui| {
                        self.text(
                            ui,
                            &mut local,
                            &target,
                            &["__overrideText"],
                            "이 인스턴스의 문구",
                        );
                        field(
                            ui,
                            &mut local,
                            &target.data,
                            &["__overrideWidth"],
                            "너비",
                            target.width,
                            (1., 100_000.),
                        );
                        field(
                            ui,
                            &mut local,
                            &target.data,
                            &["__overrideHeight"],
                            "높이",
                            target.height,
                            (1., 100_000.),
                        );
                        ui.collapsing("이 대상의 채우기", |ui| {
                            self.paints(ui, &target, &mut local)
                        });
                        ui.collapsing("이 대상의 효과", |ui| {
                            self.effects(ui, &target, &mut local)
                        });
                        ui.collapsing("이 대상의 서체", |ui| {
                            self.typography(ui, &target, &mut local)
                        });
                        ui.collapsing("이 대상의 레이아웃", |ui| {
                            self.layout(ui, &target, &mut local)
                        });
                    });
                    for change in local {
                        let field = match change.path.first().map(String::as_str) {
                            Some("__overrideText") => "text".into(),
                            Some("__overrideWidth") => "width".into(),
                            Some("__overrideHeight") => "height".into(),
                            _ => format!("data.{}", change.path.join(".")),
                        };
                        match wa_canvas::instance_override_key(&path, &field) {
                            Ok(key) => changes.push(Change {
                                path: vec!["instance".into(), "overrideFields".into(), key],
                                value: change.value,
                            }),
                            Err(error) => self.notice = error.to_string(),
                        }
                    }
                    ui.small("제거 버튼은 이 인스턴스의 해당 속성 override를 해제합니다. 원본 정의는 유지됩니다.");
                }
                for (path, slot) in targets.into_iter().filter(|(_, target)| {
                    target.kind == "slot" || target.data["design"]["slot"].is_object()
                }) {
                    let name = slot.data["design"]["slot"]["name"]
                        .as_str()
                        .unwrap_or(&slot.title);
                    if ui.button(format!("{name} 슬롯에 텍스트 추가")).clicked() {
                        let mut child = make_object(
                            "text",
                            &format!("{name} 콘텐츠"),
                            o.x + 8.,
                            o.y + 8.,
                            o.z + 1.,
                            json!({"slotPath":path}),
                        );
                        child.parent_id = Some(o.id.clone());
                        child.text = "슬롯 콘텐츠".into();
                        ops.push(Operation::Create { object: child });
                    }
                }
            }
            ui.small("원본과 다른 필드는 instance override에 보존합니다.");
        } else if ui.button("선택 오브젝트를 컴포넌트로 만들기").clicked() {
            let mut component = o.clone();
            component.kind = "component".into();
            if let Some(value) = component.data.get("component") {
                if !value.is_object()
                    || value.get("namespace").is_some()
                    || value
                        .get("reusable")
                        .is_some_and(|value| !value.is_boolean())
                {
                    self.notice =
                        "기존 component 원문 형식이 달라 보존했습니다. 자동으로 덮어쓸 수 없습니다"
                            .into();
                    return;
                }
            } else {
                component.data["component"] = json!({});
            }
            component.data["component"]["reusable"] = json!(true);
            match wa_core::builtin_conversion(o, &component) {
                Ok(conversion) => ops.extend(conversion),
                Err(error) => self.notice = error.to_string(),
            }
        }
        if o.kind == "slot" || o.data["design"]["slot"].is_object() {
            self.text(ui, changes, o, &["design", "slot", "name"], "슬롯 이름");
        }
    }
    fn variables(
        &mut self,
        ui: &mut Ui,
        session: &DocumentSession,
        o: &Object,
        changes: &mut Vec<Change>,
        ops: &mut Vec<Operation>,
    ) {
        if o.kind == "variable" {
            self.text(ui, changes, o, &["variable", "name"], "변수 이름");
            let before = changes.len();
            choice(
                ui,
                changes,
                &o.data,
                &["variable", "type"],
                "타입",
                "string",
                &[
                    ("색상", "color"),
                    ("숫자", "number"),
                    ("문자", "string"),
                    ("논리", "boolean"),
                ],
            );
            if before != changes.len() {
                let kind = changes
                    .last()
                    .and_then(|change| change.value.as_ref())
                    .and_then(Value::as_str)
                    .unwrap_or("string")
                    .to_owned();
                let value = match kind.as_str() {
                    "number" => json!(0),
                    "boolean" => json!(false),
                    "color" => json!("#2559d6"),
                    _ => json!(""),
                };
                changes.push(Change::set(&["variable", "value"], value.clone()));
                for (id, _) in ordered(&o.data["variable"]["values"]) {
                    changes.push(Change::set(
                        &["variable", "values", &id, "value"],
                        value.clone(),
                    ));
                }
                self.notice = "변수 타입을 바꿔 기본값·조건값을 초기화했습니다. 기존 바인딩의 타입도 확인하세요.".into();
            }
            match o.data["variable"]["type"].as_str().unwrap_or("string") {
                "color" => color(
                    ui,
                    changes,
                    &o.data,
                    &["variable", "value"],
                    "기본값",
                    "#2559d6",
                ),
                "number" => field(
                    ui,
                    changes,
                    &o.data,
                    &["variable", "value"],
                    "기본값",
                    0.,
                    (-10_000_000., 10_000_000.),
                ),
                "boolean" => toggle(ui, changes, &o.data, &["variable", "value"], "기본값"),
                _ => self.text(ui, changes, o, &["variable", "value"], "기본값"),
            };
            self.text(
                ui,
                changes,
                o,
                &["variable", "value", "alias"],
                "별칭 변수 ID",
            );
            let mut themes: Vec<_> = session
                .status()
                .objects
                .iter()
                .filter(|object| {
                    object.kind == "theme"
                        && object.data["hidden"] != true
                        && object.data["libraryMember"]["namespace"]
                            != "workanything.library-member.v1"
                })
                .collect();
            themes.sort_by(|a, b| a.id.cmp(&b.id));
            let mut axes = serde_json::Map::new();
            let mut selected = json!({"mode":"light"});
            for theme in themes {
                if let Some(values) = theme.data["theme"]["axes"].as_object() {
                    axes.extend(values.clone());
                }
                if let Some(values) = theme.data["theme"]["selected"].as_object() {
                    selected.as_object_mut().unwrap().extend(values.clone());
                }
            }
            for (id, condition) in ordered(&o.data["variable"]["values"]) {
                egui::CollapsingHeader::new(format!("조건값 · {}", condition["when"]))
                    .id_salt((&o.id, &id))
                    .show(ui, |ui| {
                        field(
                            ui,
                            changes,
                            &o.data,
                            &["variable", "values", &id, "order"],
                            "우선순위",
                            0.,
                            (-10000., 10000.),
                        );
                        for (axis, value) in condition["when"]
                            .as_object()
                            .into_iter()
                            .flat_map(|map| map.iter())
                        {
                            let options: Vec<_> = axes
                                .get(axis)
                                .and_then(Value::as_array)
                                .into_iter()
                                .flatten()
                                .filter_map(Value::as_str)
                                .map(|value| (value, value))
                                .collect();
                            if !options.is_empty() {
                                choice(
                                    ui,
                                    changes,
                                    &o.data,
                                    &["variable", "values", &id, "when", axis],
                                    axis,
                                    value.as_str().unwrap_or(""),
                                    &options,
                                );
                            } else {
                                self.text(
                                    ui,
                                    changes,
                                    o,
                                    &["variable", "values", &id, "when", axis],
                                    axis,
                                );
                            }
                            if ui.small_button(format!("{axis} 조건 제거")).clicked() {
                                changes.push(Change::remove(&[
                                    "variable", "values", &id, "when", axis,
                                ]));
                            }
                        }
                        ui.horizontal(|ui| {
                            ui.label("축 / 값");
                            ui.text_edit_singleline(&mut self.condition_axis);
                            ui.text_edit_singleline(&mut self.condition_value);
                            if ui.small_button("조건 추가").clicked() {
                                let axis = self.condition_axis.trim();
                                if valid_theme_name(axis) && !self.condition_value.trim().is_empty()
                                {
                                    changes.push(Change::set(
                                        &["variable", "values", &id, "when", axis],
                                        json!(self.condition_value.trim()),
                                    ));
                                }
                            }
                        });
                        match o.data["variable"]["type"].as_str().unwrap_or("string") {
                            "number" => field(
                                ui,
                                changes,
                                &o.data,
                                &["variable", "values", &id, "value"],
                                "값",
                                0.,
                                (-10_000_000., 10_000_000.),
                            ),
                            "boolean" => toggle(
                                ui,
                                changes,
                                &o.data,
                                &["variable", "values", &id, "value"],
                                "값",
                            ),
                            "color" => color(
                                ui,
                                changes,
                                &o.data,
                                &["variable", "values", &id, "value"],
                                "값",
                                "#2559d6",
                            ),
                            _ => self.text(
                                ui,
                                changes,
                                o,
                                &["variable", "values", &id, "value"],
                                "값",
                            ),
                        }
                        self.text(
                            ui,
                            changes,
                            o,
                            &["variable", "values", &id, "value", "alias"],
                            "별칭 변수 ID",
                        );
                        if ui.button("이 조건값 제거").clicked() {
                            changes.push(Change::remove(&["variable", "values", &id]));
                        }
                    });
            }
            if ui.button("현재 문서 테마의 조건값 추가").clicked() {
                let id = uuid::Uuid::new_v4().to_string();
                changes.push(Change::set(&["variable","values",&id],json!({"id":id,"order":o.data["variable"]["values"].as_object().map(|values|values.len()).unwrap_or(0),"when":selected,"value":o.data["variable"]["value"]})));
            }
        }
        let variables: Vec<_> = session
            .status()
            .objects
            .iter()
            .filter(|object| object.kind == "variable")
            .collect();
        ui.horizontal(|ui| {
            ui.label("새 변수 이름");
            ui.text_edit_singleline(&mut self.new_name);
            if ui.button("숫자 변수 추가").clicked() && !self.new_name.trim().is_empty() {
                let variable = make_object(
                    "variable",
                    &self.new_name,
                    o.x,
                    o.y,
                    0.,
                    json!({"variable":{"name":self.new_name.trim(),"type":"number","value":0}}),
                );
                self.next_selection = Some(variable.id.clone());
                ops.push(Operation::Create { object: variable });
                self.new_name.clear();
            }
        });
        for variable in &variables {
            if ui
                .selectable_label(
                    o.id == variable.id,
                    format!(
                        "{} · {}",
                        variable.data["variable"]["name"]
                            .as_str()
                            .unwrap_or(&variable.title),
                        variable.data["variable"]["type"]
                            .as_str()
                            .unwrap_or("string")
                    ),
                )
                .clicked()
            {
                self.next_selection = Some(variable.id.clone());
            }
        }
        if self.binding_field.is_empty() {
            self.binding_field = "design.opacity".into();
        }
        ui.horizontal(|ui| {
            ui.label("속성 경로");
            ui.text_edit_singleline(&mut self.binding_field);
        });
        let combo = ComboBox::from_id_salt("binding-variable")
            .selected_text(if self.binding_variable.is_empty() {
                "연결할 변수"
            } else {
                &self.binding_variable
            })
            .show_ui(ui, |ui| {
                for variable in &variables {
                    ui.selectable_value(
                        &mut self.binding_variable,
                        variable.id.clone(),
                        &variable.title,
                    );
                }
            });
        combo_info(
            ui,
            &combo.response,
            "연결할 변수",
            variables
                .iter()
                .find(|variable| variable.id == self.binding_variable)
                .map(|variable| variable.title.as_str())
                .unwrap_or("선택 안 함"),
        );
        if ui.button("속성에 변수 연결").clicked() && !self.binding_variable.is_empty() {
            changes.push(Change::set(
                &[
                    "design",
                    "bindings",
                    &self.binding_field.replace('.', "%2E"),
                ],
                json!(self.binding_variable),
            ));
        }
        for (path, id) in o.data["design"]["bindings"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.iter())
        {
            ui.horizontal(|ui| {
                ui.label(format!("{} → {}", path.replace("%2E", "."), id));
                if ui.small_button("연결 해제").clicked() {
                    changes.push(Change::remove(&["design", "bindings", path]));
                }
            });
        }
        if o.kind == "theme" {
            ui.label("테마 축");
            for (axis, values) in o.data["theme"]["axes"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.iter())
            {
                let options: Vec<_> = values
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|value| (value, value))
                    .collect();
                choice(
                    ui,
                    changes,
                    &o.data,
                    &["theme", "selected", axis],
                    axis,
                    options.first().map(|(_, v)| *v).unwrap_or(""),
                    &options,
                );
            }
            if ui.button("밝은/어두운 축 추가").clicked() {
                changes.push(Change::set(
                    &["theme", "axes", "mode"],
                    json!(["light", "dark"]),
                ));
                changes.push(Change::set(&["theme", "selected", "mode"], json!("light")));
            }
            ui.horizontal(|ui| {
                ui.label("새 축");
                ui.text_edit_singleline(&mut self.theme_axis);
            });
            ui.horizontal(|ui| {
                ui.label("값 (쉼표 구분)");
                ui.text_edit_singleline(&mut self.theme_values);
            });
            if ui.button("테마 축 추가 · 갱신").clicked() {
                let axis = self.theme_axis.trim();
                let mut values: Vec<_> = self
                    .theme_values
                    .split(',')
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .collect();
                let mut unique = std::collections::HashSet::new();
                values.retain(|value| unique.insert(*value));
                if valid_theme_name(axis)
                    && !values.is_empty()
                    && values.len() <= 16
                    && values.iter().all(|value| value.len() <= 128)
                {
                    changes.push(Change::set(&["theme", "axes", axis], json!(values)));
                    let previous = o.data["theme"]["selected"][axis].as_str();
                    if previous.is_none_or(|value| !values.contains(&value)) {
                        changes.push(Change::set(&["theme", "selected", axis], json!(values[0])));
                    }
                    self.notice.clear();
                } else {
                    self.notice = "축 이름은1~64자, 값은1~16개의고유문자열이어야합니다".into();
                }
            }
        } else if ui.button("문서 테마 만들기").clicked() {
            let theme = make_object(
                "theme",
                "문서 테마",
                0.,
                0.,
                0.,
                json!({"theme":{"axes":{"mode":["light","dark"]},"selected":{"mode":"light"}}}),
            );
            self.next_selection = Some(theme.id.clone());
            ops.push(Operation::Create { object: theme });
        }
    }
    fn program(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        o: &Object,
        changes: &mut Vec<Change>,
    ) {
        if o.kind == "script" {
            ui.small("격리된 Rust/QuickJS가 파일·네트워크·기기 권한 없이 가시적 문서 데이터만 생성합니다. 결과를 공유 오브젝트로 확정하는 것은 별도 명령입니다.");
            if let Some(request) = self.script_cas.clone() {
                if let Some(result) = session.command_result(&request) {
                    if result["ok"] == true {
                        self.notice =
                            "독립 오브젝트로 확정했습니다. Script 원문은 archive에 보존합니다"
                                .into();
                    } else {
                        self.notice = result["message"].as_str().unwrap_or("확정 실패").into();
                    }
                    self.script_cas = None;
                }
            }
            if let Some(state) = self.scripts.get_mut(&o.id) {
                if state.rx.is_some() || !state.done {
                    ui.spinner();
                    ui.label("입력으로부터 생성 중");
                }
                if !state.error.is_empty() {
                    ui.colored_label(Color32::RED, &state.error);
                }
                ui.label(format!(
                    "생성 결과: {}개 · 개인 파생 미리보기",
                    state.nodes.len()
                ));
                if ui.button("다시 계산").clicked() {
                    state.cancel.store(true, Ordering::Relaxed);
                    state.cancel = Arc::new(AtomicBool::new(false));
                    state.rx = None;
                    state.done = false;
                    state.error.clear();
                    state.since = Instant::now() - Duration::from_millis(150);
                }
                if state.rx.is_some() && ui.button("생성 취소").clicked() {
                    state.cancel.store(true, Ordering::Relaxed);
                    state.done = true;
                    state.error = "생성을 취소했습니다".into();
                }
                let ready = state.done
                    && state.error.is_empty()
                    && state.key == script_key(o)
                    && session.status().pending == 0
                    && self.script_cas.is_none();
                if ui
                    .add_enabled(ready, egui::Button::new("독립 오브젝트로 확정 · 원문 보존"))
                    .clicked()
                {
                    let nodes: Vec<_> = state
                        .nodes
                        .iter()
                        .map(|node| {
                            let mut node = node.clone();
                            node.x += o.x - state.root.x;
                            node.y += o.y - state.root.y;
                            node
                        })
                        .collect();
                    match wa_canvas::flatten_script(o, &nodes).and_then(|operations| {
                        session
                            .execute_at_revision(operations, session.status().revision.clone())
                            .map_err(|e| wa_canvas::Error::Invalid(e.to_string()))
                    }) {
                        Ok(request) => self.script_cas = Some(request),
                        Err(error) => self.notice = error.to_string(),
                    }
                }
            } else {
                ui.small("캔버스의 가시적 Script 미리보기 준비를 기다립니다.");
            }
            for (id, input) in ordered(&o.data["script"]["inputs"]) {
                ui.collapsing(input["label"].as_str().unwrap_or(&id), |ui| {
                    self.text(ui, changes, o, &["script", "inputs", &id, "label"], "이름");
                    match input["type"].as_str().unwrap_or("string") {
                        "number" => field(
                            ui,
                            changes,
                            &o.data,
                            &["script", "values", &id],
                            "입력값",
                            number(&input["default"], 0.),
                            (-1_000_000., 1_000_000.),
                        ),
                        "boolean" => {
                            toggle(ui, changes, &o.data, &["script", "values", &id], "입력값")
                        }
                        "color" => color(
                            ui,
                            changes,
                            &o.data,
                            &["script", "values", &id],
                            "입력값",
                            "#2559d6",
                        ),
                        _ => self.text(ui, changes, o, &["script", "values", &id], "입력값"),
                    };
                });
            }
            if ui.button("숫자 입력 추가").clicked() {
                let id = format!("input_{}", uuid::Uuid::new_v4().simple());
                changes.push(Change::set(
                    &["script", "namespace"],
                    json!("workanything.script.v1"),
                ));
                changes.push(Change::set(
                    &["script", "inputs", &id],
                    json!({"id":id,"label":"숫자 입력","type":"number","default":0,"order":0}),
                ));
                changes.push(Change::set(&["script", "values", &id], json!(0)));
            }
        } else {
            ui.small("GLSL 원문은 위 공동 편집기에서 편집합니다. Shader 패널에서 미리보기·시간 정지·스냅샷·내보내기를 사용하세요.");
            for (id, uniform) in ordered(&o.data["shader"]["uniforms"]) {
                ui.collapsing(uniform["name"].as_str().unwrap_or(&id), |ui| {
                    self.text(
                        ui,
                        changes,
                        o,
                        &["shader", "uniforms", &id, "name"],
                        "uniform 이름",
                    );
                    match uniform["type"].as_str().unwrap_or("number") {
                        "color" => color(
                            ui,
                            changes,
                            &o.data,
                            &["shader", "uniforms", &id, "value"],
                            "값",
                            "#2559d6",
                        ),
                        "boolean" => toggle(
                            ui,
                            changes,
                            &o.data,
                            &["shader", "uniforms", &id, "value"],
                            "값",
                        ),
                        _ => field(
                            ui,
                            changes,
                            &o.data,
                            &["shader", "uniforms", &id, "value"],
                            "값",
                            0.,
                            (-1_000_000., 1_000_000.),
                        ),
                    };
                    self.text(
                        ui,
                        changes,
                        o,
                        &["shader", "uniforms", &id, "variableId"],
                        "변수 ID",
                    );
                });
            }
            if ui.button("숫자 uniform 추가").clicked() {
                let id = uuid::Uuid::new_v4().to_string();
                let names: std::collections::HashSet<_> = o.data["shader"]["uniforms"]
                    .as_object()
                    .into_iter()
                    .flat_map(|values| values.values())
                    .filter_map(|value| value["name"].as_str())
                    .collect();
                let name = (1..=1000)
                    .map(|index| format!("value{index}"))
                    .find(|name| !names.contains(name.as_str()))
                    .unwrap_or_else(|| format!("value{}", uuid::Uuid::new_v4().simple()));
                changes.push(Change::set(
                    &["shader", "namespace"],
                    json!("workanything.shader.v1"),
                ));
                changes.push(Change::set(
                    &["shader", "uniforms", &id],
                    json!({"id":id,"name":name,"type":"number","value":0}),
                ));
            }
        }
    }
}
impl Drop for DesignPanel {
    fn drop(&mut self) {
        self.cancel_scripts();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn design_combo_accesskit_frame_names_the_field_and_current_value() {
        let context = egui::Context::default();
        context.enable_accesskit();
        let data = json!({"design":{"layout":{"direction":"horizontal"}}});
        let original = data.clone();
        let mut changes = Vec::new();
        let output = context.run(Default::default(), |context| {
            egui::CentralPanel::default().show(context, |ui| {
                choice(
                    ui,
                    &mut changes,
                    &data,
                    &["design", "layout", "direction"],
                    "흐름",
                    "none",
                    &[("자유 배치", "none"), ("가로", "horizontal")],
                );
            });
        });
        let update = output.platform_output.accesskit_update.unwrap();
        let node = update
            .nodes
            .iter()
            .map(|(_, node)| node)
            .find(|node| node.label() == Some("흐름: 가로"))
            .expect("closed native combo must expose a useful accessible name");
        assert_eq!(node.value(), Some("가로"));
        assert!(changes.is_empty());
        assert_eq!(data, original);
    }
    #[test]
    fn clearing_fonts_is_a_noop_until_document_fonts_were_installed_and_restores_once_after_close()
    {
        let ctx = egui::Context::default();
        let mut panel = DesignPanel::default();
        for _ in 0..100 {
            panel.clear_fonts(&ctx);
        }
        assert!(
            panel.font_base.is_none(),
            "로그인전매프레임OS폰트파일을읽거나큰폰트정의를비교하지않습니다"
        );
        assert_eq!(panel.font_generation, 0);
        let base = egui::FontDefinitions::default();
        let mut document = base.clone();
        document.families.insert(
            egui::FontFamily::Name("private-document-font".into()),
            base.families[&egui::FontFamily::Proportional].clone(),
        );
        ctx.set_fonts(document);
        let _ = ctx.run(Default::default(), |_| {});
        panel.font_base = Some(base);
        panel.document_fonts_installed = true;
        panel.applied_font_signature = vec![1];
        panel.close();
        assert!(
            panel.document_fonts_installed,
            "close는ctx복구의필요상태만다음clear까지유지합니다"
        );
        panel.clear_fonts(&ctx);
        let _ = ctx.run(Default::default(), |_| {});
        assert!(!ctx.fonts(|fonts| fonts
            .definitions()
            .families
            .contains_key(&egui::FontFamily::Name("private-document-font".into()))));
        assert_eq!(panel.font_generation, 1);
        for _ in 0..100 {
            panel.clear_fonts(&ctx);
        }
        assert_eq!(panel.font_generation, 1);
        assert!(panel.native_fonts.is_empty() && panel.font_assets.is_empty());
    }
    #[test]
    fn property_changes_preserve_sibling_namespaces_and_remove_only_requested_leaf() {
        let mut value = json!({"design":{"fills":{"a":{"color":"red","opacity":1}},"radius":4},"review":{"comments":{"c":{"text":"유지"}}},"plugin":{"opaque":true}});
        set_path(
            &mut value,
            &["design".into(), "fills".into(), "a".into(), "color".into()],
            Some(json!("blue")),
        );
        set_path(&mut value, &["design".into(), "radius".into()], None);
        assert_eq!(value["design"]["fills"]["a"]["opacity"], 1);
        assert_eq!(value["review"]["comments"]["c"]["text"], "유지");
        assert_eq!(value["plugin"]["opaque"], true);
        assert!(value["design"]["radius"].is_null());
    }
    #[test]
    fn mesh_control_defaults_use_existing_shared_grid_contract() {
        let data = mesh(3, 4);
        assert_eq!(data["points"].as_object().unwrap().len(), 12);
        assert!(wa_canvas::mesh_triangles(&data, 2).is_ok());
    }
    #[test]
    fn changing_document_scope_discards_private_property_drafts_without_editing_the_new_document() {
        let profile = tempfile::tempdir().unwrap();
        let api = wa_client::ApiClient::new("http://127.0.0.1:1")
            .unwrap()
            .authenticated(wa_client::Auth {
                token: "test-token".into(),
                user: wa_client::User {
                    id: "user".into(),
                    name: "검증".into(),
                    email: "test@example.invalid".into(),
                    server_admin: false,
                },
            });
        let mut first =
            DocumentSession::open_offline(api.clone(), "first", profile.path()).unwrap();
        let mut second = DocumentSession::open_offline(api, "second", profile.path()).unwrap();
        let ctx = egui::Context::default();
        let mut panel = DesignPanel::default();
        let show = |panel: &mut DesignPanel, session: &mut DocumentSession| {
            let _ = ctx.run(egui::RawInput::default(), |ctx| {
                egui::CentralPanel::default().show(ctx, |ui| {
                    panel.show_document(ui, session, profile.path()).unwrap()
                });
            });
        };
        show(&mut panel, &mut first);
        panel.drafts.insert(
            Id::new("same-object-path"),
            Draft {
                value: "첫 문서의 비공개 입력".into(),
                source: "원문".into(),
            },
        );
        panel.tokens_css = "첫 문서의CSS초안".into();
        panel.font_family = "이전 계정 초안".into();
        let before = second.export_state();
        show(&mut panel, &mut second);
        assert!(panel.drafts.is_empty());
        assert!(panel.tokens_css.is_empty());
        assert!(panel.font_family.is_empty());
        assert_eq!(second.export_state(), before);
    }
    #[test]
    fn a_new_property_draft_uses_its_current_source_even_when_egui_keeps_focus() {
        let ctx = egui::Context::default();
        let mut panel = DesignPanel::default();
        let mut object = make_object(
            "frame",
            "현재문서",
            0.,
            0.,
            0.,
            json!({"design":{"typography":{"family":"현재문서서체"}}}),
        );
        object.id = "same-id".into();
        let mut changes = Vec::new();
        let mut field_id = None;
        let _ = ctx.run(egui::RawInput::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                let path = &["design", "typography", "family"];
                let id = ui.make_persistent_id((&object.id, path));
                field_id = Some(id);
                ui.memory_mut(|memory| memory.request_focus(id));
                panel.text(ui, &mut changes, &object, path, "서체");
            });
        });
        assert_eq!(panel.drafts[&field_id.unwrap()].value, "현재문서서체");
        assert!(changes.is_empty());
    }
}
