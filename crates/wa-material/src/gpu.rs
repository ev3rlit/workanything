use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    io::Cursor,
    sync::mpsc,
    time::{Duration, Instant},
};
use wgpu::util::DeviceExt;
pub(crate) struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    adapter: String,
    layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    vertex: wgpu::ShaderModule,
    programs: Vec<(String, wgpu::RenderPipeline)>,
}
impl Renderer {
    pub fn new() -> Result<Self> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY | wgpu::Backends::GL,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::LowPower,
            force_fallback_adapter: false,
            compatible_surface: None,
        }))
        .map_err(|_| bad("native GPU adapter를 찾을 수 없습니다. 저장된 정적 캡처를 사용하세요"))?;
        let info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("WorkAnything finite material worker"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::downlevel_defaults(),
            ..Default::default()
        }))
        .map_err(|_| bad("native GPU 장치를 시작하지 못했습니다"))?;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[&layout],
            push_constant_ranges: &[],
        });
        let vertex=device.create_shader_module(wgpu::ShaderModuleDescriptor{label:None,source:wgpu::ShaderSource::Wgsl(Cow::Borrowed("@vertex fn main(@builtin(vertex_index) index:u32)->@builtin(position) vec4<f32>{var p=array<vec2<f32>,3>(vec2<f32>(-1.0,-1.0),vec2<f32>(3.0,-1.0),vec2<f32>(-1.0,3.0));return vec4<f32>(p[index],0.0,1.0);}"))});
        Ok(Self {
            device,
            queue,
            adapter: format!("{} · {:?}", info.name, info.backend),
            layout,
            pipeline_layout,
            vertex,
            programs: vec![],
        })
    }
    fn program(&mut self, stage: &Stage) -> Result<wgpu::RenderPipeline> {
        let mut source = "#version 450\nlayout(set=0,binding=0) uniform Parameters {".to_owned();
        for i in 0..18 {
            source.push_str(&format!("vec4 u_slot{i};"));
        }
        source.push_str("} u_wa_params;\nlayout(set=0,binding=1) uniform texture2D u_wa_texture;\nlayout(set=0,binding=2) uniform sampler u_wa_sampler;\n#define u_content sampler2D(u_wa_texture,u_wa_sampler)\n#define u_resolution u_wa_params.u_slot0.xy\n#define u_time u_wa_params.u_slot0.z\n#define u_pointer u_wa_params.u_slot1.xy\n");
        for (i, (name, value)) in stage.uniforms.iter().enumerate() {
            let suffix = if value.is_array() {
                ""
            } else if value.is_boolean() {
                ".x > 0.5"
            } else {
                ".x"
            };
            source.push_str(&format!(
                "#define {name} (u_wa_params.u_slot{}{suffix})\n",
                i + 2
            ));
        }
        source.push_str("layout(location=0) out vec4 u_wa_result;\n");
        source.push_str(&stage.source);
        source.push_str("\nvoid main(){mainImage(u_wa_result,gl_FragCoord.xy);u_wa_result=clamp(u_wa_result,vec4(0.0),vec4(1.0));}");
        let key = format!("{:x}", Sha256::digest(source.as_bytes()));
        if let Some(index) = self.programs.iter().position(|(id, _)| id == &key) {
            let entry = self.programs.remove(index);
            let result = entry.1.clone();
            self.programs.push(entry);
            return Ok(result);
        }
        let module = naga::front::glsl::Frontend::default()
            .parse(
                &naga::front::glsl::Options {
                    stage: naga::ShaderStage::Fragment,
                    defines: Default::default(),
                },
                &source,
            )
            .map_err(|error| {
                bad(format!(
                    "GLSL: {}",
                    error
                        .emit_to_string(&source)
                        .chars()
                        .take(1000)
                        .collect::<String>()
                ))
            })?;
        naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::empty(),
        )
        .validate(&module)
        .map_err(|error| {
            bad(format!(
                "GLSL 검증: {}",
                error.to_string().chars().take(1000).collect::<String>()
            ))
        })?;
        self.device.push_error_scope(wgpu::ErrorFilter::Validation);
        let fragment = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: None,
                source: wgpu::ShaderSource::Naga(Cow::Owned(module)),
            });
        let pipeline = self
            .device
            .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: None,
                layout: Some(&self.pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &self.vertex,
                    entry_point: Some("main"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &fragment,
                    entry_point: Some("main"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: wgpu::TextureFormat::Rgba8Unorm,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview: None,
                cache: None,
            });
        if let Some(error) = pollster::block_on(self.device.pop_error_scope()) {
            return Err(bad(format!(
                "GPU GLSL: {}",
                error.to_string().chars().take(1000).collect::<String>()
            )));
        }
        if self.programs.len() >= 16 {
            self.programs.remove(0);
        }
        self.programs.push((key, pipeline.clone()));
        Ok(pipeline)
    }
    fn texture(&self, width: u32, height: u32) -> wgpu::Texture {
        self.device.create_texture(&wgpu::TextureDescriptor {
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
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        })
    }
    pub fn render(&mut self, request: &RenderRequest) -> Result<RenderOutput> {
        let start = Instant::now();
        let (width, height) = validate_request(request)?;
        let mut content = self.texture(width, height);
        let pixels = if let Some(raster) = &request.content {
            let bytes = STANDARD
                .decode(&raster.rgba)
                .map_err(|_| bad("콘텐츠 RGBA 형식 오류"))?;
            if bytes.len() != raster.width as usize * raster.height as usize * 4 {
                return Err(bad("콘텐츠 RGBA 크기가 맞지 않습니다"));
            }
            let image = image::RgbaImage::from_raw(raster.width, raster.height, bytes)
                .ok_or_else(|| bad("콘텐츠 크기 오류"))?;
            image::imageops::resize(&image, width, height, image::imageops::FilterType::Triangle)
                .into_raw()
        } else {
            vec![0; width as usize * height as usize * 4]
        };
        self.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &content,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: Some(height),
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        let sampler = self.device.create_sampler(&wgpu::SamplerDescriptor {
            label: None,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        for stage in &request.stages {
            let pipeline = self.program(stage)?;
            let mut slots = [[0f32; 4]; 18];
            slots[0] = [
                width as f32,
                height as f32,
                request.time.clamp(0., 86400.) as f32,
                0.,
            ];
            slots[1] = [
                (request.pointer[0].clamp(0., 1.) * f64::from(width)) as f32,
                (request.pointer[1].clamp(0., 1.) * f64::from(height)) as f32,
                0.,
                0.,
            ];
            for (i, value) in stage.uniforms.values().enumerate() {
                if let Some(array) = value.as_array() {
                    for (k, value) in array.iter().enumerate() {
                        slots[i + 2][k] = value.as_f64().unwrap() as f32;
                    }
                } else {
                    slots[i + 2][0] = if let Some(value) = value.as_bool() {
                        u8::from(value) as f32
                    } else {
                        value.as_f64().unwrap() as f32
                    };
                }
            }
            let bytes: Vec<_> = slots
                .iter()
                .flatten()
                .flat_map(|value| value.to_le_bytes())
                .collect();
            let buffer = self
                .device
                .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: None,
                    contents: &bytes,
                    usage: wgpu::BufferUsages::UNIFORM,
                });
            let input = content.create_view(&Default::default());
            let bind = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: buffer.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&input),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::Sampler(&sampler),
                    },
                ],
            });
            let target = self.texture(width, height);
            let view = target.create_view(&Default::default());
            let mut encoder = self.device.create_command_encoder(&Default::default());
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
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
                });
                pass.set_pipeline(&pipeline);
                pass.set_bind_group(0, &bind, &[]);
                pass.draw(0..3, 0..1);
            }
            self.queue.submit([encoder.finish()]);
            content = target;
        }
        let padded = (width * 4).div_ceil(256) * 256;
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: u64::from(padded) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &content,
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
        let submission = self.queue.submit([encoder.finish()]);
        let (tx, rx) = mpsc::channel();
        buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |result| {
                let _ = tx.send(result);
            });
        self.device
            .poll(wgpu::PollType::Wait {
                submission_index: Some(submission),
                timeout: Some(Duration::from_secs(2)),
            })
            .map_err(|_| bad("GPU readback 시간 제한·장치 오류"))?;
        rx.recv_timeout(Duration::from_secs(1))
            .map_err(|_| bad("GPU readback 시간 초과"))?
            .map_err(|_| bad("GPU readback 실패"))?;
        let view = buffer.slice(..).get_mapped_range();
        let mut pixels = Vec::with_capacity(width as usize * height as usize * 4);
        for row in view.chunks_exact(padded as usize) {
            pixels.extend_from_slice(&row[..width as usize * 4]);
        }
        drop(view);
        buffer.unmap();
        let digest = format!("{:x}", Sha256::digest(&pixels));
        let image = image::RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| bad("GPU 출력 크기 오류"))?;
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut png, image::ImageFormat::Png)
            .map_err(|_| bad("GPU PNG 인코딩 실패"))?;
        Ok(RenderOutput {
            bounds: None,
            covered_ids: Vec::new(),
            local_snapshot: None,
            width,
            height,
            png: STANDARD.encode(png.into_inner()),
            adapter: self.adapter.clone(),
            frame_sha256: digest,
            elapsed_ms: start.elapsed().as_millis(),
        })
    }
}
