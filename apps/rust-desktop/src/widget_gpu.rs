//! Bounded offscreen rendering of actual native widget meshes. The worker owns
//! its GPU, never reads the desktop framebuffer, and receives no IO capability.
use egui::{epaint::ClippedPrimitive, ColorImage, TextureId};
use std::{collections::HashSet, io::Cursor, sync::mpsc, time::Duration};
pub struct Job {
    pub id: String,
    pub key: String,
    pub size: [f32; 2],
    pub scale: f32,
    pub primitives: Vec<ClippedPrimitive>,
    pub textures: Vec<(TextureId, ColorImage)>,
    pub ctx: egui::Context,
}
pub struct Completed {
    pub id: String,
    pub key: String,
    pub result: Result<Vec<u8>, String>,
}
pub struct Worker {
    tx: mpsc::SyncSender<Job>,
    pub rx: mpsc::Receiver<Completed>,
}
impl Default for Worker {
    fn default() -> Self {
        let (tx, jobs) = mpsc::sync_channel::<Job>(2);
        let (results, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut renderer = None;
            while let Ok(job) = jobs.recv() {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    if renderer.is_none() {
                        renderer = Some(Renderer::new()?);
                    }
                    renderer.as_mut().unwrap().render(&job)
                }))
                .unwrap_or_else(|_| {
                    renderer = None;
                    Err("native widget GPU 작업이실패했습니다".into())
                });
                let _ = results.send(Completed {
                    id: job.id,
                    key: job.key,
                    result,
                });
                job.ctx.request_repaint();
            }
        });
        Self { tx, rx }
    }
}
impl Worker {
    pub fn submit(&self, job: Job) -> bool {
        self.tx.try_send(job).is_ok()
    }
}
struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    painter: egui_wgpu::Renderer,
}
impl Renderer {
    fn new() -> Result<Self, String> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY | wgpu::Backends::GL,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::LowPower,
            force_fallback_adapter: false,
            compatible_surface: None,
        }))
        .map_err(|e| format!("native widget GPU adapter: {e}"))?;
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("WorkAnything native widget compositor"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::downlevel_defaults(),
            ..Default::default()
        }))
        .map_err(|e| e.to_string())?;
        let painter = egui_wgpu::Renderer::new(
            &device,
            wgpu::TextureFormat::Rgba8Unorm,
            egui_wgpu::RendererOptions {
                dithering: false,
                ..Default::default()
            },
        );
        Ok(Self {
            device,
            queue,
            painter,
        })
    }
    fn render(&mut self, job: &Job) -> Result<Vec<u8>, String> {
        if !job.size.into_iter().all(|v| v.is_finite() && v > 0.) || job.textures.len() > 64 {
            return Err("native widget raster 입력 한도 오류".into());
        }
        let vertices: usize = job
            .primitives
            .iter()
            .map(|p| match &p.primitive {
                egui::epaint::Primitive::Mesh(mesh) => mesh.vertices.len(),
                _ => 1_000_001,
            })
            .sum();
        if vertices > 1_000_000
            || job
                .textures
                .iter()
                .map(|(_, image)| image.pixels.len() * 4)
                .sum::<usize>()
                > 64 * 1024 * 1024
        {
            return Err("native widget mesh/texture 한도 초과".into());
        }
        let scale = (1024. / job.size[0].max(job.size[1])).min(job.scale.clamp(0.125, 8.));
        let (width, height) = (
            (job.size[0] * scale).ceil().max(1.) as u32,
            (job.size[1] * scale).ceil().max(1.) as u32,
        );
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let mut uploaded = HashSet::new();
        for (id, image) in &job.textures {
            self.painter.update_texture(
                &self.device,
                &self.queue,
                *id,
                &egui::epaint::ImageDelta::full(image.clone(), egui::TextureOptions::LINEAR),
            );
            uploaded.insert(*id);
        }
        if job.primitives.iter().any(|p| match &p.primitive {
            egui::epaint::Primitive::Mesh(mesh) => !uploaded.contains(&mesh.texture_id),
            _ => true,
        }) {
            return Err("native widget texture 원문이없습니다".into());
        }
        let screen = egui_wgpu::ScreenDescriptor {
            size_in_pixels: [width, height],
            pixels_per_point: scale,
        };
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let mut commands = self.painter.update_buffers(
            &self.device,
            &self.queue,
            &mut encoder,
            &job.primitives,
            &screen,
        );
        let view = texture.create_view(&Default::default());
        {
            let mut pass = encoder
                .begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: None,
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &view,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Store,
                        },
                        depth_slice: None,
                    })],
                    depth_stencil_attachment: None,
                    timestamp_writes: None,
                    occlusion_query_set: None,
                })
                .forget_lifetime();
            self.painter.render(&mut pass, &job.primitives, &screen);
        }
        let padded = (width * 4).div_ceil(256) * 256;
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: u64::from(padded) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded),
                    rows_per_image: Some(height),
                },
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        commands.push(encoder.finish());
        let submitted = self.queue.submit(commands);
        let (tx, rx) = mpsc::channel();
        buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
        self.device
            .poll(wgpu::PollType::Wait {
                submission_index: Some(submitted),
                timeout: Some(Duration::from_secs(2)),
            })
            .map_err(|e| e.to_string())?;
        rx.recv_timeout(Duration::from_secs(1))
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let view = buffer.slice(..).get_mapped_range();
        let mut pixels = Vec::with_capacity(width as usize * height as usize * 4);
        for row in view.chunks_exact(padded as usize) {
            pixels.extend_from_slice(&row[..width as usize * 4]);
        }
        drop(view);
        buffer.unmap();
        for pixel in pixels.chunks_exact_mut(4) {
            if pixel[3] > 0 {
                for i in 0..3 {
                    pixel[i] = (u32::from(pixel[i]) * 255 / u32::from(pixel[3])).min(255) as u8;
                }
            }
        }
        for id in uploaded {
            self.painter.free_texture(&id);
        }
        let image = image::RgbaImage::from_raw(width, height, pixels)
            .ok_or("native widget pixel 크기오류")?;
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut png, image::ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        let png = png.into_inner();
        if png.len() > 5 * 1024 * 1024 {
            return Err("native widget PNG는최대5MiB입니다".into());
        }
        Ok(png)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "actual native GPU; task rust:test -- real_native_widget_gpu -- --ignored --nocapture"]
    fn real_native_widget_gpu() {
        let ctx = egui::Context::default();
        let output = ctx.run(Default::default(), |ctx| {
            egui::CentralPanel::default()
                .frame(egui::Frame::NONE)
                .show(ctx, |ui| {
                    ui.painter().rect_filled(
                        egui::Rect::from_min_max(egui::pos2(0., 0.), egui::pos2(32., 32.)),
                        0.,
                        egui::Color32::from_rgba_unmultiplied(255, 0, 0, 128),
                    );
                    ui.painter().text(
                        egui::pos2(1., 1.),
                        egui::Align2::LEFT_TOP,
                        "한글 Native",
                        egui::FontId::proportional(12.),
                        egui::Color32::WHITE,
                    );
                });
        });
        let atlas = ctx.fonts(|fonts| fonts.image());
        let primitives = ctx.tessellate(output.shapes, 1.);
        let job = Job {
            id: "actual".into(),
            key: "1".into(),
            size: [64., 64.],
            scale: 1.,
            primitives,
            textures: vec![(TextureId::Managed(0), atlas)],
            ctx,
        };
        let mut renderer = Renderer::new().unwrap();
        let png = renderer.render(&job).unwrap();
        let pixels = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(pixels.dimensions(), (64, 64));
        assert!(pixels
            .pixels()
            .any(|p| p[0] > 200 && p[1] < 20 && p[2] < 20));
        assert!(pixels
            .pixels()
            .any(|p| p[0] > 200 && p[1] > 200 && p[2] > 200));
        use base64::Engine;
        let raw:wa_core::Object=serde_json::from_value(serde_json::json!({"id":"widget","kind":"terminal","title":"native","x":0,"y":0,"width":64,"height":64,"z":0,"color":"#fff","parentId":null,"text":"","data":{"design":{"opacity":0.5}},"contentVersion":1})).unwrap();
        let mut visual = raw.clone();
        visual.data["__materializedEffect"] = serde_json::json!(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&png)
        ));
        let layer =
            wa_canvas::native_render_layer_with_visuals(&[raw], "widget", &[visual]).unwrap();
        let combined = wa_render::Rasterizer::default()
            .svg(&layer.svg, 1.)
            .unwrap();
        let combined = image::load_from_memory(&combined).unwrap().to_rgba8();
        assert!((i32::from(combined.get_pixel(25, 25)[3]) - 64).abs() <= 2);
        if let Ok(path) = std::env::var("WA_NATIVE_WIDGET_EVIDENCE") {
            use sha2::{Digest, Sha256};
            let path = std::path::PathBuf::from(path);
            let path = if path.is_absolute() {
                path
            } else {
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../..")
                    .join(path)
            };
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path,serde_json::to_vec_pretty(&serde_json::json!({"kind":"real-native-widget-gpu","command":"task rust:test -- real_native_widget -- --ignored --nocapture","gpuSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("widget_gpu.rs"))),"canvasLayersSourceSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../crates/wa-canvas/src/layers.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"passed":["actual egui meshes and fontatlas rendered on GPU","readback bounded PNG","premultiplied alpha converted for PNG"],"width":64,"height":64,"pngSha256":format!("{:x}",Sha256::digest(png)),"limitations":["headless offscreen GPU; no OS GUI input"]})).unwrap()).unwrap();
        }
    }
}
