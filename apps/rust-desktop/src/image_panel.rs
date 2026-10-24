use crate::content::Content;
use egui::{Context, Ui};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::mpsc;
use wa_client::DocumentSession;
use wa_core::Object;
const NAMESPACE: &str = "workanything.image-view.v1";
#[derive(Default)]
pub struct ImagePanel {
    active: String,
    source: String,
    identity: String,
    url_draft: String,
    fetch: Option<mpsc::Receiver<Result<Vec<u8>, String>>>,
    upload: Option<(String, mpsc::Receiver<Result<Value, String>>)>,
    baseline: Value,
    crop: Option<[f64; 4]>,
    comment: String,
    point: Option<[f64; 2]>,
    large: bool,
    zoom: f32,
    error: String,
    pending: Option<String>,
    pending_comment: Option<(String, String)>,
    source_digest: String,
    source_digest_revision: u64,
}
pub fn source(object: &Object) -> String {
    crate::web_panel::WebPanel::content_source(object)
}
pub fn crop(object: &Object) -> [f64; 4] {
    let view = &object.data["imageView"];
    if view["namespace"] == NAMESPACE && view["sourceUrl"].as_str() == Some(source(object).as_str())
    {
        let c = &view["crop"];
        let crop = [
            c["x"].as_f64().unwrap_or(0.),
            c["y"].as_f64().unwrap_or(0.),
            c["width"].as_f64().unwrap_or(1.),
            c["height"].as_f64().unwrap_or(1.),
        ];
        if valid(crop) {
            return crop;
        }
    }
    [0., 0., 1., 1.]
}
fn valid(crop: [f64; 4]) -> bool {
    crop.iter().all(|v| v.is_finite())
        && crop[0] >= 0.
        && crop[1] >= 0.
        && crop[2] >= 0.001
        && crop[3] >= 0.001
        && crop[0] + crop[2] <= 1.000000001
        && crop[1] + crop[3] <= 1.000000001
}
fn bytes<'a>(content: &'a Content, object: &Object) -> Option<&'a Vec<u8>> {
    source(object)
        .strip_prefix("/api/assets/")
        .and_then(|id| content.assets.get(id))
        .and_then(|v| v.as_ref().ok())
        .or_else(|| content.external_image(object))
}
impl ImagePanel {
    pub fn retain_object(&mut self, objects: &[Object]) {
        if !self.active.is_empty()
            && !objects.iter().any(|o| {
                o.id == self.active
                    && o.kind == "image"
                    && crate::web_panel::WebPanel::content_identity(o) == self.identity
            })
        {
            self.close();
        }
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        session: &mut DocumentSession,
        object: &Object,
        content: &mut Content,
        project: &str,
    ) -> Result<(), String> {
        if object.kind != "image" {
            return Ok(());
        }
        if self.active != object.id
            || self.identity != crate::web_panel::WebPanel::content_identity(object)
        {
            *self = Self {
                active: object.id.clone(),
                source: source(object),
                identity: crate::web_panel::WebPanel::content_identity(object),
                url_draft: if source(object).starts_with("http") {
                    source(object)
                } else {
                    String::new()
                },
                baseline: object.data["imageView"].clone(),
                crop: Some(crop(object)),
                zoom: 1.,
                ..Default::default()
            };
        }
        ui.separator();
        ui.strong("이미지 원본");
        ui.add_enabled_ui(session.editable(), |ui| {
            ui.add(
                egui::TextEdit::singleline(&mut self.url_draft).hint_text("https://… 이미지 주소"),
            );
            if ui
                .add_enabled(
                    self.pending.is_none(),
                    egui::Button::new("이미지 주소 적용"),
                )
                .clicked()
            {
                let value = self.url_draft.trim();
                if !url::Url::parse(value).is_ok_and(|u| {
                    matches!(u.scheme(), "http" | "https")
                        && u.username().is_empty()
                        && u.password().is_none()
                }) {
                    self.error = "자격증명이 없는 HTTP(S) 이미지 주소를 입력하세요".into();
                } else {
                    let mut data = object.data.clone();
                    data["url"] = json!(value);
                    if let Some(data) = data.as_object_mut() {
                        data.remove("assetId");
                        data.remove("src");
                    }
                    match session.execute_at_revision(
                        vec![crate::canvas::patch(&object.id, "data", data)],
                        session.status().revision.clone(),
                    ) {
                        Ok(id) => self.pending = Some(id),
                        Err(e) => self.error = e.to_string(),
                    }
                }
            }
        });
        if let Some(result) = self.fetch.as_ref().and_then(|rx| rx.try_recv().ok()) {
            self.fetch = None;
            match result.and_then(|bytes| content.set_external_image(object, &self.identity, bytes))
            {
                Ok(()) => self.error.clear(),
                Err(error) => self.error = error,
            }
        }
        if let Some((revision, rx)) = &self.upload {
            if let Ok(result) = rx.try_recv() {
                let revision = revision.clone();
                self.upload = None;
                match result {
                    Ok(value) => {
                        let id = value["asset"]["id"]
                            .as_str()
                            .or_else(|| value["id"].as_str());
                        if let Some(id) = id {
                            let mut data = object.data.clone();
                            data["url"] = json!(format!("/api/assets/{id}"));
                            if let Some(data) = data.as_object_mut() {
                                data.remove("assetId");
                                data.remove("src");
                            }
                            data["imageSource"] = json!({"namespace":"workanything.image-source.v1","url":self.source,"storedByUser":true});
                            match session.execute_at_revision(vec![crate::canvas::patch(&object.id,"data",data)],revision){Ok(id)=>self.pending=Some(id),Err(e)=>self.error=format!("첨부는 올렸지만 문서는 변경하지 않았습니다: {e}. 현재 원본을 다시 확인하세요.")}
                        } else {
                            self.error = "첨부 응답을 확인하지 못했습니다".into();
                        }
                    }
                    Err(error) => self.error = error,
                }
            }
        }
        if self.source.starts_with("http://") || self.source.starts_with("https://") {
            ui.small("외부 원본은 이 기기에서 직접 불러옵니다. 개인 표시 결과는 자동으로 문서에 업로드하지 않습니다.");
            if ui
                .add_enabled(
                    self.fetch.is_none(),
                    egui::Button::new("내 기기에서 이미지 불러오기"),
                )
                .clicked()
            {
                let source = self.source.clone();
                let (tx, rx) = mpsc::channel();
                let ctx = ui.ctx().clone();
                self.fetch = Some(rx);
                std::thread::spawn(move || {
                    let result = crate::transfer::remote_media(&source, "image/png").and_then(
                        |(bytes, _)| {
                            if bytes.len() <= 16 * 1024 * 1024 {
                                Ok(bytes)
                            } else {
                                Err("이미지 원본은 16MiB 이내여야 합니다".into())
                            }
                        },
                    );
                    let _ = tx.send(result);
                    ctx.request_repaint();
                });
            }
            if content.external_image(object).is_some() {
                ui.label("현재 이 기기에만 불러온 원본입니다.");
                if ui.button("이 이미지의 개인 연결 해제").clicked() {
                    content.remove_external_image(&object.id);
                }
                if ui
                    .add_enabled(
                        session.editable() && self.upload.is_none() && self.pending.is_none(),
                        egui::Button::new("검토한 원본을 공유 첨부로 고정"),
                    )
                    .clicked()
                {
                    if let Some(bytes) = content.external_image(object).cloned() {
                        let api = session.api().clone();
                        let project = project.to_owned();
                        let revision = session.status().revision.clone();
                        let (tx, rx) = mpsc::channel();
                        let ctx = ui.ctx().clone();
                        self.upload = Some((revision, rx));
                        std::thread::spawn(move || {
                            let result = (|| {
                                use std::io::Write;
                                let extension = image::guess_format(&bytes)
                                    .map(|f| f.extensions_str()[0])
                                    .unwrap_or("svg");
                                let mut file = tempfile::Builder::new()
                                    .suffix(&format!(".{extension}"))
                                    .tempfile()
                                    .map_err(|e| e.to_string())?;
                                file.write_all(&bytes).map_err(|e| e.to_string())?;
                                api.upload_asset(&project, file.path())
                                    .map_err(|e| e.to_string())
                            })();
                            let _ = tx.send(result);
                            ctx.request_repaint();
                        });
                    }
                }
            }
        }
        if self.fetch.is_some() || self.upload.is_some() {
            ui.spinner();
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(50));
        }
        if !self.error.is_empty() {
            ui.colored_label(egui::Color32::DARK_RED, &self.error);
        }
        if let Some(id) = self.pending.as_deref() {
            if let Some(result) = session.command_result(id) {
                if result["ok"] == true {
                    self.baseline = object.data["imageView"].clone();
                    self.crop = Some(crop(object));
                    self.error.clear();
                } else {
                    self.error = result["message"]
                        .as_str()
                        .unwrap_or("crop 적용 실패")
                        .into();
                }
                self.pending = None;
            }
        }
        if let Some(id) = self.source.strip_prefix("/api/assets/") {
            if let Some(Err(error)) = content.assets.get(id) {
                ui.colored_label(egui::Color32::DARK_RED, error);
                if ui.button("첨부 다시 불러오기").clicked() {
                    content.retry_asset(id);
                }
            }
        }
        let Some(bytes) = bytes(content, object) else {
            ui.label("원본 첨부를 불러오면 crop와 좌표 의견을 사용할 수 있습니다.");
            return Ok(());
        };
        let size = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|e| e.to_string())?
            .into_dimensions()
            .ok();
        let Some((width, height)) = size else {
            ui.label("벡터 원본은 SVG 노드 가져오기에서 편집할 수 있습니다.");
            return Ok(());
        };
        ui.separator();
        ui.strong("이미지 보기·원본 좌표");
        ui.label(format!("원본 {width} × {height}px"));
        if ui.button("원본 확대·좌표 의견").clicked() {
            self.large = true;
        }
        let foreign = object.data.get("imageView").is_some()
            && object.data["imageView"]["namespace"] != NAMESPACE;
        if foreign {
            ui.label("기존 확장 보기 원문을 보존했습니다.");
            return Ok(());
        }
        let stale = self.baseline != object.data["imageView"];
        let crop = self.crop.get_or_insert([0., 0., 1., 1.]);
        ui.add_enabled_ui(session.editable(), |ui| {
            for (label, value) in ["왼쪽", "위쪽", "너비", "높이"]
                .into_iter()
                .zip(crop.iter_mut())
            {
                ui.add(
                    egui::DragValue::new(value)
                        .speed(0.001)
                        .range(0.0..=1.0)
                        .prefix(label),
                );
            }
        });
        if stale {
            ui.colored_label(
                egui::Color32::DARK_RED,
                "다른 참여자가 crop을 바꿨습니다. 현재 값을 다시 읽으세요.",
            );
        }
        if ui
            .add_enabled(
                session.editable() && !stale && valid(*crop) && self.pending.is_none(),
                egui::Button::new("검토한 crop 적용"),
            )
            .clicked()
        {
            let mut data = object.data.clone();
            data["imageView"] = json!({"namespace":NAMESPACE,"sourceUrl":source(object),"sourceWidth":width,"sourceHeight":height,"crop":{"x":crop[0],"y":crop[1],"width":crop[2],"height":crop[3]}});
            self.pending = Some(
                session
                    .execute_at_revision(
                        vec![crate::canvas::patch(&object.id, "data", data)],
                        session.status().revision.clone(),
                    )
                    .map_err(|e| e.to_string())?,
            );
        }
        if ui.button("현재 값 다시 읽기").clicked() {
            self.crop = Some(crate::image_panel::crop(object));
            self.baseline = object.data["imageView"].clone();
        }
        if ui
            .add_enabled(session.editable(), egui::Button::new("자르기 해제"))
            .clicked()
        {
            let mut data = object.data.clone();
            data.as_object_mut().unwrap().remove("imageView");
            self.pending = Some(
                session
                    .execute_at_revision(
                        vec![crate::canvas::patch(&object.id, "data", data)],
                        session.status().revision.clone(),
                    )
                    .map_err(|e| e.to_string())?,
            );
        }
        if !self.error.is_empty() {
            ui.colored_label(egui::Color32::DARK_RED, &self.error);
        }
        Ok(())
    }
    pub fn show_window(
        &mut self,
        ctx: &Context,
        session: Option<&mut DocumentSession>,
        content: &Content,
    ) {
        if !self.large {
            return;
        }
        let Some(session) = session else {
            self.large = false;
            return;
        };
        let Some(object) = session
            .status()
            .objects
            .iter()
            .find(|o| o.id == self.active)
            .cloned()
        else {
            self.large = false;
            return;
        };
        if crate::web_panel::WebPanel::content_identity(&object) != self.identity {
            self.large = false;
            return;
        }
        let Some(bytes) = bytes(content, &object) else {
            return;
        };
        let Ok((width, height)) = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .and_then(|r| r.into_dimensions().map_err(std::io::Error::other))
        else {
            return;
        };
        if let Some((id, text)) = &self.pending_comment {
            if let Some(result) = session.command_result(id) {
                if result["ok"] == true {
                    if self.comment == *text {
                        self.comment.clear();
                    }
                    self.error.clear();
                } else {
                    self.error = result["message"]
                        .as_str()
                        .unwrap_or("의견을 게시하지 못했습니다. 원문을 다시 확인하세요.")
                        .into();
                }
                self.pending_comment = None;
            }
        }
        let bytes_revision = content.scene_revision().1;
        if self.source_digest.is_empty() || self.source_digest_revision != bytes_revision {
            self.source_digest = format!("sha256:{:x}", Sha256::digest(bytes));
            self.source_digest_revision = bytes_revision;
        }
        let fingerprint = self.source_digest.clone();
        let mut large = self.large;
        egui::Window::new("이미지 원본·좌표 의견")
            .open(&mut large).default_size([850.,700.]).show(ctx, |ui| {
                ui.add(egui::Slider::new(&mut self.zoom, 0.1..=4.).text("확대"));
                ui.label("원본에서 위치를 클릭하면 그 좌표에 의견을 남깁니다.");
                egui::ScrollArea::both().max_height(470.).show(ui, |ui| {
                    let response = ui.add(egui::Image::from_bytes(
                        format!("bytes://image-review-{fingerprint}"), bytes.clone(),
                    ).fit_to_exact_size(egui::vec2(width as f32 * self.zoom, height as f32 * self.zoom)).sense(egui::Sense::click()));
                    if response.clicked() {
                        if let Some(point) = response.interact_pointer_pos() {
                            let uv = (point - response.rect.min) / response.rect.size();
                            self.point = Some([uv.x.clamp(0.,1.) as f64 * width as f64, uv.y.clamp(0.,1.) as f64 * height as f64]);
                        }
                    }
                    if let Some(point) = self.point {
                        ui.painter().circle_stroke(response.rect.min + egui::vec2(point[0] as f32 * self.zoom, point[1] as f32 * self.zoom), 6., egui::Stroke::new(2., egui::Color32::RED));
                    }
                });
                egui::ScrollArea::vertical().id_salt("image-comments").max_height(100.).show(ui, |ui| {
                    let mut comments: Vec<_> = object.data["review"]["comments"].as_object().into_iter().flat_map(|m| m.values()).collect();
                    comments.sort_by_key(|c| c["createdAt"].as_str().unwrap_or(""));
                    for comment in comments {
                        let anchor = &comment["anchor"];
                        if anchor["kind"] != "image-point" { continue; }
                        ui.horizontal_wrapped(|ui| {
                            ui.strong(comment["authorName"].as_str().unwrap_or("작성자"));
                            ui.label(comment["text"].as_str().unwrap_or(""));
                            let same = anchor["sourceRef"] == self.source && anchor["sourceFingerprint"] == fingerprint;
                            if ui.add_enabled(same, egui::Button::new("좌표 보기")).clicked() {
                                self.point = anchor["x"].as_f64().zip(anchor["y"].as_f64()).map(|(x,y)| [x * width as f64,y * height as f64]);
                            }
                            if !same { ui.small("이전 원본 또는 원본 지문이 없는 의견"); }
                        });
                    }
                });
                if let Some(point) = self.point {
                    ui.label(format!("원본 좌표 {:.1}, {:.1}", point[0], point[1]));
                    ui.text_edit_multiline(&mut self.comment);
                    if ui.add_enabled(session.editable() && self.pending_comment.is_none() && !self.comment.trim().is_empty(), egui::Button::new("좌표 의견 게시")).clicked() {
                        if let Some(auth) = session.api().auth() {
                            let revision = session.status().revision.clone();
                            let anchor = json!({"kind":"image-point","x":point[0]/width as f64,"y":point[1]/height as f64,"sourceWidth":width,"sourceHeight":height,"sourceRef":self.source,"sourceTitle":object.title,"sourceRevision":revision,"sourceFingerprint":fingerprint});
                            let operation = image_comment(&object, &self.identity, anchor, (&auth.user.id, &auth.user.name), &self.comment);
                            match operation.and_then(|op| session.execute_at_revision(vec![op], revision).map_err(|e| e.to_string())) {
                                Ok(id) => self.pending_comment = Some((id, self.comment.clone())),
                                Err(error) => self.error = error,
                            }
                        }
                    }
                }
                if self.pending_comment.is_some() { ui.spinner(); }
                if !self.error.is_empty() { ui.colored_label(egui::Color32::DARK_RED, &self.error); }
            });
        self.large = large;
    }
    pub fn is_open(&self) -> bool {
        self.large
    }
    pub fn close(&mut self) {
        *self = Self::default();
    }
}

fn image_comment(
    object: &Object,
    identity: &str,
    anchor: Value,
    author: (&str, &str),
    text: &str,
) -> Result<wa_core::Operation, String> {
    if crate::web_panel::WebPanel::content_identity(object) != identity {
        return Err("이미지 원본이 바뀌었습니다. 다시 열어 확인하세요".into());
    }
    if text.trim().is_empty() || text.len() > 16384 || anchor.to_string().len() > 4096 {
        return Err("의견은 1~16384byte, 원본 출처는 4096byte 이내여야 합니다".into());
    }
    let mut data = object.data.clone();
    if data.get("review").is_none() {
        return Err("속성의 공동 의견 준비를 먼저 실행하세요. 이전 원본은 보존됩니다".into());
    }
    if data["review"]["namespace"] != wa_core::REVIEW_NAMESPACE {
        return Err("기존 review 원문을 보존했습니다".into());
    }
    if data["review"].get("comments").is_none() {
        return Err("속성의 공동 의견 준비를 먼저 실행하세요. 이전 원본은 보존됩니다".into());
    }
    if !data["review"]["comments"].is_object() {
        return Err("기존 댓글 원문을 보존했습니다".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    data["review"]["comments"][&id] = json!({"id":id,"authorId":author.0,"authorName":author.1,"text":text,"createdAt":chrono::Utc::now().to_rfc3339(),"status":"open","anchor":anchor});
    Ok(crate::canvas::patch(&object.id, "data", data))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_point_comment_preserves_null_foreign_data_and_source_fingerprint() {
        let mut object: Object=serde_json::from_value(json!({"id":"image","kind":"image","x":0,"y":0,"width":120,"height":80,"data":{"assetId":"image-asset","unknown":{"keep":true},"review":{"namespace":wa_core::REVIEW_NAMESPACE,"comments":{},"votes":{}}}})).unwrap();
        assert_eq!(source(&object), "/api/assets/image-asset");
        let identity = crate::web_panel::WebPanel::content_identity(&object);
        let anchor = json!({"kind":"image-point","x":0.5,"y":0.6,"sourceWidth":4,"sourceHeight":5,"sourceRef":source(&object),"sourceFingerprint":"sha256:bytes"});
        let op = image_comment(
            &object,
            &identity,
            anchor.clone(),
            ("a", "작성자"),
            "한글 😀",
        )
        .unwrap();
        let wa_core::Operation::Patch { changes, .. } = op else {
            panic!("patch required")
        };
        assert_eq!(changes["data"]["unknown"], object.data["unknown"]);
        let mut checked = object.clone();
        checked.data = changes["data"].clone();
        wa_core::validate_objects(&[checked]).unwrap();
        let comment = changes["data"]["review"]["comments"]
            .as_object()
            .unwrap()
            .values()
            .next()
            .unwrap();
        assert_eq!(comment["anchor"], anchor);
        for review in [
            Value::Null,
            json!({"namespace":"vendor","raw":true}),
            json!({"namespace":wa_core::REVIEW_NAMESPACE,"comments":null}),
        ] {
            object.data["review"] = review;
            let before = object.data.clone();
            assert!(
                image_comment(&object, &identity, anchor.clone(), ("a", "작성자"), "의견").is_err()
            );
            assert_eq!(object.data, before);
        }
        object.data.as_object_mut().unwrap().remove("review");
        assert!(
            image_comment(&object, &identity, anchor.clone(), ("a", "작성자"), "의견")
                .unwrap_err()
                .contains("공동 의견 준비")
        );
        object.data["assetId"] = json!("replacement");
        assert!(image_comment(&object, &identity, anchor, ("a", "작성자"), "의견").is_err());
    }
}
