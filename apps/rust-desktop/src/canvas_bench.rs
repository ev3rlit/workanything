//! Actual egui CPU frames. This is intentionally not an OS/GPU presentation or
//! collaboration latency benchmark, and does not evaluate that acceptance goal.
use super::*;
use sha2::{Digest, Sha256};
use std::time::Instant;

#[test]
#[ignore = "separate native egui CPU cold/warm measurement, not OS presented latency"]
fn headless_native_canvas_cpu_frames() {
    let mut reports = Vec::new();
    for count in [100, 1000] {
        let ctx = egui::Context::default();
        let mut view = CanvasView::default();
        let mut content = Content::default();
        let settings = Settings {
            grid: false,
            ..Default::default()
        };
        let mut objects = (0..count)
            .map(|index| Object {
                id: format!("object-{index}"),
                kind: "shape".into(),
                title: format!("Object {index}"),
                text: format!("Canvas {index}"),
                x: (index % 20) as f64 * 140.,
                y: (index / 20) as f64 * 110.,
                width: 120.,
                height: 80.,
                z: index as f64,
                color: if index % 2 == 0 { "#edf4ff" } else { "#f5f1e7" }.into(),
                parent_id: None,
                data: json!({"shape":"rectangle"}),
                content_version: 1,
            })
            .collect::<Vec<_>>();
        let mut time = 0.;
        let mut frame = |generation: &str, objects: &[Object]| {
            let started = Instant::now();
            let visibility_started = Instant::now();
            assert!(!view.visible_source_ids(objects, generation).is_empty());
            let visibility_ms = visibility_started.elapsed().as_secs_f64() * 1000.;
            let mut operations = Vec::new();
            let output = ctx.run(
                egui::RawInput {
                    screen_rect: Some(Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(1280., 900.),
                    )),
                    time: Some(time),
                    ..Default::default()
                },
                |ctx| {
                    egui::CentralPanel::default()
                        .frame(egui::Frame::NONE)
                        .show(ctx, |ui| {
                            operations.extend(view.show(
                                ui,
                                objects,
                                &mut content,
                                &settings,
                                true,
                                generation,
                            ));
                        });
                },
            );
            time += 1. / 60.;
            let texture_updates = output.textures_delta.set.len();
            let primitives = ctx.tessellate(output.shapes, output.pixels_per_point);
            let vertices: usize = primitives
                .iter()
                .map(|primitive| match &primitive.primitive {
                    egui::epaint::Primitive::Mesh(mesh) => mesh.vertices.len(),
                    _ => 0,
                })
                .sum();
            assert!(operations.is_empty());
            assert!(view.native_error.is_none(), "{:?}", view.native_error);
            assert!(!view.native.layers.is_empty());
            assert!(vertices > 0);
            (
                started.elapsed().as_secs_f64() * 1000.,
                vertices,
                texture_updates,
                visibility_ms,
            )
        };
        let cold = frame("cold", &objects);
        let mut warm = Vec::new();
        let mut warm_texture_updates = 0;
        let mut warm_visibility = Vec::new();
        for _ in 0..12 {
            let (measured, _, textures, visibility_ms) = frame("cold", &objects);
            warm.push(measured);
            warm_visibility.push(visibility_ms);
            warm_texture_updates += textures;
        }
        objects[0].color = "#ffeedd".into();
        let changed = frame("changed-single-color", &objects);
        warm.sort_by(f64::total_cmp);
        warm_visibility.sort_by(f64::total_cmp);
        reports.push(json!({"objects":count,"viewport":[1280,900],"coldCpuMs":cold.0,"coldVisibilityCpuMs":cold.3,"coldVertices":cold.1,"coldTextureUpdates":cold.2,"warmSamples":warm,"warmP50Ms":warm[6],"warmP95Ms":warm[11],"warmVisibilitySamples":warm_visibility,"warmVisibilityP50Ms":warm_visibility[6],"warmVisibilityP95Ms":warm_visibility[11],"warmTextureUpdates":warm_texture_updates,"singleChangedColorCpuMs":changed.0,"singleChangedColorVisibilityCpuMs":changed.3,"singleChangedColorTextureUpdates":changed.2}));
    }
    let report = json!({"status":"measured","correctness":"passed","scope":"actual visible_source_ids + CanvasView::show in egui Context::run + tessellation, no OS input/window/GPU presentation or peer synchronization","latencyTargetEvaluated":false,"build":if cfg!(debug_assertions){"debug test"}else{"release test"},"cases":reports,"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"canvasSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("canvas.rs"))),"contentSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("content.rs"))),"testSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("canvas_bench.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"limitations":["system font database is process-global, so per-case cold Canvas caches do not mean a fresh OS font cache","no injected network delay or display acknowledgement","headless viewport culls invisible raster layers but computes the full source model"]});
    if let Ok(path) = std::env::var("WA_CANVAS_CPU_EVIDENCE") {
        let path = std::path::PathBuf::from(path);
        let path = if path.is_absolute() {
            path
        } else {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../..")
                .join(path)
        };
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap()
        }
        std::fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    }
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
