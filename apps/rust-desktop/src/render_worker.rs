//! CPU render work owns no UI locks. Plans use a latest-only bounded mailbox;
//! texture jobs use a small queue and are checked against their source key.
use super::*;
use std::sync::{mpsc, Arc, Condvar, Mutex};
pub(super) struct Snapshot {
    fonts: Arc<(Vec<wa_canvas::Asset>, Vec<Object>)>,
    revisions: (u64, u64, u64),
    assets: HashMap<String, Result<Vec<u8>, String>>,
    external: HashMap<String, ExternalImage>,
    private: HashMap<String, CachedWidget>,
    native: HashMap<String, CachedNativeWidget>,
    previews: HashMap<String, crate::device_panel::PrivatePreview>,
    textures: HashMap<String, egui::TextureHandle>,
    bounds: HashMap<String, [f64; 4]>,
    covered: HashMap<String, std::collections::HashSet<String>>,
    scale: f32,
}
impl Snapshot {
    pub fn from_content(content: &Content) -> Self {
        Self {
            fonts: content.font_inputs.clone(),
            revisions: content.scene_revision(),
            assets: content.assets.clone(),
            external: content.external_images.clone(),
            private: content.private_widgets.clone(),
            native: content.native_widgets.clone(),
            previews: content.private_previews.clone(),
            textures: content.material_textures.clone(),
            bounds: content.material_bounds.clone(),
            covered: content.material_covered_ids.clone(),
            scale: content.widget_scale,
        }
    }
    fn apply(self, content: &mut Content) -> Result<(), String> {
        if content.fonts_revision != self.revisions.0 {
            content
                .rasterizer
                .fonts(&self.fonts.0, &self.fonts.1)
                .map_err(|e| e.to_string())?;
        }
        content.fonts_revision = self.revisions.0;
        content.assets_revision = self.revisions.1;
        content.private_revision = self.revisions.2;
        content.assets = self.assets;
        content.asset_data_uris.clear();
        content.external_images = self.external;
        content.private_widgets = self.private;
        content.native_widgets = self.native;
        content.private_previews = self.previews;
        content.material_textures = self.textures;
        content.material_bounds = self.bounds;
        content.material_covered_ids = self.covered;
        content.widget_scale = self.scale;
        Ok(())
    }
}
pub(super) struct PlanJob {
    pub key: String,
    pub objects: Vec<Object>,
    pub previews: Vec<Object>,
    pub snapshot: Snapshot,
    pub ctx: egui::Context,
}
#[derive(Default)]
struct Mailbox {
    job: Option<PlanJob>,
    result: Option<PlannedCanvas>,
    stop: bool,
}
pub(super) struct Planner(Arc<(Mutex<Mailbox>, Condvar)>);
impl Default for Planner {
    fn default() -> Self {
        let state = Arc::new((Mutex::new(Mailbox::default()), Condvar::new()));
        let worker = state.clone();
        std::thread::Builder::new()
            .name("wa-canvas-plan".into())
            .spawn(move || {
                let mut content = Content::default();
                loop {
                    let job = {
                        let (lock, cv) = &*worker;
                        let mut state = lock.lock().unwrap();
                        while state.job.is_none() && !state.stop {
                            state = cv.wait(state).unwrap();
                        }
                        if state.stop {
                            break;
                        }
                        state.job.take().unwrap()
                    };
                    let scene = job
                        .snapshot
                        .apply(&mut content)
                        .and_then(|()| content.render_plan(&job.objects, &job.previews));
                    let mut rendered = wa_canvas::layout_flattened(&job.objects)
                        .unwrap_or_else(|_| job.objects.clone());
                    rendered.extend(
                        job.objects
                            .iter()
                            .filter(|object| {
                                object.kind == "shader"
                                    && object.data["libraryMember"]["namespace"]
                                        != "workanything.library-member.v1"
                            })
                            .cloned(),
                    );
                    worker.0.lock().unwrap().result = Some(PlannedCanvas {
                        key: job.key,
                        scene,
                        rendered,
                        objects: job.objects,
                    });
                    job.ctx.request_repaint();
                }
            })
            .expect("canvas planner");
        Self(state)
    }
}
impl Planner {
    pub fn submit(&self, job: PlanJob) {
        self.0 .0.lock().unwrap().job = Some(job);
        self.0 .1.notify_one();
    }
    pub fn take(&self) -> Option<PlannedCanvas> {
        self.0 .0.lock().unwrap().result.take()
    }
}
impl Drop for Planner {
    fn drop(&mut self) {
        let mut state = self.0 .0.lock().unwrap();
        state.stop = true;
        state.job = None;
        state.result = None;
        self.0 .1.notify_one();
    }
}

pub(super) enum RasterSource {
    Svg(String),
    Mermaid(String),
}
pub(super) struct RasterJob {
    pub id: String,
    pub key: String,
    pub source: RasterSource,
    pub scale: f32,
    pub fonts: Arc<(Vec<wa_canvas::Asset>, Vec<Object>)>,
    pub revision: u64,
    pub assets_revision: u64,
    pub ctx: egui::Context,
}
pub(super) struct RasterResult {
    pub id: String,
    pub key: String,
    pub image: Result<egui::ColorImage, String>,
    pub mermaid: bool,
    pub revisions: (u64, u64),
    pub ctx: egui::Context,
}
pub(super) struct RasterWorker {
    tx: mpsc::SyncSender<RasterJob>,
    pub rx: mpsc::Receiver<RasterResult>,
}
impl Default for RasterWorker {
    fn default() -> Self {
        let (tx, jobs) = mpsc::sync_channel::<RasterJob>(4);
        let (results, rx) = mpsc::sync_channel(4);
        std::thread::Builder::new()
            .name("wa-canvas-raster".into())
            .spawn(move || {
                let mut rasterizer = wa_render::Rasterizer::default();
                let mut revision = 0;
                while let Ok(job) = jobs.recv() {
                    let mermaid = matches!(&job.source, RasterSource::Mermaid(_));
                    let image = (|| -> Result<egui::ColorImage, String> {
                        if revision != job.revision {
                            rasterizer
                                .fonts(&job.fonts.0, &job.fonts.1)
                                .map_err(|e| e.to_string())?;
                            revision = job.revision;
                        }
                        let svg = match job.source {
                            RasterSource::Svg(svg) => svg,
                            RasterSource::Mermaid(text) => {
                                mermaid_rs_renderer::render(&text).map_err(|e| e.to_string())?
                            }
                        };
                        let png = rasterizer.svg(&svg, job.scale).map_err(|e| e.to_string())?;
                        let image = image::load_from_memory(&png)
                            .map_err(|e| e.to_string())?
                            .to_rgba8();
                        Ok(egui::ColorImage::from_rgba_unmultiplied(
                            [image.width() as usize, image.height() as usize],
                            image.as_raw(),
                        ))
                    })();
                    if results
                        .send(RasterResult {
                            id: job.id,
                            key: job.key,
                            image,
                            mermaid,
                            revisions: (job.revision, job.assets_revision),
                            ctx: job.ctx.clone(),
                        })
                        .is_err()
                    {
                        break;
                    }
                    job.ctx.request_repaint();
                }
            })
            .expect("canvas raster worker");
        Self { tx, rx }
    }
}
impl RasterWorker {
    pub fn submit(&self, job: RasterJob) -> bool {
        self.tx.try_send(job).is_ok()
    }
}

#[cfg(test)]
mod plan_tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn canvas_plan_prepares_once_per_key_and_only_accepts_current_results() {
        // A controlled mailbox keeps completion order independent of CPU speed.
        let state = Arc::new((Mutex::new(Mailbox::default()), Condvar::new()));
        let mut content = Content::interactive();
        content.planner = Some(Planner(state.clone()));
        let context = egui::Context::default();
        let prepared = Cell::new(0);
        let object: Object = serde_json::from_value(serde_json::json!({
            "id":"shape", "kind":"shape", "x":12, "y":20,
            "width":30, "height":40, "data":{}
        }))
        .unwrap();
        assert!(content
            .prepared_plan(
                &context,
                "first",
                || {
                    prepared.set(prepared.get() + 1);
                    vec![object.clone()]
                },
                &[],
            )
            .is_none());
        for _ in 0..8 {
            assert!(content
                .prepared_plan(&context, "first", || panic!("pending input copied"), &[])
                .is_none());
        }
        assert_eq!(prepared.get(), 1);
        let first = state.0.lock().unwrap().job.take().unwrap();
        assert_eq!(first.objects[0].x, 12.);
        let mut moved = object.clone();
        moved.x = 84.;
        assert!(content
            .prepared_plan(&context, "moved", || vec![moved.clone()], &[])
            .is_none());
        // The worker finishes the obsolete generation after a newer request.
        state.0.lock().unwrap().result = Some(PlannedCanvas {
            key: first.key,
            scene: Ok(Default::default()),
            rendered: first.objects.clone(),
            objects: first.objects,
        });
        assert!(content
            .prepared_plan(&context, "moved", || panic!("pending input copied"), &[])
            .is_none());
        let newest = state.0.lock().unwrap().job.take().unwrap();
        assert_eq!(newest.objects[0].x, 84.);
        state.0.lock().unwrap().result = Some(PlannedCanvas {
            key: newest.key,
            scene: Ok(Default::default()),
            rendered: newest.objects.clone(),
            objects: newest.objects,
        });
        let result = content
            .prepared_plan(&context, "moved", || panic!("completed input copied"), &[])
            .unwrap();
        assert_eq!(result.key, "moved");
        assert_eq!(result.objects[0].x, 84.);
        assert_eq!(object.x, 12., "the shared source must stay unchanged");
    }
}
