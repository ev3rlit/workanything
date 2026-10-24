use crate::{
    compute_layout, connector_geometry, flatten_layout, geometry::rotation, number, path_to_svg,
    shape_path, ResolvedObject, Result,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use wa_core::Object;

#[derive(Clone, Debug)]
pub struct ExportResult {
    pub content: String,
    pub warnings: Vec<String>,
}
pub fn svg_group_id(id: &str) -> String {
    format!(
        "wa-{}",
        id.bytes()
            .fold(0xcbf29ce484222325u64, |hash, byte| (hash ^ u64::from(byte))
                .wrapping_mul(0x100000001b3))
    )
}
pub(crate) fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn safe_url(value: &str) -> bool {
    value.starts_with("/api/assets/")
        || [
            "data:image/png;base64,",
            "data:image/jpeg;base64,",
            "data:image/webp;base64,",
            "data:image/gif;base64,",
        ]
        .iter()
        .any(|prefix| value.starts_with(prefix))
        || url_http(value)
}
fn url_http(value: &str) -> bool {
    value.starts_with("https://") && !value.contains(['\n', '\r', '\0'])
}
fn svg_color(value: &str) -> String {
    if let Ok(color) = crate::color_rgba(value, 1.) {
        format!(
            "rgba({},{},{},{})",
            (color[0].clamp(0., 1.) * 255.).round(),
            (color[1].clamp(0., 1.) * 255.).round(),
            (color[2].clamp(0., 1.) * 255.).round(),
            color[3].clamp(0., 1.)
        )
    } else {
        value.into()
    }
}
pub(crate) fn blend(value: &Value) -> &str {
    value
        .as_str()
        .filter(|value| {
            [
                "normal",
                "multiply",
                "screen",
                "overlay",
                "darken",
                "lighten",
                "color-dodge",
                "color-burn",
                "hard-light",
                "soft-light",
                "difference",
                "exclusion",
                "hue",
                "saturation",
                "color",
                "luminosity",
            ]
            .contains(value)
        })
        .unwrap_or("normal")
}
pub(crate) fn prepare_roots_with_previews(
    objects: &[Object],
    previews: &[Object],
) -> Result<(Vec<ResolvedObject>, Vec<Object>)> {
    prepare_roots_with_assets(objects, previews, &std::collections::BTreeMap::new())
}
/// Bind authenticated/private bytes only after validating and resolving the
/// source document. The returned source metadata never contains these bytes.
pub(crate) fn prepare_roots_with_assets(
    objects: &[Object],
    previews: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
) -> Result<(Vec<ResolvedObject>, Vec<Object>)> {
    // These names are private only in a resolved/visual sidecar. The document
    // schema does not reserve them: arbitrary plugin payload must round-trip.
    let source = objects.to_vec();
    wa_core::validate_objects(&source)?;
    let mut working = source.clone();
    for object in &mut working {
        strip_visual_fields(object);
    }
    let mut roots = if previews.is_empty() {
        compute_layout(&working)?
    } else {
        crate::layout::compute_layout_with_script_previews(&working, previews)?
    };
    fn strip(nodes: &mut [ResolvedObject]) {
        for node in nodes {
            strip_visual_fields(&mut node.object);
            strip(&mut node.children);
        }
    }
    strip(&mut roots);
    fn bind(nodes: &mut [ResolvedObject], bindings: &std::collections::BTreeMap<String, String>) {
        for node in nodes {
            crate::rebind_assets(std::slice::from_mut(&mut node.object), bindings);
            bind(&mut node.children, bindings);
        }
    }
    if !bindings.is_empty() {
        bind(&mut roots, bindings);
    }
    crate::text::attach_specs(&mut roots);
    Ok((roots, source))
}
pub(crate) fn strip_visual_fields(object: &mut Object) {
    if let Some(data) = object.data.as_object_mut() {
        for key in [
            "__materializedPaints",
            "__materializedEffect",
            "__materializedWidget",
            "__nativeTextBounds",
            "__nativeTextSpec",
            "__nativeTextLayout",
            "__nativeOverlay",
            "__nativeAncestorOnly",
            "__nativeShader",
        ] {
            data.remove(key);
        }
    }
}
pub(crate) fn validate_native_png(uri: &str) -> Result<()> {
    if uri.len() > 5 * 1024 * 1024 {
        return Err(crate::invalid("파생 PNG는최대5MiB입니다"));
    }
    let encoded = uri
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| crate::invalid("파생 이미지는내장PNG여야합니다"))?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| crate::invalid("파생 PNG base64오류"))?;
    let (width, height) =
        image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|_| crate::invalid("파생 PNG헤더오류"))?;
    if width == 0
        || height == 0
        || width > 4096
        || height > 4096
        || u64::from(width) * u64::from(height) > 4_000_000
    {
        return Err(crate::invalid("파생 PNG는최대400만픽셀입니다"));
    }
    Ok(())
}
pub fn export_svg(objects: &[Object], title: &str) -> Result<ExportResult> {
    export_svg_with_visuals(objects, &[], title, &std::collections::HashSet::new())
}
/// Render a validated raw document plus private resolved-id visual overlays.
/// Selection keeps ancestor transform/clip/effects and never revalidates a
/// flattened synthetic identifier as a persistent object id.
pub fn export_svg_with_visuals(
    objects: &[Object],
    visuals: &[Object],
    title: &str,
    selection: &std::collections::HashSet<String>,
) -> Result<ExportResult> {
    export_svg_with_previews(objects, &[], visuals, title, selection)
}
pub fn export_svg_with_previews(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    title: &str,
    selection: &std::collections::HashSet<String>,
) -> Result<ExportResult> {
    export_svg_with_assets(
        objects,
        previews,
        visuals,
        &std::collections::BTreeMap::new(),
        title,
        selection,
    )
}
pub fn export_svg_with_assets(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
    title: &str,
    selection: &std::collections::HashSet<String>,
) -> Result<ExportResult> {
    let (mut roots, source) = prepare_roots_with_assets(objects, previews, bindings)?;
    let visuals = visuals
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    crate::layers::attach_visuals(&mut roots, &visuals)?;
    if !selection.is_empty() {
        roots = roots
            .iter()
            .filter_map(|root| crate::layers::selected_tree(root, selection))
            .collect();
        if roots.is_empty() {
            return Err(crate::invalid("선택한 표시노드를찾을수없습니다"));
        }
    }
    let flat = flatten_layout(&roots);
    let [left, top, right, bottom] = crate::layers::world_bounds(&roots)?;
    let mut warnings = Vec::new();
    let mut body = String::new();
    for node in &roots {
        body.push_str(&render(node, None, &flat, &mut warnings, None)?);
    }
    let metadata = escape(&serde_json::to_string(&source)?);
    Ok(ExportResult{content:format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\"><title>{}</title><metadata id=\"workanything-document\">{}</metadata>{}</svg>",(right-left).max(1.),(bottom-top).max(1.),left,top,(right-left).max(1.),(bottom-top).max(1.),escape(title),metadata,body),warnings})
}
pub fn export_html(objects: &[Object], title: &str) -> Result<ExportResult> {
    let svg = export_svg(objects, title)?;
    let source = objects.to_vec();
    let json = serde_json::to_string(&source)?
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026");
    Ok(ExportResult{content:format!("<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:;\"><title>{}</title><style>html,body{{margin:0;background:#f6f5f0;color:#181818;font-family:system-ui,sans-serif}}main{{padding:24px}}svg{{display:block;max-width:100%;height:auto}}h1{{font-size:20px}}</style></head><body><main><h1>{}</h1>{}</main><script type=\"application/json\" id=\"workanything-document\">{}</script></body></html>",escape(title),escape(title),svg.content,json),warnings:svg.warnings})
}
pub(crate) fn render(
    node: &ResolvedObject,
    parent: Option<&Object>,
    scene: &[Object],
    warnings: &mut Vec<String>,
    draw_ids: Option<&std::collections::HashSet<String>>,
) -> Result<String> {
    let o = &node.object;
    if o.data["hidden"] == true {
        return Ok(String::new());
    }
    let design = &o.data["design"];
    let x = o.x - parent.map(|p| p.x).unwrap_or(0.);
    let y = o.y - parent.map(|p| p.y).unwrap_or(0.);
    let id = svg_group_id(&o.id);
    let opacity =
        number(&design["opacity"], 1.).clamp(0., 1.) * number(&o.data["opacity"], 1.).clamp(0., 1.);
    let radius = number(&design["radius"], 0.).max(0.);
    let mut defs = String::new();
    let mut paints = Vec::new();
    let mut paint_blends = Vec::new();
    if let Some(fills) = design["fills"].as_object() {
        let mut fills: Vec<_> = fills
            .values()
            .filter(|paint| paint["enabled"] != false)
            .collect();
        fills.sort_by(|a, b| number(&a["order"], 0.).total_cmp(&number(&b["order"], 0.)));
        for (i, paint) in fills.iter().enumerate() {
            let before = paints.len();
            let pid = format!("{id}-p{i}");
            if paint["type"] == "shader" {
                if let Some(uri) = paint["id"]
                    .as_str()
                    .and_then(|paint_id| o.data["__materializedPaints"][paint_id].as_str())
                {
                    defs.push_str(&format!("<pattern id=\"{pid}\" patternUnits=\"userSpaceOnUse\" width=\"{}\" height=\"{}\"><image href=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\"/></pattern>",o.width,o.height,escape(uri),o.width,o.height));
                    paints.push((
                        format!("url(#{pid})"),
                        number(&paint["opacity"], 1.).clamp(0., 1.),
                    ));
                    paint_blends.push(blend(&paint["blend"]));
                    continue;
                }
            }
            match paint["type"].as_str().unwrap_or("solid"){
            "solid"=>paints.push((svg_color(paint["color"].as_str().unwrap_or(&o.color)),number(&paint["opacity"],1.).clamp(0.,1.))),
            "linear"|"radial"=>{defs.push_str(&gradient(paint,&pid,o.width,o.height));paints.push((format!("url(#{pid})"),number(&paint["opacity"],1.).clamp(0.,1.)));},
            "angular"|"mesh"=>{
                let scale=(1024./o.width.max(o.height)).min(1.);
                let width=(o.width*scale).ceil().max(1.)as u32;
                let height=(o.height*scale).ceil().max(1.)as u32;
                match crate::rasterize_paint_png(paint,width,height) {
                    Ok(png)=>{defs.push_str(&format!("<pattern id=\"{pid}\" patternUnits=\"userSpaceOnUse\" width=\"{}\" height=\"{}\"><image href=\"data:image/png;base64,{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\"/></pattern>",o.width,o.height,STANDARD.encode(png),o.width,o.height));paints.push((format!("url(#{pid})"),number(&paint["opacity"],1.).clamp(0.,1.)));},
                    Err(error)=>warnings.push(format!("{}: {error}",o.id)),
                }
            },
            other=>warnings.push(format!("{}: {other} paint는 원문에 보존되며 이 SVG 변환의 시각 효과를 구현하지 않았습니다",o.id)),
        }
            if paints.len() != before {
                paint_blends.push(blend(&paint["blend"]));
            }
        }
    }
    if paints.is_empty() {
        let disabled = design["fills"].as_object().is_some_and(|fills| {
            !fills.is_empty() && fills.values().all(|paint| paint["enabled"] == false)
        });
        paints.push((
            if disabled {
                "none".into()
            } else {
                svg_color(&o.color)
            },
            1.,
        ));
        paint_blends.push("normal");
    }
    let stroke_color_value = svg_color(design["stroke"]["color"].as_str().unwrap_or("none"));
    let stroke_color = stroke_color_value.as_str();
    let stroke_width = number(&design["stroke"]["width"], 0.).max(0.);
    let mut markup = String::new();
    let skip_body =
        o.data["__nativeAncestorOnly"] == true || draw_ids.is_some_and(|ids| !ids.contains(&o.id));
    let materialized_effect = o.data["__materializedEffect"].as_str();
    let materialized_widget = o.data["__materializedWidget"].as_str();
    let body_image = materialized_effect.or(materialized_widget);
    let text_spec =
        serde_json::from_value::<crate::TextSpec>(o.data["__nativeTextSpec"].clone()).ok();
    let kind = if o.kind == "instance" {
        o.data["__resolvedKind"].as_str().unwrap_or("frame")
    } else {
        &o.kind
    };
    let path = if skip_body || body_image.is_some() {
        None
    } else if kind == "path" {
        Some(path_to_svg(&o.data)?)
    } else if kind == "shape" {
        Some(shape_path(
            o.data["shape"]
                .as_str()
                .or_else(|| o.data["shape"]["type"].as_str())
                .unwrap_or("rectangle"),
            o.width,
            o.height,
        )?)
    } else {
        None
    };
    if !skip_body {
        if let Some(uri) = body_image {
            markup.push_str(&format!("<image href=\"{}\" x=\"0\" y=\"0\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\"/>",escape(uri),o.width,o.height));
        } else if let Some(path) = path {
            let open = kind == "path" && design["path"]["closed"] != true;
            if !open {
                for ((fill, alpha), blend) in paints.iter().zip(&paint_blends) {
                    markup.push_str(&format!(
                    "<path d=\"{}\" fill=\"{}\" opacity=\"{}\" style=\"mix-blend-mode:{blend}\"/>",
                    escape(&path),
                    escape(fill),
                    alpha
                ));
                }
            }
            let (color, width) = if stroke_width > 0. {
                (stroke_color, stroke_width)
            } else if open {
                (o.color.as_str(), 2.)
            } else {
                ("none", 0.)
            };
            let align = design["stroke"]["align"].as_str().unwrap_or("center");
            let width = if align == "center" { width } else { width * 2. };
            let clip = if align == "inside" {
                defs.push_str(&format!(
                    "<clipPath id=\"{id}-stroke\"><path d=\"{}\"/></clipPath>",
                    escape(&path)
                ));
                format!(" clip-path=\"url(#{id}-stroke)\"")
            } else if align == "outside" {
                defs.push_str(&format!("<mask id=\"{id}-outside\"><rect x=\"-10000\" y=\"-10000\" width=\"20000\" height=\"20000\" fill=\"white\"/><path d=\"{}\" fill=\"black\"/></mask>",escape(&path)));
                format!(" mask=\"url(#{id}-outside)\"")
            } else {
                String::new()
            };
            markup.push_str(&format!("<path d=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\" stroke-linecap=\"round\" stroke-linejoin=\"round\"{clip}/>",escape(&path),escape(color),width));
        } else if kind == "connector" {
            let geometry = connector_geometry(o, scene);
            markup.push_str(&format!("<g transform=\"translate({} {})\"><path d=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"2\"/><text x=\"{}\" y=\"{}\">{}</text></g>",-o.x,-o.y,geometry.path,escape(&o.color),geometry.label.x,geometry.label.y,escape(&o.text)));
        } else if kind == "icon" || design["icon"].is_string() {
            let name = design["icon"].as_str().unwrap_or("star");
            let icon = crate::icon_catalog()
                .iter()
                .find(|icon| icon.id == name)
                .unwrap_or_else(|| {
                    warnings.push(format!(
                        "{}: 알 수 없는 아이콘 {name}의 원문을 보존하고 별 모양으로 표시합니다",
                        o.id
                    ));
                    crate::icon_catalog()
                        .iter()
                        .find(|icon| icon.id == "star")
                        .unwrap()
                });
            let foreground = svg_color(design["foreground"].as_str().unwrap_or("#2559d6"));
            markup.push_str(&format!("<svg x=\"4\" y=\"4\" width=\"{}\" height=\"{}\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"{}\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\">{}</g></svg>",(o.width-8.).max(0.),(o.height-8.).max(0.),escape(&foreground),icon.body));
        } else if kind == "image" {
            let view = &o.data["imageView"];
            let url = o.data["url"]
                .as_str()
                .or_else(|| view["sourceUrl"].as_str())
                .unwrap_or_default();
            if safe_url(url) {
                if view["namespace"] == "workanything.image-view.v1"
                    && view["sourceUrl"]
                        .as_str()
                        .is_some_and(|source| Some(source) == o.data["url"].as_str())
                {
                    let source_w = number(&view["sourceWidth"], o.width);
                    let source_h = number(&view["sourceHeight"], o.height);
                    let crop = &view["crop"];
                    markup.push_str(&format!("<svg width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\" preserveAspectRatio=\"none\"><image href=\"{}\" width=\"{source_w}\" height=\"{source_h}\"/></svg>",o.width,o.height,number(&crop["x"],0.)*source_w,number(&crop["y"],0.)*source_h,number(&crop["width"],1.)*source_w,number(&crop["height"],1.)*source_h,escape(url)));
                } else {
                    markup.push_str(&format!("<image href=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"xMidYMid meet\"/>",escape(url),o.width,o.height));
                }
            } else {
                warnings.push(format!(
                    "{}: 이미지 URL을 내보내지 못했습니다. 원문은 보존했습니다",
                    o.id
                ));
            }
        } else {
            if !matches!(kind, "text" | "emoji" | "code" | "markdown" | "mermaid") {
                for ((fill, alpha), blend) in paints.iter().zip(&paint_blends) {
                    markup.push_str(&format!("<rect width=\"{}\" height=\"{}\" rx=\"{}\" fill=\"{}\" opacity=\"{}\" style=\"mix-blend-mode:{blend}\"/>",o.width,o.height,radius,escape(fill),alpha));
                }
                if stroke_width > 0. {
                    markup.push_str(&format!("<rect width=\"{}\" height=\"{}\" rx=\"{radius}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{stroke_width}\"/>",o.width,o.height,escape(stroke_color)));
                }
            }
            if !matches!(
                kind,
                "text"
                    | "sticky"
                    | "emoji"
                    | "code"
                    | "markdown"
                    | "frame"
                    | "section"
                    | "component"
                    | "instance"
                    | "slot"
                    | "canvas-info"
            ) {
                warnings.push(format!("{}: {kind}의 동적 renderer 대신 제목·원문을 표시했습니다. 원문 데이터는 metadata에 보존했습니다",o.id));
            }
            if text_spec.is_none()
                && !matches!(
                    kind,
                    "frame" | "section" | "component" | "instance" | "slot" | "canvas-info"
                )
            {
                markup.push_str(&format!(
                    "<text x=\"8\" y=\"24\" fill=\"#202631\" font-size=\"16\">{}</text>",
                    escape(if o.text.is_empty() { &o.title } else { &o.text })
                ));
            }
        }
    }
    if !skip_body && body_image.is_none() {
        if kind == "slot" {
            markup.push_str(&format!("<rect x=\"0.5\" y=\"0.5\" width=\"{}\" height=\"{}\" fill=\"none\" stroke=\"#a49ac1\" stroke-width=\"1\" stroke-dasharray=\"3 3\"/>",(o.width-1.).max(0.),(o.height-1.).max(0.)));
        }
        if let Some(spec) = &text_spec {
            markup.push_str(&text_markup(
                o,
                spec,
                &paints,
                &paint_blends,
                &id,
                &mut defs,
                warnings,
            ));
        }
    }
    let clip = design["layout"]["clip"] == true;
    if clip {
        defs.push_str(&format!(
            "<clipPath id=\"{id}-clip\"><rect width=\"{}\" height=\"{}\" rx=\"{}\"/></clipPath>",
            o.width, o.height, radius
        ));
    }
    let effects = if design["shadows"]
        .as_object()
        .is_some_and(|shadows| !shadows.is_empty())
        || number(&design["blur"], 0.) > 0.
    {
        effects(
            design,
            &id,
            crate::layers::local_bounds(node, draw_ids)?.unwrap_or([0., 0., o.width, o.height]),
        )
    } else {
        (String::new(), String::new())
    };
    defs.push_str(&effects.0);
    let mut child_markup = String::new();
    if materialized_effect.is_none() || skip_body {
        for child in &node.children {
            child_markup.push_str(&render(child, Some(o), scene, warnings, draw_ids)?);
        }
    }
    if clip {
        child_markup = format!("<g clip-path=\"url(#{id}-clip)\">{child_markup}</g>");
    }
    Ok(format!("<g id=\"{id}\" data-object-id=\"{}\" transform=\"translate({x} {y}) rotate({} {} {})\" opacity=\"{opacity}\" style=\"isolation:isolate;mix-blend-mode:{}\"{}><defs>{defs}</defs>{markup}{child_markup}</g>",escape(&o.id),rotation(&o.data),o.width/2.,o.height/2.,blend(&design["blend"]),effects.1))
}
fn text_markup(
    object: &Object,
    spec: &crate::TextSpec,
    paints: &[(String, f64)],
    blends: &[&str],
    id: &str,
    defs: &mut String,
    warnings: &mut Vec<String>,
) -> String {
    let mut output = String::new();
    if !spec.design && matches!(object.kind.as_str(), "text" | "sticky") {
        defs.push_str(&format!(
            "<clipPath id=\"{id}-title-clip\"><rect width=\"{}\" height=\"30\"/></clipPath>",
            object.width
        ));
        output.push_str(&format!("<text x=\"10\" y=\"18\" font-family=\"sans-serif\" font-size=\"10\" fill=\"{}\" clip-path=\"url(#{id}-title-clip)\">{}</text>",if object.kind=="sticky"{"#7c641d"}else{"#79859a"},escape(&object.title)));
    }
    if spec.text.is_empty() {
        return output;
    }
    let layout =
        serde_json::from_value::<crate::TextLayout>(object.data["__nativeTextLayout"].clone())
            .unwrap_or_else(|_| {
                warnings.push(format!(
                    "{}: 실제 폰트 줄바꿈은 wa-render layout_text 경로에서 적용합니다",
                    object.id
                ));
                let height = spec.size * spec.line_height.unwrap_or(1.2);
                crate::TextLayout {
                    lines: spec
                        .text
                        .split('\n')
                        .take(4096)
                        .enumerate()
                        .map(|(i, text)| crate::TextLine {
                            text: text.into(),
                            x: spec.x as f32
                                + match spec.align.as_str() {
                                    "center" => spec.width as f32 / 2.,
                                    "right" => spec.width as f32,
                                    _ => 0.,
                                },
                            y: spec.y as f32 + spec.size + i as f32 * height,
                        })
                        .collect(),
                    truncated: false,
                }
            });
    if layout.truncated {
        warnings.push(format!(
            "{}: 표시 텍스트 4096행 한도, 원문은 보존했습니다",
            object.id
        ));
    }
    let [left, top, right, bottom] = spec.clip;
    defs.push_str(&format!("<clipPath id=\"{id}-text-clip\"><rect x=\"{left}\" y=\"{top}\" width=\"{}\" height=\"{}\"/></clipPath>",(right-left).max(0.),(bottom-top).max(0.)));
    output.push_str(&format!("<g clip-path=\"url(#{id}-text-clip)\">"));
    let foreground = svg_color(&spec.foreground);
    let fills = if object.kind == "text"
        && object.data["design"]["fills"]
            .as_object()
            .is_some_and(|fills| !fills.is_empty())
    {
        paints
            .iter()
            .zip(blends)
            .map(|((fill, alpha), blend)| (fill.as_str(), *alpha, *blend))
            .collect::<Vec<_>>()
    } else {
        vec![(foreground.as_str(), 1., "normal")]
    };
    let anchor = match spec.align.as_str() {
        "center" => "middle",
        "right" => "end",
        _ => "start",
    };
    for (fill, alpha, blend) in fills {
        output.push_str(&format!("<text fill=\"{}\" opacity=\"{alpha}\" style=\"mix-blend-mode:{blend}\" text-anchor=\"{anchor}\" font-size=\"{}\" font-family=\"{}\" font-weight=\"{}\" xml:space=\"preserve\">",escape(fill),spec.size,escape(&spec.family),spec.weight));
        for line in &layout.lines {
            output.push_str(&format!(
                "<tspan x=\"{}\" y=\"{}\">{}</tspan>",
                line.x,
                line.y,
                escape(&line.text)
            ));
        }
        output.push_str("</text>");
    }
    output.push_str("</g>");
    output
}
fn effects(design: &Value, id: &str, bounds: crate::NativeBounds) -> (String, String) {
    let mut shadows: Vec<_> = design["shadows"]
        .as_object()
        .into_iter()
        .flat_map(|v| v.values())
        .collect();
    shadows.sort_by(|a, b| number(&a["order"], 0.).total_cmp(&number(&b["order"], 0.)));
    let blur = number(&design["blur"], 0.).clamp(0., 100.);
    if shadows.is_empty() && blur == 0. {
        return (String::new(), String::new());
    }
    let mut primitives = String::new();
    let mut outer = String::new();
    let mut inside = String::new();
    for (i, shadow) in shadows.iter().enumerate() {
        let sid = format!("s{i}");
        let spread = number(&shadow["spread"], 0.);
        let sigma = number(&shadow["blur"], 0.).clamp(0., 200.) / 2.;
        primitives.push_str(&format!("<feMorphology in=\"SourceAlpha\" operator=\"{}\" radius=\"{}\" result=\"{sid}-spread\"/><feGaussianBlur in=\"{sid}-spread\" stdDeviation=\"{sigma}\" result=\"{sid}-blur\"/><feOffset in=\"{sid}-blur\" dx=\"{}\" dy=\"{}\" result=\"{sid}-offset\"/>",if spread<0.{"erode"}else{"dilate"},spread.abs(),number(&shadow["x"],0.),number(&shadow["y"],0.)));
        let inset = shadow["inset"] == true;
        if inset {
            primitives.push_str(&format!("<feComposite in=\"SourceAlpha\" in2=\"{sid}-offset\" operator=\"out\" result=\"{sid}-shape\"/>"));
        }
        primitives.push_str(&format!("<feFlood flood-color=\"{}\" result=\"{sid}-color\"/><feComposite in=\"{sid}-color\" in2=\"{sid}-{}\" operator=\"in\" result=\"{sid}\"/>",escape(&svg_color(shadow["color"].as_str().unwrap_or("#000000"))),if inset{"shape"}else{"offset"}));
        if inset {
            inside.push_str(&format!("<feMergeNode in=\"{sid}\"/>"));
        } else {
            outer.push_str(&format!("<feMergeNode in=\"{sid}\"/>"));
        }
    }
    primitives.push_str(&format!(
        "<feMerge result=\"shadowed\">{outer}<feMergeNode in=\"SourceGraphic\"/>{inside}</feMerge>"
    ));
    if blur > 0. {
        primitives.push_str(&format!(
            "<feGaussianBlur in=\"shadowed\" stdDeviation=\"{blur}\"/>"
        ));
    }
    (format!("<filter id=\"{id}-effects\" filterUnits=\"userSpaceOnUse\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" color-interpolation-filters=\"sRGB\">{primitives}</filter>",bounds[0],bounds[1],(bounds[2]-bounds[0]).max(1.),(bounds[3]-bounds[1]).max(1.)),format!(" filter=\"url(#{id}-effects)\""))
}
pub(crate) fn gradient(paint: &Value, id: &str, w: f64, h: f64) -> String {
    let mut stops: Vec<_> = paint["stops"]
        .as_object()
        .into_iter()
        .flat_map(|v| v.values())
        .collect();
    stops.sort_by(|a, b| number(&a["offset"], 0.).total_cmp(&number(&b["offset"], 0.)));
    let stops = stops
        .into_iter()
        .map(|stop| {
            format!(
                "<stop offset=\"{}\" stop-color=\"{}\" stop-opacity=\"{}\"/>",
                number(&stop["offset"], 0.).clamp(0., 1.),
                escape(&svg_color(stop["color"].as_str().unwrap_or("#000000"))),
                number(&stop["opacity"], 1.).clamp(0., 1.)
            )
        })
        .collect::<String>();
    let cx = w * number(&paint["cx"], 50.) / 100.;
    let cy = h * number(&paint["cy"], 50.) / 100.;
    if paint["type"] == "linear" {
        let angle = number(&paint["angle"], 90.).to_radians();
        let dx = angle.sin();
        let dy = -angle.cos();
        let length = (w * dx).abs() + (h * dy).abs();
        let length = length * number(&paint["length"], 100.).clamp(0., 1000.) / 100.;
        format!("<linearGradient id=\"{id}\" gradientUnits=\"userSpaceOnUse\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\">{stops}</linearGradient>",cx-dx*length/2.,cy-dy*length/2.,cx+dx*length/2.,cy+dy*length/2.)
    } else {
        let rx = paint
            .get("rx")
            .map(|v| w * number(v, 50.).clamp(0., 1000.) / 100.)
            .unwrap_or(cx.max(w - cx) * std::f64::consts::SQRT_2)
            .max(0.00001);
        let ry = paint
            .get("ry")
            .map(|v| h * number(v, 50.).clamp(0., 1000.) / 100.)
            .unwrap_or(cy.max(h - cy) * std::f64::consts::SQRT_2)
            .max(0.00001);
        format!("<radialGradient id=\"{id}\" gradientUnits=\"userSpaceOnUse\" cx=\"0\" cy=\"0\" r=\"1\" gradientTransform=\"translate({cx} {cy}) rotate({}) scale({rx} {ry})\">{stops}</radialGradient>",number(&paint["rotation"],0.))
    }
}
