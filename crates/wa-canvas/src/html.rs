use crate::{
    connector_geometry,
    export::{escape, gradient},
    flatten_layout, number,
    paint::color_rgba,
    rasterize_paint_png, Asset, ExportResult, ResolvedObject, Result,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use wa_core::Object;

type Css = BTreeMap<String, String>;
fn ordered(value: &Value) -> Vec<&Value> {
    let mut values: Vec<_> = value
        .as_object()
        .into_iter()
        .flat_map(|v| v.values())
        .collect();
    values.sort_by(|a, b| {
        number(&a["order"], 0.)
            .total_cmp(&number(&b["order"], 0.))
            .then(
                a["id"]
                    .as_str()
                    .unwrap_or_default()
                    .cmp(b["id"].as_str().unwrap_or_default()),
            )
    });
    values
}
fn scalar(value: &Value) -> String {
    value.as_str().map(str::to_owned).unwrap_or_else(|| {
        if value.is_null() {
            "NULL".into()
        } else {
            value.to_string()
        }
    })
}
fn css_quote(value: &str) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| "\"sans-serif\"".into())
        .replace('<', "\\3c ")
}
fn css_selector(value: &str) -> String {
    let mut escaped = String::new();
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            escaped.push(ch);
        } else {
            escaped.push_str(&format!("\\{:x} ", ch as u32));
        }
    }
    escaped
}
fn style_attr(css: &Css, tailwind: bool, classes: &mut BTreeMap<String, String>) -> String {
    if tailwind {
        let names: Vec<_> = css
            .iter()
            .map(|(key, value)| {
                let name = format!("[{key}:{}]", value.replace(' ', "_"));
                classes.insert(name.clone(), format!("{key}:{value}"));
                name
            })
            .collect();
        format!("class=\"{}\"", escape(&names.join(" ")))
    } else {
        format!(
            "style=\"{}\"",
            escape(
                &css.iter()
                    .map(|(k, v)| format!("{k}:{v}"))
                    .collect::<Vec<_>>()
                    .join(";")
            )
        )
    }
}
fn paint_css(paint: &Value, w: f64, h: f64) -> Result<String> {
    let opacity = number(&paint["opacity"], 1.).clamp(0., 1.);
    if paint["type"] == "solid" {
        let c = color_rgba(paint["color"].as_str().unwrap_or("#ffffff"), opacity)?;
        let color = format!(
            "rgba({},{},{},{})",
            (c[0] * 255.).round(),
            (c[1] * 255.).round(),
            (c[2] * 255.).round(),
            c[3]
        );
        return Ok(format!("linear-gradient({color},{color})"));
    }
    let svg = if paint["type"] == "linear" || paint["type"] == "radial" {
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\"><defs>{}</defs><rect width=\"100%\" height=\"100%\" fill=\"url(#g)\" opacity=\"{opacity}\"/></svg>",gradient(paint,"g",w,h))
    } else {
        let scale = (1024. / w.max(h)).min(1.);
        let png = rasterize_paint_png(
            paint,
            (w * scale).ceil().max(1.) as u32,
            (h * scale).ceil().max(1.) as u32,
        )?;
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\"><image href=\"data:image/png;base64,{}\" width=\"100%\" height=\"100%\" preserveAspectRatio=\"none\" opacity=\"{opacity}\"/></svg>",STANDARD.encode(png))
    };
    Ok(format!(
        "url(\"data:image/svg+xml;base64,{}\")",
        STANDARD.encode(svg.as_bytes())
    ))
}
fn design_css(object: &Object, warnings: &mut Vec<String>) -> Css {
    let design = &object.data["design"];
    let mut css = Css::new();
    if !object.kind.starts_with("plugin:") {
        for (key, value) in object.data["importStyle"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.iter())
        {
            if [
                "background",
                "background-color",
                "background-image",
                "background-size",
                "background-position",
                "background-repeat",
                "color",
                "font-family",
                "font-size",
                "font-weight",
                "line-height",
                "text-align",
                "border",
                "border-radius",
                "box-shadow",
                "opacity",
                "overflow",
                "padding",
                "gap",
                "filter",
                "mix-blend-mode",
                "stroke",
                "stroke-width",
                "fill",
            ]
            .contains(&key.as_str())
            {
                if let Some(value) = value.as_str().filter(|v| {
                    !v.contains(['<', '>']) && !v.to_ascii_lowercase().contains("javascript:")
                }) {
                    css.insert(key.clone(), value.into());
                }
            }
        }
    }
    let mut paints = ordered(&design["fills"]);
    paints.retain(|paint| paint["enabled"] != false);
    paints.reverse();
    if !paints.is_empty() {
        let mut backgrounds = Vec::new();
        let mut blends = Vec::new();
        for paint in paints {
            let raster = paint["id"]
                .as_str()
                .and_then(|id| object.data["__materializedPaints"][id].as_str());
            let background = if let Some(raster) = raster {
                let opacity = number(&paint["opacity"], 1.).clamp(0., 1.);
                let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\"><image href=\"{}\" width=\"100%\" height=\"100%\" preserveAspectRatio=\"none\" opacity=\"{opacity}\"/></svg>",object.width,object.height,escape(raster));
                Ok(format!(
                    "url(\"data:image/svg+xml;base64,{}\")",
                    STANDARD.encode(svg)
                ))
            } else {
                paint_css(paint, object.width, object.height)
            };
            match background {
                Ok(background) => {
                    backgrounds.push(background);
                    blends.push(crate::export::blend(&paint["blend"]));
                }
                Err(error) => warnings.push(format!("{}: {error}", object.id)),
            };
        }
        css.insert("background-image".into(), backgrounds.join(","));
        css.insert("background-size".into(), "100% 100%".into());
        css.insert("background-blend-mode".into(), blends.join(","));
        css.insert("background-color".into(), "transparent".into());
        if object.kind == "text" {
            css.insert("background-clip".into(), "text".into());
            css.insert("-webkit-background-clip".into(), "text".into());
            css.insert("color".into(), "transparent".into());
        }
    } else if design["fills"].as_object().is_some_and(|fills| {
        !fills.is_empty() && fills.values().all(|paint| paint["enabled"] == false)
    }) {
        css.insert("background-color".into(), "transparent".into());
    } else if object.kind != "text"
        && !css.contains_key("background")
        && !css.contains_key("background-color")
    {
        css.insert("background-color".into(), object.color.clone());
    }
    let opacity = number(&design["opacity"], 1.).clamp(0., 1.)
        * number(&object.data["opacity"], 1.).clamp(0., 1.);
    css.insert("opacity".into(), opacity.to_string());
    if let Some(blend) = design["blend"].as_str() {
        css.insert("mix-blend-mode".into(), blend.into());
    }
    if design.get("radius").is_some() {
        css.insert(
            "border-radius".into(),
            format!("{}px", number(&design["radius"], 0.).max(0.)),
        );
    }
    let mut shadows: Vec<_> = ordered(&design["shadows"])
        .iter()
        .map(|s| {
            format!(
                "{}{}px {}px {}px {}px {}",
                if s["inset"] == true { "inset " } else { "" },
                number(&s["x"], 0.),
                number(&s["y"], 0.),
                number(&s["blur"], 0.).clamp(0., 200.),
                number(&s["spread"], 0.),
                s["color"].as_str().unwrap_or("#000000")
            )
        })
        .collect();
    let stroke = &design["stroke"];
    let width = number(&stroke["width"], 0.).max(0.);
    if width > 0. {
        let color = stroke["color"].as_str().unwrap_or("#000000");
        if stroke["align"] == "inside" {
            shadows.insert(0, format!("inset 0 0 0 {width}px {color}"));
        } else {
            css.insert("outline".into(), format!("{width}px solid {color}"));
            css.insert(
                "outline-offset".into(),
                format!(
                    "{}px",
                    if stroke["align"] == "outside" {
                        0.
                    } else {
                        -width / 2.
                    }
                ),
            );
        }
    }
    if !shadows.is_empty() {
        css.insert("box-shadow".into(), shadows.join(","));
    }
    let blur = number(&design["blur"], 0.).clamp(0., 100.);
    if blur > 0. {
        css.insert("filter".into(), format!("blur({blur}px)"));
    }
    if design["layout"]["clip"] == true {
        css.insert("overflow".into(), "hidden".into());
    }
    let typography = &design["typography"];
    for (key, css_key, suffix) in [
        ("size", "font-size", "px"),
        ("weight", "font-weight", ""),
        ("lineHeight", "line-height", ""),
    ] {
        if let Some(value) = typography[key].as_f64() {
            css.insert(css_key.into(), format!("{value}{suffix}"));
        }
    }
    if let Some(family) = typography["family"].as_str() {
        css.insert("font-family".into(), css_quote(family));
    }
    if let Some(align) = typography["align"].as_str() {
        css.insert("text-align".into(), align.into());
    }
    if let Some(color) = design["foreground"].as_str() {
        if !css.contains_key("background-clip") {
            css.insert("color".into(), color.into());
        }
    }
    let rotation = number(&object.data["rotation"], 0.) + number(&design["rotation"], 0.);
    if rotation != 0. {
        css.insert("transform".into(), format!("rotate({rotation}deg)"));
    }
    css
}
pub fn export_tailwind(objects: &[Object], title: &str, assets: &[Asset]) -> Result<ExportResult> {
    export_css_html(objects, title, true, assets)
}
/// Standalone semantic HTML/CSS or Tailwind arbitrary utilities, with explicit
/// asset bytes. No user source, live session, script or network request executes.
pub fn export_css_html(
    objects: &[Object],
    title: &str,
    tailwind: bool,
    assets: &[Asset],
) -> Result<ExportResult> {
    export_css_html_with_previews(objects, &[], &[], title, tailwind, assets, &HashSet::new())
}
pub fn export_css_html_with_previews(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    title: &str,
    tailwind: bool,
    assets: &[Asset],
    selection: &HashSet<String>,
) -> Result<ExportResult> {
    let total: usize = assets.iter().map(|v| v.bytes.len()).sum();
    if total > 64 * 1024 * 1024 {
        return Err(crate::invalid("HTML 첨부는 최대 64MiB입니다"));
    }
    let assets: BTreeMap<_, _> = assets
        .iter()
        .map(|asset| {
            (
                asset.reference.clone(),
                format!(
                    "data:{};base64,{}",
                    asset.mime,
                    STANDARD.encode(&asset.bytes)
                ),
            )
        })
        .collect();
    // Validate the small shared document before attaching potentially large asset
    // data URIs to the derived tree. CSS URLs are rebound by the CSS parser.
    let (mut nodes, source) = crate::export::prepare_roots_with_assets(objects, previews, &assets)?;
    crate::layers::attach_visuals(
        &mut nodes,
        &visuals.iter().map(|o| (o.id.as_str(), o)).collect(),
    )?;
    if !selection.is_empty() {
        nodes = nodes
            .iter()
            .filter_map(|node| crate::layers::selected_tree(node, selection))
            .collect();
        if nodes.is_empty() {
            return Err(crate::invalid("선택한 표시 노드를 찾을 수 없습니다"));
        }
    }
    let scene = flatten_layout(&nodes);
    let [mut x, mut y, right, bottom] = crate::layers::world_bounds(&nodes)?;
    if selection.is_empty() {
        x = x.min(0.);
        y = y.min(0.);
    }
    let mut classes = BTreeMap::new();
    let mut warnings = Vec::new();
    let mut body = String::new();
    for node in &nodes {
        body.push_str(&render(
            node,
            x,
            y,
            &scene,
            &assets,
            tailwind,
            &mut classes,
            &mut warnings,
        )?);
    }
    let mut font_faces = String::new();
    for object in objects.iter().filter(|o| o.kind == "font") {
        let font = &object.data["font"];
        if let (Some(family), Some(url)) = (font["family"].as_str(), font["url"].as_str()) {
            if let Some(data) = assets.get(url) {
                font_faces.push_str(&format!(
                    "@font-face{{font-family:{};src:url({});font-display:swap}}",
                    css_quote(family),
                    css_quote(data)
                ));
            } else {
                warnings.push(format!("{}: 폰트 첨부가 누락되었습니다", object.title));
            }
        }
    }
    let utilities = classes
        .iter()
        .map(|(name, value)| format!(".{}{{{value}}}", css_selector(name)))
        .collect::<String>();
    let source = serde_json::to_string(&source)?
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026");
    let content=format!("<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"referrer\" content=\"no-referrer\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';script-src 'none';connect-src 'none';img-src data:;media-src data:;font-src data:;style-src 'unsafe-inline';frame-src 'none';object-src 'none';base-uri 'none';form-action 'none'\"><title>{}</title><style>body{{margin:0;font-family:system-ui,sans-serif;color:#202631}}main{{position:relative;width:{}px;height:{}px}}pre{{white-space:pre-wrap;margin:0}}h3,h4,p{{margin:0 0 8px}}table{{border-collapse:collapse;width:100%}}td,th{{border:1px solid #dce1e8;padding:6px;text-align:left}}.wa-board{{display:flex;gap:12px}}.wa-board>section{{flex:1;min-width:120px}}{font_faces}{}</style></head><body><main aria-label=\"{}\">{body}</main><script type=\"application/json\" id=\"workanything-document\">{source}</script></body></html>",escape(title),right-x,bottom-y,utilities.replace('<',"\\3c "),escape(title));
    if content.len() > 64 * 1024 * 1024 {
        return Err(crate::invalid("HTML 출력은 최대 64MiB입니다"));
    }
    warnings.sort();
    warnings.dedup();
    Ok(ExportResult { content, warnings })
}
#[allow(clippy::too_many_arguments)]
fn render(
    node: &ResolvedObject,
    parent_x: f64,
    parent_y: f64,
    scene: &[Object],
    assets: &BTreeMap<String, String>,
    tailwind: bool,
    classes: &mut BTreeMap<String, String>,
    warnings: &mut Vec<String>,
) -> Result<String> {
    let object = &node.object;
    if object.data["hidden"] == true {
        return Ok(String::new());
    }
    let mut css = design_css(object, warnings);
    for (key, value) in [
        ("position", "absolute".into()),
        ("left", format!("{}px", object.x - parent_x)),
        ("top", format!("{}px", object.y - parent_y)),
        ("width", format!("{}px", object.width)),
        ("height", format!("{}px", object.height)),
        ("z-index", object.z.to_string()),
        ("box-sizing", "border-box".into()),
        ("white-space", "pre-wrap".into()),
        ("overflow-wrap", "anywhere".into()),
    ] {
        css.insert(key.into(), value);
    }
    let mut body = escape(&object.text);
    let kind = if object.kind == "instance" {
        object.data["__resolvedKind"].as_str().unwrap_or("frame")
    } else {
        object.kind.as_str()
    };
    let ancestor_only = object.data["__nativeAncestorOnly"] == true;
    let effect = object.data["__materializedEffect"]
        .as_str()
        .filter(|_| !ancestor_only);
    let raster = effect.or_else(|| {
        object.data["__materializedWidget"]
            .as_str()
            .filter(|_| !ancestor_only)
    });
    if ancestor_only {
        body.clear();
        for key in [
            "background",
            "background-image",
            "background-color",
            "outline",
            "outline-offset",
        ] {
            css.remove(key);
        }
    } else if let Some(effect) = raster {
        body = format!("<img src=\"{}\" alt=\"{}\" style=\"display:block;width:100%;height:100%;object-fit:fill\">",escape(effect),escape(&object.title));
        for key in [
            "background",
            "background-image",
            "background-color",
            "outline",
            "outline-offset",
        ] {
            css.remove(key);
        }
    } else {
        match kind {
            "code" | "json" | "jsonschema" | "openapi" => {
                body = format!("<pre><code>{}</code></pre>", escape(&object.text))
            }
            "markdown" => {
                let parser = pulldown_cmark::Parser::new_ext(
                    &object.text,
                    pulldown_cmark::Options::ENABLE_TABLES
                        | pulldown_cmark::Options::ENABLE_STRIKETHROUGH,
                )
                .map(|event| match event {
                    pulldown_cmark::Event::Html(value)
                    | pulldown_cmark::Event::InlineHtml(value) => {
                        pulldown_cmark::Event::Text(value)
                    }
                    mut event => {
                        if let pulldown_cmark::Event::Start(
                            pulldown_cmark::Tag::Link { dest_url, .. }
                            | pulldown_cmark::Tag::Image { dest_url, .. },
                        ) = &mut event
                        {
                            let source = dest_url.to_string();
                            if let Some(data) = assets.get(&source) {
                                *dest_url = data.clone().into();
                            } else if !source.starts_with(['#', '/'])
                                && !source.starts_with("https://")
                                && !source.starts_with("http://")
                            {
                                *dest_url = "#".into();
                            }
                        }
                        event
                    }
                });
                body.clear();
                pulldown_cmark::html::push_html(&mut body, parser);
            }
            "mermaid" => match mermaid_rs_renderer::render(&object.text) {
                Ok(svg) => body = svg,
                Err(_) => {
                    warnings.push(format!(
                        "{}: Mermaid 오류로 원문을 보존했습니다",
                        object.title
                    ));
                    body = format!("<pre>{}</pre>", escape(&object.text));
                }
            },
            "path" | "shape" | "icon" => {
                body = vector_body(node, scene, warnings)?;
                for key in [
                    "background-image",
                    "background-color",
                    "outline",
                    "outline-offset",
                    "box-shadow",
                    "filter",
                ] {
                    css.remove(key);
                }
            }
            "connector" => {
                let geometry = connector_geometry(object, scene);
                body=format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{} {} {} {}\" style=\"width:100%;height:100%;overflow:visible\"><path d=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"2\"/><text x=\"{}\" y=\"{}\" text-anchor=\"middle\">{}</text></svg>",object.x,object.y,object.width,object.height,geometry.path,escape(&object.color),geometry.label.x,geometry.label.y,escape(&object.text));
                css.insert("background-color".into(), "transparent".into());
                css.remove("background-image");
            }
            "image" => {
                let url = object.data["url"].as_str().unwrap_or_default();
                let data = assets
                    .get(url)
                    .map(String::as_str)
                    .or_else(|| url.starts_with("data:image/").then_some(url));
                if let Some(data) = data {
                    let mut local = node.clone();
                    local.object.data["url"] = json!(data);
                    body = vector_body(&local, scene, warnings)?;
                    for key in [
                        "background-image",
                        "background-color",
                        "outline",
                        "outline-offset",
                        "box-shadow",
                        "filter",
                    ] {
                        css.remove(key);
                    }
                } else {
                    body = "<p>이미지 첨부가 출력에 포함되지 않았습니다.</p>".into();
                    warnings.push(format!(
                        "{}: 이미지 원본 바이트를 제공해야 standalone 출력에 포함됩니다",
                        object.title
                    ));
                }
            }
            "video" | "audio" => {
                let url = object.data["url"].as_str().unwrap_or_default();
                body = if let Some(data) = assets.get(url).map(String::as_str).or_else(|| {
                    (url.starts_with("data:video/") || url.starts_with("data:audio/"))
                        .then_some(url)
                }) {
                    format!("<{kind} controls preload=\"metadata\" src=\"{}\" style=\"max-width:100%;max-height:100%\"></{kind}>",escape(data))
                } else {
                    warnings.push(format!(
                        "{}: 공유된 미디어 첨부를 포함하지 못했습니다",
                        object.title
                    ));
                    "<p>미디어 원본은 문서 첨부에서 확인하세요.</p>".into()
                };
            }
            "table" => {
                let table = &object.data["table"];
                let columns = ordered(&table["columns"]);
                body = format!(
                    "<h3>{}</h3><table><thead><tr>{}</tr></thead><tbody>{}</tbody></table>",
                    escape(&object.title),
                    columns
                        .iter()
                        .map(|c| format!("<th>{}</th>", escape(&scalar(&c["label"]))))
                        .collect::<String>(),
                    ordered(&table["rows"])
                        .iter()
                        .map(|row| format!(
                            "<tr>{}</tr>",
                            columns
                                .iter()
                                .map(|c| format!(
                                    "<td>{}</td>",
                                    escape(&scalar(
                                        &row["cells"][c["id"].as_str().unwrap_or_default()]
                                    ))
                                ))
                                .collect::<String>()
                        ))
                        .collect::<String>()
                );
            }
            "board" => {
                let board = &object.data["board"];
                let cards = ordered(&board["cards"]);
                body = format!(
                    "<h3>{}</h3><div class=\"wa-board\">{}</div>",
                    escape(&object.title),
                    ordered(&board["columns"])
                        .iter()
                        .map(|column| format!(
                            "<section><h4>{}</h4><ul>{}</ul></section>",
                            escape(&scalar(&column["title"])),
                            cards
                                .iter()
                                .filter(|card| card["columnId"] == column["id"])
                                .map(|card| format!("<li>{}</li>", escape(&scalar(&card["title"]))))
                                .collect::<String>()
                        ))
                        .collect::<String>()
                );
            }
            "decision" | "vote" => {
                let review = &object.data["review"];
                body = format!(
                    "<h3>{}</h3><p>{}</p><p>상태: {}</p><ul>{}</ul>",
                    escape(&object.title),
                    escape(&object.text),
                    escape(&scalar(&review["status"])),
                    ordered(&review["options"])
                        .iter()
                        .map(|option| format!(
                            "<li>{} · {}표</li>",
                            escape(&scalar(&option["title"])),
                            review["votes"]
                                .as_object()
                                .into_iter()
                                .flat_map(|v| v.values())
                                .filter(|v| v == &&option["id"])
                                .count()
                        ))
                        .collect::<String>()
                );
            }
            "terminal" | "database" | "git" | "workspace" => {
                body = if let Some(snapshot) = object.data.get("snapshot") {
                    format!(
                        "<pre>{}</pre>",
                        escape(&serde_json::to_string_pretty(snapshot)?)
                    )
                } else {
                    "<p>명시적으로 공유한 결과가 없습니다.</p>".into()
                };
                warnings.push(format!(
                    "{}: 공유 snapshot만 출력하며 실행 세션에는 접근하지 않습니다",
                    object.title
                ));
            }
            "browser" | "preview" | "native-window" => {
                let snapshot = &object.data["snapshot"];
                body = if let Some(data) = snapshot["url"].as_str().and_then(|url| {
                    assets
                        .get(url)
                        .map(String::as_str)
                        .or_else(|| url.starts_with("data:image/").then_some(url))
                }) {
                    format!("<figure><img src=\"{}\" alt=\"{}\" style=\"width:100%;height:100%;object-fit:contain\"><figcaption>{}</figcaption></figure>",escape(data),escape(&object.title),escape(&scalar(&snapshot["observedAt"])))
                } else {
                    "<p>명시적으로 저장한 화면이 없습니다.</p>".into()
                };
                warnings.push(format!(
                    "{}: 저장한 화면만 출력하며 기기나 live 세션을 열지 않습니다",
                    object.title
                ));
            }
            "pdf" => {
                body = "<p>PDF 원본은 문서 첨부에서 확인하세요.</p>".into();
                warnings.push(format!(
                    "{}: PDF 페이지 renderer는 이 HTML API에 연결하지 않았습니다",
                    object.title
                ));
            }
            "text" | "sticky" | "emoji" | "frame" | "section" | "component" => {}
            _ => {
                body = format!(
                    "<pre>{}</pre>",
                    escape(&serde_json::to_string_pretty(&object.data)?)
                );
                warnings.push(format!(
                    "{}: 커스텀 renderer 원문 데이터를 정적으로 출력했습니다",
                    object.title
                ));
            }
        }
        if let Ok(spec) =
            serde_json::from_value::<crate::TextSpec>(object.data["__nativeTextSpec"].clone())
        {
            if matches!(
                kind,
                "text" | "sticky" | "emoji" | "slot" | "code" | "markdown"
            ) {
                if kind == "text" && !spec.design {
                    css.remove("background-color");
                }
                if matches!(kind, "text" | "sticky" | "emoji" | "slot") {
                    body = escape(&spec.text);
                }
                body = text_body(object, &spec, &body, &mut css, tailwind, classes);
            }
        }
    }
    let review = &object.data["review"];
    if !ancestor_only && effect.is_none() && review["namespace"] == "workanything.review.v1" {
        for comment in ordered(&review["comments"]) {
            body.push_str(&format!(
                "<article class=\"wa-comment\"><strong>{}</strong><p>{}</p></article>",
                escape(&scalar(&comment["authorName"])),
                escape(&scalar(&comment["text"]))
            ));
        }
        if let Some(imported) = review.get("imported") {
            body.push_str(&format!(
                "<details><summary>가져온 기록 · 작성자 미검증</summary><pre>{}</pre></details>",
                escape(&serde_json::to_string_pretty(imported)?)
            ));
        }
    }
    for child in node.children.iter().filter(|_| effect.is_none()) {
        body.push_str(&render(
            child, object.x, object.y, scene, assets, tailwind, classes, warnings,
        )?);
    }
    Ok(format!(
        "<div data-wa-id=\"{}\" aria-label=\"{}\" {}>{body}</div>",
        escape(&object.id),
        escape(&object.title),
        style_attr(&css, tailwind, classes)
    ))
}

fn text_body(
    object: &Object,
    spec: &crate::TextSpec,
    body: &str,
    outer: &mut Css,
    tailwind: bool,
    classes: &mut BTreeMap<String, String>,
) -> String {
    let [left, top, right, bottom] = spec.clip;
    let clip = Css::from([
        ("position".into(), "absolute".into()),
        ("left".into(), format!("{left}px")),
        ("top".into(), format!("{top}px")),
        ("width".into(), format!("{}px", (right - left).max(0.))),
        ("height".into(), format!("{}px", (bottom - top).max(0.))),
        ("overflow".into(), "hidden".into()),
    ]);
    let family = match spec.family.as_str() {
        "sans-serif" | "serif" | "monospace" | "system-ui" => spec.family.clone(),
        family => css_quote(family),
    };
    let mut text = Css::from([
        ("position".into(), "absolute".into()),
        ("left".into(), format!("{}px", spec.x - left)),
        ("top".into(), format!("{}px", spec.y - top)),
        ("width".into(), format!("{}px", spec.width)),
        ("min-height".into(), format!("{}px", spec.height)),
        ("box-sizing".into(), "border-box".into()),
        ("white-space".into(), "pre-wrap".into()),
        (
            "overflow-wrap".into(),
            if spec.anywhere { "anywhere" } else { "normal" }.into(),
        ),
        ("font-family".into(), family),
        ("font-size".into(), format!("{}px", spec.size)),
        ("font-weight".into(), spec.weight.to_string()),
        (
            "line-height".into(),
            spec.line_height
                .map_or_else(|| "normal".into(), |v| v.to_string()),
        ),
        ("text-align".into(), spec.align.clone()),
        ("color".into(), spec.foreground.clone()),
    ]);
    if spec.vertical == "center" {
        text.insert("display".into(), "flex".into());
        text.insert("flex-direction".into(), "column".into());
        text.insert("justify-content".into(), "center".into());
    }
    // Text fills belong to the text box, not its surrounding clipped wrapper.
    if outer.contains_key("background-clip") {
        for key in [
            "background-image",
            "background-size",
            "background-blend-mode",
            "background-clip",
            "-webkit-background-clip",
            "color",
        ] {
            if let Some(value) = outer.remove(key) {
                text.insert(key.into(), value);
            }
        }
    }
    let heading = if !spec.design && matches!(object.kind.as_str(), "text" | "sticky") {
        format!("<div style=\"position:absolute;left:10px;top:6px;right:10px;height:24px;overflow:hidden;font:10px sans-serif;color:#79859a\">{}</div>", escape(&object.title))
    } else {
        String::new()
    };
    format!(
        "{heading}<div data-wa-text-clip {}><div data-wa-text {}>{body}</div></div>",
        style_attr(&clip, tailwind, classes),
        style_attr(&text, tailwind, classes)
    )
}

/// The tree is already validated and can contain long, derived instance IDs.
/// Rendering the resolved node directly also avoids applying rotation twice.
fn vector_body(
    node: &ResolvedObject,
    scene: &[Object],
    warnings: &mut Vec<String>,
) -> Result<String> {
    let mut local = node.clone();
    local.children.clear();
    local.object.x = 0.;
    local.object.y = 0.;
    local.object.parent_id = None;
    local.object.data["rotation"] = json!(0);
    if !local.object.data["design"].is_object() {
        local.object.data["design"] = json!({});
    }
    local.object.data["design"]["rotation"] = json!(0);
    local.object.data["design"]["opacity"] = json!(1);
    local.object.data["design"]["blend"] = json!("normal");
    let markup = crate::export::render(&local, None, scene, warnings, None)?;
    Ok(format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"0 0 {} {}\" style=\"display:block;width:100%;height:100%;overflow:visible\">{markup}</svg>",local.object.width,local.object.height,local.object.width,local.object.height))
}

#[cfg(test)]
mod text_and_asset_tests {
    use super::*;
    #[test]
    fn semantic_text_keeps_inherited_box_clip_and_css_assets_use_complete_urls() {
        let frame: Object = serde_json::from_value(json!({"id":"frame","kind":"frame","x":0,"y":0,"width":300,"height":160,"data":{"design":{"typography":{"family":"Fixture Font","size":21,"lineHeight":1.4}}}})).unwrap();
        let text: Object = serde_json::from_value(json!({"id":"text","kind":"text","x":10,"y":12,"width":80,"height":35,"parentId":"frame","text":"한글 wrap 😀 & <b>","data":{}})).unwrap();
        let image: Object = serde_json::from_value(json!({"id":"image","kind":"image","x":110,"y":10,"width":80,"height":60,"data":{"url":"/api/assets/ab","importStyle":{"background-image":"url('/api/assets/a'),url('/api/assets/ab')"},"vendor":{"original":"keep"}}})).unwrap();
        let source = vec![frame, text, image];
        let before = serde_json::to_value(&source).unwrap();
        let assets = vec![
            Asset {
                reference: "/api/assets/a".into(),
                mime: "image/png".into(),
                bytes: vec![1, 2, 3],
            },
            Asset {
                reference: "/api/assets/ab".into(),
                mime: "image/png".into(),
                bytes: vec![9; 1_100_000],
            },
        ];
        for tailwind in [false, true] {
            let output = export_css_html(&source, "test", tailwind, &assets).unwrap();
            assert!(output.content.contains("data-wa-text-clip"));
            assert!(output.content.contains("21px"));
            assert!(output.content.contains("Fixture"));
            assert!(output.content.contains("overflow:hidden"));
            assert!(output.content.contains("한글 wrap 😀 &amp; &lt;b&gt;"));
            assert!(output.content.contains(&STANDARD.encode(&assets[1].bytes)));
            assert!(!output.content.contains("base64,AQIDb"));
            assert!(output.warnings.is_empty(), "{:?}", output.warnings);
        }
        assert_eq!(serde_json::to_value(&source).unwrap(), before);
    }
}
