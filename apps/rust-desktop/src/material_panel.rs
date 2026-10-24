//! Finite native materials. Private frames and time/pointer inputs never enter CRDT state.
use base64::{engine::general_purpose::STANDARD, Engine};
use egui::{Color32, TextureHandle, Ui};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc,
    },
    time::{Duration, Instant},
};
use wa_client::ApiClient;
use wa_core::{Object, Operation};
use wa_material::{Host, RenderOutput};
pub struct MaterialContext<'a> {
    pub scope: &'a str,
    pub objects: &'a [Object],
    pub api: &'a ApiClient,
    pub project: &'a str,
    pub editable: bool,
}
struct Frame {
    fingerprint: String,
    output: RenderOutput,
    time: f64,
    pointer: [f64; 2],
    input_revision: String,
    private_content: bool,
}
struct SavedFrame {
    url: String,
    fingerprint: String,
    texture: TextureHandle,
    bounds: Option<[f64; 4]>,
    covered_ids: HashSet<String>,
}
enum Event {
    Fallback {
        scope: String,
        id: String,
        url: String,
        fingerprint: String,
        output: Result<RenderOutput, String>,
    },
    Frame {
        scope: String,
        id: String,
        fingerprint: String,
        time: f64,
        pointer: [f64; 2],
        result: Result<RenderOutput, String>,
        input_revision: String,
        private_content: bool,
    },
    Snapshot {
        scope: String,
        id: String,
        fingerprint: String,
        input_revision: String,
        snapshot: Result<Value, String>,
    },
}
pub struct MaterialPanel {
    widgets: Vec<wa_material::WidgetRaster>,
    widget_revision: String,
    script_previews: Vec<Object>,
    script_revision: String,
    external_assets: Arc<Vec<wa_canvas::Asset>>,
    external_revision: u64,
    scope: String,
    host: Arc<Host>,
    cancel: Arc<AtomicBool>,
    tx: Sender<Event>,
    rx: Receiver<Event>,
    textures: HashMap<String, TextureHandle>,
    frames: HashMap<String, Frame>,
    fingerprints: HashMap<String, String>,
    snapshots: HashMap<String, SavedFrame>,
    snapshot_requests: HashSet<String>,
    pending: HashSet<String>,
    errors: HashMap<String, String>,
    last: Instant,
    start: Instant,
    pointer: [f64; 2],
    frozen: bool,
    time: f64,
    enabled: bool,
    cursor: usize,
    uploads: HashSet<String>,
    operations: Vec<Operation>,
}
fn host() -> Arc<Host> {
    Arc::new(Host::new(
        std::env::current_exe()
            .unwrap_or_default()
            .with_file_name(if cfg!(windows) {
                "wa-material-worker.exe"
            } else {
                "wa-material-worker"
            }),
    ))
}
impl Default for MaterialPanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            widgets: Vec::new(),
            widget_revision: String::new(),
            script_previews: Vec::new(),
            script_revision: String::new(),
            external_assets: Arc::default(),
            external_revision: u64::MAX,
            scope: String::new(),
            host: host(),
            cancel: Default::default(),
            tx,
            rx,
            textures: HashMap::new(),
            frames: HashMap::new(),
            fingerprints: HashMap::new(),
            snapshots: HashMap::new(),
            snapshot_requests: HashSet::new(),
            pending: HashSet::new(),
            errors: HashMap::new(),
            last: Instant::now() - Duration::from_secs(1),
            start: Instant::now(),
            pointer: [0.5, 0.5],
            frozen: false,
            time: 0.,
            enabled: true,
            cursor: 0,
            uploads: HashSet::new(),
            operations: vec![],
        }
    }
}
impl Drop for MaterialPanel {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release);
        self.host.shutdown();
    }
}
impl MaterialPanel {
    pub fn set_private_widgets(&mut self, widgets: &[wa_material::WidgetRaster]) {
        let mut entries: Vec<_> = widgets
            .iter()
            .map(|w| format!("{}:{}:{}", w.id, w.source_fingerprint, w.binding_revision))
            .collect();
        entries.sort();
        let revision = format!("{:x}", Sha256::digest(entries.join("\n")));
        if revision != self.widget_revision {
            self.widgets = widgets.to_vec();
            self.widget_revision = revision;
        }
    }
    pub fn set_script_previews(&mut self, previews: &[Object], revision: &str) {
        if revision != self.script_revision {
            self.script_previews = previews.to_vec();
            self.script_revision = revision.into();
        }
    }
    pub fn needs_external_assets(&self, revision: u64) -> bool {
        revision != self.external_revision
    }
    pub fn set_external_assets(&mut self, assets: &[wa_canvas::Asset], revision: u64) {
        if revision != self.external_revision {
            self.external_revision = revision;
            self.external_assets = Arc::new(
                if assets.len() <= 5000
                    && assets.iter().map(|asset| asset.bytes.len()).sum::<usize>()
                        <= 64 * 1024 * 1024
                    && assets
                        .iter()
                        .all(|asset| asset.bytes.len() <= 16 * 1024 * 1024)
                {
                    assets.to_vec()
                } else {
                    vec![]
                },
            );
        }
    }
    fn input_revision(&self) -> String {
        format!(
            "{}:{}:{}",
            self.widget_revision, self.script_revision, self.external_revision
        )
    }
    pub fn reset(&mut self) {
        *self = Self::default();
    }
    pub fn textures(&self) -> &HashMap<String, TextureHandle> {
        &self.textures
    }
    pub fn bounds(&self) -> HashMap<String, [f64; 4]> {
        self.snapshots
            .iter()
            .filter(|(id, _)| !self.frames.contains_key(*id))
            .filter_map(|(id, f)| f.bounds.map(|b| (id.clone(), b)))
            .chain(
                self.frames.iter().filter_map(|(id, frame)| {
                    frame.output.bounds.map(|bounds| (id.clone(), bounds))
                }),
            )
            .collect()
    }
    pub fn covered_ids(&self) -> HashMap<String, HashSet<String>> {
        self.snapshots
            .iter()
            .filter(|(id, _)| !self.frames.contains_key(*id))
            .map(|(id, f)| (id.clone(), f.covered_ids.clone()))
            .chain(
                self.frames
                    .iter()
                    .filter(|(_, f)| f.output.bounds.is_some())
                    .map(|(id, f)| (id.clone(), f.output.covered_ids.iter().cloned().collect())),
            )
            .collect()
    }
    fn receive(&mut self, ctx: &egui::Context, objects: &[Object]) {
        while let Ok(event) = self.rx.try_recv() {
            match event {
                Event::Fallback {
                    scope,
                    id,
                    url,
                    fingerprint,
                    output,
                } => {
                    if scope != self.scope {
                        continue;
                    }
                    if objects.iter().find(|o| o.id == id).is_none_or(|o| {
                        o.data["effectSnapshot"]["url"] != url
                            || wa_material::effect_fingerprint(o, objects).ok().as_deref()
                                != Some(&fingerprint)
                    }) {
                        continue;
                    }
                    if let Ok(output) = output {
                        if let Ok(image) = decode(&output) {
                            let texture = ctx.load_texture(
                                format!("snapshot-{id}"),
                                egui::ColorImage::from_rgba_unmultiplied(
                                    [image.width() as usize, image.height() as usize],
                                    image.as_raw(),
                                ),
                                egui::TextureOptions::LINEAR,
                            );
                            self.snapshots.insert(
                                id.clone(),
                                SavedFrame {
                                    url,
                                    fingerprint,
                                    texture: texture.clone(),
                                    bounds: output.bounds,
                                    covered_ids: output.covered_ids.into_iter().collect(),
                                },
                            );
                            if !self.frames.contains_key(&id) {
                                self.textures.insert(id, texture);
                            }
                        }
                    }
                }
                Event::Frame {
                    scope,
                    id,
                    fingerprint,
                    time,
                    pointer,
                    result,
                    input_revision,
                    private_content,
                } => {
                    if scope != self.scope {
                        continue;
                    }
                    self.pending.remove(&id);
                    if input_revision != self.input_revision() {
                        continue;
                    }
                    let current = objects
                        .iter()
                        .find(|o| o.id == id)
                        .and_then(|o| wa_material::effect_fingerprint(o, objects).ok());
                    if current.as_deref() != Some(&fingerprint) {
                        continue;
                    }
                    match result {
                        Ok(output) => match decode(&output) {
                            Ok(image) => {
                                self.textures.insert(
                                    id.clone(),
                                    ctx.load_texture(
                                        format!("material-{id}"),
                                        egui::ColorImage::from_rgba_unmultiplied(
                                            [image.width() as usize, image.height() as usize],
                                            image.as_raw(),
                                        ),
                                        egui::TextureOptions::LINEAR,
                                    ),
                                );
                                self.frames.insert(
                                    id.clone(),
                                    Frame {
                                        fingerprint,
                                        output,
                                        time,
                                        pointer,
                                        input_revision,
                                        private_content,
                                    },
                                );
                                self.errors.remove(&id);
                            }
                            Err(error) => {
                                self.errors.insert(id, error);
                            }
                        },
                        Err(error) => {
                            self.errors.insert(id, error);
                        }
                    }
                }
                Event::Snapshot {
                    scope,
                    id,
                    fingerprint,
                    input_revision,
                    snapshot,
                } => {
                    if scope != self.scope {
                        continue;
                    }
                    self.uploads.remove(&id);
                    if input_revision != self.input_revision() {
                        continue;
                    }
                    let Some(object) = objects.iter().find(|o| o.id == id) else {
                        continue;
                    };
                    if wa_material::effect_fingerprint(object, objects)
                        .ok()
                        .as_deref()
                        != Some(&fingerprint)
                    {
                        self.errors.insert(id,"캡처 업로드 중 원문이 바뀌었습니다. 새 화면을 검토하고 다시 게시하세요".into());
                        continue;
                    }
                    match snapshot {
                        Ok(snapshot) => {
                            let mut data = object.data.clone();
                            data["effectSnapshot"] = snapshot;
                            self.operations.push(Operation::Patch {
                                id,
                                changes: serde_json::Map::from_iter([("data".into(), data)]),
                            });
                        }
                        Err(error) => {
                            self.errors.insert(id, error);
                        }
                    }
                }
            }
        }
    }
    pub fn update(
        &mut self,
        ctx: &egui::Context,
        scope: &str,
        objects: &[Object],
        api: &ApiClient,
        visible: &HashSet<String>,
    ) {
        if self.scope != scope {
            self.reset();
            self.scope = scope.into();
        }
        self.receive(ctx, objects);
        self.textures.retain(|id, _| visible.contains(id));
        self.frames.retain(|id, _| visible.contains(id));
        self.snapshots.retain(|id, _| visible.contains(id));
        for object in objects
            .iter()
            .filter(|o| visible.contains(&o.id) && has_material(o))
            .take(8)
        {
            if let Some(url) = object.data["effectSnapshot"]["url"]
                .as_str()
                .filter(|url| url.starts_with("/api/assets/"))
            {
                let fingerprint =
                    wa_material::effect_fingerprint(object, objects).unwrap_or_default();
                if let Some(saved) = self.snapshots.get(&object.id) {
                    if saved.url == url
                        && saved.fingerprint == fingerprint
                        && !self.textures.contains_key(&object.id)
                    {
                        self.textures
                            .insert(object.id.clone(), saved.texture.clone());
                    }
                }
                let key = format!("{}|{url}|{fingerprint}", object.id);
                if self.snapshot_requests.insert(key) {
                    let api = api.clone();
                    let url = url.to_owned();
                    let id = object.id.clone();
                    let scope = self.scope.clone();
                    let tx = self.tx.clone();
                    let ctx = ctx.clone();
                    let objects = objects.to_vec();
                    std::thread::spawn(move || {
                        let output = api
                            .bytes(&url, 5 * 1024 * 1024)
                            .map(|(bytes, _)| bytes)
                            .map_err(|e| e.to_string())
                            .and_then(|bytes| {
                                wa_material::render_snapshot(&id, &objects, &bytes)
                                    .map_err(|e| e.to_string())
                            });
                        let _ = tx.send(Event::Fallback {
                            scope,
                            id,
                            url,
                            fingerprint,
                            output,
                        });
                        ctx.request_repaint();
                    });
                }
            }
        }
        if !self.enabled {
            return;
        }
        if !self.frozen {
            self.time = self.start.elapsed().as_secs_f64().min(86400.);
        }
        if self.last.elapsed() < Duration::from_millis(125) || !self.pending.is_empty() {
            return;
        }
        let mut candidates: Vec<_> = objects
            .iter()
            .filter(|o| visible.contains(&o.id) && has_material(o))
            .collect();
        candidates.sort_by(|a, b| a.id.cmp(&b.id));
        candidates.truncate(8);
        if candidates.is_empty() {
            return;
        }
        for step in 0..candidates.len() {
            let index = (self.cursor + step) % candidates.len();
            let object = candidates[index];
            let fingerprint = match wa_material::effect_fingerprint(object, objects) {
                Ok(v) => v,
                Err(error) => {
                    self.errors.insert(object.id.clone(), error.to_string());
                    continue;
                }
            };
            let animated = uses_inputs(object, objects) && !self.frozen;
            let input_revision = self.input_revision();
            let full_key = format!("{fingerprint}:{input_revision}");
            if self.fingerprints.get(&object.id) != Some(&full_key) {
                self.errors.remove(&object.id);
                self.frames.remove(&object.id);
                self.textures.remove(&object.id);
                if let Some(saved) = self
                    .snapshots
                    .get(&object.id)
                    .filter(|f| f.fingerprint == fingerprint)
                {
                    self.textures
                        .insert(object.id.clone(), saved.texture.clone());
                }
                self.fingerprints.insert(object.id.clone(), full_key);
            }
            if self.frames.get(&object.id).is_some_and(|f| {
                f.fingerprint == fingerprint
                    && f.input_revision == input_revision
                    && !animated
                    && (!uses_inputs(object, objects)
                        || (f.time == self.time && f.pointer == self.pointer))
            }) {
                continue;
            }
            if self.errors.contains_key(&object.id) {
                continue;
            }
            if self
                .frames
                .get(&object.id)
                .is_some_and(|f| f.fingerprint != fingerprint || f.input_revision != input_revision)
            {
                self.frames.remove(&object.id);
                self.textures.remove(&object.id);
            }
            let id = object.id.clone();
            self.pending.insert(id.clone());
            self.cursor = index + 1;
            self.last = Instant::now();
            let objects = objects.to_vec();
            let previews = self.script_previews.clone();
            let widgets = self.widgets.clone();
            let external_assets = self.external_assets.clone();
            let private_content = !widgets.is_empty() || !external_assets.is_empty();
            let api = api.clone();
            let scope = self.scope.clone();
            let host = self.host.clone();
            let cancel = self.cancel.clone();
            let tx = self.tx.clone();
            let ctx = ctx.clone();
            let time = self.time;
            let pointer = self.pointer;
            std::thread::spawn(move || {
                let result = render_visual(
                    &id,
                    RenderScene {
                        objects: &objects,
                        previews: &previews,
                        widgets: &widgets,
                        external_assets: &external_assets,
                    },
                    &api,
                    &host,
                    &cancel,
                    time,
                    pointer,
                );
                let _ = tx.send(Event::Frame {
                    scope,
                    id,
                    fingerprint,
                    time,
                    pointer,
                    result,
                    input_revision,
                    private_content,
                });
                ctx.request_repaint();
            });
            break;
        }
        ctx.request_repaint_after(Duration::from_millis(125));
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        object: &Object,
        context: MaterialContext<'_>,
    ) -> Vec<Operation> {
        self.receive(ui.ctx(), context.objects);
        ui.strong("Native Shader · GLSL");
        ui.small("원문은 공통 본문 편집기로 공동 편집합니다. u_resolution·u_time·u_pointer·u_content와 유한한 mainImage 함수 하나를 지원합니다.");
        ui.horizontal_wrapped(|ui| {
            if ui
                .checkbox(&mut self.enabled, "이 기기 GPU 미리보기")
                .changed()
                && !self.enabled
            {
                self.host.shutdown();
                self.host = host();
                self.pending.clear();
            }
            ui.checkbox(&mut self.frozen, "시간 고정");
            if self.frozen {
                ui.add(
                    egui::DragValue::new(&mut self.time)
                        .range(0.0..=86400.0)
                        .speed(0.1),
                );
            }
            if ui.button("효과 다시 시도").clicked() {
                self.errors.remove(&object.id);
                self.frames.remove(&object.id);
                self.last = Instant::now() - Duration::from_secs(1);
            }
        });
        if let Some(texture) = self.textures.get(&object.id) {
            let width = ui.available_width().clamp(40., 440.);
            let response = ui.add(
                egui::Image::new(texture)
                    .fit_to_exact_size(egui::vec2(
                        width,
                        width * texture.size_vec2().y / texture.size_vec2().x,
                    ))
                    .sense(egui::Sense::hover()),
            );
            if let Some(position) = response.hover_pos() {
                self.pointer = [
                    f64::from(
                        ((position.x - response.rect.left()) / response.rect.width()).clamp(0., 1.),
                    ),
                    f64::from(
                        ((position.y - response.rect.top()) / response.rect.height()).clamp(0., 1.),
                    ),
                ];
            }
            if let Some(frame) = self.frames.get(&object.id) {
                ui.small(format!(
                    "{} · {}×{} · {}ms",
                    frame.output.adapter,
                    frame.output.width,
                    frame.output.height,
                    frame.output.elapsed_ms
                ));
            }
        }
        if let Some(error) = self.errors.get(&object.id) {
            ui.colored_label(Color32::from_rgb(180, 35, 24), error);
            ui.small("GPU 작업은 3초 제한으로 별도 Rust 프로세스에서 중지합니다. 원문·공유 문서는 유지됩니다.");
        }
        if self.pending.contains(&object.id) {
            ui.spinner();
        }
        if object.kind == "shader" {
            self.uniforms(ui, object, &context);
            ui.horizontal(|ui| {
                if ui
                    .add_enabled(context.editable, egui::Button::new("기본 시간·포인터 예제"))
                    .clicked()
                {
                    self.operations
                        .extend(replace_text(object, wa_material::DEFAULT_SHADER));
                }
                if ui
                    .add_enabled(context.editable, egui::Button::new("콘텐츠 텍스처 예제"))
                    .clicked()
                {
                    self.operations
                        .extend(replace_text(object, wa_material::CONTENT_SHADER));
                }
            });
        } else {
            self.effects(ui, object, &context);
        }
        let state = object.data["effectSnapshot"]["fingerprint"]
            .as_str()
            .map(|fingerprint| {
                if wa_material::effect_fingerprint(object, context.objects)
                    .ok()
                    .as_deref()
                    == Some(fingerprint)
                {
                    "원문과 일치"
                } else if object.data["effectSnapshot"]["fingerprintVersion"] == 2 {
                    "원문 변경 뒤 오래된 캡처"
                } else {
                    "이전 지문 방식 · 재검증 필요"
                }
            })
            .unwrap_or("공유 캡처 없음");
        ui.label(format!("정적 PNG: {state}"));
        if self
            .frames
            .get(&object.id)
            .is_some_and(|f| f.private_content)
        {
            ui.colored_label(Color32::from_rgb(151,92,20),"이 화면에는 내 기기의 개인 실행 결과나 개인 이미지 원본이 포함됩니다. 아래 PNG 공유는 해당 픽셀을 팀 문서에 게시합니다.");
        }
        if ui
            .add_enabled(
                context.editable
                    && self.frames.contains_key(&object.id)
                    && !self.uploads.contains(&object.id),
                egui::Button::new("검토한 GPU 화면을 정적 PNG로 공유"),
            )
            .clicked()
        {
            if let Some(frame) = self.frames.get(&object.id) {
                let id = object.id.clone();
                let scope = context.scope.to_owned();
                let api = context.api.clone();
                let project = context.project.to_owned();
                let fingerprint = frame.fingerprint.clone();
                let input_revision = self.input_revision();
                let output = frame.output.clone();
                let logical_size = [object.width, object.height];
                let private_content = frame.private_content;
                let time = frame.time;
                let pointer = frame.pointer;
                let tx = self.tx.clone();
                let ctx = ui.ctx().clone();
                self.uploads.insert(id.clone());
                std::thread::spawn(move || {
                    let result = (|| {
                        let local = output.local_snapshot.ok_or_else(|| {
                            "게시할로컬효과PNG가없습니다.새프레임을검토하세요".to_owned()
                        })?;
                        let bytes = STANDARD
                            .decode(&local.png)
                            .map_err(|_| "PNG 형식 오류".to_owned())?;
                        let asset = api
                            .upload_bytes(
                                &project,
                                "reviewed-native-effect.png",
                                "image/png",
                                bytes,
                            )
                            .map_err(|e| e.to_string())?;
                        Ok(
                            json!({"namespace":"workanything.effect-snapshot.v1","fingerprintVersion":2,"rasterSpace":"object-local-v1","url":asset["asset"]["url"],"assetId":asset["asset"]["id"],"observedAt":chrono::Utc::now().to_rfc3339(),"fingerprint":fingerprint,"width":logical_size[0],"height":logical_size[1],"pixelWidth":local.width,"pixelHeight":local.height,"inputs":{"time":time,"pointer":pointer,"privateRuntimeContent":private_content}}),
                        )
                    })();
                    let _ = tx.send(Event::Snapshot {
                        scope,
                        id,
                        fingerprint,
                        input_revision,
                        snapshot: result,
                    });
                    ctx.request_repaint();
                });
            }
        }
        std::mem::take(&mut self.operations)
    }
    fn uniforms(&mut self, ui: &mut Ui, object: &Object, context: &MaterialContext<'_>) {
        let mut data = object.data.clone();
        if !data["shader"].is_object() {
            data["shader"] = json!({"namespace":"workanything.shader.v1","uniforms":{}});
        }
        let mut changed = false;
        let mut remove = None;
        ui.add_enabled_ui(context.editable, |ui| {
            ui.collapsing("공유 입력 · 변수 연결", |ui| {
                if let Some(uniforms) = data["shader"]["uniforms"].as_object_mut() {
                    for (id, uniform) in uniforms.iter_mut() {
                        ui.horizontal_wrapped(|ui| {
                            let mut name = uniform["name"].as_str().unwrap_or("").to_owned();
                            if ui.text_edit_singleline(&mut name).changed() {
                                uniform["name"] = json!(name);
                                changed = true;
                            }
                            let mut kind = uniform["type"].as_str().unwrap_or("number").to_owned();
                            let before = kind.clone();
                            egui::ComboBox::from_id_salt(format!("uniform-type-{id}"))
                                .selected_text(&kind)
                                .show_ui(ui, |ui| {
                                    ui.selectable_value(&mut kind, "number".into(), "숫자");
                                    ui.selectable_value(&mut kind, "color".into(), "색상");
                                    ui.selectable_value(&mut kind, "boolean".into(), "boolean");
                                });
                            if kind != before {
                                uniform["type"] = json!(kind);
                                uniform["value"] = match kind.as_str() {
                                    "boolean" => json!(false),
                                    "color" => json!("#ffffff"),
                                    _ => json!(0.),
                                };
                                changed = true;
                            }
                            match kind.as_str() {
                                "boolean" => {
                                    let mut value = uniform["value"].as_bool().unwrap_or(false);
                                    if ui.checkbox(&mut value, "값").changed() {
                                        uniform["value"] = json!(value);
                                        changed = true;
                                    }
                                }
                                "color" => {
                                    let mut value =
                                        uniform["value"].as_str().unwrap_or("#ffffff").to_owned();
                                    if ui.text_edit_singleline(&mut value).changed() {
                                        uniform["value"] = json!(value);
                                        changed = true;
                                    }
                                }
                                _ => {
                                    let mut value = uniform["value"].as_f64().unwrap_or(0.);
                                    if ui
                                        .add(egui::DragValue::new(&mut value).speed(0.01))
                                        .changed()
                                    {
                                        uniform["value"] = json!(value);
                                        changed = true;
                                    }
                                }
                            }
                            let mut variable =
                                uniform["variableId"].as_str().unwrap_or("").to_owned();
                            if ui
                                .add(
                                    egui::TextEdit::singleline(&mut variable)
                                        .hint_text("variable ID · 선택"),
                                )
                                .changed()
                            {
                                uniform["variableId"] = if variable.is_empty() {
                                    Value::Null
                                } else {
                                    json!(variable)
                                };
                                changed = true;
                            }
                            if ui.small_button("삭제").clicked() {
                                remove = Some(id.clone());
                            }
                        });
                    }
                    if let Some(id) = remove.take() {
                        uniforms.remove(&id);
                        changed = true;
                    }
                    if uniforms.len() < 16 && ui.button("숫자 입력 추가").clicked() {
                        let id = uuid::Uuid::new_v4().to_string();
                        let name = format!("value{}", uniforms.len() + 1);
                        uniforms.insert(
                            id.clone(),
                            json!({"id":id,"name":name,"type":"number","value":0.}),
                        );
                        changed = true;
                    }
                }
            });
        });
        if changed {
            self.errors.remove(&object.id);
            self.operations.push(patch(object, "data", data));
        }
    }
    fn effects(&mut self, ui: &mut Ui, object: &Object, context: &MaterialContext<'_>) {
        ui.collapsing("Shader paint · 효과 체인",|ui|{let mut data=object.data.clone();if !data["design"].is_object(){data["design"]=json!({});}let mut changed=false;ui.add_enabled_ui(context.editable,|ui|{for kind in["fills","shaderEffects"]{ui.label(if kind=="fills"{"Shader paint"}else{"콘텐츠 효과 · 최대 4개"});if !data["design"][kind].is_object(){data["design"][kind]=json!({});}let items=data["design"][kind].as_object_mut().unwrap();let mut ids:Vec<_>=items.iter().filter(|(_,item)|kind=="shaderEffects"||item["type"]=="shader").map(|(id,_)|id.clone()).collect();ids.sort_by(|a,b|items[a]["order"].as_f64().unwrap_or(0.).total_cmp(&items[b]["order"].as_f64().unwrap_or(0.)));let mut remove=None;for id in ids{let item=items.get_mut(&id).unwrap();ui.horizontal_wrapped(|ui|{let mut enabled=item["enabled"]!=false;if ui.checkbox(&mut enabled,"사용").changed(){item["enabled"]=json!(enabled);changed=true;}let mut source=item["shaderId"].as_str().unwrap_or("").to_owned();egui::ComboBox::from_id_salt(format!("shader-ref-{kind}-{id}")).selected_text(context.objects.iter().find(|o|o.id==source).map(|o|o.title.as_str()).unwrap_or("Shader 선택")).show_ui(ui,|ui|{for shader in context.objects.iter().filter(|o|o.kind=="shader"){if ui.selectable_value(&mut source,shader.id.clone(),&shader.title).changed(){item["shaderId"]=json!(source);changed=true;}}});let mut order=item["order"].as_f64().unwrap_or(0.);if ui.add(egui::DragValue::new(&mut order).speed(1.)).changed(){item["order"]=json!(order);changed=true;}
if ui.small_button("연결 해제").clicked(){remove=Some(id.clone());}});}
if let Some(id)=remove{items.remove(&id);changed=true;}let max=if kind=="shaderEffects"{4}else{8};if items.len()<max&&ui.button(if kind=="fills"{"Shader paint 추가"}else{"효과 추가"}).clicked(){if let Some(shader)=context.objects.iter().find(|o|o.kind=="shader"){let id=uuid::Uuid::new_v4().to_string();items.insert(id.clone(),json!({"id":id,"order":items.len(),"enabled":true,"type":"shader","shaderId":shader.id}));changed=true;}}}});if changed{self.errors.remove(&object.id);self.operations.push(patch(object,"data",data));}});
    }
}
fn replace_text(object: &Object, text: &str) -> Vec<Operation> {
    if object.text == text {
        return vec![];
    }
    let mut operations = Vec::new();
    if !object.text.is_empty() {
        operations.push(Operation::TextDelete {
            id: object.id.clone(),
            index: 0,
            length: object.text.encode_utf16().count() as u32,
        });
    }
    if !text.is_empty() {
        operations.push(Operation::TextInsert {
            id: object.id.clone(),
            index: 0,
            text: text.into(),
        });
    }
    operations
}
fn patch(object: &Object, key: &str, value: Value) -> Operation {
    Operation::Patch {
        id: object.id.clone(),
        changes: serde_json::Map::from_iter([(key.into(), value)]),
    }
}
fn ordered(value: &Value) -> Vec<&Value> {
    let mut values: Vec<_> = value
        .as_object()
        .into_iter()
        .flat_map(|v| v.values())
        .filter(|v| v["enabled"] != false)
        .collect();
    values.sort_by(|a, b| {
        a["order"]
            .as_f64()
            .unwrap_or(0.)
            .total_cmp(&b["order"].as_f64().unwrap_or(0.))
    });
    values
}
fn has_material(object: &Object) -> bool {
    object.kind == "shader"
        || ordered(&object.data["design"]["fills"])
            .iter()
            .any(|p| p["type"] == "shader")
        || !ordered(&object.data["design"]["shaderEffects"]).is_empty()
}
fn uses_inputs(object: &Object, objects: &[Object]) -> bool {
    if object.kind == "shader" {
        return object.text.contains("u_time") || object.text.contains("u_pointer");
    }
    ordered(&object.data["design"]["fills"])
        .into_iter()
        .chain(ordered(&object.data["design"]["shaderEffects"]))
        .filter_map(|p| p["shaderId"].as_str())
        .filter_map(|id| objects.iter().find(|o| o.id == id))
        .any(|s| s.text.contains("u_time") || s.text.contains("u_pointer"))
}
fn decode(output: &RenderOutput) -> Result<image::RgbaImage, String> {
    let bytes = STANDARD
        .decode(&output.png)
        .map_err(|_| "GPU PNG 형식 오류".to_owned())?;
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "GPU PNG 형식 오류".to_owned())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(1024);
    limits.max_image_height = Some(1024);
    limits.max_alloc = Some(8 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "GPU PNG 읽기 실패".to_owned())?;
    if image.width() > 1024 || image.height() > 1024 {
        return Err("GPU PNG 한도를 초과했습니다".into());
    }
    Ok(image.to_rgba8())
}
struct RenderScene<'a> {
    objects: &'a [Object],
    previews: &'a [Object],
    widgets: &'a [wa_material::WidgetRaster],
    external_assets: &'a [wa_canvas::Asset],
}
fn render_visual(
    id: &str,
    scene: RenderScene<'_>,
    api: &ApiClient,
    host: &Host,
    cancel: &AtomicBool,
    time: f64,
    pointer: [f64; 2],
) -> Result<RenderOutput, String> {
    let RenderScene {
        objects,
        previews,
        widgets,
        external_assets,
    } = scene;
    let resolved = wa_canvas::flatten_layout(
        &wa_canvas::compute_layout_with_script_previews(objects, previews)
            .map_err(|e| e.to_string())?,
    );
    let descendants = |object: &Object| {
        if object.id == id || object.kind == "font" {
            return true;
        }
        let mut parent = object.parent_id.as_deref();
        for _ in 0..64 {
            let Some(value) = parent else {
                return false;
            };
            if value == id {
                return true;
            }
            parent = resolved
                .iter()
                .find(|o| o.id == value)
                .and_then(|o| o.parent_id.as_deref());
        }
        false
    };
    let sources: Vec<_> = resolved
        .iter()
        .filter(|o| descendants(o))
        .cloned()
        .collect();
    let mut assets: Vec<_> = external_assets
        .iter()
        .filter(|asset| {
            sources
                .iter()
                .any(|object| crate::web_panel::WebPanel::content_source(object) == asset.reference)
        })
        .cloned()
        .collect();
    for object in sources
        .iter()
        .filter(|object| object.kind == "image" || object.data["__resolvedKind"] == "image")
    {
        let reference = crate::web_panel::WebPanel::content_source(object);
        if url::Url::parse(&reference).is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
            && !assets.iter().any(|asset| asset.reference == reference)
        {
            return Err("외부 이미지는 해당 오브젝트에서 개인 원본을 명시적으로 연결한 뒤 효과를 실행하세요".into());
        }
    }
    let mut total: usize = assets.iter().map(|asset| asset.bytes.len()).sum();
    for reference in wa_canvas::asset_references(&sources) {
        if cancel.load(Ordering::Acquire) {
            return Err("효과가 취소되었습니다".into());
        }
        let (bytes, mime) = api
            .bytes(&reference, 16 * 1024 * 1024)
            .map_err(|e| e.to_string())?;
        total += bytes.len();
        if total > 64 * 1024 * 1024 {
            return Err("효과 콘텐츠 첨부가 64MiB를 초과했습니다".into());
        }
        assets.push(wa_canvas::Asset {
            reference,
            mime,
            bytes,
        });
    }
    wa_material::render_preview(
        host,
        id,
        wa_material::PreviewDocument {
            objects,
            previews,
            assets: &assets,
            widgets,
        },
        wa_material::RenderInputs { time, pointer },
        cancel,
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revoked_private_image_revision_drops_late_pixels_and_publication() {
        let mut panel = MaterialPanel::default();
        let object: Object = serde_json::from_value(
            json!({"id":"effect","kind":"frame","x":0,"y":0,"width":120,"height":80}),
        )
        .unwrap();
        let objects = [object];
        let fingerprint = wa_material::effect_fingerprint(&objects[0], &objects).unwrap();
        panel.set_external_assets(
            &[wa_canvas::Asset {
                reference: "https://example.test/private.png".into(),
                mime: "image/png".into(),
                bytes: vec![1, 2, 3],
            }],
            1,
        );
        let old = panel.input_revision();
        assert!(!panel.needs_external_assets(1));
        panel.set_external_assets(&[], 2);
        panel.pending.insert("effect".into());
        panel.uploads.insert("effect".into());
        panel
            .tx
            .send(Event::Frame {
                scope: panel.scope.clone(),
                id: "effect".into(),
                fingerprint: fingerprint.clone(),
                time: 0.,
                pointer: [0.5, 0.5],
                result: Err("late private frame".into()),
                input_revision: old.clone(),
                private_content: true,
            })
            .unwrap();
        panel.tx.send(Event::Snapshot { scope:panel.scope.clone(),id:"effect".into(),fingerprint,input_revision:old,snapshot:Ok(json!({"namespace":"workanything.effect-snapshot.v1","url":"/api/assets/old-private-pixels"})) }).unwrap();
        panel.receive(&egui::Context::default(), &objects);
        assert!(panel.operations.is_empty());
        assert!(panel.errors.is_empty());
        assert!(panel.frames.is_empty());
        assert!(panel.pending.is_empty() && panel.uploads.is_empty());
        assert!(panel.external_assets.is_empty());
        panel.reset();
        assert!(panel.needs_external_assets(2));
    }
}
