use egui::{Color32, RichText, Ui};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use wa_core::Object;
#[cfg(test)]
#[path = "markdown_api_tests.rs"]
mod markdown_api_tests;
#[path = "markdown_assets.rs"]
mod markdown_assets;
#[path = "render_worker.rs"]
mod render_worker;
#[path = "widget_gpu.rs"]
mod widget_gpu;

struct CachedImage {
    key: String,
    result: Result<egui::TextureHandle, String>,
}
#[derive(Clone)]
struct CachedWidget {
    key: String,
    raster: wa_material::WidgetRaster,
}
#[derive(Clone)]
struct CachedNativeWidget {
    key: String,
    png: Vec<u8>,
}
#[derive(Clone)]
struct ExternalImage {
    identity: String,
    url: String,
    mime: String,
    bytes: Vec<u8>,
    uri: String,
}

#[derive(Default)]
pub struct Content {
    background: bool,
    planner: Option<render_worker::Planner>,
    plan_pending: String,
    raster_worker: Option<render_worker::RasterWorker>,
    raster_pending: HashMap<(bool, String), String>,
    font_inputs: std::sync::Arc<(Vec<wa_canvas::Asset>, Vec<Object>)>,
    markdown: markdown_assets::MarkdownAssets,
    mermaid: HashMap<String, CachedImage>,
    design: HashMap<String, CachedImage>,
    rasterizer: wa_render::Rasterizer,
    fonts_revision: u64,
    assets_revision: u64,
    private_revision: u64,
    private_widgets: HashMap<String, CachedWidget>,
    private_boundary_key: String,
    private_boundaries: Vec<wa_canvas::NativeWidgetBoundary>,
    widget_gpu: Option<widget_gpu::Worker>,
    texture_pixels: HashMap<egui::TextureId, egui::ColorImage>,
    native_widgets: HashMap<String, CachedNativeWidget>,
    widget_pending: HashMap<String, String>,
    widget_errors: HashMap<String, (String, String)>,
    widget_scale: f32,
    text_layouts: HashMap<String, (String, wa_canvas::TextLayout)>,
    pub material_textures: HashMap<String, egui::TextureHandle>,
    pub material_bounds: HashMap<String, [f64; 4]>,
    pub material_covered_ids: HashMap<String, std::collections::HashSet<String>>,
    pub assets: HashMap<String, Result<Vec<u8>, String>>,
    pub requested: std::collections::HashSet<String>,
    pub inflight_assets: std::collections::HashSet<String>,
    pub private_previews: HashMap<String, crate::device_panel::PrivatePreview>,
    external_images: HashMap<String, ExternalImage>,
    external_revision: u64,
    asset_data_uris: HashMap<String, String>,
    asset_last_used: HashMap<String, u64>,
    asset_clock: u64,
}
pub struct PlannedCanvas {
    pub key: String,
    pub scene: Result<wa_canvas::NativeRenderScene, String>,
    pub rendered: Vec<Object>,
    pub objects: Vec<Object>,
}

pub const KINDS: &[(&str, &str)] = &[
    ("sticky", "포스트잇"),
    ("markdown", "기획서"),
    ("code", "코드"),
    ("mermaid", "Mermaid"),
    ("shape", "도형"),
    ("frame", "프레임"),
    ("text", "텍스트"),
    ("path", "경로"),
    ("icon", "아이콘"),
    ("component", "컴포넌트"),
    ("section", "섹션"),
    ("emoji", "이모지"),
    ("image", "이미지"),
    ("table", "표"),
    ("json", "JSON"),
    ("jsonschema", "JSON Schema"),
    ("openapi", "OpenAPI"),
    ("request", "HTTP 요청"),
    ("terminal", "터미널"),
    ("database", "데이터베이스"),
    ("git", "Git 이력"),
    ("workspace", "작업 폴더"),
    ("browser", "브라우저"),
    ("native-window", "외부 창"),
    ("decision", "의사결정"),
    ("board", "작업 보드"),
    ("video", "동영상"),
    ("audio", "오디오"),
    ("pdf", "PDF"),
    ("script", "Script"),
    ("shader", "Shader"),
];
pub fn label(kind: &str) -> &str {
    KINDS
        .iter()
        .find(|(k, _)| *k == kind)
        .map(|(_, v)| *v)
        .unwrap_or(kind)
}
pub fn is_design(kind: &str) -> bool {
    matches!(
        kind,
        "frame" | "shape" | "path" | "text" | "icon" | "component" | "instance"
    )
}
pub fn color(value: &str) -> Color32 {
    match wa_canvas::color_rgba(value, 1.0) {
        Ok(c) => Color32::from_rgba_unmultiplied(
            (c[0] * 255.0).round() as u8,
            (c[1] * 255.0).round() as u8,
            (c[2] * 255.0).round() as u8,
            (c[3] * 255.0).round() as u8,
        ),
        Err(_) => Color32::from_rgb(255, 244, 184),
    }
}
pub fn json_tree(ui: &mut Ui, key: &str, value: &Value) {
    match value {
        Value::Object(map) => {
            egui::CollapsingHeader::new(format!("{key}  {{ {} }}", map.len()))
                .id_salt(key)
                .show(ui, |ui| {
                    for (k, v) in map {
                        ui.push_id(k, |ui| json_tree(ui, k, v));
                    }
                });
        }
        Value::Array(items) => {
            egui::CollapsingHeader::new(format!("{key}  [ {} ]", items.len()))
                .id_salt(key)
                .show(ui, |ui| {
                    for (i, v) in items.iter().enumerate() {
                        ui.push_id(i, |ui| json_tree(ui, &i.to_string(), v));
                    }
                });
        }
        _ => {
            ui.horizontal_wrapped(|ui| {
                ui.strong(key);
                ui.label(value.to_string());
            });
        }
    }
}

impl Content {
    pub fn interactive() -> Self {
        Self {
            background: true,
            ..Default::default()
        }
    }
    pub fn background_rendering(&self) -> bool {
        self.background
    }
    pub fn prepared_plan(
        &mut self,
        ctx: &egui::Context,
        key: &str,
        prepare_objects: impl FnOnce() -> Vec<Object>,
        previews: &[Object],
    ) -> Option<PlannedCanvas> {
        if !self.background {
            let objects = prepare_objects();
            let mut rendered =
                wa_canvas::layout_flattened(&objects).unwrap_or_else(|_| objects.clone());
            rendered.extend(
                objects
                    .iter()
                    .filter(|object| {
                        object.kind == "shader"
                            && object.data["libraryMember"]["namespace"]
                                != "workanything.library-member.v1"
                    })
                    .cloned(),
            );
            let scene = self.render_plan(&objects, previews);
            return Some(PlannedCanvas {
                key: key.into(),
                scene,
                rendered,
                objects,
            });
        }
        if self.planner.is_none() {
            self.planner = Some(Default::default());
        }
        let ready = self
            .planner
            .as_ref()
            .unwrap()
            .take()
            .filter(|result| result.key == key);
        if self.plan_pending != key {
            // A pending plan is polled every UI frame. Only prepare/copy the
            // document when a new key actually needs to enter the mailbox.
            let objects = prepare_objects();
            let snapshot = render_worker::Snapshot::from_content(self);
            self.planner
                .as_ref()
                .unwrap()
                .submit(render_worker::PlanJob {
                    key: key.into(),
                    objects,
                    previews: previews.to_vec(),
                    snapshot,
                    ctx: ctx.clone(),
                });
            self.plan_pending = key.into();
        }
        ready
    }
    fn request_raster(
        &mut self,
        ui: &Ui,
        id: &str,
        key: &str,
        source: render_worker::RasterSource,
        scale: f32,
    ) {
        let mermaid = matches!(&source, render_worker::RasterSource::Mermaid(_));
        let pending = (mermaid, id.to_owned());
        if self
            .raster_pending
            .get(&pending)
            .is_some_and(|old| old == key)
        {
            return;
        }
        let worker = self.raster_worker.get_or_insert_with(Default::default);
        if worker.submit(render_worker::RasterJob {
            id: id.into(),
            key: key.into(),
            source,
            scale,
            fonts: self.font_inputs.clone(),
            revision: self.fonts_revision,
            assets_revision: self.assets_revision,
            ctx: ui.ctx().clone(),
        }) {
            self.raster_pending.insert(pending, key.into());
        }
    }
    fn native_texture(
        &mut self,
        ui: &Ui,
        key: &str,
        bytes: &[u8],
    ) -> Result<egui::TextureHandle, String> {
        let image = image::load_from_memory(bytes)
            .map_err(|e| e.to_string())?
            .to_rgba8();
        let pixels = egui::ColorImage::from_rgba_unmultiplied(
            [image.width() as usize, image.height() as usize],
            image.as_raw(),
        );
        let texture = ui
            .ctx()
            .load_texture(key, pixels.clone(), egui::TextureOptions::LINEAR);
        self.texture_pixels.insert(texture.id(), pixels);
        Ok(texture)
    }

    pub fn poll_widget_rasters(&mut self) {
        if let Some(worker) = &self.raster_worker {
            while let Ok(completed) = worker.rx.try_recv() {
                let pending = (completed.mermaid, completed.id.clone());
                if self.raster_pending.get(&pending) != Some(&completed.key)
                    || completed.revisions != (self.fonts_revision, self.assets_revision)
                {
                    continue;
                }
                self.raster_pending.remove(&pending);
                let result = completed.image.map(|pixels| {
                    let texture = completed.ctx.load_texture(
                        &completed.key,
                        pixels.clone(),
                        egui::TextureOptions::LINEAR,
                    );
                    self.texture_pixels.insert(texture.id(), pixels);
                    texture
                });
                let cache = if completed.mermaid {
                    &mut self.mermaid
                } else {
                    &mut self.design
                };
                cache.insert(
                    completed.id,
                    CachedImage {
                        key: completed.key,
                        result,
                    },
                );
            }
        }
        let markdown_ids = self
            .markdown
            .update_texture_pixels(&mut self.texture_pixels);
        let mut live: std::collections::HashSet<_> = self
            .design
            .values()
            .chain(self.mermaid.values())
            .filter_map(|cached| cached.result.as_ref().ok().map(|texture| texture.id()))
            .collect();
        live.extend(markdown_ids);
        self.texture_pixels.retain(|id, _| live.contains(id));
        if let Some(worker) = &self.widget_gpu {
            while let Ok(completed) = worker.rx.try_recv() {
                if self.widget_pending.get(&completed.id) != Some(&completed.key) {
                    continue;
                }
                self.widget_pending.remove(&completed.id);
                match completed.result {
                    Ok(png) => {
                        self.widget_errors.remove(&completed.id);
                        self.native_widgets.remove(&completed.id);
                        while self.native_widgets.len() >= 64
                            || self
                                .native_widgets
                                .values()
                                .map(|cached| cached.png.len())
                                .sum::<usize>()
                                + png.len()
                                > 32 * 1024 * 1024
                        {
                            let Some(id) = self.native_widgets.keys().next().cloned() else {
                                break;
                            };
                            self.native_widgets.remove(&id);
                        }
                        self.native_widgets.insert(
                            completed.id,
                            CachedNativeWidget {
                                key: completed.key,
                                png,
                            },
                        );
                        self.private_revision = self.private_revision.wrapping_add(1);
                    }
                    Err(error) => {
                        self.widget_errors
                            .insert(completed.id, (completed.key, error));
                    }
                }
            }
        }
    }
    fn widget_key(&self, object: &Object) -> String {
        format!(
            "{}:{}:{}:{:x}",
            self.fonts_revision,
            self.assets_revision,
            self.widget_scale,
            Sha256::digest(serde_json::to_vec(object).unwrap_or_default())
        )
    }
    pub fn widget_composite_error(&self) -> Option<&str> {
        self.widget_errors
            .values()
            .next()
            .map(|(_, message)| message.as_str())
    }
    pub fn update_widget_scale(&mut self, ui: &Ui) {
        let scale = raster_scale(ui);
        if self.widget_scale != scale {
            self.widget_scale = scale;
            self.private_revision = self.private_revision.wrapping_add(1);
            ui.ctx().request_repaint();
        }
    }
    pub fn scene_revision(&self) -> (u64, u64, u64) {
        (
            self.fonts_revision,
            self.assets_revision,
            self.private_revision,
        )
    }
    /// Private device-memory rasters, shared by canvas display and local GPU
    /// preview. This API never returns a common command or export attachment.
    pub fn private_widget_rasters(
        &mut self,
        objects: &[Object],
        generation: &str,
    ) -> Vec<wa_material::WidgetRaster> {
        if self.private_boundary_key != generation {
            self.private_boundaries = wa_canvas::native_render_layers(objects)
                .map(|scene| scene.widgets)
                .unwrap_or_default();
            self.private_boundary_key = generation.into();
        }
        let old_len = self.private_widgets.len();
        self.private_widgets.retain(|id, _| {
            self.private_previews.contains_key(id)
                && self
                    .private_boundaries
                    .iter()
                    .any(|widget| widget.object.id == *id)
        });
        if old_len != self.private_widgets.len() {
            self.private_revision = self.private_revision.wrapping_add(1);
        }
        let mut total = 0usize;
        let mut result = Vec::new();
        for widget in &self.private_boundaries {
            if result.len() >= 64 {
                break;
            }
            let Some(preview) = self.private_previews.get(&widget.object.id) else {
                continue;
            };
            let key = format!(
                "{generation}:{}:{:x}",
                self.fonts_revision,
                Sha256::digest(
                    serde_json::to_vec(&(
                        &preview.status,
                        &preview.text,
                        &preview.result,
                        &preview.svg,
                        preview
                            .png
                            .as_ref()
                            .map(|png| format!("{:x}", Sha256::digest(png)))
                    ))
                    .unwrap_or_default()
                )
            );
            if self
                .private_widgets
                .get(&widget.object.id)
                .is_none_or(|cached| cached.key != key)
            {
                let svg = private_widget_svg(&widget.object, preview);
                let scale = (1024. / widget.object.width.max(widget.object.height)).min(1.) as f32;
                let Ok(png) = self.rasterizer.svg(&svg, scale) else {
                    continue;
                };
                if png.len() > 5 * 1024 * 1024 {
                    continue;
                }
                let object = objects
                    .iter()
                    .find(|object| object.id == widget.object.id)
                    .unwrap_or(&widget.object);
                let Ok(source_fingerprint) = wa_material::effect_fingerprint(object, objects)
                else {
                    continue;
                };
                let binding_revision = format!("{:x}", Sha256::digest(&png));
                self.private_widgets.insert(
                    widget.object.id.clone(),
                    CachedWidget {
                        key,
                        raster: wa_material::WidgetRaster {
                            id: widget.object.id.clone(),
                            png,
                            source_fingerprint,
                            binding_revision,
                        },
                    },
                );
                self.private_revision = self.private_revision.wrapping_add(1);
            }
            let Some(cached) = self.private_widgets.get(&widget.object.id) else {
                continue;
            };
            total += cached.raster.png.len();
            if total > 32 * 1024 * 1024 {
                break;
            }
            result.push(cached.raster.clone());
        }
        result
    }
    pub fn render_plan(
        &mut self,
        objects: &[Object],
        previews: &[Object],
    ) -> Result<wa_canvas::NativeRenderScene, String> {
        use base64::Engine;
        let mut bindings = std::collections::BTreeMap::new();
        for reference in wa_canvas::asset_references(objects) {
            if let Some(uri) = reference
                .strip_prefix("/api/assets/")
                .and_then(|id| self.asset_data_uris.get(id))
            {
                bindings.insert(reference, uri.clone());
                continue;
            }
            if let Some(bytes) = reference
                .strip_prefix("/api/assets/")
                .and_then(|id| self.assets.get(id))
                .and_then(|value| value.as_ref().ok())
            {
                let mime = image::guess_format(bytes)
                    .map(|format| format.to_mime_type())
                    .unwrap_or("image/svg+xml");
                let uri = format!(
                    "data:{mime};base64,{}",
                    base64::engine::general_purpose::STANDARD.encode(bytes)
                );
                if let Some(id) = reference.strip_prefix("/api/assets/") {
                    self.asset_data_uris.insert(id.into(), uri.clone());
                }
                bindings.insert(reference, uri);
            }
        }
        for image in self.external_images.values() {
            bindings.insert(image.url.clone(), image.uri.clone());
        }
        // Static SVG/export roots bind attachments to data URIs. Native Markdown
        // must still resolve the original attachment through its scoped cache.
        // Restore only the derived widget copy, including component overrides.
        let markdown_bindings: std::collections::BTreeMap<_, _> = bindings
            .iter()
            .filter(|(reference, _)| reference.starts_with("/api/assets/"))
            .map(|(reference, uri)| (uri.clone(), reference.clone()))
            .collect();
        let restore_markdown = |widgets: &mut [wa_canvas::NativeWidgetBoundary]| {
            for widget in widgets
                .iter_mut()
                .filter(|widget| widget.object.kind == "markdown")
            {
                wa_canvas::rebind_assets(
                    std::slice::from_mut(&mut widget.object),
                    &markdown_bindings,
                );
            }
        };
        let overlays = self
            .material_textures
            .keys()
            .filter(|id| {
                self.material_bounds.contains_key(*id)
                    && self
                        .material_covered_ids
                        .get(*id)
                        .is_some_and(|ids| ids.contains(*id))
            })
            .cloned()
            .collect();
        let mut visuals = self
            .private_widgets
            .values()
            .map(|cached| {
                let mut object = Object {
                    id: cached.raster.id.clone(),
                    kind: "frame".into(),
                    title: String::new(),
                    x: 0.,
                    y: 0.,
                    width: 1.,
                    height: 1.,
                    z: 0.,
                    color: String::new(),
                    parent_id: None,
                    text: String::new(),
                    content_version: 1,
                    data: serde_json::json!({}),
                };
                object.data["__materializedWidget"] = serde_json::json!(format!(
                    "data:image/png;base64,{}",
                    base64::engine::general_purpose::STANDARD.encode(&cached.raster.png)
                ));
                object
            })
            .collect::<Vec<_>>();
        if !self.native_widgets.is_empty() {
            let mut base = wa_canvas::native_render_layers_with_assets(
                objects,
                previews,
                &[],
                &bindings,
                &overlays,
            )
            .map_err(|e| e.to_string())?;
            restore_markdown(&mut base.widgets);
            for widget in base.widgets {
                if self.private_previews.contains_key(&widget.object.id) {
                    continue;
                }
                if let Some(cached) = self
                    .native_widgets
                    .get(&widget.object.id)
                    .filter(|cached| cached.key == self.widget_key(&widget.object))
                {
                    let mut object = widget.object;
                    object.data["__materializedWidget"] = serde_json::json!(format!(
                        "data:image/png;base64,{}",
                        base64::engine::general_purpose::STANDARD.encode(&cached.png)
                    ));
                    visuals.push(object);
                }
            }
        }
        let plan = wa_canvas::native_render_layers_with_assets(
            objects, previews, &visuals, &bindings, &overlays,
        )
        .map_err(|error| error.to_string())?;
        let mut keys = HashMap::new();
        let mut pending = Vec::new();
        for (id, spec) in &plan.text_specs {
            let key = format!(
                "{}:{:x}",
                self.fonts_revision,
                Sha256::digest(serde_json::to_vec(spec).unwrap_or_default())
            );
            if self.text_layouts.get(id).is_none_or(|(old, _)| old != &key) {
                pending.push(spec.clone());
            }
            keys.insert(id.clone(), key);
        }
        if !pending.is_empty() {
            for (id, layout) in self
                .rasterizer
                .layout_text(&pending)
                .map_err(|e| e.to_string())?
            {
                if let Some(key) = keys.get(&id) {
                    self.text_layouts.insert(id, (key.clone(), layout));
                }
            }
        }
        let mut laid_out = false;
        for (id, key) in &keys {
            if let Some((_, layout)) = self.text_layouts.get(id).filter(|(old, _)| old == key) {
                let value = serde_json::to_value(layout).map_err(|e| e.to_string())?;
                if let Some(existing) = visuals.iter_mut().find(|visual| visual.id == *id) {
                    existing.data["__nativeTextLayout"] = value;
                } else {
                    let mut object = Object {
                        id: id.clone(),
                        kind: "text".into(),
                        title: String::new(),
                        x: 0.,
                        y: 0.,
                        width: 1.,
                        height: 1.,
                        z: 0.,
                        color: String::new(),
                        parent_id: None,
                        text: String::new(),
                        content_version: 1,
                        data: serde_json::json!({}),
                    };
                    object.data["__nativeTextLayout"] = value;
                    visuals.push(object);
                }
                laid_out = true;
            }
        }
        let mut result = if laid_out {
            wa_canvas::native_render_layers_with_assets(
                objects, previews, &visuals, &bindings, &overlays,
            )
            .map_err(|e| e.to_string())?
        } else {
            plan
        };
        restore_markdown(&mut result.widgets);
        Ok(result)
    }
    pub fn paint_layer_at(
        &mut self,
        ui: &mut Ui,
        layer: &wa_canvas::NativeRenderLayer,
        index: usize,
        offset: egui::Vec2,
    ) {
        let bounds = native_rect(layer.bounds).translate(offset);
        if !ui.clip_rect().intersects(bounds) {
            return;
        }
        let scale = raster_scale(ui);
        let key = format!(
            "{}-{scale}-{:x}",
            self.fonts_revision,
            Sha256::digest(layer.svg.as_bytes())
        );
        let id = format!("{}/native-{index}", layer.root_id);
        if self.design.get(&id).is_none_or(|cached| cached.key != key) {
            if self.background {
                self.request_raster(
                    ui,
                    &id,
                    &key,
                    render_worker::RasterSource::Svg(layer.svg.clone()),
                    scale,
                );
            } else {
                let result = self
                    .rasterizer
                    .svg(&layer.svg, scale)
                    .map_err(|e| e.to_string())
                    .and_then(|bytes| self.native_texture(ui, &key, &bytes));
                self.design.insert(id.clone(), CachedImage { key, result });
            }
        }
        let Some(cached) = self.design.get(&id) else {
            return;
        };
        match &cached.result {
            Ok(texture) => {
                ui.painter().image(
                    texture.id(),
                    bounds,
                    egui::Rect::from_min_max(egui::pos2(0., 0.), egui::pos2(1., 1.)),
                    Color32::WHITE,
                );
            }
            Err(error) => {
                ui.painter().text(
                    bounds.min,
                    egui::Align2::LEFT_TOP,
                    error,
                    egui::FontId::proportional(12.),
                    Color32::DARK_RED,
                );
            }
        }
    }
    /// Render the real native widget shapes, then transform their tessellated
    /// meshes and clip UV/color-interpolated triangles. No title placeholder is
    /// baked into the shared document or substituted for the widget content.
    pub fn paint_widget(&mut self, ui: &mut Ui, widget: &wa_canvas::NativeWidgetBoundary) {
        let layer = ui.layer_id();
        let start = ui
            .ctx()
            .graphics(|graphics| graphics.get(layer).map_or(0, |list| list.next_idx().0));
        let object = &widget.object;
        let bounds = egui::Rect::from_min_size(
            egui::Pos2::ZERO,
            egui::vec2(object.width as f32, object.height as f32),
        );
        ui.scope_builder(
            egui::UiBuilder::new()
                .max_rect(bounds)
                .id_salt((&object.id, "native-widget")),
            |ui| {
                ui.set_clip_rect(bounds);
                // Canvas object hit/drag is handled in world coordinates. Editing
                // and scrolling live views use their dedicated native inspector.
                // Disabling hit handling must not fade document pixels or add a
                // second alpha before the parent compositing opacity is applied.
                ui.visuals_mut().disabled_alpha = 1.;
                ui.disable();
                ui.painter().rect(
                    bounds,
                    4.,
                    color(&object.color),
                    egui::Stroke::new(1., Color32::from_gray(195)),
                    egui::StrokeKind::Inside,
                );
                ui.painter().text(
                    bounds.min + egui::vec2(12., 12.),
                    egui::Align2::LEFT_TOP,
                    &object.title,
                    egui::FontId::proportional(14.),
                    Color32::from_rgb(32, 38, 49),
                );
                let body = egui::Rect::from_min_max(
                    bounds.min + egui::vec2(12., 38.),
                    bounds.max - egui::vec2(12., 12.),
                );
                if body.is_positive() {
                    ui.scope_builder(egui::UiBuilder::new().max_rect(body), |ui| {
                        ui.set_clip_rect(body);
                        self.show(ui, object);
                    });
                }
            },
        );
        let shapes = ui.ctx().graphics_mut(|graphics| {
            let list = graphics.entry(layer);
            let end = list.next_idx().0;
            let shapes = list
                .all_entries()
                .skip(start)
                .take(end - start)
                .cloned()
                .collect::<Vec<_>>();
            for i in start..end {
                list.reset_shape(egui::layers::ShapeIdx(i));
            }
            shapes
        });
        let primitives = ui.ctx().tessellate(shapes, ui.ctx().pixels_per_point());
        if widget.requires_composite
            && !self.private_previews.contains_key(&widget.object.id)
            && !self.markdown.pending(&widget.object.id)
        {
            let key = self.widget_key(&widget.object);
            if self.widget_pending.get(&widget.object.id) != Some(&key)
                && self
                    .widget_errors
                    .get(&widget.object.id)
                    .is_none_or(|(old, _)| old != &key)
            {
                let ids: std::collections::HashSet<_> = primitives
                    .iter()
                    .filter_map(|primitive| match &primitive.primitive {
                        egui::epaint::Primitive::Mesh(mesh) => Some(mesh.texture_id),
                        _ => None,
                    })
                    .collect();
                let textures = ids
                    .into_iter()
                    .map(|id| {
                        if id == egui::TextureId::Managed(0) {
                            Some((id, ui.ctx().fonts(|fonts| fonts.image())))
                        } else {
                            self.texture_pixels
                                .get(&id)
                                .cloned()
                                .map(|image| (id, image))
                        }
                    })
                    .collect::<Option<Vec<_>>>();
                if let Some(textures) = textures {
                    let worker = self.widget_gpu.get_or_insert_with(Default::default);
                    if worker.submit(widget_gpu::Job {
                        id: widget.object.id.clone(),
                        key: key.clone(),
                        size: [widget.object.width as f32, widget.object.height as f32],
                        scale: self.widget_scale.max(1.),
                        primitives: primitives.clone(),
                        textures,
                        ctx: ui.ctx().clone(),
                    }) {
                        self.widget_pending.insert(widget.object.id.clone(), key);
                    }
                } else {
                    self.widget_errors.insert(
                        widget.object.id.clone(),
                        (key, "실제 native texture의원문픽셀이없습니다".into()),
                    );
                }
            }
        }
        for primitive in primitives {
            if let egui::epaint::Primitive::Mesh(mesh) = primitive.primitive {
                let mesh = transform_widget_mesh(&mesh, primitive.clip_rect, widget);
                if !mesh.indices.is_empty() {
                    ui.painter().add(egui::Shape::mesh(mesh));
                }
            }
        }
    }
    pub fn retain_document(&mut self, objects: &[Object]) {
        self.markdown.retain_document(objects);
        let before = self.external_images.len();
        let by_id: HashMap<_, _> = objects.iter().map(|o| (o.id.as_str(), o)).collect();
        self.external_images.retain(|id, image| {
            by_id.get(id.as_str()).is_some_and(|o| {
                o.kind == "image"
                    && crate::web_panel::WebPanel::content_identity(o) == image.identity
            })
        });
        if before != self.external_images.len() {
            self.assets_revision = self.assets_revision.wrapping_add(1);
            self.external_revision = self.external_revision.wrapping_add(1);
            self.design.clear();
        }
        let ids: std::collections::HashSet<_> = objects.iter().map(|o| o.id.as_str()).collect();
        let keep = |id: &String| {
            ids.contains(id.as_str())
                || id
                    .split_once('/')
                    .is_some_and(|(root, _)| ids.contains(root))
        };
        self.design.retain(|id, _| keep(id));
        self.mermaid.retain(|id, _| keep(id));
        self.native_widgets.retain(|id, _| keep(id));
        self.widget_pending.retain(|id, _| keep(id));
        self.raster_pending.retain(|(_, id), _| keep(id));
        self.widget_errors.retain(|id, _| keep(id));
        self.text_layouts.retain(|id, _| keep(id));
    }
    pub fn touch_asset(&mut self, id: &str) {
        if self.assets.contains_key(id) {
            self.asset_clock = self.asset_clock.wrapping_add(1);
            self.asset_last_used.insert(id.into(), self.asset_clock);
        }
    }
    pub fn set_asset_scope(
        &mut self,
        ctx: &egui::Context,
        endpoint: &str,
        subject: &str,
        allowed: bool,
    ) {
        if self.markdown.set_scope(ctx, endpoint, subject, allowed) {
            for id in self.assets.keys() {
                ctx.forget_image(&format!("bytes://asset-{id}"));
            }
            self.assets.clear();
            self.requested.clear();
            self.inflight_assets.clear();
            self.asset_data_uris.clear();
            self.asset_last_used.clear();
            self.assets_revision = self.assets_revision.wrapping_add(1);
            self.design.clear();
            self.native_widgets.clear();
            self.widget_pending.clear();
            self.texture_pixels.clear();
        }
    }
    pub fn markdown_asset_references(&self, object: &Object) -> std::collections::HashSet<String> {
        self.markdown.references(object)
    }
    pub fn retry_asset(&mut self, id: &str) {
        if !self.inflight_assets.contains(id) {
            self.assets.remove(id);
            self.asset_data_uris.remove(id);
            self.asset_last_used.remove(id);
            self.requested.remove(id);
            self.assets_revision = self.assets_revision.wrapping_add(1);
            self.design.clear();
        }
    }
    pub fn loaded_asset(&mut self, id: String, result: Result<Vec<u8>, String>) -> Vec<String> {
        self.inflight_assets.remove(&id);
        if !self.markdown.accepts_assets() {
            self.requested.remove(&id);
            return Vec::new();
        }
        self.asset_data_uris.remove(&id);
        self.assets.insert(
            id.clone(),
            result.and_then(|bytes| {
                if bytes.len() > 20 * 1024 * 1024 {
                    Err("첨부 미리보기 원본은 20MiB 이내여야 합니다".into())
                } else {
                    Ok(bytes)
                }
            }),
        );
        self.touch_asset(&id);
        let mut evicted = Vec::new();
        while self.assets.len() > 512
            || self
                .assets
                .values()
                .filter_map(|v| v.as_ref().ok())
                .map(Vec::len)
                .sum::<usize>()
                > 64 * 1024 * 1024
        {
            let Some(oldest) = self
                .assets
                .keys()
                .filter(|candidate| **candidate != id)
                .min_by_key(|key| self.asset_last_used.get(*key).copied().unwrap_or(0))
                .cloned()
            else {
                break;
            };
            self.assets.remove(&oldest);
            self.asset_data_uris.remove(&oldest);
            self.asset_last_used.remove(&oldest);
            self.requested.remove(&oldest);
            evicted.push(oldest);
        }
        self.assets_revision = self.assets_revision.wrapping_add(1);
        self.design.clear();
        evicted
    }
    pub fn set_external_image(
        &mut self,
        object: &Object,
        identity: &str,
        bytes: Vec<u8>,
    ) -> Result<(), String> {
        if object.kind != "image"
            || crate::web_panel::WebPanel::content_identity(object) != identity
        {
            return Err("이미지 원본이 바뀌었습니다. 다시 불러오세요".into());
        }
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("외부 이미지 원본은 16MiB 이내여야 합니다".into());
        }
        let url = crate::web_panel::WebPanel::content_source(object);
        if !url::Url::parse(&url).is_ok_and(|u| {
            matches!(u.scheme(), "https" | "http")
                && u.username().is_empty()
                && u.password().is_none()
        }) {
            return Err("외부 이미지 주소를 확인하세요".into());
        }
        let mime = if let Ok(format) = image::guess_format(&bytes) {
            let (w, h) = image::ImageReader::with_format(std::io::Cursor::new(&bytes), format)
                .into_dimensions()
                .map_err(|e| e.to_string())?;
            if u64::from(w) * u64::from(h) > 32_000_000 {
                return Err("이미지는 3200만 픽셀 이내여야 합니다".into());
            }
            format.to_mime_type()
        } else {
            let svg =
                std::str::from_utf8(&bytes).map_err(|_| "PNG/JPEG/WebP/SVG 이미지가 아닙니다")?;
            self.rasterizer
                .svg(svg, 1.)
                .map_err(|_| "PNG/JPEG/WebP/SVG 이미지를 확인하세요")?;
            "image/svg+xml"
        };
        let existing: usize = self
            .external_images
            .iter()
            .filter(|(id, _)| **id != object.id)
            .map(|(_, image)| image.bytes.len())
            .sum();
        if existing + bytes.len() > 64 * 1024 * 1024 {
            return Err(
                "개인 이미지 원본은 총64MiB까지입니다. 다른 이미지의 개인 연결을 해제하세요".into(),
            );
        }
        use base64::Engine;
        let uri = format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        self.external_images.insert(
            object.id.clone(),
            ExternalImage {
                identity: identity.into(),
                url,
                mime: mime.into(),
                bytes,
                uri,
            },
        );
        self.assets_revision = self.assets_revision.wrapping_add(1);
        self.external_revision = self.external_revision.wrapping_add(1);
        self.design.clear();
        Ok(())
    }
    pub fn external_image(&self, object: &Object) -> Option<&Vec<u8>> {
        self.external_images
            .get(&object.id)
            .filter(|image| image.identity == crate::web_panel::WebPanel::content_identity(object))
            .map(|image| &image.bytes)
    }
    pub fn remove_external_image(&mut self, id: &str) {
        if self.external_images.remove(id).is_some() {
            self.assets_revision = self.assets_revision.wrapping_add(1);
            self.external_revision = self.external_revision.wrapping_add(1);
            self.design.clear();
        }
    }
    pub fn external_revision(&self) -> u64 {
        self.external_revision
    }
    pub fn external_assets(&self) -> Vec<wa_canvas::Asset> {
        self.external_images
            .values()
            .map(|image| wa_canvas::Asset {
                reference: image.url.clone(),
                mime: image.mime.clone(),
                bytes: image.bytes.clone(),
            })
            .collect()
    }
    pub fn fonts(&mut self, assets: &[wa_canvas::Asset], objects: &[Object]) -> Result<(), String> {
        self.font_inputs = std::sync::Arc::new((
            assets.to_vec(),
            objects
                .iter()
                .filter(|object| object.kind == "font")
                .cloned()
                .collect(),
        ));
        self.rasterizer
            .fonts(assets, objects)
            .map_err(|e| e.to_string())?;
        self.fonts_revision += 1;
        self.design.clear();
        self.mermaid.clear();
        self.raster_pending.clear();
        Ok(())
    }
    pub fn show(&mut self, ui: &mut Ui, object: &Object) {
        if let Some(preview) = self.private_previews.get(&object.id) {
            ui.small(format!("내 기기 · {}", preview.status));
            if let Some(texture) = &preview.texture {
                ui.add(egui::Image::new(texture).fit_to_exact_size(ui.available_size()));
                return;
            }
            if object.kind == "code" {
                ui.add(egui::Label::new(RichText::new(&object.text).monospace()).truncate());
                ui.separator();
            }
            egui::ScrollArea::both()
                .id_salt((&object.id, "private-result"))
                .max_height(ui.available_height().max(40.))
                .show(ui, |ui| {
                    if preview.kind == "database" {
                        private_table(ui, &preview.result);
                    } else if !preview.text.is_empty() {
                        ui.monospace(&preview.text);
                    } else {
                        json_tree(ui, "개인 실행 결과", &preview.result);
                    }
                });
            return;
        }
        if let Some(texture) = self.material_textures.get(&object.id) {
            ui.add(egui::Image::new(texture).fit_to_exact_size(ui.available_size()));
            return;
        }
        if is_design(&object.kind) {
            let scale = raster_scale(ui);
            let bytes = serde_json::to_vec(object).unwrap_or_default();
            let key = format!(
                "{}-{}-{scale}-{:x}",
                self.fonts_revision,
                self.assets_revision,
                Sha256::digest(&bytes)
            );
            if self
                .design
                .get(&object.id)
                .is_none_or(|cached| cached.key != key)
            {
                let result = (|| {
                    use base64::Engine;
                    let mut object = object.clone();
                    let mut bindings = std::collections::BTreeMap::new();
                    for reference in wa_canvas::asset_references(std::slice::from_ref(&object)) {
                        if let Some(id) = reference.strip_prefix("/api/assets/") {
                            let bytes = self
                                .assets
                                .get(id)
                                .ok_or("첨부 불러오는 중")?
                                .as_ref()
                                .map_err(Clone::clone)?;
                            let mime = image::guess_format(bytes)
                                .map(|format| format.to_mime_type())
                                .unwrap_or("image/svg+xml");
                            bindings.insert(
                                reference,
                                format!(
                                    "data:{mime};base64,{}",
                                    base64::engine::general_purpose::STANDARD.encode(bytes)
                                ),
                            );
                        }
                    }
                    object.parent_id = None;
                    for image in self.external_images.values() {
                        bindings.insert(image.url.clone(), image.uri.clone());
                    }
                    let specs = wa_canvas::text_specs(std::slice::from_ref(&object), &[])
                        .map_err(|e| e.to_string())?;
                    let visuals = wa_render::text_visuals(&self.rasterizer, &specs, &[])
                        .map_err(|e| e.to_string())?;
                    wa_canvas::export_svg_with_assets(
                        std::slice::from_ref(&object),
                        &[],
                        &visuals,
                        &bindings,
                        &object.title,
                        &Default::default(),
                    )
                    .map_err(|e| e.to_string())
                    .and_then(|r| {
                        self.rasterizer
                            .svg(&r.content, scale)
                            .map_err(|e| e.to_string())
                    })
                    .and_then(|bytes| self.native_texture(ui, &key, &bytes))
                })();
                self.design
                    .insert(object.id.clone(), CachedImage { key, result });
            }
            show_native(ui, &self.design[&object.id].result);
            return;
        }
        match object.kind.as_str() {
            "section" | "group" => {}
            "script" => {
                ui.small("Script 생성 결과 · 원문과 입력은 속성에서 편집합니다");
            }
            "shader" => {
                ui.small("Shader 렌더링 상태와 오류는 속성에서 확인하세요");
            }
            "markdown" => {
                if !self.assets.is_empty() {
                    self.markdown.ensure_embedded_scope(ui.ctx());
                }
                self.markdown
                    .show(ui, object, &self.assets, self.assets_revision);
                self.markdown
                    .update_object_pixels(&object.id, &mut self.texture_pixels);
            }
            "mermaid" => {
                let scale = raster_scale(ui);
                let key = format!(
                    "{}-{scale}-{:x}",
                    self.fonts_revision,
                    Sha256::digest(object.text.as_bytes())
                );
                if self
                    .mermaid
                    .get(&object.id)
                    .is_none_or(|cached| cached.key != key)
                {
                    if self.background {
                        self.request_raster(
                            ui,
                            &object.id,
                            &key,
                            render_worker::RasterSource::Mermaid(object.text.clone()),
                            scale,
                        );
                    } else {
                        let result = mermaid_rs_renderer::render(&object.text)
                            .map_err(|e| e.to_string())
                            .and_then(|svg| {
                                self.rasterizer.svg(&svg, scale).map_err(|e| e.to_string())
                            })
                            .and_then(|bytes| self.native_texture(ui, &key, &bytes));
                        self.mermaid
                            .insert(object.id.clone(), CachedImage { key, result });
                    }
                }
                if let Some(cached) = self.mermaid.get(&object.id) {
                    show_native(ui, &cached.result);
                } else {
                    ui.small("다이어그램을 그리는 중");
                }
            }
            "emoji" => {
                ui.label(RichText::new(&object.text).size(48.0));
            }
            "code" | "openapi" => {
                ui.add(egui::Label::new(RichText::new(&object.text).monospace()).wrap());
            }
            "json" | "jsonschema" => match serde_json::from_str::<Value>(&object.text) {
                Ok(value) => json_tree(ui, "문서", &value),
                Err(error) => {
                    ui.colored_label(Color32::DARK_RED, error.to_string());
                    ui.monospace(&object.text);
                }
            },
            "image" => {
                let source = crate::image_panel::source(object);
                if let Some(id) = source.strip_prefix("/api/assets/") {
                    match self.assets.get(id) {
                        Some(Ok(bytes)) => {
                            let crop = crate::image_panel::crop(object);
                            ui.add(
                                egui::Image::from_bytes(
                                    format!("bytes://asset-{id}"),
                                    bytes.clone(),
                                )
                                .uv(egui::Rect::from_min_size(
                                    egui::pos2(crop[0] as f32, crop[1] as f32),
                                    egui::vec2(crop[2] as f32, crop[3] as f32),
                                ))
                                .fit_to_exact_size(ui.available_size()),
                            );
                        }
                        Some(Err(error)) => {
                            ui.colored_label(Color32::DARK_RED, error);
                        }
                        None => {
                            ui.spinner();
                            ui.label("첨부 불러오는 중");
                        }
                    }
                } else if let Some(bytes) = self.external_image(object) {
                    let crop = crate::image_panel::crop(object);
                    ui.add(
                        egui::Image::from_bytes(
                            format!(
                                "bytes://external-image-{}-{}",
                                object.id, self.external_revision
                            ),
                            bytes.clone(),
                        )
                        .uv(egui::Rect::from_min_size(
                            egui::pos2(crop[0] as f32, crop[1] as f32),
                            egui::vec2(crop[2] as f32, crop[3] as f32),
                        ))
                        .fit_to_exact_size(ui.available_size()),
                    );
                } else {
                    ui.label("외부 이미지");
                    ui.label(source);
                    ui.small("속성의 이미지 원본에서 직접 불러오세요.");
                }
            }
            "table" => self.table(ui, object),
            "decision" => {
                ui.label(&object.text);
                let review = &object.data["review"];
                ui.small(format!(
                    "상태: {}",
                    review["status"].as_str().unwrap_or("proposed")
                ));
                if let Some(options) = review["options"].as_object() {
                    for option in ordered(options.values()) {
                        ui.label(option["title"].as_str().unwrap_or(""));
                    }
                }
            }
            "board" => {
                if let Some(columns) = object.data["board"]["columns"].as_object() {
                    ui.horizontal_top(|ui| {
                        for column in ordered(columns.values()) {
                            ui.vertical(|ui| {
                                ui.strong(column["title"].as_str().unwrap_or("열"));
                                if let Some(cards) = object.data["board"]["cards"].as_object() {
                                    for card in ordered(
                                        cards.values().filter(|c| c["columnId"] == column["id"]),
                                    ) {
                                        ui.label(card["title"].as_str().unwrap_or(""));
                                    }
                                }
                            });
                        }
                    });
                } else {
                    ui.label(&object.text);
                }
            }
            "shape" => {
                ui.centered_and_justified(|ui| ui.label(&object.text));
            }
            "terminal" | "database" | "git" | "workspace" | "browser" | "native-window"
            | "request" => {
                ui.label(&object.text);
                if let Some(snapshot) = object.data.get("snapshot") {
                    json_tree(ui, "공유된 결과", snapshot);
                } else {
                    ui.small("내 기기 연결에서 실행 · 개인 결과는 자동 공유되지 않습니다");
                }
            }
            "sticky" | "text" => {
                ui.label(&object.text);
            }
            _ => {
                ui.label(&object.text);
                if !object.data.as_object().is_none_or(|v| v.is_empty()) {
                    json_tree(ui, "원본 데이터", &object.data);
                }
                ui.small("원본 보존 · 전용 보기 전환 추적 중");
            }
        }
    }
    fn table(&self, ui: &mut Ui, object: &Object) {
        let table = object.data.get("table").unwrap_or(&object.data);
        let mut columns: Vec<_> = table["columns"]
            .as_object()
            .map(|m| m.values().collect())
            .unwrap_or_default();
        columns.sort_by_key(|c| c["order"].as_i64().unwrap_or_default());
        let mut rows: Vec<_> = table["rows"]
            .as_object()
            .map(|m| m.values().collect())
            .unwrap_or_default();
        rows.sort_by_key(|c| c["order"].as_i64().unwrap_or_default());
        if columns.is_empty() {
            ui.label("속성에서 표의 열과 행을 추가하세요");
            return;
        }
        egui_extras::TableBuilder::new(ui)
            .striped(true)
            .resizable(true)
            .columns(egui_extras::Column::auto().at_least(80.0), columns.len())
            .header(24.0, |mut row| {
                for c in &columns {
                    row.col(|ui| {
                        ui.strong(c["label"].as_str().unwrap_or(""));
                    });
                }
            })
            .body(|body| {
                body.rows(24.0, rows.len(), |mut row| {
                    for c in &columns {
                        let value = &rows[row.index()]["cells"][c["id"].as_str().unwrap_or("")];
                        row.col(|ui| {
                            ui.label(value.as_str().unwrap_or(""));
                        });
                    }
                })
            });
    }
}
pub fn ordered<'a>(values: impl Iterator<Item = &'a Value>) -> Vec<&'a Value> {
    let mut values: Vec<_> = values.collect();
    values.sort_by(|a, b| {
        a["order"]
            .as_f64()
            .unwrap_or(0.)
            .total_cmp(&b["order"].as_f64().unwrap_or(0.))
            .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
    });
    values
}

fn raster_scale(ui: &Ui) -> f32 {
    let scale = ui.ctx().pixels_per_point()
        * ui.ctx()
            .layer_transform_to_global(ui.layer_id())
            .map_or(1., |t| t.scaling);
    2f32.powf(scale.clamp(0.125, 8.).log2().ceil())
}
fn show_native(ui: &mut Ui, result: &Result<egui::TextureHandle, String>) {
    match result {
        Ok(texture) => {
            ui.add(egui::Image::new(texture).fit_to_exact_size(ui.available_size()));
        }
        Err(error) => {
            ui.colored_label(Color32::DARK_RED, error);
        }
    }
}
fn private_table(ui: &mut Ui, result: &Value) {
    let (Some(columns), Some(rows)) = (result["columns"].as_array(), result["rows"].as_array())
    else {
        json_tree(ui, "개인 조회 상태", result);
        return;
    };
    if columns.is_empty() {
        ui.label("빈 결과");
        return;
    }
    egui_extras::TableBuilder::new(ui)
        .striped(true)
        .resizable(true)
        .max_scroll_height(240.)
        .columns(
            egui_extras::Column::initial(110.).at_least(60.),
            columns.len(),
        )
        .header(24., |mut row| {
            for column in columns {
                row.col(|ui| {
                    ui.strong(
                        column["name"]
                            .as_str()
                            .or_else(|| column.as_str())
                            .unwrap_or("열"),
                    );
                });
            }
        })
        .body(|body| {
            body.rows(24., rows.len(), |mut row| {
                for index in 0..columns.len() {
                    let value = &rows[row.index()][index];
                    row.col(|ui| {
                        if value.is_null() {
                            ui.weak("NULL");
                        } else {
                            ui.label(
                                value
                                    .as_str()
                                    .map(str::to_owned)
                                    .unwrap_or_else(|| value.to_string()),
                            );
                        }
                    });
                }
            });
        });
}

pub fn native_rect(bounds: [f64; 4]) -> egui::Rect {
    egui::Rect::from_min_max(
        egui::pos2(bounds[0] as f32, bounds[1] as f32),
        egui::pos2(bounds[2] as f32, bounds[3] as f32),
    )
}
fn private_widget_svg(object: &Object, preview: &crate::device_panel::PrivatePreview) -> String {
    use base64::Engine;
    fn escape(value: &str) -> String {
        value
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    }
    let width = object.width;
    let height = object.height;
    let mut svg=format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\"><rect width=\"100%\" height=\"100%\" fill=\"{}\"/><text x=\"12\" y=\"23\" font-family=\"sans-serif\" font-size=\"14\" fill=\"#202631\">{}</text><text x=\"12\" y=\"43\" font-family=\"sans-serif\" font-size=\"11\" fill=\"#566170\">{}</text>",escape(&object.color),escape(&object.title),escape(&format!("내 기기 · {}",preview.status)));
    let body_height = (height - 64.).max(1.);
    let body_width = (width - 24.).max(1.);
    if let Some((mime, bytes)) = preview
        .png
        .as_ref()
        .map(|png| ("image/png", png.as_slice()))
        .or_else(|| {
            preview
                .svg
                .as_ref()
                .map(|svg| ("image/svg+xml", svg.as_bytes()))
        })
    {
        svg.push_str(&format!("<image x=\"12\" y=\"54\" width=\"{body_width}\" height=\"{body_height}\" href=\"data:{mime};base64,{}\" preserveAspectRatio=\"xMinYMin meet\"/>",base64::engine::general_purpose::STANDARD.encode(bytes)));
    } else {
        let rows = (body_height / 18.).floor().clamp(1., 56.) as usize;
        let chars = (body_width / 8.).floor().clamp(1., 128.) as usize;
        let lines = if preview.kind == "database" {
            let columns = preview.result["columns"].as_array();
            let values = preview.result["rows"].as_array();
            if let Some((columns, values)) = columns.zip(values) {
                std::iter::once(
                    columns
                        .iter()
                        .map(|column| {
                            column["name"]
                                .as_str()
                                .or_else(|| column.as_str())
                                .unwrap_or("열")
                        })
                        .collect::<Vec<_>>()
                        .join(" | "),
                )
                .chain(values.iter().take(rows).map(|row| {
                    row.as_array()
                        .map(|values| {
                            values
                                .iter()
                                .map(|value| {
                                    value
                                        .as_str()
                                        .map(str::to_owned)
                                        .unwrap_or_else(|| value.to_string())
                                })
                                .collect::<Vec<_>>()
                                .join(" | ")
                        })
                        .unwrap_or_default()
                }))
                .collect::<Vec<_>>()
            } else {
                vec![preview.result.to_string()]
            }
        } else {
            let text = if preview.kind == "code" {
                format!("{}\n{}", object.text, preview.text)
            } else if preview.text.is_empty() {
                serde_json::to_string_pretty(&preview.result).unwrap_or_default()
            } else {
                preview.text.clone()
            };
            text.lines()
                .take(rows)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        for (i, line) in lines.iter().take(rows).enumerate() {
            let text = line.chars().take(chars).collect::<String>();
            svg.push_str(&format!("<text x=\"12\" y=\"{}\" font-family=\"monospace\" font-size=\"13\" fill=\"#202631\">{}</text>",68+i*18,escape(&text)));
        }
    }
    svg.push_str("</svg>");
    svg
}
fn transformed(point: egui::Pos2, transform: wa_canvas::Affine) -> egui::Pos2 {
    let point = transform.point(wa_canvas::Point {
        x: point.x as f64,
        y: point.y as f64,
    });
    egui::pos2(point.x as f32, point.y as f32)
}
fn rectangle_polygon(rect: egui::Rect) -> Vec<egui::Pos2> {
    vec![
        rect.left_top(),
        rect.right_top(),
        rect.right_bottom(),
        rect.left_bottom(),
    ]
}
fn clip_polygon(
    vertices: Vec<egui::epaint::Vertex>,
    clip: &[egui::Pos2],
) -> Vec<egui::epaint::Vertex> {
    fn cross(a: egui::Pos2, b: egui::Pos2, p: egui::Pos2) -> f32 {
        (b - a).x * (p - a).y - (b - a).y * (p - a).x
    }
    fn interpolate(
        a: egui::epaint::Vertex,
        b: egui::epaint::Vertex,
        t: f32,
    ) -> egui::epaint::Vertex {
        let ac = a.color.to_array();
        let bc = b.color.to_array();
        let color: [u8; 4] = std::array::from_fn(|i| {
            (f32::from(ac[i]) + (f32::from(bc[i]) - f32::from(ac[i])) * t)
                .round()
                .clamp(0., 255.) as u8
        });
        egui::epaint::Vertex {
            pos: a.pos + (b.pos - a.pos) * t,
            uv: a.uv + (b.uv - a.uv) * t,
            color: Color32::from_rgba_premultiplied(color[0], color[1], color[2], color[3]),
        }
    }
    let mut vertices = vertices;
    for (a, b) in clip
        .iter()
        .copied()
        .zip(clip.iter().copied().cycle().skip(1))
        .take(clip.len())
    {
        let input = std::mem::take(&mut vertices);
        if input.is_empty() {
            break;
        }
        let mut previous = *input.last().unwrap();
        let mut old = cross(a, b, previous.pos);
        for current in input {
            let next = cross(a, b, current.pos);
            if (old >= 0.) != (next >= 0.) {
                let t = old / (old - next);
                vertices.push(interpolate(previous, current, t));
            }
            if next >= 0. {
                vertices.push(current);
            }
            previous = current;
            old = next;
        }
    }
    vertices
}
fn rounded_clip(clip: &wa_canvas::NativeClip) -> Vec<egui::Pos2> {
    let bounds = native_rect(clip.bounds);
    let radius = (clip.radius as f32)
        .min(bounds.width() / 2.)
        .min(bounds.height() / 2.)
        .max(0.);
    if radius == 0. {
        return rectangle_polygon(bounds)
            .into_iter()
            .map(|p| transformed(p, clip.transform))
            .collect();
    }
    let centers = [
        bounds.right_top() + egui::vec2(-radius, radius),
        bounds.right_bottom() + egui::vec2(-radius, -radius),
        bounds.left_bottom() + egui::vec2(radius, -radius),
        bounds.left_top() + egui::vec2(radius, radius),
    ];
    centers
        .into_iter()
        .enumerate()
        .flat_map(|(corner, center)| {
            (0..=12).map(move |i| {
                let angle = (-90. + corner as f32 * 90. + i as f32 * 90. / 12.).to_radians();
                transformed(
                    center + egui::vec2(angle.cos(), angle.sin()) * radius,
                    clip.transform,
                )
            })
        })
        .collect()
}
fn transform_widget_mesh(
    mesh: &egui::epaint::Mesh,
    local_clip: egui::Rect,
    widget: &wa_canvas::NativeWidgetBoundary,
) -> egui::epaint::Mesh {
    let mut output = egui::epaint::Mesh::with_texture(mesh.texture_id);
    let local = rectangle_polygon(local_clip);
    let clips: Vec<_> = widget.clip_chain.iter().map(rounded_clip).collect();
    for triangle in mesh.indices.chunks_exact(3) {
        let mut vertices = clip_polygon(
            triangle
                .iter()
                .map(|i| mesh.vertices[*i as usize])
                .collect(),
            &local,
        );
        for vertex in &mut vertices {
            vertex.pos = transformed(vertex.pos, widget.world_transform);
        }
        for clip in &clips {
            vertices = clip_polygon(vertices, clip);
            if vertices.is_empty() {
                break;
            }
        }
        if vertices.len() < 3 {
            continue;
        }
        let base = output.vertices.len() as u32;
        for i in 1..vertices.len() - 1 {
            output
                .indices
                .extend_from_slice(&[base, base + i as u32, base + i as u32 + 1]);
        }
        output.vertices.extend(vertices);
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn markdown_authenticated_asset_uses_existing_cache() {
        let context = egui::Context::default();
        egui_extras::install_image_loaders(&context);
        let mut content = Content::default();
        content.set_asset_scope(&context, "https://canvas.example/", "user-a", true);
        let image = image::RgbaImage::from_pixel(8, 8, image::Rgba([14, 180, 82, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        content.loaded_asset("markdown-picture".into(), Ok(bytes.into_inner()));
        let object: Object = serde_json::from_value(json!({"id":"markdown","kind":"markdown","title":"첨부 이미지","x":0,"y":0,"width":300,"height":200,"z":0,"color":"#fff","parentId":null,"text":"![인증된 첨부](/api/assets/markdown-picture)","data":{},"contentVersion":1})).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
        loop {
            let output = context.run(egui::RawInput::default(), |context| {
                egui::CentralPanel::default().show(context, |ui| content.show(ui, &object));
            });
            if output
                .textures_delta
                .set
                .iter()
                .any(|(id, _)| *id != egui::TextureId::Managed(0))
            {
                assert!(content
                    .texture_pixels
                    .values()
                    .any(|pixels| pixels.pixels.contains(&Color32::from_rgb(14, 180, 82))));
                break;
            }
            assert!(std::time::Instant::now() < deadline, "인증된 이미지가 자산 캐시에 있어도 CommonMarkViewer에 이미지 텍스처가 전달되지 않았습니다");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    #[test]
    #[ignore = "actual offscreen GPU; task rust:test -- real_markdown_authenticated_image_gpu -- --ignored --nocapture"]
    fn real_markdown_authenticated_image_gpu() {
        let mut parent = widget().object;
        parent.id = "parent".into();
        parent.kind = "section".into();
        parent.width = 240.;
        parent.height = 200.;
        parent.color = "#00000000".into();
        parent.data = json!({"opacity":0.5});
        let mut markdown = widget().object;
        markdown.id = "markdown".into();
        markdown.kind = "markdown".into();
        markdown.title = String::new();
        markdown.parent_id = Some("parent".into());
        markdown.width = 200.;
        markdown.height = 160.;
        markdown.text = "![인증된 이미지](/api/assets/picture)".into();
        let raw = vec![parent, markdown];
        let original = serde_json::to_vec(&raw).unwrap();
        let context = egui::Context::default();
        egui_extras::install_image_loaders(&context);
        let mut content = Content::default();
        content.set_asset_scope(&context, "https://canvas.example/", "gpu-editor", true);
        let image = image::RgbaImage::from_pixel(32, 32, image::Rgba([14, 180, 82, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        content.loaded_asset("picture".into(), Ok(bytes.into_inner()));
        let scene = content.render_plan(&raw, &[]).unwrap();
        assert_eq!(scene.widgets.len(), 1);
        assert!(scene.widgets[0].requires_composite);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        loop {
            let _ = context.run(Default::default(), |context| {
                egui::CentralPanel::default()
                    .frame(egui::Frame::NONE)
                    .show(context, |ui| {
                        content.paint_widget(ui, &scene.widgets[0]);
                    });
            });
            content.poll_widget_rasters();
            if content.native_widgets.contains_key("markdown") {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "Markdown GPU errors={:?}",
                content.widget_errors
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let composite = content.render_plan(&raw, &[]).unwrap();
        assert!(composite.widgets.is_empty());
        let raster = content
            .rasterizer
            .svg(&composite.layers[0].svg, 1.)
            .unwrap();
        let image = image::load_from_memory(&raster).unwrap().to_rgba8();
        let hues: Vec<_> = image
            .pixels()
            .filter(|p| i32::from(p[1]) - i32::from(p[0]) > 20)
            .take(5)
            .collect();
        let green = image
            .pixels()
            .filter(|p| p[1] > 140 && p[0] < 80 && p[2] < 130 && (i32::from(p[3]) - 128).abs() <= 2)
            .count();
        assert!(
            green >= 500,
            "authenticated image missing from actual native GPU group; green pixels={green}; observed={hues:?}"
        );
        assert_eq!(serde_json::to_vec(&raw).unwrap(), original);
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let output = std::env::var_os("WA_MARKDOWN_GPU_EVIDENCE")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| {
                root.join(format!(
                    ".analysis/task-runs/rust-markdown-assets-gpu-{}.json",
                    uuid::Uuid::new_v4()
                ))
            });
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        let png = output.with_extension("png");
        std::fs::write(&png, &raster).unwrap();
        std::fs::write(&output, serde_json::to_vec_pretty(&json!({"schema":1,"success":true,"scope":"Actual offscreen egui-wgpu compositor and native SVG parent opacity; OS presented window and pointer excluded","greenImagePixelsWithParentOpacity":green,"imageSha256":format!("{:x}",Sha256::digest(&raster)),"contentSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("content.rs"))),"markdownSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("markdown_assets.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"testBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"cases":["authenticated asset cache feeds real Markdown image mesh","pending asynchronous decode never freezes an empty group PNG","image pixels included in compositor textures","parent opacity applied once","shared source unchanged"],"png":png.file_name().unwrap().to_string_lossy()})).unwrap()).unwrap();
        println!("Markdown GPU evidence: {}", output.display());
    }
    fn widget() -> wa_canvas::NativeWidgetBoundary {
        let object:Object=serde_json::from_value(json!({"id":"card","kind":"terminal","title":"actual native view","x":0,"y":0,"width":100,"height":80,"z":0,"color":"#fff","parentId":null,"text":"","data":{},"contentVersion":1})).unwrap();
        wa_canvas::NativeWidgetBoundary {
            object,
            source_id: "card".into(),
            world_transform: wa_canvas::Affine::rotate(90.)
                .then(wa_canvas::Affine::translate(100., 200.)),
            bounds: [20., 200., 100., 300.],
            clip_chain: vec![wa_canvas::NativeClip {
                owner_id: "clip".into(),
                transform: wa_canvas::Affine::default(),
                bounds: [50., 200., 100., 250.],
                radius: 8.,
            }],
            ancestors: vec!["clip".into()],
            paint_order: 0,
            requires_composite: false,
        }
    }
    #[test]
    fn native_widget_mesh_rotates_and_clips_real_texture_uvs_without_axis_aligned_stretch() {
        let mut mesh = egui::epaint::Mesh::with_texture(egui::TextureId::User(9));
        mesh.add_rect_with_uv(
            egui::Rect::from_min_size(egui::Pos2::ZERO, egui::vec2(100., 80.)),
            egui::Rect::from_min_max(egui::Pos2::ZERO, egui::pos2(1., 1.)),
            Color32::WHITE,
        );
        let widget = widget();
        let output = transform_widget_mesh(
            &mesh,
            egui::Rect::from_min_size(egui::Pos2::ZERO, egui::vec2(100., 80.)),
            &widget,
        );
        assert_eq!(output.texture_id, mesh.texture_id);
        assert!(!output.indices.is_empty());
        for vertex in &output.vertices {
            assert!(
                vertex.pos.x >= 49.999
                    && vertex.pos.x <= 100.001
                    && vertex.pos.y >= 199.999
                    && vertex.pos.y <= 250.001
            );
            assert!((vertex.uv.x - (vertex.pos.y - 200.) / 100.).abs() < 0.0001);
            assert!((vertex.uv.y - (100. - vertex.pos.x) / 80.).abs() < 0.0001);
        }
    }
    #[test]
    fn native_mermaid_flow_sequence_and_state_render_to_real_png_without_a_browser() {
        let rasterizer = wa_render::Rasterizer::default();
        for source in [
            "flowchart TD\nA-->B",
            "sequenceDiagram\nAlice->>Bob: Hello",
            "stateDiagram-v2\n[*] --> Idle\nIdle --> Ready",
        ] {
            let svg = mermaid_rs_renderer::render(source).unwrap();
            let png = rasterizer.svg(&svg, 1.).unwrap();
            let image = image::load_from_memory(&png).unwrap();
            assert!(image.width() > 1 && image.height() > 1);
        }
    }
    #[test]
    fn document_text_wraps_at_actual_font_metrics_and_never_expands_its_own_box() {
        let mut parent = widget().object;
        parent.id = "parent".into();
        parent.kind = "frame".into();
        parent.x = 100.;
        parent.y = 200.;
        parent.width = 150.;
        parent.height = 150.;
        parent.color = "#00000000".into();
        parent.data = json!({"design":{"rotation":37}});
        let mut text = widget().object;
        text.id = "wrapped".into();
        text.kind = "text".into();
        text.parent_id = Some("parent".into());
        text.x = 105.;
        text.y = 205.;
        text.width = 70.;
        text.height = 100.;
        text.text = "Wide words wrap 한글🙂".into();
        text.color = "#000000".into();
        text.data = json!({"design":{"typography":{"family":"WA Text Fixture","size":16,"lineHeight":1.5}}});
        let mut raw = [parent, text];
        let original = serde_json::to_vec(&raw).unwrap();
        let mut content = Content::default();
        // Keep wrapping/clipping independent of fonts installed on a headless CI host.
        let mut font = raw[1].clone();
        font.kind = "font".into();
        font.data = json!({"font":{"family":"WA Text Fixture","url":"/api/assets/text-fixture"}});
        content
            .fonts(
                &[wa_canvas::Asset {
                    reference: "/api/assets/text-fixture".into(),
                    mime: "font/ttf".into(),
                    bytes: include_bytes!("../../../crates/wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf").to_vec(),
                }],
                &[font],
            )
            .unwrap();
        let scene = content.render_plan(&raw, &[]).unwrap();
        assert!(content.text_layouts["wrapped"].1.lines.len() > 1);
        assert!(scene.layers[0].svg.contains("-text-clip"));
        let pixels = content.rasterizer.svg(&scene.layers[0].svg, 1.).unwrap();
        let pixels = image::load_from_memory(&pixels).unwrap().to_rgba8();
        assert!(pixels.pixels().filter(|pixel| pixel[3] > 20).count() > 100);
        assert_eq!(serde_json::to_vec(&raw).unwrap(), original);
        raw[1].width = 1.;
        raw[1].height = 1.;
        raw[1].data["design"]["typography"]["size"] = json!(100);
        raw[0].data["design"]["layout"] = json!({"clip":true});
        let clipped = content.render_plan(&raw, &[]).unwrap();
        let expected = wa_canvas::transform_bounds(
            [0., 0., 150., 150.],
            wa_canvas::node_transform(&raw[0], None),
        );
        for (actual, expected) in clipped.layers[0].bounds.into_iter().zip(expected) {
            assert!((actual - expected).abs() < 1e-8);
        }
        let image = content.rasterizer.svg(&clipped.layers[0].svg, 1.).unwrap();
        let image = image::load_from_memory(&image).unwrap().to_rgba8();
        assert!(
            image.pixels().filter(|pixel| pixel[3] > 20).count() < 20,
            "1×1 textbox는100px글자의ink로확장하지않습니다"
        );
    }
    #[test]
    fn real_native_widget_shapes_are_replaced_once_by_transformed_meshes() {
        let ctx = egui::Context::default();
        let mut content = Content::default();
        let widget = widget();
        let output = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default().show(ctx, |ui| {
                content.paint_widget(ui, &widget);
            });
        });
        let meshes = output
            .shapes
            .iter()
            .filter_map(|shape| {
                if let egui::Shape::Mesh(mesh) = &shape.shape {
                    Some(mesh)
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();
        assert!(!meshes.is_empty());
        assert!(meshes
            .iter()
            .flat_map(|mesh| &mesh.vertices)
            .all(|vertex| vertex.pos.x >= 49.9
                && vertex.pos.x <= 100.1
                && vertex.pos.y >= 199.9
                && vertex.pos.y <= 250.1));
        // Original local text/rect primitives were suppressed, not painted a
        // second time at the object's untransformed logical coordinates.
        assert!(!output
            .shapes
            .iter()
            .any(|shape| matches!(shape.shape, egui::Shape::Text(_))));
    }
    #[test]
    fn private_device_pixels_are_identical_in_canvas_and_gpu_input_and_never_mutate_export_source()
    {
        use base64::Engine;
        let mut content = Content::default();
        let object = widget().object;
        let original = serde_json::to_value(&object).unwrap();
        content.private_previews.insert(object.id.clone(),crate::device_panel::PrivatePreview{kind:"terminal".into(),status:"연결됨".into(),text:"PRIVATE_ONLY_가🙂".into(),result:json!({}),texture:None,svg:Some("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"20\" height=\"20\"><rect width=\"20\" height=\"20\" fill=\"#ff0000\"/></svg>".into()),png:None});
        let raw = [object.clone()];
        let rasters = content.private_widget_rasters(&raw, "canvas:1");
        assert_eq!(rasters.len(), 1);
        let image = image::load_from_memory(&rasters[0].png).unwrap();
        assert!(image.width() <= 1024 && image.height() <= 1024);
        assert_eq!(
            rasters[0].binding_revision,
            format!("{:x}", Sha256::digest(&rasters[0].png))
        );
        let plan = content.render_plan(&raw, &[]).unwrap();
        assert!(plan.widgets.is_empty());
        assert!(plan.layers[0]
            .svg
            .contains(&base64::engine::general_purpose::STANDARD.encode(&rasters[0].png)));
        assert_eq!(serde_json::to_value(&raw[0]).unwrap(), original);
        let exported = wa_canvas::export_svg(&raw, "public export").unwrap();
        assert!(!exported.content.contains("PRIVATE_ONLY"));
        assert!(!exported.content.contains("__materializedEffect"));
        assert!(!exported.content.contains("__materializedWidget"));
        content.private_previews.clear();
        assert!(content.private_widget_rasters(&raw, "canvas:1").is_empty());
        assert_eq!(content.render_plan(&raw, &[]).unwrap().widgets.len(), 1);
    }
    #[test]
    #[ignore = "actual native widget GPU compositor; task rust:test -- real_native_widget -- --ignored --nocapture"]
    fn real_native_widget_group_composite() {
        let mut parent = widget().object;
        parent.id = "parent".into();
        parent.kind = "section".into();
        parent.color = "#00000000".into();
        parent.width = 100.;
        parent.height = 100.;
        parent.data = json!({"rotation":90,"opacity":0.5});
        let mut markdown = widget().object;
        markdown.id = "markdown".into();
        markdown.kind = "markdown".into();
        markdown.parent_id = Some("parent".into());
        markdown.x = 10.;
        markdown.y = 10.;
        markdown.width = 80.;
        markdown.height = 60.;
        markdown.text = "**Native**".into();
        markdown.data = json!({});
        let mut child = widget().object;
        child.id = "green".into();
        child.kind = "shape".into();
        child.parent_id = Some("markdown".into());
        child.x = 20.;
        child.y = 20.;
        child.width = 10.;
        child.height = 10.;
        child.color = "#00ff00".into();
        child.data = json!({"shape":"rectangle"});
        let raw = [parent, markdown, child];
        let source = serde_json::to_vec(&raw).unwrap();
        let mut content = Content::default();
        let before = content.render_plan(&raw, &[]).unwrap();
        assert_eq!(before.widgets.len(), 1);
        assert!(before.widgets[0].requires_composite);
        let ctx = egui::Context::default();
        let _ = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default()
                .frame(egui::Frame::NONE)
                .show(ctx, |ui| {
                    content.paint_widget(ui, &before.widgets[0]);
                });
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while std::time::Instant::now() < deadline
            && !content.native_widgets.contains_key("markdown")
        {
            content.poll_widget_rasters();
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(
            content.native_widgets.contains_key("markdown"),
            "errors={:?}, pending={:?}, worker={}",
            content.widget_errors,
            content.widget_pending,
            content.widget_gpu.is_some()
        );
        let after = content.render_plan(&raw, &[]).unwrap();
        assert!(after.widgets.is_empty());
        assert_eq!(after.layers.len(), 1);
        let pixels = content.rasterizer.svg(&after.layers[0].svg, 1.).unwrap();
        let image = image::load_from_memory(&pixels).unwrap().to_rgba8();
        let green = image.get_pixel(75, 25);
        assert!(
            green[1] > 240 && green[0] < 10 && green[2] < 10,
            "{green:?}"
        );
        assert!((i32::from(green[3]) - 128).abs() <= 2, "{green:?}");
        assert_eq!(serde_json::to_vec(&raw).unwrap(), source);
        assert!(!wa_canvas::export_svg(&raw, "source")
            .unwrap()
            .content
            .contains("__materializedWidget"));
        if let Ok(path) = std::env::var("WA_NATIVE_WIDGET_COMPOSITE_EVIDENCE") {
            let path = std::path::PathBuf::from(path);
            let path = if path.is_absolute() {
                path
            } else {
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../..")
                    .join(path)
            };
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path,serde_json::to_vec_pretty(&json!({"kind":"real-native-widget-group-composite","command":"task rust:test -- real_native_widget -- --ignored --nocapture","contentSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("content.rs"))),"gpuSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("widget_gpu.rs"))),"canvasLayersSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../crates/wa-canvas/src/layers.rs"))),"canvasExportSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../crates/wa-canvas/src/export.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"passed":["actual native Markdown widget mesh/fontatlas offscreen GPU readback","PNG reused inside one native SVG group","legacy parent rotation90 and opacity0.5 applied once","nested green design child retained below widget body PNG","raw document/export source unchanged"],"pngSha256":format!("{:x}",Sha256::digest(&pixels)),"limitations":["headless actual GPU; no macOS input event or presented frame verification"]})).unwrap()).unwrap();
        }
    }
}

#[cfg(test)]
mod private_image_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn external_image_bytes_are_private_and_invalidated_by_source_identity() {
        let mut object: Object = serde_json::from_value(json!({"id":"image","kind":"image","x":0,"y":0,"width":120,"height":80,"data":{"url":"https://example.test/picture.png","design":{},"vendor":{"keep":true}}})).unwrap();
        let before = serde_json::to_value(&object).unwrap();
        let mut pixels = image::RgbaImage::new(640, 640);
        let mut seed = 17_u32;
        for pixel in pixels.pixels_mut() {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            *pixel = image::Rgba([seed as u8, (seed >> 8) as u8, (seed >> 16) as u8, 255]);
        }
        let mut bytes = std::io::Cursor::new(Vec::new());
        pixels
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let bytes = bytes.into_inner();
        assert!(bytes.len() > 1_000_000);
        let identity = crate::web_panel::WebPanel::content_identity(&object);
        let mut content = Content::default();
        content
            .set_external_image(&object, &identity, bytes.clone())
            .unwrap();
        assert_eq!(content.external_image(&object), Some(&bytes));
        assert_eq!(
            content.external_assets()[0].reference,
            "https://example.test/picture.png"
        );
        let scene = content
            .render_plan(std::slice::from_ref(&object), &[])
            .unwrap();
        assert!(scene
            .layers
            .iter()
            .any(|layer| layer.svg.contains("data:image/png;base64,")));
        assert_eq!(serde_json::to_value(&object).unwrap(), before);
        let revision = content.external_revision();
        object.data["url"] = json!("https://example.test/new.png");
        assert!(content.external_image(&object).is_none());
        assert!(content
            .set_external_image(&object, &identity, bytes)
            .is_err());
        content.retain_document(std::slice::from_ref(&object));
        assert!(content.external_assets().is_empty());
        assert!(content.external_revision() > revision);
    }
    #[test]
    fn shared_asset_cache_evicts_old_bytes_and_allows_authorized_refetch() {
        let mut content = Content::default();
        for id in ["one", "two", "three"] {
            content.requested.insert(id.into());
            assert!(content
                .loaded_asset(id.into(), Ok(vec![1; 20 * 1024 * 1024]))
                .is_empty());
        }
        content.touch_asset("one");
        let evicted = content.loaded_asset("four".into(), Ok(vec![2; 20 * 1024 * 1024]));
        assert_eq!(evicted, vec!["two"]);
        assert!(!content.assets.contains_key("two"));
        assert!(!content.requested.contains("two"));
        assert!(content.assets.contains_key("one"));
        assert!(
            content
                .assets
                .values()
                .filter_map(|v| v.as_ref().ok())
                .map(Vec::len)
                .sum::<usize>()
                <= 64 * 1024 * 1024
        );
    }
}
