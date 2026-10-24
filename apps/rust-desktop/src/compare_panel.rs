use egui::{Context, TextureHandle};
use serde_json::Value;
use std::{collections::HashSet, sync::mpsc};
use wa_client::DocumentSession;
use wa_core::Object;

struct Images {
    left: Vec<u8>,
    right: Vec<u8>,
    warnings: Vec<String>,
}
struct ResultFrame {
    scope: String,
    epoch: u64,
    revision: String,
    generation: u64,
    result: Result<Images, String>,
}
pub struct ComparePanel {
    pub open: bool,
    scope: String,
    epoch: u64,
    design: String,
    snapshot: String,
    overlay: bool,
    opacity: f32,
    pending: bool,
    error: String,
    revision: String,
    generation: u64,
    warnings: Vec<String>,
    left: Option<TextureHandle>,
    right: Option<TextureHandle>,
    tx: mpsc::Sender<ResultFrame>,
    rx: mpsc::Receiver<ResultFrame>,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl Default for ComparePanel {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            open: false,
            scope: String::new(),
            epoch: 0,
            design: String::new(),
            snapshot: String::new(),
            overlay: false,
            opacity: 0.5,
            pending: false,
            error: String::new(),
            revision: String::new(),
            generation: 0,
            warnings: vec![],
            left: None,
            right: None,
            tx,
            rx,
            cancel: Default::default(),
        }
    }
}
fn snapshot(object: &Object) -> Option<(&str, &Value)> {
    let saved = &object.data["snapshot"];
    if matches!(saved["kind"].as_str(), Some("browser" | "native-window")) {
        if let Some(url) = saved["url"]
            .as_str()
            .filter(|u| u.starts_with("/api/assets/"))
        {
            return Some((url, saved));
        }
    }
    if object.data["runtimeSnapshot"]["namespace"] == "workanything.runtime-snapshot.v1" {
        if let Some(url) = object.data["url"]
            .as_str()
            .filter(|u| u.starts_with("/api/assets/"))
        {
            return Some((url, &object.data["runtimeSnapshot"]));
        }
    }
    None
}
fn texture(ctx: &Context, bytes: &[u8], name: &str) -> Result<TextureHandle, String> {
    let (width, height) = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_dimensions()
        .map_err(|e| e.to_string())?;
    if u64::from(width) * u64::from(height) > 32_000_000 {
        return Err("비교 이미지는 3200만 픽셀 이내여야 합니다".into());
    }
    let image = image::load_from_memory(bytes)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    if u64::from(image.width()) * u64::from(image.height()) > 32_000_000 {
        return Err("비교 이미지는 3200만 픽셀 이내여야 합니다".into());
    }
    let color = egui::ColorImage::from_rgba_unmultiplied(
        [image.width() as usize, image.height() as usize],
        image.as_raw(),
    );
    Ok(ctx.load_texture(name, color, egui::TextureOptions::LINEAR))
}
impl ComparePanel {
    pub fn close(&mut self) {
        self.cancel
            .store(true, std::sync::atomic::Ordering::Release);
        *self = Self::default();
    }
    pub fn show(&mut self, ctx: &Context, session: Option<&DocumentSession>) {
        if !self.open {
            return;
        }
        let Some(session) = session else {
            self.close();
            return;
        };
        let scope = format!("{}:{}", session.api().endpoint(), session.canvas_id());
        if self.scope != scope {
            self.close();
            self.open = true;
            self.scope = scope;
        }
        while let Ok(result) = self.rx.try_recv() {
            if result.scope != self.scope || result.epoch != self.epoch {
                continue;
            }
            self.pending = false;
            match result.result.and_then(
                |Images {
                     left,
                     right,
                     warnings,
                 }| {
                    Ok((
                        texture(ctx, &left, "compare-design")?,
                        texture(ctx, &right, "compare-capture")?,
                        warnings,
                    ))
                },
            ) {
                Ok((left, right, warnings)) => {
                    self.left = Some(left);
                    self.right = Some(right);
                    self.warnings = warnings;
                    self.revision = result.revision;
                    self.generation = result.generation;
                    self.error.clear();
                }
                Err(error) => self.error = error,
            }
        }
        let objects = &session.status().objects;
        let frames = crate::presentation::frames(objects);
        let snapshots: Vec<_> = objects.iter().filter(|o| snapshot(o).is_some()).collect();
        let mut open = self.open;
        egui::Window::new("시안·고정 실행 화면 비교").open(&mut open).default_size([1050.,720.]).show(ctx,|ui|{
            ui.label("시안은 문서의 정적 렌더링이고 실행 결과는 사용자가 저장한 캡처입니다. 비교에서 명령·브라우저·새 캡처를 실행하지 않습니다.");
            let before=(self.design.clone(),self.snapshot.clone());
            ui.horizontal(|ui|{egui::ComboBox::from_id_salt("compare-design").selected_text(frames.iter().find(|o|o.id==self.design).map_or("시안 프레임 선택",|o|o.title.as_str())).show_ui(ui,|ui|{for frame in &frames{ui.selectable_value(&mut self.design,frame.id.clone(),&frame.title);}});egui::ComboBox::from_id_salt("compare-runtime").selected_text(snapshots.iter().find(|o|o.id==self.snapshot).map_or("고정 캡처 선택",|o|o.title.as_str())).show_ui(ui,|ui|{for capture in &snapshots{ui.selectable_value(&mut self.snapshot,capture.id.clone(),&capture.title);}});ui.selectable_value(&mut self.overlay,false,"나란히");ui.selectable_value(&mut self.overlay,true,"겹쳐 보기");});
            if before!=(self.design.clone(),self.snapshot.clone()){self.cancel.store(true,std::sync::atomic::Ordering::Release);self.cancel=Default::default();self.epoch+=1;self.pending=false;self.left=None;self.right=None;self.revision.clear();}
            if let Some((url,metadata))=snapshots.iter().find(|o|o.id==self.snapshot).and_then(|o|snapshot(o)){
                crate::content::json_tree(ui,"캡처 시점·출처·관찰한 소스",metadata);
                if ui.add_enabled(!self.pending&&!self.design.is_empty(),egui::Button::new("현재 문서로 비교 불러오기")).clicked(){
                    let api = session.api().clone();
                    let objects = objects.clone();
                    let id = self.design.clone();
                    let url = url.to_owned();
                    let tx = self.tx.clone();
                    let scope = self.scope.clone();
                    let epoch = self.epoch;
                    let revision = session.status().revision.clone();
                    let generation = session.status().document_generation;
                    let context = ctx.clone();
                    let cancel = self.cancel.clone();
                    self.pending = true;
                    std::thread::spawn(move || {
                        let result = (|| {
                            let mut assets = Vec::new();
                            let mut total = 0;
                            for reference in wa_canvas::asset_references(&objects) {
                                if cancel.load(std::sync::atomic::Ordering::Acquire) {
                                    return Err("비교를 취소했습니다".into());
                                }
                                let (bytes, mime) = api.bytes(&reference, 16*1024*1024).map_err(|e|e.to_string())?;
                                total += bytes.len();
                                if total > 64*1024*1024 { return Err("비교 첨부가 64MiB를 초과합니다".into()); }
                                assets.push(wa_canvas::Asset { reference, mime, bytes });
                            }
                            let visual = crate::transfer::materialize_cancel(&objects, &assets, cancel.clone())?;
                            let rendered = wa_render::render_visual(
                                crate::transfer::visual_document(&visual), "시안", &visual.assets, None,
                                &wa_render::RenderOptions { format: wa_render::Format::Png, scale: 1., selection: HashSet::from([id]) },
                            ).map_err(|e| e.to_string())?;
                            let (capture, _) = api.bytes(&url, 16*1024*1024).map_err(|e| e.to_string())?;
                            let mut warnings = visual.warnings;
                            warnings.extend(rendered.warnings);
                            Ok(Images { left: rendered.bytes, right: capture, warnings })
                        })();
                        let _ = tx.send(ResultFrame { scope, epoch, revision, generation, result });
                        context.request_repaint();
                    });
                }
            }else{ui.label("내 기기 연결에서 검토한 PNG를 문서에 공유하면 비교 대상으로 선택할 수 있습니다.");}
            if self.pending{ui.spinner();ctx.request_repaint_after(std::time::Duration::from_millis(50));}
            if !self.revision.is_empty(){ui.small(format!("시안 렌더 revision: {}",self.revision));if self.revision!=session.status().revision || self.generation!=session.status().document_generation{ui.colored_label(egui::Color32::from_rgb(150,90,0),"렌더 이후 문서가 바뀌었습니다. 다시 불러오세요.");}}
            if self.overlay{ui.add(egui::Slider::new(&mut self.opacity,0.0..=1.).text("실행 캡처 불투명도"));}
            if let(Some(left),Some(right))=(&self.left,&self.right){if self.overlay{let(rect,_)=ui.allocate_exact_size(egui::vec2(ui.available_width(),450.),egui::Sense::hover());let uv=egui::Rect::from_min_max(egui::Pos2::ZERO,egui::pos2(1.,1.));let fit=|texture:&TextureHandle|{let size=texture.size_vec2();let scale=(rect.width()/size.x).min(rect.height()/size.y);egui::Rect::from_center_size(rect.center(),size*scale)};ui.painter().image(left.id(),fit(left),uv,egui::Color32::WHITE);ui.painter().image(right.id(),fit(right),uv,egui::Color32::from_white_alpha((self.opacity*255.)as u8));}else{ui.columns(2,|columns|{columns[0].strong("시안");columns[0].add(egui::Image::new(left).max_size(egui::vec2(columns[0].available_width(),450.)));columns[1].strong("고정 실행 캡처");columns[1].add(egui::Image::new(right).max_size(egui::vec2(columns[1].available_width(),450.)));});}}
            for warning in &self.warnings{ui.small(warning);}
if !self.error.is_empty(){ui.colored_label(egui::Color32::DARK_RED,&self.error);}
        });
        if !open {
            self.close();
        }
    }
}
