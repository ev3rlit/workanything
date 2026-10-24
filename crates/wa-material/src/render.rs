use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
use wa_core::Object;
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct RenderInputs {
    pub time: f64,
    pub pointer: [f64; 2],
}
impl Default for RenderInputs {
    fn default() -> Self {
        Self {
            time: 0.,
            pointer: [0.5, 0.5],
        }
    }
}
pub struct MaterializedDocument {
    pub objects: Vec<Object>,
    pub assets: Vec<wa_canvas::Asset>,
    pub source: Vec<Object>,
    pub warnings: Vec<String>,
    pub adapter: String,
    /// Only private PNG overrides, indexed by resolved IDs (including instance children).
    pub visuals: Vec<Object>,
    pub previews: Vec<Object>,
}
pub struct PreviewDocument<'a> {
    pub objects: &'a [Object],
    pub previews: &'a [Object],
    pub assets: &'a [wa_canvas::Asset],
    pub widgets: &'a [WidgetRaster],
}
fn display_sources(objects: &[Object]) -> Vec<Object> {
    objects
        .iter()
        .cloned()
        .map(|mut o| {
            if o.kind == "shader" {
                o.kind = "frame".into();
                o.text.clear();
            }
            o
        })
        .collect()
}
fn visual(document: &mut MaterializedDocument, node: &Object, key: &str, value: Value) {
    if let Some(object) = document.objects.iter_mut().find(|o| o.id == node.id) {
        object.data[key] = value.clone();
    }
    if let Some(object) = document.visuals.iter_mut().find(|o| o.id == node.id) {
        object.data[key] = value;
    } else {
        let mut object = node.clone();
        // Only fields produced here may cross the explicit visual boundary.
        // A plugin's opaque data may happen to use these same names.
        object.data = json!({});
        object.data[key] = value;
        document.visuals.push(object);
    }
}
fn ordered(value: &Value) -> Vec<&Value> {
    let mut list: Vec<_> = value
        .as_object()
        .into_iter()
        .flat_map(|m| m.values())
        .filter(|v| v["enabled"] != false)
        .collect();
    list.sort_by(|a, b| {
        a["order"]
            .as_f64()
            .unwrap_or(0.)
            .total_cmp(&b["order"].as_f64().unwrap_or(0.))
    });
    list
}
fn descendant(object: &Object, root: &str, objects: &[Object]) -> bool {
    if object.id == root {
        return true;
    }
    let mut parent = object.parent_id.as_deref();
    for _ in 0..64 {
        let Some(id) = parent else {
            return false;
        };
        if id == root {
            return true;
        }
        parent = objects
            .iter()
            .find(|o| o.id == id)
            .and_then(|o| o.parent_id.as_deref());
    }
    false
}
fn depth(object: &Object, objects: &[Object]) -> usize {
    let mut parent = object.parent_id.as_deref();
    let mut depth = 0;
    while let Some(id) = parent {
        depth += 1;
        if depth > 64 {
            break;
        }
        parent = objects
            .iter()
            .find(|o| o.id == id)
            .and_then(|o| o.parent_id.as_deref());
    }
    depth
}
fn check(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        Err(bad("효과 렌더링이 취소되었습니다"))
    } else {
        Ok(())
    }
}
struct Evaluation<'a> {
    root: Option<&'a str>,
    paint_limit: usize,
    widgets: &'a [WidgetRaster],
    previews: &'a [Object],
}
fn prepared_rasterizer(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    assets: &[wa_canvas::Asset],
) -> Result<(wa_render::Rasterizer, Vec<Object>)> {
    let mut renderer = wa_render::Rasterizer::default();
    let fonts: Vec<_> = assets
        .iter()
        .filter(|asset| asset.mime.starts_with("font/") || asset.mime.contains("font"))
        .cloned()
        .collect();
    renderer
        .fonts(&fonts, objects)
        .map_err(|error| bad(error.to_string()))?;
    let specs = wa_canvas::text_specs(objects, previews).map_err(|error| bad(error.to_string()))?;
    let layouts = renderer
        .layout_text(&specs)
        .map_err(|error| bad(error.to_string()))?;
    let mut overlays = visuals.to_vec();
    let mut indexes: std::collections::HashMap<_, _> = overlays
        .iter()
        .enumerate()
        .map(|(index, object)| (object.id.clone(), index))
        .collect();
    if let Some(source) = objects.first() {
        // Only resolved IDs and private text layout are read by attach_visuals.
        // Do not append virtual instance/Script nodes to the raw document.
        let mut template = source.clone();
        template.data = json!({});
        template.text.clear();
        template.title.clear();
        for (id, layout) in layouts {
            let index = *indexes.entry(id.clone()).or_insert_with(|| {
                let mut overlay = template.clone();
                overlay.id = id;
                overlays.push(overlay);
                overlays.len() - 1
            });
            overlays[index].data["__nativeTextLayout"] = serde_json::to_value(layout)
                .map_err(|_| bad("텍스트 배치를 렌더러에 전달할 수 없습니다"))?;
        }
    }
    Ok((renderer, overlays))
}
fn raster(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    assets: &[wa_canvas::Asset],
    node: &Object,
) -> Result<(Vec<u8>, u32, u32, Vec<String>)> {
    let local = display_sources(objects);
    let mapping = assets
        .iter()
        .map(|a| {
            (
                a.reference.clone(),
                format!("data:{};base64,{}", a.mime, STANDARD.encode(&a.bytes)),
            )
        })
        .collect();
    let (renderer, visuals) = prepared_rasterizer(&local, previews, visuals, assets)?;
    // Select the resolved instance subtree and neutralize only its outer effects.
    // Missing live pixels are rejected rather than baking a title placeholder.
    let layer = wa_canvas::native_local_content_layer_with_assets(
        &local, previews, &node.id, &visuals, &mapping,
    )
    .map_err(|e| bad(e.to_string()))?;
    let (width, height) = dimensions(node.width, node.height)?;
    let scale = (f64::from(width) / node.width).min(f64::from(height) / node.height);
    let png = renderer
        .svg(&layer.svg, scale as f32)
        .map_err(|e| bad(e.to_string()))?;
    let image = image::load_from_memory(&png)
        .map_err(|_| bad("효과 콘텐츠 PNG 읽기 실패"))?
        .to_rgba8();
    let (width, height) = (image.width(), image.height());
    Ok((image.into_raw(), width, height, layer.warnings))
}

fn materialize(
    host: &Host,
    objects: &[Object],
    assets: &[wa_canvas::Asset],
    inputs: RenderInputs,
    cancel: &AtomicBool,
    evaluation: Evaluation<'_>,
) -> Result<MaterializedDocument> {
    let Evaluation {
        root,
        paint_limit,
        widgets,
        previews,
    } = evaluation;
    check(cancel)?;
    if !inputs.time.is_finite() || !inputs.pointer.iter().all(|v| v.is_finite()) {
        return Err(bad("효과 시간·포인터는 유한해야 합니다"));
    }
    if assets.iter().map(|a| a.bytes.len()).sum::<usize>() > 64 * 1024 * 1024 {
        return Err(bad("효과 원본 첨부는 최대 64MiB입니다"));
    }
    let display = display_sources(objects);
    let mut resolved = wa_canvas::flatten_layout(
        &wa_canvas::compute_layout_with_script_previews(&display, previews)
            .map_err(|e| bad(e.to_string()))?,
    );
    let shaders: std::collections::HashMap<_, _> = objects
        .iter()
        .filter(|o| o.kind == "shader")
        .map(|o| (o.id.as_str(), o))
        .collect();
    for node in &mut resolved {
        if let Some(source) = shaders.get(node.id.as_str()) {
            node.kind = "shader".into();
            node.text = source.text.clone();
        }
    }
    let nodes: Vec<_> = resolved
        .iter()
        .filter(|o| root.is_none_or(|root| descendant(o, root, &resolved)))
        .collect();
    let requested = nodes
        .iter()
        .map(|node| {
            ordered(&node.data["design"]["fills"])
                .into_iter()
                .filter(|p| p["type"] == "shader")
                .count()
                + usize::from(node.kind == "shader")
        })
        .sum::<usize>();
    if requested > paint_limit {
        return Err(bad(format!(
            "이 렌더링의 shader paint 한도는 {paint_limit}개입니다"
        )));
    }
    if nodes
        .iter()
        .any(|node| ordered(&node.data["design"]["shaderEffects"]).len() > 4)
    {
        return Err(bad("콘텐츠 효과 체인은 최대 4개입니다"));
    }
    let mut derived = display;
    for object in &mut derived {
        if let Some(data) = object.data.as_object_mut() {
            data.remove("effectSnapshot");
            data.remove("__materializedPaints");
            data.remove("__materializedEffect");
        }
    }
    let mut document = MaterializedDocument {
        objects: derived,
        assets: assets.to_vec(),
        source: objects.to_vec(),
        warnings: vec![],
        adapter: String::new(),
        visuals: Vec::new(),
        previews: previews.to_vec(),
    };
    if widgets.len() > 64 || widgets.iter().map(|w| w.png.len()).sum::<usize>() > 32 * 1024 * 1024 {
        return Err(bad("개인widget은64개·총32MiB까지입니다"));
    }
    let mut widget_ids = std::collections::HashSet::new();
    for widget in widgets {
        if widget.png.len() > 5 * 1024 * 1024
            || widget.binding_revision.len() > 256
            || !widget_ids.insert(&widget.id)
        {
            return Err(bad("개인widgetID·revision·PNG한도를확인하세요"));
        }
        let node = resolved
            .iter()
            .find(|o| o.id == widget.id)
            .ok_or_else(|| bad("개인widget의현재문서오브젝트가없습니다"))?;
        if effect_fingerprint_with_previews(node, objects, previews)? != widget.source_fingerprint {
            return Err(bad("개인widget을만든문서원문이바뀌었습니다"));
        }
        let (width, height) = image::ImageReader::with_format(
            std::io::Cursor::new(&widget.png),
            image::ImageFormat::Png,
        )
        .into_dimensions()
        .map_err(|_| bad("개인widgetPNG헤더오류"))?;
        if width == 0
            || height == 0
            || width > 1024
            || height > 1024
            || u64::from(width) * u64::from(height) > 1_048_576
        {
            return Err(bad("개인widget은최대1024²입니다"));
        }
        visual(
            &mut document,
            node,
            "__materializedWidget",
            json!(format!(
                "data:image/png;base64,{}",
                STANDARD.encode(&widget.png)
            )),
        );
    }
    let mut paints = 0;
    let shader = |id: &str| {
        objects
            .iter()
            .find(|o| o.id == id && o.kind == "shader")
            .ok_or_else(|| bad("Shader 원본이 없습니다. 연결·정적 캡처를 확인하세요"))
    };
    for node in &nodes {
        if node.kind == "shader" {
            check(cancel)?;
            let output = host.render(
                &RenderRequest {
                    width: node.width,
                    height: node.height,
                    stages: vec![stage_for_shader(
                        node,
                        objects,
                        &node.data["__resolvedTheme"],
                    )?],
                    time: inputs.time,
                    pointer: inputs.pointer,
                    content: None,
                },
                cancel,
            )?;
            document.adapter = output.adapter;
            visual(
                &mut document,
                node,
                "__materializedEffect",
                json!(format!("data:image/png;base64,{}", output.png)),
            );
            paints += 1;
        }
        for paint in ordered(&node.data["design"]["fills"])
            .into_iter()
            .filter(|p| p["type"] == "shader")
        {
            check(cancel)?;
            paints += 1;
            if paints > paint_limit {
                return Err(bad(format!(
                    "이 렌더링의 shader paint 한도는 {paint_limit}개입니다"
                )));
            }
            let source = shader(paint["shaderId"].as_str().unwrap_or(""))?;
            let stage = stage_for_shader(source, objects, &node.data["__resolvedTheme"])?;
            let frame = host.render(
                &RenderRequest {
                    width: node.width,
                    height: node.height,
                    stages: vec![stage],
                    time: inputs.time,
                    pointer: inputs.pointer,
                    content: None,
                },
                cancel,
            )?;
            document.adapter = frame.adapter;
            let id = paint["id"]
                .as_str()
                .ok_or_else(|| bad("shader paint ID가 없습니다"))?;
            let mut paints = document
                .visuals
                .iter()
                .find(|o| o.id == node.id)
                .map(|o| o.data["__materializedPaints"].clone())
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({}));
            paints[id] = json!(format!("data:image/png;base64,{}", frame.png));
            visual(&mut document, node, "__materializedPaints", paints);
        }
    }
    let mut nodes = nodes;
    nodes.sort_by_key(|o| std::cmp::Reverse(depth(o, &resolved)));
    let mut effect_count = 0;
    for node in nodes {
        let effects = ordered(&node.data["design"]["shaderEffects"]);
        if effects.is_empty() {
            continue;
        }
        check(cancel)?;
        if effects.len() > 4 {
            return Err(bad("콘텐츠 효과 체인은 최대 4개입니다"));
        }
        effect_count += effects.len();
        if effect_count > 64 {
            return Err(bad("한 번의 출력은 콘텐츠 효과 64단계까지입니다"));
        }
        let (pixels, width, height, warnings) =
            raster(objects, previews, &document.visuals, &document.assets, node)?;
        document.warnings.extend(warnings);
        let stages = effects
            .into_iter()
            .map(|effect| {
                let source = shader(effect["shaderId"].as_str().unwrap_or(""))?;
                stage_for_shader(source, objects, &node.data["__resolvedTheme"])
            })
            .collect::<Result<Vec<_>>>()?;
        let output = host.render(
            &RenderRequest {
                width: node.width,
                height: node.height,
                stages,
                time: inputs.time,
                pointer: inputs.pointer,
                content: Some(Raster {
                    width,
                    height,
                    rgba: STANDARD.encode(pixels),
                }),
            },
            cancel,
        )?;
        document.adapter = output.adapter;
        visual(
            &mut document,
            node,
            "__materializedEffect",
            json!(format!("data:image/png;base64,{}", output.png)),
        );
    }
    check(cancel)?;
    Ok(document)
}
/// Fresh whole-document evaluation for export. No screen cache is consulted.
pub fn render_export(
    host: &Host,
    objects: &[Object],
    assets: &[wa_canvas::Asset],
    inputs: RenderInputs,
    cancel: &AtomicBool,
) -> Result<MaterializedDocument> {
    render_export_with_previews(host, objects, &[], assets, inputs, cancel)
}
pub fn render_export_with_previews(
    host: &Host,
    objects: &[Object],
    previews: &[Object],
    assets: &[wa_canvas::Asset],
    inputs: RenderInputs,
    cancel: &AtomicBool,
) -> Result<MaterializedDocument> {
    materialize(
        host,
        objects,
        assets,
        inputs,
        cancel,
        Evaluation {
            root: None,
            paint_limit: 64,
            widgets: &[],
            previews,
        },
    )
}
/// Static fallback only. Caller supplies already-authorized shared asset bytes;
/// device widgets, network requests, private caches and GPU are not consulted.
pub fn render_saved_snapshots(
    objects: &[Object],
    previews: &[Object],
    assets: &[wa_canvas::Asset],
) -> Result<MaterializedDocument> {
    if assets.iter().map(|a| a.bytes.len()).sum::<usize>() > 64 * 1024 * 1024 {
        return Err(bad("정적snapshot첨부는총64MiB까지입니다"));
    }
    let display = display_sources(objects);
    let nodes = wa_canvas::flatten_layout(
        &wa_canvas::compute_layout_with_script_previews(&display, previews)
            .map_err(|e| bad(e.to_string()))?,
    );
    let mut document = MaterializedDocument {
        objects: objects.to_vec(),
        source: objects.to_vec(),
        previews: previews.to_vec(),
        visuals: Vec::new(),
        assets: assets.to_vec(),
        warnings: vec![
            "정적 공유 snapshot fallback입니다. 새 live 효과 렌더링을 통과한 결과가 아닙니다."
                .into(),
        ],
        adapter: "공유 PNG fallback · GPU 실행 안 함".into(),
    };
    let mut count = 0;
    for node in nodes {
        let shader = objects
            .iter()
            .any(|o| o.id == node.id && o.kind == "shader");
        if !shader
            && ordered(&node.data["design"]["shaderEffects"]).is_empty()
            && !ordered(&node.data["design"]["fills"])
                .iter()
                .any(|p| p["type"] == "shader")
        {
            continue;
        }
        let label: String = node
            .id
            .chars()
            .filter(|c| !c.is_control())
            .take(160)
            .collect();
        let snapshot = &node.data["effectSnapshot"];
        let asset = snapshot["url"]
            .as_str()
            .filter(|url| url.starts_with("/api/assets/"))
            .and_then(|url| {
                assets
                    .iter()
                    .find(|a| a.reference == url && a.mime == "image/png")
            });
        if snapshot["namespace"] != "workanything.effect-snapshot.v1" || asset.is_none() {
            document.warnings.push(format!(
                "{label}: 인증된 공유 효과 PNG가 없어 원본을 보존했습니다. 효과는 미확인입니다."
            ));
            continue;
        }
        if count >= 64 {
            document.warnings.push(format!(
                "{label}: 정적 PNG 64개 한도를 넘어 원본을 보존했습니다."
            ));
            continue;
        }
        let asset = asset.unwrap();
        if let Err(error) = snapshot_dimensions(&asset.bytes) {
            document.warnings.push(format!(
                "{label}: 공유 PNG를 읽지 못해 원본을 보존했습니다: {error}"
            ));
            continue;
        }
        let source = objects.iter().find(|o| o.id == node.id).unwrap_or(&node);
        let fingerprint = effect_fingerprint(source, objects).ok();
        let state = if snapshot["fingerprint"]
            .as_str()
            .is_some_and(|f| Some(f) == fingerprint.as_deref())
        {
            "원문과 일치"
        } else if snapshot["fingerprintVersion"] == 2 {
            "stale · 원문 변경 뒤 오래된 캡처"
        } else {
            "legacyUnknown · 이전 지문 방식, 재검증 필요"
        };
        document.warnings.push(format!("{label}: 명시 공유 PNG를 사용했습니다 ({state}). 개인 기기의 현재 실행 화면을 포함하지 않습니다."));
        if shader {
            if let Some(object) = document.objects.iter_mut().find(|o| o.id == node.id) {
                object.kind = "frame".into();
                object.text.clear();
            }
        }
        visual(
            &mut document,
            &node,
            "__materializedEffect",
            json!(format!(
                "data:image/png;base64,{}",
                STANDARD.encode(&asset.bytes)
            )),
        );
        count += 1;
    }
    Ok(document)
}
fn snapshot_dimensions(png: &[u8]) -> Result<(u32, u32)> {
    if png.len() > 5 * 1024 * 1024 {
        return Err(bad("공유PNG는최대5MiB입니다"));
    }
    let (width, height) =
        image::ImageReader::with_format(std::io::Cursor::new(png), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|_| bad("공유PNG헤더오류"))?;
    if width == 0
        || height == 0
        || width > 1024
        || height > 1024
        || u64::from(width) * u64::from(height) > 1_048_576
    {
        return Err(bad("공유PNG는최대1024²입니다"));
    }
    Ok((width, height))
}
/// The same renderer with the preview paint budget and a single subtree.
pub fn render_object(
    host: &Host,
    id: &str,
    objects: &[Object],
    assets: &[wa_canvas::Asset],
    inputs: RenderInputs,
    cancel: &AtomicBool,
) -> Result<RenderOutput> {
    render_object_private(host, id, objects, assets, &[], inputs, cancel)
}
/// Preview only. Device-private pixels are never accepted by `render_export`.
pub fn render_object_private(
    host: &Host,
    id: &str,
    objects: &[Object],
    assets: &[wa_canvas::Asset],
    widgets: &[WidgetRaster],
    inputs: RenderInputs,
    cancel: &AtomicBool,
) -> Result<RenderOutput> {
    render_preview(
        host,
        id,
        PreviewDocument {
            objects,
            previews: &[],
            assets,
            widgets,
        },
        inputs,
        cancel,
    )
}
pub fn render_preview(
    host: &Host,
    id: &str,
    scene: PreviewDocument<'_>,
    inputs: RenderInputs,
    cancel: &AtomicBool,
) -> Result<RenderOutput> {
    let PreviewDocument {
        objects,
        previews,
        assets,
        widgets,
    } = scene;
    let started = Instant::now();
    let document = materialize(
        host,
        objects,
        assets,
        inputs,
        cancel,
        Evaluation {
            root: Some(id),
            paint_limit: 8,
            widgets,
            previews,
        },
    )?;
    let local_snapshot = if let Some(uri) = document
        .visuals
        .iter()
        .find(|o| o.id == id)
        .and_then(|o| o.data["__materializedEffect"].as_str())
    {
        let png = uri
            .strip_prefix("data:image/png;base64,")
            .ok_or_else(|| bad("로컬효과PNG형식오류"))?
            .to_owned();
        let bytes = STANDARD.decode(&png).map_err(|_| bad("로컬효과PNG오류"))?;
        let (width, height) =
            image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png)
                .into_dimensions()
                .map_err(|_| bad("로컬효과PNG크기오류"))?;
        Some(SnapshotRaster { width, height, png })
    } else {
        let resolved = wa_canvas::flatten_layout(
            &wa_canvas::compute_layout_with_script_previews(objects, previews)
                .map_err(|e| bad(e.to_string()))?,
        );
        let node = resolved
            .iter()
            .find(|o| o.id == id)
            .ok_or_else(|| bad("로컬효과원본오류"))?;
        let (pixels, width, height, _) =
            raster(objects, previews, &document.visuals, assets, node)?;
        let image = image::RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| bad("로컬PNG크기오류"))?;
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut png, image::ImageFormat::Png)
            .map_err(|_| bad("로컬PNG인코딩오류"))?;
        Some(SnapshotRaster {
            width,
            height,
            png: STANDARD.encode(png.into_inner()),
        })
    };
    world_output(
        id,
        WorldScene {
            objects,
            previews,
            visuals: &document.visuals,
            assets: &document.assets,
        },
        document.adapter,
        started,
        local_snapshot,
    )
}
/// Recompose a reviewed object-local snapshot with current outer transforms and clips.
pub fn render_snapshot(id: &str, objects: &[Object], png: &[u8]) -> Result<RenderOutput> {
    if png.len() > 5 * 1024 * 1024 {
        return Err(bad("공유효과PNG는최대5MiB입니다"));
    }
    let (width, height) =
        image::ImageReader::with_format(std::io::Cursor::new(png), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|_| bad("공유효과PNG헤더오류"))?;
    if width == 0
        || height == 0
        || width > 1024
        || height > 1024
        || u64::from(width) * u64::from(height) > 1_048_576
    {
        return Err(bad("공유효과PNG는최대1024²입니다"));
    }
    let mut visual = objects
        .iter()
        .find(|o| o.id == id)
        .cloned()
        .ok_or_else(|| bad("공유효과원본이없습니다"))?;
    visual.data = json!({});
    visual.data["__materializedEffect"] =
        json!(format!("data:image/png;base64,{}", STANDARD.encode(png)));
    world_output(
        id,
        WorldScene {
            objects,
            previews: &[],
            visuals: &[visual],
            assets: &[],
        },
        "공유 PNG · GPU 사용 안 함".into(),
        Instant::now(),
        None,
    )
}
struct WorldScene<'a> {
    objects: &'a [Object],
    previews: &'a [Object],
    visuals: &'a [Object],
    assets: &'a [wa_canvas::Asset],
}
fn world_output(
    id: &str,
    scene: WorldScene<'_>,
    adapter: String,
    started: Instant,
    local_snapshot: Option<SnapshotRaster>,
) -> Result<RenderOutput> {
    let WorldScene {
        objects,
        previews,
        visuals,
        assets,
    } = scene;
    let native_objects = display_sources(objects);
    let (renderer, visuals) = prepared_rasterizer(&native_objects, previews, visuals, assets)?;
    let asset_mapping = assets
        .iter()
        .map(|a| {
            (
                a.reference.clone(),
                format!("data:{};base64,{}", a.mime, STANDARD.encode(&a.bytes)),
            )
        })
        .collect();
    let layer = wa_canvas::native_render_layer_with_assets(
        &native_objects,
        previews,
        id,
        &visuals,
        &asset_mapping,
    )
    .map_err(|e| bad(e.to_string()))?;
    let (width, height) = dimensions(
        (layer.bounds[2] - layer.bounds[0]).max(1.),
        (layer.bounds[3] - layer.bounds[1]).max(1.),
    )?;
    let scale = (f64::from(width) / (layer.bounds[2] - layer.bounds[0]).max(1.))
        .min(f64::from(height) / (layer.bounds[3] - layer.bounds[1]).max(1.));
    let bytes = renderer
        .svg(&layer.svg, scale as f32)
        .map_err(|e| bad(e.to_string()))?;
    let rendered = image::load_from_memory(&bytes)
        .map_err(|_| bad("world효과PNG오류"))?
        .to_rgba8();
    let (width, height) = (rendered.width(), rendered.height());
    let pixels = rendered.into_raw();
    let digest = format!("{:x}", Sha256::digest(&pixels));
    let image = image::RgbaImage::from_raw(width, height, pixels)
        .ok_or_else(|| bad("효과 PNG 크기 오류"))?;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|_| bad("효과 PNG 인코딩 실패"))?;
    Ok(RenderOutput {
        width,
        height,
        png: STANDARD.encode(png.into_inner()),
        adapter,
        frame_sha256: digest,
        elapsed_ms: started.elapsed().as_millis(),
        bounds: Some(layer.bounds),
        covered_ids: layer.covered_ids.into_iter().collect(),
        local_snapshot,
    })
}
