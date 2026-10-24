use crate::{
    content::{self, Content},
    settings::Settings,
};
use egui::{pos2, vec2, Color32, Rect, Sense, Stroke, StrokeKind, Ui};
use serde_json::json;
use std::{
    borrow::Cow,
    collections::{BTreeSet, HashMap, HashSet},
};
use wa_core::{Object, Operation};
#[cfg(test)]
#[path = "canvas_bench.rs"]
mod canvas_bench;
#[path = "path_edit.rs"]
mod path_edit;

pub struct CanvasView {
    pub selection: BTreeSet<String>,
    pub scene: Rect,
    dragging: HashMap<String, (f64, f64, f64, f64)>,
    pub editing: Option<String>,
    pub tool: Tool,
    ink: Vec<wa_canvas::Point>,
    marquee: Option<egui::Pos2>,
    connector: Option<String>,
    rendered: Vec<Object>,
    native: wa_canvas::NativeRenderScene,
    native_key: String,
    native_sources: Vec<Object>,
    native_error: Option<String>,
    visibility_generation: Option<String>,
    visibility_hits: Vec<wa_canvas::NativeHitRegion>,
    visibility_raw_ids: HashSet<String>,
    visibility_scene: Option<Rect>,
    visibility_sources: HashSet<String>,
    pub derived: Vec<Object>,
    pub peers: Vec<serde_json::Value>,
    pub presence: serde_json::Value,
    pub navigated: bool,
    path_editor: path_edit::PathEditor,
}
#[derive(Clone, Copy, Default, PartialEq)]
pub enum Tool {
    #[default]
    Select,
    Pen,
    Connector,
}
impl Default for CanvasView {
    fn default() -> Self {
        Self {
            selection: BTreeSet::new(),
            scene: Rect::from_min_size(pos2(-40.0, -40.0), vec2(1100.0, 760.0)),
            dragging: HashMap::new(),
            editing: None,
            tool: Tool::Select,
            ink: Vec::new(),
            marquee: None,
            connector: None,
            rendered: Vec::new(),
            native: wa_canvas::NativeRenderScene::default(),
            native_key: String::new(),
            native_sources: Vec::new(),
            native_error: None,
            visibility_generation: None,
            visibility_hits: Vec::new(),
            visibility_raw_ids: HashSet::new(),
            visibility_scene: None,
            visibility_sources: HashSet::new(),
            derived: Vec::new(),
            peers: Vec::new(),
            presence: serde_json::Value::Null,
            navigated: false,
            path_editor: Default::default(),
        }
    }
}
pub fn patch(id: &str, key: &str, value: serde_json::Value) -> Operation {
    Operation::Patch {
        id: id.into(),
        changes: serde_json::Map::from_iter([(key.into(), value)]),
    }
}
impl CanvasView {
    pub fn take_path_command(&mut self) -> Option<Vec<Operation>> {
        self.path_editor.take_command()
    }
    pub fn set_path_error(&mut self, error: String) {
        self.path_editor.error = Some(error);
    }
    pub fn visible_source_ids(&mut self, objects: &[Object], generation: &str) -> HashSet<String> {
        if self.visibility_generation.as_deref() != Some(generation) {
            self.visibility_hits = wa_canvas::native_hit_regions(objects).unwrap_or_default();
            self.visibility_raw_ids = objects.iter().map(|object| object.id.clone()).collect();
            self.visibility_generation = Some(generation.into());
            self.visibility_scene = None;
        }
        if self.visibility_scene == Some(self.scene) {
            return self.visibility_sources.clone();
        }
        let raw = &self.visibility_raw_ids;
        let mut visible = HashSet::new();
        for hit in &self.visibility_hits {
            let mut bounds =
                content::native_rect(wa_canvas::transform_bounds(hit.bounds, hit.transform));
            for clip in &hit.clips {
                bounds = bounds.intersect(content::native_rect(wa_canvas::transform_bounds(
                    clip.bounds,
                    clip.transform,
                )));
            }
            if !bounds.is_positive() || !self.scene.intersects(bounds) {
                continue;
            }
            if raw.contains(hit.id.as_str()) {
                visible.insert(hit.id.clone());
            }
            if raw.contains(hit.source_id.as_str()) {
                visible.insert(hit.source_id.clone());
            }
            if let Some(root) = raw_source_prefix(&hit.id, raw) {
                visible.insert(root.to_owned());
            }
        }
        self.visibility_sources = visible.clone();
        self.visibility_scene = Some(self.scene);
        visible
    }
    pub fn cancel_interaction(&mut self) {
        self.ink.clear();
        self.marquee = None;
        self.connector = None;
        self.dragging.clear();
        self.editing = None;
        self.tool = Tool::Select;
        self.path_editor.cancel();
    }
    pub fn fit(&mut self, objects: &[Object]) {
        let mut bounds = Rect::NOTHING;
        for o in objects {
            bounds = bounds.union(rect(o));
        }
        if bounds.is_positive() {
            self.scene = bounds.expand(60.0);
        }
    }
    pub fn focus(&mut self, o: &Object) {
        self.selection = BTreeSet::from([o.id.clone()]);
        self.scene = rect(o).expand(120.0);
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        objects: &[Object],
        content: &mut Content,
        settings: &Settings,
        editable: bool,
        generation: &str,
    ) -> Vec<Operation> {
        let mut ops = Vec::new();
        content.poll_widget_rasters();
        // Raw ids and native hit ids are queried for every displayed object.
        // Keep those lookups linear per frame, including offscreen objects.
        let raw_by_id: HashMap<_, _> = objects
            .iter()
            .map(|object| (object.id.as_str(), object))
            .collect();
        self.selection
            .retain(|id| raw_by_id.contains_key(id.as_str()));
        self.dragging
            .retain(|id, _| raw_by_id.contains_key(id.as_str()));
        if !editable {
            self.cancel_interaction();
        }
        let path_preview = self.path_editor.preview(objects);
        let fast_drag = content.background_rendering()
            && crate::selection::roots(objects, &self.selection)
                .iter()
                .all(|object| object.parent_id.is_none())
            && self.dragging.iter().all(|(id, (_, _, w, h))| {
                raw_by_id
                    .get(id.as_str())
                    .is_some_and(|object| object.width == *w && object.height == *h)
            });
        let no_drag = HashMap::new();
        let render_drag = if fast_drag { &no_drag } else { &self.dragging };
        let native_key = format!(
            "{generation}:{:?}:{:?}:{:?}:{:?}:{:?}",
            content.scene_revision(),
            render_drag,
            self.derived,
            content.material_bounds,
            path_preview
        );
        if self.native_key != native_key {
            let prepare = || {
                let mut drawing = objects.to_vec();
                for object in &mut drawing {
                    if let Some(preview) = path_preview
                        .as_ref()
                        .filter(|preview| preview.id == object.id)
                    {
                        *object = preview.clone();
                    }
                    if let Some((x, y, w, h)) = render_drag.get(&object.id) {
                        object.x = *x;
                        object.y = *y;
                        object.width = *w;
                        object.height = *h;
                    }
                }
                drawing
            };
            if let Some(result) =
                content.prepared_plan(ui.ctx(), &native_key, prepare, &self.derived)
            {
                self.rendered = result.rendered;
                self.native_sources = result.objects;
                match result.scene {
                    Ok(plan) => {
                        self.native = plan;
                        self.native_error = None;
                    }
                    Err(error) => {
                        self.native = Default::default();
                        self.native_error = Some(error);
                    }
                }
                self.native_key = native_key;
            }
        }
        let shifts = if content.background_rendering() {
            root_preview_shifts(
                &self.native_sources,
                objects,
                if fast_drag { &self.dragging } else { &no_drag },
            )
        } else {
            HashMap::new()
        };
        let shifted_hits = preview_hits(&self.native.hits, &shifts);
        let draw_hits = shifted_hits.as_ref();
        let mut hits_by_id = HashMap::with_capacity(draw_hits.len());
        for hit in draw_hits {
            // Match the former first-hit search if a render boundary repeats
            // an id. Paint and interaction order still use the original slice.
            hits_by_id.entry(hit.id.as_str()).or_insert(hit);
        }
        if let Some(error) = &self.native_error {
            ui.colored_label(Color32::DARK_RED, error);
        }
        if let Some(error) = &self.path_editor.error {
            ui.colored_label(Color32::DARK_RED, error);
        }
        if self.native.widgets.iter().any(|widget| {
            widget.requires_composite && self.scene.intersects(content::native_rect(widget.bounds))
        }) {
            if let Some(error) = content.widget_composite_error() {
                ui.colored_label(Color32::DARK_RED, error);
            } else {
                ui.small("일반 위젯의 그룹 효과를 실제 native 픽셀로 합성하는 중입니다.");
            }
        }
        let mut scene = self.scene;
        let scene_response=egui::Scene::new()
            .zoom_range(0.1..=4.0)
            .drag_pan_buttons(egui::DragPanButtons::MIDDLE | egui::DragPanButtons::SECONDARY)
            .show(ui, &mut scene, |ui| {
                let visible = ui.clip_rect();
                content.update_widget_scale(ui);
                let transform=ui.ctx().layer_transform_to_global(ui.layer_id()).unwrap_or_default();
                let cursor=if ui.rect_contains_pointer(visible){ui.ctx().pointer_latest_pos().map(|p|transform.inverse()*p)}else{None};
                self.presence=json!({"cursor":cursor.map(|p|json!({"x":p.x,"y":p.y})),"selection":self.selection.iter().take(128).collect::<Vec<_>>(),"editing":self.editing,"camera":{"x":-visible.min.x*transform.scaling,"y":-visible.min.y*transform.scaling,"zoom":transform.scaling,"width":visible.width()*transform.scaling,"height":visible.height()*transform.scaling}});
                let background = ui.interact(
                    visible,
                    ui.id().with("canvas-background"),
                    Sense::click_and_drag(),
                );
                if background.clicked(){
                    if self.tool==Tool::Select&&!ui.input(|i|i.modifiers.shift){self.selection.clear();}
                    if self.tool==Tool::Pen&&editable{if let Some(p)=background.interact_pointer_pos(){let point=wa_canvas::Point{x:p.x as f64,y:p.y as f64};if let Ok(object)=wa_canvas::ink_object(&[point,wa_canvas::Point{x:point.x+0.01,y:point.y}],"#2559d6",3.,objects.len()as f64){ops.push(Operation::Create{object});}}}
                }
                if background.drag_started() {
                    if let Some(point) = background.interact_pointer_pos() {
                        if self.tool == Tool::Pen && editable {
                            self.ink = vec![wa_canvas::Point {
                                x: point.x as f64,
                                y: point.y as f64,
                            }];
                        } else if self.tool == Tool::Select {
                            self.marquee = Some(point);
                        }
                    }
                }
                if background.dragged() {
                    if let Some(point) = background.interact_pointer_pos() {
                        if self.tool == Tool::Pen && editable && self.ink.len() < 2048 {
                            self.ink.push(wa_canvas::Point {
                                x: point.x as f64,
                                y: point.y as f64,
                            });
                        }
                        if let Some(start) = self.marquee {
                            let area = Rect::from_two_pos(start, point);
                            ui.painter().rect(
                                area,
                                0.0,
                                Color32::from_rgba_unmultiplied(37, 89, 214, 20),
                                Stroke::new(1.0, Color32::from_rgb(37, 89, 214)),
                                StrokeKind::Inside,
                            );
                            self.selection = self
                                .rendered
                                .iter()
                                .filter(|o| {
                                    area.intersects(hits_by_id.get(o.id.as_str()).map(|hit|content::native_rect(wa_canvas::transform_bounds(hit.bounds,hit.transform))).unwrap_or_else(||rect(o)))
                                        && raw_by_id.contains_key(o.id.as_str())
                                })
                                .map(|o| o.id.clone())
                                .collect();
                        }
                    }
                }
                if background.drag_stopped() {
                    if self.tool == Tool::Pen && editable && !self.ink.is_empty() {
                        if let Ok(object) =
                            wa_canvas::ink_object(&self.ink, "#2559d6", 3.0, objects.len() as f64)
                        {
                            ops.push(Operation::Create { object });
                        }
                        self.ink.clear();
                    }
                    self.marquee = None;
                }
                for line in self.ink.windows(2) {
                    ui.painter().line_segment(
                        [
                            pos2(line[0].x as f32, line[0].y as f32),
                            pos2(line[1].x as f32, line[1].y as f32),
                        ],
                        Stroke::new(3.0, Color32::from_rgb(37, 89, 214)),
                    );
                }
                if settings.grid {
                    let step = 40.0;
                    let min = visible.min / step;
                    let max = visible.max / step;
                    if (max.x - min.x) * (max.y - min.y) < 10000.0 {
                        for x in (min.x.floor() as i32)..=(max.x.ceil() as i32) {
                            for y in (min.y.floor() as i32)..=(max.y.ceil() as i32) {
                                ui.painter().circle_filled(
                                    pos2(x as f32 * step, y as f32 * step),
                                    0.8,
                                    Color32::from_gray(if settings.dark { 65 } else { 215 }),
                                );
                            }
                        }
                    }
                }
                for item in &self.native.paint_order {
                    match *item {
                        wa_canvas::NativePaintItem::Layer(index) => content.paint_layer_at(ui,&self.native.layers[index],index,shifts.get(&self.native.layers[index].root_id).copied().unwrap_or_default()),
                        wa_canvas::NativePaintItem::Widget(index) => {
                            let shifted=shift_widget(&self.native.widgets[index],&shifts);let widget=shifted.as_ref().unwrap_or(&self.native.widgets[index]);
                            if !visible.intersects(content::native_rect(widget.bounds)){continue;}
                            if widget.object.data["__nativeOverlay"]==true {
                                if let Some((texture,bounds))=content.material_textures.get(&widget.object.id).zip(content.material_bounds.get(&widget.object.id)) {
                                    ui.painter().image(texture.id(),content::native_rect(*bounds),Rect::from_min_max(pos2(0.,0.),pos2(1.,1.)),Color32::WHITE);
                                }
                            } else if widget.object.kind=="connector" {
                                let line=wa_canvas::connector_geometry(&widget.object,&self.rendered);
                                let a=pos2(line.start.x as f32,line.start.y as f32);let b=pos2(line.end.x as f32,line.end.y as f32);let middle=(a.x+b.x)/2.;
                                ui.painter().add(egui::epaint::CubicBezierShape::from_points_stroke([a,pos2(middle,a.y),pos2(middle,b.y),b],false,Color32::TRANSPARENT,Stroke::new(2.,content::color(&widget.object.color))));
                                ui.painter().text(pos2(line.label.x as f32,line.label.y as f32),egui::Align2::CENTER_BOTTOM,&widget.object.text,egui::FontId::proportional(14.),content::color(&widget.object.color));
                            } else { content.paint_widget(ui,widget); }
                        }
                    }
                }
                for o in self.rendered.iter().chain(&self.derived) {
                    let raw = raw_by_id.get(o.id.as_str()).copied();
                    let target_id = raw
                        .map(|v| v.id.as_str())
                        .unwrap_or_else(|| raw_object_prefix(&o.id, &raw_by_id).map(|raw|raw.id.as_str()).unwrap_or(&o.id));
                    if o.data["hidden"].as_bool() == Some(true) {
                        continue;
                    }
                    let hit=hits_by_id.get(o.id.as_str()).copied();
                    let mut bounds = hit.map(|hit|content::native_rect(wa_canvas::transform_bounds(hit.bounds,hit.transform))).unwrap_or_else(||rect(o));
                    if o.kind == "connector" {
                        let line = wa_canvas::connector_geometry(o, &self.rendered);
                        bounds = Rect::from_two_pos(
                            pos2(line.start.x as f32, line.start.y as f32),
                            pos2(line.end.x as f32, line.end.y as f32),
                        )
                        .expand(8.0);
                    }
                    let selected = self.selection.contains(&o.id);
                    if !visible.intersects(bounds) {
                        continue;
                    }
                    let locked = o.data["locked"].as_bool() == Some(true)
                        || raw.is_none()
                        || self.path_editor.active()
                        || self.tool != Tool::Select;
                    let pointer_inside=ui.input(|i|i.pointer.interact_pos()).map(|point|transform.inverse()*point).is_none_or(|point|hit.is_none_or(|hit|hit.contains(wa_canvas::Point{x:point.x as f64,y:point.y as f64})));
                    let response = ui.interact(
                        bounds,
                        ui.id().with(&o.id),
                        if self.tool == Tool::Pen || (!pointer_inside&&!self.dragging.contains_key(&o.id)) {
                            Sense::hover()
                        } else {
                            Sense::click_and_drag()
                        },
                    );
                    if response.clicked() {
                        if self.tool == Tool::Connector && editable {
                            if let Some(from) = self.connector.take() {
                                if from != target_id {
                                    let object = Object {
                                        id: uuid::Uuid::new_v4().to_string(),
                                        kind: "connector".into(),
                                        title: "연결선".into(),
                                        x: o.x,
                                        y: o.y,
                                        width: 100.0,
                                        height: 100.0,
                                        z: objects.len() as f64,
                                        color: "#606b7b".into(),
                                        parent_id: None,
                                        text: String::new(),
                                        data: json!({"fromId":from,"toId":target_id}),
                                        content_version: 1,
                                    };
                                    ops.push(Operation::Create { object });
                                    self.tool = Tool::Select;
                                }
                            } else {
                                self.connector = Some(target_id.into());
                            }
                        }
                        if ui.input(|i| i.modifiers.shift) {
                            if !self.selection.insert(target_id.into()) {
                                self.selection.remove(target_id);
                            }
                        } else {
                            self.selection = BTreeSet::from([target_id.into()]);
                        }
                    }
                    if response.double_clicked() {
                        self.editing = Some(o.id.clone());
                        self.selection = BTreeSet::from([o.id.clone()]);
                    }
                    if editable && !locked && response.drag_started() {
                        if !selected {
                            self.selection = BTreeSet::from([o.id.clone()]);
                        }
                        let ids = crate::selection::subtree(objects, &self.selection);
                        for item in objects.iter().filter(|item| ids.contains(&item.id)) {
                            self.dragging
                                .insert(item.id.clone(), (item.x, item.y, item.width, item.height));
                        }
                    }
                    if editable && !locked && response.dragged() {
                        let delta = response.total_drag_delta().unwrap_or_default();
                        let grid = if settings.snap&&!ui.input(|i|i.modifiers.alt) { 8.0 } else { 1.0 };
                        let positions=drag_positions(objects,&self.selection,draw_hits,f64::from(delta.x),f64::from(delta.y),grid);
                        self.dragging.extend(positions);
                    }
                    if response.drag_stopped() && editable {
                        for (id, (x, y, _, _)) in self.dragging.drain() {
                            ops.push(Operation::Patch {
                                id,
                                changes: serde_json::from_value(json!({"x":x,"y":y})).unwrap(),
                            });
                        }
                    }
                    if selected {
                        if let Some(hit)=hit { paint_outline(ui,hit,Stroke::new(2.,Color32::from_rgb(37,89,214))); }
                        else { ui.painter().rect_stroke(bounds,0.,Stroke::new(2.,Color32::from_rgb(37,89,214)),StrokeKind::Inside); }
                    }
                    if selected && editable && !locked {
                        let corner=hit.map(|hit|{let p=hit.transform.point(wa_canvas::Point{x:o.width,y:o.height});pos2(p.x as f32,p.y as f32)}).unwrap_or(bounds.max);
                        let handle = Rect::from_center_size(corner, vec2(12.0, 12.0));
                        ui.painter()
                            .rect_filled(handle, 1.0, Color32::from_rgb(37, 89, 214));
                        let resize =
                            ui.interact(handle, ui.id().with((&o.id, "resize")), Sense::drag());
                        if resize.dragged() {
                            let d = resize.total_drag_delta().unwrap_or_default();
                            let d=hit.and_then(|hit|hit.transform.inverse()).map(|inverse|{let a=inverse.point(wa_canvas::Point{x:0.,y:0.});let b=inverse.point(wa_canvas::Point{x:d.x as f64,y:d.y as f64});(b.x-a.x,b.y-a.y)}).unwrap_or((d.x as f64,d.y as f64));
                            let raw=raw.unwrap();
                            self.dragging.insert(o.id.clone(),(raw.x,raw.y,(raw.width+d.0).max(1.),(raw.height+d.1).max(1.)));
                        }
                        if resize.drag_stopped() {
                            if let Some((_, _, w, h)) = self.dragging.remove(&o.id) {
                                ops.push(Operation::Patch {
                                    id: o.id.clone(),
                                    changes: serde_json::from_value(json!({"width":w,"height":h}))
                                        .unwrap(),
                                });
                            }
                        }
                    }
                }
                if editable&&self.tool==Tool::Select {
                    let grid=if settings.snap&&!ui.input(|input|input.modifiers.alt){8.}else{1.};
                    ops.extend(self.path_editor.show(ui,objects,&self.selection,draw_hits,grid));
                    if self.path_editor.active(){self.dragging.clear();}
                }
                for peer in &self.peers {
                    let color=content::color(peer["color"].as_str().unwrap_or("#8855bb"));
                    for id in peer["selection"].as_array().into_iter().flatten().filter_map(|v|v.as_str()) {
                        if let Some(hit)=hits_by_id.get(id){paint_outline(ui,hit,Stroke::new(1.5,color));}
                    }
                    if let Some((x,y))=peer["cursor"]["x"].as_f64().zip(peer["cursor"]["y"].as_f64()){
                        let point=pos2(x as f32,y as f32);if visible.contains(point){let scale=1./transform.scaling;ui.painter().add(egui::Shape::convex_polygon(vec![point,point+vec2(0.,15.)*scale,point+vec2(5.,10.)*scale,point+vec2(12.,10.)*scale],color,Stroke::NONE));ui.painter().text(point+vec2(12.,12.)*scale,egui::Align2::LEFT_TOP,peer["name"].as_str().unwrap_or("참여자"),egui::FontId::proportional(12.*scale),color);}
                    }
                }
            });
        self.navigated = scene_response.response.changed();
        self.scene = scene;
        ops
    }
}
fn raw_source_prefix<'a>(id: &'a str, raw: &HashSet<String>) -> Option<&'a str> {
    id.rmatch_indices('/')
        .map(|(end, _)| &id[..end])
        .find(|prefix| raw.contains(*prefix))
}
fn raw_object_prefix<'a>(id: &str, raw: &HashMap<&str, &'a Object>) -> Option<&'a Object> {
    id.rmatch_indices('/')
        .find_map(|(end, _)| raw.get(&id[..end]).copied())
}
fn preview_hits<'a>(
    hits: &'a [wa_canvas::NativeHitRegion],
    shifts: &HashMap<String, egui::Vec2>,
) -> Cow<'a, [wa_canvas::NativeHitRegion]> {
    if shifts.is_empty() {
        return Cow::Borrowed(hits);
    }
    Cow::Owned(
        hits.iter()
            .cloned()
            .map(|mut hit| {
                if let Some(delta) = shifts.get(&hit.source_id).or_else(|| shifts.get(&hit.id)) {
                    let shift =
                        wa_canvas::Affine::translate(f64::from(delta.x), f64::from(delta.y));
                    hit.transform = hit.transform.then(shift);
                    for clip in &mut hit.clips {
                        clip.transform = clip.transform.then(shift);
                    }
                }
                hit
            })
            .collect(),
    )
}
fn root_preview_shifts(
    previous: &[Object],
    current: &[Object],
    drag: &HashMap<String, (f64, f64, f64, f64)>,
) -> HashMap<String, egui::Vec2> {
    let by_id: HashMap<_, _> = previous
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let now: HashMap<_, _> = current
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    let mut roots = HashMap::new();
    for old in previous.iter().filter(|object| object.parent_id.is_none()) {
        let Some(new) = now.get(old.id.as_str()).filter(|new| {
            new.parent_id.is_none() && new.width == old.width && new.height == old.height
        }) else {
            continue;
        };
        let (x, y, _, _) = drag
            .get(&old.id)
            .copied()
            .unwrap_or((new.x, new.y, new.width, new.height));
        let delta = egui::vec2((x - old.x) as f32, (y - old.y) as f32);
        if delta != egui::Vec2::ZERO {
            roots.insert(old.id.clone(), delta);
        }
    }
    if roots.is_empty() {
        return HashMap::new();
    }
    let mut shifts = HashMap::new();
    for object in previous {
        let mut root = object;
        for _ in 0..64 {
            match root.parent_id.as_deref().and_then(|id| by_id.get(id)) {
                Some(parent) => root = parent,
                None => break,
            }
        }
        if let Some(delta) = roots.get(&root.id) {
            shifts.insert(object.id.clone(), *delta);
        }
    }
    shifts
}
fn shift_widget(
    widget: &wa_canvas::NativeWidgetBoundary,
    shifts: &HashMap<String, egui::Vec2>,
) -> Option<wa_canvas::NativeWidgetBoundary> {
    let delta = shifts
        .get(&widget.source_id)
        .or_else(|| shifts.get(&widget.object.id))?;
    let mut widget = widget.clone();
    let transform = wa_canvas::Affine::translate(f64::from(delta.x), f64::from(delta.y));
    widget.world_transform = widget.world_transform.then(transform);
    widget.bounds = [
        widget.bounds[0] + f64::from(delta.x),
        widget.bounds[1] + f64::from(delta.y),
        widget.bounds[2] + f64::from(delta.x),
        widget.bounds[3] + f64::from(delta.y),
    ];
    for clip in &mut widget.clip_chain {
        clip.transform = clip.transform.then(transform);
    }
    Some(widget)
}
fn parent_drag_delta(
    object: &Object,
    objects: &[Object],
    hits: &[wa_canvas::NativeHitRegion],
    dx: f64,
    dy: f64,
) -> (f64, f64) {
    let parent = objects
        .iter()
        .find(|raw| raw.id == object.id)
        .and_then(|raw| raw.parent_id.as_deref());
    if let Some(inverse) = parent
        .and_then(|id| hits.iter().find(|hit| hit.id == id))
        .and_then(|hit| hit.transform.inverse())
    {
        let a = inverse.point(wa_canvas::Point { x: 0., y: 0. });
        let b = inverse.point(wa_canvas::Point { x: dx, y: dy });
        (b.x - a.x, b.y - a.y)
    } else {
        (dx, dy)
    }
}
fn drag_positions(
    objects: &[Object],
    selection: &BTreeSet<String>,
    hits: &[wa_canvas::NativeHitRegion],
    dx: f64,
    dy: f64,
    grid: f64,
) -> HashMap<String, (f64, f64, f64, f64)> {
    let ids = crate::selection::subtree(objects, selection);
    let index: HashMap<_, _> = objects
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    objects
        .iter()
        .filter(|object| ids.contains(&object.id))
        .map(|object| {
            let mut root = object;
            let mut cursor = Some(object);
            for _ in 0..64 {
                let Some(current) = cursor else {
                    break;
                };
                if selection.contains(&current.id) {
                    root = current;
                }
                cursor = current
                    .parent_id
                    .as_deref()
                    .and_then(|id| index.get(id).copied());
            }
            let (dx, dy) = parent_drag_delta(root, objects, hits, dx, dy);
            (
                object.id.clone(),
                (
                    object.x + (dx / grid).round() * grid,
                    object.y + (dy / grid).round() * grid,
                    object.width,
                    object.height,
                ),
            )
        })
        .collect()
}
fn paint_outline(ui: &Ui, hit: &wa_canvas::NativeHitRegion, stroke: Stroke) {
    let points = [
        [hit.bounds[0], hit.bounds[1]],
        [hit.bounds[2], hit.bounds[1]],
        [hit.bounds[2], hit.bounds[3]],
        [hit.bounds[0], hit.bounds[3]],
    ]
    .map(|[x, y]| {
        let p = hit.transform.point(wa_canvas::Point { x, y });
        pos2(p.x as f32, p.y as f32)
    });
    for (a, b) in points
        .into_iter()
        .zip(points.into_iter().cycle().skip(1))
        .take(4)
    {
        ui.painter().line_segment([a, b], stroke);
    }
}
fn rect(o: &Object) -> Rect {
    Rect::from_min_size(
        pos2(o.x as f32, o.y as f32),
        vec2(o.width as f32, o.height as f32),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn object(
        id: &str,
        parent: Option<&str>,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        data: serde_json::Value,
    ) -> Object {
        Object {
            id: id.into(),
            kind: "frame".into(),
            title: id.into(),
            x,
            y,
            width,
            height,
            z: 0.,
            color: "#fff".into(),
            parent_id: parent.map(str::to_owned),
            text: String::new(),
            data,
            content_version: 1,
        }
    }
    #[test]
    fn rotated_ancestor_drag_uses_each_selected_roots_parent_axes_and_moves_descendants_once() {
        let objects = [
            object(
                "parent",
                None,
                100.,
                100.,
                100.,
                100.,
                json!({"rotation":90}),
            ),
            object("child", Some("parent"), 200., 100., 20., 20., json!({})),
            object("grandchild", Some("child"), 205., 105., 5., 5., json!({})),
            object("other", None, 0., 0., 20., 20., json!({})),
        ];
        let hits = wa_canvas::native_hit_regions(&objects).unwrap();
        let moved = drag_positions(
            &objects,
            &BTreeSet::from(["child".into(), "other".into()]),
            &hits,
            10.,
            0.,
            1.,
        );
        assert_eq!(moved["child"], (200., 90., 20., 20.));
        assert_eq!(moved["grandchild"], (205., 95., 5., 5.));
        assert_eq!(moved["other"], (10., 0., 20., 20.));
        let parent = drag_positions(
            &objects,
            &BTreeSet::from(["parent".into(), "child".into()]),
            &hits,
            10.,
            0.,
            1.,
        );
        assert_eq!(parent["parent"].0, 110.);
        assert_eq!(parent["child"].0, 210.);
        assert_eq!(parent["grandchild"].0, 215.);
    }
    #[test]
    fn visibility_uses_transformed_descendants_and_invalidates_by_document_generation() {
        let mut objects = [
            object(
                "parent",
                None,
                100.,
                100.,
                100.,
                100.,
                json!({"rotation":90}),
            ),
            object("child", Some("parent"), 200., 100., 20., 20., json!({})),
        ];
        let mut view = CanvasView {
            scene: Rect::from_min_max(pos2(185., 200.), pos2(205., 220.)),
            ..Default::default()
        };
        assert!(!view.scene.intersects(rect(&objects[1])));
        assert!(view
            .visible_source_ids(&objects, "canvas:1")
            .contains("child"));
        assert!(view
            .visible_source_ids(&objects, "canvas:1")
            .contains("child"));
        let prior_scene = view.scene;
        view.scene = Rect::from_min_max(pos2(1000., 1000.), pos2(1100., 1100.));
        assert!(view.visible_source_ids(&objects, "canvas:1").is_empty());
        view.scene = prior_scene;
        assert!(view
            .visible_source_ids(&objects, "canvas:1")
            .contains("child"));
        objects[0].data["design"] = json!({"layout":{"clip":true}});
        assert!(!view
            .visible_source_ids(&objects, "canvas:2")
            .contains("child"));
    }

    #[test]
    fn virtual_source_lookup_matches_longest_raw_prefix_without_confusing_slash_ids() {
        let raw: HashSet<String> = ["a", "a/b", "a/bc", "a/b/c/d", "가/나"]
            .into_iter()
            .map(str::to_owned)
            .collect();
        for id in [
            "a",
            "a/b",
            "a/b/c",
            "a/bc/child",
            "a/b/c/d/child",
            "a/bc-extra/child",
            "가/나/child",
            "unrelated/child",
        ] {
            let previous = raw
                .iter()
                .filter(|raw| {
                    id.strip_prefix(raw.as_str())
                        .is_some_and(|suffix| suffix.starts_with('/'))
                })
                .max_by_key(|raw| raw.len())
                .map(String::as_str);
            assert_eq!(raw_source_prefix(id, &raw), previous, "{id}");
        }
        let objects: Vec<_> = raw
            .iter()
            .map(|id| object(id, None, 0., 0., 10., 10., json!({})))
            .collect();
        let by_id = objects
            .iter()
            .map(|object| (object.id.as_str(), object))
            .collect();
        for id in ["a", "a/b/c", "a/bc/child", "a/b/c/d/child", "가/나/child"] {
            assert_eq!(
                raw_object_prefix(id, &by_id).map(|object| object.id.as_str()),
                raw_source_prefix(id, &raw),
                "{id}"
            );
        }
    }

    #[test]
    fn preview_hits_borrow_unchanged_geometry_and_shift_clips_without_mutating_source() {
        let objects = [
            object(
                "parent",
                None,
                100.,
                100.,
                100.,
                100.,
                json!({"design":{"layout":{"clip":true}}}),
            ),
            object("child", Some("parent"), 110., 110., 20., 20., json!({})),
        ];
        let hits = wa_canvas::native_hit_regions(&objects).unwrap();
        assert!(matches!(
            preview_hits(&hits, &HashMap::new()),
            Cow::Borrowed(_)
        ));
        let shifts = HashMap::from([("child".into(), vec2(18., 26.))]);
        let preview = preview_hits(&hits, &shifts);
        assert!(matches!(preview, Cow::Owned(_)));
        let before = hits.iter().find(|hit| hit.id == "child").unwrap();
        let after = preview.iter().find(|hit| hit.id == "child").unwrap();
        let p = wa_canvas::Point { x: 0., y: 0. };
        let old = before.transform.point(p);
        let new = after.transform.point(p);
        assert_eq!((new.x - old.x, new.y - old.y), (18., 26.));
        assert!(!before.clips.is_empty());
        for (old, new) in before.clips.iter().zip(&after.clips) {
            let old = old.transform.point(p);
            let new = new.transform.point(p);
            assert_eq!((new.x - old.x, new.y - old.y), (18., 26.));
        }
        assert_eq!(before.transform.point(p), old);
    }
}
