use crate::{canvas::CanvasView, content::Content, settings::Settings};
use egui::Context;
use serde_json::json;
use std::collections::BTreeSet;
use wa_client::DocumentSession;
use wa_core::Object;

const NAMESPACE: &str = "workanything.presentation.v1";
pub fn frames(objects: &[Object]) -> Vec<Object> {
    let mut frames: Vec<_> = objects
        .iter()
        .filter(|o| {
            matches!(o.kind.as_str(), "frame" | "section")
                && o.parent_id.is_none()
                && o.data["hidden"] != true
                && o.data["libraryMember"]["namespace"] != "workanything.library-member.v1"
        })
        .cloned()
        .collect();
    frames.sort_by(|a, b| order(a).total_cmp(&order(b)).then_with(|| a.id.cmp(&b.id)));
    frames
}
fn order(object: &Object) -> f64 {
    if object.data["presentation"]["namespace"] == NAMESPACE {
        object.data["presentation"]["order"]
            .as_f64()
            .unwrap_or(object.z)
    } else {
        object.z
    }
}

#[derive(Default)]
pub struct Presentation {
    pub open: bool,
    pub active: bool,
    selected: BTreeSet<String>,
    sequence: Vec<String>,
    position: usize,
    follow: String,
    published: String,
    focused: String,
    scope: String,
    view: CanvasView,
    error: String,
    fullscreen: bool,
}
impl Presentation {
    pub fn reset(&mut self, ctx: &Context, session: Option<&mut DocumentSession>) {
        if let Some(session) = session {
            session.presence(json!({"presentation":{"active":false}}));
        }
        if self.fullscreen {
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(false));
        }
        *self = Self::default();
    }
    pub fn show(
        &mut self,
        ctx: &Context,
        session: &mut DocumentSession,
        content: &mut Content,
        settings: &Settings,
    ) -> Option<Vec<String>> {
        if self.scope != session.canvas_id() {
            self.reset(ctx, None);
            self.scope = session.canvas_id().into();
        }
        let objects = session.status().objects.clone();
        let frames = frames(&objects);
        let mut export = None;
        let valid: BTreeSet<_> = frames.iter().map(|o| o.id.clone()).collect();
        self.selected.retain(|id| valid.contains(id));
        self.sequence.retain(|id| valid.contains(id));
        if self.active && self.sequence.is_empty() && self.follow.is_empty() {
            self.active = false;
            self.error = "발표할 프레임이 삭제되어 발표를 종료했습니다".into();
        }
        if self.open {
            let mut open = self.open;
            egui::Window::new("발표 프레임").open(&mut open).default_width(460.).show(ctx,|ui|{
                ui.label("최상위 프레임·섹션을 순서대로 발표합니다. 내용은 같은 문서에서 실시간 갱신됩니다.");
                if !self.error.is_empty(){ui.colored_label(egui::Color32::DARK_RED,&self.error);}
                let mut reordered=None;
                for(index,frame)in frames.iter().enumerate(){ui.push_id(&frame.id,|ui|{ui.horizontal(|ui|{
                    let mut selected=self.selected.contains(&frame.id);if ui.checkbox(&mut selected,&frame.title).changed(){if selected{self.selected.insert(frame.id.clone());}else{self.selected.remove(&frame.id);}}
                    if ui.add_enabled(session.editable()&&index>0,egui::Button::new("↑")).clicked(){let mut ids:Vec<_>=frames.iter().map(|o|o.id.clone()).collect();ids.swap(index,index-1);reordered=Some(ids);}
                    if ui.add_enabled(session.editable()&&index+1<frames.len(),egui::Button::new("↓")).clicked(){let mut ids:Vec<_>=frames.iter().map(|o|o.id.clone()).collect();ids.swap(index,index+1);reordered=Some(ids);}
                    if ui.small_button("링크 복사").clicked(){let mut url=url::Url::parse(session.api().endpoint()).unwrap();let mut params=url::form_urlencoded::Serializer::new(String::new());params.append_pair("canvas",session.canvas_id()).append_pair("frame",&frame.id).append_pair("present","1");url.set_fragment(Some(&params.finish()));ctx.copy_text(url.to_string());}
                });});}
                if let Some(ids)=reordered {let result=(||{let mut ops=Vec::new();for(index,id)in ids.iter().enumerate(){let object=objects.iter().find(|o|&o.id==id).unwrap();if !object.data["presentation"].is_null()&&object.data["presentation"]["namespace"]!=NAMESPACE{return Err("기존 presentation 원문과 namespace가 달라 보존했습니다".into());}let mut data=object.data.clone();data["presentation"]["namespace"]=json!(NAMESPACE);data["presentation"]["order"]=json!(index);ops.push(crate::canvas::patch(id,"data",data));}session.execute(ops).map_err(|e|e.to_string())})();if let Err(e)=result{self.error=e;}}
                let ids:Vec<_>=frames.iter().filter(|o|self.selected.is_empty()||self.selected.contains(&o.id)).filter(|o|o.data["presentation"]["excluded"]!=true).map(|o|o.id.clone()).collect();
                ui.horizontal(|ui|{if ui.add_enabled(!ids.is_empty(),egui::Button::new("발표 시작")).clicked(){self.sequence=ids.clone();self.position=0;self.active=true;self.follow.clear();self.focused.clear();}
if ui.add_enabled(!ids.is_empty(),egui::Button::new("페이지별 PDF")).clicked(){export=Some(ids);}});
                ui.separator();ui.label("발표자 따라가기");
                for peer in &session.status().peers {if peer["presentation"]["active"]==true&&ui.button(peer["name"].as_str().unwrap_or("참여자")).clicked(){self.follow=peer["clientId"].as_str().unwrap_or("").into();self.active=true;self.focused.clear();}}
                if frames.is_empty(){ui.label("캔버스에 최상위 프레임 또는 섹션을 추가하세요.");}
            });
            self.open = open;
        }
        if self.active {
            let target = if self.follow.is_empty() {
                self.position = self.position.min(self.sequence.len().saturating_sub(1));
                self.sequence.get(self.position).cloned()
            } else {
                session
                    .status()
                    .peers
                    .iter()
                    .find(|p| {
                        p["clientId"].as_str() == Some(&self.follow)
                            && p["presentation"]["active"] == true
                    })
                    .and_then(|p| p["presentation"]["frameId"].as_str())
                    .map(str::to_owned)
            };
            if let Some(frame) = target
                .as_ref()
                .and_then(|id| frames.iter().find(|f| &f.id == id))
            {
                let descendants =
                    crate::selection::subtree(&objects, &BTreeSet::from([frame.id.clone()]));
                let slide: Vec<_> = objects
                    .iter()
                    .filter(|o| descendants.contains(&o.id))
                    .cloned()
                    .collect();
                if self.focused != frame.id {
                    self.view.scene = egui::Rect::from_min_size(
                        egui::pos2(frame.x as f32, frame.y as f32),
                        egui::vec2(frame.width as f32, frame.height as f32),
                    )
                    .expand(16.);
                    self.focused = frame.id.clone();
                }
                if self.follow.is_empty() && self.published != frame.id {
                    session.presence(json!({"presentation":{"active":true,"frameId":frame.id}}));
                    self.published = frame.id.clone();
                }
                let mut exit = false;
                egui::Modal::new(egui::Id::new("presentation-stage")).show(ctx, |ui| {
                    ui.set_min_size(
                        (ctx.content_rect().size() - egui::vec2(48., 48.))
                            .max(egui::vec2(400., 300.)),
                    );
                    ui.horizontal(|ui| {
                        ui.heading(&frame.title);
                        if self.follow.is_empty() {
                            if ui
                                .add_enabled(self.position > 0, egui::Button::new("이전"))
                                .clicked()
                            {
                                self.position -= 1;
                            }
                            ui.label(format!("{} / {}", self.position + 1, self.sequence.len()));
                            if ui
                                .add_enabled(
                                    self.position + 1 < self.sequence.len(),
                                    egui::Button::new("다음"),
                                )
                                .clicked()
                            {
                                self.position += 1;
                            }
                        } else {
                            ui.label("발표자를 따라가는 중");
                        }
                        if ui.checkbox(&mut self.fullscreen, "전체 화면").changed() {
                            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(
                                self.fullscreen,
                            ));
                        }
                        if ui.button("발표 종료 · Esc").clicked() {
                            exit = true;
                        }
                    });
                    self.view.show(
                        ui,
                        &slide,
                        content,
                        settings,
                        false,
                        &format!(
                            "{}:{}:{}",
                            frame.id,
                            session.status().revision,
                            session.status().document_generation
                        ),
                    );
                });
                if !ctx.wants_keyboard_input() {
                    if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
                        exit = true;
                    }
                    if self.follow.is_empty() {
                        if ctx.input(|i| {
                            i.key_pressed(egui::Key::ArrowRight)
                                || i.key_pressed(egui::Key::PageDown)
                        }) {
                            self.position = (self.position + 1).min(self.sequence.len() - 1);
                        }
                        if ctx.input(|i| {
                            i.key_pressed(egui::Key::ArrowLeft) || i.key_pressed(egui::Key::PageUp)
                        }) {
                            self.position = self.position.saturating_sub(1);
                        }
                    }
                }
                if exit {
                    self.reset(ctx, Some(session));
                }
            } else {
                self.active = false;
                self.follow.clear();
                self.error = "발표자가 종료했거나 프레임에 접근할 수 없습니다".into();
            }
        }
        if !self.active && !self.published.is_empty() {
            session.presence(json!({"presentation":{"active":false}}));
            self.published.clear();
            if self.fullscreen {
                ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(false));
                self.fullscreen = false;
            }
        }
        export
    }
}
