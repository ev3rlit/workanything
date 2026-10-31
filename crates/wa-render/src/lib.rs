//! Static native exports. All asset bytes must be explicitly supplied by the
//! authenticated caller; the renderer never fetches URLs or reads image paths.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    io::Cursor,
};
use wa_canvas::Asset;
use wa_core::Object;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Json,
    Bundle,
    Svg,
    Html,
    Tailwind,
    Png,
    Jpeg,
    Webp,
    Pdf,
}
impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::Bundle => "zip",
            Self::Svg => "svg",
            Self::Html | Self::Tailwind => "html",
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Pdf => "pdf",
        }
    }
    pub fn mime(self) -> &'static str {
        match self {
            Self::Json => "application/json",
            Self::Bundle => "application/zip",
            Self::Svg => "image/svg+xml",
            Self::Html | Self::Tailwind => "text/html",
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Pdf => "application/pdf",
        }
    }
}
pub struct RenderOptions {
    pub format: Format,
    pub scale: f32,
    pub selection: HashSet<String>,
}
impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            format: Format::Png,
            scale: 1.0,
            selection: HashSet::new(),
        }
    }
}
pub struct Artifact {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub warnings: Vec<String>,
}
/// Persistent objects and explicitly derived visuals have different limits.
/// Private live device pixels are deliberately absent from this export contract.
#[derive(Clone, Copy)]
pub struct VisualDocument<'a> {
    pub source: &'a [Object],
    pub objects: &'a [Object],
    pub previews: &'a [Object],
    pub visuals: &'a [Object],
}
impl<'a> VisualDocument<'a> {
    pub fn new(objects: &'a [Object]) -> Self {
        Self {
            source: objects,
            objects,
            previews: &[],
            visuals: &[],
        }
    }
}
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct Error(String);
type Result<T> = std::result::Result<T, Error>;
fn err(e: impl std::fmt::Display) -> Error {
    Error(e.to_string())
}
fn font_assets(assets: &[Asset], objects: &[Object]) -> Vec<Asset> {
    let references: HashSet<_> = objects
        .iter()
        .filter(|o| o.kind == "font")
        .filter_map(|o| o.data["font"]["url"].as_str())
        .collect();
    assets
        .iter()
        .filter(|a| {
            references.contains(a.reference.as_str())
                || a.mime.starts_with("font/")
                || a.mime.contains("font")
        })
        .cloned()
        .collect()
}

mod text_layout;
/// Generic platform names (e.g. Arial/Times New Roman) may be absent on Linux.
/// Resolve only missing aliases, using the same database for shaping and SVG ink.
fn configure_generic_fonts(fonts: &mut resvg::usvg::fontdb::Database) {
    use resvg::usvg::fontdb::{Family, Query};
    if [Family::SansSerif, Family::Serif, Family::Monospace]
        .iter()
        .all(|family| {
            fonts
                .query(&Query {
                    families: &[*family],
                    ..Default::default()
                })
                .is_some()
        })
    {
        return;
    }
    let fallback = fonts
        .faces()
        .flat_map(|face| face.families.iter().map(|(name, _)| name.clone()))
        .min();
    for (family, candidates) in [
        (
            Family::SansSerif,
            &[
                "Liberation Sans",
                "DejaVu Sans",
                "Noto Sans",
                "Arial",
                "Helvetica",
            ][..],
        ),
        (
            Family::Serif,
            &[
                "Liberation Serif",
                "DejaVu Serif",
                "Noto Serif",
                "Times New Roman",
                "Times",
                "Georgia",
            ][..],
        ),
        (
            Family::Monospace,
            &[
                "Liberation Mono",
                "DejaVu Sans Mono",
                "Noto Sans Mono",
                "Courier New",
                "Menlo",
                "Monaco",
                "Consolas",
            ][..],
        ),
    ] {
        if fonts
            .query(&Query {
                families: &[family],
                ..Default::default()
            })
            .is_some()
        {
            continue;
        }
        let resolved = candidates
            .iter()
            .copied()
            .find(|name| {
                fonts
                    .query(&Query {
                        families: &[Family::Name(name)],
                        ..Default::default()
                    })
                    .is_some()
            })
            .or(fallback.as_deref());
        if let Some(name) = resolved {
            match family {
                Family::SansSerif => fonts.set_sans_serif_family(name),
                Family::Serif => fonts.set_serif_family(name),
                Family::Monospace => fonts.set_monospace_family(name),
                _ => {}
            }
        }
    }
}
pub struct Rasterizer {
    options: resvg::usvg::Options<'static>,
    font_aliases: std::collections::HashMap<String, Vec<resvg::usvg::fontdb::ID>>,
    text_system: std::sync::Mutex<Option<text_layout::TextEngine>>,
}
impl Default for Rasterizer {
    fn default() -> Self {
        static FONTS: std::sync::OnceLock<std::sync::Arc<resvg::usvg::fontdb::Database>> =
            std::sync::OnceLock::new();
        let mut options = resvg::usvg::Options {
            fontdb: FONTS
                .get_or_init(|| {
                    let mut fonts = resvg::usvg::fontdb::Database::new();
                    fonts.load_system_fonts();
                    configure_generic_fonts(&mut fonts);
                    std::sync::Arc::new(fonts)
                })
                .clone(),
            ..Default::default()
        };
        options.image_href_resolver.resolve_string = Box::new(|_, _| None);
        Self {
            options,
            font_aliases: Default::default(),
            text_system: std::sync::Mutex::new(None),
        }
    }
}
impl Rasterizer {
    /// Every parse has its own budget. Inspect compressed image headers before
    /// resvg/svg2pdf can allocate pixels, and fail the whole output on rejection.
    fn parse_svg(&self, svg: &str) -> Result<resvg::usvg::Tree> {
        use std::sync::{Arc, Mutex};
        if svg.len() > 64 * 1024 * 1024 {
            return Err(err("SVG 입력은 최대 64MiB입니다"));
        }
        let budget = Arc::new(Mutex::new((0_usize, 0_u64, None::<String>)));
        let tracked = budget.clone();
        let default = resvg::usvg::ImageHrefResolver::default_data_resolver();
        let options = resvg::usvg::Options {
            fontdb: self.options.fontdb.clone(),
            font_resolver: resvg::usvg::FontResolver {
                select_font: Box::new(|font, db| {
                    (self.options.font_resolver.select_font)(font, db)
                }),
                select_fallback: Box::new(|ch, used, db| {
                    (self.options.font_resolver.select_fallback)(ch, used, db)
                }),
            },
            image_href_resolver: resvg::usvg::ImageHrefResolver {
                resolve_string: Box::new(|_, _| None),
                resolve_data: Box::new(move |mime, bytes, options| {
                    let mut state = tracked.lock().unwrap();
                    if state.2.is_some() {
                        return None;
                    }
                    state.0 = state.0.saturating_add(bytes.len());
                    if state.0 > 64 * 1024 * 1024 {
                        state.2 = Some("SVG의 이미지 원본 합계는 64MiB 이내여야 합니다".into());
                        return None;
                    }
                    let format = imagesize::image_type(&bytes).ok();
                    if matches!(
                        format,
                        Some(
                            imagesize::ImageType::Png
                                | imagesize::ImageType::Jpeg
                                | imagesize::ImageType::Gif
                                | imagesize::ImageType::Webp
                        )
                    ) {
                        let Ok(size) = imagesize::blob_size(&bytes) else {
                            state.2 = Some("이미지 원본 크기를 읽지 못했습니다".into());
                            return None;
                        };
                        let pixels = (size.width as u64).saturating_mul(size.height as u64);
                        state.1 = state.1.saturating_add(pixels);
                        if pixels > 32_000_000 || state.1 > 64_000_000 {
                            state.2 = Some("이미지 해독 크기는 원본당 3200만 픽셀, 출력당 총 6400만 픽셀 이내여야 합니다".into());
                            return None;
                        }
                    } else if !matches!(mime, "image/svg+xml" | "text/plain")
                        || std::str::from_utf8(&bytes).is_err()
                    {
                        state.2 =
                            Some("지원하는 PNG/JPEG/GIF/WebP/SVG 이미지 원본이 아닙니다".into());
                        return None;
                    }
                    drop(state);
                    let result = default(mime, bytes, options);
                    if result.is_none() {
                        tracked.lock().unwrap().2 =
                            Some("첨부 이미지 원본을 해석하지 못했습니다".into());
                    }
                    result
                }),
            },
            ..Default::default()
        };
        let tree = resvg::usvg::Tree::from_str(svg, &options).map_err(err)?;
        if let Some(error) = budget.lock().unwrap().2.take() {
            return Err(err(error));
        }
        Ok(tree)
    }
    /// Measure glyph outlines in the requested document group's own coordinates.
    /// Descendant document objects and outer group clip/filter are not included.
    pub fn text_ink_bounds(
        &self,
        svg: &str,
        group_ids: &HashSet<String>,
    ) -> Result<std::collections::HashMap<String, [f64; 4]>> {
        use resvg::usvg::{Group, Node, Transform};
        if svg.len() > 64 * 1024 * 1024 || group_ids.len() > 20_000 {
            return Err(err("텍스트 경계 입력 한도를 초과했습니다"));
        }
        let tree = self.parse_svg(svg)?;
        fn add(out: &mut Option<[f64; 4]>, rect: resvg::tiny_skia::Rect) {
            let value = [
                rect.left() as f64,
                rect.top() as f64,
                rect.right() as f64,
                rect.bottom() as f64,
            ];
            *out = Some(match *out {
                Some(a) => [
                    a[0].min(value[0]),
                    a[1].min(value[1]),
                    a[2].max(value[2]),
                    a[3].max(value[3]),
                ],
                None => value,
            });
        }
        fn glyphs(group: &Group, inverse: Transform, out: &mut Option<[f64; 4]>) {
            for node in group.children() {
                match node {
                    Node::Group(child) => glyphs(child, inverse, out),
                    Node::Path(path) => {
                        if let Some(bounds) = path
                            .data()
                            .clone()
                            .transform(path.abs_transform().post_concat(inverse))
                            .and_then(|p| p.compute_tight_bounds())
                        {
                            add(out, bounds);
                        }
                    }
                    Node::Image(image) => {
                        if let Some(bounds) = image
                            .bounding_box()
                            .transform(image.abs_transform().post_concat(inverse))
                        {
                            add(out, bounds);
                        }
                    }
                    Node::Text(text) => glyphs(text.flattened(), inverse, out),
                }
            }
        }
        fn text_only(group: &Group, inverse: Transform, out: &mut Option<[f64; 4]>) {
            for node in group.children() {
                match node {
                    Node::Text(text) => glyphs(
                        text.flattened(),
                        text.abs_transform().post_concat(inverse),
                        out,
                    ),
                    Node::Group(child) if !child.id().starts_with("wa-") => {
                        text_only(child, inverse, out)
                    }
                    _ => {}
                }
            }
        }
        let mut output = std::collections::HashMap::new();
        for id in group_ids {
            if let Some(Node::Group(group)) = tree.node_by_id(id) {
                if let Some(inverse) = group.abs_transform().invert() {
                    let mut bounds = None;
                    text_only(group, inverse, &mut bounds);
                    if let Some(bounds) = bounds {
                        output.insert(id.clone(), bounds);
                    }
                }
            }
        }
        Ok(output)
    }
    pub fn fonts(&mut self, assets: &[Asset], objects: &[Object]) -> Result<()> {
        *self = Self::default();
        let mut aliases: std::collections::HashMap<String, Vec<resvg::usvg::fontdb::ID>> =
            std::collections::HashMap::new();
        for asset in assets {
            let ids =
                self.options
                    .fontdb_mut()
                    .load_font_source(resvg::usvg::fontdb::Source::Binary(std::sync::Arc::new(
                        wa_canvas::decode_font(&asset.bytes).map_err(err)?,
                    )));
            for object in objects.iter().filter(|o| {
                o.kind == "font" && o.data["font"]["url"].as_str() == Some(asset.reference.as_str())
            }) {
                if let Some(family) = object.data["font"]["family"].as_str() {
                    aliases
                        .entry(family.into())
                        .or_default()
                        .extend(ids.iter().copied());
                }
            }
        }
        if !assets.is_empty() {
            configure_generic_fonts(self.options.fontdb_mut());
        }
        self.font_aliases = aliases.clone();
        let default = resvg::usvg::FontResolver::default_font_selector();
        self.options.font_resolver.select_font = Box::new(move |font, db| {
            for family in font.families() {
                if let resvg::usvg::FontFamily::Named(name) = family {
                    if let Some(ids) = aliases.get(name) {
                        if let Some(id) = ids.iter().min_by_key(|id| {
                            db.face(**id)
                                .map_or(u16::MAX, |face| face.weight.0.abs_diff(font.weight()))
                        }) {
                            return Some(*id);
                        }
                    }
                }
            }
            default(font, db)
        });
        Ok(())
    }
    pub fn svg(&self, svg: &str, scale: f32) -> Result<Vec<u8>> {
        let tree = self.parse_svg(svg)?;
        if !scale.is_finite() || scale <= 0. {
            return Err(err("화면 배율이 유효하지 않습니다"));
        }
        let scale = scale
            .min(4096. / tree.size().width())
            .min(4096. / tree.size().height())
            .min((4_000_000. / (tree.size().width() * tree.size().height())).sqrt());
        let mut pixmap = resvg::tiny_skia::Pixmap::new(
            (tree.size().width() * scale).ceil().max(1.) as u32,
            (tree.size().height() * scale).ceil().max(1.) as u32,
        )
        .ok_or_else(|| err("화면 이미지 크기 오류"))?;
        resvg::render(
            &tree,
            resvg::tiny_skia::Transform::from_scale(scale, scale),
            &mut pixmap.as_mut(),
        );
        pixmap.encode_png().map_err(err)
    }
}

pub fn render(
    objects: &[Object],
    title: &str,
    assets: &[Asset],
    state: Option<&[u8]>,
    options: &RenderOptions,
) -> Result<Artifact> {
    render_visual(VisualDocument::new(objects), title, assets, state, options)
}

pub fn render_visual(
    document: VisualDocument<'_>,
    title: &str,
    assets: &[Asset],
    state: Option<&[u8]>,
    options: &RenderOptions,
) -> Result<Artifact> {
    let objects = document.objects;
    if !options.scale.is_finite() || options.scale <= 0. || options.scale > 8. {
        return Err(err("출력 배율은 0보다 크고 8 이하여야 합니다"));
    }
    if assets.iter().map(|a| a.bytes.len()).sum::<usize>() > 64 * 1024 * 1024 {
        return Err(err("첨부는 최대 64MiB입니다"));
    }
    let mut warnings = Vec::new();
    let source = document.source.to_vec();
    let selected = select_document(&source, &options.selection)?;
    if selected.is_empty() && !options.selection.is_empty() {
        return Err(err("내보낼 오브젝트를 찾지 못했습니다"));
    }
    let mut references = wa_canvas::asset_references(&selected);
    references.extend(wa_canvas::asset_references(document.previews));
    let mut text_candidates = Vec::new();
    if !matches!(options.format, Format::Json | Format::Bundle) {
        fn collect(
            nodes: &[wa_canvas::ResolvedObject],
            included: bool,
            selection: &HashSet<String>,
            out: &mut Vec<Object>,
        ) {
            for node in nodes {
                if node.object.data["hidden"] == true {
                    continue;
                }
                let kind = node.object.data["__resolvedKind"]
                    .as_str()
                    .unwrap_or(&node.object.kind);
                let included = included || selection.contains(&node.object.id);
                if included
                    && matches!(
                        kind,
                        "text" | "emoji" | "sticky" | "shape" | "code" | "markdown"
                    )
                {
                    out.push(node.object.clone());
                }
                collect(&node.children, included, selection, out);
            }
        }
        collect(
            &wa_canvas::compute_layout_with_script_previews(&source, document.previews)
                .map_err(err)?,
            options.selection.is_empty(),
            &options.selection,
            &mut text_candidates,
        );
    }
    let text_specs = if matches!(options.format, Format::Json | Format::Bundle) {
        vec![]
    } else {
        wa_canvas::text_specs(objects, document.previews).map_err(err)?
    };
    let candidate_ids: HashSet<_> = text_candidates.iter().map(|o| o.id.as_str()).collect();
    let families: HashSet<_> = selected
        .iter()
        .filter_map(|o| o.data["design"]["typography"]["family"].as_str())
        .chain(
            text_specs
                .iter()
                .filter(|spec| candidate_ids.contains(spec.id.as_str()))
                .map(|spec| spec.family.as_str()),
        )
        .collect();
    for font in objects.iter().filter(|o| {
        o.kind == "font"
            && o.data["font"]["family"]
                .as_str()
                .is_some_and(|family| families.contains(family))
    }) {
        if let Some(url) = font.data["font"]["url"].as_str() {
            references.insert(url.into());
        }
    }
    let used_assets: Vec<_> = assets
        .iter()
        .filter(|a| references.contains(&a.reference))
        .cloned()
        .collect();
    let assets = used_assets.as_slice();
    let bytes = match options.format {
        Format::Json => wa_canvas::export_document_json(&selected, title)
            .map_err(err)?
            .into_bytes(),
        Format::Bundle => wa_canvas::export_bundle(
            &selected,
            title,
            assets,
            if options.selection.is_empty() {
                state
            } else {
                None
            },
        )
        .map_err(err)?,
        Format::Html | Format::Tailwind => {
            let mut rasterizer = Rasterizer::default();
            rasterizer.fonts(&font_assets(assets, &source), &source)?;
            let visuals = text_visuals(&rasterizer, &text_specs, document.visuals)?;
            let mut exported = wa_canvas::export_css_html_with_previews(
                objects,
                document.previews,
                &visuals,
                title,
                matches!(options.format, Format::Tailwind),
                assets,
                &options.selection,
            )
            .map_err(err)?;
            replace_metadata(&mut exported.content, &selected, false)?;
            warnings = exported.warnings;
            exported.content.into_bytes()
        }
        _ => {
            let mapping: BTreeMap<_, _> = assets
                .iter()
                .map(|a| {
                    (
                        a.reference.clone(),
                        format!("data:{};base64,{}", a.mime, STANDARD.encode(&a.bytes)),
                    )
                })
                .collect();
            for reference in wa_canvas::asset_references(&selected) {
                if !mapping.contains_key(&reference) {
                    return Err(err(format!("출력에 필요한 첨부가 없습니다: {reference}")));
                }
            }
            let mut rasterizer = Rasterizer::default();
            let fonts = font_assets(assets, &source);
            rasterizer.fonts(&fonts, &source)?;
            let visuals = text_visuals(&rasterizer, &text_specs, document.visuals)?;
            let mut exported = wa_canvas::export_svg_with_assets(
                objects,
                document.previews,
                &visuals,
                &mapping,
                title,
                &options.selection,
            )
            .map_err(err)?;
            replace_metadata(&mut exported.content, &selected, true)?;
            embed_svg_fonts(&mut exported.content, &source, assets)?;
            warnings = exported.warnings;
            if matches!(options.format, Format::Svg) {
                exported.content.into_bytes()
            } else {
                let tree = rasterizer.parse_svg(&exported.content)?;
                let width = (tree.size().width() * options.scale).ceil().max(1.) as u32;
                let height = (tree.size().height() * options.scale).ceil().max(1.) as u32;
                if width == 0
                    || height == 0
                    || width > 16384
                    || height > 16384
                    || u64::from(width) * u64::from(height) > 32_000_000
                {
                    return Err(err(
                        "출력 크기는 한 변 16384px·전체 3200만 픽셀 이내여야 합니다",
                    ));
                }
                if matches!(options.format, Format::Pdf) {
                    svg2pdf::to_pdf(
                        &tree,
                        svg2pdf::ConversionOptions::default(),
                        svg2pdf::PageOptions::default(),
                    )
                    .map_err(err)?
                } else {
                    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)
                        .ok_or_else(|| err("이미지 메모리를 만들 수 없습니다"))?;
                    resvg::render(
                        &tree,
                        resvg::tiny_skia::Transform::from_scale(options.scale, options.scale),
                        &mut pixmap.as_mut(),
                    );
                    let mut pixels = pixmap.take();
                    for pixel in pixels.chunks_exact_mut(4) {
                        let alpha = u32::from(pixel[3]);
                        if matches!(options.format, Format::Jpeg) {
                            for value in &mut pixel[..3] {
                                *value = value.saturating_add((255 - alpha) as u8);
                            }
                            pixel[3] = 255;
                        } else if alpha > 0 {
                            for value in &mut pixel[..3] {
                                *value =
                                    ((u32::from(*value) * 255 + alpha / 2) / alpha).min(255) as u8;
                            }
                        }
                    }
                    let image = image::RgbaImage::from_raw(width, height, pixels)
                        .ok_or_else(|| err("이미지 크기 오류"))?;
                    let image = if matches!(options.format, Format::Jpeg) {
                        image::DynamicImage::ImageRgb8(
                            image::DynamicImage::ImageRgba8(image).to_rgb8(),
                        )
                    } else {
                        image::DynamicImage::ImageRgba8(image)
                    };
                    let mut output = Cursor::new(Vec::new());
                    image
                        .write_to(
                            &mut output,
                            match options.format {
                                Format::Png => image::ImageFormat::Png,
                                Format::Jpeg => image::ImageFormat::Jpeg,
                                _ => image::ImageFormat::WebP,
                            },
                        )
                        .map_err(err)?;
                    output.into_inner()
                }
            }
        }
    };
    if bytes.len() > 64 * 1024 * 1024 {
        return Err(err("결과 파일은 최대 64MiB입니다"));
    }
    Ok(Artifact {
        bytes,
        mime: options.format.mime(),
        warnings,
    })
}

/// Materialized geometry can contain private raster assets. Editable metadata
/// always comes from the original document, never the derived visual objects.
pub fn render_materialized(
    visual: &[Object],
    source: &[Object],
    title: &str,
    assets: &[Asset],
    state: Option<&[u8]>,
    options: &RenderOptions,
) -> Result<Artifact> {
    render_visual(
        VisualDocument {
            source,
            objects: visual,
            previews: &[],
            visuals: &[],
        },
        title,
        assets,
        state,
        options,
    )
}

/// Attach shaped line positions without changing persistent text or geometry.
pub fn text_visuals(
    rasterizer: &Rasterizer,
    specs: &[wa_canvas::TextSpec],
    visuals: &[Object],
) -> Result<Vec<Object>> {
    let mut visuals = visuals.to_vec();
    for (id, layout) in rasterizer.layout_text(specs)? {
        let value = serde_json::to_value(layout).map_err(err)?;
        if let Some(existing) = visuals.iter_mut().find(|o| o.id == id) {
            existing.data["__nativeTextLayout"] = value;
        } else {
            visuals.push(Object {
                id,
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
                data: serde_json::json!({"__nativeTextLayout":value}),
            });
        }
    }
    Ok(visuals)
}
fn replace_metadata(text: &mut String, source: &[Object], svg: bool) -> Result<()> {
    let json = serde_json::to_string(source).map_err(err)?;
    let (start, end, replacement) = if svg {
        (
            "<metadata id=\"workanything-document\">",
            "</metadata>",
            json.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
                .replace('\'', "&apos;"),
        )
    } else {
        (
            "<script type=\"application/json\" id=\"workanything-document\">",
            "</script>",
            json.replace('<', "\\u003c")
                .replace('>', "\\u003e")
                .replace('&', "\\u0026"),
        )
    };
    let first = text
        .find(start)
        .ok_or_else(|| err("출력 원문 metadata가 없습니다"))?
        + start.len();
    let last = text[first..]
        .find(end)
        .ok_or_else(|| err("출력 원문 metadata가 닫히지 않았습니다"))?
        + first;
    text.replace_range(first..last, &replacement);
    Ok(())
}

fn embed_svg_fonts(svg: &mut String, source: &[Object], assets: &[Asset]) -> Result<()> {
    let mut css = String::new();
    for object in source.iter().filter(|o| o.kind == "font") {
        let font = &object.data["font"];
        let Some((family, url)) = font["family"].as_str().zip(font["url"].as_str()) else {
            continue;
        };
        if let Some(asset) = assets.iter().find(|a| a.reference == url) {
            let mime = match asset.mime.as_str() {
                "font/woff2" => "font/woff2",
                "font/woff" | "application/font-woff" => "font/woff",
                "font/otf" | "application/vnd.ms-opentype" => "font/otf",
                "font/ttf" | "application/x-font-ttf" => "font/ttf",
                _ => "application/octet-stream",
            };
            let family = serde_json::to_string(family)
                .map_err(err)?
                .replace('<', "\\3c ");
            css.push_str(&format!(
                "@font-face{{font-family:{family};src:url(\"data:{};base64,{}\")}}",
                mime,
                STANDARD.encode(&asset.bytes)
            ));
        }
    }
    if !css.is_empty() {
        let end = svg.find('>').ok_or_else(|| err("SVG 루트가 없습니다"))? + 1;
        let css = css
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        svg.insert_str(end, &format!("<defs><style>{css}</style></defs>"));
    }
    Ok(())
}

fn select_document(objects: &[Object], selection: &HashSet<String>) -> Result<Vec<Object>> {
    if selection.is_empty() {
        return Ok(objects.to_vec());
    }
    let scope = wa_core::scoped_context(objects, &selection.iter().cloned().collect::<Vec<_>>())
        .map_err(err)?;
    let ids: HashSet<_> = scope.objects.iter().map(|o| o.id.clone()).collect();
    Ok(scope
        .objects
        .into_iter()
        .map(|mut o| {
            if o.parent_id.as_ref().is_some_and(|id| !ids.contains(id)) {
                o.parent_id = None;
            }
            o
        })
        .collect())
}

/// Each requested frame becomes a PDF page in the caller's explicit order.
/// SVG resources remain vector/text where supported; nothing is fetched here.
pub fn slides_pdf(
    objects: &[Object],
    frames: &[String],
    assets: &[Asset],
    title: &str,
) -> Result<Artifact> {
    slides_pdf_materialized(objects, objects, frames, assets, title)
}
pub fn slides_pdf_materialized(
    objects: &[Object],
    source: &[Object],
    frames: &[String],
    assets: &[Asset],
    title: &str,
) -> Result<Artifact> {
    slides_pdf_visual(
        VisualDocument {
            source,
            objects,
            previews: &[],
            visuals: &[],
        },
        frames,
        assets,
        title,
    )
}
pub fn slides_pdf_visual(
    document: VisualDocument<'_>,
    frames: &[String],
    assets: &[Asset],
    title: &str,
) -> Result<Artifact> {
    use pdf_writer::{Content, Finish, Name, Pdf, Rect, Ref};
    if frames.is_empty() || frames.len() > 100 {
        return Err(err("발표 PDF는 1~100 프레임입니다"));
    }
    let mut pdf = Pdf::new();
    let mut alloc = Ref::new(1);
    let catalog = alloc.bump();
    let page_tree = alloc.bump();
    let pages: Vec<_> = frames.iter().map(|_| alloc.bump()).collect();
    pdf.catalog(catalog).pages(page_tree);
    pdf.pages(page_tree)
        .kids(pages.iter().copied())
        .count(pages.len() as i32);
    let mut warnings = Vec::new();
    let mut total = 0usize;
    let mut rasterizer = Rasterizer::default();
    let fonts = font_assets(assets, document.source);
    rasterizer.fonts(&fonts, document.source)?;
    for (id, page) in frames.iter().zip(pages) {
        let frame = document
            .source
            .iter()
            .find(|o| {
                &o.id == id
                    && matches!(o.kind.as_str(), "frame" | "section")
                    && o.parent_id.is_none()
            })
            .ok_or_else(|| err("발표 프레임을 찾을 수 없습니다"))?;
        let result = render_visual(
            document,
            &format!("{title} · {}", frame.title),
            assets,
            None,
            &RenderOptions {
                format: Format::Svg,
                scale: 1.,
                selection: HashSet::from([id.clone()]),
            },
        )?;
        warnings.extend(result.warnings);
        let tree = rasterizer.parse_svg(std::str::from_utf8(&result.bytes).map_err(err)?)?;
        let width = tree.size().width() * 0.75;
        let height = tree.size().height() * 0.75;
        if width > 14400. || height > 14400. {
            return Err(err("PDF 페이지 한 변은 14400pt 이내여야 합니다"));
        }
        let (chunk, root) =
            svg2pdf::to_chunk(&tree, svg2pdf::ConversionOptions::default()).map_err(err)?;
        let mut remap = std::collections::HashMap::new();
        let chunk = chunk.renumber(|old| *remap.entry(old).or_insert_with(|| alloc.bump()));
        let root = remap[&root];
        let stream = alloc.bump();
        let name = Name(b"Slide");
        let mut page = pdf.page(page);
        page.parent(page_tree)
            .media_box(Rect::new(0., 0., width, height))
            .contents(stream);
        page.resources().x_objects().pair(name, root);
        page.finish();
        let mut content = Content::new();
        content
            .transform([width, 0., 0., height, 0., 0.])
            .x_object(name);
        let data = content.finish();
        pdf.stream(stream, &data);
        pdf.extend(&chunk);
        total += result.bytes.len();
        if total > 64 * 1024 * 1024 {
            return Err(err("발표 출력은 64MiB 이내여야 합니다"));
        }
    }
    let bytes = pdf.finish();
    if bytes.len() > 64 * 1024 * 1024 {
        return Err(err("발표 PDF는 64MiB 이내여야 합니다"));
    }
    warnings.sort();
    warnings.dedup();
    Ok(Artifact {
        bytes,
        mime: "application/pdf",
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generic_font_fallback_renders_ink_without_platform_default_families() {
        use resvg::usvg::fontdb::{Database, Family, Query};
        let mut fonts = Database::new();
        fonts.load_font_data(
            include_bytes!(
                "../../wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf"
            )
            .to_vec(),
        );
        assert!(fonts
            .query(&Query {
                families: &[Family::SansSerif],
                ..Default::default()
            })
            .is_none());
        configure_generic_fonts(&mut fonts);
        let mut renderer = Rasterizer::default();
        renderer.options.fontdb = std::sync::Arc::new(fonts);
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><g id="own"><text x="0" y="80" font-size="80">WWWW</text></g></svg>"#;
        let ids = HashSet::from(["own".into()]);
        let bounds = renderer.text_ink_bounds(svg, &ids).unwrap();
        assert!(
            bounds.contains_key("own"),
            "Loaded font has no usable generic alias"
        );
        let pixels = image::load_from_memory(&renderer.svg(svg, 1.).unwrap())
            .unwrap()
            .to_rgba8();
        assert!(pixels.pixels().filter(|pixel| pixel[3] > 20).count() > 100);
    }
    #[test]
    fn generic_font_fallback_preserves_a_resolvable_caller_family() {
        use resvg::usvg::fontdb::{Database, Family, Language, Query};
        let mut fonts = Database::new();
        fonts.load_font_data(
            include_bytes!(
                "../../wa-webview/third_party/pdfjs/standard_fonts/LiberationSans-Regular.ttf"
            )
            .to_vec(),
        );
        let mut face = fonts.faces().next().unwrap().clone();
        face.families = vec![("Caller Typeface".into(), Language::English_UnitedStates)];
        let caller = fonts.push_face_info(face);
        fonts.set_sans_serif_family("Caller Typeface");
        configure_generic_fonts(&mut fonts);
        assert_eq!(fonts.family_name(&Family::SansSerif), "Caller Typeface");
        assert_eq!(
            fonts.query(&Query {
                families: &[Family::SansSerif],
                ..Default::default()
            }),
            Some(caller)
        );
        assert!(fonts
            .query(&Query {
                families: &[Family::Serif],
                ..Default::default()
            })
            .is_some());
    }
    #[test]
    fn raw_extension_fields_named_like_visuals_stay_literal_in_every_portable_metadata() {
        let object: Object=serde_json::from_value(serde_json::json!({"id":"custom","kind":"plugin:opaque","x":0,"y":0,"width":120,"height":60,"data":{"__materializedEffect":"vendor-value-not-a-PNG","__nativeTextSpec":{"unknown":[1,2,3]},"__nativeTextLayout":{"vendor":true}}})).unwrap();
        let before = serde_json::to_value(&object).unwrap();
        for format in [Format::Json, Format::Svg, Format::Html, Format::Tailwind] {
            let output = render(
                std::slice::from_ref(&object),
                "opaque",
                &[],
                None,
                &RenderOptions {
                    format,
                    ..Default::default()
                },
            )
            .unwrap();
            let text = String::from_utf8(output.bytes).unwrap();
            assert!(text.contains("vendor-value-not-a-PNG"), "{format:?}");
            assert!(text.contains("__nativeTextSpec"), "{format:?}");
            assert!(text.contains("__nativeTextLayout"), "{format:?}");
        }
        assert_eq!(serde_json::to_value(&object).unwrap(), before);
        let mut too_large = object;
        too_large.data["__materializedEffect"] = serde_json::json!("x".repeat(1_100_000));
        assert!(render(
            &[too_large],
            "bounded",
            &[],
            None,
            &RenderOptions {
                format: Format::Svg,
                ..Default::default()
            }
        )
        .is_err());
    }
    #[test]
    fn compressed_image_headers_enforce_per_image_and_total_decode_budget() {
        fn image(width: u32, height: u32) -> String {
            let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
            bytes.extend(width.to_be_bytes());
            bytes.extend(height.to_be_bytes());
            bytes.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
            format!(
                "<image href=\"data:image/png;base64,{}\" width=\"1\" height=\"1\"/>",
                STANDARD.encode(bytes)
            )
        }
        let svg = |images: String| {
            format!(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\">{images}</svg>"
            )
        };
        let rasterizer = Rasterizer::default();
        let too_big = rasterizer
            .svg(&svg(image(8000, 8000)), 1.)
            .unwrap_err()
            .to_string();
        assert!(too_big.contains("3200만"), "{too_big}");
        let aggregate = [image(5000, 5000), image(5001, 4999), image(4999, 5001)].concat();
        let error = rasterizer.svg(&svg(aggregate), 1.).unwrap_err().to_string();
        assert!(error.contains("6400만"), "{error}");
        assert!(
            rasterizer
                .svg(
                    &svg("<rect width=\"1\" height=\"1\" fill=\"red\"/>".into()),
                    1.
                )
                .is_ok(),
            "failure budget must not leak into a later parse"
        );
    }
    fn shape() -> Object {
        Object {
            id: "shape".into(),
            kind: "shape".into(),
            title: "검증".into(),
            x: 0.,
            y: 0.,
            width: 120.,
            height: 80.,
            z: 0.,
            color: "#ff0000".into(),
            parent_id: None,
            text: String::new(),
            data: serde_json::json!({"shape":"rectangle"}),
            content_version: 1,
        }
    }
    #[test]
    fn real_image_formats_and_vector_pdf_are_decodable() {
        for format in [Format::Png, Format::Jpeg, Format::Webp, Format::Pdf] {
            let output = render(
                &[shape()],
                "test",
                &[],
                None,
                &RenderOptions {
                    format,
                    scale: 2.,
                    selection: HashSet::new(),
                },
            )
            .unwrap();
            if matches!(format, Format::Pdf) {
                assert!(output.bytes.starts_with(b"%PDF"));
            } else {
                let image = image::load_from_memory(&output.bytes).unwrap();
                assert_eq!((image.width(), image.height()), (240, 160));
                let pixel = image.to_rgb8().get_pixel(50, 50).0;
                assert!(pixel[0] > 240 && pixel[1] < 20 && pixel[2] < 20);
            }
        }
    }
    #[test]
    fn excessive_dimensions_and_missing_authenticated_assets_are_rejected() {
        let mut large = shape();
        large.width = 1_000_000.;
        assert!(render(&[large], "", &[], None, &RenderOptions::default()).is_err());
        let mut image = shape();
        image.kind = "image".into();
        image.data = serde_json::json!({"url":"/api/assets/missing"});
        assert!(render(&[image], "", &[], None, &RenderOptions::default()).is_err());
    }
    #[test]
    fn selected_frame_keeps_child_clipping_and_materialized_metadata_keeps_source() {
        let mut frame = shape();
        frame.id = "frame".into();
        frame.kind = "frame".into();
        frame.width = 100.;
        frame.height = 100.;
        frame.color = "#ffffff".into();
        frame.data = serde_json::json!({"design":{"layout":{"clip":true}}});
        let mut child = shape();
        child.id = "child".into();
        child.parent_id = Some("frame".into());
        child.x = 80.;
        child.y = 10.;
        child.z = 1.;
        let objects = vec![frame, child];
        let options = RenderOptions {
            selection: HashSet::from(["frame".into()]),
            ..Default::default()
        };
        let output = render(&objects, "", &[], None, &options).unwrap();
        let image = image::load_from_memory(&output.bytes).unwrap().to_rgba8();
        assert_eq!((image.width(), image.height()), (100, 100));
        assert_eq!(image.get_pixel(90, 30)[0], 255);
        assert_eq!(image.get_pixel(90, 30)[1], 0);
        assert_eq!(image.get_pixel(20, 30)[1], 255);
        let mut visual = objects.clone();
        visual[1].text = "private derived pixels".into();
        let output = render_materialized(
            &visual,
            &objects,
            "",
            &[],
            None,
            &RenderOptions {
                format: Format::Svg,
                ..options
            },
        )
        .unwrap();
        let text = String::from_utf8(output.bytes).unwrap();
        let meta = text
            .split("<metadata id=\"workanything-document\">")
            .nth(1)
            .unwrap()
            .split("</metadata>")
            .next()
            .unwrap();
        assert!(!meta.contains("private derived pixels"));
        let xml = roxmltree::Document::parse(&text).unwrap();
        let source = xml
            .descendants()
            .find(|n| n.attribute("id") == Some("workanything-document"))
            .unwrap()
            .text()
            .unwrap();
        let restored: Vec<Object> = serde_json::from_str(source).unwrap();
        assert_eq!(restored[1].parent_id.as_deref(), Some("frame"));
        assert_eq!(
            serde_json::to_value(restored).unwrap(),
            serde_json::to_value(objects).unwrap()
        );
    }
    #[test]
    fn selected_bundle_keeps_referenced_component_and_omits_unselected_assets() {
        let mut source = shape();
        source.kind = "component".into();
        source.id = "source".into();
        let mut instance = shape();
        instance.kind = "instance".into();
        instance.id = "instance".into();
        instance.data = serde_json::json!({"instance":{"sourceId":"source"}});
        let output = render(
            &[source, instance],
            "",
            &[Asset {
                reference: "/api/assets/unselected".into(),
                mime: "image/png".into(),
                bytes: vec![0],
            }],
            None,
            &RenderOptions {
                format: Format::Bundle,
                selection: HashSet::from(["instance".into()]),
                ..Default::default()
            },
        )
        .unwrap();
        let bundle = wa_canvas::import_bundle(&output.bytes).unwrap();
        assert!(bundle.assets.is_empty());
        assert_eq!(bundle.objects.len(), 2);
        assert_eq!(
            bundle
                .objects
                .iter()
                .find(|o| o.kind == "instance")
                .unwrap()
                .data["instance"]["sourceId"],
            "source"
        );
    }

    #[test]
    fn selected_child_keeps_ancestor_rotation_and_clip_in_pixels_and_html() {
        let mut frame = shape();
        frame.id = "rotated-parent".into();
        frame.kind = "frame".into();
        frame.width = 100.;
        frame.height = 100.;
        frame.data = serde_json::json!({"rotation":90,"design":{"layout":{"clip":true}}});
        let mut child = shape();
        child.id = "selected-child".into();
        child.parent_id = Some(frame.id.clone());
        child.x = 80.;
        child.y = 20.;
        child.width = 40.;
        child.height = 30.;
        let objects = [frame, child];
        let selection = HashSet::from(["selected-child".into()]);
        let png = render(
            &objects,
            "",
            &[],
            None,
            &RenderOptions {
                selection: selection.clone(),
                ..Default::default()
            },
        )
        .unwrap();
        let pixels = image::load_from_memory(&png.bytes).unwrap().to_rgba8();
        assert_eq!((pixels.width(), pixels.height()), (30, 20));
        assert_eq!(pixels.get_pixel(15, 10).0, [255, 0, 0, 255]);
        let html = render(
            &objects,
            "",
            &[],
            None,
            &RenderOptions {
                format: Format::Html,
                selection,
                ..Default::default()
            },
        )
        .unwrap();
        let text = String::from_utf8(html.bytes).unwrap();
        assert!(text.contains("rotate(90deg)"));
        assert!(text.contains("overflow:hidden"));
        assert!(text.contains("data-wa-id=\"rotated-parent\""));
    }

    #[test]
    fn resolved_instance_pixels_survive_exports_without_private_metadata() {
        let mut component = shape();
        component.id = "component".into();
        component.kind = "component".into();
        let mut child = shape();
        child.id = "child".into();
        child.parent_id = Some(component.id.clone());
        child.z = 1.;
        let mut instance = shape();
        instance.id = "instance".into();
        instance.kind = "instance".into();
        instance.x = 200.;
        instance.data = serde_json::json!({"instance":{"sourceId":"component"}});
        let objects = [component, child, instance];
        let resolved = wa_canvas::flatten_layout(&wa_canvas::compute_layout(&objects).unwrap());
        let mut overlay = resolved
            .iter()
            .find(|o| o.id.starts_with("instance") && o.id != "instance")
            .unwrap()
            .clone();
        let png = image::RgbaImage::from_pixel(2, 2, image::Rgba([0, 255, 0, 255]));
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(png)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        overlay.data["__materializedEffect"] = serde_json::json!(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(bytes.into_inner())
        ));
        let visuals = [overlay];
        let doc = VisualDocument {
            source: &objects,
            objects: &objects,
            previews: &[],
            visuals: &visuals,
        };
        let selection = HashSet::from(["instance".into()]);
        let png = render_visual(
            doc,
            "",
            &[],
            None,
            &RenderOptions {
                selection: selection.clone(),
                ..Default::default()
            },
        )
        .unwrap();
        let pixels = image::load_from_memory(&png.bytes).unwrap().to_rgba8();
        assert_eq!(pixels.get_pixel(50, 40).0, [0, 255, 0, 255]);
        for format in [Format::Svg, Format::Html, Format::Tailwind] {
            let output = render_visual(
                doc,
                "",
                &[],
                None,
                &RenderOptions {
                    format,
                    selection: selection.clone(),
                    ..Default::default()
                },
            )
            .unwrap();
            let text = String::from_utf8(output.bytes).unwrap();
            assert!(text.contains("data:image/png;base64,"));
            assert!(!text.contains("__materialized"));
        }
    }
    #[test]
    fn text_ink_is_measured_locally_without_descendant_text_or_outer_effects() {
        let rasterizer = Rasterizer::default();
        let make = |rotation| {
            format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"50\" height=\"20\"><g id=\"wa-own\" transform=\"translate(40 20) rotate({rotation})\"><text x=\"0\" y=\"80\" font-size=\"80\">WWWW</text><g id=\"wa-child\"><text x=\"10000\" y=\"5000\" font-size=\"200\">child</text></g></g></svg>")
        };
        let ids = HashSet::from(["wa-own".into()]);
        let plain = rasterizer.text_ink_bounds(&make(0), &ids).unwrap()["wa-own"];
        let rotated = rasterizer.text_ink_bounds(&make(37), &ids).unwrap()["wa-own"];
        assert!(plain[2] > 100. && plain[2] < 1000. && plain[3] < 100.);
        for (a, b) in plain.into_iter().zip(rotated) {
            assert!((a - b).abs() < 0.1, "{a} != {b}");
        }
    }
    #[test]
    fn export_keeps_the_original_web_textbox_and_parent_clipping_contract() {
        let mut text = shape();
        text.id = "text".into();
        text.kind = "text".into();
        text.width = 1.;
        text.height = 1.;
        text.text = "WWWW".into();
        text.color = "#111111".into();
        text.data = serde_json::json!({"design":{"typography":{"size":80}}});
        let output = render(
            std::slice::from_ref(&text),
            "",
            &[],
            None,
            &RenderOptions::default(),
        )
        .unwrap();
        let image = image::load_from_memory(&output.bytes).unwrap().to_rgba8();
        assert_eq!((image.width(), image.height()), (1, 1));
        let mut frame = shape();
        frame.id = "clip".into();
        frame.kind = "frame".into();
        frame.width = 30.;
        frame.height = 30.;
        frame.data = serde_json::json!({"design":{"layout":{"clip":true}}});
        text.parent_id = Some("clip".into());
        let output = render(&[frame, text], "", &[], None, &RenderOptions::default()).unwrap();
        let image = image::load_from_memory(&output.bytes).unwrap();
        assert_eq!((image.width(), image.height()), (30, 30));
    }
}
